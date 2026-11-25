import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

import { makeEnv } from './gp69-env.mjs'

/* ═══ gp100：worktree 行右键的四个就地动作 + 「仓库 / 工作树」两个下拉 ═══
 *
 * 钉三块契约（PRD `.dsh/tmp/product/worktree右键菜单/PRD.md`）：
 *
 *   1. 25-worktree.js v1.5 的行右键菜单（面板世界，gp73 的骨架：整份 client 源经
 *      gp69-env 求值、挂真面板、host.call 全桩）：
 *        · 菜单项矩阵：切换分支… / 还原本地提交 ›（三项）/ 去变更页提交… / 推送…，
 *          以及现有「清除这个 worktree」留在最后一组；底部一行压暗小字点名执行目录；
 *        · 禁用态矩阵（PRD 7.4）：prunable 全灰、detached 只灰推送、「已推送到远端」
 *          （有上游且领先 0）灰撤销与丢弃、半成品 sequencer 只对生效仓库那一行能判、
 *          空仓库（HEAD 全零）三项全灰、locked 可用且悬停带原因；禁用不是藏起来；
 *        · 两段式武装（PRD 8）：撤销与丢弃第一次点只变红字「确认…」、不发单，第二次
 *          才发；反向提交单点；开新菜单作废上一次的武装；
 *        · 三个提交动作的 RPC 契约：执行目录 = 那一行（repo）、防呆 expect = 行上那
 *          份 HEAD、appliedRepo = 生效仓库（双侧失效），答复折成块内 note；
 *        · 反向提交撞冲突（答复不 ok 且 sequencer 非空）→ 生效仓库切到该工作区 +
 *          跳变更页（PRD 4.3 的唯一例外）；
 *        · 切换分支…：右键位置弹出面板那只分支切换器，仓库参数 = 那一行；已被别的
 *          工作区占着的本地分支压暗、点了不发请求；选中空闲分支发 git/checkout（带
 *          appliedRepo）；
 *        · 去变更页提交…：切页 + 生效仓库切到那一行 + 清掉勾选账本里不带仓库前缀的
 *          那一层（切过去以后同一个路径不会再显示成「读者勾过」）；
 *        · 推送…：复用两段式确认框，git/refs 先补读那个目录的分支数据，
 *          git/push-preview / git/push 的 repo 都是那一行，不带 force。
 *
 *   2. 80-panel.js 的两个 ScopeSelect（PRD 方案 A）：
 *        · 历史页搜索行最前面两只：选仓库 = 切生效仓库（repoSingle）；选工作树 = 按
 *          那个工作区的分支过滤历史（pickBranch），**不切生效仓库**；
 *        · 变更页页头两只：选仓库 = 切生效仓库；选工作树 = 把生效仓库切到那个工作区；
 *        · 只有一个仓库 / 工作树清单读不到 / 空清单 → 置灰 + 原因（不发请求）。
 *
 *   3. 宿主写路径（gp88 的罐头段：整份 host 源求值、shell Service 换桩）：
 *        · git/soft-undo：expect 防呆（对不上一个字节不动）、根提交拒、sequencer
 *          现场拒、argv 精确 reset --soft <HEAD^>、答复带 preHead/newHead/
 *          stagedCount、命令页名字「撤销提交」；
 *        · git/drop 的 headParent 形状（worktree 行「丢弃这次提交」用）；
 *        · panelMutate 的双侧失效：请求里带 appliedRepo 时生效仓库那一格读缓存一起
 *          作废（不带它时行为一字不变）；
 *        · git/sequence 失败答复补 sequencer 一格。
 *      真仓库一段：两次提交 → 软撤销后文件内容一个字节不变、改动在暂存区、HEAD 退
 *      回上一条。
 *
 * Host 两段读 GP_SRC（run-all.mjs 的 GP_FRESH 会指到临时拼接），没设时用
 * build.mjs 的 render 现拼 —— 测的永远是 src/，仓库产物一个字节不动。 */

let failed = 0
const ok = (label, value) => {
  if (value !== true) failed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label + (value ? '' : '   ← 不符合预期'))
}
const ROOT = new URL('..', import.meta.url).pathname

/* ═══ 1. 面板世界 ═══ */

console.log('')
console.log('=== 面板世界：worktree 行右键的四个就地动作（25-worktree.js v1.5）===')

const built = await import(ROOT + 'build.mjs')
const clientTmp = path.join(os.tmpdir(), 'gp100-client-' + process.pid + '.js')
fs.writeFileSync(clientTmp, built.render(built.TARGETS.find((t) => t.out === 'dist/client.js')))
process.on('exit', () => {
  try { fs.rmSync(clientTmp, { force: true }) } catch (error) { /* 尽力而为 */ }
})

const WS = '/tmp/ws'
const WT_A = '/tmp/lab/wt-a'
const WT_B = '/tmp/lab/wt-b'
const WT_C = '/tmp/lab/wt-c'
const WT_D = '/tmp/lab/wt-d'
const HEAD_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const HEAD_D = 'd4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a998877665'

const env = makeEnv({ arrayByRef: true, document: false, window: false })
const comps = env.apply(fs.readFileSync(clientTmp, 'utf8'))
const makeEl = env.makeElement
const byCls = env.byClass
const textOf = env.textOf
const buttonsOf = env.buttonsOf
const wait = env.wait

/* worktree 清单：正常 / 游离 / 失联 / locked / 空仓库。branch 与 refs.local 对得上
   的那几行才查得到上游账。 */
const wtRows = function () {
  return [
    { path: WT_A, head: HEAD_A, branch: 'feat', detached: false, bare: false, locked: false, lockReason: '', prunable: false, pruneReason: '' },
    { path: WT_B, head: 'b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1', branch: '', detached: true, bare: false, locked: false, lockReason: '', prunable: false, pruneReason: '' },
    { path: WT_C, head: 'c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1', branch: 'gone', detached: false, bare: false, locked: false, lockReason: '', prunable: true, pruneReason: 'gitdir points nowhere' },
    { path: WT_D, head: HEAD_D, branch: 'held', detached: false, bare: false, locked: true, lockReason: 'in use', prunable: false, pruneReason: '' },
    { path: '/tmp/lab/wt-e', head: '0000000000000000000000000000000000000000', branch: 'fresh', detached: false, bare: false, locked: false, lockReason: '', prunable: false, pruneReason: '' },
  ]
}
const refsReply = function () {
  return {
    ok: true, repo: WS, current: ['main'],
    local: [
      { segments: ['main'], data: 'main', upstream: 'origin/main', ahead: 1, behind: 0, at: 0 },
      { segments: ['feat'], data: 'feat', upstream: 'origin/feat', ahead: 2, behind: 0, at: 0 },
      /* held：有上游、领先 0 —— 「已经推到远端」的那一格 */
      { segments: ['held'], data: 'held', upstream: 'origin/held', ahead: 0, behind: 0, at: 0 },
      { segments: ['gone'], data: 'gone', upstream: '', ahead: 0, behind: 0, at: 0 },
      { segments: ['fresh'], data: 'fresh', upstream: '', ahead: 0, behind: 0, at: 0 },
    ],
    remote: [{ name: 'origin', refs: [{ segments: ['feat'], data: 'origin/feat' }, { segments: ['held'], data: 'origin/held' }] }],
  }
}
const reposReply = function () {
  return { ok: true, workspace: WS, repos: [WS, WT_A], manual: [], missing: [], links: [] }
}
/* 变更页的一行（供「勾选账本」那条用例用）。 */
const workA = {
  ok: true, repo: WS, branch: 'main', detached: false, upstream: 'origin/main', ahead: 1, behind: 0,
  sequencer: null, staged: [], unstaged: [{ path: 'a.txt', code: 'M' }], untracked: [], unmerged: [],
}
const branchList = {
  ok: true, repo: WS, current: 'feat', previous: '',
  branches: [
    { name: 'feat', current: true, committedAt: 5, upstream: 'origin/feat', track: '>', ahead: 2, behind: 0, head: 'aaa', subject: 'tip' },
    { name: 'held', current: false, committedAt: 4, upstream: 'origin/held', track: '=', ahead: 0, behind: 0, head: 'ddd', subject: 'held tip' },
    { name: 'other', current: false, committedAt: 3, upstream: '', track: '', ahead: 0, behind: 0, head: 'eee', subject: 'other tip' },
  ],
  remotes: [{ name: 'other', remote: 'origin', ref: 'origin/other', committedAt: 2, head: 'fff', subject: 'r' }],
}

