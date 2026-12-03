import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

/* ═══ gp114：读命令也进「命令」页 + 读 / 变更分环分文件 ═══
 *
 * 需求原话：「加上读命令，而且要实现离线缓存」。本套件钉宿主这一半：
 *
 *   1. 中央执行层挂钩：git() / gitC() / gitNet() 共用的 shellGit 给读命令记一条
 *      kind:'read'，desc 按子命令映射（log / status / diff / show / for-each-ref /
 *      worktree list / shortlog / blame / remote / tag / …），未知子命令回退成命令名；
 *      调用点可用 options.label 覆盖。
 *   2. 不重复记：变更类命令本来就由 cmdrecBegin / cmdrecGit 包着记；中央层发现
 *      「当前已在变更作用域里」就跳过 —— 一次 stage 只留一行 kind:'change'，不会多
 *      一条同命令的读记录。作用域在抛错时也必须关掉（try/finally），否则后面的读
 *      全被吞掉。
 *   3. 配置写入不进这一页（git config <键> <值>），配置读取照常记成「读配置」。
 *   4. 配额：变更 / 读各一只 2000 的环，灌满读记录后变更记录仍在；两份 JSONL 各写
 *      各的文件（变更沿用旧文件名，读另开一份），读文件再大也挤不掉变更文件。
 *   5. JSONL 向后兼容：旧行没有 kind 字段按 change 算；带 kind:'read' 的行按 read。
 *   6. 记录本身不新增子进程：一次 git 读仍然只起那一个 git 进程，记录只进内存队列。
 *
 * 前面 1-3 用真宿主 body + 真临时仓库跑（RPC 端到端）；4-6 里配额 / 解析 / 映射
 * 用 77 片段直接求值（不起进程），进程数用 shell spy 数。
 */

let failed = 0
const ok = function (label, value, detail) {
  if (value !== true) failed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label
    + (value ? '' : '   ← 不符合预期' + (detail === undefined ? '' : '；实际 ' + JSON.stringify(detail))))
}
const eq = function (label, actual, want) {
  const same = JSON.stringify(actual) === JSON.stringify(want)
  ok(label, same, { actual: actual, want: want })
  return same
}
const ROOT = new URL('..', import.meta.url).pathname
const HOME = path.join(os.tmpdir(), 'gp114-home-' + String(process.pid))
const REPO = path.join(os.tmpdir(), 'gp114-repo-' + String(process.pid))
const GLOBAL = path.join(HOME, '.gitconfig')

function makeBody(env, spy) {
  const shellEnv = Object.assign({}, process.env, {
    DSH_HOME: HOME + '/.dsh', HOME: HOME, GIT_CONFIG_GLOBAL: GLOBAL,
    GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  }, env)
  function runShell(spec) {
    if (spy !== undefined) spy.push(spec.command)
    return new Promise((res) => {
      const c = spawn('sh', ['-c', spec.command], { cwd: spec.workdir, env: shellEnv })
      let o = '', e = ''
      c.stdout.on('data', b => o += b); c.stderr.on('data', b => e += b)
      c.on('error', er => res({ exitCode: null, stdout: { text: o }, stderr: { text: String(er.message) } }))
      c.on('close', x => res({ exitCode: x, stdout: { text: o }, stderr: { text: e } }))
    })
  }
  const handlers = new Map()
  const ctx = {
    get: n => (n === 'shell' ? { resolve: r => r, run: runShell } : undefined),
    effect(cb) { const d = cb(); return typeof d === 'function' ? d : () => {} },
  }
  const harness = { handle(n, f) { handlers.set(n, f); return () => {} } }
  const body = fs.readFileSync(process.env.GP_SRC || new URL('../dist/host.js', import.meta.url).pathname, 'utf8')
  new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', body)(
    ctx, harness, console, s => Buffer.from(s, 'binary').toString('base64'),
    s => Buffer.from(s, 'base64').toString('binary'), TextEncoder, TextDecoder).apply(ctx)
  return { H: n => handlers.get(n) }
}

function sh(cmd, cwd) {
  return new Promise((res) => {
    const c = spawn('sh', ['-c', cmd], { cwd, env: Object.assign({}, process.env, {
      DSH_HOME: HOME + '/.dsh', HOME: HOME, GIT_CONFIG_GLOBAL: GLOBAL,
      GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    }) })
    let o = '', e = ''
    c.stdout.on('data', b => o += b); c.stderr.on('data', b => e += b)
    c.on('close', x => res({ code: x, out: o, err: e }))
  })
}

const SRC77 = fs.readFileSync(ROOT + 'src/host/77-cmdrec.js', 'utf8')

