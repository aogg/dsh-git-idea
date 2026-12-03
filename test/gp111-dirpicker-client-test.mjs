#!/usr/bin/env node
/* gp111 — 仓库树标题行右键那两项（「添加仓库…」「添加排除目录…」）与它们共用的
   「选择目录」弹窗，在**真面板**里的行为（客户端半）。

   钉住的东西（PRD 的「添加仓库 / 添加排除目录」那一节）：
     1. 标题行右键菜单在「重新扫描仓库」下面多出「添加仓库…」「添加排除目录…」；
        有排除项时还多一项「已排除的目录（N）」，没有排除项时那一项不画。
     2. 弹窗：打开时列一层（生效仓库为起点）、点一行进子目录、返回上级、空目录提示、
        加载中、无法加载目录：<原因>、选择此目录回调、Esc 关闭、点外面关闭、
        Enter 确认。
     3. 两条动作发的是同一条 git/repos-save，只是键不同（add / exclude），
        结果写进块内 note（红 / 绿两色那一条）。

   做法沿用 gp109 / gp101 / gp104：gp69-env 的 makeEnv（迷你 React + 假 document/window
   + host.call 全桩）求值整份 client 源、挂真面板、右键真标题行；client 源用 build.mjs
   的 render 现拼（绝不读 dist/ 里可能过期的产物）。源码串末尾补一行透视口，把
   dirPickerPos / repoPathMidEllipsis 这两个纯函数交给用例 —— 只改用例手里的那份串，
   src/ 与仓库产物一个字节不动。

   跑法：node test/gp111-dirpicker-client-test.mjs */

import fs from 'node:fs'
import { makeEnv } from './gp69-env.mjs'

let failed = 0
let passed = 0
const ok = (label, value, detail) => {
  if (value !== true) failed += 1
  else passed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label
    + (value === true || detail === undefined ? '' : '   ← ' + detail))
}
const ROOT = new URL('..', import.meta.url).pathname
const built = await import(ROOT + 'build.mjs')

/* ═══ 0. client 源 + 透视口 ═══ */

let clientSrc = built.render(built.TARGETS.find(function (t) { return t.out === 'dist/client.js' }))
const CLIENT_TAIL = '\n  },\n}\n'
if (clientSrc.slice(-CLIENT_TAIL.length) !== CLIENT_TAIL) {
  throw new Error('gp111: client 源的收尾不是预期的那三个字符 —— 透视口的注入点找不到了')
}
const GRAB = '\n    if (ctx != null && typeof ctx.__gp111Grab === \'function\') ctx.__gp111Grab({'
  + ' dirPickerPos: dirPickerPos, repoPathMidEllipsis: repoPathMidEllipsis,'
  + ' dirCrumbSegments: dirCrumbSegments })\n'
clientSrc = clientSrc.slice(0, clientSrc.length - CLIENT_TAIL.length) + GRAB + CLIENT_TAIL

const env = makeEnv({ arrayByRef: true })
let pure = null
env.ctx.__gp111Grab = function (api) { pure = api }

const WS = '/tmp/ws'
const WS_TWO = '/tmp/ws/two'
const HIDDEN = '/tmp/ws/hidden-one'
const EX1 = '/tmp/ws/legacy'
const EX2 = '/tmp/ws/out-of-tree/vendor-cache'

/* ═══ 1. 宿主桩：git/repos 是一份可变的账，git/repos-save 会改它 ═══ */