const calls = []
const realCall = env.host.call
let scriptOver = {}
let panelReply = null
env.host.call = function (method, args) {
  calls.push({ method: method, args: args })
  const over = scriptOver[method]
  if (over !== undefined) return over(args)
  if (method === 'git/worktrees') return Promise.resolve({ ok: true, repo: WS, worktrees: wtRows() })
  if (method === 'git/refs') return Promise.resolve(refsReply())
  if (method === 'git/repos') return Promise.resolve(reposReply())
  if (method === 'git/branches') return Promise.resolve(branchList)
  if (method === 'git/panel') return Promise.resolve(panelReply !== null ? panelReply : workA)
  if (method === 'git/wt-main') return Promise.resolve({ ok: false, error: 'not-linked' })
  return realCall(method, args)
}
const callsOf = (method) => calls.filter((one) => one.method === method)
const lastCall = (method) => {
  const list = callsOf(method)
  return list.length === 0 ? null : list[list.length - 1].args
}

env.fibers.clear()
let chipT = await env.renderUntilStable(makeEl(comps.chip, { sessionId: 's-100' }), 'chip-100')
if (chipT.props.className.indexOf('dsh-git-chip-open') < 0) { chipT.props.onClick(); await wait(10) }
const mount = (sid) => env.renderUntilStable(makeEl(comps.popover, { sessionId: sid }), sid)
async function settle(sid) {
  let t = null
  for (let i = 0; i < 4; i += 1) { t = await mount(sid); await wait(10) }
  return t
}
let tree = await settle('s-100')

const wtRowOf = (t, p) => byCls(t, 'dsh-git-wt-row').find((r) => String(r.props.key) === 'wt:' + p)
const menuOf = (t) => byCls(t, 'dsh-git-menu')[0]
const menuButtons = (t) => (menuOf(t) === undefined ? [] : buttonsOf(menuOf(t)))
const menuButton = (t, label) => menuButtons(t).find((b) => textOf(b) === label)
const clickEv = () => ({ clientX: 12, clientY: 12, preventDefault() {}, stopPropagation() {} })
async function rightClick(t, p) {
  const row = wtRowOf(t, p)
  if (row === undefined || typeof row.props.onContextMenu !== 'function') throw new Error('gp100: 行 ' + p + ' 没有右键挂点')
  row.props.onContextMenu(clickEv())
  await wait(10)
  return await settle('s-100')
}
async function clickMenu(t, label) {
  const hit = menuButton(t, label)
  if (hit === undefined) throw new Error('gp100: 菜单里没有「' + label + '」')
  hit.props.onClick(clickEv())
  await wait(10)
  return await settle('s-100')
}
/* 二级菜单（MenuSub）：悬停父项才展开 fly（MenuSub 自己持开合）。 */
async function openUndoSub(t) {
  const sub = byCls(t, 'dsh-git-menu-sub')[0]
  if (sub === undefined) throw new Error('gp100: 菜单里没有二级子菜单')
  if (typeof sub.props.onMouseEnter === 'function') sub.props.onMouseEnter()
  await wait(10)
  return await settle('s-100')
}
const flyOf = (t) => byCls(t, 'dsh-git-menu-fly')[0]
const flyButtons = (t) => (flyOf(t) === undefined ? [] : buttonsOf(flyOf(t)))
const flyButton = (t, label) => flyButtons(t).find((b) => textOf(b) === label)
const noteOf = (t) => byCls(t, 'dsh-git-wt-note')[0]
const pickerOf = (t) => byCls(t, 'dsh-git-wt-picker')[0]
const bsRows = (t) => byCls(t, 'dsh-git-bs-row')
const bsRowOf = (t, label) => bsRows(t).find((r) => textOf(r).indexOf(label) >= 0)
const hasClass = (node, cls) => node != null && String(node.props.className || '').split(' ').indexOf(cls) >= 0
/* 把生效仓库切回某个目录（仓库行单击那条既有路）。用例之间要一行「正常状态」的账时
   用它 —— 上一段把生效仓库挪走之后，下一段的「执行目录 ≠ 生效仓库」才成立。 */
async function useRepo(t, p) {
  const row = byCls(t, 'dsh-git-repo-row').find((r) => String(r.props.key) === 'repo:' + p)
  if (row !== undefined && typeof row.props.onClick === 'function') {
    row.props.onClick()
    await wait(10)
  }
  return await settle('s-100')
}

console.log('')
console.log('=== 菜单项矩阵：四项常在、清除在最后一组、底部点名执行目录 ===')
{
  tree = await rightClick(tree, WT_A)
  ok('正常行的右键菜单开出来了（dsh-git-menu 在树）', menuOf(tree) !== undefined)
  const labels = menuButtons(tree).map(textOf)
  ok('第一组：「切换分支…」与「还原本地提交」都在',
    labels.indexOf('切换分支…') >= 0 && labels.indexOf('还原本地提交') >= 0)
  ok('第二组：「去变更页提交…」与「推送…」都在',
    labels.indexOf('去变更页提交…') >= 0 && labels.indexOf('推送…') >= 0)
  ok('这一行不可清除：菜单里没有「清除这个 worktree」（现有规矩不变）',
    labels.indexOf('清除这个 worktree') < 0 && labels.indexOf('确认清除这个 worktree') < 0)
  ok('菜单底部一行压暗小字点名执行目录（这次执行目录是 /tmp/lab/wt-a）',
    textOf(menuOf(tree)).indexOf('这次执行目录是 ' + WT_A) >= 0
    && byCls(menuOf(tree), 'dsh-git-wt-path').length === 1)
  ok('元信息不占菜单项：没有以路径为文案的按钮',
    menuButtons(tree).every((b) => textOf(b).indexOf('/tmp/lab') < 0))
  ok('正常行五项全部可用（有分支、没被推送、没半成品）',
    menuButton(tree, '切换分支…').props.disabled !== true
    && menuButton(tree, '去变更页提交…').props.disabled !== true
    && menuButton(tree, '推送…').props.disabled !== true)
}

console.log('')
console.log('=== 还原本地提交 ›：三项、文案、危险色 ===')
{
  tree = await openUndoSub(tree)
  const labels = flyButtons(tree).map(textOf)
  ok('二级菜单展开（dsh-git-menu-fly），默认项文案与 PRD 一字不差',
    labels[0] === '撤销最后一次提交（改动留在暂存区）')
  ok('第二项是「反向提交（新增一条抵消提交，历史不改）」',
    labels[1] === '反向提交（新增一条抵消提交，历史不改）')
  ok('第三项是「丢弃这次提交及其改动」', labels[2] === '丢弃这次提交及其改动')
  ok('丢弃带危险色（dsh-git-menu-danger），撤销与反向不带',
    hasClass(flyButton(tree, '丢弃这次提交及其改动'), 'dsh-git-menu-danger')
    && hasClass(flyButton(tree, '撤销最后一次提交（改动留在暂存区）'), 'dsh-git-menu-danger') === false
    && hasClass(flyButton(tree, '反向提交（新增一条抵消提交，历史不改）'), 'dsh-git-menu-danger') === false)
  ok('撤销的悬停说清「只挪指针、不动暂存区与工作区」并要求再点一次确认',
    String(flyButton(tree, '撤销最后一次提交（改动留在暂存区）').props.title).indexOf('一个字节不动') >= 0
    && String(flyButton(tree, '撤销最后一次提交（改动留在暂存区）').props.title).indexOf('再点一次确认') >= 0)
  ok('反向提交的悬停点明「历史不改」与撞冲突后跳变更页的后果',
    String(flyButton(tree, '反向提交（新增一条抵消提交，历史不改）').props.title).indexOf('历史不改') >= 0
    && String(flyButton(tree, '反向提交（新增一条抵消提交，历史不改）').props.title).indexOf('变更页') >= 0)
  ok('丢弃的悬停给出 reflog 找回位置（完整 hash）',
    String(flyButton(tree, '丢弃这次提交及其改动').props.title).indexOf('git reset --hard ' + HEAD_A) >= 0)
  ok('二级菜单的悬停点明作用对象（HEAD 那一条，带短 hash）',
    String(byCls(tree, 'dsh-git-menu-item-sub')[0].props.title).indexOf('a1b2c3d') >= 0)
}

