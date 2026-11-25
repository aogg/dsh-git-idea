import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/* ── 历史页搜索的 loading 反馈（搜索中… / 读取中…）──
 *
 * 需求：历史 tab 重新读取提交历史期间，屏上要能看出「正在搜 / 正在读」；但**绝不
 * 能清空现有列表**，也不能整块闪成 50-log.js 那句「正在读取提交历史…」（那句只在
 * graph==null 时说，搜索重读翻不到它）。呈现两处、同一个状态：搜索框右端（× 左边）
 * 一枚复用 .dsh-git-spin 的转圈，提交计数左边一句小字「搜索中…」（搜索词非空）或
 * 「读取中…」（其它筛选/刷新/加载更多/⟳）。
 *
 * 本套件盯五层：
 *   1. 形态（源码级）：两个阈值常量 = 120 / 200；发号只在历史读的 effect 那一处
 *      （logBusyStart(search.length > 0)）；两处呈现都读同一个 logBusy；旧答复的
 *      结账单看 seq（seq !== box.seq 就整条忽略）。
 *   2. 在飞 + 阈值：请求挂着时先不显示（阈值未到），把 SHOW_MS 那枚定时器烧掉之后
 *      转圈与「搜索中…」同时出现；列表一条不少、也没变成「正在读取提交历史…」。
 *   3. 边界：请求在 SHOW_MS 内返回 —— 一次都不显示，而且那枚上屏定时器被拆掉
 *      （硬烧它也不会事后闪一下）。
 *   4. 撤除：答复到了先不立刻撤（保持 HOLD_MS），排的那枚撤除定时器延迟≈200ms；
 *      烧掉它之后两处一起消失。
 *   5. 竞态与失败：读1（读取中…）被读2（搜索中…）顶替后，读1 晚归不许撤掉读2 的
 *      提示、也不许把提示换成它那句话；读2 的答复才算数。失败（reject）同样撤
 *      提示，错误照旧进那条 error 横幅。切页签离开历史页立刻复位，晚归的答复
 *      不会把提示重新点亮。
 *
 * 时间全走 harness 的定时器替身（ctx.get('timer') 的记录表）：阈值边界不靠 sleep，
 * 唯一的真实等待是「刷新渲染」的那几毫秒。 */

let failed = 0
const ok = function (label, value, vars) {
  if (value !== true) {
    failed += 1
    console.log('  ✗ ' + label + '   ← ' + JSON.stringify(vars === undefined ? { value: value } : vars))
  } else {
    console.log('  ✓ ' + label)
  }
}
const eq = function (label, actual, want) {
  const same = JSON.stringify(actual) === JSON.stringify(want)
  ok(label, same, { actual: actual, want: want })
  return same
}
const ROOT = new URL('..', import.meta.url).pathname

/* ═══ 1. 阈值常量与接线（源码级） ═══ */

console.log('')
console.log('=== 阈值常量与接线（源码级） ===')
const panelSrc = fs.readFileSync(ROOT + 'src/client/80-panel.js', 'utf8')
const SHOW_MATCH = panelSrc.match(/const LOG_BUSY_SHOW_MS = (\d+)/)
const HOLD_MATCH = panelSrc.match(/const LOG_BUSY_HOLD_MS = (\d+)/)
ok('两个阈值常量能从 80-panel.js 直读（正则各命中一组）',
  SHOW_MATCH !== null && HOLD_MATCH !== null,
  { show: SHOW_MATCH === null ? null : SHOW_MATCH[1], hold: HOLD_MATCH === null ? null : HOLD_MATCH[1] })
const SHOW_MS = Number(SHOW_MATCH === null ? NaN : SHOW_MATCH[1])
const HOLD_MS = Number(HOLD_MATCH === null ? NaN : HOLD_MATCH[1])
ok('阈值是任务口径：SHOW_MS=120（内返回不显示）、HOLD_MS=200（已显示至少挂这么久）',
  SHOW_MS === 120 && HOLD_MS === 200, { show: SHOW_MS, hold: HOLD_MS })
ok('一次历史读只有一处发号：logBusyStart(search.length > 0) 就在 git/graph 那条 effect 里',
  panelSrc.indexOf('const busySeq = logBusyStart(search.length > 0)') >= 0,
  { at: panelSrc.indexOf('logBusyStart(search.length > 0)') })