/* 77 片段单独求值：不起进程，只验环配额 / 解析 / 映射 / 作用域。 */
function makeRecWorld() {
  const invokes = []
  async function invoke(command) {
    invokes.push(command)
    return { exitCode: 0, stdout: '', stderr: '' }
  }
  const rec = new Function('configPath', 'invoke', 'isStr', 'shq', 'gitExe', 'repoFrom', 'workdirFor', 'liveHub', 'console', 'setTimeout', 'clearTimeout',
    SRC77 + '\nreturn {'
    + ' cmdrecBegin: cmdrecBegin, cmdrecFinish: cmdrecFinish, cmdrecFlush: cmdrecFlush,'
    + ' cmdrecPanelRows: cmdrecPanelRows, cmdrecParseTail: cmdrecParseTail,'
    + ' cmdrecReadDesc: cmdrecReadDesc, cmdrecRecordRead: cmdrecRecordRead,'
    + ' cmdrecRings: cmdrecRings,'
    + ' cmdrecDepth: function () { return cmdrecScopeDepth },'
    + ' cmdrecFiles: cmdrecFiles, CMDREC_MAX: CMDREC_MAX'
    + '}',
  )(
    async () => HOME + '/.dsh/dsh-git-idea.json',
    invoke,
    (value) => typeof value === 'string',
    (value) => "'" + String(value).replace(/'/g, "'\\''") + "'",
    'git',
    () => REPO,
    () => REPO,
    undefined,
    console,
    setTimeout,
    clearTimeout,
  )
  return { rec: rec, invokes: invokes }
}

console.log('')
console.log('=== 0｜77 片段：desc 映射、未知回退、label 覆盖、作用域与配置写 ===')
{
  const w = makeRecWorld()
  const rec = w.rec
  eq('log → 看提交历史', rec.cmdrecReadDesc(['log', '--max-count=5']), '看提交历史')
  eq('status → 看工作区状态', rec.cmdrecReadDesc(['status', '--porcelain=v1']), '看工作区状态')
  eq('diff → 看差异', rec.cmdrecReadDesc(['diff', '--', 'a.txt']), '看差异')
  eq('show → 看提交内容', rec.cmdrecReadDesc(['-c', 'core.quotePath=false', 'show', '-s', 'HEAD']), '看提交内容')
  eq('for-each-ref → 读分支树', rec.cmdrecReadDesc(['-c', 'core.quotePath=false', 'for-each-ref', 'refs/heads']), '读分支树')
  eq('worktree list → 列工作区', rec.cmdrecReadDesc(['worktree', 'list', '--porcelain']), '列工作区')
  eq('rev-list → 数领先落后', rec.cmdrecReadDesc(['-C', '/r', 'rev-list', '--left-right', '--count', 'a...b']), '数领先落后')
  eq('shortlog → 列作者', rec.cmdrecReadDesc(['--no-pager', 'shortlog', '-sne', '--all']), '列作者')
  eq('blame → 逐行追溯', rec.cmdrecReadDesc(['blame', '--porcelain', 'a.txt']), '逐行追溯')
  eq('rev-parse → 解析引用', rec.cmdrecReadDesc(['rev-parse', '--short', 'HEAD']), '解析引用')
  eq('remote -v → 读远端', rec.cmdrecReadDesc(['remote', '-v']), '读远端')
  eq('tag --points-at → 读标签', rec.cmdrecReadDesc(['tag', '--points-at', 'HEAD']), '读标签')
  eq('ls-files → 列文件', rec.cmdrecReadDesc(['ls-files', '-z']), '列文件')
  eq('cat-file → 读对象', rec.cmdrecReadDesc(['cat-file', '--batch-check']), '读对象')
  eq('未知子命令回退成命令名本身', rec.cmdrecReadDesc(['frobnicate', '--x']), 'frobnicate')

  /* 变更作用域里中央层不记（外层那次才是这一条命令的唯一一行）。 */
  const change = rec.cmdrecBegin({ sessionId: 's' }, '暂存', 'git add -- a.txt', REPO, 'change')
  ok('变更记录开作用域（depth=1）', rec.cmdrecDepth() === 1, rec.cmdrecDepth())
  ok('作用域内读入口返回 null（不重复记）', rec.cmdrecRecordRead({}, ['log', '-1'], null, {}) === null)
  rec.cmdrecFinish(change, 0)
  ok('变更结束作用域归零', rec.cmdrecDepth() === 0, rec.cmdrecDepth())
  const read = rec.cmdrecRecordRead({ sessionId: 's' }, ['log', '-1'], null, {})
  ok('作用域外读入口返回一条 kind=read 的记录', read != null && read.kind === 'read' && read.description === '看提交历史', read)
  rec.cmdrecFinish(read, 0)
  ok('读记录不占变更作用域（depth 仍为 0）', rec.cmdrecDepth() === 0, rec.cmdrecDepth())

  const labelled = rec.cmdrecRecordRead({}, ['log'], null, { label: '自定义读法' })
  ok('options.label 覆盖子命令映射', labelled != null && labelled.description === '自定义读法', labelled === null ? null : labelled.description)
  rec.cmdrecFinish(labelled, 0)

  ok('git config 写形态不记录（74-identity 的设置动作）',
    rec.cmdrecRecordRead({}, ['config', '--local', 'user.name', 'X'], null, {}) === null)
  const configRead = rec.cmdrecRecordRead({}, ['config', '--local', 'user.name'], null, {})
  ok('git config 读形态照常记成「读配置」', configRead != null && configRead.description === '读配置', configRead)
  rec.cmdrecFinish(configRead, 0)
}

console.log('')
console.log('=== 1｜配额与分文件：读环 2000 / 变更环 2000；两份 JSONL 各写各的 ===')
{
  const w = makeRecWorld()
  const rec = w.rec
  for (let i = 0; i < rec.CMDREC_MAX + 300; i += 1) {
    const one = rec.cmdrecBegin({ sessionId: 's' }, '看提交历史', 'git log -' + String(i), REPO, 'read')
    rec.cmdrecFinish(one, 0)
  }
  for (let i = 0; i < 3; i += 1) {
    const one = rec.cmdrecBegin({ sessionId: 's' }, '暂存', 'git add -- f' + String(i), REPO, 'change')
    rec.cmdrecFinish(one, 0)
  }
  eq('读环封顶 2000', rec.cmdrecRings.read.length, rec.CMDREC_MAX)
  eq('变更环 3 条一条不少（读灌满也挤不掉）', rec.cmdrecRings.change.length, 3)
  ok('变更环里仍是那三条（内容没被读记录顶掉）',
    rec.cmdrecRings.change.every(function (one) { return one.kind === 'change' && one.command.indexOf('git add -- f') === 0 }))
  ok('读环留下的是最新的那 2000 条（最旧那 300 条被淘汰）',
    rec.cmdrecRings.read[0].command === 'git log -300'
    && rec.cmdrecRings.read[rec.cmdrecRings.read.length - 1].command === 'git log -' + String(rec.CMDREC_MAX + 299),
    { first: rec.cmdrecRings.read[0].command })

  await rec.cmdrecFlush()
  const files = await rec.cmdrecFiles()
  ok('变更文件沿用旧名字 dsh-git-idea.commands.jsonl', files.change.indexOf('dsh-git-idea.commands.jsonl') >= 0, files.change)
  ok('读文件另开一份 dsh-git-idea.commands-read.jsonl', files.read.indexOf('dsh-git-idea.commands-read.jsonl') >= 0, files.read)
  ok('一次冲刷把两份文件放进同一条命令（体积检查是最多一次的后续进程）',
    w.invokes.length <= 2 && w.invokes[0].indexOf(files.change) >= 0 && w.invokes[0].indexOf(files.read) >= 0,
    { invokes: w.invokes.length })

  const rows = await rec.cmdrecPanelRows()
  const readRows = rows.rows.filter(function (one) { return one.kind === 'read' }).length
  const changeRows = rows.rows.filter(function (one) { return one.kind === 'change' }).length
  eq('合并读侧：读 2000 条 + 变更 3 条都在', [readRows, changeRows], [2000, 3])
}

console.log('')
console.log('=== 1b｜一页限流：读到爆时变更仍保底 100 条（不会切到「变更」一片空） ===')
{
  const SRC76 = fs.readFileSync(ROOT + 'src/host/76-cmdlog.js', 'utf8')
  const api76 = new Function(SRC76 + '\nreturn { cmdlogLimitRows: cmdlogLimitRows, RESERVE: CMDLOG_CHANGE_RESERVE }')()
  const merged = []
  for (let i = 0; i < 600; i += 1) {
    merged.push({ id: 'r' + String(i), time: 10000 + i, command: 'git log -' + String(i), description: '看提交历史', kind: 'read' })
  }
  /* 三条变更在很旧的尾巴上（读把最新的位置全占了）。 */
  merged.push({ id: 'c0', time: 1, command: 'git add -- a', description: '暂存', kind: 'change' })
  merged.push({ id: 'c1', time: 2, command: 'git add -- b', description: '暂存', kind: 'change' })
  merged.push({ id: 'c2', time: 3, command: 'git add -- c', description: '暂存', kind: 'change' })
  merged.sort(function (a, b) { return b.time - a.time })
  const page = api76.cmdlogLimitRows(merged, 500)
  eq('仍是一页 500 条', page.length, 500)
  eq('三条变更全被捞进这一页（不会被 600 条读挤出）',
    page.filter(function (one) { return one.kind === 'change' }).map(function (one) { return one.id }).sort(), ['c0', 'c1', 'c2'])
  ok('页首仍是最新的读记录（没有把时间序整个打乱）', page[0].id === 'r599', page[0])
  ok('保底数常量是 100（有意为之，不是随手写的）', api76.RESERVE === 100, api76.RESERVE)

  /* limit 比保底数还小的场合：总数仍不得超过 limit，变更优先，读记录让位。 */
  const small = []
  for (let i = 0; i < 20; i += 1) small.push({ id: 'sr' + String(i), time: 1000 + i, command: 'git log', description: '看提交历史', kind: 'read' })
  for (let i = 0; i < 5; i += 1) small.push({ id: 'sc' + String(i), time: 1 + i, command: 'git add -- ' + String(i), description: '暂存', kind: 'change' })
  small.sort(function (a, b) { return b.time - a.time })
  const smallPage = api76.cmdlogLimitRows(small, 10)
  eq('limit=10 时总数仍是 10', smallPage.length, 10)
  eq('5 条变更全部优先保留', smallPage.filter(function (one) { return one.kind === 'change' }).length, 5)
}

console.log('')
console.log('=== 2｜JSONL 向后兼容：旧行没有 kind → change；read 行 → read；D 段缺字段按段补 ===')
{
  const w = makeRecWorld()
  const rec = w.rec
  const oldLine = JSON.stringify({ id: 'p1', time: 1000, command: 'git add -- a', description: '暂存', cwd: '/w', exitCode: 0, source: 'panel', sessionId: 's' })
  const exitLine = JSON.stringify({ cmdrec: 'exit', id: 'p1', exitCode: 1, ms: 12 })
  const readLine = JSON.stringify({ id: 'p2', time: 2000, command: 'git log -1', description: '看提交历史', cwd: '/w', exitCode: 0, kind: 'read' })
  const parsed = rec.cmdrecParseTail('C:2\n' + oldLine + '\n' + exitLine + '\n\nD:1\n' + readLine + '\n')
  const oldRow = parsed.rows.find(function (one) { return one.id === 'p1' })
  const freshRow = parsed.rows.find(function (one) { return one.id === 'p2' })
  ok('旧行（没有 kind）按 change 读入，退出码更新行合回并带 ms',
    oldRow != null && oldRow.kind === 'change' && oldRow.exitCode === 1 && oldRow.durationMs === 12, oldRow)
  ok('新读行按 read 读入', freshRow != null && freshRow.kind === 'read', freshRow)
  const noKind = JSON.stringify({ id: 'p3', time: 3000, command: 'git status', exitCode: 0 })
  const segmentParsed = rec.cmdrecParseTail('C:0\n\nD:1\n' + noKind + '\n')
  ok('D 段里缺 kind 的行按所在段补成 read（两个来源都不丢）',
    segmentParsed.rows.length === 1 && segmentParsed.rows[0].kind === 'read', segmentParsed.rows)

  const clipped = rec.cmdrecParseTail('C:' + String(rec.CMDREC_MAX + 1) + '\n\nD:0\n')
  ok('任一文件尾部超 2000 行都报 clipped', clipped.clipped === true, clipped)
  const notClipped = rec.cmdrecParseTail('C:2\n\nD:3\n')
  ok('两份都没超就不报 clipped', notClipped.clipped === false, notClipped)
}

/* ═══════════════════════════════════════════════════════════════════════════
   真宿主 body：读命令进记录、变更不重复、配置写不进、记录不多起进程
   ═══════════════════════════════════════════════════════════════════════════ */

await sh('rm -rf ' + JSON.stringify(REPO) + ' ' + JSON.stringify(HOME) + ' && mkdir -p ' + JSON.stringify(REPO)
  + ' && cd ' + JSON.stringify(REPO) + ' && git init -q -b main'
  + ' && git config user.email t@t && git config user.name T'
  + ' && printf "one\\n" > a.txt && printf "keep\\n" > b.txt'
  + ' && git add -A && git commit -qm base'
  + ' && printf "one\\ntwo\\n" > a.txt && git add -A && git commit -qm second'
  + ' && printf "two\\nthree\\n" > a.txt', '/tmp')

{
  const spy = []
  const a = makeBody({}, spy)
  const HEAD = (await sh('git rev-parse HEAD', REPO)).out.trim()
  const base = { sessionId: 's-1', repo: REPO }

  await a.H('git/graph')(Object.assign({ maxCount: 10 }, base))
  await a.H('git/refs')(base)
  await a.H('git/worktrees')(base)
  await a.H('git/authors')(base)
  await a.H('git/diff')(Object.assign({ mode: 'worktree', path: 'a.txt' }, base))
  await a.H('git/commit-detail')(Object.assign({ hash: HEAD }, base))
  await a.H('git/blame')(Object.assign({ mode: 'worktree', path: 'a.txt' }, base))

  const log = await a.H('git/command-log')({ sessionId: 's-1', sessionCwd: REPO, limit: 500 })
  ok('git/command-log 读得到（kind 字段原样带出来）', log.ok === true && Array.isArray(log.commands), log)
  ok('答复带 workspace（客户端垫底账按它落格）', log.workspace === REPO, log.workspace)
  const rows = log.commands
  const findOne = function (needle) {
    return rows.find(function (one) { return textOfCommand(one).indexOf(needle) >= 0 })
  }
  function textOfCommand(one) { return one != null && typeof one.command === 'string' ? one.command : '' }
  ok('读记录都是 kind:read', rows.filter(function (one) { return one.kind === 'read' }).length > 0
    && rows.every(function (one) { return one.kind === 'read' || one.kind === 'change' }))
  const checks = [
    ['for-each-ref', '读分支树'],
    ['worktree list', '列工作区'],
    ['shortlog', '列作者'],
    ['blame', '逐行追溯'],
    [' log ', '看提交历史'],
    [' diff ', '看差异'],
    [' show ', '看提交内容'],
  ]
  let mapped = 0
  for (const [needle, desc] of checks) {
    const one = findOne(needle)
    if (one != null && one.kind === 'read' && one.description === desc) mapped += 1
    else console.log('    （未按预期记录：' + needle + ' → ' + desc + '，实际 '
      + (one == null ? '没有这一行' : one.kind + ' / ' + one.description) + '）')
  }
  ok('子命令映射逐条命中（' + String(mapped) + '/' + String(checks.length) + '）', mapped === checks.length)

  /* 变更路径不重复记：stage 走 panelMutate（cmdrecBegin），中央层不能再记一条读。 */
  await a.H('git/stage')(Object.assign({ paths: ['b.txt'] }, base))
  const afterStage = await a.H('git/command-log')({ sessionId: 's-1', sessionCwd: REPO, limit: 500 })
  const addRows = afterStage.commands.filter(function (one) { return textOfCommand(one) === 'git add -- b.txt' })
  eq('一次 stage 只留一行（不会是「变更 + 读」两行）', addRows.length, 1)
  ok('这一行是变更、描述是调用点给的「暂存」',
    addRows.length === 1 && addRows[0].kind === 'change' && addRows[0].description === '暂存', addRows[0])

  /* 配置写入不进命令页（设置类动作）；配置读取照常是读。 */
  await a.H('git/identity-save')(Object.assign({ scope: 'local', name: 'New Name', email: 'new@example.com' }, base))
  const afterSave = await a.H('git/command-log')({ sessionId: 's-1', sessionCwd: REPO, limit: 500 })
  const configWriteRows = afterSave.commands.filter(function (one) { return textOfCommand(one).indexOf('config --local user.name') >= 0 })
  ok('git config 写入不进「命令」页', configWriteRows.length === 0, configWriteRows)

  /* 记录不新增子进程：一次 git/graph 仍然只起一个 git log，记录只进内存队列。 */
  await a.H('git/flush')({ repo: REPO })
  spy.length = 0
  await a.H('git/graph')(Object.assign({ maxCount: 10 }, base))
  const processCommands = spy.slice()
  ok('一次读只起 git 自己那几条命令（记录没有额外 shell）',
    processCommands.length === 2 && processCommands.every(function (one) { return one.indexOf('git ') >= 0 })
    && processCommands.some(function (one) { return one.indexOf("'log'") >= 0 || one.indexOf(' log ') >= 0 }), processCommands)
  ok('记录写盘不在读的路上：这次执行的命令里没有 commands.jsonl',
    processCommands.every(function (one) { return one.indexOf('commands.jsonl') < 0 }), processCommands)
}

console.log('')
console.log(failed === 0 ? '（gp114 全部通过）' : '（gp114 有 ' + String(failed) + ' 条失败）')
if (failed > 0) process.exitCode = 1