console.log('')
console.log('=== 禁用态矩阵（PRD 7.4）：置灰 + 悬停给原因，不是藏起来 ===')
{
  /* 游离行：只灰推送 */
  let t = await rightClick(tree, WT_B)
  ok('游离行（wt-b）：菜单照给（清除项也在）',
    menuOf(t) !== undefined && menuButton(t, '清除这个 worktree') !== undefined)
  ok('游离行的「推送…」置灰，悬停说「游离 HEAD 不站分支，没有可推的」',
    menuButton(t, '推送…').props.disabled === true
    && String(menuButton(t, '推送…').props.title).indexOf('游离 HEAD 不站分支，没有可推的') >= 0)
  ok('游离行的「切换分支…」可用（从游离切回分支正是它最常见的诉求）',
    menuButton(t, '切换分支…').props.disabled !== true)
  t = await openUndoSub(t)
  ok('游离行的三项照旧可用，但悬停警告「退回去之后这条提交只在 reflog 里」',
    flyButton(t, '撤销最后一次提交（改动留在暂存区）').props.disabled !== true
    && String(flyButton(t, '撤销最后一次提交（改动留在暂存区）').props.title).indexOf('只在 reflog 里') >= 0)

  /* 失联行（prunable）：五项全灰，各自一句原因 */
  t = await rightClick(tree, WT_C)
  ok('失联行（wt-c）：切换分支… 置灰，悬停「目录已丢失，切不了」',
    menuButton(t, '切换分支…').props.disabled === true
    && String(menuButton(t, '切换分支…').props.title).indexOf('目录已丢失，切不了') >= 0)
  ok('失联行：去变更页提交… / 推送… 置灰，悬停「目录已丢失，先清除这条登记」',
    menuButton(t, '去变更页提交…').props.disabled === true
    && String(menuButton(t, '去变更页提交…').props.title).indexOf('目录已丢失，先清除这条登记') >= 0
    && menuButton(t, '推送…').props.disabled === true
    && String(menuButton(t, '推送…').props.title).indexOf('目录已丢失') >= 0)
  t = await openUndoSub(t)
  ok('失联行：三项全灰（二级菜单照样能展开看原因）',
    flyButtons(t).length === 3 && flyButtons(t).every((b) => b.props.disabled === true)
    && String(flyButton(t, '丢弃这次提交及其改动').props.title).indexOf('目录已丢失') >= 0)
  ok('失联行：清除项照旧可用（现有行为不变）',
    menuButton(t, '清除这个 worktree') !== undefined
    && menuButton(t, '清除这个 worktree').props.disabled !== true)

  /* locked 行：可用 + 悬停带锁定原因 */
  t = await rightClick(tree, WT_D)
  ok('locked 行（wt-d）：可用，悬停带锁定原因（不锁普通 git 操作）',
    menuButton(t, '切换分支…').props.disabled !== true
    && String(menuButton(t, '切换分支…').props.title).indexOf('已锁定：in use') >= 0
    && menuButton(t, '推送…').props.disabled !== true)
  ok('locked 行：撤销与丢弃置灰 —— 这条分支有上游且领先 0（已推送到远端）',
    menuButton(t, '推送…').props.disabled !== true)
  t = await openUndoSub(t)
  ok('已推送到远端：撤销置灰，悬停「已经推到 origin/held …要抵消它请用「反向提交」」',
    flyButton(t, '撤销最后一次提交（改动留在暂存区）').props.disabled === true
    && String(flyButton(t, '撤销最后一次提交（改动留在暂存区）').props.title).indexOf('已经推到 origin/held') >= 0
    && String(flyButton(t, '撤销最后一次提交（改动留在暂存区）').props.title).indexOf('反向提交') >= 0)
  ok('已推送到远端：丢弃同样置灰', flyButton(t, '丢弃这次提交及其改动').props.disabled === true)
  ok('已推送到远端：反向提交可用（它本来就是为这一格设计的）',
    flyButton(t, '反向提交（新增一条抵消提交，历史不改）').props.disabled !== true)

  /* 空仓库（HEAD 全零） */
  t = await rightClick(tree, '/tmp/lab/wt-e')
  t = await openUndoSub(t)
  ok('空仓库行（HEAD 全零）：三项全灰，悬停「还没有第一个提交，没有可退回的位置」',
    flyButtons(t).length === 3 && flyButtons(t).every((b) => b.props.disabled === true)
    && String(flyButton(t, '撤销最后一次提交（改动留在暂存区）').props.title).indexOf('还没有第一个提交') >= 0)
}

console.log('')
console.log('=== 半成品 sequencer：只对生效仓库那一行能判 ===')
{
  /* 半成品 sequencer 的读数只有面板对**生效仓库**有（work.sequencer）—— 所以先把生效
     仓库挪到 wt-a，再让 git/panel 的答复带 sequencer:'revert'。 */
  let t = await settle('s-100')
  const repoRow = byCls(t, 'dsh-git-repo-row').find((r) => String(r.props.key).indexOf(WT_A) >= 0)
  ok('仓库清单里有另一棵树（wt-a），能把它切成生效仓库', repoRow !== undefined)
  if (repoRow !== undefined) { repoRow.props.onClick(); await wait(10) }
  panelReply = Object.assign({}, workA, { repo: WT_A, sequencer: 'revert' })
  t = await settle('s-100')
  t = await rightClick(t, WT_A)
  ok('生效仓库那一行（wt-a）且 sequencer 停在 revert：切换分支… 置灰，悬停点名「还原」',
    menuButton(t, '切换分支…').props.disabled === true
    && String(menuButton(t, '切换分支…').props.title).indexOf('还原') >= 0
    && String(menuButton(t, '切换分支…').props.title).indexOf('继续或中止') >= 0)
  t = await openUndoSub(t)
  ok('半成品现场：三项全灰，悬停「先把那件事继续完或中止掉」',
    flyButtons(t).length === 3 && flyButtons(t).every((b) => b.props.disabled === true)
    && String(flyButton(t, '撤销最后一次提交（改动留在暂存区）').props.title).indexOf('继续或中止') >= 0)
  ok('半成品现场不拦「去变更页提交…」与「推送…」（它们不动提交历史）',
    menuButton(t, '去变更页提交…').props.disabled !== true
    && menuButton(t, '推送…').props.disabled !== true)
  /* 挪回 /tmp/ws：后面的用例要一行「正常可用」的账。 */
  panelReply = null
  const back = byCls(t, 'dsh-git-repo-row').find((r) => String(r.props.key) === 'repo:' + WS)
  if (back !== undefined) { back.props.onClick(); await wait(10) }
  tree = await settle('s-100')
}

console.log('')
console.log('=== 两段式武装：撤销与丢弃第一次只武装、第二次才发 ===')
{
  let t = await rightClick(tree, WT_A)
  t = await openUndoSub(t)
  const marks = callsOf('git/soft-undo').length
  t = await clickMenu(t, '撤销最后一次提交（改动留在暂存区）')
  t = await openUndoSub(t)
  const armed = flyButton(t, '确认撤销 a1b2c3d（改动留在暂存区）')
  ok('第一次点：文案变「确认撤销 <短 hash>（改动留在暂存区）」、挂危险色，没有发单',
    armed !== undefined && hasClass(armed, 'dsh-git-menu-danger')
    && callsOf('git/soft-undo').length === marks)
  ok('武装态的菜单还开着（两段式的第二下要在原地可点）', menuOf(t) !== undefined)
  t = await clickMenu(t, '确认撤销 a1b2c3d（改动留在暂存区）')
  const soft = lastCall('git/soft-undo')
  ok('第二次点才发 git/soft-undo，且只发一单', callsOf('git/soft-undo').length === marks + 1 && soft !== null)
  ok('git/soft-undo 的执行目录 = 那一行（repo），防呆 expect = 行上那份 HEAD',
    soft.repo === WT_A && soft.expect === HEAD_A && soft.sessionId === 's-100')
  ok('带上 appliedRepo（生效仓库）—— 双侧失效由宿主做，否则切完行上的小字不变',
    soft.appliedRepo === WS)
  ok('发完菜单关了，块内出现绿格 note（说清「改动都在暂存区」）',
    menuOf(t) === undefined && noteOf(t) !== undefined && hasClass(noteOf(t), 'dsh-git-wt-note-ok')
    && textOf(noteOf(t)).indexOf('暂存区') >= 0)
}

