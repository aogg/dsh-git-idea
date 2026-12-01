/* ── 变更页整树时钟：页面藏着不响，回前台只补欠着的那一响 ──
 *
 * 真机现场：浏览器压在别的窗口底下挂着，变更页那只整树时钟照走 —— 每
 * fullReadGapMs(treeCost)（至少 30 秒、最多 5 分钟）一轮，而一轮不是一个请求：
 * reloadChanges 先发 git/flush，bump 之后又带起身份读 + 整树读，再捎上 refs / 作者 /
 * 图 / 命令页那几次重读 —— 实测一轮 6 个 RPC。挂机 10 分钟 = 20 轮 ≈ 120 次往返，
 * 换来的是一块没人看的屏；经代理访问时一次往返的价钱还要再乘一遍。
 *
 * 三节各钉一头：
 *   A. 页面藏着时摇 interval，一个 git/flush 都不发（门控生效）；
 *   B. 页面看得见时摇同一个 interval，整树读照发（对照：门控只拦「藏着」这一种，
 *      别把时钟本身关掉）；
 *   C. 回前台的那一刻只补**欠着**的那一响：距上次整树读还没到一个间隔（切出去三秒
 *      又切回来）→ 不补；真挂机回来（把表拨 31 秒造出「欠着」）→ 补一次。
 *
 * 最后一节钉「打开面板那一拍的身份读只发一次」：常规读路（loadWork，freshAt 变了）
 * 与「成为屏上那块面」的补读（props.active 变了）在同一个提交里跑，过去各发一次
 * git/panel quick，两次答复还一样。判据落在**带 tags 的 flush 之后**那一段，并且按
 * 「谁发的」分账 —— 芯片自己那两次身份读在 flush 之前，不搅进来。
 */

let watchSig107 = 'SIG'
let who107 = 'other'
const tagged107 = []
const realCall107 = host.call
host.call = function (method, args) {
  tagged107.push({ method: method, args: args, who: who107 })
  if (method === 'git/watch') { calls.push({ method: method, args: args }); return Promise.resolve({ ok: true, repo: '/tmp/ws', sig: watchSig107 }) }
  return realCall107(method, args)
}

/* 客户端这一半只有一条 interval（就是这只整树时钟），装与被拆都看得见。 */
const clocks107 = () => timers.filter((t) => t.kind === 'interval' && t.dead !== true)
const fireClocks107 = () => { clocks107().forEach((t) => t.cb()) }
const panelQuicks107 = (from) => tagged107.slice(from).filter(function (c) {
  return c.who === 'panel' && c.method === 'git/panel' && c.args != null && c.args.quick === true
})
const flushes107 = (from) => tagged107.slice(from).filter((c) => c.method === 'git/flush')

/* 打开面板分两步记名：「芯片那几次读」与「面板那几次读」不能混在一本账里。 */
const openPanel107 = async function () {
  who107 = 'chip'
  let t = await chipTree()
  if (String(t.props.className).indexOf('dsh-git-chip-open') < 0) { t.props.onClick(); await wait(10) }
  who107 = 'panel'
  return await settle()
}
const chipClose107 = async function () {
  who107 = 'chip'
  const t = await chipTree()
  if (String(t.props.className).indexOf('dsh-git-chip-open') >= 0) { t.props.onClick(); await wait(10) }
  who107 = 'panel'
  await settle()
}

/* 变更页：时钟的判据里有 tab === 'changes'，先切过去。 */
const openChangesTab107 = async function () {
  let tree = await openPanel107()
  const tab = buttons(tree).find((b) => textOf(b) === '变更')
  if (tab === undefined) throw new Error('gp107: 变更 tab not found')
  tab.props.onClick()
  await settle()
  return await settle()
}

console.log('')
console.log('== A. 变更页的整树时钟：页面藏着不响 ==')
fibers.clear()
fakeDoc.hidden = false
const opened107 = await openChangesTab107()
ok('变更页开着：整树时钟是唯一那条 interval，间隔不小于 30 秒（fullReadGapMs 的下限）',
  clocks107().length === 1 && clocks107()[0].delay >= 30000)
ok('变更页真的开着（树上有变更页的组头，不是空面板）',
  byClass(opened107, 'dsh-git-group').length >= 0 && textOf(opened107).indexOf('变更') >= 0)

let mark107 = calls.length
let from107 = tagged107.length
fakeDoc.hidden = true
fireClocks107()
await wait(40)
ok('页面藏着：摇 interval 一个 git/flush 都不发（那一轮整树读没发生）',
  flushes107(from107).length === 0)