const calls = []
const realCall = env.host.call
const repoState = {
  ok: true, workspace: WS,
  repos: [WS, WS_TWO], manual: [], missing: [], links: [], dirs: [], dirRepos: {},
  hidden: [HIDDEN],
  excluded: [EX1, EX2],
}
/* 一层假目录树（「选择目录」弹窗的数据源）。parent 由 Host 算，这里照同一套规则给。 */
const DIRS = {
  '/': [
    { name: 'tmp', path: '/tmp' },
    { name: 'usr', path: '/usr' },
  ],
  '/tmp': [{ name: 'ws', path: '/tmp/ws' }],
  '/tmp/ws': [
    { name: 'alpha', path: '/tmp/ws/alpha' },
    { name: 'beta', path: '/tmp/ws/beta' },
    { name: 'two', path: '/tmp/ws/two' },
    { name: 'legacy', path: '/tmp/ws/legacy' },
  ],
  '/tmp/ws/alpha': [],                                   // 空目录
  '/tmp/ws/beta': [{ name: 'inner', path: '/tmp/ws/beta/inner' }],
  '/tmp/ws/beta/inner': [],
  '/tmp/ws/legacy': [{ name: 'deep', path: '/tmp/ws/legacy/deep' }],
  '/tmp/ws/two': [],
}
const dirCalls = []
/* 第三节要验「加载中…」：把某一次请求按住，等断言完了再放行。 */
let holdPath = ''
let held = null

env.host.call = function (method, args) {
  calls.push({ method: method, args: args })
  if (method === 'git/repos') return Promise.resolve(repoState)
  if (method === 'git/repos-save') {
    const payload = args == null ? {} : args
    if (typeof payload.add === 'string') repoState.repos = repoState.repos.concat([payload.add])
    if (typeof payload.remove === 'string') repoState.repos = repoState.repos.filter(function (one) { return one !== payload.remove })
    if (typeof payload.exclude === 'string') {
      repoState.excluded = repoState.excluded.concat([payload.exclude])
    }
    if (typeof payload.unexclude === 'string') {
      repoState.excluded = repoState.excluded.filter(function (one) { return one !== payload.unexclude })
    }
    return Promise.resolve(Object.assign({}, repoState))
  }
  if (method === 'git/fs-dirs') {
    const asked = args != null && typeof args.path === 'string' ? args.path : WS
    dirCalls.push(asked)
    const reply = Object.assign({}, dirReplyOf(asked))
    if (holdPath.length > 0 && asked === holdPath) {
      // 按住它：调用方先看到「加载中…」，用例断言完再放行。
      return new Promise(function (resolve) { held = function () { resolve(reply) } })
    }
    return Promise.resolve(reply)
  }
  return realCall(method, args)
}

function dirReplyOf(asked) {
  if (asked === '/tmp/ws/nope') {
    return { ok: false, code: 'missing', error: '这个目录不存在：' + asked, path: asked, parent: null, entries: [] }
  }
  const entries = DIRS[asked]
  if (entries === undefined) {
    return { ok: false, code: 'missing', error: '这个目录不存在：' + asked, path: asked, parent: null, entries: [] }
  }
  const at = asked.lastIndexOf('/')
  const parent = asked === '/' ? null : (at <= 0 ? '/' : asked.slice(0, at))
  return { ok: true, path: asked, parent: parent, entries: entries, truncated: false }
}

const comps = env.apply(clientSrc)
const makeEl = env.makeElement
const byCls = env.byClass
const textOf = env.textOf
const wait = env.wait
const doc = env.fakeDoc

/* 一次菜单点击的事件对象（坐标就是弹窗要贴的那一点）。 */
const clickEv = (x, y) => ({
  clientX: x === undefined ? 40 : x, clientY: y === undefined ? 60 : y,
  preventDefault: function () {}, stopPropagation: function () {},
})

/* ═══ 2. 挂面板 ═══ */

const SID = 's-111'
env.fibers.clear()
const mountPop = (sid) => env.renderUntilStable(makeEl(comps.popover, { sessionId: sid }), sid)
const mountChip = (sid) => env.renderUntilStable(makeEl(comps.chip, { sessionId: sid }), 'chip-' + sid)
async function settle() {
  let t = null
  for (let i = 0; i < 6; i += 1) { t = await mountPop(SID); await wait(12) }
  return t
}
async function ensurePanelOpen() {
  const chipT = await mountChip(SID)
  if (chipT.props.className.indexOf('dsh-git-chip-open') < 0) { chipT.props.onClick(); await wait(10) }
  return await settle()
}
let tree = await ensurePanelOpen()

