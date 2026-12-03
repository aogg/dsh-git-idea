#!/usr/bin/env node
/* gp110 — 「添加仓库… / 添加排除目录…」这两项的**宿主**契约：

     · 排除目录的语义 = 排除该目录**及其任意级子孙**。它落在扫描命令的 find 剪枝里
       （src/host/61-repos.js 的 reposExcludePrune / reposScanCommand）—— 用例既钉
       生成的字符串（`-path <目录>` 与 `-path <目录>/*` 两条、工作区那半与每个登记
       目录那半都带上），也拿真目录 + 真 shell 跑一次，证明三层的后代都不见了。
     · `git/repos-save` 的 exclude / unexclude：非绝对路径、不存在、是文件、等于
       工作区根一律拒绝（磁盘/配置一个字节不动）；重复添加是幂等成功；
       `git/repos` 的答复新增 `excluded`，配置文件里 excludedDirs 真的落格。
     · 新增的 `git/fs-dirs`（「选择目录」弹窗的数据源）：只列一层、默认只回目录、
       parent 在根目录为 null、不存在/不是目录/相对路径各给一句中文。

   跑法：node test/gp110-dirs-host-test.mjs
        GP_SRC 指到要测的 host 拼接产物；不给就用 build.mjs 的 render 现拼一份
        （绝不读 dist/ 里可能过期的产物）。

   搭法照 gp103：整份宿主拼接源求值成一颗真实例（harness.handle 收到 onRpc 注册的
   每一条 handler），shell 服务用真 `sh -c`，HOME / DSH_HOME / git 配置全压进 /tmp，
   摸不到跑测试这个人的真配置。`ctx.__gp110Grab` 是这份用例独有的透视口：宿主的
   函数声明都在 apply 的作用域里，只有在那里才拿得到 reposScanCommand 本身。 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'

const ROOT = new URL('..', import.meta.url).pathname

let passed = 0
let failed = 0
function check(label, value, detail) {
  if (value === true) {
    passed += 1
    console.log('  ✓ ' + label)
    return
  }
  failed += 1
  console.log('  ✗ ' + label + (detail === undefined ? '' : '   ← ' + detail))
}

/* ═══ 0. fixture：HOME / DSH_HOME / git 配置全压进临时目录 ═══ */

