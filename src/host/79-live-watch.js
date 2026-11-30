/* ─────────────── 宿主常驻监听：仓库签名轮询 + 会话完成推送 ───────────────
 *
 * 「会话完成自动刷新」过去只挂在每个会话视图的 chip 上（92-chip.js，浏览器侧）：
 * 读者切走会话视图，chip 连同它的监听一起卸载，完成的那一刷就被静默丢掉，git 状态
 * 从此不再更新。这一片把两件「发现变化」的事搬进宿主进程常驻层，用 liveHub
 * （真包 pkg 前奏提供、wsUpgrade 装配的 host→client 广播）推给浏览器：
 *
 *   · repo-changed      某仓库的廉价签名变了（refs / HEAD / index / HEAD 文件戳，
 *                        watchCommand 的 shallow 半边）→ 宿主先失效自己那份读缓存
 *                        （60-reads.js 的 invalidateRepo，git/flush 同一款），再广播；
 *                        浏览器无论停在哪个会话视图都能听见，把树标成「不再完整」。
 *                        工作区里**新建**的文件签名看不见 —— 那仍由完成刷新的全树读
 *                        覆盖（session-complete 那半边）。
 *   · session-complete  某会话的 running 位 true→false 边沿（进程内读 sessions /
 *                        agents 服务，不起进程）→ 2 秒防抖吞掉 goal 续轮间隙后广播；
 *                        浏览器补的那一刷就是 92-chip.js 的 runCompleteRefresh。
 *                        广播前宿主先作废自己的读缓存（liveInvalidateCompletionRepos）：
 *                        没有浏览器在听时推送等于没推、签名轮询也整轮省掉，这一拍
 *                        的作废是「关着时完成 → 下次打开就是新账」的宿主半边。
 *
 * bridge 版（build.mjs 的 dist/host.js）没有 pkg 层，liveHub 不存在 —— 下面整个 effect
 * 用 typeof 守卫安静不启用，两种构建共用这一个片段。
 *
 * 两条刻意的取舍：
 *
 * · 没有浏览器连着（liveHub.sockets 空）就不花签名轮询的进程 —— 推给零个连接是纯
 *   浪费，而基线保持在断连前，重连后第一轮自会把断连期间的差异补推出去（浏览器的
 *   live-open 补核对只兜欠账，补不了「断连期间仓库变了」，这里正好接上）。
 * · 会话完成用低频轮询快照 + 本地 diff，不用 agent/status 事件订阅 —— 轮询是纯
 *   进程内读（sessions.list / agents.get），不依赖事件在 cordis 树里的传播路径，
 *   拿不到服务的部署安静跳过这半边，面板照旧靠 chip 自己的监听。 */

/* 签名轮询节奏与 77-cmdrec 的落盘定时器同理：常驻但不紧迫，unref 让宿主退出不等。 */
const LIVE_REPO_TICK_MS = 10000
const LIVE_SESSION_TICK_MS = 1500
/* 同一仓库两次 repo-changed 的最小间隔：防抖阀，正常轮询节奏（10s）下永远够用。 */
const LIVE_REPO_PUSH_GAP_MS = 2000
/* 轮询仓库清单的 LRU 上限：配置登记 ∪ 会话工作区，超出的最久未见的先让位。 */
const LIVE_REPO_MAX = 24
/* 会话完成的防抖：与 92-chip.js 的 COMPLETE_DEBOUNCE_MS 同一个数、同一个理由 ——
 * goal 自动续轮之间有一小段 running=false，2 秒内变回 true 就整轮取消。 */
const LIVE_COMPLETE_DEBOUNCE_MS = 2000

let liveSigTimer = null
let liveSessionTimer = null
let liveSigBusy = false
/* LRU：最近见过的排尾部；签名基线与上次推送时刻跟着仓库走，仓库让位时一起清。 */
let liveRepoOrder = []
const liveSigBaselines = new Map()
const liveRepoLastPush = new Map()
/* running 位的本地快照：首次见到只记基线（与 chip 的 runEdge.armed 同一条规矩，
 * 不然每次宿主起进程都会把已经在跑的会话白报一遍完成）。 */
const liveRunning = new Map()
const liveCompletePending = new Map()