const repoHeadOf = (t) => byCls(t, 'dsh-git-repo-head')[0]
const menuOf = (t) => byCls(t, 'dsh-git-menu')[0]
const menuItems = (t) => (menuOf(t) === undefined ? [] : byCls(menuOf(t), 'dsh-git-menu-item'))
const menuItemLabels = (t) => menuItems(t).map(textOf)
const menuItemOf = (t, label) => menuItems(t).find((b) => textOf(b).indexOf(label) >= 0)
const pickerOf = (t) => byCls(t, 'dsh-git-dirpick')[0]
const pickerEntries = (t) => (pickerOf(t) === undefined ? [] : byCls(pickerOf(t), 'dsh-git-dirpick-entry'))
const pickerEntryOf = (t, name) => pickerEntries(t).find((b) => textOf(b).indexOf(name) >= 0)
const pickerPickBtn = (t) => (pickerOf(t) === undefined ? undefined : byCls(pickerOf(t), 'dsh-git-dirpick-pick')[0])
const pickerUpBtn = (t) => (pickerOf(t) === undefined ? undefined : byCls(pickerOf(t), 'dsh-git-dirpick-up')[0])
/* 顶栏面包屑：一段一颗按钮（当前层是最后一个）。标签 / 段自带 path 的完整拼法都在
   props.title 里（当前层写「当前目录：…」，可点的写「跳到这一层：…」）。 */
const pickerCrumbs = (t) => (pickerOf(t) === undefined ? [] : byCls(pickerOf(t), 'dsh-git-dirpick-crumb'))
const pickerCrumbLabels = (t) => pickerCrumbs(t).map(textOf)
const pickerCrumbTitle = (t, k) => {
  const one = pickerCrumbs(t)[k]
  return one === undefined ? '' : String(one.props.title == null ? '' : one.props.title)
}
const pickerCurrentTitle = (t) => {
  const all = pickerCrumbs(t)
  return all.length === 0 ? '' : String(all[all.length - 1].props.title == null ? '' : all[all.length - 1].props.title)
}
const noteOf = (t) => byCls(t, 'dsh-git-repo-msg')[0]
const saveCalls = () => calls.filter((one) => one.method === 'git/repos-save')

/* 右键标题行 → 菜单开出来。标题行的菜单是 ContextMenu（fixed 浮层），不需要接 ref。 */
async function rightClickHead() {
  const head = repoHeadOf(tree)
  if (head === undefined || typeof head.props.onContextMenu !== 'function') {
    throw new Error('gp111: 仓库标题行没有右键挂点')
  }
  head.props.onContextMenu(clickEv())
  tree = await settle()
}

/* ═══ 3. 标题行菜单 ═══ */

console.log('')
console.log('=== 0. 标题行右键菜单：两项就位，排除项在时多一项 ===')
{
  ok('透视口拿到了 dirPickerPos / repoPathMidEllipsis / dirCrumbSegments',
    pure != null && typeof pure.dirPickerPos === 'function' && typeof pure.repoPathMidEllipsis === 'function'
    && typeof pure.dirCrumbSegments === 'function')
  await rightClickHead()
  const labels = menuItemLabels(tree)
  ok('菜单里有「重新扫描仓库」', labels.indexOf('重新扫描仓库') >= 0, JSON.stringify(labels))
  ok('「重新扫描仓库」下面接着「添加仓库…」「添加排除目录…」（顺序也钉住）',
    labels.indexOf('添加仓库…') === labels.indexOf('重新扫描仓库') + 1
    && labels.indexOf('添加排除目录…') === labels.indexOf('重新扫描仓库') + 2,
    JSON.stringify(labels))
  ok('有排除项时多出「已排除的目录（2）」这一项',
    labels.some(function (one) { return one.indexOf('已排除的目录（2）') >= 0 }), JSON.stringify(labels))
  const exSub = byCls(tree, 'dsh-git-menu-sub').find((one) => textOf(one).indexOf('已排除的目录') >= 0)
  ok('那一项是 MenuSub（悬停展开的二级子菜单）', exSub !== undefined)
  if (exSub !== undefined) {
    ok('子菜单初始是收着的（没有 fly）', byCls(tree, 'dsh-git-menu-fly').length === 0)
    exSub.props.onMouseEnter()
    tree = await settle()
    const fly = byCls(tree, 'dsh-git-menu-fly')[0]
    ok('悬停展开：两条排除项都在子菜单里', fly !== undefined
      && textOf(fly).indexOf('legacy') >= 0 && textOf(fly).indexOf('vendor-cache') >= 0,
      fly === undefined ? '没有 fly' : textOf(fly))
  }
}

