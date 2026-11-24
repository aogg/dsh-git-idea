#!/usr/bin/env node
/* gp98 — git/diff-all（一页看全部差异）的宿主半套件。
 *
 * 这一条 RPC 回答的是「这一批改动全摊平是什么样」：
 *   { sessionId, repo?, mode: 'worktree'|'staged'|'commit'|'range'|'local', ref?, context? }
 *   → { ok:true, files:[{path, from, status, patch, added, removed, binary, empty,
 *      truncated, untracked}], totalFiles, truncated, untrackedSkipped }
 *
 * 契约里最要紧的两条是「一次 spawn，不是 N 次」和「截断要能被客户端看出来」——
 * 一个文件起一个 git 进程在几十个文件时就是几十次 fork，那是这个功能能不能用的分界；
 * 而给了半份补丁却不说，比少列一个文件更误导。所以本套件两边都钉：
 *   1. 5 个改动文件 → 5 段，路径与增删数正确，**整批只用一次 `git diff`**；
 *   2. context:0 的正文没有上下文行、context:3 有（同一个 diffArgv 的 -U 参数）；
 *   3. 删除的文件（D）与改名的文件（R + from）都认得出来；
 *   4. 二进制文件标 binary、不给正文、不报增删；
 *   5. 未跟踪文件进列表，且一次最多列 20 个（多的如实说「还有 N 个没列出」）；
 *   6. 总量封顶时 truncated 为真，超预算的那些文件仍在清单里（路径与增删数都在）——
 *      客户端靠它说「其余 N 个文件没展开」。
 *
 * 跑法：node test/gp98-diff-all-host-test.mjs（GP_SRC 指向要测的 host 拼接产物）。 */

import fs from 'node:fs'
import { spawn } from 'node:child_process'

const body = fs.readFileSync(process.env.GP_SRC || new URL('../dist/host.js', import.meta.url).pathname, 'utf8')

let failed = 0
const check = (label, value) => {
  if (value !== true) failed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label + (value ? '' : '   ← 不符合预期'))
}

const TOP = '/tmp/gp98-top'
const R = TOP + '/repo'
const HOME = '/tmp/gp98-home'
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
    c.stdin.end()
  })
}

/* 宿主的 shell 层原样交给 sh -c；spy 记每条命令 —— 「只 spawn 一次」靠它作证。
 * 环境按主机自带的 git 与临时 HOME 走，不读宿主机全局配置。 */