/* 「服务不在」这件事本身要有声。跳过是契约 —— bridge 版与没装 sessions/agents 的
 * 部署都靠它安静退化，面板照常工作；但完全无声时，「按设计跳过」与「以为在监听、
 * 其实每一轮都在跳过」从外面无法区分，真机上为此付出过一整轮误诊（2026-10-22：
 * WS 通路、RPC、轮询进程全都活着，唯独「会话清单为空 / 会话边沿不推」查不出原因，
 * 因为跳过的一方一个字都不说）。每个服务记一份状态：缺失进门说一次、缺失转可见
 * 再说一次，同一状态不重复；effect 卸载时复位，下次上任重新学。console.error 是
 * 本文件既有的日志通道（bridge 版的 host 半同样走它）。 */
const liveServiceState = new Map()
function liveServiceMissing(name) {
  if (liveServiceState.get(name) === 'missing') return
  liveServiceState.set(name, 'missing')
  console.error('dsh-git-idea: live 监听看不到 ' + name + ' 服务（这一半静默跳过，不推送）')
}
function liveServicePresent(name) {
  const was = liveServiceState.get(name)
  liveServiceState.set(name, 'present')
  if (was === 'missing') {
    console.error('dsh-git-idea: live 监听重新看到 ' + name + ' 服务（恢复这一半的监听）')
  }
}

/* 时钟优先走 timer 服务（cordis 的 fiber 级定时器，插件卸载自动回收），没有就落回
 * 裸 setInterval/setTimeout（unref，宿主退出不为它等）—— 与客户端 10-state.js 的
 * timerOf 同一条兜底思路，两种形状都回拆销函数。 */
function liveTimers() {
  const service = ctx.get('timer')
  if (service !== undefined && service != null
    && typeof service.interval === 'function' && typeof service.timeout === 'function') return service
  return {
    timeout: function (callback, delay) {
      const handle = setTimeout(callback, delay)
      if (typeof handle.unref === 'function') handle.unref()
      return function () { clearTimeout(handle) }
    },
    interval: function (callback, delay) {
      const handle = setInterval(callback, delay)
      if (typeof handle.unref === 'function') handle.unref()
      return function () { clearInterval(handle) }
    },
  }
}

/* 这一轮该看哪些仓库：插件配置里手动登记的（70-config.js 的 repos，键是工作区、值是
 * 绝对路径清单）∪ 各 live 会话的 header.cwd。去重就好，顺序不装作有意义 —— 真正的
 * 「最近」由下面的 LRU 记。 */
async function liveRepoList() {
  const fresh = []
  const push = function (repo) {
    if (!isStr(repo) || repo.length === 0) return
    if (fresh.indexOf(repo) >= 0) return
    fresh.push(repo)
  }
  try {
    const config = await readConfigFile()
    const map = config != null && config.repos != null ? config.repos : null
    if (map != null) {
      for (const workspace in map) {
        if (!Object.prototype.hasOwnProperty.call(map, workspace)) continue
        const list = map[workspace]
        if (Array.isArray(list) !== true) continue
        for (let i = 0; i < list.length; i += 1) push(list[i])
      }
    }
  } catch (error) {
    console.error('dsh-git-idea: live 监听读不到插件配置（这一轮只看会话工作区）', String(error))
  }
  const sessions = ctx.get('sessions')
  if (sessions !== undefined && sessions != null && typeof sessions.list === 'function') {
    liveServicePresent('sessions')
    try {
      const rows = sessions.list()
      if (Array.isArray(rows)) {
        for (let i = 0; i < rows.length; i += 1) {
          const header = rows[i] != null ? rows[i].header : null
          push(header != null && isStr(header.cwd) ? header.cwd : '')
        }
      }
    } catch (error) {
      console.error('dsh-git-idea: live 监听枚举会话失败（这一轮只看配置登记的仓库）', String(error))
    }
  } else {
    liveServiceMissing('sessions')
  }
  return fresh
}

/* 见过的记成「最近」，没见过的原地老化，超上限从最久未见的开始让位。 */
function liveRepoRemember(fresh) {
  for (let i = 0; i < fresh.length; i += 1) {
    const at = liveRepoOrder.indexOf(fresh[i])
    if (at >= 0) liveRepoOrder.splice(at, 1)
    liveRepoOrder.push(fresh[i])
  }
  while (liveRepoOrder.length > LIVE_REPO_MAX) {
    const dropped = liveRepoOrder.shift()
    liveSigBaselines.delete(dropped)
    liveRepoLastPush.delete(dropped)
  }
  return liveRepoOrder.slice()
}