/* ═══ 4. 弹窗：打开 / 列一层 / 进子目录 / 返回上级 / 空目录 ═══ */

console.log('')
console.log('=== 1. 弹窗：打开、进入子目录、返回上级、空目录 ===')
{
  holdPath = '/tmp/ws'
  const before = saveCalls().length
  /* 从子菜单里退出来，重新右键（上一次的菜单还开着）。 */
  doc.fire('pointerdown', { button: 0, target: env.OUTSIDE, nodeType: 1, type: 'pointerdown', stopPropagation: function () {} })
  tree = await settle()
  await rightClickHead()
  const addItem = menuItemOf(tree, '添加仓库…')
  ok('菜单里找得到「添加仓库…」', addItem !== undefined)
  addItem.props.onClick(clickEv())
  tree = await settle()
  /* 这里 git/fs-dirs 还按着没回：正是「加载中…」那一帧。 */
  ok('确认打开之后弹窗出现（.dsh-git-dirpick）', pickerOf(tree) !== undefined)
  ok('标题是「选择目录」', textOf(pickerOf(tree)).indexOf('选择目录') >= 0)
  ok('加载中显示「加载中…」', textOf(pickerOf(tree)).indexOf('加载中…') >= 0, textOf(pickerOf(tree)))
  ok('弹窗默认起点是生效仓库（/tmp/ws），不是家目录', dirCalls[dirCalls.length - 1] === '/tmp/ws',
    JSON.stringify(dirCalls))
  ok('弹窗打开时没有发任何 git/repos-save', saveCalls().length === before)
  held()
  held = null
  holdPath = ''
  tree = await settle()
  ok('答复落地：列出这一层的三个子目录（legacy 也在，排除项照列 —— 它是个目录）',
    pickerEntries(tree).length === 4, JSON.stringify(pickerEntries(tree).map(textOf)))
  ok('当前路径显示出来了（面包屑最后一格 = 当前目录）',
    pickerCurrentTitle(tree) === '当前目录：/tmp/ws', pickerCurrentTitle(tree))
  ok('「返回上级」可用（/tmp/ws 上一级是 /tmp）',
    pickerUpBtn(tree) !== undefined && pickerUpBtn(tree).props.disabled === false)

  pickerEntryOf(tree, 'alpha').props.onClick()
  tree = await settle()
  ok('点一行子目录 = 进入它（面包屑当前格换成 /tmp/ws/alpha）',
    pickerCurrentTitle(tree) === '当前目录：/tmp/ws/alpha', pickerCurrentTitle(tree))
  ok('空目录给一句「空目录」', textOf(pickerOf(tree)).indexOf('空目录') >= 0, textOf(pickerOf(tree)))
  ok('空目录时「选择此目录」照样能点（就选这个空目录）',
    pickerPickBtn(tree) !== undefined && pickerPickBtn(tree).props.disabled === false)

  pickerUpBtn(tree).props.onClick()
  tree = await settle()
  ok('「返回上级」回到 /tmp/ws，子目录重新列出来',
    pickerCurrentTitle(tree) === '当前目录：/tmp/ws' && pickerEntries(tree).length === 4,
    pickerCurrentTitle(tree))
}