function makeHost(spy) {
  function runShell(spec) {
    if (spy !== undefined) spy.push({ command: spec.command, workdir: spec.workdir })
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

/* 一个补丁正文里「第一段 `@@` 之后」的行（断言上下文行时只看这一段，文件头里的
 * `---`/`+++` 不算）。 */
function bodyLines(patch) {
  const lines = patch.split('\n')
  const at = lines.findIndex((line) => line.indexOf('@@ ') === 0)
  return at < 0 ? [] : lines.slice(at + 1).filter((line) => line.length > 0)
}
const fileOf = (reply, path) => reply.files.find((one) => one.path === path)
const diffSpawns = (spy, from) => spy.slice(from)
  .filter((one) => /'diff'/.test(one.command) && one.command.indexOf('--no-index') < 0).length

await sh('rm -rf ' + TOP + ' ' + HOME + ' && mkdir -p ' + HOME + ' ' + R)
const base = await sh(
  'cd ' + R + ' && git init -q -b main && git config user.email t@t && git config user.name T'
  + " && printf 'a\\nb\\nc\\nd\\ne\\n' > m1.txt"
  + " && printf 'p\\nq\\nr\\ns\\nt\\n' > m2.txt"
  + " && printf 'v\\nw\\nx\\ny\\nz\\n' > m3.txt"
  + " && printf 'gone\\nbytes\\n' > d.txt"
  + " && printf 'old\\nname\\n' > old.txt"
  + " && head -c 400 /dev/urandom > bin.dat"
  + ' && git add -A && git commit -qm base',
  '/tmp')
if (base.code !== 0) {
  console.error('fixture 建不起来：' + base.err)
  process.exit(1)
}

/* 五处改动：三个修改、一个删除、一个二进制。 */
const changed = await sh(
  'cd ' + R + ' && sed -i "s/^c$/c-changed/" m1.txt && sed -i "s/^q$/q-changed/" m2.txt && sed -i "s/^x$/x-changed/" m3.txt'
  + ' && rm d.txt && head -c 400 /dev/urandom > bin.dat',
  '/tmp')
if (changed.code !== 0) {
  console.error('改动没造出来：' + changed.err)
  process.exit(1)
}

console.log('')
console.log('=== 1. 五个改动文件：五段、路径与增删数、整批只用一次 git diff ===')
{
  const spy = []
  const H = makeHost(spy)
  const mark = spy.length
  const reply = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'worktree', context: 0 })
  check('答复 ok:true（实际 error=' + String(reply.error) + ' stderr=' + String(reply.stderr) + '）', reply.ok === true)
  const names = reply != null && Array.isArray(reply.files) ? reply.files.map((one) => one.path) : []
  check('五段、按路径排序（实际 ' + names.join(',') + '）',
    names.join(',') === 'bin.dat,d.txt,m1.txt,m2.txt,m3.txt')
  check('totalFiles = 5', reply.totalFiles === 5)
  const m1 = fileOf(reply, 'm1.txt')
  check('m1.txt：状态 M、+1 −1、正文是那个 hunk',
    m1 != null && m1.status === 'M' && m1.added === 1 && m1.removed === 1 && m1.patch.indexOf('+c-changed') >= 0)
  const m2 = fileOf(reply, 'm2.txt')
  const m3 = fileOf(reply, 'm3.txt')
  check('m2.txt / m3.txt 各一段，增删数都对',
    m2 != null && m2.added === 1 && m2.removed === 1 && m3 != null && m3.added === 1 && m3.removed === 1)
  check('删除的文件：状态 D、+0 −2、路径取自 `--- a/d.txt`（`+++` 那边是 /dev/null）',
    fileOf(reply, 'd.txt') != null && fileOf(reply, 'd.txt').status === 'D'
    && fileOf(reply, 'd.txt').added === 0 && fileOf(reply, 'd.txt').removed === 2)
  check('整批只用了一次 `git diff`（不分文件起进程，实际 ' + String(diffSpawns(spy, mark)) + ' 次）',
    diffSpawns(spy, mark) === 1)
  check('truncated 为假（这些正文都装得下）', reply.truncated === false)
  check('readTruncated 为假（传输层没把整批读截断，这两个标记分开说）',
    reply.readTruncated === false)
  check('四个文本文件的 patch 都以 `diff --git ` 开头（切段用的是它）',
    ['d.txt', 'm1.txt', 'm2.txt', 'm3.txt'].every((p) => fileOf(reply, p).patch.indexOf('diff --git ') === 0))
}

console.log('')
console.log('=== 2. context:0 没有上下文行，context:3 有 ===')
{
  const H = makeHost([])
  const zero = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'worktree', context: 0 })
  const three = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'worktree', context: 3 })
  const m1Zero = bodyLines(fileOf(zero, 'm1.txt').patch)
  const m1Three = bodyLines(fileOf(three, 'm1.txt').patch)
  check('context:0 的正文只有 - / + 行（没有一格以空格开头）',
    m1Zero.length > 0 && m1Zero.every((line) => line.charAt(0) === '-' || line.charAt(0) === '+'))
  check('context:3 的正文带上下文行（至少两格以空格开头）',
    m1Three.filter((line) => line.charAt(0) === ' ').length >= 2)
  check('两种读的增删数一样（上下文不影响账）',
    fileOf(zero, 'm1.txt').added === fileOf(three, 'm1.txt').added
    && fileOf(zero, 'm1.txt').removed === fileOf(three, 'm1.txt').removed)
  check('`@@` 头也跟着上下文走（-U0 是 `@@ -3 +3 @@` 这种形状）',
    /^@@ -\d+ \+\d+ @@/m.test(fileOf(zero, 'm1.txt').patch))
  check('答复把 context 原样带回来（客户端用它判断读的是哪一份）',
    zero.context === 0 && three.context === 3)
}