/* 一轮的签名读：整轮一次 invoke（62-panel.js 的 liveWatchBatchCommand 把每个仓库
 * 的正文拼进同一条脚本），一轮最多起一个进程。
 *
 * 为什么不再一仓一次：见 62-panel.js 那段 —— 每次 invoke 在 DSH 沙箱里是一个带
 * --unshare-pid 的 bwrap，容器里没有 init，这些 bwrap 退出后没人回收，成了 defunct
 * 僵尸（实测约 22 个/分钟）。插件侧只能压 spawn 数，僵尸归零要靠容器 init。
 *
 * args 是空对象：整轮没有单一 workdir —— 把某个仓库当整轮的工作目录，它可能已经
 * 不存在了，那样 spawn 会整轮失败（连其余仓库一起丢掉）。脚本里全是绝对路径 +
 * `git -C`，不需要 cwd。
 *
 * 失败语义：整轮非 0 退出 / 超时 / 抛出 → 这一轮一个仓库都不推送，已有基线一个字节
 * 都不动，下一轮照常再读。单仓时代失败是「按空签名记基线」，整轮失败不是那个意思:
 * 它说的是「这一轮什么都没读到」，不是「这些仓库全都变空了」，所以不能拿空签名去
 * 覆盖真基线。
 *
 * ── 先试进程内直读（58-gitdata.js）──
 * 廉价签名（watchCommand 的 shallow 半边）只读元数据，直读是几个 stat + 两个小文件：
 * 一轮 24 个仓库从「一条拼接脚本 112–153ms」变成「几毫秒、零 spawn」（签名逐字节相同，
 * test/gp102 对拍）。直读说不清的仓库（远端工作区、读不动的 .git、熔断中、只读会话……）
 * 仍旧走下面那条整轮一条脚本的老路：**只把直读答不上来的仓库拼进去**，所以「一轮一次
 * invoke」的既有形状与僵尸预算原样保留（24 个全答得上时才是零 spawn）。 */
async function livePollRound(repos) {
  if (repos.length === 0) return
  const sigs = []
  const askedAt = []
  const asked = []
  for (let i = 0; i < repos.length; i += 1) {
    const sig = await gitDataSignature(repos[i], {})
    sigs.push(sig)
    if (sig !== null) continue
    askedAt.push(i)
    asked.push(repos[i])
  }
  if (asked.length > 0) {
    let parsed = null
    try {
      const probe = await invoke(liveWatchBatchCommand(asked), {}, null, { timeoutMs: 20000 })
      if (probe != null && probe.exitCode === 0) parsed = parseLiveWatchBatch(probe.stdout, asked.length)
    } catch (error) {
      console.error('dsh-git-idea: live 签名整轮读不动（这一轮不推送、基线不动）', String(error))
      parsed = null
    }
    /* 整轮失败：命令行那一批读不到，但直读已经答上来的仓库仍是这次轮询的真答案 ——
       它们照常落地；asked 里那些保持 null（「这一轮没读到」），基线一个字节都不动。 */
    if (parsed !== null) {
      for (let i = 0; i < asked.length; i += 1) sigs[askedAt[i]] = parsed[i]
    }
  }
  for (let i = 0; i < repos.length; i += 1) {
    if (sigs[i] === null) continue
    liveApplySignature(repos[i], sigs[i])
  }
}

/* 单个仓库的签名落地：基线比较 → 最小推送间隔 → 先失效读缓存再广播。与合并前
 * 的 livePollRepo 逐条一致，搬走的只是「怎么读到签名」那一步（到了上一层的整轮）。
 * 空签名（读残了 / 不是仓库）只记基线，从不推送。 */
