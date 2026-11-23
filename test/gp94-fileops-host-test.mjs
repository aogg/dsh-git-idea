/* ═══ gp94：文件行的资源管理三件（file/ignore · file/rename · file/remove）═══
 *
 * 需求：变更页（与差异右列 changes 那一路）的文件树右键菜单新增
 *   1. 「添加到忽略」二级菜单 —— 当前目录的 .gitignore / 仓库根的 .gitignore /
 *      .git/info/exclude 三个落点；
 *   2. 「重命名…」—— 纯文件系统改名，不走 git；
 *   3. 「删除」—— 纯文件系统删除，不走 git（两段式确认）。
 *
 * 一个套件盯四层：
 *
 *   1. 纯函数（src/shared/fileops-rule.js，宿主与客户端共用的那一份）：规则行的
 *      锚定 / 转义 / 尾斜杠 / 行尾空格，幂等判重，追加时「原文件末尾没换行先补一个」，
 *      忽略文件路径的拼法，以及改名的名字校验。
 *   2. 路径守卫（宿主 79e-fileops.js 的 guardRepoPath）：归一化（重复斜杠、.、..）
 *      与四道拒绝 —— 空路径、绝对路径（含盘符）、.. 越出仓库根、任何一级 .git；
 *      仓库根本身也不许动。它必须**在动磁盘之前**拒绝：断言现场一个字节没变。
 *   3. 宿主三个 RPC（真仓库 + 真文件系统）：两条实现路径各跑一遍 ——
 *      · 带 fsp（真包那半，src/pkg/host-pre.js import 了 node:fs/promises）；
 *      · 不带 fsp（动态桥那半没有这个 import，退回 POSIX 命令那条路）。
 *      忽略：三条落点写对文件、写对规则、幂等第二次 created:false、无尾换行的
 *      .gitignore 不被拼到上一行；改名：文件 / 目录都行、目标已存在拒绝、坏名字拒绝；
 *      删除：文件 / 目录（递归），守卫失败的现场不变。
 *   4. 菜单（61-filemenu.js 源码级整段求值，gp59/gp86 同款）：工作区树上三件都在、
 *      已跟踪行的忽略置灰并说 git rm --cached、历史两棵树整组不画、未跟踪目录的
 *      规则带尾斜杠、删除的两段式与「与 git clean 的分工」都写在 title 里。
 *
 * 跑法：node test/gp94-fileops-host-test.mjs（GP_SRC 指向要测的 host 拼接产物 ——
 * run-all.mjs 的 GP_FRESH 会指到临时目录；手动跑时用 build.mjs 现拼一份）。 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'

let failed = 0
const ok = (label, value) => {
  if (value !== true) failed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label)
}
const ROOT = new URL('..', import.meta.url).pathname

const HOME = '/tmp/gp94-home'
fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(HOME + '/.dsh', { recursive: true })
const GLOBAL = HOME + '/gitconfig'
fs.writeFileSync(GLOBAL, '[user]\n\tname = gp94\n\temail = gp94@example.com\n[init]\n\tdefaultBranch = main\n')
const ENV = Object.assign({}, process.env, {
  HOME: HOME, DSH_HOME: HOME + '/.dsh',
  GIT_CONFIG_GLOBAL: GLOBAL, GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
})

/* ═══ 0. 夹具：两个仓库（带 fsp / 不带 fsp 两条实现路径各一个）+ 真 shell ═══ */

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

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

async function makeRepo(dir) {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const init = await sh('git init -q .', dir)
  if (init.code !== 0) throw new Error('git init 失败：' + init.err)
  writeFile(path.join(dir, 'tracked.txt'), 'tracked\n')
  await sh('git add tracked.txt && git commit -q -m init', dir)
  writeFile(path.join(dir, 'src/a/b.txt'), 'new\n')
  return dir
}

const REPO_LOCAL = await makeRepo('/tmp/gp94-repo-fsp')
const REPO_SHELL = await makeRepo('/tmp/gp94-repo-shell')

/* 真 shell 替身：被测命令原样交给 sh -c（cwd = spec.workdir，与生产同一条路）。
   配置探针（readConfigFile 的 DSH_HOME 一问）也走这里，ENV 已经把它指到临时目录。 */
