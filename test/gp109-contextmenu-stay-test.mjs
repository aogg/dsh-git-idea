#!/usr/bin/env node
/* gp109 — 仓库树右键菜单「一移就没 / 关了卡」的回归（2026-10）。

 * 读者的口径（用户已确认，不再改方向）：
 *   B —— 菜单**消失过快**：一打开，鼠标一移开那一行、或想把鼠标挪进菜单点字，菜单就没了；
 *        要的是「打开后能稳定停留、鼠标移入不被关掉」。
 *   A —— 验收：打开后静置 10 秒，菜单必须一直在；期间的任意页面滚动也不许把它关掉。
 *   附加：关得利落（不卡），且不因为关菜单让面板进入长时间 busy。

 * 修之前的两条根因（都在这份用例里被钉住）：
 *   1. 80-panel.js 的 ContextMenu 在 document **捕获阶段**挂 scroll —— 页面上任何一处滚动
 *      （对话流输出、DSH 侧栏、面板自己的 .dsh-git-side/.dsh-git-clist）都会把仓库树菜单
 *      秒关。现在仓库树那一副传 closeOnScroll:false，其它调用方默认不动。
 *   2. 78-actions.js 的 useOutsideDismiss 在 pointerdown 时只 onClose()，不消费这一下点击
 *      —— 菜单在 pointerdown 那一刻卸载，同一手势的 click 落到底下那一行仓库上：
 *      切生效仓库 + 整树重读（慢盘 8~10 秒），观感是「菜单没了、面板卡住」。现在仓库树
 *      那一副传 consumeClick:true：pointerdown 就地 stopPropagation，同一手势随后的
 *      mouseup/click 也在捕获阶段吃掉；Esc 路径不吃。

 * 做法沿用 gp101 / gp104：gp69-env 的 makeEnv（迷你 React + 假 document/window +
 * host.call 全桩）求值整份 client 源、挂真面板、右键真仓库行；client 源用 build.mjs 的
 * render 现拼（绝不读 dist/ 里可能过期的产物）。另外在源码串末尾、apply 收尾之前补一行
 * 透视口，把 ContextMenu / MenuSub / useOutsideDismiss 交给用例 —— 只改用例手里的那份
 * 串，src/ 与仓库产物一个字节不动。

 * 关于「关闭只重渲染 RepoSwitcher」那条（e）：迷你渲染器每次从根重画整棵树，按组件计
 * 渲染次数在这里没有意义，所以按题目给的替代口径断言 —— 关闭前后的 RPC 增量为 0（等价于
 * 没有走 applyRepo + loadWork + readChanges 那条重读路），并额外断言生效仓库没被改动、
 * 菜单的 pointerdown 监听回到开菜单之前的条数。

 * 跑法：node test/gp109-contextmenu-stay-test.mjs
 */

import { makeEnv } from './gp69-env.mjs'

let failed = 0
const ok = (label, value, detail) => {
  if (value !== true) failed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label
    + (value === true || detail === undefined ? '' : '   ← ' + detail))
}
const ROOT = new URL('..', import.meta.url).pathname
const built = await import(ROOT + 'build.mjs')

/* ═══ 0. client 源 + 透视口 ═══ */

let clientSrc = built.render(built.TARGETS.find(function (t) { return t.out === 'dist/client.js' }))
const CLIENT_TAIL = '\n  },\n}\n'
if (clientSrc.slice(-CLIENT_TAIL.length) !== CLIENT_TAIL) {
  throw new Error('gp109: client 源的收尾不是预期的那三个字符 —— 透视口的注入点找不到了')
}
/* 透视口：apply 的收尾处，所有声明都已就位。用例拿到的就是插件作用域里的那几个
   函数本身（用来在「真面板之外」单独驱动 ContextMenu 的缺省行为）。 */
const GRAB = '\n    if (ctx != null && typeof ctx.__gp109Grab === \'function\') ctx.__gp109Grab({'
  + ' ContextMenu: ContextMenu, MenuSub: MenuSub, useOutsideDismiss: useOutsideDismiss })\n'
