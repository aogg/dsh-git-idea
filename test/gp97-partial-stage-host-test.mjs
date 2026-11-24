#!/usr/bin/env node
/* gp97 — git/stage-lines（按行 / 按段的部分暂存）的宿主半套件。
 *
 * 缺陷钉子：变更页过去只能整文件暂存。一个文件里既有要提交的修复、也有调试日志时，
 * 整文件暂存要么多提交、要么少提交。新 RPC 的行为契约：
 *   { sessionId, repo?, mode: 'worktree'|'staged', path, from?, hunks: [{h, lines}] }
 *   · h = `@@` 的出现顺序（从 0 起）；行 = hunk 内行序号（含上下文行，`@@` 不算）；
 *   · mode=worktree：把选中的改动 `git apply --cached` 进索引；staged：反向
 *     `git apply --cached --reverse` 出索引；
 *   · 坐标对不上（差异变了 / 指向上下文行）一律 stale-diff，索引一个字节不动；
 *   · 整段没有保留下来的改动 → 整段丢；全丢 → 不执行 git，答 empty。
 *
 * 本套件钉六层（真仓库 + 真 git + spy 记每条命令/每份 stdin）：
 *   1. 多 hunk 文件只暂存第 2 段：索引里只有那一段，工作区一字未改；
 *   2. 同一个 hunk 里只暂存相邻两处改动中的一处：索引内容逐字正确，剩下的还在工作区；
 *   3. 取消暂存：整文件暂存后把其中一处反向出索引 —— HEAD / 索引 / 工作区三者都对；
 *   4. 重建算法的两个方向：未选中的删除不能丢、未选中的新增不能进索引（正反都钉），
 *      外加「整文件删除只暂存其中一行」这个最容易被写坏的边界；
 *   5. 坏输入（hunk 越界、行指向上下文、路径越界、未跟踪、mode 不对）→ ok:false，
 *      索引不动，一次 git apply 都没跑；
 *   6. 成功之后读缓存失效（cached 的 git/refs 下一问真的重跑），并且这次动作进了
 *      「命令」页（desc 是「按行暂存」/「按行取消暂存」）。
 *
 * 跑法：node test/gp97-partial-stage-host-test.mjs（GP_SRC 指向要测的 host 拼接产物）。 */

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const body = fs.readFileSync(process.env.GP_SRC || new URL('../dist/host.js', import.meta.url).pathname, 'utf8')

let failed = 0
const check = (label, value) => {
  if (value !== true) failed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label + (value ? '' : '   ← 不符合预期'))
}

/* ── fixture：一个真仓库，全部落在 /tmp；HOME / git 全局配置压进临时目录 ── */
const TOP = '/tmp/gp97-top'
const R = TOP + '/repo'
const HOME = '/tmp/gp97-home'
const ENV = Object.assign({}, process.env, {
  HOME: HOME, DSH_HOME: HOME + '/.dsh',
  GIT_CONFIG_GLOBAL: HOME + '/.gitconfig', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
})

function sh(cmd, cwd) {
  return new Promise((res) => {
    const c = spawn('sh', ['-c', cmd], { cwd: cwd, env: ENV })
    let o = '', e = ''
    c.stdout.on('data', (b) => { o += b })
    c.stderr.on('data', (b) => { e += b })
    c.on('error', (er) => res({ code: null, out: o, err: String(er.message) }))
    c.on('close', (x) => res({ code: x, out: o, err: e }))
  })
}

/* 一份新的宿主实例：shell 层把 spec.command 原样交给 sh -c（cwd = spec.workdir），
 * stdin 原样喂进去 —— 补丁就是经 stdin 进 git apply 的，这条数据一断，
 * 「stdin 而不是临时文件」的契约就没人证得动了。spy 记下每条命令与它的 stdin。 */
