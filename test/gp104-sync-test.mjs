#!/usr/bin/env node
/* gp104 — 顶栏「推送 ↑」：推送优先 + 失败自动补救 + 项目级补救方式 + 「放入对话框」。
 *
 * 钉 PRD `.dsh/tmp/product/顶栏同步按钮/PRD.md`（v3.0）第 12 节的七条断言：
 *
 *   1. `remedyPlanOf`（78-actions.js 的纯函数）：非快进 / `[rejected]` / `fetch first` /
 *      `remote contains work` → `retry-pull` 且带上项目补救方式；认证、权限、钩子、网络
 *      → `none`；没有上游三种写法 → `setup-upstream`；`alreadyRemedied: true` →
 *      `already-remedied`（任何文本都不再补救）。
 *   2. 端到端顺序（桩宿主）：push 失败 → 拉取一次 → 再 push 一次；第二次失败不再拉。
 *   3. 拉取失败时第二次 push 一次都不发。
 *   4. `syncRemedy` 的归一化（非法值丢弃、绝对路径、条数上限）与「跟随全局」= 删格。
 *   5. `dialogNetKeys` 的默认、次序、进出切换。
 *   6. 顶栏仍然是五颗键（⟳ ⇣ ↓ ↷ ↑）—— 不许出现第六颗。
 *   7. 四处右键菜单最后一项文案随 `dialogNetKeys` 切换。
 *
 * 做法沿用 gp101 / gp103：
 *   · 客户端世界用 gp69-env 的 makeEnv（迷你 React + 假 DOM + host.call 全桩）：
 *     整份 client 源经它求值、挂真面板、点真按钮；
 *   · 纯函数直测：client 源是 `return { apply(ctx) { … } }`，声明全在 apply 里，外面
 *     拿不到。这里在**源码串的末尾**（apply 收尾之前）补一行「把几个函数交给
 *     ctx.__gp104」—— 只改用例手里的那份串，src/ 与仓库产物一个字节不动，测的仍是
 *     磁盘上这份源码；
 *   · 宿主世界（syncRemedy 的归一化 + 落盘）把 host 整份源求值成一颗真实例，shell
 *     服务起真 `sh -c`，HOME / DSH_HOME 全压进 /tmp，配置文件真的写在磁盘上再读回来。
 *
 * 跑法：node test/gp104-sync-test.mjs
 *      GP_SRC 指到要测的 host 拼接产物；不给就用 build.mjs 的 render 现拼一份
 *      （绝不读 dist/ 里可能过期的产物）。
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

import { makeEnv } from './gp69-env.mjs'

let failed = 0
const ok = (label, value, detail) => {
  if (value !== true) failed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label + (value === true || detail === undefined ? '' : '   ← ' + detail))
}
const ROOT = new URL('..', import.meta.url).pathname
const built = await import(ROOT + 'build.mjs')

/* ═══════════════════════════════════════════════════════════════════
   0. 客户端源 + 纯函数透视口
   ═══════════════════════════════════════════════════════════════════ */

let clientSrc = built.render(built.TARGETS.find(function (t) { return t.out === 'dist/client.js' }))
const CLIENT_TAIL = '\n  },\n}\n'
if (clientSrc.slice(-CLIENT_TAIL.length) !== CLIENT_TAIL) {
  throw new Error('gp104: client 源的收尾不是预期的那三个字符 —— 透视口的注入点找不到了')
}
/* 透视口：apply 的收尾处，所有 const 都已求值、函数声明都已就位。交给用例的是
   函数本身（闭着插件自己的作用域），不是副本。 */
const GRAB = '\n    if (ctx != null && typeof ctx.__gp104Grab === \'function\') ctx.__gp104Grab({'
  + ' remedyPlanOf: remedyPlanOf, syncRemedyDoneNote: syncRemedyDoneNote,'
  + ' syncRemedyNoneNote: syncRemedyNoneNote, syncRemedyPullFailNote: syncRemedyPullFailNote,'
  + ' repoRemedyOf: repoRemedyOf, repoRemedyChoiceOf: repoRemedyChoiceOf,'
  + ' remedyPullPayloadOf: remedyPullPayloadOf,'
  + ' setRepoRemedy: setRepoRemedy, remedyLabelOf: remedyLabelOf,'
  + ' normalizeSettings: normalizeSettings, toggleDialogNetKey: toggleDialogNetKey,'
  + ' savePluginConfig: savePluginConfig,'
  + ' pluginConfigOf: function () { return pluginConfig },'
  + ' gitSettingsOf: function () { return gitSettings } })\n'
clientSrc = clientSrc.slice(0, clientSrc.length - CLIENT_TAIL.length) + GRAB + CLIENT_TAIL

const env = makeEnv({ arrayByRef: true })
let pure = null
env.ctx.__gp104Grab = function (api) { pure = api }
/* 客户端世界的宿主桩：面板一开就是一串读数。每个用例用 scriptOver 换答复。 */
const calls = []
const realCall = env.host.call
let scriptOver = {}
let workReply = {
  ok: true, repo: '/tmp/ws', branch: 'main', detached: false, upstream: 'origin/main',
  ahead: 1, behind: 0, sequencer: null, staged: [], unstaged: [], untracked: [], unmerged: [],
}
const CONFIG_PATH = '/tmp/gp104-home/.dsh/dsh-git-idea.json'
env.host.call = function (method, args) {
  calls.push({ method: method, args: args })
  const over = scriptOver[method]
  if (over !== undefined) return over(args)
  if (method === 'git/panel') return Promise.resolve(workReply)
  if (method === 'git/refs') {
    return Promise.resolve({
      ok: true, repo: '/tmp/ws', current: ['main'],
      local: [{ segments: ['main'], data: 'main', upstream: 'origin/main', ahead: 1, behind: 0 }],
      remote: [{ name: 'origin', refs: [{ segments: ['main'], data: 'origin/main' }] }],
    })
  }
  if (method === 'git/repos') {
    return Promise.resolve({ ok: true, workspace: '/tmp/ws', repos: ['/tmp/ws'], manual: [], missing: [], links: [] })
  }
  if (method === 'git/config') return Promise.resolve({ ok: true, path: CONFIG_PATH, config: {} })
  if (method === 'git/config-save') {
    return Promise.resolve({ ok: true, path: CONFIG_PATH, config: args != null ? args.config : {} })
  }
  return realCall(method, args)
}
const comps = env.apply(clientSrc)
const makeEl = env.makeElement
const byCls = env.byClass
const textOf = env.textOf
const buttonsOf = env.buttonsOf
const wait = env.wait
const callsOf = (method) => calls.filter((one) => one.method === method)
const markOf = () => calls.length
const callsSince = (mark, method) => calls.slice(mark).filter((one) => one.method === method)
const lastCallOf = (method) => {
  const list = callsOf(method)
  return list.length === 0 ? null : list[list.length - 1].args
}
const clickEv = () => ({ clientX: 12, clientY: 12, preventDefault() {}, stopPropagation() {} })

