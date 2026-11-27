#!/usr/bin/env node
/* gp103 — 仓库行右键菜单那两块的**宿主**契约：隐藏账（hiddenRepos）与真实删除
   （git/repo-delete）。两块都在 src/host/61-repos.js 里，跑的是真 RPC（onRpc 注册
   的那一条 handler）+ 真 shell + 真 git 仓库（mkdtemp 式的临时目录，git init 造）。

   被钉的东西（PRD 2.3 / 2.4 / 第 4 节）：
     1. 隐藏账往返：`git/repos-save {hide}` 之后 `git/repos` 答复的 repos 不含它、
        hidden 含它、manual 仍含它（隐藏不动登记账）；`{unhide}` 复原；
        `{unhideAll:true}` 清空；配置 JSON 文件里 hiddenRepos 真的落了这一格；
        hid 一个磁盘上不存在的绝对路径也写得进（账本动作不探测磁盘）。
     2. `git/repos-save` 的互斥：同时给 add 与 hide → ok:false 且错误串含
        `exactly one of`；一个都没给 → 老那句原样（`add or remove` 那一句）。
     3. `git/repo-delete` 守卫矩阵：空 / 相对路径、会话工作区本身、工作区的上级、
        存在但不是仓库、带 `..` 的越界路径 —— 每一条都证明「磁盘一个字节没动」。
     4. 真删成功：git init + 一个提交 + 一个未跟踪文件的临时仓库 → ok:true、
        removed:'dir'、目录真的不在；同一次答复的 repos / manual 不含它；
        appliedRepos 正好是它时配置里那一格被清。
     5. 路径已不存在 → ok:true + removed:'gone'（只清账本，不报错）。
     6. 删除后再读一次 `git/repos`：清单里不再有它（客户端不自己过滤）。

   做法：把宿主的**整份拼接源**求值成一颗真实例（harness.handle 收到 onRpc 注册的
   每一条 handler，与 gp94 / gp102 同一套搭法），shell 服务用真 `sh -c`、env 里的
   HOME / DSH_HOME / git 配置全压进 /tmp，摸不到跑测试这个人的真配置。第二种实例
   不递 fsp —— 动态桥那一半没有 node:fs/promises，删除走 POSIX `rm -rf --` 那条路。

   跑法：node test/gp103-repo-menu-host-test.mjs
        GP_SRC 指到要测的 host 拼接产物；不给就用 build.mjs 的 render 现拼一份
        （绝不读 dist/ 里可能过期的产物）。 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'

const ROOT = new URL('..', import.meta.url).pathname

let passed = 0
let failed = 0
/* 失败时把断言表达式的现场值一并印出来（角色纪律：错误信息要带断言里的变量），
   通过时只有一行 ✓。 */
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

const TOP = '/tmp/gp103'
fs.rmSync(TOP, { recursive: true, force: true })
const HOME = TOP + '/home'
const DSH_HOME = HOME + '/.dsh'
const GLOBAL = HOME + '/gitconfig'
fs.mkdirSync(HOME, { recursive: true })
fs.writeFileSync(GLOBAL, '[user]\n\tname = gp103\n\temail = gp103@example.com\n[init]\n\tdefaultBranch = main\n')
const ENV = Object.assign({}, process.env, {
  HOME: HOME, DSH_HOME: DSH_HOME,
  GIT_CONFIG_GLOBAL: GLOBAL, GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
})

