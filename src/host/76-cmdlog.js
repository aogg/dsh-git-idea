/* ─────────────── 面板「命令」页的出口：这个 git 面板自己执行过的 git 命令 ───────────────
 *
 * 这一页的数据源只有一份：面板自己跑过的 git —— 变更类由调用点经 cmdrecBegin /
 * cmdrecGit 记，读类由中央执行层（10-shell.js 的 shellGit）按子命令记，记录器都在
 * 77-cmdrec.js（本会话的两只内存环 + 配置目录里的两份 JSONL 持久化 + liveHub 实时
 * 推送）。这里只负责出口 —— 拿到面板记录、按会话/工作区归位、按 time 降序去重、套
 * limit、把「截断」如实带出去。读与变更在记录器里各占一份环、各占一份文件，这里
 * 合成一份作答；`kind` 字段原样带出去，页面据此画「变更 / 读取」徽标与筛选。
 *
 * 与记录器分开的理由只有一条：77 管「记什么、怎么记、怎么落盘」，这一片管「一次答复
 * 给哪几行」，两件事的失败方式不一样 —— 记录器写盘失败不该影响读，读失败也不该影响
 * 已经记下的行。
 *
 * 这里过去还有一路数据源：扫 DSH 会话记录（`$DSH_HOME/sessions/<工作区 slug>/…` 的
 * 多帧 zstd，`node -e` 起独立脚本、魔数切帧、逐帧解压、全量 JSON.parse，再按
 * (mtimeMs,size) 记一本增量账）。那一路读的是「AI 会话里跑过的 git 命令」，与面板
 * 无关（面板走的是 RPC，会话文件里根本没有它），整段已删除 —— 冷扫描单工作区实测
 * 5.5s、9p 真实工作区 7–17s，是这一页最慢的一段，随它一起消失。
 *
 * 「重新读取」重读的是记录：这一片一条 git 进程都不起、一个字节的仓库都不碰。 */

/* 一页默认 500 条：够翻到最近干的活，又不至于把整块 UI 按在一次答复里。 */
const CMDLOG_DEFAULT_LIMIT = 500
/* limit 封顶与 77-cmdrec.js 的 CMDREC_MAX 同一个数：面板记录的全部来源（内存环形 +
   文件尾部）各自上限就是这么多，问得更多只是把同一批行重排一遍；而一屏 2000 条已经
   是「找不到就算」的量级。顺带保住一件事：limit 再怎么传，一次答复的体量都有界。 */
const CMDLOG_LIMIT_MAX = 2000
/* 变更记录在一页里的保底条数：读命令的体量可以是变更的几十倍，单纯按 time 取最新
   一截时，reader 切到「变更」筛选会看到一页空 —— 那些变更还在内存环 / 文件里，只是
   掉出了这一页。所以答复超过 limit 时，前 limit 条里至少给变更留这么多（有多少给
   多少），不够的从更旧的变更里补，顶掉的是同一页里最旧的读记录；总条数不变。 */
const CMDLOG_CHANGE_RESERVE = 100

/* merged（time 降序）取前 limit 条，并保证变更至少 CMDLOG_CHANGE_RESERVE 条。
   只在超编时动手；返回的仍是一页 limit 条、仍按 time 降序，只是不再严格等于「最新
   limit 条」—— 变更优先于读，这是这一页的产品口径（见上面那个常量）。 */
function cmdlogLimitRows(merged, limit) {
  if (merged.length <= limit) return merged
  const newest = merged.slice(0, limit)
  let changeTotal = 0
  let changeShown = 0
  for (let i = 0; i < merged.length; i += 1) {
    if (merged[i] != null && merged[i].kind === 'change') changeTotal += 1
    if (i < limit && merged[i] != null && merged[i].kind === 'change') changeShown += 1
  }
  const reserve = Math.min(CMDLOG_CHANGE_RESERVE, limit)
  const need = Math.min(reserve, changeTotal) - changeShown
  if (need <= 0) return newest
  const extras = []
  for (let i = limit; i < merged.length && extras.length < need; i += 1) {
    if (merged[i] != null && merged[i].kind === 'change') extras.push(merged[i])
  }
  if (extras.length === 0) return newest
  /* 从页尾往前顶掉读记录（不动变更，也不动最新的那几行），直到空出放 extras 的
     位置；能顶的读记录不够时就把 extras 截短 —— 总条数永远不超过 limit。 */
  let remove = extras.length
  for (let i = newest.length - 1; i >= 0 && remove > 0; i -= 1) {
    if (newest[i] != null && newest[i].kind !== 'change') {
      newest.splice(i, 1)
      remove -= 1
    }
  }
  const room = Math.max(0, limit - newest.length)
  if (extras.length > room) extras.length = room
  const out = newest.concat(extras)
  out.sort(function (a, b) { return (parseFloat(b.time) || 0) - (parseFloat(a.time) || 0) })
  return out
}

/* 一次答复 = 面板记录按 limit 取最新的一截。
 *
 * 工作区是**会话自己的** cwd：记录按会话/目录归位（77 的 cmdrecScopeRows），所以
 * 读不出来就明说 —— 折成空列表就成了「这个工作区没跑过 git」，那是另一个问题的答案。
 * 排序与去重都在 77 的 cmdrecMerge 里：同一行「内存在场 + 文件尾部也有一份」是常态
 * （内存带最新退出码），不合并的话同一行会画两遍。 */
async function commandLogSnapshot(input) {
  const workspace = sessionWorkdir(input)
  if (workspace === undefined) return { ok: false, error: '无法确定这个会话的工作区，读不了它的命令记录' }
  const asked = input != null ? parseInt(input.limit, 10) : NaN
  const limit = isNaN(asked) ? CMDLOG_DEFAULT_LIMIT : Math.min(Math.max(asked, 1), CMDLOG_LIMIT_MAX)
  const panel = await cmdrecPanelRows()
  const scoped = cmdrecScopeRows(panel.rows, input != null && isStr(input.sessionId) ? input.sessionId : '', workspace)
  const merged = cmdrecMerge([scoped])
  return {
    ok: true,
    commands: cmdlogLimitRows(merged, limit),
    /* 两个截断来源都要说：这次答复按 limit 切过，或持久化文件尾部本来就只有这么长
       （cmdrecPanelRows 的 clipped，文件被体积截断过）。不说的话，「最近怎么会只有
       500 条」就成了悬案。 */
    truncated: merged.length > limit || panel.clipped === true,
    /* 这份答复属于哪个工作区：客户端拿它当 localStorage 首帧垫底账的键（63c-
       cmdlogstore.js）。记录归位本来就要这个路径，顺手带出去，省得客户端在仓库
       清单还没落地时猜（同一个工作区换会话必须命中同一格，所以键是路径不是会话）。 */
    workspace: workspace,
  }
}