console.log('')
console.log('=== 1. remedyPlanOf：四种输出各由什么报错触发（PRD 12.1）===')
{
  ok('透视口拿到了纯函数（remedyPlanOf / syncRemedy* / repoRemedy*）',
    pure != null && typeof pure.remedyPlanOf === 'function' && typeof pure.repoRemedyOf === 'function')
  const plan = (message, mode, already) => pure.remedyPlanOf({ message: message, mode: mode, alreadyRemedied: already === true })

  /* ① retry-pull：远端有你没有的提交 */
  const nonFast = ' ! [rejected]        main -> main (non-fast-forward)\n'
    + "error: failed to push some refs to 'git@github.com:a/b.git'"
  const p1 = plan(nonFast, 'merge')
  ok('non-fast-forward → retry-pull，mode 按项目级补救方式给 merge',
    p1.kind === 'retry-pull' && p1.mode === 'merge', JSON.stringify(p1))
  const p2 = plan('! [rejected] main -> main (fetch first)', 'rebase')
  ok('[rejected] + fetch first → retry-pull，mode 给 rebase',
    p2.kind === 'retry-pull' && p2.mode === 'rebase', JSON.stringify(p2))
  const p3 = plan('hint: Updates were rejected because the remote contains work that you do not have locally.', 'merge')
  ok('remote contains work → retry-pull（骨架里列的第三种说法）',
    p3.kind === 'retry-pull' && p3.mode === 'merge', JSON.stringify(p3))
  ok('项目级补救方式只有 merge / rebase 两种产出，缺省落 merge',
    plan(nonFast, '', false).mode === 'merge' && plan(nonFast, 'rebase', false).mode === 'rebase'
    && ['merge', 'rebase'].indexOf(plan(nonFast, 'squash', false).mode) >= 0)

  /* ② setup-upstream：没有上游的三种写法 */
  const up1 = plan('fatal: The current branch main has no upstream branch.', 'merge')
  const up2 = plan('fatal: no upstream configured for branch \'main\'', 'merge')
  const up3 = plan('fatal: --set-upstream is required before pushing', 'merge')
  ok('没有上游三种写法（has no upstream / no upstream configured / set-upstream）→ setup-upstream',
    up1.kind === 'setup-upstream' && up2.kind === 'setup-upstream' && up3.kind === 'setup-upstream',
    JSON.stringify([up1, up2, up3]))

  /* ③ none：认证 / 权限 / 钩子 / 网络一律不重试 */
  const auth = plan('remote: Invalid username or password.\nfatal: Authentication failed for \'https://x/y.git\'', 'merge')
  const perm = plan('git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.', 'merge')
  const hook = plan('remote: error: hook declined\n ! [remote rejected] main -> main (pre-receive hook declined)\n'
    + "error: failed to push some refs to 'git@github.com:a/b.git'", 'merge')
  const net = plan('fatal: unable to access \'https://x/y.git\': Could not resolve host: x', 'merge')
  ok('认证失败 → none', auth.kind === 'none', JSON.stringify(auth))
  ok('权限被拒（Permission denied / Could not read from remote）→ none', perm.kind === 'none', JSON.stringify(perm))
  ok('钩子拒收（pre-receive hook declined）→ none —— 哪怕 git 同时补了 failed to push some refs',
    hook.kind === 'none', JSON.stringify(hook))
  ok('网络不通（Could not resolve host / unable to access）→ none', net.kind === 'none', JSON.stringify(net))
  ok('认不出的报错 / 空报错 → none（宁可不动）',
    plan('fatal: something nobody has seen before', 'merge').kind === 'none'
    && plan('', 'merge').kind === 'none' && plan(null, 'merge').kind === 'none')

  /* ④ already-remedied：任何文本都不再补救 */
  ok('alreadyRemedied:true → already-remedied（非快进文本也不再补救）',
    plan(nonFast, 'merge', true).kind === 'already-remedied')
  ok('alreadyRemedied:true 连「没有上游」也不再补救',
    plan('fatal: The current branch main has no upstream branch.', 'merge', true).kind === 'already-remedied')

  /* ⑤ 文案（PRD 第 8 节）*/
  ok('补救成功两句：合并款 / 变基款各一句，都点名「已…后重新推送成功」',
    pure.syncRemedyDoneNote('merge').indexOf('已合并拉取（git pull）后重新推送成功') >= 0
    && pure.syncRemedyDoneNote('rebase').indexOf('已变基拉取（git pull --rebase）后重新推送成功') >= 0
    && pure.syncRemedyDoneNote('merge').indexOf('远端有你没有的提交') >= 0)
  ok('不可自愈那一句：git 原话 + （没有做任何自动补救）',
    pure.syncRemedyNoneNote('fatal: Authentication failed').indexOf('fatal: Authentication failed') === 0
    && pure.syncRemedyNoneNote('fatal: Authentication failed').indexOf('（没有做任何自动补救）') > 0)
  ok('拉取失败那一句：拉取原话 + （这次没有再次推送）',
    pure.syncRemedyPullFailNote('error: Your local changes would be overwritten').indexOf('error: Your local changes') === 0
    && pure.syncRemedyPullFailNote('error: Your local changes would be overwritten').indexOf('（这次没有再次推送）') > 0)
  /* 缺陷 3：RPC 层失败（Failed to fetch，git 根本没被拉起）时错误条不许只剩兜底文案 ——
     没拿到 git 输出的场合要补一句「这次请求本身就没到宿主」，读者才分得清「git 拒绝了
     我」与「命令没发出去」；正常路径上「git 原话优先」的次序一个字节不变。 */
  const noOutput = pure.syncRemedyNoneNote('')
  ok('缺陷 3：没拿到 git 输出时兜底句补「没拿到 git 的输出：这次请求本身就没到宿主」',
    noOutput.indexOf('推送失败（没有做任何自动补救）') === 0
    && noOutput.indexOf('没拿到 git 的输出：这次请求本身就没到宿主') > 0, noOutput)
  ok('缺陷 3：有 git 原话时原话仍旧排第一，不掺那句「没拿到输出」',
    pure.syncRemedyNoneNote('fatal: Authentication failed').indexOf('fatal: Authentication failed') === 0
    && pure.syncRemedyNoneNote('fatal: Authentication failed').indexOf('没拿到 git 的输出') < 0)
}

console.log('')
console.log('=== 1b. 项目级补救方式（repoRemedyOf / setRepoRemedy，client 侧）===')
{
  const REPO = '/tmp/ws'
  const REPO2 = '/tmp/ws2'
  pure.savePluginConfig(Object.assign({}, pure.pluginConfigOf(), { syncRemedy: {}, pullRebase: false }))
  ok('没选过的仓库跟随全局：pullRebase=false → merge',
    pure.repoRemedyOf(REPO) === 'merge' && pure.repoRemedyChoiceOf(REPO) === '')
  pure.savePluginConfig(Object.assign({}, pure.pluginConfigOf(), { pullRebase: true }))
  ok('没选过的仓库跟随全局：pullRebase=true → rebase（choice 仍是空 = 跟随全局）',
    pure.repoRemedyOf(REPO) === 'rebase' && pure.repoRemedyChoiceOf(REPO) === '')
  pure.setRepoRemedy(REPO, 'merge')
  ok('选了「合并拉取」：choice=merge，且盖过全局的 pullRebase',
    pure.repoRemedyChoiceOf(REPO) === 'merge' && pure.repoRemedyOf(REPO) === 'merge'
    && pure.pluginConfigOf().syncRemedy[REPO] === 'merge')
  pure.setRepoRemedy(REPO, 'rebase')
  ok('换成「变基拉取」：同一格被覆盖（一仓一份，不是追加）',
    pure.repoRemedyChoiceOf(REPO) === 'rebase' && pure.pluginConfigOf().syncRemedy[REPO] === 'rebase')
  pure.setRepoRemedy(REPO2, 'merge')
  pure.setRepoRemedy(REPO, '')
  ok('选「跟随全局」= 删掉这一格（配置里没有这个键），别的仓库那一格一个字节不动',
    pure.repoRemedyChoiceOf(REPO) === ''
    && pure.pluginConfigOf().syncRemedy[REPO] === undefined
    && pure.pluginConfigOf().syncRemedy[REPO2] === 'merge')
  ok('非法补救方式 / 空仓库路径：当作跟随全局（删格），不写脏值',
    pure.setRepoRemedy(REPO2, 'squash') === '' && pure.pluginConfigOf().syncRemedy[REPO2] === undefined
    && pure.setRepoRemedy('', 'merge') === '')
  ok('补救方式的人话名一份：merge=合并拉取 / rebase=变基拉取',
    pure.remedyLabelOf('merge') === '合并拉取' && pure.remedyLabelOf('rebase') === '变基拉取')

  /* 补救那一步的请求体（remedyPullPayloadOf，面板 / 卡片 / 芯片三处共用一份）：
     选了什么就发什么；只有「跟随全局」两个实参都不带 —— 全局 pullRebase 由宿主说
     了算，客户端不替它把答案钉死。 */
  const payloadJson = (repo) => JSON.stringify(pure.remedyPullPayloadOf(repo))
  pure.savePluginConfig(Object.assign({}, pure.pluginConfigOf(), { pullRebase: true }))
  pure.setRepoRemedy(REPO, 'merge')
  ok('请求体：项目补救方式 = 合并拉取 → { merge: true }（一个 rebase 都不带）',
    payloadJson(REPO) === '{"merge":true}', payloadJson(REPO))
  pure.setRepoRemedy(REPO, 'rebase')
  ok('请求体：项目补救方式 = 变基拉取 → { rebase: true }（一个 merge 都不带）',
    payloadJson(REPO) === '{"rebase":true}', payloadJson(REPO))
  pure.setRepoRemedy(REPO, '')
  ok('请求体：跟随全局 → null（两个实参都不带，即使全局 pullRebase 开着）',
    pure.remedyPullPayloadOf(REPO) === null, payloadJson(REPO))
  pure.setRepoRemedy(REPO2, 'rebase')
  ok('请求体按仓库分开：选了 rebase 的那个仓库不会跟着别的仓库走',
    payloadJson(REPO2) === '{"rebase":true}' && pure.remedyPullPayloadOf(REPO) === null)
  pure.setRepoRemedy(REPO2, '')
  pure.savePluginConfig(Object.assign({}, pure.pluginConfigOf(), { pullRebase: false }))
}