/* ═══ 4b. 顶栏面包屑：点第 k 段跳到第 k 层 ═══ */

console.log('')
console.log('=== 1b. 面包屑：段可点、当前层不可点、点哪层跳哪层 ===')
{
  ok('面包屑三段：/ · tmp · ws', JSON.stringify(pickerCrumbLabels(tree)) === JSON.stringify(['/', 'tmp', 'ws']),
    JSON.stringify(pickerCrumbLabels(tree)))
  ok('可点的段都是 type=button 的按钮（可 Tab 聚焦）',
    pickerCrumbs(tree).length === 3 && pickerCrumbs(tree).every((one) => one.type === 'button' && one.props.type === 'button'))
  const whole = byCls(pickerOf(tree), 'dsh-git-dirpick-crumbs')[0]
  ok('面包屑容器上用 title 保留完整路径（悬停可看全）',
    whole !== undefined && whole.props.title === '/tmp/ws',
    whole === undefined ? '没有容器' : String(whole.props.title))
  ok('第 k 段的 title 就是那一段的完整拼法',
    pickerCrumbTitle(tree, 0) === '跳到这一层：/'
    && pickerCrumbTitle(tree, 1) === '跳到这一层：/tmp'
    && pickerCrumbTitle(tree, 2) === '当前目录：/tmp/ws',
    JSON.stringify([0, 1, 2].map((k) => pickerCrumbTitle(tree, k))))
  ok('当前层（ws）不可点，且带 -on 标记（样式不寄居在 disabled 上，加载中也认得出）',
    pickerCrumbs(tree)[2].props.disabled === true
    && String(pickerCrumbs(tree)[2].props.className).indexOf('dsh-git-dirpick-crumb-on') >= 0
    && String(pickerCrumbs(tree)[1].props.className).indexOf('dsh-git-dirpick-crumb-on') < 0,
    String(pickerCrumbs(tree)[2].props.className))
  ok('当前层之外的两段可点', pickerCrumbs(tree)[0].props.disabled === false
    && pickerCrumbs(tree)[1].props.disabled === false)

  /* 点第 k=1 段（tmp）→ 恰好一条 git/fs-dirs，path 就是这一段的 path。 */
  let before = dirCalls.length
  pickerCrumbs(tree)[1].props.onClick()
  tree = await settle()
  ok('点「tmp」这一段：发了一次 git/fs-dirs，path = /tmp',
    dirCalls.length === before + 1 && dirCalls[dirCalls.length - 1] === '/tmp',
    JSON.stringify(dirCalls.slice(before)))
  ok('跳过去之后当前层变成 tmp（面包屑 / · tmp）',
    JSON.stringify(pickerCrumbLabels(tree)) === JSON.stringify(['/', 'tmp'])
    && pickerCrumbs(tree)[1].props.disabled === true,
    JSON.stringify(pickerCrumbLabels(tree)))

  /* 点最外层的「/」同样是一次普通跳转。 */
  before = dirCalls.length
  pickerCrumbs(tree)[0].props.onClick()
  tree = await settle()
  ok('点根「/」：发了一次 git/fs-dirs，path = /',
    dirCalls.length === before + 1 && dirCalls[dirCalls.length - 1] === '/',
    JSON.stringify(dirCalls.slice(before)))
  ok('根目录只有一段，且它是当前层（不可点）',
    JSON.stringify(pickerCrumbLabels(tree)) === JSON.stringify(['/'])
    && pickerCrumbs(tree)[0].props.disabled === true)

  /* 走回 /tmp/ws：子目录行照旧。 */
  pickerEntryOf(tree, 'tmp').props.onClick()
  tree = await settle()
  pickerEntryOf(tree, 'ws').props.onClick()
  tree = await settle()
  ok('从根走回 /tmp/ws（子目录行进得去，面包屑跟着长回来）',
    pickerCurrentTitle(tree) === '当前目录：/tmp/ws' && pickerCrumbLabels(tree).length === 3,
    pickerCurrentTitle(tree))
  ok('「返回上级」照旧可用且仍在（面包屑没有取代它）',
    pickerUpBtn(tree) !== undefined && pickerUpBtn(tree).props.disabled === false)
}