function makeHost(spy) {
  function runShell(spec) {
    if (spy !== undefined) spy.push({ command: spec.command, workdir: spec.workdir, stdin: spec.stdin })
    return new Promise((res) => {
      const c = spawn('sh', ['-c', spec.command], { cwd: spec.workdir, env: ENV })
      let o = '', e = ''
      c.stdout.on('data', (b) => { o += b })
      c.stderr.on('data', (b) => { e += b })
      c.on('error', (er) => res({ exitCode: null, stdout: { text: o }, stderr: { text: String(er.message) } }))
      c.on('close', (x) => res({ exitCode: x, stdout: { text: o }, stderr: { text: e } }))
      c.stdin.end(typeof spec.stdin === 'string' ? spec.stdin : '')
    })
  }
  const handlers = new Map()
  const ctx = {
    get: (n) => (n === 'shell' ? { resolve: (r) => r, run: runShell } : undefined),
    effect(cb) { const d = cb(); return typeof d === 'function' ? d : () => {} },
  }
  const harness = { handle(n, f) { handlers.set(n, f); return () => {} } }
  new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', body)(
    ctx, harness, console, (s) => Buffer.from(s, 'binary').toString('base64'),
    (s) => Buffer.from(s, 'base64').toString('binary'), TextEncoder, TextDecoder).apply(ctx)
  return (n) => handlers.get(n)
}

/* 客户端（55-diff.js 的 diffRows）与宿主（splitPatchHunks）共用的坐标规则，这里
 * 按同一份抄一遍：hunk = `@@` 出现顺序，行 = hunk 内非 `@@` 行的序号。抄错一位，
 * 套件就测不出真正的定位错位 —— 所以这十行必须和两边逐字同规则。 */
function coordsOf(patch) {
  const lines = patch.split('\n')
  const out = []
  let h = -1
  let n = 0
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (i === lines.length - 1 && line.length === 0) break
    const head = line.charAt(0)
    if (head === '@') {
      if (/^@+ -\d+/.test(line)) { h += 1; n = 0 }
      continue
    }
    /* `--- a/x` / `+++ b/x` 是文件头，不是一删一加（与 55-diff.js 的 diffRows 同一
       条判读）—— 把它们算成可选行，坐标就会指到 hunk 之外的 -1 号段去。 */
    const isChange = (head === '+' && line.indexOf('+++') !== 0) || (head === '-' && line.indexOf('---') !== 0)
    out.push({ h: h, n: n, sign: head, change: isChange, text: line })
    n += 1
  }
  return out
}
/* 可选的「改动」行：在 hunk 里、而且真的是一删一加。 */
const changesOf = (coords, h) => coords.filter((one) => one.change === true && (h === undefined || one.h === h))

const wtDiff = async (p, cached) => (await sh('cd ' + R + ' && git diff ' + (cached === true ? '--cached ' : '') + '-U3 -- ' + p, '/tmp')).out
const indexOf = async (p) => (await sh('cd ' + R + ' && git show :' + p, '/tmp')).out
const headOf = async (p) => (await sh('cd ' + R + ' && git show HEAD:' + p, '/tmp')).out
const wtOf = async (p) => (await sh('cd ' + R + ' && cat ' + p, '/tmp')).out
const cachedNames = async () => (await sh('cd ' + R + ' && git diff --cached --name-only', '/tmp')).out

/* 一个干净仓库 + 一个提交：每节自己 reset 回去，免得上一节的索引影响下一节。 */
const fresh = async (files) => {
  await sh('rm -rf ' + R + ' && mkdir -p ' + R + ' && cd ' + R + ' && git init -q -b main'
    + ' && git config user.email t@t && git config user.name T'
    + ' && ' + files
    + ' && git add -A && git commit -qm base', '/tmp')
}

await sh('rm -rf ' + TOP + ' ' + HOME + ' && mkdir -p ' + HOME + ' ' + R)

/* 取一次坐标并按「hunk + 记号 + 行正文」挑行：断言写的是正文，不是数字 —— 数字由
 * coordsOf 算，正文才是人看得出对不对的东西。 */
const hunksOf = (coords, wanted) => {
  const byHunk = {}
  for (const one of wanted) {
    if (byHunk[one.h] === undefined) byHunk[one.h] = []
    byHunk[one.h].push(one.n)
  }
  return Object.keys(byHunk).map((h) => ({ h: parseInt(h, 10), lines: byHunk[h].sort((a, b) => a - b) }))
}
const find = (coords, sign, text, h) => coords.filter((one) => one.sign === sign && one.text === sign + text && (h === undefined || one.h === h))

const spy = []
const H = makeHost(spy)
const call = async (payload) => await H('git/stage-lines')(Object.assign({ sessionId: 's97', repo: R }, payload))