console.log('')
console.log('=== 1c. dialogNetKeys：默认、次序、进出切换（PRD 12.5）===')
{
  ok('默认只有 push（输入框那一行每多一颗键都在跟输入框抢宽度）',
    JSON.stringify(pure.normalizeSettings(null).dialogNetKeys) === '["push"]')
  ok('旧存档没有这一格 → 回默认 ["push"]',
    JSON.stringify(pure.normalizeSettings({ watchChip: false }).dialogNetKeys) === '["push"]')
  ok('次序固定 fetch → pull → rebase → push（与写进存档的先后无关）',
    JSON.stringify(pure.normalizeSettings({ dialogNetKeys: ['push', 'rebase', 'fetch', 'pull'] }).dialogNetKeys)
      === '["fetch","pull","rebase","push"]')
  ok('非法值 / 重复值滤掉（认不出的一律不进对话框）',
    JSON.stringify(pure.normalizeSettings({ dialogNetKeys: ['push', 'sync', 'push', 7] }).dialogNetKeys)
      === '["push"]')
  ok('上限就是那四个动作本身（全放 = 四项）',
    pure.normalizeSettings({ dialogNetKeys: ['fetch', 'pull', 'rebase', 'push', 'fetch'] }).dialogNetKeys.length === 4)

  pure.savePluginConfig(Object.assign({}, pure.pluginConfigOf(), { pullRebase: false }))
  pure.toggleDialogNetKey('fetch')
  ok('放进取回：push 还在、fetch 排到它前面（次序由 NET_KEY_ORDER 决定）',
    JSON.stringify(pure.gitSettingsOf().dialogNetKeys) === '["fetch","push"]')
  pure.toggleDialogNetKey('push')
  ok('移出同步：只剩 fetch（同一项再点一次就是拿出来）',
    JSON.stringify(pure.gitSettingsOf().dialogNetKeys) === '["fetch"]')
  pure.toggleDialogNetKey('rebase')
  pure.toggleDialogNetKey('pull')
  ok('依次放进变基与拉取：次序仍是 fetch → pull → rebase（与加入先后无关）',
    JSON.stringify(pure.gitSettingsOf().dialogNetKeys) === '["fetch","pull","rebase"]')
  pure.toggleDialogNetKey('push')
  ok('四颗全放：fetch → pull → rebase → push',
    JSON.stringify(pure.gitSettingsOf().dialogNetKeys) === '["fetch","pull","rebase","push"]')
  pure.toggleDialogNetKey('unknown')
  ok('认不出的键什么都不做', pure.gitSettingsOf().dialogNetKeys.length === 4)
  /* 回到默认那一份：后面的菜单文案用例从「只有 push」出发。 */
  for (const key of ['fetch', 'pull', 'rebase']) pure.toggleDialogNetKey(key)
  ok('收回默认状态（只剩 push），供菜单文案用例使用',
    JSON.stringify(pure.gitSettingsOf().dialogNetKeys) === '["push"]')
}

console.log('')
console.log('=== 1d. 芯片：span role=button、次序、点击带 stopEvent（PRD 第 6 节）===')
{
  env.fibers.clear()
  let chipT = await env.renderUntilStable(makeEl(comps.chip, { sessionId: 's-104-chip' }), 'chip-104')
  const netsOf = (t) => byCls(t, 'dsh-git-chip-net')
  ok('默认只画一颗网络键（⇅），画在分支图标之前、分支名的左边',
    netsOf(chipT).length === 1 && textOf(netsOf(chipT)[0]) === '⇅'
    && textOf(chipT).indexOf('⇅') >= 0)
  ok('芯片里的网络键是 span role=button（不是嵌套 button —— 芯片本体才是 button）',
    netsOf(chipT)[0].type === 'span' && netsOf(chipT)[0].props.role === 'button')
  /* 点击：第一句必须 stopEvent，否则芯片本体的开合会被带出来 */
  let stopped = 0
  const netEv = () => ({ clientX: 5, clientY: 5, preventDefault() {}, stopPropagation() { stopped += 1 } })
  const markChip = markOf()
  netsOf(chipT)[0].props.onClick(netEv())
  await wait(20)
  ok('点芯片里的 ⇅：先 stopEvent（stopPropagation 被调到），再发一次 git/push',
    stopped === 1 && callsSince(markChip, 'git/push').length === 1,
    'stopped=' + String(stopped) + ' push=' + String(callsSince(markChip, 'git/push').length))

  pure.toggleDialogNetKey('fetch')
  pure.toggleDialogNetKey('pull')
  pure.toggleDialogNetKey('rebase')
  chipT = await env.renderUntilStable(makeEl(comps.chip, { sessionId: 's-104-chip' }), 'chip-104')
  const glyphs = netsOf(chipT).map((n) => textOf(n))
  ok('四颗全放时按固定次序画 ⇣ ↓ ↷ ⇅（与放进来的先后无关）',
    JSON.stringify(glyphs) === '["⇣","↓","↷","⇅"]', JSON.stringify(glyphs))
  ok('芯片订阅了本浏览器偏好（useGitSettings）：勾上/移出当场重画，不用等别的重绘',
    netsOf(chipT).length === 4)
  /* 右键：同一动作的小菜单，那一项是「从对话框移出」 */
  netsOf(chipT)[0].props.onContextMenu(netEv())
  chipT = await env.renderUntilStable(makeEl(comps.chip, { sessionId: 's-104-chip' }), 'chip-104')
  const chipMenu = byCls(chipT, 'dsh-git-chip-netmenu')[0]
  ok('芯片里的网络键右键开着一个小菜单，末项是「从对话框移出」',
    chipMenu !== undefined && textOf(chipMenu).indexOf('从对话框移出') >= 0)
  const outItem = buttonsOf(chipMenu).find((b) => textOf(b) === '从对话框移出')
    || byCls(chipMenu, 'dsh-git-menu-item').find((b) => textOf(b) === '从对话框移出')
  ok('点它就把「取回 ⇣」从对话框里拿掉（同一份 dialogNetKeys）',
    outItem !== undefined && (outItem.props.onClick(clickEv()), pure.gitSettingsOf().dialogNetKeys.indexOf('fetch') < 0))
  for (const key of ['pull', 'rebase', 'push']) pure.toggleDialogNetKey(key)
  pure.toggleDialogNetKey('push')
  ok('收回到默认（只剩 push）', JSON.stringify(pure.gitSettingsOf().dialogNetKeys) === '["push"]')
}