ok('页面藏着：身份读 / 工作区读也一次都没有（整轮一个 RPC 都不发）',
  panelQuicks107(from107).length === 0 && tagged107.slice(from107).filter((c) => c.method === 'git/panel').length === 0)
console.log('  藏着时摇 interval 发出的 RPC:', JSON.stringify(tagged107.slice(from107).map((c) => c.method)))

console.log('')
console.log('== B. 对照：页面看得见时，同一个 interval 照发整树读 ==')
fakeDoc.hidden = false
from107 = tagged107.length
fireClocks107()
/* 这一拍的后续（flush 落地 → bump → 面板重读）要靠重画推，测试里由 settle 代劳：
   假 React 不会自己因为一个 bump 重画。 */
await wait(20)
await settle()
ok('页面看得见：时钟照旧整树重读（flush 发了，工作区那一次读也落地了）',
  flushes107(from107).length >= 1
  && tagged107.slice(from107).filter((c) => c.method === 'git/panel' && (c.args == null || c.args.quick !== true)).length >= 1)
console.log('  看得见时摇 interval 发出的 RPC:', JSON.stringify(tagged107.slice(from107).map((c) => c.method)))

console.log('')
console.log('== C. 回前台：不欠不补，欠了补一次 ==')
from107 = tagged107.length
fakeDoc.hidden = false
fakeDoc.fire('visibilitychange')
await wait(40)
ok('回前台但不欠账（距上次整树读还不到一个间隔）：一个 git/flush 都不发',
  flushes107(from107).length === 0)
/* 「欠着」怎么造：fullReadGapMs 的下限是 30 秒，测试等不起 —— 只在判断那一瞬间把表拨
   31 秒（treeReadDue 在可见性回调里同步判），随后立刻还原，别把后面的读也带偏。 */
const realNow107 = Date.now
from107 = tagged107.length
Date.now = function () { return realNow107() + 31000 }
fakeDoc.fire('visibilitychange')
Date.now = realNow107
await wait(60)
await settle()
ok('真挂机回来（距上次整树读已过一个间隔）：补了一次整树读，且只补一次',
  flushes107(from107).length === 1)
console.log('  补的那一次发出的 RPC:', JSON.stringify(tagged107.slice(from107).map((c) => c.method)))

console.log('')
console.log('== D. 打开面板那一拍：身份读只发一次 ==')
/* 关掉面板 → 仓库报变（freshAt 落后）→ 再打开：这一拍里 loadWork（freshAt 变了）与
   「成为屏上那块面」（props.active 变了）都会跑，过去各发一次 git/panel quick。 */
await chipClose107()
livePush({ kind: 'repo-changed', repo: '/tmp/ws' })
await wait(20)
from107 = tagged107.length
await openPanel107()
await settle()
const flushed107 = flushes107(from107).filter(function (c) {
  return c.args != null && Array.isArray(c.args.tags) && c.args.tags.indexOf('panel-ident') >= 0
})
ok('重开面板确实做了身份校正（带 tags 的 flush 正好一次）', flushed107.length === 1)
/* flush 之后那一段：面板这侧的身份读。合并之后只剩一次（loadWork 复用「成为屏上那
   块面」那一条），过去是两次。 */
const flushIndex107 = flushed107.length === 0 ? -1 : tagged107.indexOf(flushed107[flushed107.length - 1])
const afterFlush107 = flushIndex107 < 0 ? [] : tagged107.slice(flushIndex107 + 1).filter(function (c) {
  return c.method === 'git/panel' && c.args != null && c.args.quick === true
})
ok('flush 之后只有一个 git/panel quick（两条 effect 的身份读合并成了一次）',
  afterFlush107.length === 1)
console.log('  flush 之后的身份读:', JSON.stringify(afterFlush107.map((c) => (c.who || '?') + ' @' + (c.args.repo || '(session)'))))
/* 合并没有把整树读吞掉：身份之后工作区那一次照旧由 loadWork 自己发（顺序口径
   「先身份后整树」不动），所以整树读必须还在。 */
const afterFlushWhole107 = flushIndex107 < 0 ? [] : tagged107.slice(flushIndex107 + 1).filter(function (c) {
  return c.method === 'git/panel' && (c.args == null || c.args.quick !== true)
})
ok('身份之后整树读照旧落地（合并只省掉重复的那一份身份读）',
  afterFlushWhole107.length === 1)