clientSrc = clientSrc.slice(0, clientSrc.length - CLIENT_TAIL.length) + GRAB + CLIENT_TAIL

const env = makeEnv({ arrayByRef: true })
let pure = null
env.ctx.__gp109Grab = function (api) { pure = api }

const WS = '/tmp/ws'
const WS_TWO = '/tmp/ws/two'
const HIDDEN = '/tmp/ws/hidden-one'
const nowSec = Math.floor(Date.now() / 1000)

/* ═══ 1. 宿主桩：面板一开就是一串读数 ═══ */

const calls = []
const realCall = env.host.call
const graphCommits = [
  { hash: 'aaa111', subject: 'tip commit', author: 'mays', date: '2026-09-16', committedAt: nowSec - 60, refs: [] },
  { hash: 'bbb222', subject: 'second commit', author: 'mays', date: '2026-09-15', committedAt: nowSec - 3600, refs: [] },
]
env.host.call = function (method, args) {
  calls.push({ method: method, args: args })
  if (method === 'git/repos') {
    return Promise.resolve({
      ok: true, workspace: WS,
      repos: [WS, WS_TWO], manual: [], missing: [], links: [],
      /* 隐藏清单非空：标题行菜单里的二级子菜单（MenuSub）才可悬停展开。 */
      hidden: [HIDDEN],
    })
  }
  if (method === 'git/graph') {
    return Promise.resolve({ ok: true, repo: WS, ref: 'main', currentBranch: 'main', commits: graphCommits, rows: [], lanes: 1 })
  }
  if (method === 'git/commit-detail') {
    return Promise.resolve({
      ok: true, hash: (args && args.hash) || 'aaa111', subject: 'detail subject', body: '',
      author: 'mays', date: '2026-09-16', files: [], branches: [],
    })
  }
  if (method === 'git/edit-check') return Promise.resolve({ ok: true, head: 'aaa111', commits: [] })
  return realCall(method, args)
}

const comps = env.apply(clientSrc)
const makeEl = env.makeElement
const byCls = env.byClass
const textOf = env.textOf
const wait = env.wait
const doc = env.fakeDoc
const docListeners = env.docListeners
const countDoc = (name) => (docListeners[name] || []).length

/* 一次手势里用的事件对象：记下被不被消费（stopPropagation / preventDefault）。 */
const gesture = function (type, extra) {
  return Object.assign({
    type: type, button: 0, target: null,
    stopped: false, prevented: false,
    stopPropagation: function () { this.stopped = true },
    preventDefault: function () { this.prevented = true },
  }, extra === undefined ? {} : extra)
}
const clickEv = () => ({
  clientX: 24, clientY: 40,
  preventDefault: function () {}, stopPropagation: function () {},
})
/* 菜单内部的节点 / 面板里的别处 / 页面上别处的滚动源。真页面里菜单是面板根的 DOM
   后代，所以这里把 panelNodeObj.contains 扩到菜单内部节点 —— 否则「点菜单项」会被
   当成「点面板外面」（那是假 DOM 的简化，不是被测行为）。菜单盒只认它自己的节点。 */
const MENU_INNER = { nodeType: 1, name: 'menu-inner' }
const menuNode = { nodeType: 1, name: 'menu-box', contains: function (t) { return t === MENU_INNER } }
const PANEL_ELSEWHERE = { nodeType: 1, name: 'panel-elsewhere' }
const CHAT_STREAM = { nodeType: 1, name: 'chat-stream' }
const DSH_SIDE = { nodeType: 1, name: 'dsh-sidebar' }
const PANEL_LIST = { nodeType: 1, name: 'panel-list' }
const panelContains = env.panelNodeObj.contains
env.panelNodeObj.contains = function (t) {
  return panelContains(t) === true || t === PANEL_ELSEWHERE || t === MENU_INNER
}

/* ═══ 2. 挂面板 ═══ */