/* ═══════════════════════════════════════════════════════════════════
   2. 面板世界：顶栏五颗键 + ↑ 的菜单 + 端到端补救顺序
   ═══════════════════════════════════════════════════════════════════ */

env.fibers.clear()
let chipT0 = await env.renderUntilStable(makeEl(comps.chip, { sessionId: 's-104' }), 'chip-104-panel')
if (chipT0.props.className.indexOf('dsh-git-chip-open') < 0) { chipT0.props.onClick(); await wait(10) }
const mount = (sid) => env.renderUntilStable(makeEl(comps.popover, { sessionId: sid }), sid)
async function settle(sid) {
  let t = null
  for (let i = 0; i < 5; i += 1) { t = await mount(sid); await wait(12) }
  return t
}
let tree = await settle('s-104')
/* 生效仓库：面板的 init 那一读落地之后，单击仓库行把它指到 /tmp/ws（顶栏七件事都作用
   在生效仓库上，本套后面的端到端补救顺序都拿 /tmp/ws 当那个仓库；补救方式子菜单不再
   依赖这一下 —— appliedRepo 空着时它读的是 effectiveRepo 回落的那一份，见 3b）。 */
{
  const row = byCls(tree, 'dsh-git-repo-row').find((r) => String(r.key) === 'repo:/tmp/ws')
  if (row !== undefined && typeof row.props.onClick === 'function') {
    row.props.onClick()
    await wait(20)
    tree = await settle('s-104')
  }
}
const syncTools = (t) => {
  const group = byCls(t, 'dsh-git-sync')[0]
  return group === undefined ? [] : buttonsOf(group)
}
const toolOf = (t, glyph) => syncTools(t).find((b) => textOf(b) === glyph || textOf(b).indexOf(glyph) === 0)
const okNoteOf = (t) => {
  const node = byCls(t, 'dsh-git-oknote')[0]
  return node === undefined ? '' : textOf(node)
}
const errorOf = (t) => {
  const node = byCls(t, 'dsh-git-error')[0]
  return node === undefined ? '' : textOf(node)
}
const menuOf = (t) => byCls(t, 'dsh-git-menu')[0]
const menuButtons = (t) => (menuOf(t) === undefined ? [] : buttonsOf(menuOf(t)))
const menuLabels = (t) => menuButtons(t).map(textOf)
const subOf = (t) => byCls(t, 'dsh-git-menu-sub')[0]
async function openMenu(t, glyph) {
  const key = toolOf(t, glyph)
  if (key === undefined || typeof key.props.onContextMenu !== 'function') throw new Error('gp104: 顶栏没有 ' + glyph + ' 的右键挂点')
  key.props.onContextMenu(clickEv())
  await wait(10)
  return await settle('s-104')
}
async function openRemedySub(t) {
  const sub = subOf(t)
  if (sub === undefined) throw new Error('gp104: 推送菜单里没有「自动补救方式」子菜单')
  if (typeof sub.props.onMouseEnter === 'function') sub.props.onMouseEnter()
  await wait(10)
  return await settle('s-104')
}
const flyOf = (t) => byCls(t, 'dsh-git-menu-fly')[0]
const flyButtons = (t) => (flyOf(t) === undefined ? [] : buttonsOf(flyOf(t)))

console.log('')
console.log('=== 2. 顶栏仍然是五颗键（PRD 12.6，本单硬约束）===')
{
  const tools = syncTools(tree)
  ok('同步组里正好五颗键', tools.length === 5, '实际 ' + String(tools.length))
  /* ↑↓ 身上带角标数字（领先/落后），认字形时把那串数字剥掉再比。 */
  const glyphsOf = (one) => tools.map((b) => textOf(b).replace(/[0-9]+$/, ''))
  ok('五颗键的次序与名字：⟳ ⇣ ↓ ↷ ↑（键名也正好是那五个）',
    JSON.stringify(glyphsOf()) === JSON.stringify(['⟳', '⇣', '↓', '↷', '↑'])
    && JSON.stringify(tools.map((b) => b.key)) === JSON.stringify(['refresh', 'fetch', 'pull', 'rebase', 'push']),
    JSON.stringify(glyphsOf()) + ' / ' + JSON.stringify(tools.map((b) => b.key)))
  ok('没有第六颗（同步组里就这五颗，字形一一对上）',
    glyphsOf().every((g) => ['⟳', '⇣', '↓', '↷', '↑'].indexOf(g) >= 0))
  ok('五颗键里不存在 ⇅ / 同步 这类新键（顶栏不新增第六颗，同步并进 ↑）',
    tools.every((b) => String(b.props.title || '').indexOf('同步 ⇅') < 0 && textOf(b) !== '⇅'))
  ok('↑ 的悬停把四件事写全（推 / 被拒才拉 / 只一轮 / 不可自愈不重试）',
    String(toolOf(tree, '↑').props.title).indexOf('只补救一轮') >= 0
    && String(toolOf(tree, '↑').props.title).indexOf('认证') >= 0
    && String(toolOf(tree, '↑').props.title).indexOf('自动补救方式') >= 0)
}