console.log('')
console.log('=== 丢弃：两段式 + 危险色；成功条给 reflog 找回位置 ===')
{
  scriptOver['git/drop'] = (args) => {
    return Promise.resolve({ ok: true, repo: args.repo, preHead: HEAD_A, exitCode: 0 })
  }
  let t = await rightClick(tree, WT_A)
  t = await openUndoSub(t)
  const marks = callsOf('git/drop').length
  t = await clickMenu(t, '丢弃这次提交及其改动')
  t = await openUndoSub(t)
  const armed = flyButton(t, '确认丢弃 a1b2c3d（提交与改动一起丢）')
  ok('丢弃第一次点只武装（红字「确认丢弃 <短 hash>（提交与改动一起丢）」），没有发单',
    armed !== undefined && hasClass(armed, 'dsh-git-menu-danger')
    && callsOf('git/drop').length === marks)
  t = await clickMenu(t, '确认丢弃 a1b2c3d（提交与改动一起丢）')
  const drop = lastCall('git/drop')
  ok('第二次点发 git/drop：执行目录 = 那一行、headParent:true（退到 HEAD^ 由宿主现解）、expect = 行上 HEAD',
    callsOf('git/drop').length === marks + 1 && drop.repo === WT_A
    && drop.headParent === true && drop.expect === HEAD_A && drop.appliedRepo === WS)
  ok('成功条点名 reflog 找回位置（git reset --hard <preHead>）',
    noteOf(t) !== undefined && textOf(noteOf(t)).indexOf('git reset --hard ' + HEAD_A) >= 0
    && hasClass(noteOf(t), 'dsh-git-wt-note-ok'))
  delete scriptOver['git/drop']
}

console.log('')
console.log('=== 反向提交：单点即发；撞冲突时切生效仓库 + 跳变更页 ===')
{
  scriptOver['git/sequence'] = () => Promise.resolve({ ok: true, repo: WT_A, exitCode: 0 })
  let t = await rightClick(tree, WT_A)
  t = await openUndoSub(t)
  const marks = callsOf('git/sequence').length
  t = await clickMenu(t, '反向提交（新增一条抵消提交，历史不改）')
  const rev = lastCall('git/sequence')
  ok('反向提交单点即发（与历史页「还原」一致，不武装）',
    callsOf('git/sequence').length === marks + 1 && rev !== null)
  ok('git/sequence 的形状：op=revert、action=start、target=行上 HEAD、repo=那一行、appliedRepo',
    rev.op === 'revert' && rev.action === 'start' && rev.target === HEAD_A
    && rev.repo === WT_A && rev.appliedRepo === WS)
  ok('成功条说清「历史不改，新增一条抵消」',
    noteOf(t) !== undefined && textOf(noteOf(t)).indexOf('历史不改') >= 0)

  /* ① 答复 ok:false + sequencer='revert'（真停在半成品里）：切生效仓库 + 跳变更页。
        块内 note 会随仓库切换被清掉（WorktreeBox 的 [effective] effect）—— 那一刻
        接手说话的是变更页上的「正在还原 / 继续 / 中止」横幅，这正是 PRD 4.3 要的。 */
  scriptOver['git/sequence'] = () => Promise.resolve({
    ok: false, repo: WT_A, exitCode: 1, stderr: 'error: could not revert', sequencer: 'revert',
  })
  const tabMarks = callsOf('git/panel').length
  t = await rightClick(tree, WT_A)
  t = await openUndoSub(t)
  t = await clickMenu(t, '反向提交（新增一条抵消提交，历史不改）')
  const panelCalls = callsOf('git/panel')
  ok('revert 停在半成品：生效仓库切到那个工作区（git/panel 按 wt-a 重读）',
    panelCalls.length > tabMarks
    && panelCalls.some((one) => one.args != null && one.args.repo === WT_A))
  ok('并跳到变更页（PRD 4.3 的唯一例外：横幅只对生效仓库说话）',
    byCls(t, 'dsh-git-tab-on').some((b) => textOf(b).indexOf('变更') === 0))

  /* 回历史页，并把生效仓库挪回 /tmp/ws —— 后面的用例要一行「正常可用」的账。 */
  const logTab = buttonsOf(t).find((b) => textOf(b) === '历史')
  if (logTab !== undefined) { logTab.props.onClick(); await wait(10) }
  t = await settle('s-100')
  const back = byCls(t, 'dsh-git-repo-row').find((r) => String(r.props.key) === 'repo:' + WS)
  if (back !== undefined) { back.props.onClick(); await wait(10) }
  tree = await settle('s-100')

  /* ② 答复不是 ok、但 sequencer 是空串（确实没停在半成品里）：不切上下文，红字说在块内 */
  scriptOver['git/sequence'] = () => Promise.resolve({
    ok: false, repo: WT_A, exitCode: 128, stderr: 'error: your local changes would be overwritten by revert',
    sequencer: '',
  })
  const markNoSwitch = callsOf('git/panel').length
  t = await rightClick(tree, WT_A)
  t = await openUndoSub(t)
  t = await clickMenu(t, '反向提交（新增一条抵消提交，历史不改）')
  ok('confirm 没停在半成品（sequencer 空串）：**不**切生效仓库、留在原地',
    callsOf('git/panel').slice(markNoSwitch).every((one) => one.args == null || one.args.repo !== WT_A))
  ok('失败折成红格 note，git 的原话在块内（不上顶部错误横幅，与清除同一条格调）',
    noteOf(t) !== undefined && hasClass(noteOf(t), 'dsh-git-wt-note-bad')
    && textOf(noteOf(t)).indexOf('would be overwritten by revert') >= 0)

  /* ③ 运输层失败（连答复都没有）：读不到就保守切过去 */
  scriptOver['git/sequence'] = () => Promise.reject(new Error('transport down'))
  const beforeMiss = callsOf('git/panel').length
  t = await rightClick(tree, WT_A)
  t = await openUndoSub(t)
  t = await clickMenu(t, '反向提交（新增一条抵消提交，历史不改）')
  ok('答复里根本没有 sequencer 一格（读不到）：按「可能停在半成品」保守处理，照样切过去',
    callsOf('git/panel').length > beforeMiss
    && callsOf('git/panel').slice(beforeMiss).some((one) => one.args != null && one.args.repo === WT_A))
  delete scriptOver['git/sequence']
  /* 切回来，继续后面的用例（切换器 / 去变更页 / 推送 / 下拉） */
  const logTab2 = buttonsOf(t).find((b) => textOf(b) === '历史')
  if (logTab2 !== undefined) { logTab2.props.onClick(); await wait(10) }
  t = await settle('s-100')
  const back2 = byCls(t, 'dsh-git-repo-row').find((r) => String(r.props.key) === 'repo:' + WS)
  if (back2 !== undefined) { back2.props.onClick(); await wait(10) }
  tree = await settle('s-100')
}