const SID = 's-109'
const mountPop = (sid) => env.renderUntilStable(makeEl(comps.popover, { sessionId: sid }), sid)
const mountChip = (sid) => env.renderUntilStable(makeEl(comps.chip, { sessionId: sid }), 'chip-' + sid)
async function settle(sid) {
  let t = null
  for (let i = 0; i < 5; i += 1) { t = await mountPop(sid); await wait(12) }
  return t
}
/* Esc 在真面板上是「关最里面那一样」，而 94-popover 只认自己的切页器：Esc 会把面板
   也收起来（既有行为，不在本用例的射程内）。所以每次按过 Esc 都要把面板重新打开。 */
async function ensurePanelOpen() {
  const chipT = await mountChip(SID)
  if (chipT.props.className.indexOf('dsh-git-chip-open') < 0) { chipT.props.onClick(); await wait(10) }
  return await settle(SID)
}

env.fibers.clear()
let tree = await ensurePanelOpen()

const repoRowOf = (t, p) => byCls(t, 'dsh-git-repo-row').find((r) => String(r.props.key) === 'repo:' + p)
const repoHeadOf = (t) => byCls(t, 'dsh-git-repo-head')[0]
const menuOf = (t) => byCls(t, 'dsh-git-menu')[0]
const menusOf = (t) => byCls(t, 'dsh-git-menu')
const menuItems = (t) => (menuOf(t) === undefined ? [] : byCls(menuOf(t), 'dsh-git-menu-item'))
const menuItemLabels = (t) => menuItems(t).map(textOf)
const menuItemOf = (t, label) => menuItems(t).find((b) => textOf(b).indexOf(label) >= 0)
const flyOf = (t) => byCls(t, 'dsh-git-menu-fly')[0]
const menuPosOf = (t) => (menuOf(t) === undefined ? null
  : String(menuOf(t).props.style.left) + '/' + String(menuOf(t).props.style.top))
/* 打开右键菜单之后把菜单盒（ContextMenu 的 box.node）接到一只可判「里/外」的节点上：
   假渲染器不派发 className 认不出来的 ref，所以这里手工接 —— 与真 DOM 里 ref 回调
   拿到的那个 div 是同一个东西。 */
async function rightClickAt(open) {
  open()
  tree = await settle(SID)
  const menu = menuOf(tree)
  if (menu === undefined) throw new Error('gp109: 右键之后没有菜单')
  if (typeof menu.props.ref === 'function') menu.props.ref(menuNode)
  return menu
}
const rightClickRow = (p) => rightClickAt(function () {
  const row = repoRowOf(tree, p)
  if (row === undefined || typeof row.props.onContextMenu !== 'function') {
    throw new Error('gp109: 仓库行 ' + p + ' 没有右键挂点')
  }
  row.props.onContextMenu(clickEv())
})
const rightClickHead = () => rightClickAt(function () {
  const head = repoHeadOf(tree)
  if (head === undefined || typeof head.props.onContextMenu !== 'function') {
    throw new Error('gp109: 仓库标题行没有右键挂点')
  }
  head.props.onContextMenu(clickEv())
})
const rightClickCommit = () => rightClickAt(function () {
  const crow = byCls(tree, 'dsh-git-crow')[0]
  if (crow === undefined || typeof crow.props.onContextMenu !== 'function') {
    throw new Error('gp109: 提交行没有右键挂点')
  }
  crow.props.onContextMenu(clickEv())
})
/* 点面板里别处（菜单外面）关掉它 —— 面板本身不算「外面」，所以面板不会被带走。 */
async function dismissByOutside() {
  doc.fire('pointerdown', gesture('pointerdown', { target: PANEL_ELSEWHERE }))
  doc.fire('click', gesture('click', { target: PANEL_ELSEWHERE }))
  tree = await settle(SID)
}
/* 面板的昂贵重读：关个菜单绝不该顺带把这几样再读一遍。 */
const HEAVY = ['git/panel', 'git/graph', 'git/refs', 'git/repos', 'git/worktrees', 'git/branches', 'git/authors']
const callMark = () => calls.length
const heavySince = (mark) => calls.slice(mark).filter((one) => HEAVY.indexOf(one.method) >= 0).map((one) => one.method)