console.log('')
console.log('=== 3. ↑ 右键菜单：五项、次序、子菜单三项带勾、末项随 dialogNetKeys（PRD 5 / 12.7）===')
{
  tree = await openMenu(tree, '↑')
  const labels = menuLabels(tree)
  ok('↑ 菜单五项、次序照 PRD：只推送（失败不补救） / 强制推送 / 显示待推送列表 / 自动补救方式 › / 放入对话框',
    labels.length === 5 && labels[0] === '只推送（失败不补救）' && labels[1] === '强制推送'
    && labels[2] === '显示待推送列表' && labels[3].indexOf('自动补救方式：') === 0
    && labels[4] === '从对话框移出',
    JSON.stringify(labels))
  ok('第一项的名字与左键区分开（「直接推送」已改名），title 说明「失败不自动补救」',
    String(menuButtons(tree)[0].props.title).indexOf('失败不自动补救') >= 0)
  ok('子菜单父项把当前值写在标签里（跟随全局时括号里给生效的那一种）',
    labels[3].indexOf('跟随全局') >= 0 && (labels[3].indexOf('合并拉取') >= 0 || labels[3].indexOf('变基拉取') >= 0))

  tree = await openRemedySub(tree)
  const fly = flyButtons(tree)
  ok('子菜单三项：合并拉取（git pull） / 变基拉取（git pull --rebase） / 跟随全局设置',
    fly.length === 3
    && textOf(fly[0]).indexOf('合并拉取（git pull）') >= 0
    && textOf(fly[1]).indexOf('变基拉取（git pull --rebase）') >= 0
    && textOf(fly[2]).indexOf('跟随全局设置') >= 0,
    JSON.stringify(fly.map(textOf)))
  ok('当前值带勾：跟随全局时第三项前面有 ✓（另两项没有）',
    textOf(fly[0]).indexOf('✓') < 0 && textOf(fly[2]).indexOf('✓') >= 0)
  ok('三项都写了 title（为什么可用 / 会造合并提交 / 会留 rebase 半成品）',
    String(fly[0].props.title).indexOf('合并提交') >= 0
    && String(fly[1].props.title).indexOf('rebase 半成品') >= 0)

  const markSave = markOf()
  fly[1].props.onClick(clickEv())
  env.fireTimers(400)
  await wait(20)
  tree = await settle('s-104')
  const saved = callsSince(markSave, 'git/config-save')
  const savedConfig = saved.length === 0 ? null : saved[saved.length - 1].args.config
  ok('点「变基拉取」：写进插件配置 syncRemedy[/tmp/ws] = rebase（整份保存走 git/config-save）',
    savedConfig != null && savedConfig.syncRemedy != null && savedConfig.syncRemedy['/tmp/ws'] === 'rebase',
    JSON.stringify(savedConfig == null ? null : savedConfig.syncRemedy))
  ok('成功条一句话（不弹框）：这个仓库的自动补救方式：变基拉取',
    okNoteOf(tree).indexOf('这个仓库的自动补救方式：变基拉取') >= 0, okNoteOf(tree))
  ok('面板里立刻就是同一个答案（repoRemedyOf 读同一份）', pure.repoRemedyOf('/tmp/ws') === 'rebase')

  /* 再打开菜单：子菜单父项与勾都跟着换 */
  tree = await openMenu(tree, '↑')
  ok('再开菜单：父项说的是变基拉取', menuLabels(tree)[3].indexOf('变基拉取') >= 0, menuLabels(tree)[3])
  tree = await openRemedySub(tree)
  ok('勾移到第二项（变基拉取）上', textOf(flyButtons(tree)[1]).indexOf('✓') >= 0
    && textOf(flyButtons(tree)[0]).indexOf('✓') < 0)

  const markGlobal = markOf()
  flyButtons(tree)[2].props.onClick(clickEv())
  env.fireTimers(400)
  await wait(20)
  tree = await settle('s-104')
  const savedGlobal = callsSince(markGlobal, 'git/config-save')
  const globalConfig = savedGlobal.length === 0 ? null : savedGlobal[savedGlobal.length - 1].args.config
  ok('点「跟随全局设置」= 把这一格删掉（syncRemedy 里不再有 /tmp/ws 这个键）',
    globalConfig != null && globalConfig.syncRemedy != null && globalConfig.syncRemedy['/tmp/ws'] === undefined,
    JSON.stringify(globalConfig == null ? null : globalConfig.syncRemedy))
  ok('删格之后生效值回落到全局（pullRebase 关着 → 合并拉取）',
    pure.repoRemedyChoiceOf('/tmp/ws') === '' && pure.repoRemedyOf('/tmp/ws') === 'merge')
}

console.log('')
console.log('=== 3b. 缺陷 2：新会话里 appliedRepo 空着，「自动补救方式 ›」也不许是灰的 ===')
{
  /* 现场（3082 真跑出来的）：新会话里读者还没点过仓库行，appliedRepo 是空串 —— 修前
     守卫是 appliedRepo.length === 0，这一项整条灰的、点不开，「点一下就生效」变成
     「先去找并点一下仓库行」。修后守卫与勾选态读的都是面板此刻真正在看的那个仓库
     （effectiveRepo：appliedRepo 优先，空着回落 Host 解析出的 work.repo —— 本文件
     3367 行那一份既有口径，仓库块选中行与历史/变更/推送全用它）。 */
  pure.savePluginConfig(Object.assign({}, pure.pluginConfigOf(), { pullRebase: false }))
  /* 工作区仓库自己选过 rebase：拿空串去读只会答「跟随全局（合并拉取）」，一读到
     变基拉取就证明用的是 effectiveRepo 那一份，不是空串。 */
  pure.setRepoRemedy('/tmp/ws', 'rebase')
  env.fibers.clear()
  const FID = 's-104-fresh'
  const fresh0 = await settle(FID)
  const freshKey = toolOf(fresh0, '↑')
  if (freshKey === undefined) throw new Error('gp104: 新会话的面板没有 ↑ 右键挂点')
  freshKey.props.onContextMenu(clickEv())
  await wait(10)
  const freshTree = await settle(FID)
  const freshSub = subOf(freshTree)
  /* byClass 拿到的是菜单项本身（MenuSub 渲染出来的那颗 div）：可点性看里面那颗
     button 的 disabled，当前值看它的文案。 */
  const freshSubBtn = freshSub === undefined ? undefined : buttonsOf(freshSub).find(function (b) {
    return String(b.props.className || '').indexOf('dsh-git-menu-item-sub') >= 0
  })
  ok('新会话（appliedRepo 空）里「自动补救方式 ›」不是灰的（子菜单那颗按钮 disabled 不为真）',
    freshSubBtn !== undefined && freshSubBtn.props.disabled !== true,
    freshSubBtn === undefined ? '没有子菜单按钮' : 'disabled=' + String(freshSubBtn.props.disabled))
  ok('新会话里父项读到的是工作区那个仓库当前的值（/tmp/ws 选过 rebase → 变基拉取）',
    freshSub !== undefined && textOf(freshSub).indexOf('变基拉取') >= 0,
    freshSub === undefined ? '' : textOf(freshSub))
  /* 点下去必须落在同一个仓库上：否则面板说存好了、真按 ↑ 时却还按全局跑。 */
  const markFresh = markOf()
  if (freshSub !== undefined && typeof freshSub.props.onMouseEnter === 'function') freshSub.props.onMouseEnter()
  await wait(10)
  const freshTree2 = await settle(FID)
  const freshFly = flyButtons(freshTree2)
  if (freshFly.length > 0) freshFly[0].props.onClick(clickEv())
  env.fireTimers(400)
  await wait(20)
  const freshSaved = callsSince(markFresh, 'git/config-save')
  const freshConfig = freshSaved.length === 0 ? null : freshSaved[freshSaved.length - 1].args.config
  ok('新会话里点「合并拉取」：写进的还是 /tmp/ws 那一格（按 effectiveRepo 存，不是空键）',
    freshConfig != null && freshConfig.syncRemedy != null && freshConfig.syncRemedy['/tmp/ws'] === 'merge',
    JSON.stringify(freshConfig == null ? null : freshConfig.syncRemedy))
  /* 复原：别把这一格与面板状态留给后面的用例（它们仍以 s-104 那个面板为准）。 */
  pure.setRepoRemedy('/tmp/ws', '')
  pure.savePluginConfig(Object.assign({}, pure.pluginConfigOf(), { pullRebase: false }))
  tree = await settle('s-104')
}

console.log('')
console.log('=== 4. 四处网络键右键菜单：末项随 dialogNetKeys 切换（PRD 12.7）===')
{
  /* 默认只有 push 在对话框里：⇣ ↓ ↷ 的末项是「放入对话框」，↑ 的是「从对话框移出」。 */
  tree = await openMenu(tree, '⇣')
  ok('⇣ 取回：两项原有项 + 末项「放入对话框」',
    menuLabels(tree)[0] === '取全量历史' && menuLabels(tree)[1].indexOf('浅取近') === 0
    && menuLabels(tree)[2] === '放入对话框', JSON.stringify(menuLabels(tree)))

  tree = await openMenu(tree, '↓')
  ok('↓ 拉取：三项原有项 + 末项「放入对话框」',
    menuLabels(tree)[0] === '普通拉取' && menuLabels(tree)[3] === '放入对话框', JSON.stringify(menuLabels(tree)))

  tree = await openMenu(tree, '↷')
  ok('↷ 变基：本单新开的右键菜单两项 —— 变基更新（与左键同路） / 放入对话框',
    menuLabels(tree).length === 2 && menuLabels(tree)[0] === '变基更新（与左键同路）'
    && menuLabels(tree)[1] === '放入对话框', JSON.stringify(menuLabels(tree)))

  tree = await openMenu(tree, '↑')
  ok('↑ 推送：末项是「从对话框移出」（它已经在里面了）', menuLabels(tree)[4] === '从对话框移出')

  /* 放进去两颗（取回 + 拉取），再看四张菜单的末项 */
  pure.toggleDialogNetKey('fetch')
  pure.toggleDialogNetKey('pull')
  tree = await settle('s-104')
  tree = await openMenu(tree, '⇣')
  ok('把取回也放进对话框之后：⇣ 菜单末项变成「从对话框移出」', menuLabels(tree)[2] === '从对话框移出')
  tree = await openMenu(tree, '↓')
  ok('同理 ↓ 的末项变成「从对话框移出」', menuLabels(tree)[3] === '从对话框移出')
  tree = await openMenu(tree, '↷')
  ok('↷ 仍是「放入对话框」（它还没被放进去）', menuLabels(tree)[1] === '放入对话框')
  tree = await openMenu(tree, '↑')
  ok('↑ 仍是「从对话框移出」', menuLabels(tree)[4] === '从对话框移出')
  for (const key of ['fetch', 'pull']) pure.toggleDialogNetKey(key)
}