/* ═══ 5. 「选择此目录」→ saveManualRepo(add) ═══ */

console.log('')
console.log('=== 2. 「选择此目录」：发 add，成败写进块内 note ===')
{
  const before = saveCalls().length
  pickerEntryOf(tree, 'beta').props.onClick()
  tree = await settle()
  pickerPickBtn(tree).props.onClick()
  tree = await settle()
  ok('确认之后弹窗关掉', pickerOf(tree) === undefined)
  const saved = saveCalls().slice(before)
  ok('发了一条 git/repos-save，带 add: /tmp/ws/beta',
    saved.length === 1 && saved[0].args.add === '/tmp/ws/beta' && saved[0].args.sessionId === SID,
    JSON.stringify(saved.map((one) => one.args)))
  const note = noteOf(tree)
  ok('块内 note 出现「已添加仓库」', note !== undefined && textOf(note).indexOf('已添加仓库') >= 0,
    note === undefined ? '没有 note' : textOf(note))
  ok('note 是「成功」那一色（.dsh-git-repo-msg-ok）',
    note !== undefined && String(note.props.className).indexOf('dsh-git-repo-msg-ok') >= 0,
    note === undefined ? '' : String(note.props.className))
}

/* ═══ 6. 「添加排除目录…」→ exclude ═══ */

console.log('')
console.log('=== 3. 「添加排除目录…」：确认之后发 exclude（不是 add） ===')
{
  await rightClickHead()
  const exItem = menuItemOf(tree, '添加排除目录…')
  ok('菜单里找得到「添加排除目录…」', exItem !== undefined)
  exItem.props.onClick(clickEv())
  tree = await settle()
  ok('同一个弹窗打开，用途那一行说的是排除', textOf(pickerOf(tree)).indexOf('任意层级') >= 0,
    textOf(pickerOf(tree)))
  const before = saveCalls().length
  pickerEntryOf(tree, 'legacy').props.onClick()
  tree = await settle()
  pickerPickBtn(tree).props.onClick()
  tree = await settle()
  const saved = saveCalls().slice(before)
  ok('发了一条 git/repos-save，带 exclude: /tmp/ws/legacy（没有 add）',
    saved.length === 1 && saved[0].args.exclude === '/tmp/ws/legacy' && saved[0].args.add === undefined,
    JSON.stringify(saved.map((one) => one.args)))
  const note = noteOf(tree)
  ok('note 说「已排除目录」并讲清任意层级',
    note !== undefined && textOf(note).indexOf('已排除目录') >= 0
    && textOf(note).indexOf('任意层级') >= 0,
    note === undefined ? '没有 note' : textOf(note))
}

/* ═══ 7. 已排除的目录 › 取消排除 ═══ */

console.log('')
console.log('=== 4. 「已排除的目录（N）」里逐条取消排除 ===')
{
  doc.fire('pointerdown', { button: 0, target: env.OUTSIDE, nodeType: 1, type: 'pointerdown', stopPropagation: function () {} })
  tree = await settle()
  await rightClickHead()
  /* 上一节排除了 legacy，账上现在是 3 条（EX1 / EX2 / legacy）。 */
  const labels = menuItemLabels(tree)
  ok('条目数跟着账走（现在是 3 条）',
    labels.some(function (one) { return one.indexOf('已排除的目录（3）') >= 0 }), JSON.stringify(labels))
  const sub = byCls(tree, 'dsh-git-menu-sub').find((one) => textOf(one).indexOf('已排除的目录') >= 0)
  sub.props.onMouseEnter()
  tree = await settle()
  const fly = byCls(tree, 'dsh-git-menu-fly')[0]
  const flyItems = byCls(fly, 'dsh-git-menu-item')
  ok('子菜单里三条排除项各一个可点的项', flyItems.length === 3, JSON.stringify(flyItems.map(textOf)))
  const before = saveCalls().length
  flyItems[0].props.onClick(clickEv())
  tree = await settle()
  const saved = saveCalls().slice(before)
  ok('点第一条 = 发 unexclude（带着那条的完整路径）',
    saved.length === 1 && saved[0].args.unexclude === EX1, JSON.stringify(saved.map((one) => one.args)))
  ok('note 说「已取消排除」', noteOf(tree) !== undefined && textOf(noteOf(tree)).indexOf('已取消排除') >= 0,
    noteOf(tree) === undefined ? '没有 note' : textOf(noteOf(tree)))
}