function realRun(spec) {
  return new Promise((res) => {
    const c = spawn('sh', ['-c', spec.command], { cwd: spec.workdir, env: ENV })
    let o = '', e = ''
    c.stdout.on('data', (b) => { o += b })
    c.stderr.on('data', (b) => { e += b })
    c.on('error', (er) => res({ exitCode: null, stdout: { text: o }, stderr: { text: String(er.message) } }))
    c.on('close', (x) => res({ exitCode: x, stdout: { text: o }, stderr: { text: e } }))
  })
}

const hostBody = (function () {
  if (process.env.GP_SRC) return fs.readFileSync(process.env.GP_SRC, 'utf8')
  return null
})()

/* makeHost(withFsp)：withFsp 为 true 时把真的 node:fs/promises 当第 9 个参数递进
 * 拼接体 —— 生产里那是 pkg 前奏的 import；不递时片段里的 typeof 探测会判「没有」，
 * 于是走 POSIX 命令那条路（动态桥那半的形状）。两条都要能跑，这是本套件的重点之一。 */
async function makeHost(withFsp) {
  let body = hostBody
  if (body === null) {
    const built = await import(ROOT + 'build.mjs')
    body = built.render(built.TARGETS.find(function (t) { return t.out === 'dist/host.js' }))
  }
  const handlers = new Map()
  const ctx = {
    get: (n) => (n === 'shell' ? { resolve: (r) => r, run: realRun } : undefined),
    effect(cb) { const d = cb(); return typeof d === 'function' ? d : () => {} },
  }
  const harness = { handle(n, f) { handlers.set(n, f); return () => {} } }
  const factory = new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', 'fsp', body)
  factory(ctx, harness, console,
    (s) => Buffer.from(s, 'binary').toString('base64'),
    (s) => Buffer.from(s, 'base64').toString('binary'), TextEncoder, TextDecoder,
    withFsp === true ? fsp : undefined).apply(ctx)
  return (n) => handlers.get(n)
}

const H_FSP = await makeHost(true)
const H_SHELL = await makeHost(false)

/* ═══ 1. 纯函数：规则行 / 幂等 / 命名 ═══ */

console.log('')
console.log('=== 纯函数：ignoreRuleLine / ignoreAppendText / renameNameProblem ===')
const ruleSrc = fs.readFileSync(ROOT + 'src/shared/fileops-rule.js', 'utf8')
const R = new Function(ruleSrc + '\nreturn { ignoreDirOf: ignoreDirOf, ignoreEscapePattern: ignoreEscapePattern,'
  + ' ignoreRuleLine: ignoreRuleLine, ignoreFileRelFor: ignoreFileRelFor, ignoreRuleExists: ignoreRuleExists,'
  + ' ignoreAppendText: ignoreAppendText, renameNameProblem: renameNameProblem }')()

ok('规则行按相对仓库根算：src/a/b.txt → /src/a/b.txt',
  R.ignoreRuleLine('src/a/b.txt', '', false) === '/src/a/b.txt')
ok('规则行按所在目录算（目录 src/a）：→ /b.txt',
  R.ignoreRuleLine('src/a/b.txt', 'src/a', false) === '/b.txt')
ok('目录补尾斜杠（仓库根）：src/a → /src/a/',
  R.ignoreRuleLine('src/a', '', true) === '/src/a/')
ok('目录补尾斜杠（父目录 src）：src/a → /a/',
  R.ignoreRuleLine('src/a', 'src', true) === '/a/')
ok('路径尾的 / 不算进规则（只剩一个尾斜杠）：src/a/ + dir → /src/a/',
  R.ignoreRuleLine('src/a/', '', true) === '/src/a/')
ok('正斜杠统一：反斜杠路径 src\\a\\b.txt → /src/a/b.txt',
  R.ignoreRuleLine('src\\a\\b.txt', '', false) === '/src/a/b.txt')
ok('glob 元字符转义：a*b?.txt → /a\\*b\\?.txt',
  R.ignoreRuleLine('a*b?.txt', '', false) === '/a\\*b\\?.txt')
ok('方括号转义：a[1].txt → /a\\[1\\].txt',
  R.ignoreRuleLine('a[1].txt', '', false) === '/a\\[1\\].txt')
ok('反斜杠自己也要转义（ignoreEscapePattern 单遍扫，不复转）：a\\b → a\\\\b',
  R.ignoreEscapePattern('a\\b') === 'a\\\\b')