ok('两处呈现同源：搜索框转圈与计数左边的字都读 logBusy（没有第二套判定）',
  panelSrc.indexOf("className: 'dsh-git-logsearch-busy dsh-git-spin'") >= 0
  && panelSrc.indexOf("className: 'dsh-git-busy dsh-git-dim'") >= 0
  && panelSrc.indexOf("logBusy.searching === true ? '搜索中…' : '读取中…'") >= 0,
  { spin: panelSrc.indexOf('dsh-git-logsearch-busy'), tail: panelSrc.indexOf('dsh-git-busy dsh-git-dim') })
ok('转圈 title 写清是「按搜索词重新读取提交历史」',
  panelSrc.indexOf('正在按搜索词重新读取提交历史') >= 0,
  { at: panelSrc.indexOf('正在按搜索词重新读取提交历史') })
ok('旧答复不许动新读的提示：logBusyEnd 里 seq !== box.seq 直接 return',
  panelSrc.indexOf('if (seq !== box.seq) return') >= 0,
  { at: panelSrc.indexOf('if (seq !== box.seq) return') })
ok('切页签 / 换仓库 / 卸载三条路都有复位（effect 早退、applyRepo、卸载 cleanup）',
  panelSrc.indexOf("if (!repoOk || props.ready !== true || tab !== 'log') { logBusyReset(); return undefined }") >= 0
  && /setMaxCount\(PAGE_COMMITS\)\s*\n\s*\/\* 换仓库[\s\S]{0,200}logBusyReset\(\)/.test(panelSrc)
  && panelSrc.indexOf('return function () { logBusyReset() }') >= 0,
  { effectReset: panelSrc.indexOf('logBusyReset(); return undefined'), repoReset: panelSrc.indexOf('logBusyReset()'), unmount: panelSrc.indexOf('return function () { logBusyReset() }') })
const cssSrc = fs.readFileSync(ROOT + 'src/client/46-css.js', 'utf8')
ok('样式只两条且都是主题变量：转圈取品牌色、小字取次要色（dsh-git-dim），动画名沿用 dsh-git-spin',
  /\.dsh-git-logsearch-busy\{[^}]*var\(--dsw-alias-brand-primary\)/.test(cssSrc)
  && /\.dsh-git-busy\{[^}]*/.test(cssSrc)
  && cssSrc.indexOf('@keyframes dsh-git-spin') >= 0,
  { spinCls: cssSrc.indexOf('.dsh-git-logsearch-busy'), keyframes: cssSrc.indexOf('@keyframes dsh-git-spin') })
ok('小字不吃点击（pointer-events:none）：它只是话，任何时候都不许吞掉一次点击',
  /\.dsh-git-busy\{[^}]*pointer-events:none/.test(cssSrc),
  { rule: (cssSrc.match(/\.dsh-git-busy\{[^}]*\}/) || [''])[0] })
ok('提示亮着时工具条带 .dsh-git-tools-busy 一档（右端簇多一样，预留临时加宽，⚡ 键不被压住）',
  /\.dsh-git-tools-busy\{padding-right:168px\}/.test(cssSrc)
  && panelSrc.indexOf("logBusy !== null ? ' dsh-git-tools-busy' : ''") >= 0,
  { css: /\.dsh-git-tools-busy\{padding-right:168px\}/.test(cssSrc), js: panelSrc.indexOf('dsh-git-tools-busy') })

/* ═══ 2. 面板世界：在飞 / 阈值 / 边界 / 竞态 / 失败 ═══ */

console.log('')
console.log('=== 面板世界：搜索 loading 的出现与撤除 ===')

/* 客户端这一半同 gp92/gp87 的办法：GP_SRC 没设时用 build.mjs 的 render 现拼一份进
   系统 tmp（纯函数，不写仓库产物）；run-all 的 GP_FRESH 已指好临时拼接。 */