console.log('')
console.log('=== 1. 多 hunk 文件只暂存第 2 段 ===')
{
  await fresh("printf 'head1\\nhead2\\nB1\\nB2\\nB3\\nB4\\nB5\\nB6\\nB7\\nB8\\nB9\\nB10\\ntail1\\n' > multi.txt")
  await sh("cd " + R + " && sed -i 's/^head2$/head2-fixed/' multi.txt && sed -i 's/^B9$/B9-fixed/' multi.txt", '/tmp')
  const patch = await wtDiff('multi.txt')
  const coords = coordsOf(patch)
  const second = coords.filter((one) => one.h === 1 && (one.sign === '-' || one.sign === '+'))
  const atCount = patch.split('\n').filter((line) => line.indexOf('@@ ') === 0).length
  check('这份补丁有两段（两处相距很远的改动各成一段，实际 ' + String(atCount) + ' 处 `@@`）', atCount === 2)
  const worktreeBefore = await wtOf('multi.txt')
  const reply = await call({ mode: 'worktree', path: 'multi.txt', hunks: hunksOf(coords, second) })
  check('答复 ok:true（实际 error=' + String(reply.error) + ' stderr=' + String(reply.stderr) + '）', reply.ok === true)
  check('只应用了第 2 段、kept=2（一删一加）',
    Array.isArray(reply.applied) && reply.applied.length === 1 && reply.applied[0].h === 1 && reply.applied[0].kept === 2)
  check('增删数 += 1 / −= 1（答复自己报的就是这次写进索引的量）',
    reply.counts != null && reply.counts.added === 1 && reply.counts.removed === 1)
  const cached = await wtDiff('multi.txt', true)
  check('索引里的差异只有 B9 那一处（正文里有 B9-fixed）', cached.indexOf('+B9-fixed') >= 0)
  check('索引里的差异里没有第 1 段（head2 那一处一个字都没进索引）',
    cached.indexOf('head2-fixed') < 0 && cached.indexOf('-head2') < 0)
  check('索引里只有一段 `@@`（另一段整段没进补丁）',
    cached.split('\n').filter((line) => line.indexOf('@@ ') === 0).length === 1)
  check('git show :multi.txt 里是「旧 head2 + 新 B9-fixed」',
    (await indexOf('multi.txt')).indexOf('head2-fixed') < 0
    && (await indexOf('multi.txt')).indexOf('B9-fixed') >= 0)
  check('工作区一字未改（两处改动都还在）',
    (await wtOf('multi.txt')) === worktreeBefore
    && worktreeBefore.indexOf('head2-fixed') >= 0 && worktreeBefore.indexOf('B9-fixed') >= 0)
  check('索引与工作区之间现在只剩第 1 段未暂存',
    (await wtDiff('multi.txt')).indexOf('head2-fixed') >= 0)
  const applyCmd = spy.filter((one) => one.stdin !== undefined && one.stdin.indexOf('@@') >= 0)
  check('补丁经 stdin 进 apply（不是临时文件、不是 argv）：' + String(applyCmd.length) + ' 条',
    applyCmd.length === 1 && applyCmd[0].stdin.indexOf('+B9-fixed') >= 0)
  check('argv 是 `--no-optional-locks` 在子命令之前，apply --cached --recount --whitespace=nowarn',
    typeof reply.command === 'string'
    && reply.command.indexOf('--no-optional-locks apply --cached --recount --whitespace=nowarn') >= 0)
}

console.log('')
console.log('=== 2. 同一个 hunk 里只暂存相邻两处改动中的一处 ===')
{
  await fresh("printf 'a\\nb\\nc\\nd\\ne\\nf\\ng\\nh\\n' > f.txt")
  await sh("cd " + R + " && printf 'a\\nB2\\nc\\nC2\\nf\\ng\\nh\\n' > f.txt", '/tmp')
  const coords = coordsOf(await wtDiff('f.txt'))
  /* 一处是 b→B2，一处是 d/e→C2：同一个 hunk（中间的 c 只有一行上下文，-U3 把它们
     并成一段）。 */
  const one = find(coords, '-', 'b').concat(find(coords, '+', 'B2'))
  check('两处改动落在同一个 hunk 里（这是这一节的前提）',
    one.length === 2 && one[0].h === one[1].h && one[0].h >= 0)
  const reply = await call({ mode: 'worktree', path: 'f.txt', hunks: hunksOf(coords, one) })
  check('答复 ok:true（实际 error=' + String(reply.error) + '）', reply.ok === true)
  check('索引内容逐字正确：a B2 c d e f g h',
    (await indexOf('f.txt')) === 'a\nB2\nc\nd\ne\nf\ng\nh\n',
    JSON.stringify(await indexOf('f.txt')))
  check('另一处改动还在工作区、也还没进索引（未暂存差异里有 C2）',
    (await wtOf('f.txt')).indexOf('C2') >= 0
    && (await wtDiff('f.txt')).indexOf('+C2') >= 0)
  check('索引里没有 C2（未选中的新增没进索引）', (await indexOf('f.txt')).indexOf('C2') < 0)
  check('索引里 d、e 两行还在（未选中的删除没丢）',
    (await indexOf('f.txt')).split('\n').indexOf('d') >= 0 && (await indexOf('f.txt')).split('\n').indexOf('e') >= 0)
  check('工作区的文件一个字节没动（还是 a B2 c C2 f g h）',
    (await wtOf('f.txt')) === 'a\nB2\nc\nC2\nf\ng\nh\n')
}