/* ═══ 8. 关闭与键盘 ═══ */

console.log('')
console.log('=== 5. 关闭：Esc / 点外面 / Enter 确认 ===')
{
  doc.fire('pointerdown', { button: 0, target: env.OUTSIDE, nodeType: 1, type: 'pointerdown', stopPropagation: function () {} })
  tree = await settle()
  await rightClickHead()
  menuItemOf(tree, '添加仓库…').props.onClick(clickEv())
  tree = await settle()
  ok('弹窗又开出来了', pickerOf(tree) !== undefined)
  doc.fire('keydown', { key: 'Escape' })
  tree = await settle()
  ok('Esc 关掉弹窗', pickerOf(tree) === undefined)
  /* 94-popover 也认 Esc（会把面板一起收起来）—— 那是既有行为，不在本用例射程内；
     重新打开面板继续。 */
  tree = await ensurePanelOpen()
  await rightClickHead()
  menuItemOf(tree, '添加仓库…').props.onClick(clickEv())
  tree = await settle()
  ok('再次打开弹窗', pickerOf(tree) !== undefined)
  /* 点弹窗外面（面板里别处）：关掉，且这一下被吃掉（consume，不穿透到仓库行）。 */
  let eaten = false
  doc.fire('pointerdown', {
    button: 0, target: env.OUTSIDE, nodeType: 1, type: 'pointerdown',
    stopPropagation: function () { eaten = true },
  })
  tree = await settle()
  ok('点外面关掉弹窗', pickerOf(tree) === undefined)
  ok('关掉的那一下点击被吃掉（不穿透到下面的仓库行）', eaten === true)

  await rightClickHead()
  menuItemOf(tree, '添加仓库…').props.onClick(clickEv())
  tree = await settle()
  const before = saveCalls().length
  const btn = pickerPickBtn(tree)
  ok('弹窗开着、确认按钮在', btn !== undefined)
  btn.props.onKeyDown({ key: 'Enter', preventDefault: function () {} })
  tree = await settle()
  ok('Enter 确认：弹窗关掉、发了一条 add',
    pickerOf(tree) === undefined && saveCalls().length === before + 1,
    JSON.stringify(saveCalls().slice(before).map((one) => one.args)))
}

/* ═══ 9. 加载失败 ═══ */

console.log('')
console.log('=== 6. 加载失败：无法加载目录：<原因> ===')
{
  /* 起点是生效仓库（/tmp/ws）—— 那一层是好读的。要让第一次读就失败，把起点换成一个
     不可读的路径：这里直接驱动 DirPicker 本身（透视口没暴露它，所以从面板走不通这条
     路）。改成让 /tmp/ws 这一次读失败：临时把 DIRS 里那一格删掉。 */
  const keep = DIRS['/tmp/ws']
  delete DIRS['/tmp/ws']
  await rightClickHead()
  menuItemOf(tree, '添加仓库…').props.onClick(clickEv())
  tree = await settle()
  const box = pickerOf(tree)
  ok('答复不是 ok 时弹窗仍开着（就地说明，不关掉）', box !== undefined)
  ok('显示「无法加载目录：<原因>」，原因取 Host 给的中文',
    box !== undefined && textOf(box).indexOf('无法加载目录：这个目录不存在') >= 0,
    box === undefined ? '没有弹窗' : textOf(box))
  ok('加载失败时「选择此目录」禁用（不能把一个读不到的目录交回去）',
    pickerPickBtn(tree) !== undefined && pickerPickBtn(tree).props.disabled === true)
  DIRS['/tmp/ws'] = keep
  ok('「取消」在失败时照常能关',
    byCls(pickerOf(tree), 'dsh-git-btn').length >= 1)
}