let clientPath = process.env.GP_SRC || null
let madeClient = false
if (clientPath === null) {
  const built = await import(ROOT + 'build.mjs')
  clientPath = path.join(os.tmpdir(), 'gp100-client-' + String(process.pid) + '.js')
  fs.writeFileSync(clientPath, built.render(built.TARGETS.find((t) => t.out === 'dist/client.js')))
  process.env.GP_SRC = clientPath
  madeClient = true
}
const harnessTmp = path.join(os.tmpdir(), 'gp100-harness-' + String(process.pid) + '.mjs')
fs.writeFileSync(harnessTmp, fs.readFileSync(ROOT + 'test/gp37-harness.part', 'utf8')
  + '\nexport { React, makeElement, renderRoot, renderUntilStable, settle, openPanel, buttons, byClass, textOf, collect, wait, fibers, calls, host, popover, chip, registered, store, fakeNode, timers }')
process.on('exit', () => {
  const list = madeClient ? [clientPath, harnessTmp] : [harnessTmp]
  for (const p of list) {
    try { fs.rmSync(p, { force: true }) } catch (error) { /* 尽力而为 */ }
  }
})
const W = await import(harnessTmp)

/* ── git/graph 的闸：auto＝照 harness 的罐头答复直接回；defer＝把 promise 攥在手里，
   由用例决定什么时候回、回什么（成功 / 失败）。其余 RPC 一个字节不动。 ── */
const GRAPH = function (commits) {
  return { ok: true, repo: '/tmp/ws', ref: 'main', currentBranch: 'main', commits: commits, rows: [], lanes: 1 }
}
const THREE = [
  { hash: 'aaa111', subject: 'tip commit', author: 'mays', date: '2026-09-16', committedAt: 1000, refs: [] },
  { hash: 'bbb222', subject: 'second commit', author: 'mays', date: '2026-09-15', committedAt: 900, refs: [] },
  { hash: 'ccc333', subject: 'third commit', author: 'jiangzx', date: '2026-09-14', committedAt: 800, refs: [] },
]
const ONE = [{ hash: 'ddd444', subject: 'fix: 只有这一条', author: 'mays', date: '2026-09-17', committedAt: 1100, refs: [] }]
const TWO = ONE.concat([{ hash: 'eee555', subject: 'fix: 第二条', author: 'mays', date: '2026-09-16', committedAt: 1050, refs: [] }])
const gate = { mode: 'auto', pending: [] }
const originalCall = W.host.call
W.host.call = function (method, payload) {
  if (method !== 'git/graph' || gate.mode !== 'defer') return originalCall(method, payload)
  return new Promise(function (resolve, reject) {
    gate.pending.push({ resolve: resolve, reject: reject, payload: payload })
  })
}

/* ── 定时器替身的两支手：只看「这一刻之后新建的」那些，避免误烧 chip / 变更页轮询 ── */
const mark = function () { return W.timers.length }
const liveSince = function (from, pred) {
  const out = []
  for (let i = from; i < W.timers.length; i += 1) {
    const t = W.timers[i]
    if (t.kind !== 'timeout' || t.dead === true) continue
    if (pred !== undefined && pred(t) !== true) continue
    out.push(t)
  }
  return out
}
const fireOne = function (t) { t.dead = true; t.cb() }
const fireAll = function (list) { for (let i = 0; i < list.length; i += 1) fireOne(list[i]) }

const rowsOf = function (tree) { return W.byClass(tree, 'dsh-git-crow') }
const spinOf = function (tree) { return W.byClass(tree, 'dsh-git-logsearch-busy') }
const tailOf = function (tree) { return W.byClass(tree, 'dsh-git-busy') }
const tailText = function (tree) { const n = tailOf(tree); return n.length === 0 ? '' : W.textOf(n[0]) }
const inputOf = function (tree) { return W.byClass(tree, 'dsh-git-logsearch-input')[0] }
/* 工具条那一档：提示亮着时右端簇多一样，预留要跟着加宽（否则小字压到 ⚡ 键上）。 */
const toolsBusy = function (tree) {
  const n = W.byClass(tree, 'dsh-git-tools')
  return n.length > 0 && String(n[0].props.className).indexOf('dsh-git-tools-busy') >= 0
}
const errOf = function (tree) { return W.byClass(tree, 'dsh-git-error') }
/* 答一处挂着的读：`await W.wait(10)` 让 then/endBusy 的微任务全跑完，再渲染。 */
const answer = async function (commits) {
  const one = gate.pending.shift()
  one.resolve(GRAPH(commits))
  await W.wait(10)
  return await W.settle()
}
const failAnswer = async function (message) {
  const one = gate.pending.shift()
  one.reject(new Error(message))
  await W.wait(10)
  return await W.settle()
}
/* 回到干净态：把挂着的读全答掉、把这一刻之后的定时器全烧掉（提示撤干净）。 */
const drain = async function () {
  const from = mark()
  while (gate.pending.length > 0) gate.pending.shift().resolve(GRAPH(THREE))
  await W.wait(10)
  await W.settle()
  fireAll(liveSince(from))
  return await W.settle()
}