console.log('')
console.log('=== 5. ↑ 左键端到端：推 → 失败补救 → 再推（只一轮，PRD 12.2）===')
{
  const REPO = '/tmp/ws'
  const rejection = {
    ok: false, exitCode: 1, command: 'git push',
    stdout: '',
    stderr: 'To github.com:a/b.git\n ! [rejected]        main -> main (fetch first)\n'
      + "error: failed to push some refs to 'github.com:a/b.git'\n"
      + 'hint: Updates were rejected because the remote contains work that you do not have locally.',
  }
  const pushOk = { ok: true, exitCode: 0, command: 'git push', stdout: '', stderr: '' }
  const pullOk = { ok: true, exitCode: 0, command: 'git pull', stdout: 'Fast-forward', stderr: '' }

  /* 5.1 一次推成功：一条 push，成功条「推送完成：已推送当前分支」 */
  let mark = markOf()
  scriptOver['git/push'] = () => Promise.resolve(pushOk)
  tree = await settle('s-104')
  toolOf(tree, '↑').props.onClick()
  await wait(60)
  tree = await settle('s-104')
  ok('推成功：只发一次 git push（没有拉取）',
    callsSince(mark, 'git/push').length === 1 && callsSince(mark, 'git/pull').length === 0,
    'push=' + String(callsSince(mark, 'git/push').length) + ' pull=' + String(callsSince(mark, 'git/pull').length))
  ok('成功条：推送完成：已推送当前分支', okNoteOf(tree).indexOf('推送完成：已推送当前分支') >= 0, okNoteOf(tree))

  /* 5.2 推失败（非快进）→ 拉一次 → 再推一次成功：成功条带补救方式。
     全局「pull 用 rebase」故意开着 —— 选「合并拉取」时它一个字都不许改写。 */
  pure.savePluginConfig(Object.assign({}, pure.pluginConfigOf(), { pullRebase: true }))
  pure.setRepoRemedy(REPO, 'merge')
  let pushCount = 0
  mark = markOf()
  scriptOver['git/push'] = () => {
    pushCount += 1
    return Promise.resolve(pushCount === 1 ? rejection : pushOk)
  }
  scriptOver['git/pull'] = () => Promise.resolve(pullOk)
  tree = await settle('s-104')
  toolOf(tree, '↑').props.onClick()
  await wait(120)
  tree = await settle('s-104')
  const seq = calls.slice(mark).filter((c) => c.method === 'git/push' || c.method === 'git/pull').map((c) => c.method)
  ok('顺序是 push → pull → push（推优先，失败才拉，拉成功再推一次）',
    JSON.stringify(seq) === '["git/push","git/pull","git/push"]', JSON.stringify(seq))
  ok('补救成功条：推送被远端拒绝（远端有你没有的提交），已合并拉取（git pull）后重新推送成功',
    okNoteOf(tree).indexOf('已合并拉取（git pull）后重新推送成功') >= 0, okNoteOf(tree))
  const mergePullArgs = callsSince(mark, 'git/pull')[0]
  ok('项目补救方式 = 合并拉取 → 拉取请求带 merge:true，且不带 rebase（全局 pullRebase 开着也一样）',
    mergePullArgs != null && mergePullArgs.args != null && mergePullArgs.args.merge === true
    && mergePullArgs.args.rebase === undefined,
    JSON.stringify(mergePullArgs == null ? null : mergePullArgs.args))

  /* 5.3 第二次推还是失败：不再拉（只补救一轮），错误条 = 第二次的原话 */
  pushCount = 0
  mark = markOf()
  const secondReject = Object.assign({}, rejection, { stderr: ' ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs' })
  scriptOver['git/push'] = () => {
    pushCount += 1
    return Promise.resolve(pushCount === 1 ? rejection : secondReject)
  }
  tree = await settle('s-104')
  toolOf(tree, '↑').props.onClick()
  await wait(150)
  tree = await settle('s-104')
  const pulls = callsSince(mark, 'git/pull').length
  const pushes = callsSince(mark, 'git/push').length
  ok('第二次推送失败后不再拉取（推 → 拉 → 推，到此为止）',
    pushes === 2 && pulls === 1, 'push=' + String(pushes) + ' pull=' + String(pulls))
  ok('错误条 = 第二次推送的原话（不再补救，也不再叠「已补救」的话）',
    errorOf(tree).indexOf('non-fast-forward') >= 0 && errorOf(tree).indexOf('后重新推送成功') < 0, errorOf(tree))

  /* 5.4 变基款：项目补救方式 = rebase，拉取带 rebase:true（Host 拼 --rebase） */
  pure.setRepoRemedy(REPO, 'rebase')
  pushCount = 0
  mark = markOf()
  scriptOver['git/push'] = () => {
    pushCount += 1
    return Promise.resolve(pushCount === 1 ? rejection : pushOk)
  }
  tree = await settle('s-104')
  toolOf(tree, '↑').props.onClick()
  await wait(120)
  tree = await settle('s-104')
  const pullArgs = callsSince(mark, 'git/pull')
  ok('项目补救方式 = 变基拉取：拉取请求带 rebase:true（与顶栏 ↷ 同一个参数）',
    pullArgs.length === 1 && pullArgs[0].args != null && pullArgs[0].args.rebase === true,
    JSON.stringify(pullArgs.map((c) => c.args && c.args.rebase)))
  ok('变基款只带 rebase:true，不带 merge',
    pullArgs.length === 1 && pullArgs[0].args.merge === undefined,
    JSON.stringify(pullArgs.map((c) => c.args && c.args.merge)))
  ok('补救成功条是变基款：已变基拉取（git pull --rebase）后重新推送成功',
    okNoteOf(tree).indexOf('已变基拉取（git pull --rebase）后重新推送成功') >= 0, okNoteOf(tree))

  /* 5.5 跟随全局：请求体两个实参都不带，由宿主的 pullRebase 说了算 —— 此刻它开着，
     所以拉取（在宿主那边）会变基，但客户端不许自己钉一个 rebase:true 上去。 */
  pure.savePluginConfig(Object.assign({}, pure.pluginConfigOf(), { pullRebase: true }))
  pure.setRepoRemedy(REPO, '')
  pushCount = 0
  mark = markOf()
  scriptOver['git/push'] = () => {
    pushCount += 1
    return Promise.resolve(pushCount === 1 ? rejection : pushOk)
  }
  tree = await settle('s-104')
  toolOf(tree, '↑').props.onClick()
  await wait(120)
  tree = await settle('s-104')
  const globalPullArgs = callsSince(mark, 'git/pull')
  ok('跟随全局 → 拉取请求 merge / rebase 两个都不带（交给宿主的 pullRebase）',
    globalPullArgs.length === 1 && globalPullArgs[0].args != null
    && globalPullArgs[0].args.merge === undefined && globalPullArgs[0].args.rebase === undefined,
    JSON.stringify(globalPullArgs.map((c) => c.args)))
  ok('补救成功条跟着全局走：pullRebase 开着 → 变基款',
    okNoteOf(tree).indexOf('已变基拉取（git pull --rebase）后重新推送成功') >= 0, okNoteOf(tree))
  pure.savePluginConfig(Object.assign({}, pure.pluginConfigOf(), { pullRebase: false }))
  pure.setRepoRemedy(REPO, '')
}