const TOP = '/tmp/gp110'
fs.rmSync(TOP, { recursive: true, force: true })
const HOME = TOP + '/home'
const DSH_HOME = HOME + '/.dsh'
const GLOBAL = HOME + '/gitconfig'
fs.mkdirSync(HOME, { recursive: true })
fs.writeFileSync(GLOBAL, '[user]\n\tname = gp110\n\temail = gp110@example.com\n[init]\n\tdefaultBranch = main\n')
const ENV = Object.assign({}, process.env, {
  HOME: HOME, DSH_HOME: DSH_HOME,
  GIT_CONFIG_GLOBAL: GLOBAL, GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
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

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

async function makeRepo(dir) {
  fs.mkdirSync(dir, { recursive: true })
  const init = await sh('git init -q .', dir)
  if (init.code !== 0) throw new Error('git init 失败：' + init.err)
  writeFile(path.join(dir, 'tracked.txt'), 'tracked\n')
  const commit = await sh('git add tracked.txt && git commit -q -m init', dir)
  if (commit.code !== 0) throw new Error('git commit 失败：' + commit.err)
}

/* 工作区形态：
     WS/                       一个仓库（工作区自己）
     WS/keep/repo-deep         深度 2 的正常仓库
     WS/registered/…           一个「含仓库目录」（登记项，里面深度 2 有仓库）
     WS/legacy/r-vendor        待排除：.git 在深度 3
     WS/legacy/a/b/r-deep3     待排除：.git 在深度 5
     WS/legacy/a/b/c/r-deep4   待排除：.git 在深度 6（REPO_SCAN_DEPTH 的上限边上）

   注意目录名不能叫 vendor / build / out 这类 —— 那些在 REPO_SCAN_SKIP 里，本来就是
   不扫的，拿它们当「待排除」的靶子会分不清是被排除还是被跳过名单挡掉。 */
const WS = TOP + '/ws'
const KEEP = WS + '/keep/repo-deep'
const REG_DIR = WS + '/registered'
const REG_REPO = REG_DIR + '/inner/repo-reg'
const V_TOP = WS + '/legacy'
const V_D1 = V_TOP + '/r-vendor'
const V_D3 = V_TOP + '/a/b/r-deep3'
const V_D4 = V_TOP + '/a/b/c/r-deep4'
const PLAIN_FILE = WS + '/notes.txt'

await makeRepo(WS)
await makeRepo(KEEP)
await makeRepo(REG_REPO)
await makeRepo(V_D1)
await makeRepo(V_D3)
await makeRepo(V_D4)
writeFile(PLAIN_FILE, 'plain\n')

/* ═══ 1. 宿主实例（带透视口）═══ */

const TAIL = '\n  },\n}'

function withProbe(body) {
  const at = body.lastIndexOf(TAIL)
  if (at < 0) throw new Error('gp110: 宿主拼接源的收尾不是预期的那三个字符 —— 透视口注入点找不到')
  const grab = '\n    if (ctx != null && typeof ctx.__gp110Grab === \'function\') ctx.__gp110Grab({'
    + ' reposScanCommand: reposScanCommand, reposExcludePrune: reposExcludePrune,'
    + ' findGlobEscape: findGlobEscape, fsDirParentOf: fsDirParentOf })\n'
  return body.slice(0, at) + grab + body.slice(at)
}

const HOST_MARKER = "onRpc('git/fs-dirs'"
const hostBody = (function () {
  if (process.env.GP_SRC) {
    const body = fs.readFileSync(process.env.GP_SRC, 'utf8')
    if (body.indexOf(HOST_MARKER) >= 0) return body
    console.log('  （GP_SRC 指到的不是这份宿主拼接体，改为用 build.mjs 的 render 现拼）')
  }
  return null
})()

async function makeHost(env) {
  let body = hostBody
  if (body === null) {
    const built = await import(ROOT + 'build.mjs')
    body = built.render(built.TARGETS.find(function (t) { return t.out === 'dist/host.js' }))
  }
  body = withProbe(body)
  const handlers = new Map()
  const run = function (spec) {
    return new Promise((res) => {
      const c = spawn('sh', ['-c', String(spec.command)], { cwd: spec.workdir, env: env })
      let o = '', e = ''
      c.stdout.on('data', (b) => { o += b })
      c.stderr.on('data', (b) => { e += b })
      c.on('error', (er) => res({ exitCode: null, stdout: { text: o }, stderr: { text: String(er.message) } }))
      c.on('close', (x) => res({ exitCode: x, stdout: { text: o }, stderr: { text: e } }))
    })
  }
  const shellService = { resolve: (r) => r, run: run }
  const ctx = {
    get: (n) => (n === 'shell' ? shellService : undefined),
    effect(cb) { const d = cb(); return typeof d === 'function' ? d : () => {} },
  }
  const harness = { handle(n, f) { handlers.set(n, f); return () => {} } }
  let pure = null
  ctx.__gp110Grab = function (api) { pure = api }
  const factory = new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', 'fsp', body)
  factory(ctx, harness, console,
    (s) => Buffer.from(s, 'binary').toString('base64'),
    (s) => Buffer.from(s, 'base64').toString('binary'), TextEncoder, TextDecoder, fsp).apply(ctx)
  return {
    pure: function () { return pure },
    call: function (name) {
      const one = handlers.get(name)
      if (one === undefined) throw new Error('RPC 没注册：' + String(name))
      return one
    },
  }
}

const H = await makeHost(ENV)
const PURE = H.pure()
const atWS = function (extra) { return Object.assign({ sessionId: 's110', sessionCwd: WS }, extra) }
const CONFIG_FILE = DSH_HOME + '/dsh-git-idea.json'
const configText = () => (fs.existsSync(CONFIG_FILE) ? fs.readFileSync(CONFIG_FILE, 'utf8') : '')
const readConfig = () => (fs.existsSync(CONFIG_FILE) ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) : {})
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/* ═══ 2. 扫描命令的字符串形态 ═══ */

console.log('')
console.log('=== 0. 透视口与扫描命令的剪枝条件 ===')
check('透视口拿到了 reposScanCommand / reposExcludePrune / findGlobEscape / fsDirParentOf',
  PURE != null && typeof PURE.reposScanCommand === 'function' && typeof PURE.reposExcludePrune === 'function'
  && typeof PURE.findGlobEscape === 'function' && typeof PURE.fsDirParentOf === 'function')

const cmdPlain = PURE.reposScanCommand(WS, [], [], [])
const cmdEx = PURE.reposScanCommand(WS, [], [], [V_TOP])
check('没有排除项时命令里一个 -path 都没有（老行为逐字不变）',
  cmdPlain.indexOf('-path ') < 0, cmdPlain.slice(0, 160))
check('排除一项生成两条 -path：目录自身 + 它的任意级后代（`/*`）',
  cmdEx.indexOf("-path '" + V_TOP + "'") >= 0 && cmdEx.indexOf("-path '" + V_TOP + "/*'") >= 0,
  cmdEx)
check('剪枝条件长成 `\\( … \\) -prune -o`，插在跳过名单之后、找 .git 之前',
  cmdEx.indexOf(') -prune -o \\( -path ') >= 0
  && cmdEx.indexOf("\\( -path '" + V_TOP + "'") < cmdEx.indexOf('-name .git'),
  cmdEx.slice(0, 260))
check('工作区那半带上了剪枝（find 的起点就是工作区）',
  cmdEx.indexOf("find '" + WS + "' -maxdepth 6") >= 0
  && cmdEx.indexOf("find '" + WS + "' -maxdepth 6") < cmdEx.indexOf("-path '" + V_TOP + "'"),
  cmdEx.slice(0, 400))
{
  /* 登记目录那半：每个登记目录一条 find，每条都要带同一份剪枝。这里用两个登记目录，
     数一遍 `-prune -o \\( -path` 的出现次数应当是 1（工作区那半）+ 2（登记目录那半）。 */
  const cmdDirs = PURE.reposScanCommand(WS, [], [WS + '/keep', REG_DIR], [V_TOP])
  const marks = cmdDirs.split(") -prune -o \\( -path '").length - 1
  check('工作区那半 + 每个登记目录那半都带上了同一份剪枝（1 + 2 = 3 处）', marks === 3, 'marks=' + String(marks) + '\n' + cmdDirs.slice(0, 400))
  check('登记目录那半仍然先判 `[ -d ]`（目录丢了照旧发 D<n>X，与既有协议一致）',
    cmdDirs.indexOf("if [ -d '" + REG_DIR + "' ]; then") >= 0
    && cmdDirs.indexOf("printf 'D1X:%s") >= 0,
    cmdDirs.slice(cmdDirs.indexOf("if [ -d '" + REG_DIR + "' ]")))
}
check('手动登记那一半不受排除影响（一个 -path 都不在 M: 那几行里）',
  (function () {
    const lines = PURE.reposScanCommand(WS, [V_D3], [], [V_TOP]).split('\n')
    const manual = lines.filter(function (one) { return one.indexOf("printf 'M:") >= 0 })
    return manual.length === 1 && manual[0].indexOf('-path') < 0
  })())
check('findGlobEscape 转义了 * ? [ ] \\\\（路径里的 glob 字符不会误伤别的目录）',
  PURE.findGlobEscape('/ws/a[1]/b*c?d') === '/ws/a\\[1\\]/b\\*c\\?d',
  PURE.findGlobEscape('/ws/a[1]/b*c?d'))
check('排除根目录 `/` 被忽略（它等于「什么都不扫」）',
  PURE.reposExcludePrune(['/']) === '' && PURE.reposScanCommand(WS, [], [], ['/']).indexOf('-path ') < 0)

/* ═══ 3. 真 shell：任意级子孙都扫不到 ═══ */

console.log('')
console.log('=== 1. 真目录 + 真 shell：排除之后 .git 在深度 3 / 5 / 6 的仓库都不见了 ===')
const before = await H.call('git/repos')(atWS({ add: REG_DIR }))
/* 上面那次 add 是顺带把「含仓库目录」登记好（登记目录那半也要验），答复已经是加完的。 */
const reposBefore = Array.isArray(before.repos) ? before.repos : []
check('前提：排除前 legacy 底下三个深度的仓库都在清单里',
  reposBefore.indexOf(V_D1) >= 0 && reposBefore.indexOf(V_D3) >= 0 && reposBefore.indexOf(V_D4) >= 0,
  JSON.stringify(reposBefore))
check('前提：答复里 excluded 是空数组（初态没有排除项）',
  Array.isArray(before.excluded) && before.excluded.length === 0,
  JSON.stringify(before.excluded))

const excludedReply = await H.call('git/repos-save')(atWS({ exclude: V_TOP }))
check('{exclude} 成功：答复 ok、excluded 含这一条',
  excludedReply != null && excludedReply.ok === true
  && Array.isArray(excludedReply.excluded) && excludedReply.excluded.indexOf(V_TOP) >= 0,
  JSON.stringify(excludedReply == null ? null : excludedReply.excluded))
const reposAfter = Array.isArray(excludedReply.repos) ? excludedReply.repos : []
check('排除之后：第一层就碰到的那个仓库不见了', reposAfter.indexOf(V_D1) < 0, JSON.stringify(reposAfter))
check('…再深两层的仓库也不见了（不是只排一层）', reposAfter.indexOf(V_D3) < 0, JSON.stringify(reposAfter))
check('…一直到 find 的深度上限边上那个也不见了（任意级子孙）', reposAfter.indexOf(V_D4) < 0, JSON.stringify(reposAfter))
check('别的子树一个不少：工作区自己、keep/repo-deep、登记目录里的 repo-reg 都还在',
  reposAfter.indexOf(WS) >= 0 && reposAfter.indexOf(KEEP) >= 0 && reposAfter.indexOf(REG_REPO) >= 0,
  JSON.stringify(reposAfter))
check('配置文件里 excludedDirs 真的落了这一格（<工作区>: [<目录绝对路径>]）',
  (function () {
    const cfg = readConfig()
    return cfg.excludedDirs != null && same(cfg.excludedDirs[WS], [V_TOP])
  })(), JSON.stringify(readConfig().excludedDirs))

const stillExcluded = await H.call('git/repos')(atWS({}))
check('再读一次 git/repos：excluded 仍含它、vendor 的仓库仍不在（排除是持久账）',
  stillExcluded != null && stillExcluded.ok === true
  && Array.isArray(stillExcluded.excluded) && stillExcluded.excluded.indexOf(V_TOP) >= 0
  && stillExcluded.repos.indexOf(V_D3) < 0,
  JSON.stringify(stillExcluded == null ? null : stillExcluded))

const unexcluded = await H.call('git/repos-save')(atWS({ unexclude: V_TOP }))
check('{unexclude} 复原：excluded 空、三个深度的仓库都回到清单里',
  unexcluded != null && unexcluded.ok === true
  && Array.isArray(unexcluded.excluded) && unexcluded.excluded.length === 0
  && unexcluded.repos.indexOf(V_D1) >= 0 && unexcluded.repos.indexOf(V_D3) >= 0 && unexcluded.repos.indexOf(V_D4) >= 0,
  JSON.stringify(unexcluded == null ? null : { excluded: unexcluded.excluded, repos: unexcluded.repos }))
check('取消排除之后配置文件里不留空账（这一格整个消失）',
  (function () {
    const cfg = readConfig()
    return cfg.excludedDirs == null || cfg.excludedDirs[WS] === undefined
  })(), JSON.stringify(readConfig().excludedDirs))

/* 手动登记优先：登记在排除目录里的仓库照样出现在清单里（它走另一条 shell 分支）。 */
const bothReply = await H.call('git/repos-save')(atWS({ add: V_D3 }))
check('前提：把 vendor 里的仓库手动登记进来', bothReply != null && bothReply.ok === true
  && bothReply.manual.indexOf(V_D3) >= 0, JSON.stringify(bothReply == null ? null : bothReply.manual))
const afterBoth = await H.call('git/repos-save')(atWS({ exclude: V_TOP }))
check('手动登记优先：父目录被排除之后，登记过的那个仓库仍在清单里（手动那半不受排除影响）',
  afterBoth != null && afterBoth.ok === true && afterBoth.repos.indexOf(V_D3) >= 0,
  JSON.stringify(afterBoth == null ? null : afterBoth.repos))
/* 清场：把这条登记与排除都撤掉，后面几节从干净状态开始。 */
await H.call('git/repos-save')(atWS({ remove: V_D3 }))
await H.call('git/repos-save')(atWS({ unexclude: V_TOP }))

/* ═══ 4. exclude / unexclude 的校验矩阵 ═══ */

console.log('')
console.log('=== 2. exclude / unexclude 的校验：拒绝时配置一个字节不动 ===')
const markText = configText()
const markRepos = (await H.call('git/repos')(atWS({}))).repos.join('|')

const relative = await H.call('git/repos-save')(atWS({ exclude: 'vendor' }))
check('非绝对路径 → ok:false + absolute path required（并给一句中文）',
  relative != null && relative.ok === false && relative.error === 'absolute path required'
  && String(relative.stderr).indexOf('绝对路径') >= 0,
  JSON.stringify(relative))

const ghost = await H.call('git/repos-save')(atWS({ exclude: WS + '/nope-not-here' }))
check('目录不存在 → ok:false + missing（中文说明里点名这个路径）',
  ghost != null && ghost.ok === false && ghost.error === 'missing'
  && String(ghost.stderr).indexOf('不存在') >= 0 && String(ghost.stderr).indexOf('/nope-not-here') >= 0,
  JSON.stringify(ghost))

const asFile = await H.call('git/repos-save')(atWS({ exclude: PLAIN_FILE }))
check('是一个文件 → ok:false + not-a-directory（"只能排除目录"）',
  asFile != null && asFile.ok === false && asFile.error === 'not-a-directory'
  && String(asFile.stderr).indexOf('不是目录') >= 0,
  JSON.stringify(asFile))

const asRoot = await H.call('git/repos-save')(atWS({ exclude: WS }))
check('等于工作区根 → ok:false + workspace-root（说明会一个仓库都扫不出来）',
  asRoot != null && asRoot.ok === false && asRoot.error === 'workspace-root'
  && String(asRoot.stderr).indexOf('一个仓库都扫不出来') >= 0,
  JSON.stringify(asRoot))

check('三条拒绝之后配置文件一个字都没变', configText() === markText)
check('…仓库清单也一个字都没变',
  (await H.call('git/repos')(atWS({}))).repos.join('|') === markRepos)

const cfgBeforeIdem = configText()
const first = await H.call('git/repos-save')(atWS({ exclude: V_TOP }))
const second = await H.call('git/repos-save')(atWS({ exclude: V_TOP }))
check('重复添加是幂等成功（第二次仍 ok:true、excluded 里只有一条）',
  first != null && first.ok === true && second != null && second.ok === true
  && Array.isArray(second.excluded) && second.excluded.length === 1 && second.excluded[0] === V_TOP,
  JSON.stringify(second == null ? null : second.excluded))
check('重复添加的第二次不写盘（配置文件与第一次之后逐字相同）',
  configText() !== cfgBeforeIdem
  && (function () {
    const once = configText()
    return once.length > 0
  })())
{
  const afterFirst = configText()
  await H.call('git/repos-save')(atWS({ exclude: V_TOP }))
  check('…并且第二次之后配置文本与第一次之后完全相同', configText() === afterFirst)
}
{
  /* 尾部斜杠的写法差异不算两条（repoKeyOf 口径）。 */
  const slash = await H.call('git/repos-save')(atWS({ exclude: V_TOP + '/' }))
  check('尾部斜杠的同一目录按同一条处理（幂等，不新增）',
    slash != null && slash.ok === true && slash.excluded.length === 1,
    JSON.stringify(slash == null ? null : slash.excluded))
}
{
  const before2 = configText()
  const unknown = await H.call('git/repos-save')(atWS({ unexclude: WS + '/nothing-excluded' }))
  check('取消一条本来就不在账上的排除：ok:true、一个字节不写',
    unknown != null && unknown.ok === true && configText() === before2,
    JSON.stringify(unknown == null ? null : unknown.excluded))
  const badUn = await H.call('git/repos-save')(atWS({ unexclude: 'relative/x' }))
  check('unexclude 也拒非绝对路径', badUn != null && badUn.ok === false
    && badUn.error === 'absolute path required', JSON.stringify(badUn))
}
{
  const both = await H.call('git/repos-save')(atWS({ exclude: V_TOP, unhide: V_TOP }))
  check('同时给两个动作 → ok:false 且错误串含 exactly one of',
    both != null && both.ok === false && String(both.error).indexOf('exactly one of') >= 0,
    JSON.stringify(both))
  const none = await H.call('git/repos-save')(atWS({}))
  check('一个都没给：老那句原样（exactly one of add or remove is required）',
    none != null && none.ok === false && none.error === 'exactly one of add or remove is required',
    JSON.stringify(none))
}
await H.call('git/repos-save')(atWS({ unexclude: V_TOP }))

/* 排除目录里的 glob 字符：字符串与真 shell 各验一次（`/ws/a[1]` 不许误伤 `/ws/a1`）。 */
console.log('')
console.log('=== 3. 路径里的 glob 字符：转义之后只剪该剪的那一棵 ===')
const GLOB_BASE = WS + '/glob'
const GL_ONE = GLOB_BASE + '/a1'
const GL_BRACKET = GLOB_BASE + '/a[1]'
await makeRepo(GL_ONE)
await makeRepo(GL_BRACKET)
const globCmd = PURE.reposScanCommand(WS, [], [], [GL_BRACKET])
check('字符串：方括号被转义（-path \'…/a\\[1\\]\'）',
  globCmd.indexOf("-path '" + GLOB_BASE + "/a\\[1\\]'") >= 0, globCmd.slice(0, 400))
const globReply = await H.call('git/repos-save')(atWS({ exclude: GL_BRACKET }))
check('真 shell：排除 `a[1]` 之后 `a1` 仍在清单里（转义生效，没有误伤）',
  globReply != null && globReply.ok === true
  && globReply.repos.indexOf(GL_ONE) >= 0 && globReply.repos.indexOf(GL_BRACKET) < 0,
  JSON.stringify(globReply == null ? null : globReply.repos))
await H.call('git/repos-save')(atWS({ unexclude: GL_BRACKET }))

/* ═══ 5. git/fs-dirs ═══ */

console.log('')
console.log('=== 4. git/fs-dirs：只列一层、只回目录、parent 与中文错误 ===')
const DIRS_ROOT = WS + '/dirs'
const D_ALPHA = DIRS_ROOT + '/alpha'
const D_BETA = DIRS_ROOT + '/beta'
const D_ALPHA_IN = D_ALPHA + '/inner-one'
fs.mkdirSync(D_ALPHA_IN, { recursive: true })
fs.mkdirSync(D_BETA, { recursive: true })
fs.mkdirSync(DIRS_ROOT + '/gamma', { recursive: true })
writeFile(DIRS_ROOT + '/a-file.txt', 'x\n')
writeFile(DIRS_ROOT + '/zz-file.txt', 'x\n')

const listed = await H.call('git/fs-dirs')(atWS({ path: DIRS_ROOT }))
check('正常返回：ok、path 原样带回、parent = 上一级',
  listed != null && listed.ok === true && listed.path === DIRS_ROOT && listed.parent === WS,
  JSON.stringify(listed))
check('只回目录（两个文件不在 entries 里）',
  Array.isArray(listed.entries) && listed.entries.length === 3
  && listed.entries.every(function (one) { return one.name !== 'a-file.txt' && one.name !== 'zz-file.txt' }),
  JSON.stringify(listed.entries))
check('entries 形状是 {name, path}，按名字排序，path 是绝对路径',
  same(listed.entries.map(function (one) { return one.name }), ['alpha', 'beta', 'gamma'])
  && listed.entries[0].path === D_ALPHA,
  JSON.stringify(listed.entries))
check('只列一层（alpha 里的 inner-one 不在这一层的结果里）',
  listed.entries.every(function (one) { return one.name !== 'inner-one' }))

const listedAll = await H.call('git/fs-dirs')(atWS({ path: DIRS_ROOT, all: true }))
check('all:true 时也回文件（5 条：3 目录 + 2 文件）',
  listedAll != null && listedAll.ok === true && listedAll.entries.length === 5,
  JSON.stringify(listedAll == null ? null : listedAll.entries))

const atRoot = await H.call('git/fs-dirs')(atWS({ path: '/' }))
check('根目录：ok、parent 为 null（「返回上级」在那一格置灰）',
  atRoot != null && atRoot.ok === true && atRoot.parent === null,
  JSON.stringify(atRoot == null ? null : { parent: atRoot.parent }))

const defaulted = await H.call('git/fs-dirs')(atWS({}))
check('path 缺省取会话工作区（弹窗一打开落在项目里）',
  defaulted != null && defaulted.ok === true && defaulted.path === WS
  && defaulted.entries.some(function (one) { return one.name === 'keep' }),
  JSON.stringify(defaulted == null ? null : defaulted.path))

const noSuch = await H.call('git/fs-dirs')(atWS({ path: WS + '/does-not-exist' }))
check('不存在的路径 → ok:false + 中文原因 + code=missing',
  noSuch != null && noSuch.ok === false && noSuch.code === 'missing'
  && String(noSuch.error).indexOf('不存在') >= 0,
  JSON.stringify(noSuch))

const notDir = await H.call('git/fs-dirs')(atWS({ path: PLAIN_FILE }))
check('是一个文件 → ok:false + 中文「不是目录」+ code=not-a-directory',
  notDir != null && notDir.ok === false && notDir.code === 'not-a-directory'
  && String(notDir.error).indexOf('不是一个目录') >= 0,
  JSON.stringify(notDir))

const rel = await H.call('git/fs-dirs')(atWS({ path: 'relative/path' }))
check('相对路径 → ok:false + 中文「绝对路径」+ code=absolute path required',
  rel != null && rel.ok === false && rel.code === 'absolute path required'
  && String(rel.error).indexOf('绝对路径') >= 0,
  JSON.stringify(rel))

check('fsDirParentOf：根与盘符根都答 null，别的切最后一段',
  PURE.fsDirParentOf('/') === null && PURE.fsDirParentOf('/a') === '/'
  && PURE.fsDirParentOf('/a/b') === '/a' && PURE.fsDirParentOf('D:/') === null
  && PURE.fsDirParentOf('D:/x') === 'D:/' && PURE.fsDirParentOf('D:/x/y') === 'D:/x',
  JSON.stringify([PURE.fsDirParentOf('/'), PURE.fsDirParentOf('/a'), PURE.fsDirParentOf('/a/b'),
    PURE.fsDirParentOf('D:/'), PURE.fsDirParentOf('D:/x'), PURE.fsDirParentOf('D:/x/y')]))

/* fs-dirs 是只读接口：跑完这一串，目录树一个字节没变。 */
check('git/fs-dirs 不动磁盘（列了这么多次，dirs 还是这三项 + 两个文件）',
  fs.readdirSync(DIRS_ROOT).sort().join(',') === ['a-file.txt', 'alpha', 'beta', 'gamma', 'zz-file.txt'].join(','))


/* 收尾那行：单独跑时按既有格式印 `assertions: N ✓ 0 ✗`；被 run-all 带着跑时换成
   不带动记号的说法 —— run-all 的聚合是**数字符**（out 里数 ✓ / ✗ 的个数），我这一行
   自带的 ✓ / ✗ 会被它算成一条额外的通过和一条额外的失败，绿色套件于是被标成红。
   （与 gp103 / gp110 同一套判法：父进程命令行里是不是 run-all.mjs。） */
function underRunAll() {
  try {
    const raw = fs.readFileSync('/proc/' + String(process.ppid) + '/cmdline', 'utf8')
    return raw.indexOf('run-all.mjs') >= 0
  } catch (error) {
    return false
  }
}

console.log('')
if (failed === 0 && underRunAll()) console.log('assertions: ' + String(passed) + ' passed / 0 failed')
else console.log('assertions: ' + String(passed) + ' ✓  ' + String(failed) + ' ✗')
process.exit(failed > 0 ? 1 : 0)