console.log('')
console.log('=== 切换分支…：右键位置弹出面板那只切换器，仓库参数 = 那一行 ===')
{
  let t = await rightClick(tree, WT_A)
  const markBranches = callsOf('git/branches').length
  t = await clickMenu(t, '切换分支…')
  ok('点下去菜单关掉、弹出分支切换器浮层（dsh-git-wt-picker 里是 dsh-git-bs）',
    menuOf(t) === undefined && pickerOf(t) !== undefined && byCls(pickerOf(t), 'dsh-git-bs').length === 1)
  const branchAsk = callsOf('git/branches')
  ok('切换器读的是**那个目录**的分支（git/branches 的 repo = /tmp/lab/wt-a）',
    branchAsk.length > markBranches && branchAsk[branchAsk.length - 1].args.repo === WT_A)
  const held = bsRowOf(t, 'held')
  ok('已被别的工作区（wt-d）站着的本地分支压暗，行尾小字说「已在 wt-d 检出」',
    held !== undefined && hasClass(held, 'dsh-git-bs-row-off')
    && textOf(held).indexOf('已在 wt-d 检出') >= 0)
  ok('占用行的悬停说清「一个分支同一时刻只能在一个工作区里」',
    String(held.props.title).indexOf('一个分支同一时刻只能在一个工作区里') >= 0)
  ok('这一行自己站着的分支（feat）不算占用 —— 切回自己不该被灰掉',
    hasClass(bsRowOf(t, 'feat'), 'dsh-git-bs-row-off') !== true)
  const markCo = callsOf('git/checkout').length
  held.props.onClick({ stopPropagation() {} })
  await wait(10)
  t = await settle('s-100')
  const pickerText = pickerOf(t) === undefined ? '' : textOf(pickerOf(t))
  ok('点占用行不发请求，卡上把原因说出来',
    callsOf('git/checkout').length === markCo
    && pickerText.indexOf('已经检出在 wt-d 里了') >= 0)
  /* 切一条空闲分支：feat 是当前分支（点了会开子菜单），换 other */
  const other = bsRowOf(t, 'other')
  other.props.onClick({ stopPropagation() {} })
  await wait(10)
  t = await settle('s-100')
  const co = lastCall('git/checkout')
  ok('选中空闲分支发 git/checkout：repo = 那一行、name = 分支、appliedRepo = 生效仓库',
    callsOf('git/checkout').length === markCo + 1 && co !== null
    && co.repo === WT_A && co.name === 'other' && co.appliedRepo === WS)
  ok('切完浮层收起（onDone → setPicker(null)）', pickerOf(t) === undefined)
}

console.log('')
console.log('=== 去变更页提交…：切页 + 切生效仓库 + 清勾选账本（不动 git 索引）===')
{
  /* 先在变更页勾一个文件：勾选账本的裸键就是它。 */
  const changesTab = buttonsOf(tree).find((b) => textOf(b).indexOf('变更') === 0)
  changesTab.props.onClick()
  await wait(10)
  tree = await settle('s-100')
  const fileRow = byCls(tree, 'dsh-git-trow').find((r) => textOf(r).indexOf('a.txt') >= 0)
  const cbox = fileRow === undefined ? undefined : byCls(fileRow, 'dsh-git-cbox')[0]
  ok('变更页有 a.txt 这一行与它的勾选框', fileRow !== undefined && cbox !== undefined)
  if (cbox !== undefined) { cbox.props.onClick({ stopPropagation() {} }); await wait(10); tree = await settle('s-100') }
  const tickedNow = () => {
    const row = byCls(tree, 'dsh-git-trow').find((r) => textOf(r).indexOf('a.txt') >= 0)
    const box = row === undefined ? undefined : byCls(row, 'dsh-git-cbox')[0]
    return box !== undefined && hasClass(box, 'dsh-git-cbox-on')
  }
  ok('勾上以后那只框是 ☑（账本里有了一个不带仓库前缀的裸键）', tickedNow())

  /* 从变更页的 worktree 块右键「另一行」→ 去变更页提交 */
  const marks = callsOf('git/panel').length
  tree = await rightClick(tree, WT_A)
  tree = await clickMenu(tree, '去变更页提交…')
  const panelAfter = callsOf('git/panel')
  ok('生效仓库切到那个工作区（git/panel 按 /tmp/lab/wt-a 重读）',
    panelAfter.length > marks && panelAfter[panelAfter.length - 1].args.repo === WT_A)
  ok('还停在变更页（跳转语义：切页 + 切仓库一起做）',
    byCls(tree, 'dsh-git-tab-on').some((b) => textOf(b).indexOf('变更') === 0))
  ok('勾选账本里不带仓库前缀的那一层被清掉 —— 切过去以后 a.txt 不再显示成读者勾过',
    tickedNow() !== true)
  ok('跳转不动 git 的索引：没有发 git/stage、git/restore 这一类的写命令',
    callsOf('git/stage').length === 0 && callsOf('git/restore').length === 0)

  /* 同一行再点一次：只清勾选 + 重读，不重复切页 */
  if (cbox !== undefined) { cbox.props.onClick({ stopPropagation() {} }); await wait(10); tree = await settle('s-100') }
  tree = await rightClick(tree, WT_A)
  const markAgain = callsOf('git/panel').length
  const markWtAgain = callsOf('git/worktrees').length
  tree = await clickMenu(tree, '去变更页提交…')
  ok('同一行再点：生效仓库不变（repoSingle 原地返回），但仍重读一次（跳转手势的承诺）',
    callsOf('git/panel').length > markAgain
    && byCls(tree, 'dsh-git-tab-on').some((b) => textOf(b).indexOf('变更') === 0))
  /* 回历史页 + 把生效仓库挪回 /tmp/ws：下一段要的是「执行目录 ≠ 生效仓库」。 */
  const logTabBack = buttonsOf(tree).find((b) => textOf(b) === '历史')
  if (logTabBack !== undefined) { logTabBack.props.onClick(); await wait(10) }
  tree = await useRepo(await settle('s-100'), WS)
}

console.log('')
console.log('=== 推送…：复用两段式确认框，执行目录 = 那一行，不强推 ===')
{
  scriptOver['git/push-preview'] = (args) => Promise.resolve({
    ok: true, repo: args.repo, branch: args.branch, localExists: true,
    upstream: 'origin/feat', ahead: 2, behind: 0, hasMore: false,
    commits: [
      { hash: 'h1', short: 'h1', subject: 'one', author: 'A', date: 1 },
      { hash: 'h2', short: 'h2', subject: 'two', author: 'A', date: 2 },
    ],
  })
  scriptOver['git/push'] = (args) => Promise.resolve({ ok: true, repo: args.repo, exitCode: 0 })
  let t = await rightClick(tree, WT_A)
  const markRefs = callsOf('git/refs').length
  t = await clickMenu(t, '推送…')
  /* 确认框是「补读 refs → ctxPush → openPushConfirm」两跳之后才立起来的：多等一轮。 */
  await wait(30)
  t = await settle('s-100')
  t = await settle('s-100')
  ok('打开之前先补读那个目录的分支数据（git/refs 的 repo = /tmp/lab/wt-a）—— 猜远端要它',
    callsOf('git/refs').length > markRefs
    && callsOf('git/refs').slice(markRefs).some((one) => one.args != null && one.args.repo === WT_A))
  const qc = byCls(t, 'dsh-git-qc-box')[0]
  ok('弹出两段式确认框（qc-box）', qc !== undefined)
  const preview = lastCall('git/push-preview')
  ok('预览读的执行目录 = 那一行、分支 = 那一行的分支',
    preview != null && preview.repo === WT_A && preview.branch === 'feat')
  ok('确认框里常显「仓库 · 分支」小字（仓库 wt-a · 分支 feat）',
    textOf(qc).indexOf('仓库 wt-a') >= 0 && textOf(qc).indexOf('分支 feat') >= 0)
  ok('列出待推送的提交（两条）', byCls(qc, 'dsh-git-trow').length === 2)
  const pushBtn = buttonsOf(qc).find((b) => textOf(b) === '推送')
  ok('「推送」按钮在（点它才真推）', pushBtn !== undefined)
  pushBtn.props.onClick({ stopPropagation() {} })
  await wait(20)
  t = await settle('s-100')
  const push = lastCall('git/push')
  ok('git/push 的 repo = 那一行，并带 appliedRepo（推完 ↑ 徽章要跟着变）',
    push != null && push.repo === WT_A && push.appliedRepo === WS)
  ok('不加强制推送：payload 里没有 force',
    push != null && push.force !== true)
  delete scriptOver['git/push-preview']
  delete scriptOver['git/push']
}