console.log('')
console.log('=== 0. 面板与仓库树（前置条件）===')
{
  ok('透视口拿到了 ContextMenu / MenuSub / useOutsideDismiss',
    pure != null && typeof pure.ContextMenu === 'function'
    && typeof pure.MenuSub === 'function' && typeof pure.useOutsideDismiss === 'function')
  const rows = byCls(tree, 'dsh-git-repo-row').filter((r) => String(r.props.key).indexOf('repo:') === 0)
  ok('仓库树画出两行仓库', rows.length === 2, JSON.stringify(rows.map((r) => r.props.key)))
  ok('仓库行挂着右键入口', typeof repoRowOf(tree, WS).props.onContextMenu === 'function')
  ok('仓库标题行挂着右键入口', typeof repoHeadOf(tree).props.onContextMenu === 'function')
  ok('历史列表里有提交行（后面验「其它调用方默认行为不变」要用）',
    byCls(tree, 'dsh-git-crow').length === 2)
}

console.log('')
console.log('=== 1. 主回归（a）：仓库树行菜单打开后，document 捕获阶段的任意滚动都不许关 ===')
{
  const scrollBefore = countDoc('scroll')
  await rightClickRow(WS)
  const posBefore = menuPosOf(tree)
  ok('右键仓库行，菜单开出来了', menuOf(tree) !== undefined)
  ok('菜单项齐（就地操作那一套）', menuItemLabels(tree).indexOf('设为生效仓库') >= 0
    && menuItemLabels(tree).indexOf('推送…') >= 0, JSON.stringify(menuItemLabels(tree)))
  ok('仓库树菜单不挂 document 的 scroll 监听（closeOnScroll:false 生效）',
    countDoc('scroll') - scrollBefore === 0, '新增 ' + String(countDoc('scroll') - scrollBefore) + ' 个')
  const targets = [
    ['对话流（页面上别处的滚动）', CHAT_STREAM],
    ['DSH 侧栏', DSH_SIDE],
    ['面板自己的列表', PANEL_LIST],
    ['仓库行本身', { nodeType: 1, name: 'repo-row' }],
  ]
  let stayed = true
  const detail = []
  for (const [label, target] of targets) {
    doc.fire('scroll', { target: target, type: 'scroll' })
    tree = await settle(SID)
    const alive = menuOf(tree) !== undefined
    detail.push(label + '=' + (alive ? '在' : '没了'))
    if (alive !== true) stayed = false
  }
  ok('连发 4 次不同落点的滚动，菜单始终在', stayed, detail.join(' / '))
  ok('跑完滚动后菜单停在原处（fixed 光标锚，不跟着任何滚动源跑）',
    menuOf(tree) !== undefined && menuPosOf(tree) === posBefore && posBefore !== null,
    '开时 ' + String(posBefore) + ' / 现在 ' + String(menuPosOf(tree)))
}

console.log('')
console.log('=== 2. 鼠标移入菜单（b）：进菜单、点菜单项都不许关 ===')
{
  const menu = menuOf(tree)
  if (menu === undefined) {
    /* 修之前走到这里菜单已经被上一节的滚动关掉了 —— 报失败但别让整份用例崩掉。 */
    ok('（菜单在上一节已经被滚动关掉了，本节断言无法继续）', false)
  } else {
  ok('菜单浮层没有 onMouseLeave / onMouseEnter（悬停不可能关上它）',
    menu.props.onMouseLeave === undefined && menu.props.onMouseEnter === undefined)
  ok('仓库行没有 onMouseLeave（鼠标移开那一行不会关菜单）',
    repoRowOf(tree, WS).props.onMouseLeave === undefined)
  const insideDown = gesture('pointerdown', { target: MENU_INNER })
  doc.fire('pointerdown', insideDown)
  tree = await settle(SID)
  ok('pointerdown 落在菜单内部：菜单还在', menuOf(tree) !== undefined)
  ok('pointerdown 落在菜单内部：不消费这一下（菜单项的 click 该照常到）', insideDown.stopped !== true)
  const item = menuItemOf(tree, '复制仓库路径')
  ok('菜单项只挂 onClick（悬停/点击都不会先把自己关掉）',
    item !== undefined && typeof item.props.onClick === 'function'
    && item.props.onMouseEnter === undefined && item.props.onMouseLeave === undefined)
  }
}