console.log('')
console.log('=== 3. 取消暂存：整文件暂存后把其中一处反向出索引 ===')
{
  await fresh("printf 'a\\nb\\nc\\nd\\ne\\nf\\ng\\nh\\n' > f.txt")
  await sh("cd " + R + " && printf 'a\\nb\\nB2\\nc\\nC2\\nf\\ng\\nh\\n' > f.txt && git add -- f.txt", '/tmp')
  const headBefore = await headOf('f.txt')
  const coords = coordsOf(await wtDiff('f.txt', true))
  /* 选 -c / +C2 这一处（sed 后 C2 替换掉了 d、e 两行，-U3 里是一段两删一加）。 */
  const want = find(coords, '+', 'C2').concat(find(coords, '-', 'c'))
  const reply = await call({ mode: 'staged', path: 'f.txt', hunks: hunksOf(coords, want) })
  check('答复 ok:true（实际 error=' + String(reply.error) + ' stderr=' + String(reply.stderr) + '）', reply.ok === true)
  check('HEAD 一字未动', (await headOf('f.txt')) === headBefore)
  check('索引里 c 回来了、C2 被撤出（其余已暂存的改动还在）：a b B2 c f g h',
    (await indexOf('f.txt')) === 'a\nb\nB2\nc\nf\ng\nh\n', JSON.stringify(await indexOf('f.txt')))
  check('工作区还是读者改完的样子（C2 在、d/e 已被读者删掉）',
    (await wtOf('f.txt')) === 'a\nb\nB2\nc\nC2\nf\ng\nh\n')
  const restDiff = await wtDiff('f.txt')
  check('未暂存差异里现在只剩 C2 那一处（B2 仍暂存着：它只可能以上下文行的样子出现）',
    restDiff.indexOf('+C2') >= 0 && /(^|\n)[+-][^\n]*B2/.test(restDiff) !== true)
  /* 取消暂存现在是「按反向方向生成补丁（old = 索引，new = HEAD）+ 正向 apply」：
     反向 apply 时 git 拿补丁的老侧起点在目标里搜片段，而正向补丁的老侧内容是 HEAD
     那一版 —— 位置与内容分属两份文件，重复上下文里会打到别处（gp97 第 7 节钉的就是
     这个）。方向翻过来以后位置、内容、目标都是索引，补丁自洽。 */
  const sentReverse = spy.filter((one) => one.stdin !== undefined && one.stdin.indexOf('@@') >= 0)
  const lastPatch = sentReverse.length > 0 ? sentReverse[sentReverse.length - 1].stdin : ''
  check('不发 --reverse（补丁本身就是索引 → HEAD 的方向）',
    typeof reply.command === 'string' && reply.command.indexOf('--reverse') < 0)
  check('生成的是「索引 → HEAD」那份：选中的 +C2 变成删除（-C2）',
    lastPatch.indexOf('-C2') >= 0)
  check('未选中的 +B2 改写成上下文行（留在索引里），未选中的 -d/-e 整行丢掉（不进结果）',
    /^ B2$/m.test(lastPatch) && /^-d$/m.test(lastPatch) === false && /^-e$/m.test(lastPatch) === false)
}