console.log('')
console.log('=== 3. 二进制文件：标 binary、无正文、不报增删 ===')
{
  const H = makeHost([])
  const reply = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'worktree', context: 3 })
  const bin = fileOf(reply, 'bin.dat')
  check('bin.dat 在清单里且 binary:true（实际 ' + JSON.stringify(bin != null ? { bin: bin.binary, added: bin.added, removed: bin.removed, len: bin.patch.length } : null) + '）',
    bin != null && bin.binary === true)
  check('二进制不给正文（patch 是空串 —— 把字节串交给渲染器只会是乱码）',
    bin != null && bin.patch === '')
  check('二进制的增删数是 0 / 0（数不出来就别编一个数字）',
    bin != null && bin.added === 0 && bin.removed === 0)
  check('二进制不算「太长没展开」（truncated 为假）', bin != null && bin.truncated === false)
}

console.log('')
console.log('=== 4. 删除与改名都认得出来 ===')
{
  /* 删除：上面已经验过 worktree 那一路；这里补 staged 的「删除 + 改名」两条一起。 */
  await sh('cd ' + R + ' && git add -A && git mv old.txt new.txt', '/tmp')
  const H = makeHost([])
  const reply = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'staged', context: 0 })
  check('staged 读 ok:true', reply.ok === true)
  const renamed = fileOf(reply, 'new.txt')
  check('改名认成一条（路径是新的、from 是旧的、状态 R）',
    renamed != null && renamed.from === 'old.txt' && renamed.status === 'R')
  check('改名的那一段带着 rename from/to 的正文（组头点开能看到换名这件事）',
    renamed != null && renamed.patch.indexOf('rename from old.txt') >= 0 && renamed.patch.indexOf('rename to new.txt') >= 0)
  check('原来的路径不再单独出现成一条「删除」',
    fileOf(reply, 'old.txt') === undefined)
  const deleted = fileOf(reply, 'd.txt')
  check('staged 里的删除也认成 D（`+++ /dev/null` 那一路）',
    deleted != null && deleted.status === 'D' && deleted.removed === 2)
}

console.log('')
console.log('=== 5. 未跟踪文件：进列表，一次最多 20 个 ===')
{
  const many = await sh('cd ' + R + ' && for i in $(seq 1 25); do printf "u%s\\n" "$i" > "new$i.txt"; done', '/tmp')
  if (many.code !== 0) console.error('未跟踪文件没造出来：' + many.err)
  const spy = []
  const H = makeHost(spy)
  const mark = spy.length
  const reply = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'worktree', context: 0 })
  const untracked = reply.files.filter((one) => one.untracked === true)
  check('未跟踪文件进了列表（实际 ' + String(untracked.length) + ' 个）', untracked.length === 20)
  check('多的如实说：untrackedSkipped = 5', reply.untrackedSkipped === 5)
  check('未跟踪那几条状态是 A、正文以 `+` 起（它们是新增）',
    untracked.every((one) => one.status === 'A' && one.patch.indexOf('new file mode') >= 0 && one.added === 1))
  check('未跟踪的读法就是 `--no-index /dev/null <路径>`（复用现有分支，实际 '
    + String(spy.slice(mark).filter((one) => one.command.indexOf('--no-index') >= 0).length) + ' 次）',
    spy.slice(mark).filter((one) => one.command.indexOf('--no-index') >= 0).length === 20)
  check('已跟踪的整批读仍然只有一次 `git diff`（spawn 没跟着文件数涨）',
    diffSpawns(spy, mark) === 1)
}