ok('行尾空格转义：名字带尾空白 → /a\\ ',
  R.ignoreRuleLine('a ', '', false) === '/a\\ ')
ok('锚定之后整行以 / 开头（未锚定才会碰到 # / ! 的整行转义）',
  R.ignoreRuleLine('!weird', '', false) === '/!weird')
ok('ignoreDirOf：文件在仓库根答空串，深一层答目录',
  R.ignoreDirOf('a.txt') === '' && R.ignoreDirOf('src/a/b.txt') === 'src/a')
ok('ignoreFileRelFor：current / root / exclude 三条各答各的文件',
  R.ignoreFileRelFor('src/a/b.txt', 'current') === 'src/a/.gitignore'
  && R.ignoreFileRelFor('src/a/b.txt', 'root') === '.gitignore'
  && R.ignoreFileRelFor('src/a/b.txt', 'exclude') === '.git/info/exclude')
ok('追加到空文件：规则行 + 换行',
  R.ignoreAppendText('', '/r') === '/r\n')
ok('原文件没有尾换行：先补一个换行再追加（不许拼到上一行尾巴上）',
  R.ignoreAppendText('existing', '/r') === '\n/r\n')
ok('原文件有尾换行：直接追加',
  R.ignoreAppendText('existing\n', '/r') === '/r\n')
ok('幂等：同一行已在（带首尾空白也比）→ 一个字都不写',
  R.ignoreAppendText('a\n   /r   \nb\n', '/r') === '')
ok('幂等不误判前缀相同的另一条：/rr 不算 /r 已在',
  R.ignoreAppendText('/rr\n', '/r') === '/r\n')
ok('ignoreRuleExists 空规则一律当「不在」',
  R.ignoreRuleExists('/r\n', '') === false)
ok('名字校验：合法名字答空串',
  R.renameNameProblem('ok.txt') === '' && R.renameNameProblem('目录名') === '')
ok('名字校验：空 / 带斜杠 / 带反斜杠 / . / .. / 首尾空白 全部拒绝',
  R.renameNameProblem('').length > 0 && R.renameNameProblem('a/b').length > 0
  && R.renameNameProblem('a\\b').length > 0 && R.renameNameProblem('.').length > 0
  && R.renameNameProblem('..').length > 0 && R.renameNameProblem(' a').length > 0)

/* ═══ 2. 路径守卫（纯函数；从 host 拼接体里整段取出来单独跑）═══ */

console.log('')
console.log('=== guardRepoPath：归一化与四道拒绝 ===')
const guardSource = (function () {
  const body = hostBody !== null ? hostBody : fs.readFileSync(ROOT + 'dist/host.js', 'utf8')
  const start = body.indexOf('function guardRepoPath')
  const end = body.indexOf('/* ── 本地实现：fs/promises')
  if (start < 0 || end < 0) throw new Error('host 拼接体里找不到 guardRepoPath（片段顺序变了？）')
  return body.slice(start, end)
})()
/* guardRepoPath 只依赖 10-shell.js 的 isStr —— 单独取出来跑时把这一条一并补上
 * （片段之间的依赖在拼接产物里是现成的，单段求值就得自己备）。 */
const G = new Function('function isStr(value) { return typeof value === \'string\' }\n'
  + guardSource + '\nreturn { guardRepoPath: guardRepoPath }')()

ok('普通相对路径放行并原样归一：src/a/b.txt',
  G.guardRepoPath('src/a/b.txt').ok === true && G.guardRepoPath('src/a/b.txt').rel === 'src/a/b.txt')
ok('重复斜杠与 ./ 归一：src//a/./b.txt → src/a/b.txt',
  G.guardRepoPath('src//a/./b.txt').rel === 'src/a/b.txt')
ok('反斜杠归一：src\\a\\b.txt → src/a/b.txt',
  G.guardRepoPath('src\\a\\b.txt').rel === 'src/a/b.txt')
ok('.. 在仓库内走上去是合法的：a/../b.txt → b.txt',
  G.guardRepoPath('a/../b.txt').rel === 'b.txt')
ok('空路径拒绝', G.guardRepoPath('').ok === false)
ok('非字符串拒绝', G.guardRepoPath(null).ok === false && G.guardRepoPath(42).ok === false)
ok('绝对路径拒绝', G.guardRepoPath('/etc/passwd').ok === false)
ok('带盘符的绝对路径拒绝', G.guardRepoPath('D:/code/x').ok === false)
ok('.. 越出仓库根拒绝', G.guardRepoPath('../outside').ok === false)
ok('仓库根本身拒绝（. 与连续 ..）',
  G.guardRepoPath('.').ok === false && G.guardRepoPath('a/..').ok === false)