console.log('')
console.log('=== 4. 重建算法的两个方向 + 整文件删除的边界 ===')
{
  /* 4a：worktree 方向 —— 未选中的删除留在索引、未选中的新增不进索引。 */
  await fresh("printf 'k1\\nk2\\nk3\\nk4\\nk5\\nk6\\n' > g.txt")
  await sh("cd " + R + " && printf 'k1\\nNEW\\nk3\\nk4\\nk6\\nEXTRA\\n' > g.txt", '/tmp')
  let coords = coordsOf(await wtDiff('g.txt'))
  const replyA = await call({ mode: 'worktree', path: 'g.txt', hunks: hunksOf(coords, find(coords, '+', 'NEW')) })
  check('4a 只选 +NEW：答复 ok:true', replyA.ok === true)
  const idxA = await indexOf('g.txt')
  check('4a 索引 = k1 k2 NEW k3 k4 k5 k6（未选的 -k2/-k5 留在索引里，+NEW 进来了）',
    idxA === 'k1\nk2\nNEW\nk3\nk4\nk5\nk6\n', JSON.stringify(idxA))
  check('4a 未选的 +EXTRA 没进索引', idxA.indexOf('EXTRA') < 0)
  check('4a 工作区还是读者改的版本', (await wtOf('g.txt')) === 'k1\nNEW\nk3\nk4\nk6\nEXTRA\n')

  /* 4b：staged 方向 —— 未选中的删除从补丁里丢掉（索引里保持删除），未选中的新增
     改写成上下文行（索引里留着）。先整文件暂存，再只把 +EXTRA 反向撤出。 */
  await sh('cd ' + R + ' && git add -- g.txt', '/tmp')
  coords = coordsOf(await wtDiff('g.txt', true))
  const replyB = await call({ mode: 'staged', path: 'g.txt', hunks: hunksOf(coords, find(coords, '+', 'EXTRA')) })
  check('4b 只撤 +EXTRA：答复 ok:true（实际 error=' + String(replyB.error) + '）', replyB.ok === true)
  const idxB = await indexOf('g.txt')
  check('4b 索引 = k1 NEW k3 k4 k6（EXTRA 撤出，k2/k5 的删除仍是已暂存）',
    idxB === 'k1\nNEW\nk3\nk4\nk6\n', JSON.stringify(idxB))
  check('4b HEAD 还是原样', (await headOf('g.txt')) === 'k1\nk2\nk3\nk4\nk5\nk6\n')

  /* 4c：整文件删除 —— 只把其中一行暂存为删除，其余行必须留在索引里（这是最容易
     被「deleted file mode」骗成「整个删掉」的边界）。 */
  await fresh("printf 'd1\\nd2\\nd3\\nd4\\n' > h.txt")
  await sh('cd ' + R + ' && rm h.txt', '/tmp')
  coords = coordsOf(await wtDiff('h.txt'))
  const replyC = await call({ mode: 'worktree', path: 'h.txt', hunks: hunksOf(coords, find(coords, '-', 'd2')) })
  check('4c 答复 ok:true（实际 error=' + String(replyC.error) + ' stderr=' + String(replyC.stderr) + '）', replyC.ok === true)
  check('4c 索引 = d1 d3 d4（只删了 d2，其余三行还在）',
    (await indexOf('h.txt')) === 'd1\nd3\nd4\n', JSON.stringify(await indexOf('h.txt')))
  check('4c HEAD 还是四行（提交没被碰）', (await headOf('h.txt')) === 'd1\nd2\nd3\nd4\n')
  check('4c 工作区仍是「这个文件被删了」', (await sh('cd ' + R + ' && test -e h.txt && echo yes || echo no', '/tmp')).out.trim() === 'no')

  /* 4d：整文件删除的取消暂存 —— 索引里已经没有这个文件，按行拆不开。宿主必须拒绝
     （说清楚），而不是给出一个「差不多」的结果。 */
  const stageAll = await sh('cd ' + R + ' && git add -A -- h.txt && git diff --cached -U3 -- h.txt', '/tmp')
  const coordsD = coordsOf(stageAll.out)
  const indexMark = (await sh('cd ' + R + ' && git ls-files -s -- h.txt; git diff --cached --name-status -- h.txt', '/tmp')).out
  const replyD = await call({ mode: 'staged', path: 'h.txt', hunks: hunksOf(coordsD, changesOf(coordsD)) })
  check('4d 索引里整个删除的文件：ok:false + 一句人话（不猜近似结果）',
    replyD.ok === false && typeof replyD.stderr === 'string' && replyD.stderr.indexOf('整个删除') >= 0)
  check('4d 索引一个字节没动（ls-files -s 与 cached 状态逐字相同）',
    (await sh('cd ' + R + ' && git ls-files -s -- h.txt; git diff --cached --name-status -- h.txt', '/tmp')).out === indexMark)
}

