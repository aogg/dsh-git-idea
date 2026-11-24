    function text(value) {
      return typeof value === 'string' ? value : ''
    }

    /* Whatever was thrown, said in one line. Every catch in this file wants the
       same sentence, and the shape it guards against — a rejection that is a
       string rather than an Error — is the one that would otherwise print
       "undefined". */
    function failureText(failure) {
      return String(failure != null && failure.message !== undefined ? failure.message : failure)
    }

    /* ── asking the Host ──

       One door to the Host, because there is one thing every call has to survive:
       the Host half of the bridge reads its own source file when the plugin
       starts, and this half can be mounted before that read lands. A call that
       arrives first is refused with "... is not registered" — it never reached a
       handler, so it is safe to ask again a moment later. Without this the panel
       mounts, every request it makes is refused once, and it stays empty until
       something happens to re-read.

       The retry is deliberately finite: a Host that is genuinely gone has to end
       as an error the reader can see, not as a request that never comes back. */
    const HOST_NOT_READY = 'is not registered'
    const HOST_RETRY_MAX = 24
    const HOST_RETRY_MS = 120

    function hostWait(ms) {
      return new Promise(function (resolve) {
        timerOf().timeout(function () { resolve() }, ms)
      })
    }

    /* ── 时钟从哪来 ──

       动态桥的浏览器组合提供 timer 服务（cordis 的 ClientTimerService，定时器系在
       fiber 上，插件卸载即拆）；真包所在的前端组合则未必 —— 部署实测
       （dsh-web-frontend 的组合只 mixin 了 reflect / fiber / registry / events），
       ctx.get('timer') 在那里永远答 undefined。而没有时钟的代价不是少几个优化：
       变化的发现已由宿主 WS 推送驱动（30-watch.js 不再排任何定时器），但浏览器这边
       剩下的时钟用户都还在 —— hostWait 的宿主等待重试、hover / fly 这类瞬时动效、
       变更页整树重读的间隔 —— 拿不到 timer 这些一样都排不出来。

       所以这里兜底：真包是普通脚本，window 自己的 setTimeout / setInterval 就够。
       返回的拆销函数与 timer 服务同形，所有调用点本来就只存拆销、只在 effect 清理里
       拆 —— 兜底做不到 fiber 级回收的泄漏面，只剩「插件卸载瞬间恰好挂着的单发定时
       器」，多响一次就静默结束，无害。优先 ctx 服务：桥版与测试套件的桩都在。 */
    function timerOf() {
      const service = ctx.get('timer')
      if (service !== undefined) return service
      return {
        timeout: function (callback, delay) {
          const handle = setTimeout(callback, delay)
          return function () { clearTimeout(handle) }
        },
        interval: function (callback, delay) {
          const handle = setInterval(callback, delay)
          return function () { clearInterval(handle) }
        },
      }
    }

    function callHost(method, payload, left) {
      return host.call(method, payload).catch(function (failure) {
        const remaining = left === undefined ? HOST_RETRY_MAX : left
        const waiting = remaining > 0 && failureText(failure).indexOf(HOST_NOT_READY) >= 0
        if (waiting !== true) throw failure
        return hostWait(HOST_RETRY_MS).then(function () { return callHost(method, payload, remaining - 1) })
      })
    }

    /* A command that ran and failed is not a transport error either: the Host
       answers `{ok:false, stderr}` because git's own sentence is what the reader
       needs to see. So every operation had two failure paths to write — the
       `ok !== true` branch and the `catch` — and they forget different things (a
       busy flag, a reload, the armed-delete row). This collapses them: the
       failure arrives at one handler, carrying git's words as the Error message.

       The whole reply stays reachable as `failure.reply` for the callers that
       have to look further — `stashed`, `popConflict`, `error`. A transport
       failure has no `reply`, which is how `undefined` here came to mean "the
       Host never answered". (`commandDetail` is defined further down; the two are
       both function declarations in this one scope, so order does not matter.) */
    function rpc(method, payload, fallback) {
      return callHost(method, payload).then(function (result) {
        if (result != null && result.ok === true) return result
        const failure = new Error(commandDetail(result) || fallback || '操作失败')
        failure.reply = result
        failure.method = method
        throw failure
      }, function (transport) {
        const failure = new Error(failureText(transport))
        failure.method = method
        throw failure
      })
    }

    /* ── one signal, seven of them ──

       Every piece of state that two surfaces have to agree on is the same three
       things: a value, a set of listeners, and a hook that re-renders its
       component when one of them fires. Written out seven times, that is seven
       chances for a notification to be forgotten on one path and sent twice on
       another — and it was, in both directions. It is written once here; what
       differs between the seven (whether an identical value may be set again,
       where the value is persisted, whether it counts or holds) stays in the
       section that owns it.

       The reader is a function rather than a value, so the variable each section
       already keeps — `open`, `panelSize`, `gitSettings` — stays the truth and
       every existing read of it stays a plain read. */
    function createSignal(read) {
      const listeners = new Set()
      const signal = {
        /* Tell everyone. Called by whoever just changed the value, never by the
           subscribers, so a notification always follows a real change. */
        notify: function () {
          listeners.forEach(function (listener) { listener() })
        },
        subscribe: function (listener) {
          listeners.add(listener)
          return function () { listeners.delete(listener) }
        },
        /* The React face of the signal: read the value when the signal fires,
           never the one this render closed over. */
        use: function () {
          const pair = React.useState(read())
          React.useEffect(function () {
            return signal.subscribe(function () { pair[1](read()) })
          }, [])
          return pair[0]
        },
      }
      return signal
    }

    /* ── the browser's own storage ──

       A page can refuse storage at any point — private mode, a sandboxed frame,
       a quota — and not one of the preferences below is worth breaking the panel
       over. So every read and write goes through here, the try/catch lives here,
       and the sections above only name a key.

       The first document that hands over a panel or chip node is kept, because a
       save can happen long after the node that prompted it is gone. */
    let settingsDoc = null

    function localStore(doc) {
      if (doc != null && settingsDoc == null) settingsDoc = doc
      if (settingsDoc == null) return null
      try {
        const view = settingsDoc.defaultView
        return view != null ? view.localStorage : null
      } catch (error) {
        return null
      }
    }

    function readStored(key) {
      const store = localStore(null)
      if (store == null) return null
      try {
        return store.getItem(key)
      } catch (error) {
        return null
      }
    }

    function writeStored(key, value) {
      const store = localStore(null)
      if (store == null) return
      try {
        store.setItem(key, value)
      } catch (error) {
        /* a refused preference is not worth breaking the panel over */
      }
    }

    function readStoredJSON(key, fallback) {
      const raw = readStored(key)
      if (raw == null) return fallback
      try {
        return JSON.parse(raw)
      } catch (error) {
        return fallback
      }
    }

    function writeStoredJSON(key, value) {
      writeStored(key, JSON.stringify(value))
    }

    /* Whether the panel is open at all: the composer chip and the panel are two
       components racing to be the same answer. 置位/复位全部经过 setOpen（带原因
       记账）与 togglePanelOpen（带看门狗），别再裸写 `open = …`。 */
    let open = false
    const openSignal = createSignal(function () { return open })
    const setOpen = function (next, reason, source) {
      if (open === next) return
      open = next
      /* 生命周期记账（05-telemetry.js）：开记「谁开的」，关记「为什么关」——
         「弹窗自己关了」这类问题过去连一条账都没有。 */
      diagLog(next === true ? 'open' : 'close', next === true
        ? { source: source }
        : { reason: reason })
      openSignal.notify()
    }
    const useOpen = openSignal.use

    /* 面板的根节点还活着吗。GitPanel 常驻（收起只是藏起来），所以「open 位是 true
       却查无此节点」只有两种现场：挂它的那棵 React 树已经崩掉卸载（ref 归 null），
       或者 body 级浮层（16-portal.js 的 .dsh-git-float）被人从文档里摘走了 ——
       两种都是「点图标再也打不开」的直接原因，看门狗靠这一问认出它们。 */
    function panelSurfaceAlive() {
      if (panelNode == null) return false
      try {
        return panelNode.isConnected !== false
      } catch (error) {
        return true
      }
    }

    /* chip 点击的开关，唯一入口。open 位是 true、面板却不在文档里时，直接翻转只会
       在 true↔false 之间空转 —— 屏幕上永远什么都不出现（「再也打不开」的卡死态）。
       这里先复位、把浮层修回来（healGitFloat），再走一次干净打开，并记一条
       watchdog-recovery。 */
    const togglePanelOpen = function (source) {
      if (open === true && panelSurfaceAlive() !== true) {
        diagLog('watchdog-recovery', {
          source: source,
          detail: '状态位是 open 但面板根节点已不在文档里，先复位再重新打开',
        })
        open = false
        healGitFloat()
      }
      setOpen(open === false, 'user-toggle', source)
    }

    let chipNode = null
    let panelNode = null
    let everOpened = false

    /* One version counter for "the repository moved", shared by every surface
       that shows it. A switch made from the hover card happens while the panel
       is closed and the chip is the only thing on screen, so a counter owned by
       one component would leave the other one naming the branch it used to be
       on; and the panel itself stays mounted now, so it has to hear about a
       change that happened while it was hidden. */
    let dataVersion = 0
    const dataSignal = createSignal(function () { return dataVersion })
    const bumpData = function () {
      dataVersion += 1
      dataSignal.notify()
    }
    const useDataVersion = dataSignal.use

    /* ── 「有会话刚跑完，去把整棵树重新量一遍」的那声铃 ──

       chip 听 DSH 的会话状态（92-chip.js），但「整棵树重读」的原语一半住在面板里
       （panelBox.needFull 才决定下一次读是全树还是只问屏上那几条路径）：铃只负责
       喊，面板听见后自己把 needFull 立起来、走 ⟳ 同一条读路。计一个数而不是布爾，
       连着的两次完成才不会被合并成一次没喊过。 */
    let treeReloadBell = 0
    const treeReloadSignal = createSignal(function () { return treeReloadBell })
    const ringTreeReload = function () {
      treeReloadBell += 1
      treeReloadSignal.notify()
    }
    const useTreeReload = treeReloadSignal.use

    /* ── 最近一次自动推送 ──

       「所有会话都完成」那一推（92-chip.js）在面板关着时也会发生，而结果要说给
       「配置」页的那行状态听 —— 两头不住在同一个组件里，所以是模块级的一份：
       {time, ok, detail}，null = 从来没推过。 */
    let autoPush = null
    const autoPushSignal = createSignal(function () { return autoPush })
    const setAutoPush = function (next) {
      autoPush = next
      autoPushSignal.notify()
    }
    const useAutoPush = autoPushSignal.use

    /* ── a read that is no longer wanted ──

       A read takes as long as the mount makes it take — seconds, on the reader's
       — and the reader can act while it is in flight. The reply that lands
       afterwards describes the repository as it was BEFORE that action, so
       painting it undoes what the reader just did: the box they ticked goes back
       to empty, which reads as "点一下没反应" and then as the tick being lost.

       Every mutation bumps this counter for its workspace, and a read remembers
       the number it started with. A reply whose number has moved on is dropped;
       the read that replaces it starts after the mutation and is wanted. */
    const repoEpochs = {}
    function repoEpochKey(repo, sessionId) {
      return text(repo) + '\u0000' + text(sessionId)
    }
    function repoEpoch(repo, sessionId) {
      const value = repoEpochs[repoEpochKey(repo, sessionId)]
      return value === undefined ? 0 : value
    }
    function bumpRepoEpoch(repo, sessionId) {
      repoEpochs[repoEpochKey(repo, sessionId)] = repoEpoch(repo, sessionId) + 1
    }

    /* ── 工作区读数：整个插件只有一份 ──

       `git status` 全树在这台机器上就是几秒（读者那个 /mnt/d 工作区、5093 个文件：
       8.1s 冷，`-uno` 也要 5.3s），而这条 RPC 通道一次只跑一个处理函数 —— 一次全树读
       在飞的时候，屏幕上每一次点击、另一块屏幕的每一次读，全都排在它后面。真机上量到
       的是：终端里提交一次（引用变了），队列 18–21s 才排空，其中 13s 是两次全树读；
       面板关着时那一次也要 10.6s，而屏幕上看到的就是「点了没反应」。

       所以「工作区现在什么样」全局只留一份：谁读到的都写在这里，面板和 chip 都从这一
       份渲染 —— 两块屏幕于是不可能各说各话，也不会各量一遍（同一个问题在 Host 那边本来
       也只会起一个进程）。一条记录里四样东西各有各的用处：

         status  最后一次合并好的工作区快照（和面板「变更」页上那份是同一个东西）
         at      最后一次**任何**读数的时刻（全树，或只问屏上那几条路径）
         fullAt  最后一次**全树**读数的时刻：只有它证明这份快照是完整的
         costMs  那次全树读占住通道多久；下一次该隔多久由它决定                      */
    const treeReads = {}
    let treeVersion = 0
    const treeSignal = createSignal(function () { return treeVersion })
    const useTreeVersion = treeSignal.use

    function treeRecord(repo) {
      const found = treeReads[repo]
      return found === undefined ? null : found
    }

    function treeCount(repo) {
      const record = treeRecord(repo)
      return record === null ? 0 : record.count
    }

    /* ── 换会话时，先铺上已经知道的那一份 ──

       面板属于会话，DSH 在换会话时会把整个 session 作用域的 slot 子树重挂（组件
       state 从头来，见 dsh-client-ui-renderer 的 SessionMaybeEntry / StrictSessionEntry）。
       但"重挂"不等于"要重新测"：这份工作区读数按**仓库**记在这里，Host 那边每一次读
       也是按仓库缓存的 —— 同一个工作区里换会话，拿到的本来就是同一份答案。

       所以重挂时先把记忆里的快照交出去，屏幕上就不会先闪一帧「正在读取仓库…」再换成
       同样的东西；挂载时那次读照旧发出，用它的答复确认或纠正（见 80-panel.js）。

       只有过一次**整树**读的记录才算数（fullAt !== 0）：只问了几条路径的读不足以
       证明这份快照的其余部分是完整的，那种情况宁可照旧从空的开始。仓库的路径取这个
       会话真正会请求的那个 —— 应用过的路径优先，其次才是 Host 上次解析出来的工作区。 */
    function rememberedPanel(sessionId) {
      const applied = sessionRepo(sessionId)
      const repo = applied.length > 0 ? applied : chipInfoFor(sessionId).repo
      if (repo.length === 0) return null
      const record = treeRecord(repo)
      if (record === null || record.status == null || record.fullAt === 0) return null
      return { repo: repo, status: record.status, costMs: record.costMs }
    }

    function publishTreeRead(repo, status, full, costMs) {
      if (repo == null || repo.length === 0 || status == null || status.ok !== true) return
      const previous = treeRecord(repo)
      const now = Date.now()
      treeReads[repo] = {
        status: status,
        count: mergeChanges(status).length,
        at: now,
        fullAt: full === true ? now : (previous === null ? 0 : previous.fullAt),
        costMs: typeof costMs === 'number' && isFinite(costMs) && costMs >= 0
          ? costMs
          : (previous === null ? 0 : previous.costMs),
      }
      treeVersion += 1
      treeSignal.notify()
    }

    /* 一次全树读之后，隔多久才值得再来一次：它占住整条通道 costMs 毫秒，那就让空档至少
       是它的 8 倍。量得快的仓库照旧 30 秒一次；慢挂载上不会每 30 秒冻 8 秒（上限 5 分钟）。 */
    const FULL_READ_FLOOR_MS = 30000
    const FULL_READ_CEIL_MS = 300000
    const FULL_READ_FACTOR = 8
    function fullReadGapMs(costMs) {
      const cost = typeof costMs === 'number' && isFinite(costMs) && costMs > 0 ? costMs : 0
      const wanted = Math.round(cost * FULL_READ_FACTOR)
      if (wanted <= FULL_READ_FLOOR_MS) return FULL_READ_FLOOR_MS
      return wanted > FULL_READ_CEIL_MS ? FULL_READ_CEIL_MS : wanted
    }

    /* 这份快照还完整吗：true 表示该有人再整棵树量一次。 */
    function treeReadDue(repo) {
      const record = treeRecord(repo)
      if (record === null || record.fullAt === 0) return true
      return Date.now() - record.fullAt >= fullReadGapMs(record.costMs)
    }

    /* 会话刚动过这个仓库（92-chip.js 的完成监听）：那份全树读数从这一刻起不再能
       证明自己是完整的 —— 会话新建的文件只有全树读看得见，而快照里的脏路径清单
       还是旧的。把 fullAt 记成 0 就是这个意思（treeReadDue 因此答 true，chip 也照
       实改口「正在核对」），比丢掉整份快照好：屏上那些旧路径仍然问得动，整树读
       落地之前界面不至于闪一帧空。 */
    function markTreePartial(repo) {
      const record = treeRecord(repo)
      if (record === null || record.fullAt === 0) return
      treeReads[repo] = Object.assign({}, record, { fullAt: 0 })
      treeVersion += 1
      treeSignal.notify()
    }

    /* 有一次**会改变那个数字**的读正在飞（这个仓库）—— 全树读，或者只问几条路径的那种
       都算。它落地之前，屏幕上那个数字不能当成「刚刚核对过」：chip 这时说的是
       「正在核对」，而不是继续报一个它还没验证过的数字。 */
    const treeReadings = {}
    function treeCountReadStart(repo) {
      if (repo == null || repo.length === 0) return function () {}
      treeReadings[repo] = (treeReadings[repo] === undefined ? 0 : treeReadings[repo]) + 1
      treeVersion += 1
      treeSignal.notify()
      let done = false
      return function () {
        if (done) return
        done = true
        if (treeReadings[repo] > 0) treeReadings[repo] -= 1
        treeVersion += 1
        treeSignal.notify()
      }
    }

    function treeCountReading(repo) {
      return repo != null && repo.length > 0 && treeReadings[repo] !== undefined && treeReadings[repo] > 0
    }

    /* 上一次全树读里那些脏路径。一次 bump 之后拿它问一次（0.2s）就能把屏幕上那份快照
       更新掉 —— 提交之后那几个文件就是这样立刻消失的，而不是等一次新的全树读。 */
    function treeReadPaths(repo) {
      const record = treeRecord(repo)
      if (record === null || record.status == null) return []
      return pathsOfInterest(record.status, repo)
    }

    /* 一条路径读比这个还贵，就说明父目录那一层把大树扫进去了：这个仓库从此只问那几条
       路径本身。读者那个仓库（Windows 挂载）上，12 条含父目录 6138ms、9 条不含 295ms。 */
    const PATHS_READ_MAX_MS = 1500

    /* 一次「只问屏上那几条路径」的读花了多久。父目录那一层（为了「改动文件旁边新出现的
       文件」）在某些仓库上会把旁边整棵大树扫一遍 —— 量到一次超时就收窄，只问那几条路径
       本身（见 52-detail.js 里的数）。 */
    const treeNarrowed = {}
    function treeWide(repo) {
      return treeNarrowed[repo] !== true
    }

    function pathsReadSpent(repo, ms) {
      if (repo == null || repo.length === 0 || treeNarrowed[repo] === true) return
      if (!(typeof ms === 'number' && isFinite(ms) && ms >= PATHS_READ_MAX_MS)) return
      treeNarrowed[repo] = true
      treeVersion += 1
      treeSignal.notify()
    }

    /* Which switcher is showing, if either: the dropdown hanging off the panel
       header's branch chip ('panel'), or the card the composer chip opens on
       hover ('hover'). One at a time, never both with the panel. */
    let switchMode = null
    let switcherNode = null
    const switchSignal = createSignal(function () { return switchMode })
    const setSwitchMode = function (next) {
      if (switchMode === next) return
      switchMode = next
      switchSignal.notify()
    }
    const useSwitchMode = switchSignal.use

    /* Hover is a promise the pointer can break at any moment, so opening waits
       (a pointer crossing the composer on its way somewhere else must not open
       anything) and closing waits too, or the card would vanish in the gap
       between the chip and itself. */
    let hoverTimer = null
    function clearHoverTimer() {
      if (hoverTimer != null) { hoverTimer(); hoverTimer = null }
    }
    function hoverOpenSoon() {
      clearHoverTimer()
      if (switchMode !== null) return
      hoverTimer = timerOf().timeout(function () {
        hoverTimer = null
        if (switchMode === null) setSwitchMode('hover')
      }, 180)
    }
    /* ── the branch being switched to ──

       A signal, unlike `switchBusy` below: the composer chip and the panel's branch
       chip have to *repaint* while the switch is in flight, and a module-level flag
       reaches nobody. Null means nothing is moving; a name means that is where we
       are going. */
    let switchingTo = null
    const switchingSignal = createSignal(function () { return switchingTo })
    const setSwitchingTo = function (next) {
      if (switchingTo === next) return
      switchingTo = next
      switchingSignal.notify()
    }
    const useSwitchingTo = switchingSignal.use

    /* Set by the switcher while one of its operations is in flight. Clicking
       "check out" collapses the flyout under the pointer, which counts as
       leaving the card — without this the card closed itself 200ms later and
       the checkout's own answer (the new branch, or why it failed) was thrown
       away unread, which looks exactly like the click doing nothing. */
    let switchBusy = false

    function hoverCloseSoon() {
      clearHoverTimer()
      if (switchMode !== 'hover') return
      if (switchBusy === true) return
      hoverTimer = timerOf().timeout(function () {
        hoverTimer = null
        if (switchMode === 'hover') setSwitchMode(null)
      }, 200)
    }

    /* The applied repository path is remembered per session, never in one
       global slot: one page can host several sessions, and a path applied in
       one workspace must not decide what the chip asks about in another. An
       empty entry means "nothing was applied here", which makes the Host fall
       back to that session's own working directory. */
    const sharedRepos = {}
    /* …and a signal for "that changed", because the panel keeps its own copy in
       state while the chip and the hover card read this one: a surface that keeps
       rendering a value no signal carries on about keeps reading and watching the
       workspace it was first told about. */
    let repoApplied = 0
    const repoAppliedSignal = createSignal(function () { return repoApplied })
    const useRepoApplied = repoAppliedSignal.use

    /* ── 生效仓库的持久化：两层 ──

       权威一层在后端：插件配置（dsh-git-idea.json）的 appliedRepos，按**工作区**
       一格（键 = 工作区绝对路径，Host repoKeyOf 的口径）。读者在这个工作区里单击
       选定的仓库是这个项目的事实，不是某台浏览器怎么看它 —— 换浏览器、换机器、
       开新会话都还是它。读是 git/repo-applied（每个会话只问一次，ensureAppliedRepo），
       写是 git/repo-applied-save（每次单击 fire-and-forget 地回写）；清洗都在 Host
       （70-config.js 的 normalizeAppliedRepos）。这一层管「跟谁走」。

       快速通道一层在浏览器：localStorage 一个 JSON 键存 { [sessionId]: 仓库绝对
       路径 }。后端账落地之前，第一帧先按它画，免得闪一帧工作区默认仓库；后端账
       落地以后端为准 —— 本页亲手单击选过的除外（liveRepos，本页的赢）。它是视图
       态，按面板尺寸 PANEL_SIZE_KEY 的先例进 localStorage，上限 50、按最近使用
       淘汰，不设过期。

       内存里的 sharedRepos 仍然是运行期的唯一真账，两层都是它的垫底。localStorage
       这份的读取懒一次：第一次用到时才碰 localStorage，之后以内存这份账为准（页面
       上问 sessionRepo 的频率不低，没必要反复解析同一份 JSON）。store 还拿不到时
       不算「读过」、下次再试 —— 刷新后的第一帧往往还没有人把 document 交进来，
       若把那一空读当成「确实没选过」缓存住，等 doc 到了也救不回来。 */
    /* 后端账的两份页内簿记（不持久，只活这一页）：
       liveRepos —— 本页亲手单击选过的会话：后端账不许覆盖它（adoptHostRepo 见了
       就退）。另一台浏览器记下的是昨天的事实，本页读者刚刚点的是现在的事实。
       appliedAsked —— 后端账问过一次的会话：不再问第二遍（chip 与面板谁先挂载
       都只发出一问）。 */
    const liveRepos = {}
    const appliedAsked = {}
    const APPLIED_REPOS_KEY = 'dsh.git-idea.applied-repos'
    /* 上限 50 个会话：一页同时开不了几个会话，但这个键跟着浏览器走一辈子，不设上限
       的话经年攒下的旧会话 id 就永远躺在里面。超出按最近使用淘汰 —— rememberRepo
       重写某会话时把它挪到队尾，淘汰永远从队首（最久没人碰的）开始。 */
    const APPLIED_REPOS_MAX = 50
    let appliedRepos = null

    function appliedReposMap() {
      if (appliedRepos !== null) return appliedRepos
      if (localStore(null) == null) return null
      const parsed = readStoredJSON(APPLIED_REPOS_KEY, null)
      const clean = {}
      if (parsed != null && typeof parsed === 'object') {
        const keys = Object.keys(parsed)
        for (let i = 0; i < keys.length; i += 1) {
          const value = parsed[keys[i]]
          /* 读入时清洗：键非空、值只要非空字符串。localStorage 是谁都能写的一块地，
             畸形账（别的版本、手改、半截）就当没这条，绝不把别的东西喂给下游；空串
             本来就是删除语义，读进来直接等于没有。 */
          if (keys[i].length > 0 && typeof value === 'string' && value.length > 0) clean[keys[i]] = value
        }
      }
      appliedRepos = clean
      return appliedRepos
    }

    /* Every surface that has just been handed a document loads this layer, same
       as it loads the panel size and the settings. The chip mounts on every page
       long before the panel is opened, so by the time anything asks sessionRepo
       with a store in reach, the account is already on hand — the panel's very
       first render reads sessionRepo into its initial state, too late for later
       loads to reach it. A non-empty account bumps the applied signal exactly
       once: surfaces that rendered their first frame before the store existed
       (the chip reads sessionRepo in render) get to re-read it and re-point
       their watcher at the restored repository. */
    function loadAppliedRepos(doc) {
      localStore(doc)
      if (appliedRepos !== null) return
      const loaded = appliedReposMap()
      if (loaded === null) return
      if (Object.keys(loaded).length > 0) {
        repoApplied += 1
        repoAppliedSignal.notify()
      }
    }

    function sessionRepo(sessionId) {
      if (sessionId === undefined || sessionId === null) return ''
      const mine = sharedRepos[sessionId]
      if (typeof mine === 'string') return mine
      /* 内存没有这一格：查持久化层。多数调用点赶到时账已在（chip 一挂就把 doc 交给
         loadAppliedRepos 了）；万一 store 还不在，这一问安静地答空 —— 与持久化层
         出现之前的答法一字不差。 */
      const stored = appliedReposMap()
      const value = stored !== null ? stored[sessionId] : undefined
      return typeof value === 'string' ? value : ''
    }
    /* 快速通道那份账的写入，提炼成一个小函数：rememberRepo（单击）与
       adoptHostRepo（后端账落地）都要它，LRU 的语义只写一遍。 */
    function storedAppliedPut(sessionId, next) {
      const stored = appliedReposMap()
      if (stored === null) return
      if (next.length > 0) {
        /* 先删再插：普通对象的键序就是这份账的「最近使用」序，重插即挪到队尾，
           淘汰从队首开始 —— 最久没人碰的会话先让位。 */
        delete stored[sessionId]
        stored[sessionId] = next
        const keys = Object.keys(stored)
        for (let i = 0; i < keys.length - APPLIED_REPOS_MAX; i += 1) delete stored[keys[i]]
      } else {
        /* 空串是删除语义：与内存格同一条路，盘上也不留这一格。 */
        delete stored[sessionId]
      }
      writeStoredJSON(APPLIED_REPOS_KEY, stored)
    }

    /* 后端那份权威账的回写：fire-and-forget，失败只进控制台，绝不影响主流程 ——
       单击已经生效，存不进配置不能把它变成一次操作失败（saveDraft 同一条规矩）。
       两条路共用：真选择（正常路径），与第一次亲手点到同一个值的重申。 */
    function saveAppliedToHost(sessionId, next) {
      callHost('git/repo-applied-save', { sessionId: sessionId, repo: next }).then(function (result) {
        if (result == null || result.ok !== true) {
          console.warn('dsh-git-idea: 生效仓库存进后端配置失败:', result != null && result.error != null ? String(result.error) : 'unknown')
        }
      }, function (failure) {
        console.warn('dsh-git-idea: 生效仓库存进后端配置失败:', failureText(failure))
      })
    }

    function rememberRepo(sessionId, next) {
      if (sessionId === undefined || sessionId === null) return
      const previous = sessionRepo(sessionId)
      const firstLive = !(String(sessionId) in liveRepos)
      /* 同值早退：不重复通知，也不写盘 —— 盘上的字节是「读者做过一次真选择」的
         账，一个没变成别的值的重申不配留痕。唯一的例外是第一次亲手点到同一个值：
         内存里一致不代表后端账也一致 —— 那可能正是另一台浏览器改过的旧值，等刷新
         后被 adoptHostRepo 盖回来，就成了「切了多次老是变回去」的另一种形态。所以
         这一次要把 liveRepos 立起来、同值也往后端递一次（重申式单击要让后端也认
         它），屏幕上没有任何变化，不通知。 */
      if (previous === next) {
        if (next.length > 0 && firstLive === true) {
          liveRepos[String(sessionId)] = true
          saveAppliedToHost(sessionId, next)
        }
        return
      }
      if (next.length > 0) sharedRepos[sessionId] = next
      else delete sharedRepos[sessionId]
      /* 本页亲手点过的记号：立一次就够，之后后端账不许再覆盖这个会话。 */
      liveRepos[String(sessionId)] = true
      /* 盘上的账（快速通道）与内存同进退：store 不在（还没人交 doc、或 localStorage
         被私隐模式拒了）就只记内存 —— 与持久化层出现之前的行为完全一致；store 在，
         这次单击换来的选择立刻落盘，刷新、重连、切走再切回来都还是它。 */
      storedAppliedPut(sessionId, next)
      repoApplied += 1
      repoAppliedSignal.notify()
      saveAppliedToHost(sessionId, next)
    }

    /* 后端账落地，接回本页（收养）：ensureAppliedRepo 问到的那份账里记着读者上次
       在这个工作区选定的仓库，把它写进 sharedRepos、快速通道跟着对齐，applied
       信号一响，chip 与面板都换过去 —— 等价于「带着上次的选择打开这一页」。两条
       刻意的「不」：不标 liveRepos（这不是本页的单击，只是把别处记下的事实搬
       过来）；不回写后端（账本来就从后端来，回写会让两页互相追着写，死循环）。 */
    function adoptHostRepo(sessionId, repo) {
      const value = text(repo)
      /* 后端没记过（空串）= 维持现状：回落到工作区默认仓库，与没有这一层时一字不差。 */
      if (value.length === 0) return
      /* 本页亲手选过，本页的赢。 */
      if (liveRepos[String(sessionId)] === true) return
      /* 账已一致：一个字节不动、不通知。 */
      if (sessionRepo(sessionId) === value) return
      sharedRepos[sessionId] = value
      storedAppliedPut(sessionId, value)
      repoApplied += 1
      repoAppliedSignal.notify()
    }

    /* 问一次后端账（每个会话只问一次，appliedAsked 去重）。 */
    function ensureAppliedRepo(sessionId) {
      if (sessionId === undefined || sessionId === null) return
      const key = String(sessionId)
      if (appliedAsked[key] === true) return
      appliedAsked[key] = true
      callHost('git/repo-applied', { sessionId: sessionId }).then(function (data) {
        if (data == null || data.ok !== true) return
        if (data.stale === true) return
        adoptHostRepo(sessionId, text(data.repo))
      }, function () {
        /* 后端账读不到（旧版 Host 还没有这个方法、运输层断着）就安静维持现状 ——
           与没有这一层时一字不差。 */
      })
    }

    /* 这个会话本页有没有亲手选过仓库（面板收养 effect 的让路条件）。 */
    function liveRepoChosen(sessionId) {
      return sessionId == null ? false : liveRepos[String(sessionId)] === true
    }

    /* The same answer for the one surface that has no session of its own: the
       global half of the config pane reads it when it is rendered outside the
       panel — and it must not name a *path* either, because the Host is the one
       that resolves a session's workspace (see `repoFrom` in the Host half). So
       what is remembered here is only the id, and that surface hands it back to
       the Host: the same resolution, the same sandbox policy, one source of
       truth. */
    let lastSessionId = ''
    const lastSessionSignal = createSignal(function () { return lastSessionId })
    const useLastSession = lastSessionSignal.use

    function rememberSession(sessionId) {
      if (sessionId === undefined || sessionId === null) return
      const one = String(sessionId)
      if (one.length === 0 || one === lastSessionId) return
      lastSessionId = one
      lastSessionSignal.notify()
    }

    /* ── panel geometry ──

       Zero means "follow the composer width / 74vh", which stays the default;
       the first drag switches to explicit pixels.

       ── 账本按工作区分格 ──

       面板尺寸过去是全局单格（PANEL_SIZE_KEY 一份 JSON 走天下）；历史页分栏宽度
       进来以后，尺寸与分栏一起改成「一个工作区一格」。工作区键的选型：**生效仓库
       的绝对路径**（GitPanel 里的 effectiveRepo：appliedRepo 优先，其次 Host 解析出
       的 work.repo）。理由：

       · 跨会话稳定 —— 同一工作区新开会话，Host 解析出的都是同一个目录，账自然还
         认得；sessionId 每个会话都换，绝不能当键（63-storedlists.js 的 repo-lists
         按会话 id 存是因为语义本来就是「这个会话扫到的清单」，与这里不同）；
       · 与后端两份「按工作区」的账同口径 —— appliedRepos（70-config.js 的
         repoKeyOf）与 branchHistory（79c-branchhistory.js 拿 cwd 当键）都以工作区
         路径为键，读者拿同一条路径在哪儿都能对上；
       · 读者在面板里亲手选过别的仓库时，effectiveRepo 就是眼前正在看的那块地，
         尺寸与分栏跟着它走，比跟着会话最初的目录更贴「工作区」的语义。

       键还没解析出来（空串）时不上账也不落盘：面板此刻还没「在工作区里」，画的是
       模块现值（新页面天然就是默认账），等 appliedRepo/work.repo 落地那一刻再上。 */
    const PANEL_SIZE_KEY = 'dsh.git-idea.panel'   /* 旧全局单格：只读作迁移兜底，新账不再写它 */
    let panelSize = { w: 0, h: 0 }
    let panelSizeLoaded = false
    const panelSizeSignal = createSignal(function () { return panelSize })

    function publishPanelSize(next) {
      panelSize = next
      panelSizeSignal.notify()
    }

    /* 旧全局账的一份只读快照：某个工作区还没有自己的账时，面板尺寸回落到它 ——
       老读者升级后第一次打开面板，还是他拖过的那个大小，不是闪回默认。分栏宽度
       没有旧账可迁（这版之前不存在持久化），一律回落默认值。 */
    let panelSizeLegacy = { w: 0, h: 0 }

    function loadPanelSize(doc) {
      if (panelSizeLoaded) return
      panelSizeLoaded = true
      localStore(doc)
      const parsed = readStoredJSON(PANEL_SIZE_KEY, null)
      if (parsed != null && typeof parsed.w === 'number' && typeof parsed.h === 'number') {
        panelSizeLegacy = { w: parsed.w, h: parsed.h }
      }
    }

    /* ── 历史页分栏（80-panel.js 的两道竖向分割线）与工作区账本 ──

       left = 左栏（.dsh-git-left）宽度、detail = 详情栏（.dsh-git-detail）宽度，
       像素整型；默认值就是 CSS 里的现值（46-css.js 的 208 / 280）—— 没有账的工作区
       画出来和今天一字不差。上下限在拖动端（80-panel.js，按 body 现宽再钳）与读入
       清洗（下面）各守一遍。 */
    const LOG_SPLIT_LEFT_DEFAULT = 208
    const LOG_SPLIT_DETAIL_DEFAULT = 280
    const LOG_SPLIT_LEFT_MIN = 160      /* 分支树一列还读得动的下限 */
    const LOG_SPLIT_LEFT_MAX = 420
    const LOG_SPLIT_DETAIL_MIN = 200    /* 文件列表还读得动的下限 */
    const LOG_SPLIT_DETAIL_MAX = 480
    /* 主列表至少还要留一列读得动的：54-changes.js 量法表里的同一个数
       （560 = 280 + 280），拖动端拿它保住中间那列。 */
    const LOG_SPLIT_MAIN_MIN = 280

    let logSplit = { left: LOG_SPLIT_LEFT_DEFAULT, detail: LOG_SPLIT_DETAIL_DEFAULT }
    const logSplitSignal = createSignal(function () { return logSplit })

    function publishLogSplit(next) {
      logSplit = next
      logSplitSignal.notify()
    }

    /* 一个分栏宽度的读入清洗：非负有限数字先 parseFloat 取整，再钳进 [min, max]；
       不是数就回落默认 —— localStorage 是谁都能写的一块地，清洗即读入的合同。 */
    function clampSplitWidth(value, fallback, min, max) {
      const n = parseFloat(value)
      if (!isFinite(n)) return fallback
      return Math.round(Math.max(min, Math.min(n, max)))
    }

    function sanitizeWorkspaceLayoutEntry(value) {
      if (value == null || typeof value !== 'object') return null
      const data = value.data
      if (data == null || typeof data !== 'object') return null
      const w = parseFloat(data.w)
      const h = parseFloat(data.h)
      return {
        data: {
          left: clampSplitWidth(data.left, LOG_SPLIT_LEFT_DEFAULT, LOG_SPLIT_LEFT_MIN, LOG_SPLIT_LEFT_MAX),
          detail: clampSplitWidth(data.detail, LOG_SPLIT_DETAIL_DEFAULT, LOG_SPLIT_DETAIL_MIN, LOG_SPLIT_DETAIL_MAX),
          /* w/h 沿用面板尺寸的老语义：0 = 跟随 composer；负数或不是数都算 0。 */
          w: isFinite(w) && w > 0 ? Math.round(w) : 0,
          h: isFinite(h) && h > 0 ? Math.round(h) : 0,
        },
        at: typeof value.at === 'number' && isFinite(value.at) ? value.at : 0,
      }
    }

    /* 工作区账本的盘上形状与先例同一套（63-storedlists.js 的 createStoredListLayer）：
       { [工作区路径]: { data: { left, detail, w, h }, at } }，懒加载一次、读入逐条
       清洗、LRU 先删再插队尾、队首淘汰、localStorage 拿不到或写失败静默只留内存、
       不设 TTL。容量 30（先例区间 10~50 的中段）：尺寸加两道分栏一人一份，常用仓库
       三十开外才挤掉最久没人碰的那格。 */
    const WORKSPACE_LAYOUT_KEY = 'dsh.git-idea.workspace-layout'
    const WORKSPACE_LAYOUT_MAX = 30
    const workspaceLayoutStored = createStoredListLayer(WORKSPACE_LAYOUT_KEY, WORKSPACE_LAYOUT_MAX, sanitizeWorkspaceLayoutEntry)

    /* 当前上账的工作区（'' = 还没解析出来）。 */
    let layoutWorkspace = ''

    /* 把某个工作区的账摆上来：面板尺寸与分栏宽度一起 publish，两份 signal 的读者
       （面板的 size / split）同一帧跟上。这个工作区还没有自己的账时，尺寸回落旧
       全局那份（panelSizeLegacy，迁移兜底），分栏回落默认值。 */
    function applyWorkspaceLayout(workspaceKey) {
      const key = text(workspaceKey)
      if (key.length === 0 || key === layoutWorkspace) return
      layoutWorkspace = key
      const stored = workspaceLayoutStored.get(key)
      publishPanelSize(stored != null
        ? { w: stored.w, h: stored.h }
        : { w: panelSizeLegacy.w, h: panelSizeLegacy.h })
      publishLogSplit(stored != null
        ? { left: stored.left, detail: stored.detail }
        : { left: LOG_SPLIT_LEFT_DEFAULT, detail: LOG_SPLIT_DETAIL_DEFAULT })
    }

    /* 当前工作区落一整格账：面板尺寸 + 两道分栏一起写（一次拖动落一次整格，四样
       数永远互相对得上）。空键（工作区还没解析出来）时这里就挡住 —— 不可归属的账
       宁可不落盘；写失败静默只留内存（先例同一条）。 */
    function saveWorkspaceLayout() {
      if (layoutWorkspace.length === 0) return
      workspaceLayoutStored.put(layoutWorkspace, {
        left: logSplit.left, detail: logSplit.detail, w: panelSize.w, h: panelSize.h,
      })
    }

    /* 边角 grip（80-panel.js 的 startDrag）与配置页「恢复默认尺寸」的落账口 —— 旧名
       保留、调用点一字不动：现在落的是当前工作区那一格。 */
    function savePanelSize() {
      saveWorkspaceLayout()
    }

    /* ── fetch 新分支高亮账（50-log.js 分支行上的「闪一下」）──

       插件内的 fetch 动作成功之后，由 armBranchFetchBaseline 把 fetch 前的分支名集合
       钉下来 → bump 推着 git/refs 重读，答复到达时 settleBranchFetch 结算净新增 →
       新名字进 branchHighlights → RefTree 的分支行查 branchHighlightNamesOf 挂上
       dsh-git-branch-new（46-css.js 的一次性淡出动画）→ 定时清扫到点把集合摘掉，
       行回归无高亮。

       三个 arm 入口，全是「成功之后、refs 重读之前」：
         · 80-panel.js 的 runOp 成功回调（顶栏 ⇣ 与它右键的取全量 / 浅取历史）：先钉
           基线再 bump；
         · 80-panel.js 的 ctxFetchRemote 成功回调 onOk（分支行右键「更新这个远端」）：
           bump 之后同步 arm —— bump 只推 freshAt，那次重读要等下一次 effect 才发请求，
           所以 arm 仍然早于它，与前者等价；
         · 70-branchpicker.js 的 runCardSync 成功分支（chip 分支卡上的 ⇣）。
       没有第四个入口，也没有「发请求前就 arm」的入口：失败一律不 arm，不留一份要等
       别人来结算的陈账。

       三条刻意的边界，都对应「别把不是新分支的东西闪出来」：
         · 基线读不到（该仓库从未读过 refs —— 面板从没打开过、或上次读失败）时
           arm 记 null，settle 直接丢弃 —— 没有 fetch 前集合就不高亮任何东西；
         · fetch 前集合为空（刚 init 的空库，第一次 fetch 把全部远端分支创建出来）
           时 settle 也丢弃 —— 那不是「新增」，是「从无到有」，全量闪一遍是噪音；
         · 只有 git/fetch 成功才 arm：外部 CLI 改 refs、pull/tag/建分支都不 arm，
           没有 fetch 动作标记就不把别的变化当成新分支。

       名字口径与分支树现有行完全一致（host 66-refs.js）：本地分支取答复 local 各项
       的 data（short 名，如 main），远端跟踪分支取 remote 各组 refs 各项的 data
       （带远端前缀，如 origin/main）—— 树里叶子行显示与右键菜单用的正是这两个
       data（50-log.js 的 text(node.data)），同名远端跟踪分支与本地分支天然各算
       一行，不发明第二套口径。current 不收：那是 unborn 推导不是 ref，真实当前
       分支本来就在 local 里。集合按仓库绝对路径分格，切生效仓库时
       markBranchHighlightScope 把别的格清掉（切仓库即失效）。

       高亮是内存账，不进 localStorage：它是即时反馈，刷新页面即失正合「非常驻」
       的本意；集合行数（一次 fetch 的净新增）远够小，也不值得占盘。TTL 与
       46-css.js 的 dsh-git-branch-new 动画时长同一个数（6s 量级）—— 动画播完停在
       透明（fill-mode forwards），账摘掉时行上没有任何可察觉的跳变。 */
    const BRANCH_HIGHLIGHT_TTL_MS = 6000

    /* { [仓库绝对路径]: { names: { 分支名: true }, at: 写入时刻 } }，names 按上文的
       口径装净新增的分支名；at 供清扫判断，格子合并（连续两次 fetch）时更新。 */
    let branchHighlights = {}
    let branchHighlightVersion = 0
    const branchHighlightSignal = createSignal(function () { return branchHighlightVersion })
    const useBranchHighlights = branchHighlightSignal.use

    /* 挂起的 fetch 基线：{ [仓库路径]: { before: 名字集 | null, at } }。before 为
       null = fetch 时手里没有该仓的 refs 答复（上文边界一）。同仓连续两次 fetch
       时后一次覆盖前一次 —— 前一次的基线与后一次相等（fetch 只增不减 refs，两次
       arm 之间内存账没变过），覆盖不丢东西。 */
    const branchFetchArms = {}

    /* 挂着的清扫定时器（拆销函数，hoverTimer 同款存法）与「当前生效仓库」：后者
       让切仓库的失效只写一处判断（80-panel.js 的 refs effect 每次重跑都调
       markBranchHighlightScope，同仓重入是常事，不能每次都清一遍账）。 */
    let branchHighlightTimer = null
    let branchHighlightScope = ''

    /* 一份 git/refs 答复里的全部分支名（口径见段注释）：答复坏（null / ok!==true）
       返回 null，调用方据此把基线记成「不可知」。空库（刚 init）返回空对象 ——
       「读过但一个分支都没有」与「没读过」是两件事，settle 分别按边界一/二处理。 */
    function refNamesOfRefsReply(data) {
      if (data == null || data.ok !== true) return null
      const names = {}
      const local = Array.isArray(data.local) ? data.local : []
      for (let i = 0; i < local.length; i += 1) {
        const name = text(local[i] != null ? local[i].data : '')
        if (name.length > 0) names[name] = true
      }
      const remote = Array.isArray(data.remote) ? data.remote : []
      for (let i = 0; i < remote.length; i += 1) {
        const group = remote[i]
        const refs = group != null && Array.isArray(group.refs) ? group.refs : []
        for (let k = 0; k < refs.length; k += 1) {
          const name = text(refs[k] != null ? refs[k].data : '')
          if (name.length > 0) names[name] = true
        }
      }
      return names
    }

    /* fetch 动作的成功回调里调用：必须落在 settle 要用的那份 refs 答复被改写之前 ——
       三个入口都早于 bump 推的那次 git/refs 重读（bump 只推 freshAt，重读要等下一次
       effect 才发请求），所以「先钉基线再 bump」与「bump 之后同步钉」两种摆法都对。
       基线取 refsTreeStored（63-storedlists.js）里该仓最近一份 ok 答复：它正是「fetch
       前最后已知」的那份 —— 面板与盘账同拍更新，fetch 本身不改它。仓库路径为空
       （面板还没落到任何工作区、卡片归属不了仓库）时不 arm：归属不了的账宁可不立。 */
    function armBranchFetchBaseline(repo) {
      const key = text(repo)
      if (key.length === 0) return
      branchFetchArms[key] = { before: refNamesOfRefsReply(refsTreeStored.get(key)), at: Date.now() }
    }

    /* 一份 refs 答复到达时调用（80-panel.js 两条 refs 读路的 then 里，单仓库与
       多选各一处）。按请求键与答复自报的仓库路径（data.repo，Host 解析后的实际
       cwd，与请求路径可能有符号链接之类的名字差）找到挂起的 arm，谁在用谁；命中
       即删（一次 arm 只结算一次，两条读路先后到达同一仓库的答复是常态，第二条
       到时 arm 已不在，自然无事）。 */
    function settleBranchFetch(repoKey, data) {
      const requested = text(repoKey)
      const answered = data != null ? text(data.repo) : ''
      const armKey = branchFetchArms[requested] !== undefined ? requested
        : (branchFetchArms[answered] !== undefined ? answered : null)
      if (armKey === null) return
      const arm = branchFetchArms[armKey]
      delete branchFetchArms[armKey]
      /* 边界一：fetch 时手里没有基线（从未读过 refs / 上次读失败）—— 不高亮。 */
      if (arm == null || arm.before === null) return
      /* 边界二：fetch 前是空库 —— 第一次 fetch 创建出来的全部远端分支不算新增。
          答复本身坏（ok!==true）时同样什么都不做：arm 已删，下一次 fetch 会重新
          arm，不为一次读失败留下陈账。 */
      const before = arm.before
      let beforeCount = 0
      const beforeKeys = Object.keys(before)
      for (let i = 0; i < beforeKeys.length; i += 1) if (before[beforeKeys[i]] === true) beforeCount += 1
      if (data == null || data.ok !== true || beforeCount === 0) return
      const after = refNamesOfRefsReply(data)
      if (after === null) return
      const afterKeys = Object.keys(after)
      const fresh = {}
      let freshCount = 0
      for (let i = 0; i < afterKeys.length; i += 1) {
        const name = afterKeys[i]
        if (after[name] === true && before[name] !== true) { fresh[name] = true; freshCount += 1 }
      }
      if (freshCount === 0) return
      /* 归属双写：请求键（渲染查询用的就是它）与答复键（Host 的 cwd）各落一格，
         同一份 names 对象，两键相同时只写一次。写入是这条链上唯一改账的口，清扫
         定时器与重绘通知也只在这里排/发 —— RefTree 的分支行挂上类名靠的是这一次
         通知，6 秒后摘掉靠的是这一次排的 sweep（TTL 与 46-css.js 的动画时长同一个
         数：动画播完停在透明，账摘掉时没有任何跳变）。 */
      putBranchHighlightCell(requested, fresh)
      if (answered.length > 0 && answered !== requested) putBranchHighlightCell(answered, fresh)
      branchHighlightVersion += 1
      branchHighlightSignal.notify()
      scheduleBranchHighlightSweep(BRANCH_HIGHLIGHT_TTL_MS)
    }

    /* 落一格高亮：格子已开（上一批还没淡完）就把新名字并进去、at 挪到现在 —— 旧
       名字的动画此时多半已播完停在透明，推迟摘除没有可察觉的视觉；同名分支只在
       第一次进集合（对象键语义天然去重），「同名只闪一次」由这一半保证。 */
    function putBranchHighlightCell(repo, names) {
      const key = text(repo)
      if (key.length === 0 || names == null) return
      const existing = branchHighlights[key]
      if (existing != null) {
        Object.assign(existing.names, names)
        existing.at = Date.now()
        return
      }
      branchHighlights[key] = { names: names, at: Date.now() }
    }

    /* 渲染查询（50-log.js 的分支行）：该仓库有挂着的高亮就返回名字集，否则 null。
       调用方（RefTree）拿它判分支行要不要挂 dsh-git-branch-new。 */
    function branchHighlightNamesOf(repo) {
      const key = text(repo)
      if (key.length === 0) return null
      const cell = branchHighlights[key]
      return cell != null ? cell.names : null
    }

    /* 切生效仓库的失效（需求口径「切仓库即失效」）：80-panel.js 的 refs effect 每次重跑
       都报一声当前的仓库，这里的 lastSeen 判断把「同仓重入」挡在清账之外 —— 只有
       真的换仓才把别的格清掉。多选视图不算切仓：appliedRepo 没动，别的仓的高亮在
       自己的 TTL 里走完自己的淡出。 */
    function markBranchHighlightScope(repo) {
      const key = text(repo)
      if (key.length === 0 || key === branchHighlightScope) return
      branchHighlightScope = key
      const keys = Object.keys(branchHighlights)
      let changed = false
      for (let i = 0; i < keys.length; i += 1) {
        if (keys[i] !== key) { delete branchHighlights[keys[i]]; changed = true }
      }
      if (changed === true) {
        branchHighlightVersion += 1
        branchHighlightSignal.notify()
      }
    }

    /* 清扫：只摘到龄的格（每格的 at 独立），没到龄的续排最近的一次到点。写入时
       一律按满 TTL 重排即可 —— sweep 到点自会续，不用写入端算剩余时间。 */
    function scheduleBranchHighlightSweep(delay) {
      if (branchHighlightTimer != null) branchHighlightTimer()
      branchHighlightTimer = timerOf().timeout(sweepBranchHighlights, delay)
    }

    function sweepBranchHighlights() {
      branchHighlightTimer = null
      const now = Date.now()
      const keys = Object.keys(branchHighlights)
      let changed = false
      let next = 0
      for (let i = 0; i < keys.length; i += 1) {
        const cell = branchHighlights[keys[i]]
        if (cell == null) { delete branchHighlights[keys[i]]; changed = true; continue }
        const age = now - cell.at
        if (age >= BRANCH_HIGHLIGHT_TTL_MS) { delete branchHighlights[keys[i]]; changed = true }
        else if (next === 0 || BRANCH_HIGHLIGHT_TTL_MS - age < next) next = BRANCH_HIGHLIGHT_TTL_MS - age
      }
      if (changed === true) {
        branchHighlightVersion += 1
        branchHighlightSignal.notify()
      }
      if (next > 0) scheduleBranchHighlightSweep(next)
    }