ok('.git 任意层级拒绝（大小写都算）',
  G.guardRepoPath('.git/config').ok === false && G.guardRepoPath('src/.git/hooks/x').ok === false
  && G.guardRepoPath('src/.GIT/x').ok === false)
ok('NUL 拒绝', G.guardRepoPath('a\u0000b').ok === false)

/* ═══ 3. Host 三个 RPC（真仓库 + 真文件系统）═══ */

console.log('')
console.log('=== file/ignore：三个落点、规则原文、幂等、补换行 ===')

const repoOf = (which) => (which === 'fsp' ? REPO_LOCAL : REPO_SHELL)
const handlerOf = (which) => (which === 'fsp' ? H_FSP : H_SHELL)

async function ignoreRun(which, payload) {
  return await handlerOf(which)('file/ignore')(Object.assign({ sessionId: 's94', repo: repoOf(which) }, payload))
}

for (const which of ['fsp', 'shell']) {
  const label = which === 'fsp' ? '[fsp]' : '[POSIX 命令]'
  const repo = repoOf(which)
  fs.rmSync(path.join(repo, '.gitignore'), { force: true })
  fs.rmSync(path.join(repo, 'src/a/.gitignore'), { force: true })
  fs.rmSync(path.join(repo, '.git/info/exclude'), { force: true })

  const rootFirst = await ignoreRun(which, { path: 'src/a/b.txt', scope: 'root', dir: false })
  ok(label + ' 根目录忽略：答复 ok + created:true', rootFirst.ok === true && rootFirst.created === true)
  ok(label + ' 根目录忽略：规则原文 /src/a/b.txt、文件 .gitignore',
    rootFirst.rule === '/src/a/b.txt' && rootFirst.file === '.gitignore')
  ok(label + ' 根目录忽略：真的写进了 <仓库根>/.gitignore',
    fs.readFileSync(path.join(repo, '.gitignore'), 'utf8') === '/src/a/b.txt\n')

  const rootAgain = await ignoreRun(which, { path: 'src/a/b.txt', scope: 'root', dir: false })
  ok(label + ' 幂等：同一行第二次 created:false、文件没变长',
    rootAgain.ok === true && rootAgain.created === false
    && fs.readFileSync(path.join(repo, '.gitignore'), 'utf8') === '/src/a/b.txt\n')

  const current = await ignoreRun(which, { path: 'src/a/b.txt', scope: 'current', dir: false })
  ok(label + ' 当前目录忽略：规则 /b.txt、文件 src/a/.gitignore',
    current.ok === true && current.rule === '/b.txt' && current.file === 'src/a/.gitignore')
  ok(label + ' 当前目录忽略：父目录不在时也建得出来（含 mkdir -p）',
    fs.readFileSync(path.join(repo, 'src/a/.gitignore'), 'utf8') === '/b.txt\n')

  writeFile(path.join(repo, 'src/a/sub/deep.txt'), 'x\n')
  const dirRoot = await ignoreRun(which, { path: 'src/a/sub', scope: 'root', dir: true })
  ok(label + ' 目录规则补尾斜杠：/src/a/sub/',
    dirRoot.ok === true && dirRoot.rule === '/src/a/sub/')
  ok(label + ' 目录规则真的落进了根 .gitignore（追加在原有行之后）',
    fs.readFileSync(path.join(repo, '.gitignore'), 'utf8') === '/src/a/b.txt\n/src/a/sub/\n')

  /* 无尾换行的 .gitignore：新规则不许拼到上一行尾巴上。 */
  writeFile(path.join(repo, '.gitignore'), 'old-rule')
  const noNewline = await ignoreRun(which, { path: 'src/a/b.txt', scope: 'root', dir: false })
  ok(label + ' 原文件无尾换行：先补换行再追加（old-rule\\n/src/a/b.txt\\n）',
    noNewline.ok === true
    && fs.readFileSync(path.join(repo, '.gitignore'), 'utf8') === 'old-rule\n/src/a/b.txt\n')

  const exclude = await ignoreRun(which, { path: 'src/a/b.txt', scope: 'exclude', dir: false })
  const excludeFile = path.join(repo, '.git/info/exclude')
  ok(label + ' exclude：答复给的是 git 目录下 info/exclude 的真实位置',
    exclude.ok === true && exclude.fileAbsolute === excludeFile && exclude.file === '.git/info/exclude')
  ok(label + ' exclude：规则按工作树根算（/src/a/b.txt）并写进了那个文件',
    exclude.rule === '/src/a/b.txt'
    && fs.readFileSync(excludeFile, 'utf8').indexOf('/src/a/b.txt') >= 0)
  ok(label + ' exclude 与 .gitignore 是两本账（根 .gitignore 没被这次污染）',
    fs.readFileSync(path.join(repo, '.gitignore'), 'utf8') === 'old-rule\n/src/a/b.txt\n')

  const badScope = await ignoreRun(which, { path: 'src/a/b.txt', scope: 'nowhere', dir: false })
  ok(label + ' 不认识的落点：ok:false + 中文原因',
    badScope.ok === false && badScope.error === 'bad-value' && String(badScope.stderr).length > 0)

  const badPath = await ignoreRun(which, { path: '../escape', scope: 'root', dir: false })
  ok(label + ' 越界路径：ok:false（invalid-path），一个字节都没写',
    badPath.ok === false && badPath.error === 'invalid-path')
}