let tree = await W.openPanel()
ok('面板挂起来了、历史列表有 3 行（罐头历史）', rowsOf(tree).length === 3, { rows: rowsOf(tree).length })
eq('基线：没有转圈', spinOf(tree).length, 0)
eq('基线：计数左边没有字', tailText(tree), '')

/* ── 用例 A：搜索回车 → 在飞时（阈值到了）两处一起亮，答复后保持 HOLD 才撤 ── */
console.log('')
console.log('--- A. 搜索回车：在飞出现 loading，答复后至少挂 HOLD_MS ---')
gate.mode = 'defer'
const markA = mark()
inputOf(tree).props.onChange({ target: { value: 'fix' } })
tree = await W.settle()
inputOf(tree).props.onKeyDown({ key: 'Enter' })
tree = await W.settle()
eq('重读已在飞（一条被攥住的 git/graph）', gate.pending.length, 1)
eq('阈值未到：搜索框还没转', spinOf(tree).length, 0)
eq('阈值未到：计数左边还没字', tailText(tree), '')
ok('在飞期间列表一条不少、也没换成「正在读取提交历史…」',
  rowsOf(tree).length === 3 && W.textOf(tree).indexOf('正在读取提交历史') < 0,
  { rows: rowsOf(tree).length, fullHint: W.textOf(tree).indexOf('正在读取提交历史') })
const showA = liveSince(markA, (t) => t.delay === SHOW_MS)
eq('起了一枚 SHOW_MS 的上屏定时器（还没烧）', showA.length, 1)
fireAll(showA)
tree = await W.settle()
eq('阈值到了：搜索框右端出现转圈', spinOf(tree).length, 1)
eq('转圈的 title 说明「正在按搜索词重新读取提交历史」',
  spinOf(tree)[0].props.title, '正在按搜索词重新读取提交历史')
eq('计数左边说「搜索中…」（搜索词非空）', tailText(tree), '搜索中…')
ok('工具条同时带上 .dsh-git-tools-busy（预留加宽，⚡ 键不让小字压住）', toolsBusy(tree) === true, { cls: String(W.byClass(tree, 'dsh-git-tools')[0].props.className) })
ok('亮着的同时列表仍是原来那 3 行', rowsOf(tree).length === 3, { rows: rowsOf(tree).length })

const markA2 = mark()
tree = await answer(ONE)
eq('答复到了也不在 HOLD 窗口内立刻撤（转圈还在）', spinOf(tree).length, 1)
const hideA = liveSince(markA2, (t) => t.delay !== SHOW_MS)
eq('排了一枚「保持 HOLD_MS 再撤」的定时器', hideA.length, 1)
ok('保持时长≈HOLD_MS（从首次上屏算，不是从答复算）',
  hideA.length === 1 && hideA[0].delay > HOLD_MS - 80 && hideA[0].delay <= HOLD_MS,
  { delay: hideA.length === 0 ? null : hideA[0].delay })
ok('答复已经把列表换成了搜索结果（1 行）', rowsOf(tree).length === 1, { rows: rowsOf(tree).length })
fireAll(hideA)
tree = await W.settle()
eq('HOLD 到点：转圈撤了', spinOf(tree).length, 0)
eq('HOLD 到点：字也撤了', tailText(tree), '')
ok('HOLD 到点：工具条那一档也摘了（预留回到 118px，常态布局不动）', toolsBusy(tree) === false,
  { cls: String(W.byClass(tree, 'dsh-git-tools')[0].props.className) })