function liveApplySignature(repo, sig) {
  const previous = liveSigBaselines.get(repo)
  if (previous === sig) return
  if (sig.length === 0) { liveSigBaselines.set(repo, sig); return }
  if (previous === undefined) { liveSigBaselines.set(repo, sig); return }
  /* 最小推送间隔：压着间隔的第二次变化保留旧基线不推，下一轮还会看到差异再推 ——
   * 变化本身不被吞掉，只是延后一次轮询。 */
  const now = Date.now()
  const last = liveRepoLastPush.get(repo)
  if (last !== undefined && now - last < LIVE_REPO_PUSH_GAP_MS) return
  liveSigBaselines.set(repo, sig)
  liveRepoLastPush.set(repo, now)
  /* 先失效宿主自己的读缓存再广播：浏览器收到后立刻来的读必须拿得到新答案，
   * 不能是缓存里那份旧的（git/flush 的 handler 调的就是这一个函数）。 */
  invalidateRepo(repo)
  liveSend(JSON.stringify({ kind: 'repo-changed', repo: repo }))
}

async function liveReposRound() {
  if (typeof liveHub === 'undefined' || liveHub == null) return
  /* 没有浏览器在听：签名轮询省下，基线保持 —— 重连后第一轮自会对出断连期间的差异。 */
  const sockets = liveHub.sockets != null ? liveHub.sockets : null
  if (sockets === null || sockets.size === 0) return
  if (liveSigBusy === true) return
  liveSigBusy = true
  try {
    const repos = liveRepoRemember(await liveRepoList())
    await livePollRound(repos)
  } finally {
    liveSigBusy = false
  }
}

/* 每会话的完成防抖：挂着就不重挂（长 false 期间不能被 1.5s 的轮询一推再推），
 * running 回 true 由 liveSessionTick 整轮取消。 */
function liveScheduleComplete(sessionId) {
  if (liveCompletePending.has(sessionId)) return
  const dispose = liveTimers().timeout(function () {
    liveCompletePending.delete(sessionId)
    /* 先失效宿主自己的读缓存再广播（livePollRepo 的 repo-changed 同一条规矩）：
     * 浏览器收到推送后赶来的读必须拿得到新答案。这条的另一半意义在「没有浏览器」
     * 的现场 —— 完成推送推给零个连接等于没推，客户端那一刷（92-chip.js 的
     * runCompleteRefresh：git/flush + 重读）永远不会来；签名轮询又因 sockets 空
     * 整轮省掉（liveReposRound 开门就 return），读缓存里那份 graph / refs 就会
     * 停在提交之前，下次打开面板的历史页读到的正是它（真机现场：agent 提交完，
     * 面板开着时列表跟着刷、关着再开却停在旧账）。所以这一拍宿主把自己那份作废，
     * 不依赖任何浏览器回话。 */
    liveInvalidateCompletionRepos(sessionId).then(function () {
      liveSend(JSON.stringify({ kind: 'session-complete', sessionId: sessionId }))
    })
  }, LIVE_COMPLETE_DEBOUNCE_MS)
  liveCompletePending.set(sessionId, dispose)
}

/* 完成那一拍该作废哪些仓库：会话工作区本身，加上这个工作区在插件配置里记下的
 * 手动仓库（70-config.js 的 repos，键是 repoKeyOf 口径）与生效仓库（appliedRepos）
 * —— 与客户端完成那一刷的清单（92-chip.js 的 completionReposOf：扫描 + 手动 +
 * 生效 + chip 记下的）同一家底；扫描那半宿主不做（那要起 find 进程，完成的这一拍
 * 只该是缓存操作），工作区里嵌着的仓库若既没手动登记也没设成生效，就仍由「页面
 * 在场」的那条链（客户端 flush + 签名轮询）兜着。读缓存条目的键是仓库路径前缀
 * （60-reads.js 的 cached），逐仓作废即可。函数自身不抛：两处读源各有 catch 且
 * 都说出去，作废失败时推送照发 —— 客户端的 flush 仍是第二道闸。 */
async function liveInvalidateCompletionRepos(sessionId) {
  const repos = []
  const push = function (repo) {
    if (!isStr(repo) || repo.length === 0) return
    if (repos.indexOf(repo) >= 0) return
    repos.push(repo)
  }
  let workspace = ''
  const sessions = ctx.get('sessions')
  if (sessions !== undefined && sessions != null && typeof sessions.get === 'function') {
    try {
      const session = sessions.get(sessionId)
      const header = session != null ? session.header : null
      if (header != null && isStr(header.cwd) && header.cwd.length > 0) {
        workspace = header.cwd
        push(workspace)
      }
    } catch (error) {
      console.error('dsh-git-idea: live 完成刷新读不到会话工作区（这一拍只作废配置里记的仓库）', String(error))
    }
  }
  try {
    const config = await readConfigFile()
    if (workspace.length > 0) {
      const key = repoKeyOf(workspace)
      const map = config != null && config.repos != null ? config.repos : null
      const manual = map != null && Array.isArray(map[key]) ? map[key] : []
      for (let i = 0; i < manual.length; i += 1) push(manual[i])
      const applied = config != null && config.appliedRepos != null ? config.appliedRepos[key] : undefined
      push(isStr(applied) ? applied : '')
    }
  } catch (error) {
    console.error('dsh-git-idea: live 完成刷新读不到插件配置（这一拍只作废工作区那格）', String(error))
  }
  for (let i = 0; i < repos.length; i += 1) invalidateRepo(repos[i])
}