console.log('')
console.log('=== file/rename：文件 / 目录 / 目标已存在 / 坏名字 / 守卫 ===')

for (const which of ['fsp', 'shell']) {
  const label = which === 'fsp' ? '[fsp]' : '[POSIX 命令]'
  const repo = repoOf(which)
  const call = async (payload) => await handlerOf(which)('file/rename')(Object.assign({ sessionId: 's94', repo: repo }, payload))

  writeFile(path.join(repo, 'r1.txt'), 'one\n')
  const fileRename = await call({ path: 'r1.txt', name: 'r2.txt' })
  ok(label + ' 文件改名：ok + from/to',
    fileRename.ok === true && fileRename.from === 'r1.txt' && fileRename.to === 'r2.txt' && fileRename.dir === false)
  ok(label + ' 文件改名：磁盘上真的换了（旧的没了、新的在）',
    fs.existsSync(path.join(repo, 'r2.txt')) && fs.existsSync(path.join(repo, 'r1.txt')) === false)

  writeFile(path.join(repo, 'rd/inner.txt'), 'in\n')
  const dirRename = await call({ path: 'rd', name: 'rd2' })
  ok(label + ' 目录改名：ok + dir:true，里面的文件跟着走',
    dirRename.ok === true && dirRename.dir === true
    && fs.existsSync(path.join(repo, 'rd2/inner.txt')) && fs.existsSync(path.join(repo, 'rd')) === false)

  fs.writeFileSync(path.join(repo, 'x1.txt'), '1\n')
  fs.writeFileSync(path.join(repo, 'x2.txt'), '2\n')
  const clash = await call({ path: 'x1.txt', name: 'x2.txt' })
  ok(label + ' 目标已存在：拒绝（ok:false + 「已经存在」），两份都还在',
    clash.ok === false && clash.error === 'target-exists' && String(clash.stderr).indexOf('已经存在') >= 0
    && fs.readFileSync(path.join(repo, 'x1.txt'), 'utf8') === '1\n'
    && fs.readFileSync(path.join(repo, 'x2.txt'), 'utf8') === '2\n')

  const emptyName = await call({ path: 'x1.txt', name: '' })
  ok(label + ' 空名字：拒绝（bad-value）', emptyName.ok === false && emptyName.error === 'bad-value')
  const slashName = await call({ path: 'x1.txt', name: 'sub/x.txt' })
  ok(label + ' 名字带斜杠：拒绝（等于偷偷跨目录移动）',
    slashName.ok === false && slashName.error === 'bad-value')
  const dotdot = await call({ path: 'x1.txt', name: '..' })
  ok(label + ' 名字是 ..：拒绝', dotdot.ok === false && dotdot.error === 'bad-value')
  const dotgitName = await call({ path: 'x1.txt', name: '.git' })
  ok(label + ' 名字叫 .git：拒绝（不许在原地长出一个版本库根）',
    dotgitName.ok === false && dotgitName.error === 'bad-value')
  const same = await call({ path: 'x1.txt', name: 'x1.txt' })
  ok(label + ' 名字没变：拒绝（same-name），不假装修了一次',
    same.ok === false && same.error === 'same-name')
  const missing = await call({ path: 'nope.txt', name: 'y.txt' })
  ok(label + ' 源路径不在：拒绝（missing）', missing.ok === false && missing.error === 'missing')
  const guardRename = await call({ path: '.git/config', name: 'config2' })
  ok(label + ' 守卫：.git 里的东西不许改名，config 原样在',
    guardRename.ok === false && guardRename.error === 'invalid-path'
    && fs.existsSync(path.join(repo, '.git/config')))
}