console.log('')
console.log('=== 3. 二级子菜单（b 续）：MenuSub 展开 / 收起，菜单本体一直在 ===')
{
  await dismissByOutside()
  ok('点面板里别处：行菜单关掉了（面板本身没被带走）', menusOf(tree).length === 0
    && repoRowOf(tree, WS) !== undefined)
  await rightClickHead()
  ok('标题行右键：标题行菜单开出来了', menuOf(tree) !== undefined)
  const labels = menuItemLabels(tree)
  ok('标题行菜单里有二级子菜单「显示隐藏的仓库」', labels.indexOf('显示隐藏的仓库') >= 0, JSON.stringify(labels))
  const sub = byCls(tree, 'dsh-git-menu-sub')[0]
  ok('MenuSub 格子挂着悬停开合', sub !== undefined
    && typeof sub.props.onMouseEnter === 'function' && typeof sub.props.onMouseLeave === 'function')
  ok('子菜单展开前没有 fly', flyOf(tree) === undefined)
  if (sub !== undefined) sub.props.onMouseEnter()
  tree = await settle(SID)
  const fly = flyOf(tree)
  ok('悬停父项：二级子菜单展开', fly !== undefined)
  ok('子菜单里列出隐藏的仓库 + 全部恢复',
    fly !== undefined && textOf(fly).indexOf('hidden-one') >= 0 && textOf(fly).indexOf('全部恢复') >= 0,
    fly === undefined ? '没有 fly' : textOf(fly))
  ok('子菜单展开时菜单本体仍在', menuOf(tree) !== undefined)
  doc.fire('scroll', { target: CHAT_STREAM, type: 'scroll' })
  tree = await settle(SID)
  ok('子菜单展开时来一次页面滚动：一级菜单与子菜单都还在',
    menuOf(tree) !== undefined && flyOf(tree) !== undefined)
  if (byCls(tree, 'dsh-git-menu-sub')[0] !== undefined) byCls(tree, 'dsh-git-menu-sub')[0].props.onMouseLeave()
  tree = await settle(SID)
  ok('移出父项：子菜单收起', flyOf(tree) === undefined)
  ok('子菜单收起后菜单本体仍在（收起只收子级）', menuOf(tree) !== undefined)
  doc.fire('mouseover', { target: MENU_INNER, type: 'mouseover' })
  doc.fire('pointermove', { target: MENU_INNER, type: 'pointermove' })
  tree = await settle(SID)
  ok('鼠标在菜单上划拉（mouseover / pointermove）不会关菜单', menuOf(tree) !== undefined)
}

console.log('')
console.log('=== 4. 静置 10 秒（c）：没有自动关闭的定时器 ===')
{
  await dismissByOutside()
  ok('清场：菜单已关', menusOf(tree).length === 0)
  const rawBefore = new Set(env.rawTimers.keys())
  const timerBefore = new Set(env.timers)
  await rightClickRow(WS)
  ok('菜单开着', menuOf(tree) !== undefined)
  const freshRaw = Array.from(env.rawTimers.entries()).filter((row) => rawBefore.has(row[0]) !== true)
  const freshTimer = env.timers.filter((t) => timerBefore.has(t) !== true)
  /* 要「静置 10 秒不倒」，最直接的证据就是：开菜单没排任何 1 秒以上的定时器
     （没有「多久之后自动收」这种东西）；下面再把 ≤10s 的定时器全跑一遍验证。 */
  ok('开菜单没有新增任何 ≥1s 的裸定时器（没有自动关闭的计时）',
    freshRaw.filter((row) => (row[1].delay || 0) >= 1000).length === 0,
    JSON.stringify(freshRaw.map((row) => row[1].delay)))
  ok('开菜单没有新增任何 ≥1s 的服务定时器',
    freshTimer.filter((t) => (t.delay || 0) >= 1000).length === 0)
  let fired = 0
  for (const row of Array.from(env.rawTimers.entries())) {
    if ((row[1].delay || 0) <= 10000) { env.rawTimers.delete(row[0]); row[1].cb(); fired += 1 }
  }
  for (const t of env.timers) {
    if (t.kind === 'timeout' && t.dead !== true && (t.delay || 0) <= 10000) { t.dead = true; t.cb(); fired += 1 }
  }
  tree = await settle(SID)
  ok('把 ≤10s 的定时器全触发一遍（模拟静置 10 秒）后菜单仍在', menuOf(tree) !== undefined,
    '触发 ' + String(fired) + ' 个')
}