/* ── 用例 B：× 清空搜索 → 请求在 SHOW_MS 内返回，一次都不显示 ── */
console.log('')
console.log('--- B. 边界：SHOW_MS 内返回就完全不显示（也不许事后闪一下） ---')
tree = await drain()
const markB = mark()
const clearBtn = W.byClass(tree, 'dsh-git-logsearch-x')[0]
ok('× 清空键在（搜索框里有词）', clearBtn !== undefined, { found: clearBtn !== undefined })
clearBtn.props.onClick()
tree = await W.settle()
eq('清空搜索触发了一次重读（在飞）', gate.pending.length, 1)
eq('阈值未到：还没转圈', spinOf(tree).length, 0)
eq('阈值未到：还没字', tailText(tree), '')
const showB = liveSince(markB, (t) => t.delay === SHOW_MS)
eq('上屏定时器挂上了（还没烧）', showB.length, 1)
tree = await answer(THREE)
eq('SHOW_MS 内返回：一次都没显示（转圈）', spinOf(tree).length, 0)
eq('SHOW_MS 内返回：一次都没显示（字）', tailText(tree), '')
ok('那枚上屏定时器被拆掉了（dead），不会事后闪一下',
  showB.length === 1 && showB[0].dead === true,
  { dead: showB.length === 0 ? null : showB[0].dead })
ok('请求压根没回时列表也一直在（3 行）', rowsOf(tree).length === 3, { rows: rowsOf(tree).length })
fireAll(showB)
tree = await W.settle()
eq('硬烧那枚旧定时器也不显示（被顶替 / 已结账的读没有发言权）', spinOf(tree).length, 0)

/* ── 用例 C：竞态 —— 读1（读取中…）晚归不许撤读2（搜索中…）的提示 ── */
console.log('')
console.log('--- C. 竞态：连按回车只有最后一次答复算数 ---')
tree = await drain()
const markC = mark()
let flags = W.buttons(tree)
const ccBtn = flags.find((b) => W.textOf(b) === 'Cc')
ok('`Cc` 开关在（换一次词另一条筛选也能触发重读）', ccBtn !== undefined, { found: ccBtn !== undefined })
ccBtn.props.onClick()
tree = await W.settle()
eq('读1 在飞', gate.pending.length, 1)
inputOf(tree).props.onChange({ target: { value: 'fix' } })
tree = await W.settle()
inputOf(tree).props.onKeyDown({ key: 'Enter' })
tree = await W.settle()
eq('读2 接上（两条在飞：旧的那条不会被 cancel，只是答复不算数）', gate.pending.length, 2)
const showC = liveSince(markC, (t) => t.delay === SHOW_MS)
eq('同一时刻只挂一枚上屏定时器（旧的那枚被读2拆掉了）', showC.length, 1)
fireAll(showC)
tree = await W.settle()
eq('亮的是读2 那句话：「搜索中…」（不是读1 的读取中…）', tailText(tree), '搜索中…')

const markC2 = mark()
const oldRead = gate.pending.shift()
oldRead.resolve(GRAPH(THREE))
await W.wait(10)
tree = await W.settle()
eq('读1 晚归：提示还在（旧答复不许撤新读的 loading）', spinOf(tree).length, 1)
eq('读1 晚归：话也没被换掉', tailText(tree), '搜索中…')
eq('读1 晚归：没排撤除定时器（撤只由最新那条的答复决定）', liveSince(markC2, (t) => t.delay !== SHOW_MS).length, 0)
const markC3 = mark()
tree = await answer(TWO)
eq('读2 才是最后一次答复：现在才排撤除', liveSince(markC3, (t) => t.delay !== SHOW_MS).length, 1)
ok('读2 的答复兑现了（2 行）', rowsOf(tree).length === 2, { rows: rowsOf(tree).length })
fireAll(liveSince(markC, (t) => t.delay !== SHOW_MS))
tree = await W.settle()
eq('撤干净：转圈没了', spinOf(tree).length, 0)
eq('撤干净：字也没了', tailText(tree), '')