console.log('')
console.log('=== file/remove：文件 / 目录（递归）/ 守卫失败的现场 ===')

for (const which of ['fsp', 'shell']) {
  const label = which === 'fsp' ? '[fsp]' : '[POSIX 命令]'
  const repo = repoOf(which)
  const call = async (payload) => await handlerOf(which)('file/remove')(Object.assign({ sessionId: 's94', repo: repo }, payload))

  writeFile(path.join(repo, 'gone.txt'), 'bye\n')
  const fileRemove = await call({ path: 'gone.txt' })
  ok(label + ' 删除文件：ok + removed:file，磁盘上真没了',
    fileRemove.ok === true && fileRemove.removed === 'file' && fs.existsSync(path.join(repo, 'gone.txt')) === false)

  writeFile(path.join(repo, 'deaddir/d1/d2.txt'), 'x\n')
  const dirRemove = await call({ path: 'deaddir' })
  ok(label + ' 删除目录：ok + removed:dir，连同里面的文件一起没了',
    dirRemove.ok === true && dirRemove.removed === 'dir' && fs.existsSync(path.join(repo, 'deaddir')) === false)

  const missRemove = await call({ path: 'never-there.txt' })
  ok(label + ' 删除不存在的路径：拒绝（missing），不假装成功',
    missRemove.ok === false && missRemove.error === 'missing')

  const gitRemove = await call({ path: '.git' })
  ok(label + ' 守卫：.git 不许删（ok:false），版本库原样在',
    gitRemove.ok === false && gitRemove.error === 'invalid-path' && fs.existsSync(path.join(repo, '.git/HEAD')))

  const trackedRemove = await call({ path: 'tracked.txt' })
  ok(label + ' 已跟踪的文件也照删（纯文件系统删除，删完 git 会显示成删除）',
    trackedRemove.ok === true && fs.existsSync(path.join(repo, 'tracked.txt')) === false)
}

/* 归一化之后再动手：src//a/./b.txt 与 src/a/b.txt 是同一个文件。 */
console.log('')
console.log('=== 归一化后的路径才是真正动手的路径 ===')
writeFile(path.join(REPO_LOCAL, 'src/norm/one.txt'), '1\n')
const normRename = await H_FSP('file/rename')({ sessionId: 's94', repo: REPO_LOCAL, path: 'src//norm/./one.txt', name: 'two.txt' })
ok('重复斜杠与 . 归一后改名成功，落点就是 src/norm/two.txt',
  normRename.ok === true && normRename.from === 'src/norm/one.txt' && normRename.to === 'src/norm/two.txt'
  && fs.existsSync(path.join(REPO_LOCAL, 'src/norm/two.txt')))

/* ═══ 4. 菜单：工作区树上的三件 ═══ */

console.log('')
console.log('=== fileMenuItems：添加到忽略 / 重命名 / 删除 ===')
const menuSrc = fs.readFileSync(ROOT + 'src/client/61-filemenu.js', 'utf8')
const menuApi = new Function('h', 'text', 'MenuSub', ruleSrc + '\n' + menuSrc
  + '\nreturn { fileMenuItems: fileMenuItems, fileMenuTarget: fileMenuTarget }')(
  (type, props, ...kids) => ({ type: type, props: Object.assign({}, props, { children: kids.length === 1 ? kids[0] : kids }) }),
  (v) => (typeof v === 'string' ? v : ''),
  'MenuSub')