console.log('')
console.log('=== 6. 总量封顶：truncated 为真，超预算的文件仍在清单里 ===')
{
  await sh('rm -rf ' + R + ' && mkdir -p ' + R + ' && cd ' + R + ' && git init -q -b main'
    + ' && git config user.email t@t && git config user.name T'
    + ' && for i in $(seq 1 30); do seq 1 200 > "f$i.txt"; done'
    + ' && git add -A && git commit -qm base'
    + ' && for i in $(seq 1 30); do sed -i "s/^/c/" "f$i.txt"; done', '/tmp')
  const spy = []
  const H = makeHost(spy)
  const mark = spy.length
  const reply = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'worktree', context: 0 })
  check('30 个文件都在清单里（totalFiles = ' + String(reply.totalFiles) + '）',
    reply.totalFiles === 30 && Array.isArray(reply.files) && reply.files.length === 30)
  check('truncated 为真（客户端靠它说「其余没展开」）', reply.truncated === true)
  const withBody = reply.files.filter((one) => one.patch.length > 0)
  const without = reply.files.filter((one) => one.patch.length === 0)
  check('装得下的给了正文（' + String(withBody.length) + ' 个）、超预算的没有正文（' + String(without.length) + ' 个）',
    withBody.length > 0 && without.length > 0)
  const totalLines = withBody.reduce((sum, one) => sum + one.patch.split('\n').length, 0)
  check('正文总行数不超过一页的上限 6000（实际 ' + String(totalLines) + '）', totalLines <= 6000)
  check('没有正文的那些自己被标了 truncated（客户端逐组说明用）',
    without.every((one) => one.truncated === true))
  check('没给正文的文件仍然有路径与增删数（清单不缺人）',
    without.every((one) => one.path.length > 0 && one.added === 200 && one.removed === 200))
  check('整批仍然只 spawn 一次 `git diff`（30 个文件也没有 30 个进程，实际 '
    + String(diffSpawns(spy, mark)) + ' 次）', diffSpawns(spy, mark) === 1)
}

console.log('')
console.log('=== 7. commit / range 的整批读 ===')
{
  await sh('rm -rf ' + R + ' && mkdir -p ' + R + ' && cd ' + R + ' && git init -q -b main'
    + ' && git config user.email t@t && git config user.name T'
    + " && printf 'a\\nb\\nc\\n' > c1.txt"
    + ' && git add -A && git commit -qm one'
    + " && printf 'a\\nB\\nc\\n' > c1.txt && printf 'n\\n' > c2.txt && git add -A && git commit -qm two", '/tmp')
  const head = (await sh('cd ' + R + ' && git rev-parse HEAD', '/tmp')).out.trim()
  const parent = (await sh('cd ' + R + ' && git rev-parse HEAD~1', '/tmp')).out.trim()
  const H = makeHost([])
  const one = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'commit', ref: head, context: 0 })
  check('commit 模式 ok:true、列出这次提交改的两个文件',
    one.ok === true && one.files.length === 2
    && fileOf(one, 'c1.txt') != null && fileOf(one, 'c2.txt') != null)
  check('commit 模式里 c1.txt 是 M、c2.txt 是 A（新增的那一个认得出）',
    fileOf(one, 'c1.txt').status === 'M' && fileOf(one, 'c2.txt').status === 'A')
  const range = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'range', ref: parent + '..' + head, context: 0 })
  check('range 模式 ok:true，files 与 commit 模式一致（同一段改动的合计）',
    range.ok === true && range.files.length === 2)
  const bad = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'commit', ref: 'not-a-hash' })
  check('commit 模式 ref 不是 hash：ok:false + invalid-ref（一条 git 都不跑）',
    bad.ok === false && bad.error === 'invalid-ref')
  const wrongMode = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'untracked' })
  check('mode 不在名单里：ok:false + unknown-mode', wrongMode.ok === false && wrongMode.error === 'unknown-mode')
}