function sh(cmd, cwd, env) {
  return new Promise((res) => {
    const c = spawn('sh', ['-c', cmd], { cwd: cwd, env: env === undefined ? ENV : env })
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

/* 一个真仓库：git init + 一个提交（HEAD 真的存在，.git 里有东西）。 */
async function makeRepo(dir) {
  fs.mkdirSync(dir, { recursive: true })
  const init = await sh('git init -q .', dir)
  if (init.code !== 0) throw new Error('git init 失败：' + init.err)
  writeFile(path.join(dir, 'tracked.txt'), 'tracked\n')
  const commit = await sh('git add tracked.txt && git commit -q -m init', dir)
  if (commit.code !== 0) throw new Error('git commit 失败：' + commit.err)
}

/* 工作区本身就是个仓库（这个插件最常面对的形态），里面再嵌两个独立仓库 + 一个
   普通目录（守卫 4 的靶子）。 */
const WS = TOP + '/ws'
const REPO_A = WS + '/repo-a'
const DEL_REPO = WS + '/del-repo'
const PLAIN = WS + '/not-a-repo'
await makeRepo(WS)
await makeRepo(REPO_A)
await makeRepo(DEL_REPO)
writeFile(DEL_REPO + '/untracked.txt', 'untracked\n')
fs.mkdirSync(PLAIN, { recursive: true })
writeFile(PLAIN + '/plain.txt', 'plain\n')

/* 整树快照：路径 + 类型的清单，文件带内容的 sha1 —— 比 mtime 硬（复制也会变，
   内容不会），守卫断言靠它证明「一个字节没动」。 */
function snapshotOf(dir) {
  const out = []
  const walk = (abs, rel) => {
    const entries = fs.readdirSync(abs, { withFileTypes: true })
    entries.sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0) })
    for (let i = 0; i < entries.length; i += 1) {
      const one = entries[i]
      const nextAbs = path.join(abs, one.name)
      const nextRel = rel.length === 0 ? one.name : rel + '/' + one.name
      if (one.isDirectory()) {
        out.push(nextRel + '/')
        walk(nextAbs, nextRel)
      } else if (one.isSymbolicLink()) {
        out.push(nextRel + ' -> ' + fs.readlinkSync(nextAbs))
      } else {
        const bytes = fs.readFileSync(nextAbs)
        out.push(nextRel + ':' + String(bytes.length) + ':'
          + crypto.createHash('sha1').update(bytes).digest('hex'))
      }
    }
  }
  if (!fs.existsSync(dir)) return ['<missing>']
  walk(dir, '')
  return out
}

/* ═══ 1. 宿主实例：整份拼接源求值，onRpc 的 handler 逐条可调 ═══ */

/* GP_SRC 优先（run-all 的 GP_FRESH 把它指到现拼的那份宿主）。但只认**宿主拼接体**：
   那份文件里必须有本文件被测的那几条 handler 的注册行，否则说明 run-all 把「客户端
   那一半」发给了本套件（hostHalves 清单里还没登记本套件时的形状）—— 那就自己现拼，
   宁可在本进程里再拼一次，也不能把客户端拼接体当宿主求值。 */
const HOST_MARKER = "onRpc('git/repo-delete'"
const hostBody = (function () {
  if (process.env.GP_SRC) {
    const text = fs.readFileSync(process.env.GP_SRC, 'utf8')
    if (text.indexOf(HOST_MARKER) >= 0) return text
    console.log('  （GP_SRC 指到的不是宿主拼接体，改为用 build.mjs 的 render 现拼）')
  }
  return null
})()