function liveCancelComplete(sessionId) {
  const dispose = liveCompletePending.get(sessionId)
  if (dispose === undefined) return
  liveCompletePending.delete(sessionId)
  dispose()
}

/* running 位的快照与边沿判定。会话从清单里消失（fiber 卸载）就当没存在过：
 * 基线和挂着的防抖一起清掉，不给一个已经不在的会话补发完成。 */
function liveSessionTick() {
  const sessions = ctx.get('sessions')
  const agents = ctx.get('agents')
  /* 两个服务各自上报可见性再决定去留：sessions 缺席时顺带把 agents 的状态也说清
   * —— 只报第一个缺席的，另一半哑了多久照样无人知晓。 */
  const sessionsOk = sessions !== undefined && sessions != null && typeof sessions.list === 'function'
  const agentsOk = agents !== undefined && agents != null && typeof agents.get === 'function'
  if (sessionsOk === true) liveServicePresent('sessions'); else liveServiceMissing('sessions')
  if (agentsOk === true) liveServicePresent('agents'); else liveServiceMissing('agents')
  if (sessionsOk !== true || agentsOk !== true) return
  let rows
  try {
    rows = sessions.list()
  } catch (error) {
    console.error('dsh-git-idea: live 监听读会话清单失败（这一轮跳过）', String(error))
    return
  }
  if (Array.isArray(rows) !== true) return
  const alive = new Set()
  for (let i = 0; i < rows.length; i += 1) {
    const session = rows[i]
    if (session == null || !isStr(session.id) || session.id.length === 0) continue
    alive.add(session.id)
    let running = false
    try {
      const agent = agents.get(session.id)
      running = agent != null && agent.status === 'running'
    } catch (error) {
      console.error('dsh-git-idea: live 监听读会话状态失败 ' + session.id, String(error))
      running = false
    }
    const previous = liveRunning.get(session.id)
    liveRunning.set(session.id, running)
    if (running === true) { liveCancelComplete(session.id); continue }
    if (previous !== true) continue
    liveScheduleComplete(session.id)
  }
  for (const id of Array.from(liveRunning.keys())) {
    if (alive.has(id) !== true) {
      liveRunning.delete(id)
      liveCancelComplete(id)
    }
  }
}

/* 跟 80-rpc.js 的 onRpc、30-watch（客户端）的可见性监听同一条生命周期规矩：定时器
 * 与全部状态都收进一个 effect，插件停更 / 卸载时一次收拾干净。上任先各跑一轮，
 * 基线尽早立起来（会话那半是纯进程内读，先跑不花进程）。 */
ctx.effect(function () {
  /* bridge 版没有 pkg 层：liveHub 不存在，整个常驻监听安静不启用。 */
  if (typeof liveHub === 'undefined' || liveHub == null) return undefined
  const timers = liveTimers()
  liveSigTimer = timers.interval(function () { void liveReposRound() }, LIVE_REPO_TICK_MS)
  liveSessionTimer = timers.interval(liveSessionTick, LIVE_SESSION_TICK_MS)
  void liveReposRound()
  liveSessionTick()
  return function () {
    if (liveSigTimer != null) { liveSigTimer(); liveSigTimer = null }
    if (liveSessionTimer != null) { liveSessionTimer(); liveSessionTimer = null }
    for (const dispose of Array.from(liveCompletePending.values())) dispose()
    liveCompletePending.clear()
    liveRunning.clear()
    liveServiceState.clear()
    liveSigBaselines.clear()
    liveRepoLastPush.clear()
    liveRepoOrder = []
    liveSigBusy = false
  }
}, 'dsh-git-idea live watch')