console.log('')
console.log('=== 5. 坏输入一律拒绝，索引一个字节不动 ===')
{
  await fresh("printf 'x1\\nx2\\nx3\\n' > q.txt && printf 'u\\n' > u.txt && git add -A && git reset -q u.txt")
  await sh("cd " + R + " && printf 'x1\\nx2-changed\\nx3\\n' > q.txt && printf 'u\\n' > u.txt", '/tmp')
  const before = await cachedNames()
  const marks = spy.length
  const cases = [
    { label: 'hunk 越界', payload: { mode: 'worktree', path: 'q.txt', hunks: [{ h: 9, lines: [0] }] } },
    { label: '行指向上下文行', payload: { mode: 'worktree', path: 'q.txt', hunks: [{ h: 0, lines: [0] }] } },
    { label: '路径越界（..）', payload: { mode: 'worktree', path: '../outside.txt', hunks: [{ h: 0, lines: [1] }] } },
    { label: '绝对路径', payload: { mode: 'worktree', path: '/etc/passwd', hunks: [{ h: 0, lines: [1] }] } },
    { label: '未跟踪文件', payload: { mode: 'worktree', path: 'u.txt', hunks: [{ h: 0, lines: [0] }] } },
    { label: 'mode 不对', payload: { mode: 'commit', path: 'q.txt', hunks: [{ h: 0, lines: [1] }] } },
    { label: 'hunks 不是数组', payload: { mode: 'worktree', path: 'q.txt', hunks: 'nope' } },
    { label: '行序号是负数', payload: { mode: 'worktree', path: 'q.txt', hunks: [{ h: 0, lines: [-1] }] } },
  ]
  for (const one of cases) {
    const reply = await call(one.payload)
    check(one.label + '：ok:false + 中文说明（实际 error=' + String(reply.error) + '）',
      reply.ok === false && typeof reply.stderr === 'string' && reply.stderr.length > 0)
  }
  const after = await cachedNames()
  check('索引前后一致（git diff --cached --name-only 逐字相同）', before === after)
  const applied = spy.slice(marks).filter((one) => one.stdin !== undefined && one.stdin.indexOf('--- a/') >= 0)
  check('一次 git apply 都没跑（spy 里没有任何带补丁前缀的 stdin）', applied.length === 0)
}

console.log('')
console.log('=== 6. 成功后读缓存失效 + 进「命令」页 ===')
{
  await fresh("printf 'r1\\nr2\\nr3\\n' > r.txt")
  await sh("cd " + R + " && printf 'r1\\nr2-changed\\nr3\\n' > r.txt", '/tmp')
  const refRuns = (from) => spy.slice(from).filter((one) => one.command.indexOf('for-each-ref') >= 0).length
  let mark = spy.length
  await H('git/refs')({ sessionId: 's97', repo: R })
  await H('git/refs')({ sessionId: 's97', repo: R })
  check('git/refs 问两次只跑一次 for-each-ref（cached 的 refs 那一格）', refRuns(mark) === 1, refRuns(mark))

  const coords = coordsOf(await wtDiff('r.txt'))
  const reply = await call({ mode: 'worktree', path: 'r.txt', hunks: hunksOf(coords, changesOf(coords)) })
  check('这次按行暂存成功', reply.ok === true)
  mark = spy.length
  await H('git/refs')({ sessionId: 's97', repo: R })
  check('成功之后读缓存失效：git/refs 下一问真的重跑', refRuns(mark) === 1, refRuns(mark))

  /* 「命令」页：cmdrec 的内存环形就是那一页的事实源（76-cmdlog.js 的口）。 */
  const log = await H('git/command-log')({ sessionId: 's97', repo: R, sessionCwd: R })
  const rows = log != null && Array.isArray(log.commands) ? log.commands : []
  const mine = rows.filter((one) => String(one.description).indexOf('按行暂存') === 0)
  check('「命令」页记下了这次动作（desc 以「按行暂存」开头，实际 ' + String(mine.length) + ' 条）',
    mine.length >= 1)
  check('记的是 apply --cached 那条命令（读者看得到跑了什么）',
    mine.length >= 1 && String(mine[0].command).indexOf('apply --cached') >= 0)
}