console.log('')
console.log('=== 5. 点外面（d）：这一下点击被消费，且不触发整树重读 ===')
{
  /* 从「菜单关着」的状态起算：开菜单之前量一次 pointerdown 监听条数。 */
  if (menuOf(tree) !== undefined) await dismissByOutside()
  const downBefore = countDoc('pointerdown')
  await rightClickRow(WS)
  const mark = callMark()
  const rowTextBefore = textOf(repoRowOf(tree, WS))
  const down = gesture('pointerdown', { target: PANEL_ELSEWHERE })
  doc.fire('pointerdown', down)
  tree = await settle(SID)
  ok('点菜单外面（面板里别处）：菜单关掉了', menusOf(tree).length === 0)
  ok('这一下 pointerdown 被消费（stopPropagation 被调用）', down.stopped === true)
  const up = gesture('mouseup', { target: PANEL_ELSEWHERE })
  doc.fire('mouseup', up)
  ok('同一手势的 mouseup 也被吃掉（不穿透）', up.stopped === true)
  const clickAfter = gesture('click', { target: PANEL_ELSEWHERE })
  doc.fire('click', clickAfter)
  ok('同一手势的 click 被吃掉（stopPropagation + preventDefault）',
    clickAfter.stopped === true && clickAfter.prevented === true)
  const clickLater = gesture('click', { target: PANEL_ELSEWHERE })
  doc.fire('click', clickLater)
  ok('拦截器是一次性的：之后正常的一下点击不被吃', clickLater.stopped !== true)
  tree = await settle(SID)
  ok('关菜单没有碰生效仓库（仓库行文字一字不差）', textOf(repoRowOf(tree, WS)) === rowTextBefore)
  const heavy = heavySince(mark)
  ok('关菜单不触发整树重读（git/panel·graph·refs·repos·worktrees·branches·authors 增量为 0）',
    heavy.length === 0, heavy.join(','))
  const all = calls.slice(mark).map((one) => one.method)
  ok('关菜单的整段 RPC 增量为 0（面板不进 busy）', all.length === 0, all.join(','))
  ok('pointerdown 监听回到开菜单之前的条数（菜单卸干净）', countDoc('pointerdown') === downBefore,
    '开菜单前 ' + String(downBefore) + ' / 现在 ' + String(countDoc('pointerdown')))
  /* 长按没松手就先开了下一段手势：上一段的拦截器必须自摘，别把后来的正常点击吃掉。 */
  await rightClickRow(WS)
  doc.fire('pointerdown', gesture('pointerdown', { target: PANEL_ELSEWHERE }))
  tree = await settle(SID)
  doc.fire('pointerdown', gesture('pointerdown', { target: PANEL_ELSEWHERE }))
  const nextClick = gesture('click', { target: PANEL_ELSEWHERE })
  doc.fire('click', nextClick)
  ok('下一段手势一开始，上一段的拦截器就自摘（后来的点击不被吃）', nextClick.stopped !== true)
  ok('清场：拦截器已摘（mouseup 监听归零）', countDoc('mouseup') === 0)
}