console.log('')
console.log('=== 6. 拉取失败 / 不可自愈：第二条命令一次都不许发（PRD 12.3）===')
{
  const rejection = {
    ok: false, exitCode: 1, command: 'git push',
    stderr: ' ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs',
  }
  const pullFail = {
    ok: false, exitCode: 1, command: 'git pull',
    stderr: 'error: Your local changes to the following files would be overwritten by merge:\n\ta.txt',
  }
  /* 6.1 拉取失败 → 第二次 push 一次都不发，错误条 = 拉取原话 + （这次没有再次推送） */
  let mark = markOf()
  scriptOver['git/push'] = () => Promise.resolve(rejection)
  scriptOver['git/pull'] = () => Promise.resolve(pullFail)
  tree = await settle('s-104')
  toolOf(tree, '↑').props.onClick()
  await wait(150)
  tree = await settle('s-104')
  ok('拉取失败：push 只有第一次那一发，第二次 push 一次都没发',
    callsSince(mark, 'git/push').length === 1 && callsSince(mark, 'git/pull').length === 1,
    'push=' + String(callsSince(mark, 'git/push').length))
  ok('错误条 = 拉取原话 + （这次没有再次推送）',
    errorOf(tree).indexOf('would be overwritten') >= 0 && errorOf(tree).indexOf('（这次没有再次推送）') > 0,
    errorOf(tree))

  /* 6.2 认证失败（不可自愈）→ 一条 push、零条 pull，错误条带「没有做任何自动补救」 */
  const authFail = {
    ok: false, exitCode: 128, command: 'git push',
    stderr: "fatal: Authentication failed for 'https://github.com/a/b.git/'",
  }
  mark = markOf()
  scriptOver['git/push'] = () => Promise.resolve(authFail)
  tree = await settle('s-104')
  toolOf(tree, '↑').props.onClick()
  await wait(120)
  tree = await settle('s-104')
  ok('认证失败：一条 push、一条 pull 都不发（不重试）',
    callsSince(mark, 'git/push').length === 1 && callsSince(mark, 'git/pull').length === 0,
    'push=' + String(callsSince(mark, 'git/push').length) + ' pull=' + String(callsSince(mark, 'git/pull').length))
  ok('错误条 = git 原话 + （没有做任何自动补救）',
    errorOf(tree).indexOf('Authentication failed') >= 0 && errorOf(tree).indexOf('（没有做任何自动补救）') > 0,
    errorOf(tree))

  /* 6.3 钩子拒收：同样不重试（git 那句 failed to push some refs 不许把它误判成可自愈） */
  const hookFail = {
    ok: false, exitCode: 1, command: 'git push',
    stderr: 'remote: error: hook declined\n ! [remote rejected] main -> main (pre-receive hook declined)\n'
      + "error: failed to push some refs to 'git@github.com:a/b.git'",
  }
  mark = markOf()
  scriptOver['git/push'] = () => Promise.resolve(hookFail)
  tree = await settle('s-104')
  toolOf(tree, '↑').props.onClick()
  await wait(120)
  tree = await settle('s-104')
  ok('钩子拒收：一条 pull 都不发，错误条点名「没有做任何自动补救」',
    callsSince(mark, 'git/pull').length === 0 && errorOf(tree).indexOf('（没有做任何自动补救）') > 0,
    errorOf(tree))

  /* 6.4 没有上游：走既有 pushRetryPlanOf（设置关着 → 一次 push + 右栏横幅，不补救） */
  const noUpstream = {
    ok: false, exitCode: 128, command: 'git push',
    stderr: 'fatal: The current branch main has no upstream branch.\n'
      + 'To push the current branch and set the remote as upstream, use\n\n    git push --set-upstream origin main\n',
  }
  mark = markOf()
  scriptOver['git/push'] = () => Promise.resolve(noUpstream)
  tree = await settle('s-104')
  toolOf(tree, '↑').props.onClick()
  await wait(120)
  tree = await settle('s-104')
  ok('没有上游：只发一次 push（设置里「自动设上游」关着时不补推），一次 pull 都不发',
    callsSince(mark, 'git/push').length === 1 && callsSince(mark, 'git/pull').length === 0)
  ok('「这个分支还没有上游」横幅立起来（与今天完全一样）',
    textOf(tree).indexOf('这个分支还没有上游') >= 0)
  ok('没有上游不是「不可自愈」那一类：错误条里不写「没有做任何自动补救」',
    errorOf(tree).indexOf('（没有做任何自动补救）') < 0, errorOf(tree))
  delete scriptOver['git/push']
  delete scriptOver['git/pull']
}

/* ═══════════════════════════════════════════════════════════════════
   3. 宿主世界：syncRemedy 的归一化与落盘（PRD 12.4 / 9.1）
   ═══════════════════════════════════════════════════════════════════ */

console.log('')
console.log('=== 7. 宿主 normalizeConfig 的 syncRemedy：清洗、上限、跟随全局=删格 ===')

const TOP = '/tmp/gp104'
fs.rmSync(TOP, { recursive: true, force: true })
const HOME = TOP + '/home'
const DSH_HOME = HOME + '/.dsh'
fs.mkdirSync(HOME, { recursive: true })
const HENV = Object.assign({}, process.env, { HOME: HOME, DSH_HOME: DSH_HOME })
const CONFIG_FILE = DSH_HOME + '/dsh-git-idea.json'

let hostBody = process.env.GP_SRC || null
hostBody = hostBody === null
  ? built.render(built.TARGETS.find((t) => t.out === 'dist/host.js'))
  : fs.readFileSync(hostBody, 'utf8')

function makeHost(withFsp) {
  const handlers = new Map()
  const shellService = {
    resolve: (r) => r,
    run: (spec) => new Promise((res) => {
      const child = spawn('sh', ['-c', String(spec.command)], { cwd: spec.workdir, env: HENV })
      let out = ''
      let err = ''
      child.stdout.on('data', (b) => { out += b })
      child.stderr.on('data', (b) => { err += b })
      child.on('error', (er) => res({ exitCode: null, stdout: { text: out }, stderr: { text: String(er.message) } }))
      child.on('close', (code) => res({ exitCode: code, stdout: { text: out }, stderr: { text: err } }))
    }),
  }
  const ctx = {
    get: (n) => (n === 'shell' ? shellService : undefined),
    effect(cb) { const d = cb(); return typeof d === 'function' ? d : () => {} },
  }
  const harness = { handle(n, f) { handlers.set(n, f); return () => {} } }
  new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', 'fsp', hostBody)(
    ctx, harness, console,
    (s) => Buffer.from(s, 'binary').toString('base64'),
    (s) => Buffer.from(s, 'base64').toString('binary'),
    TextEncoder, TextDecoder, withFsp === true ? fs.promises : undefined).apply(ctx)
  return {
    call: function (name) {
      const one = handlers.get(name)
      if (one === undefined) throw new Error('RPC 没注册：' + String(name))
      return one
    },
  }
}

const H = makeHost(true)
const readConfig = () => (fs.existsSync(CONFIG_FILE) ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) : {})
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