console.log('')
console.log('=== 7. 反向锚点：两段已暂存 + 重复上下文块，只勾靠后那段（回归「打到别处」） ===')
{
  /* 这一条钉的是 review 找出的最严重那个 bug：取消暂存时 `@@` 的老侧起点如果按
     「前面留下的段」重算，而真正要打的索引根本没变过，差出来的几行会让 git 在
     重复上下文块里把改动打到**另一块**上（exit 0、stderr 空，未勾的那行被撤掉、
     勾中的没动）。文件里刻意放两块完全相同的 7 行；索引先插 8 行（让人为差出来的
     那几行正好落在第一块上），再把两块里的 alpha 都改成 alphaB。

     fixture 的几何是算过的：第二块的原文在索引里从第 27 行起，而重算出来的错误
     起点是第 19 行 —— 正好是第一块的位置。修好之后起点是 27，打中的才是第二块。 */
  const block = ['m1', 'm2', 'm3']
  const pad = (list) => list.join('\n') + '\n'
  /* 文件内容用 node 写：\n 在这条 shell 引号链里太容易走样。 */
  await fresh("printf 'base\\n' > base.txt")
  fs.writeFileSync(R + '/dup.txt', pad(['p1', 'p2', 'p3', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7',
    ...block, 'alpha', 'x', 'y', 'z', 'GAP',
    ...block, 'alpha', 'x', 'y', 'z', 'tail']))
  await sh('cd ' + R + ' && git add -A && git commit -qm dup-base', '/tmp')
  const inserted = ['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8']
  const indexWant = pad(['p1', 'p2', 'p3', ...inserted, 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7',
    ...block, 'alphaB', 'x', 'y', 'z', 'GAP',
    ...block, 'alphaB', 'x', 'y', 'z', 'tail'])
  fs.writeFileSync(R + '/dup.txt', indexWant)
  await sh('cd ' + R + ' && git add -- dup.txt', '/tmp')
  const coords = coordsOf(await wtDiff('dup.txt', true))
  const last = coords.filter((one) => one.change === true && one.h === 2)
  check('这份补丁有三段（插入 + 两处同样的修改），且最后一段在重复块上', last.length === 2)
  const reply = await call({ mode: 'staged', path: 'dup.txt', hunks: hunksOf(coords, last) })
  check('答复 ok:true（实际 error=' + String(reply.error) + ' stderr=' + String(reply.stderr) + '）', reply.ok === true)
  const got = await indexOf('dup.txt')
  const expect = pad(['p1', 'p2', 'p3', ...inserted, 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7',
    ...block, 'alphaB', 'x', 'y', 'z', 'GAP',
    ...block, 'alpha', 'x', 'y', 'z', 'tail'])
  check('索引内容逐字正确：第一块保持 alphaB（没被碰），第二块撤回 alpha',
    got === expect)
  check('第一块一个字没动（重复上下文里最容易被打错的那一处）',
    got.indexOf('alphaB\nx\ny\nz\nGAP') >= 0)
  check('HEAD 没被碰（还是两块都是 alpha）',
    (await headOf('dup.txt')).indexOf('alphaB') < 0)
}

console.log('')
console.log('=== 8. 最后一行没有换行符：改写后说明行会粘行 —— 整件拒，索引不动 ===')
{
  /* 未暂存方向：索引 `x\na`（a 无换行），工作区 `x\nb\nc`。只勾 +b → 未勾的 -a 要
     改写成语境行，而紧跟它的 `\ No newline` 会让后面的 +b/+c 粘上去（实测
     x\na\nb → x\nbc\n）。 */
  await fresh("printf 'x\\na' > f.txt")
  await sh("cd " + R + " && printf 'x\\nb\\nc\\n' > f.txt", '/tmp')
  let coords = coordsOf(await wtDiff('f.txt'))
  const replyForward = await call({ mode: 'worktree', path: 'f.txt', hunks: hunksOf(coords, find(coords, '+', 'b')) })
  check('未暂存方向：ok:false + error no-newline（不是 apply-failed，也不是假装成功）',
    replyForward.ok === false && replyForward.error === 'no-newline')
  check('那句人话点明「两行会粘在一起」并指路整体暂存',
    typeof replyForward.stderr === 'string'
    && replyForward.stderr.indexOf('粘在一起') >= 0 && replyForward.stderr.indexOf('整体') >= 0)
  check('索引一个字节没动（还是 x\\na，a 无换行）', (await indexOf('f.txt')) === 'x\na')

  /* 已暂存方向：HEAD `x\na`（a 无换行），索引 `x\na\nb`。只勾 -a 取消暂存 →
     生成的反向补丁里未勾的 +a 改写成语境行，说明行（跟着原 -a）后面还有上下文行
     → 同样会粘。 */
  await fresh("printf 'x\\na' > f.txt")
  await sh("cd " + R + " && printf 'x\\na\\nb\\n' > f.txt && git add -- f.txt", '/tmp')
  coords = coordsOf(await wtDiff('f.txt', true))
  const replyBack = await call({ mode: 'staged', path: 'f.txt', hunks: hunksOf(coords, find(coords, '-', 'a')) })
  check('已暂存方向：ok:false + error no-newline', replyBack.ok === false && replyBack.error === 'no-newline')
  check('索引一个字节没动（还是 x\\na\\nb）', (await indexOf('f.txt')) === 'x\na\nb\n')

  /* 同一条补丁整段勾上（合法形状：说明行后面只有另一侧的行）→ 照常应用，
     索引 == HEAD。这一条守住「别把能做的也一起拒了」。 */
  coords = coordsOf(await wtDiff('f.txt', true))
  const replyAll = await call({ mode: 'staged', path: 'f.txt', hunks: hunksOf(coords, changesOf(coords)) })
  check('整段勾上（说明行后面只剩另一侧的行）照常成功', replyAll.ok === true)
  check('索引回到 HEAD 的内容（x\\na，a 无换行）', (await indexOf('f.txt')) === 'x\na')
}