const find94 = (items, key) => items.find((el) => el.props.key === key)
const label94 = (el) => String(el.props.children)
const acts94 = (over) => Object.assign({
  busy: false, arm: '', setArm: () => {}, setCtxMenu: () => {},
  canOpenFile: true, openWhy: '', historyOk: true, historyWhy: '',
  onCompareLocal: () => {}, onOpenFile: () => {}, onShowDiff: () => {}, onRevert: () => {},
  onCherryPick: () => {}, onClean: () => {}, onGetFromRev: () => {}, onShowHistory: () => {},
  onCopyPatch: () => {}, onIgnore: () => {}, onRenameFile: () => {}, onRemove: () => {},
}, over)
const WORK_NEW = { listKind: 'worktree', repo: '', rev: '', paths: [{ path: 'src/a/b.txt', dir: false, untracked: true, staged: false }] }
const WORK_NEW_DIR = { listKind: 'worktree', repo: '', rev: '', paths: [{ path: 'newdir/', dir: true, untracked: true, staged: false }] }
const WORK_TRACKED = { listKind: 'worktree', repo: '', rev: '', paths: [{ path: 'tracked.txt', dir: false, untracked: false, staged: true }] }
const COMMIT94 = { listKind: 'commit', repo: '', rev: 'abc1234def', paths: [{ path: 'src/a/b.txt', dir: false }] }

let items94 = menuApi.fileMenuItems(WORK_NEW, acts94())
const ignoreSub = find94(items94, 'ignore')
ok('工作区未跟踪文件：有「添加到忽略」二级菜单（MenuSub）', ignoreSub !== undefined && ignoreSub.type === 'MenuSub')
const ignoreKids = ignoreSub !== undefined ? ignoreSub.props.children : []
ok('二级菜单三个子项：在当前目录添加忽略 / 在根目录添加忽略 / 写入 .git/info/exclude',
  ignoreKids.length === 3
  && find94(ignoreKids, 'ignore-current') !== undefined
  && find94(ignoreKids, 'ignore-root') !== undefined
  && find94(ignoreKids, 'ignore-exclude') !== undefined
  && label94(find94(ignoreKids, 'ignore-current')) === '在当前目录添加忽略'
  && label94(find94(ignoreKids, 'ignore-root')) === '在根目录添加忽略'
  && label94(find94(ignoreKids, 'ignore-exclude')) === '写入 .git/info/exclude')
ok('「在当前目录添加忽略」的 title 说清落点与规则原文（src/a/.gitignore 里的 /b.txt）',
  String(find94(ignoreKids, 'ignore-current').props.title).indexOf('src/a/.gitignore') >= 0
  && String(find94(ignoreKids, 'ignore-current').props.title).indexOf('/b.txt') >= 0)
ok('「在根目录添加忽略」的 title 说清 .gitignore 里的 /src/a/b.txt',
  String(find94(ignoreKids, 'ignore-root').props.title).indexOf('（仓库根）') >= 0
  && String(find94(ignoreKids, 'ignore-root').props.title).indexOf('/src/a/b.txt') >= 0)
ok('「写入 .git/info/exclude」的 title 说清只对本机仓库生效、不进版本库',
  String(find94(ignoreKids, 'ignore-exclude').props.title).indexOf('.git/info/exclude') >= 0
  && String(find94(ignoreKids, 'ignore-exclude').props.title).indexOf('不进版本库') >= 0)
ok('三条都写明「只影响之后新出现的未跟踪路径」',
  ignoreKids.every((el) => String(el.props.title).indexOf('只影响之后新出现的未跟踪路径') >= 0))
ok('工作区文件行有「重命名…」与「删除」', find94(items94, 'rename-file') !== undefined && find94(items94, 'remove-file') !== undefined)
ok('重命名 title 说明只改这一层目录、不走 git',
  String(find94(items94, 'rename-file').props.title).indexOf('只改这一层目录下的名字') >= 0
  && String(find94(items94, 'rename-file').props.title).indexOf('不走 git') >= 0)
ok('删除 title 说清与「删除所选更改（git clean -fd）」的分工与「找不回」',
  String(find94(items94, 'remove-file').props.title).indexOf('git clean -fd') >= 0
  && String(find94(items94, 'remove-file').props.title).indexOf('找不回') >= 0)
ok('删除未武装时不带危险红、文字就是「删除」',
  String(find94(items94, 'remove-file').props.className).indexOf('dsh-git-menu-danger') < 0
  && label94(find94(items94, 'remove-file')) === '删除')