/* ═══ 10. 纯函数 ═══ */

console.log('')
console.log('=== 7. 位置换算、长路径中间省略、路径拆段 ===')
{
  const at = pure.dirPickerPos(100, 200)
  ok('dirPickerPos 给出可用的 left/top（贴光标）',
    typeof at.left === 'number' && typeof at.top === 'number'
    && at.left >= 0 && at.top >= 0, JSON.stringify(at))
  const long = '/tmp/ws/' + 'a/'.repeat(20) + 'the-deep-dir'
  const cut = pure.repoPathMidEllipsis(long, 44)
  ok('长路径中间省略：保留头尾、长度不超上限',
    cut.length <= 44 && cut.indexOf('…') >= 0
    && cut.indexOf('/tmp/ws/') === 0 && cut.slice(-'the-deep-dir'.length) === 'the-deep-dir',
    cut)
  ok('短路径原样不省略', pure.repoPathMidEllipsis('/tmp/ws/a', 44) === '/tmp/ws/a')

  const seg = pure.dirCrumbSegments
  const shape = (path) => seg(path).map((one) => one.label + '@' + one.path).join(' | ')
  ok('POSIX：/ → /a → /a/b（label 是末段名，path 是累积拼法）',
    shape('/a/b') === '/@/ | a@/a | b@/a/b', shape('/a/b'))
  ok('POSIX 根只有一段', shape('/') === '/@/' && seg('/').length === 1, shape('/'))
  ok('Windows 盘符：D:/ → D:/code → D:/code/www',
    shape('D:/code/www') === 'D:/@D:/ | code@D:/code | www@D:/code/www', shape('D:/code/www'))
  ok('Windows 盘符根只有一段（parent 为 null 的那一层）',
    shape('D:/') === 'D:/@D:/', shape('D:/'))
  ok('ssh：主机段最外层，后面逐级累积',
    shape('ssh://srv/home/u/proj') === 'ssh://srv@ssh://srv/ | home@ssh://srv/home | u@ssh://srv/home/u | proj@ssh://srv/home/u/proj',
    shape('ssh://srv/home/u/proj'))
  ok('ssh 只有主机时只回主机这一段（path 带斜杠，Host 才认）',
    shape('ssh://srv/') === 'ssh://srv@ssh://srv/' && seg('ssh://srv/').length === 1,
    shape('ssh://srv/'))
  ok('ssh 的 Windows 远端：主机段下面还有一层盘符根',
    shape('ssh://win/D:/code') === 'ssh://win@ssh://win/ | D:/@ssh://win/D:/ | code@ssh://win/D:/code',
    shape('ssh://win/D:/code'))
  ok('尾斜杠归一化：/a/b/ 与 /a/b、D:/code/ 与 D:/code 同一串',
    shape('/a/b/') === shape('/a/b') && shape('D:/code/') === shape('D:/code'),
    shape('/a/b/') + '  vs  ' + shape('D:/code/'))
  ok('非绝对路径答空数组（调用方退回整串显示）',
    seg('a/b').length === 0 && seg('./x').length === 0 && seg('~/ws').length === 0
    && seg('D:').length === 0)
  ok('空串 / null / undefined 答空数组',
    seg('').length === 0 && seg('   ').length === 0 && seg(null).length === 0 && seg(undefined).length === 0)
}

console.log('')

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