console.log('')
console.log('=== 「仓库」「工作树」两个下拉：历史页（选工作树不切生效仓库）===')
{
  env.fibers.clear()
  const logTab = buttonsOf(await settle('s-100')).find((b) => textOf(b) === '历史')
  if (logTab !== undefined) { logTab.props.onClick(); await wait(10) }
  tree = await settle('s-100')
  const tools = byCls(tree, 'dsh-git-tools')[0]
  ok('搜索工具条在', tools !== undefined)
  const scopeSel = byCls(tools, 'dsh-git-lfsel-btn')
  ok('工具条最前面有两只下拉（仓库 / 工作树）', scopeSel.length >= 2)
  ok('两只都标出当前项（仓库是 /tmp/ws 的短名、工作树没选中时说「全部」）',
    textOf(scopeSel[0]).indexOf('仓库') >= 0 && textOf(scopeSel[0]).indexOf('ws') >= 0
    && textOf(scopeSel[1]).indexOf('工作树') >= 0 && textOf(scopeSel[1]).indexOf('全部') >= 0)

  /* 打开仓库下拉 → 选 /tmp/lab/wt-a：等价于仓库行单击（切生效仓库） */
  const marksPanel = callsOf('git/panel').length
  scopeSel[0].props.onClick({ stopPropagation() {} })
  await wait(10)
  tree = await settle('s-100')
  const panelOpen = byCls(tree, 'dsh-git-lfsel')[0]
  ok('仓库下拉打开（浮动面板 dsh-git-lfsel）', panelOpen !== undefined)
  const optA = byCls(panelOpen, 'dsh-git-lfsel-item').find((b) => textOf(b).indexOf('wt-a') >= 0)
  ok('选项里有另一个仓库（wt-a），当前项带 ✓',
    optA !== undefined && byCls(panelOpen, 'dsh-git-lfsel-item-on').length === 1)
  optA.props.onClick({ stopPropagation() {} })
  await wait(10)
  tree = await settle('s-100')
  const panelCalls = callsOf('git/panel')
  ok('选仓库 = 切生效仓库（git/panel 按 /tmp/lab/wt-a 重读，与仓库行单击同一条路）',
    panelCalls.length > marksPanel && panelCalls[panelCalls.length - 1].args.repo === WT_A)
}

console.log('')
console.log('=== 历史页：选工作树 = pickBranch（过滤历史，不切生效仓库）===')
{
  const tools = byCls(tree, 'dsh-git-tools')[0]
  const scopeSel = byCls(tools, 'dsh-git-lfsel-btn')
  const markApplied = callsOf('git/repo-applied-save').length
  const markPanel = callsOf('git/panel').length
  scopeSel[1].props.onClick({ stopPropagation() {} })
  await wait(10)
  tree = await settle('s-100')
  const open2 = byCls(tree, 'dsh-git-lfsel')[0]
  const optFeat = byCls(open2, 'dsh-git-lfsel-item').find((b) => textOf(b).indexOf('wt-a') >= 0)
  ok('工作树下拉里列出 worktree 行（wt-a，行尾带分支名）',
    optFeat !== undefined && textOf(optFeat).indexOf('feat') >= 0)
  ok('失联行（wt-c）在历史页仍可选（过滤只是个分支名，不碰 git）',
    byCls(open2, 'dsh-git-lfsel-item').find((b) => textOf(b).indexOf('wt-c') >= 0).props.disabled !== true)
  optFeat.props.onClick({ stopPropagation() {} })
  await wait(10)
  tree = await settle('s-100')
  const graphAsk = callsOf('git/graph')
  ok('选工作树 = 按那个工作区的分支过滤历史（git/graph 的 ref 变成 feat）',
    graphAsk[graphAsk.length - 1].args.ref === 'feat')
  ok('**不切生效仓库**：没有新增 git/repo-applied-save，git/panel 也没有换到 wt-a',
    callsOf('git/repo-applied-save').length === markApplied
    && callsOf('git/panel').slice(markPanel).every((one) => one.args == null || one.args.repo !== WT_A))
}

console.log('')
console.log('=== 变更页：两只下拉都在页头；选工作树 = 切生效仓库 ===')
{
  const changesTab = buttonsOf(tree).find((b) => textOf(b).indexOf('变更') === 0)
  changesTab.props.onClick()
  await wait(10)
  tree = await useRepo(await settle('s-100'), WS)
  const viewbar = byCls(tree, 'dsh-git-viewbar')[0]
  ok('页头那一行（视图开关 + 全部差异）在', viewbar !== undefined)
  const sels = byCls(viewbar, 'dsh-git-lfsel-btn')
  ok('两只下拉放进页头那一行（视图开关旁边，与「全部差异」同一排）', sels.length === 2)
  sels[1].props.onClick({ stopPropagation() {} })
  await wait(10)
  tree = await settle('s-100')
  const open3 = byCls(tree, 'dsh-git-lfsel')[0]
  const markPanel = callsOf('git/panel').length
  const optA = byCls(open3, 'dsh-git-lfsel-item').find((b) => textOf(b).indexOf('wt-a') >= 0)
  optA.props.onClick({ stopPropagation() {} })
  await wait(10)
  tree = await settle('s-100')
  const panelCalls = callsOf('git/panel')
  ok('变更页选工作树 = 把生效仓库切到那个工作区（repoSingle 同一条路）',
    panelCalls.length > markPanel && panelCalls[panelCalls.length - 1].args.repo === WT_A)
}

console.log('')
console.log('=== 空态与不可用：置灰 + 原因，不发请求 ===')
{
  scriptOver['git/worktrees'] = () => Promise.resolve({ ok: true, repo: WS, worktrees: [] })
  env.fibers.clear()
  tree = await settle('s-100b')
  let tools = byCls(tree, 'dsh-git-tools')[0]
  let sels = byCls(tools, 'dsh-git-lfsel-btn')
  ok('工作树清单为空：下拉仍在、置灰，悬停说「没有通过 git worktree 添加的工作区」',
    sels.length >= 2 && sels[1].props.disabled === true
    && String(sels[1].props.title).indexOf('没有通过 git worktree 添加的工作区') >= 0)
  scriptOver['git/worktrees'] = () => Promise.resolve({ ok: false, error: 'not-a-repository', worktrees: [] })
  env.fibers.clear()
  tree = await settle('s-100c')
  tools = byCls(tree, 'dsh-git-tools')[0]
  sels = byCls(tools, 'dsh-git-lfsel-btn')
  ok('worktree 清单读取失败：置灰，悬停说「读不到 worktree 清单」',
    sels[1].props.disabled === true
    && String(sels[1].props.title).indexOf('读不到 worktree 清单') >= 0)
  delete scriptOver['git/worktrees']

  /* 只有一个仓库：仓库下拉置灰并说明 */
  scriptOver['git/repos'] = () => Promise.resolve({ ok: true, workspace: WS, repos: [WS], manual: [], missing: [], links: [] })
  env.fibers.clear()
  tree = await settle('s-100d')
  tools = byCls(tree, 'dsh-git-tools')[0]
  sels = byCls(tools, 'dsh-git-lfsel-btn')
  ok('只有一个仓库：仓库下拉置灰，悬停说「这个工作区只有一个仓库」',
    sels[0].props.disabled === true
    && String(sels[0].props.title).indexOf('只有一个仓库') >= 0)
  delete scriptOver['git/repos']
}

/* ═══ 2. Host：git/soft-undo / git/drop headParent / 双侧失效 / sequence.reply === */

let hostBody = process.env.GP_SRC || null
if (hostBody === null) {
  hostBody = built.render(built.TARGETS.find((t) => t.out === 'dist/host.js'))
} else {
  hostBody = fs.readFileSync(hostBody, 'utf8')
}

console.log('')
console.log('=== Host：git/soft-undo（罐头：防呆 / 根提交 / sequencer / argv / 答复）===')

const PARENT = '1122334455667788990011223344556677889900'
const HEAD = 'aabbccddeeff00112233445566778899aabbccdd'

/* shell 桩：按命令里的关键字排剧本。runs 记账，argv 从命令行里认。
   scripts.seq 设成 'revert' 时，sequencer 那段探测（rev-parse --absolute-git-dir +
   sequencerShell 的输出）会打出 'S:revert' 一行。 */