console.log('')
console.log('=== 9. 整侧勾满：真删除 / 真退成未跟踪，不是空文件 ===')
{
  /* 未暂存方向：工作区把整个文件删了，全选 → 索引里这个文件应该**没有**（状态 D），
     不是一个空 blob（M）。 */
  await fresh("printf 'd1\\nd2\\nd3\\nd4\\n' > h.txt")
  await sh('cd ' + R + ' && rm h.txt', '/tmp')
  let coords = coordsOf(await wtDiff('h.txt'))
  const replyDel = await call({ mode: 'worktree', path: 'h.txt', hunks: hunksOf(coords, changesOf(coords)) })
  check('整文件删除全选：ok:true', replyDel.ok === true)
  check('索引里这个文件没了（git ls-files 不再列出它）',
    (await sh('cd ' + R + ' && git ls-files -- h.txt', '/tmp')).out.trim() === '')
  check('索引与 HEAD 之间是一条真正的「删除文件」补丁（deleted file mode，不是 M）',
    (await wtDiff('h.txt', true)).indexOf('deleted file mode') >= 0)
  check('工作区那份删除照旧（文件还是不在了）',
    (await sh('cd ' + R + ' && test -e h.txt && echo yes || echo no', '/tmp')).out.trim() === 'no')

  /* 已暂存方向：新文件整份在索引里，全选撤出 → 退回未跟踪（索引里没有它），
     不是一个空文件（A）。 */
  await fresh("printf 'z\\n' > base.txt")
  await sh("cd " + R + " && printf 'n1\\nn2\\nn3\\n' > n.txt && git add -- n.txt", '/tmp')
  coords = coordsOf(await wtDiff('n.txt', true))
  const replyAdd = await call({ mode: 'staged', path: 'n.txt', hunks: hunksOf(coords, changesOf(coords)) })
  check('新文件全选撤出：ok:true', replyAdd.ok === true)
  check('索引里这个文件没了（回到未跟踪，不是一个空文件）',
    (await sh('cd ' + R + ' && git ls-files -- n.txt', '/tmp')).out.trim() === '')
  check('git 眼里它是未跟踪（?? n.txt），不是「已暂存的新文件」',
    (await sh('cd ' + R + ' && git status --porcelain -- n.txt', '/tmp')).out.trim() === '?? n.txt')
  check('文件本身还在工作区（内容一字没动）', (await wtOf('n.txt')) === 'n1\nn2\nn3\n')

  /* 局部选择那条路没被整侧接管：新文件只撤其中一行 → 索引留下另外两行。 */
  await sh('cd ' + R + ' && git add -- n.txt', '/tmp')
  coords = coordsOf(await wtDiff('n.txt', true))
  const partial = await call({ mode: 'staged', path: 'n.txt', hunks: hunksOf(coords, find(coords, '+', 'n2')) })
  check('新文件只撤一行：ok:true，索引留下 n1 与 n3（不是整个删掉）',
    partial.ok === true && (await indexOf('n.txt')) === 'n1\nn3\n')
}

console.log('')
if (failed > 0) {
  console.log('✗ ' + String(failed) + ' 条不符合预期')
  process.exit(1)
}
console.log('（gp97 全部通过）')