{
  const saved = await H.call('git/config-save')({
    sessionId: 's104', sessionCwd: TOP,
    config: {
      syncRemedy: {
        '/repo/a': 'merge',
        '/repo/b': 'rebase',
        '/repo/c': 'squash',          /* 认不出的值 → 整条丢掉 */
        '/repo/d': ' Rebase ',        /* 大小写与空白先洗再认 */
        'relative/path': 'merge',     /* 不是绝对路径也不是 ssh:// → 丢掉 */
        '/repo/e': 42,                /* 不是字符串 → 丢掉 */
        '': 'merge',                  /* 空键 → 丢掉 */
      },
    },
  })
  ok('git/config-save 成功（带上会话，写的是部署配置目录旁的 dsh-git-idea.json）',
    saved != null && saved.ok === true)
  const onDisk = readConfig().syncRemedy
  ok('落盘只留下「绝对路径 + merge|rebase」这三条：/repo/a、/repo/b、/repo/d',
    same(onDisk, { '/repo/a': 'merge', '/repo/b': 'rebase', '/repo/d': 'rebase' }),
    JSON.stringify(onDisk))
  ok('答复带回来的也是洗过的那一份（git/config 与 git/config-save 同一份）',
    same(saved.config.syncRemedy, onDisk))
  const readBack = await H.call('git/config')({ sessionId: 's104', sessionCwd: TOP })
  ok('git/config 读回来仍是同一份（换浏览器、换机器都还在）',
    readBack != null && readBack.ok === true && same(readBack.config.syncRemedy, onDisk),
    JSON.stringify(readBack == null ? null : readBack.config.syncRemedy))

  /* ssh:// 工作区的仓库拼法照常收下（与 drafts / repos 同一条 isStoredPath 口径） */
  await H.call('git/config-save')({
    sessionId: 's104', sessionCwd: TOP,
    config: { syncRemedy: { 'ssh://host/home/u/repo': 'rebase' } },
  })
  ok('ssh:// 远程工作区的仓库路径照常收（isStoredPath 的两种拼法）',
    readConfig().syncRemedy['ssh://host/home/u/repo'] === 'rebase',
    JSON.stringify(readConfig().syncRemedy))

  /* 「跟随全局」= 删格：客户端不写这个键，落盘也就没有它 */
  await H.call('git/config-save')({ sessionId: 's104', sessionCwd: TOP, config: { syncRemedy: {} } })
  ok('跟随全局 = 删格：整格空着落盘（配置里没有这个键 = 跟随全局 pullRebase）',
    readConfig().syncRemedy != null && Object.keys(readConfig().syncRemedy).length === 0,
    JSON.stringify(readConfig().syncRemedy))

  /* 上限：与 DRAFT_REPOS_MAX 同一个数（64） */
  const many = {}
  for (let i = 0; i < 80; i += 1) many['/repo/n' + String(i)] = i % 2 === 0 ? 'merge' : 'rebase'
  await H.call('git/config-save')({ sessionId: 's104', sessionCwd: TOP, config: { syncRemedy: many } })
  const capped = Object.keys(readConfig().syncRemedy)
  ok('条数上限沿用 drafts 的 64（80 条只留 64）', capped.length === 64, '实际 ' + String(capped.length))
  ok('留下的都是合法条目（没有一条被改写过）',
    capped.every((key) => key.indexOf('/repo/n') === 0
      && (readConfig().syncRemedy[key] === 'merge' || readConfig().syncRemedy[key] === 'rebase')))

  /* 形状不对的整格：不是对象就当没有 */
  await H.call('git/config-save')({ sessionId: 's104', sessionCwd: TOP, config: { syncRemedy: ['/repo/a'] } })
  ok('syncRemedy 是数组 / 字符串这类脏形状 → 洗成空映射',
    readConfig().syncRemedy != null && Object.keys(readConfig().syncRemedy).length === 0,
    JSON.stringify(readConfig().syncRemedy))
}

console.log('')
console.log('=== 8. 宿主 git/pull 的 argv：merge 实参压过全局 pullRebase，且是 pull --no-rebase ===')
{
  /* 契约是「读者选了什么就按什么跑」：全局 pullRebase 只回答「跟随全局」那一档。
     这里不看 git 的退出码（这个仓库没有远端，pull 一问就失败），只看 argv 成形是
     哪一副 —— reply.command 就是 panelMutate 记进「命令」页的那个串。

     合并档必须是 `pull --no-rebase`，不是裸 pull：git 2.27 起，pull.rebase / pull.ff
     都没配、两个分支又分叉时，裸 `git pull` 会以退出码 128 拒绝执行并要求读者明说
     「怎么合」（hint: You have divergent branches and need to specify how to
     reconcile them.）—— 而这一档的语义恰恰是读者已经明说了要合并。 */
  const PULLREPO = TOP + '/pullrepo'
  fs.mkdirSync(PULLREPO, { recursive: true })
  const init = spawnSync('git', ['init', '-q', '-b', 'main', '.'], { cwd: PULLREPO, env: HENV })
  ok('准备一个只有 git init 的仓库（没有远端：pull 立刻失败，不碰网络）',
    init.status === 0 && fs.existsSync(PULLREPO + '/.git'), String(init.stderr))
  const tailOf = (reply) => {
    const said = reply != null && reply.command != null ? String(reply.command) : ''
    const at = said.indexOf(' ')
    return at < 0 ? '' : said.slice(at + 1)
  }
  const pullWith = (extra) => H.call('git/pull')(Object.assign({ sessionId: 's104', sessionCwd: PULLREPO }, extra))
  const setPullRebase = (on) => H.call('git/config-save')({
    sessionId: 's104', sessionCwd: TOP, config: { pullRebase: on },
  })

  await setPullRebase(true)
  const merged = await pullWith({ merge: true })
  ok('pullRebase=true + merge:true → pull --no-rebase（全局 rebase 被合并实参压过，歧义定死为合并）',
    tailOf(merged) === 'pull --no-rebase', tailOf(merged))
  /* ① 合并档 payload 在宿主成形后是 --no-rebase：带的是 --no-rebase 而不是 --rebase，
     也不是一个实参都没有的裸 pull（裸 pull 在分叉分支上必被 git 拒绝）。 */
  const mergePayload = await pullWith({ merge: true })
  ok('合并档 payload（{merge:true}）在宿主成形后带 --no-rebase：--no-rebase 在、--rebase 不在、不是裸 pull',
    tailOf(mergePayload) === 'pull --no-rebase'
    && tailOf(mergePayload).indexOf(' --rebase') < 0
    && tailOf(mergePayload) !== 'pull',
    tailOf(mergePayload))
  const both = await pullWith({ merge: true, rebase: true })
  ok('merge:true 与 rebase:true 同时来 → 仍以 merge 为准（argv = pull --no-rebase）',
    tailOf(both) === 'pull --no-rebase', tailOf(both))
  const forcedRebase = await pullWith({ rebase: true })
  ok('pullRebase=true + rebase:true → pull --rebase（↷ 那条路一字不变，没有 --no-rebase）',
    tailOf(forcedRebase) === 'pull --rebase', tailOf(forcedRebase))
  const followGlobal = await pullWith(null)
  ok('pullRebase=true + 两个实参都不带（跟随全局）→ pull --rebase',
    tailOf(followGlobal) === 'pull --rebase', tailOf(followGlobal))

  await setPullRebase(false)
  const mergedOff = await pullWith({ merge: true })
  ok('pullRebase=false + merge:true → pull --no-rebase（关着更不可能变基）',
    tailOf(mergedOff) === 'pull --no-rebase', tailOf(mergedOff))
  const followOff = await pullWith({})
  ok('pullRebase=false + 两个实参都不带（跟随全局）→ 裸 pull 照旧（跟随全局那两档一个字节不变）',
    tailOf(followOff) === 'pull', tailOf(followOff))
}

console.log('')
if (failed > 0) {
  console.log('✗ ' + String(failed) + ' 条断言不成立')
  process.exit(1)
}
console.log('gp104：全部断言通过')