items94 = menuApi.fileMenuItems(WORK_NEW, acts94({ arm: 'file:remove:src/a/b.txt' }))
ok('删除武装后：danger 红字 + 文字变「确认删除」+ title 说「再点一次执行」',
  String(find94(items94, 'remove-file').props.className).indexOf('dsh-git-menu-danger') >= 0
  && label94(find94(items94, 'remove-file')).indexOf('确认删除') === 0
  && String(find94(items94, 'remove-file').props.title).indexOf('再点一次执行') >= 0)

items94 = menuApi.fileMenuItems(WORK_NEW_DIR, acts94())
const dirKids = find94(items94, 'ignore').props.children
ok('未跟踪目录：根目录忽略的规则带尾斜杠 /newdir/',
  String(find94(dirKids, 'ignore-root').props.title).indexOf('/newdir/') >= 0)
ok('未跟踪目录：删除武装后的文字说清「连同里面的文件」',
  label94(find94(menuApi.fileMenuItems(WORK_NEW_DIR, acts94({ arm: 'file:remove:newdir/' })), 'remove-file')).indexOf('连同里面的文件') >= 0)

items94 = menuApi.fileMenuItems(WORK_TRACKED, acts94())
const trackedSub = find94(items94, 'ignore')
ok('已跟踪的行：添加到忽略整组置灰', trackedSub.props.disabled === true)
ok('已跟踪的行：置灰的 title 说原因（先 git rm --cached 再忽略）',
  String(trackedSub.props.title).indexOf('git rm --cached') >= 0)
ok('已跟踪的行：三个子项也置灰并带同一句原因',
  trackedSub.props.children.every((el) => el.props.disabled === true
    && String(el.props.title).indexOf('git rm --cached') >= 0))
ok('已跟踪的行：重命名仍可用（纯文件系统动作，与 git 无关）',
  find94(items94, 'rename-file').props.disabled !== true)
ok('已跟踪的行：重命名 title 提一句「改名后 git 会显示成删除 + 新的未跟踪」',
  String(find94(items94, 'rename-file').props.title).indexOf('删除 + 新的未跟踪') >= 0)

items94 = menuApi.fileMenuItems(COMMIT94, acts94())
ok('历史提交文件树：整组三件都不画（路径是提交里的，与忽略/磁盘无关）',
  find94(items94, 'ignore') === undefined && find94(items94, 'rename-file') === undefined
  && find94(items94, 'remove-file') === undefined)

items94 = menuApi.fileMenuItems(WORK_NEW, acts94({ busy: true }))
ok('面板忙：三件全部置灰，title 说「当前有操作在跑」',
  find94(items94, 'ignore').props.disabled === true
  && find94(items94, 'rename-file').props.disabled === true
  && find94(items94, 'remove-file').props.disabled === true
  && String(find94(items94, 'rename-file').props.title).indexOf('当前有操作在跑') >= 0)

/* 菜单项发出的调用：onIgnore 带 scope、onRemove 带这一行 —— 面板那侧才是真正发 RPC 的。 */
console.log('')
console.log('=== 菜单项接线：onIgnore(scope) / onRenameFile(行) / onRemove(行) ===')
const seen94 = []
items94 = menuApi.fileMenuItems(WORK_NEW, acts94({
  onIgnore: (scope) => seen94.push('ignore:' + scope),
  onRenameFile: (one) => seen94.push('rename:' + one.path),
  onRemove: (one) => seen94.push('remove:' + one.path),
  arm: 'file:remove:src/a/b.txt',
}))
const clickEl = (el) => { if (typeof el.props.onClick === 'function') el.props.onClick({ stopPropagation: () => {} }) }
clickEl(find94(find94(items94, 'ignore').props.children, 'ignore-current'))
clickEl(find94(find94(items94, 'ignore').props.children, 'ignore-root'))
clickEl(find94(find94(items94, 'ignore').props.children, 'ignore-exclude'))
clickEl(find94(items94, 'rename-file'))
clickEl(find94(items94, 'remove-file'))
ok('三个子项各发自己的 scope，重命名 / 删除把右键那一行递出去',
  seen94.length === 5 && seen94[0] === 'ignore:current' && seen94[1] === 'ignore:root'
  && seen94[2] === 'ignore:exclude' && seen94[3] === 'rename:src/a/b.txt'
  && seen94[4] === 'remove:src/a/b.txt')

console.log('')
console.log(failed === 0 ? 'gp94：全部通过' : 'gp94：失败 ' + String(failed) + ' 项')
process.exit(failed === 0 ? 0 : 1)