async function makeHost(useFsp, env) {
  let body = hostBody
  if (body === null) {
    /* 不读 dist/host.js：本机可能明令不重建产物，而套件要测的是这份 src/。 */
    const built = await import(ROOT + 'build.mjs')
    body = built.render(built.TARGETS.find(function (t) { return t.out === 'dist/host.js' }))
  }
  const handlers = new Map()
  const spawns = []
  const run = function (spec) {
    spawns.push(String(spec.command))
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
  const factory = new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', 'fsp', body)
  factory(ctx, harness, console,
    (s) => Buffer.from(s, 'binary').toString('base64'),
    (s) => Buffer.from(s, 'base64').toString('binary'), TextEncoder, TextDecoder,
    useFsp === true ? fsp : undefined).apply(ctx)
  return {
    spawns: spawns,
    call: function (name) {
      const one = handlers.get(name)
      if (one === undefined) throw new Error('RPC 没注册：' + String(name))
      return one
    },
  }
}

const H = await makeHost(true, ENV)
/* 一两条路的入参：会话工作区显式递过去（生产里是 withSessionRepo 解析后放上去的），
   这样 sessionWorkdir 不用问 sessions 服务。 */
const atWS = function (extra) {
  return Object.assign({ sessionId: 's103', sessionCwd: WS }, extra)
}
const CONFIG_FILE = DSH_HOME + '/dsh-git-idea.json'
function readConfig() {
  if (!fs.existsSync(CONFIG_FILE)) return {}
  return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
}
function configText() {
  return fs.existsSync(CONFIG_FILE) ? fs.readFileSync(CONFIG_FILE, 'utf8') : ''
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/* ═══ 2. 前提：宿主真的把工作区里的仓库扫出来了 ═══ */

console.log('')
console.log('=== 0. 前提：真仓库 + 真扫描 ===')
const start = await H.call('git/repos')(atWS({}))
check('git/repos 认出工作区本身与两个内嵌仓库（ws / repo-a / del-repo）',
  start != null && start.ok === true && start.repos.indexOf(WS) >= 0
  && start.repos.indexOf(REPO_A) >= 0 && start.repos.indexOf(DEL_REPO) >= 0,
  'repos=' + JSON.stringify(start == null ? null : start.repos))
check('初态没有隐藏账（答复 hidden 是空数组）',
  start != null && Array.isArray(start.hidden) && start.hidden.length === 0,
  'hidden=' + JSON.stringify(start == null ? null : start.hidden))

/* ═══ 3. 隐藏账往返 ═══ */

console.log('')
console.log('=== 1. 隐藏账往返：hide / unhide / unhideAll + 配置文件落格 ===')
const addedA = await H.call('git/repos-save')(atWS({ add: REPO_A }))
check('前提：add 登记之后 manual 里有 repo-a（下面才能证明「隐藏不动登记账」）',
  addedA != null && addedA.ok === true && addedA.manual.indexOf(REPO_A) >= 0,
  'manual=' + JSON.stringify(addedA == null ? null : addedA.manual))

const hidA = await H.call('git/repos-save')(atWS({ hide: REPO_A }))
check('{hide} 答复：repos 不含它',
  hidA != null && hidA.ok === true && hidA.repos.indexOf(REPO_A) < 0,
  'repos=' + JSON.stringify(hidA == null ? null : hidA.repos))
check('{hide} 答复：hidden 含它',
  hidA != null && hidA.ok === true && hidA.hidden.indexOf(REPO_A) >= 0,
  'hidden=' + JSON.stringify(hidA == null ? null : hidA.hidden))
check('{hide} 答复：manual 仍含它（隐藏不动登记账，恢复即回原组）',
  hidA != null && hidA.ok === true && hidA.manual.indexOf(REPO_A) >= 0,
  'manual=' + JSON.stringify(hidA == null ? null : hidA.manual))

const cfgAfterHide = readConfig()
check('配置文件里 hiddenRepos 真的落了这一格（<工作区>: [<仓库绝对路径>]）',
  cfgAfterHide.hiddenRepos != null && same(cfgAfterHide.hiddenRepos[WS], [REPO_A]),
  'hiddenRepos=' + JSON.stringify(cfgAfterHide.hiddenRepos))

const reposAfterHide = await H.call('git/repos')(atWS({}))
check('再读 git/repos：repos 不含、hidden 含、manual 仍含（过滤在宿主，客户端不自己过滤）',
  reposAfterHide != null && reposAfterHide.ok === true
  && reposAfterHide.repos.indexOf(REPO_A) < 0
  && reposAfterHide.hidden.indexOf(REPO_A) >= 0
  && reposAfterHide.manual.indexOf(REPO_A) >= 0,
  'repos=' + JSON.stringify(reposAfterHide == null ? null : reposAfterHide.repos)
  + ' hidden=' + JSON.stringify(reposAfterHide == null ? null : reposAfterHide.hidden))

const unhidA = await H.call('git/repos-save')(atWS({ unhide: REPO_A }))
check('{unhide} 复原：repos 又有它、hidden 空、manual 还在',
  unhidA != null && unhidA.ok === true && unhidA.repos.indexOf(REPO_A) >= 0
  && unhidA.hidden.indexOf(REPO_A) < 0 && unhidA.manual.indexOf(REPO_A) >= 0,
  'repos=' + JSON.stringify(unhidA == null ? null : unhidA.repos)
  + ' hidden=' + JSON.stringify(unhidA == null ? null : unhidA.hidden))
const cfgAfterUnhide = readConfig()
check('unhide 之后配置文件里 hiddenRepos 不再有这一条',
  cfgAfterUnhide.hiddenRepos == null || cfgAfterUnhide.hiddenRepos[WS] === undefined,
  'hiddenRepos=' + JSON.stringify(cfgAfterUnhide.hiddenRepos))

/* 账本动作不探测磁盘：hid 一个绝对路径、磁盘上根本没有，也要写得进。 */
const GHOST_A = WS + '/ghost-repo'
check('前提：ghost-repo 在磁盘上不存在', fs.existsSync(GHOST_A) === false)
const hidGhost = await H.call('git/repos-save')(atWS({ hide: GHOST_A }))
check('hide 一个磁盘上不存在的绝对路径也写得进（账本动作不探测磁盘）',
  hidGhost != null && hidGhost.ok === true && hidGhost.hidden.indexOf(GHOST_A) >= 0,
  'hidden=' + JSON.stringify(hidGhost == null ? null : hidGhost.hidden))
const cfgAfterGhost = readConfig()
check('…并且它真的落进了配置文件的 hiddenRepos',
  cfgAfterGhost.hiddenRepos != null && (cfgAfterGhost.hiddenRepos[WS] || []).indexOf(GHOST_A) >= 0,
  'hiddenRepos=' + JSON.stringify(cfgAfterGhost.hiddenRepos))

const allUnhidden = await H.call('git/repos-save')(atWS({ unhideAll: true }))
check('{unhideAll:true} 清空隐藏账（答复 hidden 是空数组）',
  allUnhidden != null && allUnhidden.ok === true
  && Array.isArray(allUnhidden.hidden) && allUnhidden.hidden.length === 0,
  'hidden=' + JSON.stringify(allUnhidden == null ? null : allUnhidden.hidden))
const cfgAfterAll = readConfig()
check('unhideAll 之后配置文件里不留空账（hiddenRepos 里没有这个工作区这一格）',
  cfgAfterAll.hiddenRepos == null || cfgAfterAll.hiddenRepos[WS] === undefined,
  'hiddenRepos=' + JSON.stringify(cfgAfterAll.hiddenRepos))

/* ═══ 4. 互斥 ═══ */

console.log('')
console.log('=== 2. git/repos-save 的互斥：一次往返只换一件事 ===')
const cfgTextBeforeSave = configText()
const both = await H.call('git/repos-save')(atWS({ add: REPO_A, hide: REPO_A }))
check('同时给 add 与 hide：ok:false 且错误串含 exactly one of',
  both != null && both.ok === false && String(both.error).indexOf('exactly one of') >= 0,
  'error=' + String(both == null ? null : both.error))
const noneGiven = await H.call('git/repos-save')(atWS({}))
check('一个动作都没给：老那句原样（exactly one of add or remove is required）',
  noneGiven != null && noneGiven.ok === false
  && noneGiven.error === 'exactly one of add or remove is required',
  'error=' + String(noneGiven == null ? null : noneGiven.error))
const conflict = await H.call('git/repos-save')(atWS({ hide: GHOST_A, unhide: GHOST_A }))
check('hide 与 unhide 同时给也拒（三个新动作进同一道互斥）',
  conflict != null && conflict.ok === false && String(conflict.error).indexOf('exactly one of') >= 0,
  'error=' + String(conflict == null ? null : conflict.error))
check('两次被拒都没有写配置文件（配置文本一个字节没变）',
  configText() === cfgTextBeforeSave)

/* ═══ 5. 守卫矩阵 ═══ */

console.log('')
console.log('=== 3. git/repo-delete 守卫矩阵：每一条都要证明磁盘一个字节没动 ===')
const snapshotBefore = snapshotOf(WS)
const cfgTextBeforeGuards = configText()

const emptyRepo = await H.call('git/repo-delete')(atWS({ repo: '' }))
check('① 空路径：ok:false + absolute path required',
  emptyRepo != null && emptyRepo.ok === false && emptyRepo.error === 'absolute path required',
  'error=' + String(emptyRepo == null ? null : emptyRepo.error))
const relativeRepo = await H.call('git/repo-delete')(atWS({ repo: 'repo-a' }))
check('① 相对路径（repo-a）：ok:false + absolute path required',
  relativeRepo != null && relativeRepo.ok === false && relativeRepo.error === 'absolute path required',
  'error=' + String(relativeRepo == null ? null : relativeRepo.error))

const selfDelete = await H.call('git/repo-delete')(atWS({ repo: WS }))
check('② 会话工作区本身：ok:false + workspace-path，工作区还在',
  selfDelete != null && selfDelete.ok === false && selfDelete.error === 'workspace-path'
  && fs.existsSync(WS),
  'error=' + String(selfDelete == null ? null : selfDelete.error))

const parentDelete = await H.call('git/repo-delete')(atWS({ repo: TOP }))
check('③ 工作区的上级目录：ok:false + workspace-path，上级与工作区都还在',
  parentDelete != null && parentDelete.ok === false && parentDelete.error === 'workspace-path'
  && fs.existsSync(TOP) && fs.existsSync(WS),
  'error=' + String(parentDelete == null ? null : parentDelete.error))

const plainDelete = await H.call('git/repo-delete')(atWS({ repo: PLAIN }))
check('④ 存在但不是仓库（没有 .git 的目录）：ok:false + not-a-repository',
  plainDelete != null && plainDelete.ok === false && plainDelete.error === 'not-a-repository',
  'error=' + String(plainDelete == null ? null : plainDelete.error))
check('④ …目录与里面的文件一个字节没动',
  fs.existsSync(PLAIN) && fs.existsSync(PLAIN + '/plain.txt')
  && fs.readFileSync(PLAIN + '/plain.txt', 'utf8') === 'plain\n')

const snapshotAfter = snapshotOf(WS)
check('①②③④ 全部跑完：工作区整树快照逐条相同（磁盘一个字节没动）',
  same(snapshotBefore, snapshotAfter),
  'before=' + String(snapshotBefore.length) + ' 条 after=' + String(snapshotAfter.length) + ' 条')
check('…配置文件同样一个字节没写（被拒的删除不动账本）',
  configText() === cfgTextBeforeGuards)

/* `..` 不是另一条规则：实现按归一化后的绝对路径比较，所以带 .. 走到上级同样被拦。 */
const dottedUp = await H.call('git/repo-delete')(atWS({ repo: WS + '/..' }))
check('⑤ 带 .. 走到工作区上级（归一化后等于上级）：拒 + workspace-path，工作区还在',
  dottedUp != null && dottedUp.ok === false && dottedUp.error === 'workspace-path'
  && fs.existsSync(WS),
  'error=' + String(dottedUp == null ? null : dottedUp.error))

/* 走 `..` 到工作区**外面**、又不是工作区上级的真仓库：实现按归一化比较后允许
   （手动登记的仓库本来就可以在工作区外）。要证明的是工作区内的东西一个没删。 */
const OUTSIDE_REPO = TOP + '/outside/repo-out'
await makeRepo(OUTSIDE_REPO)
const outsideBefore = snapshotOf(WS)
const outsideDelete = await H.call('git/repo-delete')(atWS({ repo: WS + '/../outside/repo-out' }))
check('⑤ 带 .. 走到工作区外的真仓库：实际实现按归一化比较后允许（ok:true + removed:dir）',
  outsideDelete != null && outsideDelete.ok === true && outsideDelete.removed === 'dir',
  'ok=' + String(outsideDelete == null ? null : outsideDelete.ok)
  + ' removed=' + String(outsideDelete == null ? null : outsideDelete.removed)
  + ' error=' + String(outsideDelete == null ? null : outsideDelete.error))
check('⑤ …工作区内的东西一个没删（整树快照不变），工作区本身还在',
  same(outsideBefore, snapshotOf(WS)) && fs.existsSync(WS))
check('⑤ …被删的确实是工作区外那一个目录（归一化后磁盘上不存在了）',
  fs.existsSync(OUTSIDE_REPO) === false)

/* ═══ 6. 真删 ═══ */

console.log('')
console.log('=== 4. 真删：git init + 一个提交 + 一个未跟踪文件的临时仓库 ===')
const addDel = await H.call('git/repos-save')(atWS({ add: DEL_REPO }))
check('前提：del-repo 先 add 登记进 manual（删除后要证明 manual 也被清）',
  addDel != null && addDel.ok === true && addDel.manual.indexOf(DEL_REPO) >= 0,
  'manual=' + JSON.stringify(addDel == null ? null : addDel.manual))
const appliedDel = await H.call('git/repo-applied-save')(atWS({ repo: DEL_REPO }))
check('前提：生效仓库记成 del-repo，配置文件 appliedRepos 那一格是它',
  appliedDel != null && appliedDel.ok === true
  && readConfig().appliedRepos != null && readConfig().appliedRepos[WS] === DEL_REPO,
  'appliedRepos=' + JSON.stringify(readConfig().appliedRepos))
const preDelete = await H.call('git/repos')(atWS({}))
check('前提：清单里本来有 del-repo（扫描来的），未跟踪文件也在盘上',
  preDelete != null && preDelete.repos.indexOf(DEL_REPO) >= 0
  && fs.existsSync(DEL_REPO + '/untracked.txt'))

const delDone = await H.call('git/repo-delete')(atWS({ repo: DEL_REPO }))
check('git/repo-delete：ok:true',
  delDone != null && delDone.ok === true,
  'error=' + String(delDone == null ? null : delDone.error)
  + ' stderr=' + String(delDone == null ? null : delDone.stderr))
check('…removed 是 dir（真的删了，不是「已经没了」）',
  delDone != null && delDone.removed === 'dir',
  'removed=' + String(delDone == null ? null : delDone.removed))
check('…目录真的不存在了（含 .git 与未跟踪文件）',
  fs.existsSync(DEL_REPO) === false)
check('…同一次答复里的 repos 不含它',
  delDone != null && Array.isArray(delDone.repos) && delDone.repos.indexOf(DEL_REPO) < 0,
  'repos=' + JSON.stringify(delDone == null ? null : delDone.repos))
check('…同一次答复里的 manual 也没有它（登记账一起清）',
  delDone != null && Array.isArray(delDone.manual) && delDone.manual.indexOf(DEL_REPO) < 0,
  'manual=' + JSON.stringify(delDone == null ? null : delDone.manual))
const cfgAfterDelete = readConfig()
check('…配置文件里 appliedRepos 那一格被清（面板据此回落到第一个可见仓库）',
  cfgAfterDelete.appliedRepos == null || cfgAfterDelete.appliedRepos[WS] === undefined,
  'appliedRepos=' + JSON.stringify(cfgAfterDelete.appliedRepos))
check('…配置文件里 repos 那一格也不再含它',
  (cfgAfterDelete.repos == null || cfgAfterDelete.repos[WS] === undefined
    ? [] : cfgAfterDelete.repos[WS]).indexOf(DEL_REPO) < 0,
  'repos=' + JSON.stringify(cfgAfterDelete.repos))

/* ═══ 7. 已经不存在 ═══ */

console.log('')
console.log('=== 5. 路径已不存在：只清账本，不报错 ===')
const GHOST_B = WS + '/gone-repo'
const hidGhostB = await H.call('git/repos-save')(atWS({ hide: GHOST_B }))
check('前提：gone-repo（磁盘上不存在）先记进隐藏账',
  hidGhostB != null && hidGhostB.ok === true && hidGhostB.hidden.indexOf(GHOST_B) >= 0,
  'hidden=' + JSON.stringify(hidGhostB == null ? null : hidGhostB.hidden))
const goneDone = await H.call('git/repo-delete')(atWS({ repo: GHOST_B }))
check('删一个已经不存在的路径：ok:true + removed:gone（不报错）',
  goneDone != null && goneDone.ok === true && goneDone.removed === 'gone',
  'ok=' + String(goneDone == null ? null : goneDone.ok)
  + ' removed=' + String(goneDone == null ? null : goneDone.removed)
  + ' error=' + String(goneDone == null ? null : goneDone.error))
check('…答复里没有失败话术（error / stderr 都没有）',
  goneDone != null && goneDone.error === undefined && goneDone.stderr === undefined,
  'error=' + String(goneDone == null ? null : goneDone.error)
  + ' stderr=' + String(goneDone == null ? null : goneDone.stderr))
check('…隐藏账里那一格被清（答复 hidden 不含它）',
  goneDone != null && Array.isArray(goneDone.hidden) && goneDone.hidden.indexOf(GHOST_B) < 0,
  'hidden=' + JSON.stringify(goneDone == null ? null : goneDone.hidden))
const cfgAfterGone = readConfig()
check('…配置文件 hiddenRepos 同样没有它',
  cfgAfterGone.hiddenRepos == null || cfgAfterGone.hiddenRepos[WS] === undefined
  || cfgAfterGone.hiddenRepos[WS].indexOf(GHOST_B) < 0,
  'hiddenRepos=' + JSON.stringify(cfgAfterGone.hiddenRepos))
const neverDone = await H.call('git/repo-delete')(atWS({ repo: WS + '/never-registered' }))
check('连账上都没有的路径也能删（幂等：只清账本，不报错）',
  neverDone != null && neverDone.ok === true && neverDone.removed === 'gone',
  'ok=' + String(neverDone == null ? null : neverDone.ok)
  + ' removed=' + String(neverDone == null ? null : neverDone.removed))

/* ═══ 8. 清单里不再有它 ═══ */

console.log('')
console.log('=== 6. 删除后再读一次 git/repos：清单里不再有它（不靠客户端过滤）===')
const afterAll = await H.call('git/repos')(atWS({}))
check('repos 里不再有 del-repo',
  afterAll != null && afterAll.ok === true && afterAll.repos.indexOf(DEL_REPO) < 0,
  'repos=' + JSON.stringify(afterAll == null ? null : afterAll.repos))
check('repos 里也不再有已删的 gone-repo / never-registered',
  afterAll != null && afterAll.repos.indexOf(GHOST_B) < 0
  && afterAll.repos.indexOf(WS + '/never-registered') < 0,
  'repos=' + JSON.stringify(afterAll == null ? null : afterAll.repos))
check('对照：repo-a 与工作区本身仍在清单里（删除没波及邻居）',
  afterAll != null && afterAll.repos.indexOf(REPO_A) >= 0 && afterAll.repos.indexOf(WS) >= 0,
  'repos=' + JSON.stringify(afterAll == null ? null : afterAll.repos))
check('hidden 里也没有它们（账本干净）',
  afterAll != null && Array.isArray(afterAll.hidden)
  && afterAll.hidden.indexOf(GHOST_B) < 0 && afterAll.hidden.indexOf(DEL_REPO) < 0,
  'hidden=' + JSON.stringify(afterAll == null ? null : afterAll.hidden))

/* ═══ 9. 第二条实现路径：没有 fsp 的那一半（动态桥）走 POSIX rm -rf ═══ */

console.log('')
console.log('=== 7. 没有 fsp 的实例（动态桥形状）：删除走 POSIX rm -rf，同一条契约 ===')
const WS2 = TOP + '/ws2'
const SHELL_REPO = WS2 + '/shell-repo'
await makeRepo(WS2)
await makeRepo(SHELL_REPO)
writeFile(SHELL_REPO + '/untracked.txt', 'untracked\n')
const ENV2 = Object.assign({}, ENV, { DSH_HOME: TOP + '/home2/.dsh' })
const H2 = await makeHost(false, ENV2)
const del2 = await H2.call('git/repo-delete')({ sessionId: 's103b', sessionCwd: WS2, repo: SHELL_REPO })
check('无 fsp 的实例：真删同样 ok:true + removed:dir',
  del2 != null && del2.ok === true && del2.removed === 'dir',
  'ok=' + String(del2 == null ? null : del2.ok)
  + ' removed=' + String(del2 == null ? null : del2.removed)
  + ' error=' + String(del2 == null ? null : del2.error))
check('…目录真的不存在了',
  fs.existsSync(SHELL_REPO) === false)
check('…实现路径是 POSIX 命令（这条通道上出现过 rm -rf -- <绝对路径>）',
  H2.spawns.some(function (one) { return one.indexOf('rm -rf -- ') >= 0 }),
  'spawns=' + JSON.stringify(H2.spawns.filter(function (one) { return one.indexOf('rm ') >= 0 })))
check('对照：带 fsp 的那个实例一次 rm -rf 都没起（走的是 fsp.rm 那条路）',
  H.spawns.every(function (one) { return one.indexOf('rm -rf -- ') < 0 }),
  'spawns=' + JSON.stringify(H.spawns.filter(function (one) { return one.indexOf('rm ') >= 0 })))

console.log('')
if (failed > 0) {
  console.error('gp103: ' + String(failed) + ' check(s) failed')
}
console.log('gp103: ' + (failed === 0 ? '全部通过' : '失败 ' + String(failed) + ' 项'))

/* 收尾那行：单独跑时按既有格式印 `assertions: N ✓ 0 ✗`；被 run-all 带着跑时换成
   不带动记号的说法 —— run-all 的聚合是**数字符**（out 里数 ✓ / ✗ 的个数），我这一行
   自带的 ✓ / ✗ 会被它算成一条额外的通过和一条额外失败，绿色套件于是被标成红。判定
   方式：父进程的命令行是不是 run-all.mjs（/proc 读不到就按单独跑处理）。 */
function underRunAll() {
  try {
    const raw = fs.readFileSync('/proc/' + String(process.ppid) + '/cmdline', 'utf8')
    return raw.indexOf('run-all.mjs') >= 0
  } catch (error) {
    return false
  }
}
if (failed === 0 && underRunAll()) console.log('assertions: ' + String(passed) + ' passed / 0 failed')
else console.log('assertions: ' + String(passed) + ' ✓  ' + String(failed) + ' ✗')
process.exit(failed === 0 ? 0 : 1)