/* ── 用例 D：失败（reject）→ 撤提示，错误照旧进横幅 ── */
console.log('')
console.log('--- D. 失败：撤 loading，错误仍走 error 横幅 ---')
tree = await drain()
const markD = mark()
flags = W.buttons(tree)
flags.find((b) => W.textOf(b) === 'Cc').props.onClick()
tree = await W.settle()
eq('读在飞', gate.pending.length, 1)
fireAll(liveSince(markD, (t) => t.delay === SHOW_MS))
tree = await W.settle()
eq('先亮起来（才看得出「失败也会撤」）', spinOf(tree).length, 1)
const markD2 = mark()
tree = await failAnswer('boom-search-failed')
const errTexts = errOf(tree).map((n) => W.textOf(n))
ok('错误进了那条 error 横幅', errTexts.some((t) => t.indexOf('boom-search-failed') >= 0), { errs: errTexts })
eq('失败也排了撤除（HOLD 内不闪断）', liveSince(markD2, (t) => t.delay !== SHOW_MS).length, 1)
fireAll(liveSince(markD2))
tree = await W.settle()
eq('失败撤 loading：转圈没了', spinOf(tree).length, 0)
eq('失败撤 loading：字也没了', tailText(tree), '')

/* ── 用例 E：切页签离开历史页立刻复位，晚归的答复不许重新点亮 ── */
console.log('')
console.log('--- E. 切页签：复位，且迟到的答复不会把提示带回来 ---')
tree = await drain()
const markE = mark()
W.buttons(tree).find((b) => W.textOf(b) === '.*').props.onClick()
tree = await W.settle()
eq('读在飞', gate.pending.length, 1)
fireAll(liveSince(markE, (t) => t.delay === SHOW_MS))
tree = await W.settle()
eq('历史页上亮着', spinOf(tree).length, 1)
const changesTab = W.buttons(tree).find((b) => W.textOf(b) === '变更')
ok('「变更」页签在', changesTab !== undefined, { found: changesTab !== undefined })
changesTab.props.onClick()
tree = await W.settle()
eq('离开历史页：转圈立刻没了', spinOf(tree).length, 0)
eq('离开历史页：字也没了（转圈不带去别的页面）', tailText(tree), '')
ok('复位把自家伙计也拆干净了（这一刻之后没有活着的 SHOW/HOLD 定时器）',
  liveSince(markE).length === 0 || liveSince(markE, (t) => t.delay === SHOW_MS || t.delay <= HOLD_MS).length === 0,
  { live: liveSince(markE).map((t) => t.delay) })
/* 那条被留在飞里的读晚归：答复照旧没人要，提示也不许被点亮 */
if (gate.pending.length > 0) {
  tree = await answer(TWO)
  eq('晚归的答复没有把提示点亮', spinOf(tree).length, 0)
  eq('晚归的答复也没有把字带回来', tailText(tree), '')
}
/* 切回历史页：干净的一轮（阈值之前依旧不显示） */
const markF = mark()
W.buttons(tree).find((b) => W.textOf(b) === '历史').props.onClick()
tree = await W.settle()
eq('切回历史页：新一轮还在飞', gate.pending.length, 1)
eq('切回历史页：阈值未到，不显示', spinOf(tree).length, 0)
fireAll(liveSince(markF, (t) => t.delay === SHOW_MS))
tree = await W.settle()
eq('阈值到了照旧会亮（复位不是把功能关掉）', spinOf(tree).length, 1)
tree = await drain()
eq('最后收尾：干净', spinOf(tree).length, 0)

/* ═══ 3. 文档同步（README / 功能列表） ═══ */
console.log('')
console.log('=== 文档同步 ===')
const readmeSrc = fs.readFileSync(ROOT + 'README.md', 'utf8')
const readmeRow = readmeSrc.split('\n').find((line) => line.indexOf('| 搜索历史 |') === 0) || ''
ok('README「搜索历史」那行补了 loading 反馈（阈值与两处呈现都写到）',
  readmeRow.indexOf('120ms') >= 0 && readmeRow.indexOf('200ms') >= 0
  && readmeRow.indexOf('搜索中…') >= 0 && readmeRow.indexOf('读取中…') >= 0,
  { row: readmeRow.slice(0, 120) })
const docSrc = fs.readFileSync(ROOT + 'docs/功能列表.md', 'utf8')
ok('docs/功能列表.md 的对应条目同步了',
  docSrc.indexOf('loading 反馈') >= 0 && docSrc.indexOf('200ms') >= 0,
  { at: docSrc.indexOf('loading 反馈') })

console.log('')
console.log(failed === 0 ? '全部通过' : '失败 ' + String(failed) + ' 项')
process.exit(failed === 0 ? 0 : 1)