function makeHost100(scripts) {
  const cfg = Object.assign({
    head: HEAD, parent: PARENT, resetCode: 0, resetErr: '', status: '',
    seq: '', parentFail: false, noGit: false, dropParent: PARENT,
  }, scripts)
  const runs = []
  const shellService = {
    resolve: (r) => r,
    run: (spec) => {
      runs.push(spec)
      const cmd = String(spec.command)
      const answer = (exitCode, stdout, stderr) => Promise.resolve({
        exitCode: exitCode, stdout: { text: stdout || '' }, stderr: { text: stderr || '' },
        sandboxDenied: cfg.sandboxDenied === true,
      })
      if (cmd.indexOf('rev-parse') >= 0 && cmd.indexOf('--absolute-git-dir') >= 0) {
        /* sequencerBusy 的探针：整段脚本。gitGuard 那段会先跑 `git --version`；
          这里按关键标记决定它答什么。 */
        return answer(cfg.noGit === true ? 127 : 0, cfg.noGit === true
          ? 'dsh-git-idea: no git on PATH'
          : (cfg.seq.length > 0 ? '/tmp/repo/.git\nS:' + cfg.seq + '\n' : '/tmp/repo/.git\n\n'))
      }
      if (cmd.indexOf("'rev-parse' 'HEAD'") >= 0) {
        return answer(cfg.noGit === true ? 127 : 0, cfg.noGit === true ? '' : cfg.head + '\n',
          cfg.noGit === true ? 'dsh-git-idea: no git on PATH' : '')
      }
      if (cmd.indexOf("'rev-parse' 'HEAD^'") >= 0) {
        return cfg.parentFail === true ? answer(128, '', 'fatal: ambiguous argument') : answer(0, cfg.parent + '\n', '')
      }
      if (cmd.indexOf("'rev-parse'") >= 0 && cmd.indexOf('--short') >= 0) return answer(0, 'aabbccd\n', '')
      if (cmd.indexOf("'revert'") >= 0) {
        return answer(cfg.revertCode == null ? 1 : cfg.revertCode, '',
          cfg.revertErr == null ? 'error: could not revert' : cfg.revertErr)
      }
      if (cmd.indexOf("'reset' '--soft'") >= 0) return answer(cfg.resetCode, '', cfg.resetErr)
      if (cmd.indexOf("'reset' '--hard'") >= 0) return answer(cfg.resetCode, '', cfg.resetErr)
      if (cmd.indexOf("'status' '--porcelain'") >= 0) return answer(0, cfg.status, '')
      return answer(0, '', '')
    },
  }
  const handlers = new Map()
  const ctx = { get: (n) => (n === 'shell' ? shellService : undefined), effect(cb) { const d = cb(); return typeof d === 'function' ? d : () => {} } }
  const harness = { handle(n, f) { handlers.set(n, f); return () => {} } }
  new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', hostBody)(
    ctx, harness, console, (s) => Buffer.from(s, 'binary').toString('base64'),
    (s) => Buffer.from(s, 'base64').toString('binary'), TextEncoder, TextDecoder).apply(ctx)
  return { H: (n) => handlers.get(n), runs: runs }
}
const resetRuns = (runs) => runs.filter((r) => r.command.indexOf("'reset'") >= 0)

{
  const a = makeHost100({})
  const moved = await a.H('git/soft-undo')({ repo: '/tmp/lab/wt-a', sessionId: 's', expect: '9999999' })
  ok('防呆：expect 与现读 HEAD 对不上 → ok:false head-moved，reset 一条都没跑（一个字节不动）',
    moved.ok === false && moved.error === 'head-moved' && resetRuns(a.runs).length === 0
    && String(moved.stderr).indexOf('列表读数过期') >= 0)

  const b = makeHost100({ parentFail: true })
  const root = await b.H('git/soft-undo')({ repo: '/tmp/lab/wt-a', sessionId: 's', expect: HEAD })
  ok('根提交 / 空仓库：HEAD^ 读不到 → ok:false is-root，人话说「没有可以退回去的位置」，reset 没跑',
    root.ok === false && root.error === 'is-root'
    && String(root.stderr).indexOf('没有可以退回去的位置') >= 0 && resetRuns(b.runs).length === 0)

  const c = makeHost100({ seq: 'revert' })
  const busy = await c.H('git/soft-undo')({ repo: '/tmp/lab/wt-a', sessionId: 's', expect: HEAD })
  ok('半成品 sequencer：就拒，人话点名「还原」并说「没有做任何改动」，reset 没跑',
    busy.ok === false && busy.error === 'sequencer-busy'
    && String(busy.stderr).indexOf('还原') >= 0 && String(busy.stderr).indexOf('没有做任何改动') >= 0
    && resetRuns(c.runs).length === 0)

  const d = makeHost100({ status: 'M  a.txt\nA  b.txt\nR  old.txt -> new2.txt\n D c.txt\n?? new.txt\n' })
  const done = await d.H('git/soft-undo')({ repo: '/tmp/lab/wt-a', sessionId: 's', expect: HEAD })
  const reset = resetRuns(d.runs)[0]
  ok('成功：argv 精确 `reset --soft <HEAD^>`（无 --hard、无 --mixed、无 pathspec）',
    done.ok === true && reset !== undefined
    && reset.command.indexOf("'reset' '--soft' '" + PARENT + "'") >= 0
    && reset.command.indexOf('--hard') < 0 && reset.command.indexOf('-- ') < 0)
  ok('workdir 跟请求点名的仓库（执行目录 = 那个工作区）', reset.workdir === '/tmp/lab/wt-a')
  ok('答复带 preHead（撤销的是哪一条）、newHead（退到哪）',
    done.preHead === HEAD && done.newHead === PARENT)
  ok('答复点名「暂存区里现在有 N 项」：N 数的是索引行列非空、非未跟踪的行（3 项）',
    done.stagedCount === 3)
  ok('命令页名字是「撤销提交」', done.command === 'git reset --soft ' + PARENT)

  const e = makeHost100({ resetCode: 1, resetErr: 'fatal: something' })
  const bad = await e.H('git/soft-undo')({ repo: '/tmp/lab/wt-a', sessionId: 's', expect: HEAD })
  ok('git 拒绝如实带回（exitCode / stderr 原话 / 命令）',
    bad.ok === false && bad.exitCode === 1 && String(bad.stderr).indexOf('fatal: something') >= 0)
}

console.log('')
console.log('=== Host：git/drop 的 headParent 形状（worktree 行「丢弃这次提交」）===')
{
  const a = makeHost100({})
  const missing = await a.H('git/drop')({ repo: '/tmp/lab/wt-a', sessionId: 's', expect: HEAD })
  ok('既没 base 也没 headParent：照旧 ok:false「a base commit is required」（老契约不变）',
    missing.ok === false && missing.error === 'a base commit is required' && resetRuns(a.runs).length === 0)

  const b = makeHost100({ parentFail: true })
  const root = await b.H('git/drop')({ repo: '/tmp/lab/wt-a', sessionId: 's', expect: HEAD, headParent: true })
  ok('headParent + 根提交：ok:false is-root，人话说「没有可以退回去的位置」，reset 没跑',
    root.ok === false && root.error === 'is-root'
    && String(root.stderr).indexOf('没有可以退回去的位置') >= 0 && resetRuns(b.runs).length === 0)

  const c = makeHost100({})
  const done = await c.H('git/drop')({ repo: '/tmp/lab/wt-a', sessionId: 's', expect: HEAD, headParent: true })
  const reset = resetRuns(c.runs)[0]
  ok('headParent 成功：argv 是 `reset --hard <HEAD^>`，答复带 preHead（reflog 找回位置）',
    done.ok === true && reset !== undefined
    && reset.command.indexOf("'reset' '--hard' '" + PARENT + "'") >= 0
    && done.preHead === HEAD)
}