console.log('')
console.log('=== 6. Esc 路径：关得掉，但不消费这一下 ===')
{
  await rightClickRow(WS)
  ok('菜单又开了', menuOf(tree) !== undefined)
  const esc = gesture('keydown', { key: 'Escape' })
  doc.fire('keydown', esc)
  tree = await settle(SID)
  ok('Esc 关掉了菜单', menusOf(tree).length === 0)
  ok('Esc 不消费（stopPropagation / preventDefault 都没被调用）',
    esc.stopped !== true && esc.prevented !== true)
  tree = await ensurePanelOpen()
  ok('（Esc 在既有行为里会连面板一起收起来，这里重新打开，继续下一段）',
    repoRowOf(tree, WS) !== undefined)
}

console.log('')
console.log('=== 7. 其它调用方默认不变：提交行菜单仍然滚动即关、点外面也不吃点击 ===')
{
  const scrollBefore = countDoc('scroll')
  await rightClickCommit()
  ok('提交行右键：菜单开出来了', menuOf(tree) !== undefined)
  ok('提交行菜单照旧挂 document 的 scroll 监听（缺省行为不动）',
    countDoc('scroll') - scrollBefore === 1, '增加 ' + String(countDoc('scroll') - scrollBefore) + ' 条')
  doc.fire('scroll', { target: CHAT_STREAM, type: 'scroll' })
  tree = await settle(SID)
  ok('提交行菜单：页面一滚动就关（与从前一字不差）', menusOf(tree).length === 0)
  await rightClickCommit()
  ok('再开一次提交行菜单', menuOf(tree) !== undefined)
  const down = gesture('pointerdown', { target: PANEL_ELSEWHERE })
  doc.fire('pointerdown', down)
  tree = await settle(SID)
  ok('点外面：提交行菜单照常关', menusOf(tree).length === 0)
  ok('但这一下 pointerdown **不**被消费（缺省 consumeClick:false，不替别的共用方做主）',
    down.stopped !== true)
}

console.log('')
console.log('=== 8. 单独驱动 ContextMenu：两个开关的缺省值 ===')
{
  env.fibers.clear()
  const scratch = 'pure-109'
  let closed = false
  const open = async (props) => env.renderUntilStable(makeEl(pure.ContextMenu, Object.assign({
    open: true, x: 5, y: 6, onClose: function () { closed = true },
  }, props), makeEl('button', { type: 'button', className: 'dsh-git-menu-item' }, '一项')), scratch)
  const scrollBase = countDoc('scroll')
  let shown = await open({})
  ok('缺省（不传开关）：菜单挂 scroll 监听', countDoc('scroll') - scrollBase === 1)
  const el = menuOf(shown)
  if (el !== undefined && typeof el.props.ref === 'function') el.props.ref(menuNode)
  doc.fire('scroll', { target: CHAT_STREAM, type: 'scroll' })
  ok('缺省：滚动就关', closed === true)
  closed = false
  shown = await open({ closeOnScroll: false, consumeClick: true })
  ok('closeOnScroll:false：不挂 scroll 监听（旧的那条随重渲染摘掉了）',
    countDoc('scroll') - scrollBase === 0, '现在 ' + String(countDoc('scroll') - scrollBase) + ' 条')
  doc.fire('scroll', { target: CHAT_STREAM, type: 'scroll' })
  ok('closeOnScroll:false：滚动不关', closed !== true)
  const down = gesture('pointerdown', { target: PANEL_ELSEWHERE })
  doc.fire('pointerdown', down)
  ok('consumeClick:true：点外面关掉并消费 pointerdown', closed === true && down.stopped === true)
  doc.fire('click', gesture('click', { target: PANEL_ELSEWHERE }))
  ok('清场：拦截器已摘（只活到这一下 click）', countDoc('mouseup') === 0)
}

console.log('')
if (failed > 0) {
  console.log('gp109: ' + String(failed) + ' 条不符合预期')
  process.exit(1)
}
console.log('gp109: 全部通过')