console.log('')
console.log('=== 8. 冲突：不进 files，只报个数 ===')
{
  /* 一次真冲突（UU）：工作区那一路是 `diff --cc` 的合并对比（`@@@` 三列），既不
     能按普通补丁切段、也不能按单侧数增删；`--cached` 那一路只有一行
     `* Unmerged path <路径>`（索引里没有 stage 0）。两条都只该报个数，不该混进
     files 让客户端把它当普通补丁画。 */
  await sh('rm -rf ' + R + ' && mkdir -p ' + R + ' && cd ' + R + ' && git init -q -b main'
    + ' && git config user.email t@t && git config user.name T'
    + " && printf 'a\\nb\\nc\\n' > f.txt && printf 'g1\\n' > g.txt && git add -A && git commit -qm one"
    + ' && git checkout -q -b other && printf "a\\nX\\nc\\n" > f.txt && git commit -qam other'
    + ' && git checkout -q main && printf "a\\nY\\nc\\n" > f.txt && git commit -qam main'
    + ' && (git merge other >/dev/null 2>&1 || true)'
    + " && printf 'g1-changed\\n' > g.txt", '/tmp')
  const H = makeHost([])
  const work = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'worktree', context: 0 })
  check('worktree 读 ok:true（冲突不影响别的文件）', work.ok === true)
  check('冲突数 = 1（`diff --cc` 的那一段被认出来了）', work.conflicts === 1)
  check('冲突文件不进 files（它是三方对比，不是补丁）', fileOf(work, 'f.txt') === undefined)
  check('同一批里的普通改动照常列出（g.txt 在）',
    work.files.length === 1 && fileOf(work, 'g.txt') != null && fileOf(work, 'g.txt').added === 1)
  const staged = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'staged', context: 0 })
  check('staged 读也报同一个冲突数（`* Unmerged path` 那一路数出来），不是看到 0',
    staged.ok === true && staged.conflicts === 1)
  check('staged 读的 files 里同样没有那个冲突文件', fileOf(staged, 'f.txt') === undefined)
}

console.log('')
console.log('=== 9. 带引号的路径（引号 / 反斜杠）：解出来，别整段静默丢掉 ===')
{
  /* `core.quotePath=false` 只放过非 ASCII：路径里带 `"` 或反斜杠时 git 仍然把整个
     路径包进双引号做 C 风格转义。不按 git 的规则解引号，这一段就「没有路径」，会被
     整段丢掉 —— 文件从聚合页里静默消失（页头 N 个文件也比变更页角标少）。 */
  await sh('rm -rf ' + R + ' && mkdir -p ' + R + ' && cd ' + R + ' && git init -q -b main'
    + ' && git config user.email t@t && git config user.name T'
    + ' && printf "one\\n" > "weird\\"name.txt"'
    + ' && printf "two\\n" > "back\\\\slash.txt"'
    + ' && printf "plain\\n" > plain.txt && git add -A && git commit -qm base'
    + ' && printf "one-changed\\n" > "weird\\"name.txt"'
    + ' && printf "two-changed\\n" > "back\\\\slash.txt"', '/tmp')
  const H = makeHost([])
  const reply = await H('git/diff-all')({ sessionId: 's98', repo: R, mode: 'worktree', context: 0 })
  check('答复 ok:true', reply.ok === true)
  const names = reply.files.map((one) => one.path)
  check('带双引号的名字解出来了（实际：' + names.join(' , ') + '）',
    names.indexOf('weird"name.txt') >= 0)
  check('带反斜杠的名字也解出来了', names.indexOf('back\\slash.txt') >= 0)
  check('两段的正文与增删数都对（不是「有名字没内容」）',
    fileOf(reply, 'weird"name.txt').added === 1 && fileOf(reply, 'weird"name.txt').removed === 1
    && fileOf(reply, 'back\\slash.txt').added === 1)
  check('readTruncated 为假（没有因为解析失败把整段丢掉）', reply.readTruncated === false)
  check('两个文件都在清单里（totalFiles = 2）', reply.totalFiles === 2)
}

console.log('')
if (failed > 0) {
  console.log('✗ ' + String(failed) + ' 条不符合预期')
  process.exit(1)
}
console.log('（gp98 全部通过）')