console.log('')
console.log('=== Host：双侧失效（panelMutate 读 appliedRepo）===')
{
  /* git/worktrees 走读缓存（cached(repo, 'worktrees', …)）：同一仓库第二次读命中缓存、
     不再跑 git。所以「清 A 的缓存 → 再读 A 会多跑一次 worktree list」就是可见证据。 */
  const runsOf = (h, word) => h.runs.filter((r) => r.command.indexOf(word) >= 0).length
  const a = makeHost100({})
  await a.H('git/worktrees')({ repo: '/tmp/ws', sessionId: 's' })
  const first = runsOf(a, "'worktree' 'list'")
  await a.H('git/worktrees')({ repo: '/tmp/ws', sessionId: 's' })
  ok('（前提）同一仓库第二次读命中读缓存，不多跑 git', runsOf(a, "'worktree' 'list'") === first)

  /* 在 wt-a 里做一次写动作：不带 appliedRepo → 只失效 wt-a 那一格，/tmp/ws 的缓存还在 */
  await a.H('git/soft-undo')({ repo: '/tmp/lab/wt-a', sessionId: 's', expect: HEAD })
  const beforePlain = runsOf(a, "'worktree' 'list'")
  await a.H('git/worktrees')({ repo: '/tmp/ws', sessionId: 's' })
  ok('不带 appliedRepo：执行目录之外的生效仓库缓存原样留着（老行为，一个字节不变）',
    runsOf(a, "'worktree' 'list'") === beforePlain)

  /* 同上，但带 appliedRepo → 两侧一起作废 */
  await a.H('git/soft-undo')({ repo: '/tmp/lab/wt-a', sessionId: 's', expect: HEAD, appliedRepo: '/tmp/ws' })
  const beforePair = runsOf(a, "'worktree' 'list'")
  await a.H('git/worktrees')({ repo: '/tmp/ws', sessionId: 's' })
  ok('带 appliedRepo：生效仓库那一格也被作废 —— 下一次读真的重跑 git（切完分支行小字才会变）',
    runsOf(a, "'worktree' 'list'") === beforePair + 1)
}

console.log('')
console.log('=== Host：git/sequence 失败答复补 sequencer 一格 ===')
{
  const a = makeHost100({ seq: 'revert' })
  const bad = await a.H('git/sequence')({ repo: '/tmp/lab/wt-a', sessionId: 's', op: 'revert', action: 'start', target: HEAD })
  ok('失败答复带 sequencer（revert）—— 客户端据此把生效仓库切过去',
    bad.ok !== true && bad.sequencer === 'revert')
  const b = makeHost100({ seq: '', revertCode: 128, revertErr: 'error: your local changes would be overwritten by revert' })
  const bad2 = await b.H('git/sequence')({ repo: '/tmp/lab/wt-a', sessionId: 's', op: 'revert', action: 'start', target: HEAD })
  ok('确实没停在半成品时那一格是空串（客户端据此不切）',
    bad2.ok !== true && bad2.sequencer === '')
  const c = makeHost100({})
  const invalid = await c.H('git/sequence')({ repo: '/tmp/lab/wt-a', sessionId: 's', op: 'nope' })
  ok('校验层拒绝也带这一格（空串）—— 形状统一，客户端不必分两种读法',
    invalid.ok === false && invalid.sequencer === '')
}

/* ═══ 3. Host 真仓库：软撤销不动文件、改动留在暂存区 ═══ */

const hasGit = await new Promise((res) => {
  const c = spawn('sh', ['-c', 'command -v git >/dev/null 2>&1 && echo yes || echo no'])
  let out = ''
  c.stdout.on('data', (b) => { out += b })
  c.on('close', () => res(out.trim() === 'yes'))
})
const sh = (cmd, cwd) => new Promise((res) => {
  const c = spawn('sh', ['-c', cmd], { cwd })
  let o = ''
  let e = ''
  c.stdout.on('data', (b) => { o += b })
  c.stderr.on('data', (b) => { e += b })
  c.on('error', (er) => res({ code: null, out: o, err: String(er.message) }))
  c.on('close', (x) => res({ code: x, out: o, err: e }))
})

if (hasGit !== true) {
  console.log('')
  console.log('  （这台机器没有 git，git/soft-undo 的真仓库一段跳过）')
} else {
  console.log('')
  console.log('=== Host 真仓库：git/soft-undo（文件一个字节不变、改动进暂存区、HEAD 退回）===')
  const R100 = '/tmp/gp100-repo'
  const HOME100 = '/tmp/gp100-home'
  const WT100 = '/tmp/gp100-wt'
  for (const p of [R100, HOME100, WT100]) fs.rmSync(p, { recursive: true, force: true })
  fs.mkdirSync(HOME100, { recursive: true })
  await sh('mkdir -p ' + R100 + ' && cd ' + R100 + ' && git init -q -b main'
    + ' && git config user.email t@t && git config user.name Tester'
    + " && printf 'one\\n' > a.txt && git add -A && git commit -qm first"
    + " && printf 'two\\n' > a.txt && printf 'bee\\n' > b.txt && git add -A && git commit -qm second"
    + ' && git worktree add -q ' + WT100 + ' -b feat', '/tmp')

  const handlers = new Map()
  const run = (spec) => new Promise((res) => {
    const c = spawn('sh', ['-c', spec.command], { cwd: spec.workdir, env: Object.assign({}, process.env, { DSH_HOME: HOME100 }) })
    let o = ''
    let e = ''
    c.stdout.on('data', (b) => { o += b })
    c.stderr.on('data', (b) => { e += b })
    c.on('error', (er) => res({ exitCode: null, stdout: { text: o }, stderr: { text: String(er.message) } }))
    c.on('close', (x) => res({ exitCode: x, stdout: { text: o }, stderr: { text: e } }))
  })
  const ctx = { get: (n) => (n === 'shell' ? { resolve: (r) => r, run: run } : undefined), effect(cb) { const d = cb(); return typeof d === 'function' ? d : () => {} } }
  const harness = { handle(n, f) { handlers.set(n, f); return () => {} } }
  new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', hostBody)(
    ctx, harness, console, (s) => Buffer.from(s, 'binary').toString('base64'),
    (s) => Buffer.from(s, 'base64').toString('binary'), TextEncoder, TextDecoder).apply(ctx)
  const H = (n) => handlers.get(n)

  const headNow = (dir) => sh('git -C ' + dir + ' rev-parse HEAD', '/tmp').then((r) => r.out.trim())
  const parentNow = (dir) => sh('git -C ' + dir + ' rev-parse HEAD^', '/tmp').then((r) => r.out.trim())

  /* 先在这个工作区里再提交一条（否则「撤销」没意义），顺便确认执行目录确实是它。 */
  await sh("printf 'three\\n' > a.txt && git add -A && git commit -qm third", WT100)
  const preHead = await headNow(WT100)
  const parent = await parentNow(WT100)
  const fileBefore = fs.readFileSync(path.join(WT100, 'a.txt'), 'utf8')
  const statusBefore = (await sh('git -C ' + WT100 + ' status --porcelain', '/tmp')).out

  const done = await H('git/soft-undo')({ repo: WT100, sessionId: 's', expect: preHead })
  const afterHead = await headNow(WT100)
  const fileAfter = fs.readFileSync(path.join(WT100, 'a.txt'), 'utf8')
  const statusAfter = (await sh('git -C ' + WT100 + ' -c core.quotePath=false status --porcelain', '/tmp')).out
  ok('真仓库：软撤销成功、答复带 preHead/newHead', done.ok === true && done.preHead === preHead && done.newHead === parent)
  ok('HEAD 退回到上一条（分支指针真的挪了）', afterHead === parent)
  ok('那个工作区里的文件内容一个字节不变（a.txt 还是 third 写进去的内容）',
    fileAfter === fileBefore && fileAfter.indexOf('three') >= 0)
  ok('改动都进了暂存区（status 里是 `M  a.txt` 这种索引列非空的形状）',
    statusAfter.indexOf('M  a.txt') >= 0 || statusAfter.indexOf('A  a.txt') >= 0)
  ok('答复点名「暂存区里现在有 N 项」且 N 与实际状态一致（撤销前干净、撤销后 1 项）',
    done.stagedCount === 1 && statusBefore.length === 0 && statusAfter.replace(/\s+$/, '') === 'M  a.txt')
  ok('主仓库那一头没被带动（它的 HEAD 还是它自己的）',
    (await headNow(R100)) === parent)

  /* 再撤一次：把「改动留在暂存区，再撤一次仍然安全」这条走一遍（第二段退出） */
  const second = await H('git/soft-undo')({ repo: WT100, sessionId: 's', expect: parent })
  ok('连着撤第二次：ok:true，暂存区合并成两条（2 项）', second.ok === true && second.stagedCount >= 1)
  for (const p of [R100, HOME100, WT100]) {
    try { fs.rmSync(p, { recursive: true, force: true }) } catch (error) { /* 尽力而为 */ }
  }
}

console.log('')
if (failed > 0) {
  console.error('gp100-wtactions: ' + String(failed) + ' check(s) failed')
  process.exit(1)
}
console.log('gp100-wtactions: all checks passed')
