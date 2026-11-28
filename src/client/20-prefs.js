    /* ── preferences, layer one: this browser ──

       Appearance and cadence only. Anything that describes what Git should DO
       lives in layer two below, because it is a property of the plugin rather
       than of whoever is looking at it. The harness Host does expose a
       `settings` service, but registering a namespace there needs a schemastery
       schema and a dynamic Host half gets no schemastery; the slot contract for
       a contributed settings entry also says outright that copy, current value
       and write path belong to the contributor. */

    const SETTINGS_KEY = 'dsh.git-idea.settings'
    const SETTINGS_DEFAULTS = {
      watchChip: true,
      hoverSwitch: true,
      /* Which of the two changes views the panel opens in: the directory tree
         (IDEA's default) or the flat list of paths. A preference of this browser
         rather than of the plugin — it is about how someone reads a diff, not
         about what git should do. */
      changesView: 'tree',
      /* 配置页（80-panel.js）停在两档作用域的哪一档：'project' | 'global'。同样是
         这个浏览器自己的读法偏好，与仓库、与插件都无关。 */
      configScope: 'project',
      /* 差异视图的「回车符」开关（55-diff.js）：勾上后行尾的 \r 画成 ⏎ 并参与
         词级高亮 —— 这是「怎么读一个补丁」的偏好，不是 git 该做什么，所以落在
         这一层。默认不勾：绝大多数仓库用 LF，多一个字形只是噪音。 */
      diffShowCr: false,
      /* ── 行号右键菜单（55-diff.js）的外观四开关，与 diffShowCr 同一层同一批理由
         （怎么读一个补丁是这个浏览器的偏好）──
         diffShowWs：行内空格画中点、制表符画箭头（::after 覆盖在原字符上，正文
           一字不变，复制到的还是原字符）。默认不勾。
         diffShowNo：行号列显隐（默认开 —— 行号是差异视图的坐标）。隐藏后右键
           记号格还能打开同一个菜单，不会把自己锁在外面。
         diffIndentGuides：按前导空白画缩进参考线（每 4 格一条，制表符按 8 格算）。
           默认不勾。
         diffWrap：长行折行（white-space pre→pre-wrap + 长词可断），行高自适应；
           默认不勾（单行横向滚动是原样）。 */
      diffShowWs: false,
      diffShowNo: true,
      diffIndentGuides: false,
      diffWrap: false,
      /* 差异视图的「按行暂存」模式（55-diff.js）：勾上后每一处改动、每一段前面都
         出现一只框，选中的行单独进/出索引。与回车符同一层同一个理由 —— 这是
         「怎么读、怎么处理这个补丁」的偏好，记在这个浏览器里；一次翻转让后面打开
         的文件也按这个模式来，不用逐文件再点一次。默认关（整文件暂存是常态，框
         只在要挑行的时候才有价值）。 */
      diffLinePick: false,
      /* 全部差异页的「上下文行」勾选（55b-diffall.js）：默认不勾 = 按 -U0 只显示
         差异行。与上面几个同一个层、同一个理由（怎么读补丁是这个浏览器的偏好），
         勾过一次之后后面进来都按这个读法。 */
      diffAllContext: false,
      /* 对话框（输入框那颗分支芯片）里放哪些网络键：「放入对话框」的账。
         次序固定为 fetch → pull → rebase → push（画的时候也按这个次序，与加入的
         先后无关）；上限就是这四个动作本身。默认只放 push —— 输入框那一行每多
         一颗键都在跟输入框抢宽度。旧存档里没有这一格时回默认。 */
      dialogNetKeys: ['push'],
    }
    /* 四个网络键的固定次序：顶栏从左到右就是这一条，对话框芯片照它画。
       写在这里而不是画的地方 —— 归一化、进/出切换、芯片渲染三处必须同一份。 */
    const NET_KEY_ORDER = ['fetch', 'pull', 'rebase', 'push']
    let gitSettings = Object.assign({}, SETTINGS_DEFAULTS)
    let settingsLoaded = false
    const settingsSignal = createSignal(function () { return gitSettings })
    const useGitSettings = settingsSignal.use

    function normalizeSettings(raw) {
      const out = Object.assign({}, SETTINGS_DEFAULTS)
      if (raw == null || typeof raw !== 'object') return out
      out.watchChip = raw.watchChip !== false
      out.hoverSwitch = raw.hoverSwitch !== false
      out.changesView = raw.changesView === 'flat' ? 'flat' : 'tree'
      out.configScope = raw.configScope === 'global' ? 'global' : 'project'
      out.diffShowCr = raw.diffShowCr === true
      out.diffShowWs = raw.diffShowWs === true
      out.diffShowNo = raw.diffShowNo !== false
      out.diffIndentGuides = raw.diffIndentGuides === true
      out.diffWrap = raw.diffWrap === true
      out.diffLinePick = raw.diffLinePick === true
      out.diffAllContext = raw.diffAllContext === true
      /* dialogNetKeys：旧存档没有这一格 → 默认 ['push']；有的话滤成固定次序、
         不认识的键丢掉、重复的合成一个。 */
      const asked = Array.isArray(raw.dialogNetKeys) ? raw.dialogNetKeys : SETTINGS_DEFAULTS.dialogNetKeys
      out.dialogNetKeys = NET_KEY_ORDER.filter(function (key) { return asked.indexOf(key) >= 0 })
      return out
    }

    /* Called by every surface that has just been handed a document, so a later
       save finds a store even if the surface that changed something is gone. */
    function loadSettings(doc) {
      localStore(doc)
      if (settingsLoaded) return
      settingsLoaded = true
      gitSettings = normalizeSettings(readStoredJSON(SETTINGS_KEY, null))
    }

    function saveSettings(next) {
      gitSettings = normalizeSettings(next)
      writeStoredJSON(SETTINGS_KEY, gitSettings)
      settingsSignal.notify()
    }

    /* 一颗键进/出对话框：写进本浏览器偏好（与悬停弹窗那条同一层、同一条落盘路）。
       放进来的位置由 NET_KEY_ORDER 决定，不由「先放进哪一颗」决定 —— 昨天先放的
       拉取不该让今天的两颗键换位置。认不出的键什么都不做（调用点都是四个已知的
       网络键，这里是兜底）。 */
    function toggleDialogNetKey(key) {
      if (NET_KEY_ORDER.indexOf(key) < 0) return
      const has = gitSettings.dialogNetKeys.indexOf(key) >= 0
      const next = has
        ? gitSettings.dialogNetKeys.filter(function (one) { return one !== key })
        : NET_KEY_ORDER.filter(function (one) {
          return one === key || gitSettings.dialogNetKeys.indexOf(one) >= 0
        })
      saveSettings(Object.assign({}, gitSettings, { dialogNetKeys: next }))
    }

    /* 这一颗键此刻在不在对话框里（右键菜单最后一项的文案与菜单项判断共用）。 */
    function inDialogNetKeys(key) {
      return gitSettings.dialogNetKeys.indexOf(key) >= 0
    }

    /* ── preferences, layer two: the plugin ──

       Kept apart from the browser-local half above, because these are properties
       of the plugin and not of whoever is looking at it: which branch a new
       repository starts on, and whether cherry-pick records its origin. They
       live in a file beside the deployment's own settings, owned by the Host
       half, so they travel across browsers and machines. As an ordinary plugin
       this is exactly what its config section would hold. */

    const PLUGIN_CONFIG_DEFAULTS = {
      initBranch: 'main', cherryPickRecord: false,
      /* 空 = 用部署 PATH 里的 git。 */
      gitPath: '',
      /* 远端 Windows 主机的 Git Bash 路径（ssh:// 会话 + cmd 方言主机的通道用）。
         空 = 自动发现。与 host 70-config.js 的 normalizeConfig 两边同款：缺省空串。 */
      remoteBashPath: '',
      /* 这三条是插件自己给 git 的实参，不是 git 设置的副本。 */
      fetchPrune: true, pullRebase: false, pushSetUpstream: false,
      /* 会话完成后的两件事（92-chip.js 听 DSH 会话状态，配置页在面板「配置」tab）。
         与 host 70-config.js 的 normalizeConfig 两边同款：缺省 true / false。 */
      refreshOnComplete: true, pushOnAllComplete: false,
      /* 手动登记的仓库清单（按工作区分组，24-repos.js / 61-repos.js）。这里必须跟着
         带上：配置页保存的是**整份**配置，客户端的归一化把它丢了的话，读者在配置页
         改一次 git 路径，手动仓库清单就没了。原样搬运、不做清洗 —— 那是 Host 那边
         normalizeConfig 的职责，两边各写一份迟早漂移。 */
      repos: {},
      /* 手动登记的「含仓库目录」（与 repos 平行，按工作区分组，24-repos.js /
         61-repos.js）。与 repos 同一条先例：配置页保存的是**整份**配置，客户端的
         归一化把它丢了的话，读者在配置页改一次 git 路径，登记的目录就全没了。
         原样搬运、不做清洗 —— 清洗是 Host 那边 normalizeRepoMap 的职责（两个键
         用同一个函数，形状相同）。 */
      repoDirs: {},
      /* 被隐藏的仓库（按工作区分组，24-repos.js 的行右键「隐藏这个仓库」/ 折叠标题行
         右键恢复，host 61-repos.js 的 readWorkspaceRepos 按它过滤清单）。与 repos /
         repoDirs 同一条先例：配置页保存的是**整份**配置，客户端的归一化把它丢了的
         话，读者在配置页改一次 git 路径，隐藏账就没了 —— 被藏起来的仓库会集体还魂。
         原样搬运、不做清洗 —— 清洗是 Host 那边 normalizeRepoMap 的职责（三个键同一
         个函数，形状相同）。 */
      hiddenRepos: {},
      /* 快捷命令（历史页 ⚡ 按钮，客户端 78-actions.js / host 78-actions.js）。和 repos
         不同，这一项两边都做归一化：它是读者直接编辑的清单，编辑器保存前要拿「合法
         条目 + 条数」做校验，Host 那份 normalizeConfig 是落盘前的最后一道关卡。 */
      quickCommands: [],
      /* 提交信息草稿（按生效仓库的根路径分键，80-panel.js 读写 / host 70-config.js
         归一化）。与 repos 同一条先例：配置页保存的是**整份**配置，客户端的归一化
         把它丢了的话，读者在配置页改一次 git 路径，各仓库写到一半的提交信息就全
         没了。原样搬运、不做清洗 —— 清洗是 Host 那边 normalizeDrafts 的职责。 */
      drafts: {},
      /* 推送被拒时的自动补救方式（仓库根路径 → 'merge' | 'rebase'，78-actions.js 的
         setRepoRemedy / repoRemedyOf 读写，host 70-config.js 的 normalizeSyncRemedy
         归一化）。与 drafts 同一条先例：配置页保存的是**整份**配置，客户端的归一化
         把它丢了的话，读者在配置页改一次 git 路径，各仓库选好的补救方式就全没了。
         原样搬运、不做清洗 —— 清洗是 Host 那边 normalizeSyncRemedy 的职责。 */
      syncRemedy: {},
      /* worktree → 主目录（host 65-worktree.js 的 git/wt-main-save 写、wtMainSnapshot
         读）。与 repos 同一条先例：配置页保存的是**整份**配置，客户端的归一化把它
         丢了的话，读者在配置页改一次 git 路径，手工纠正过的 worktree 主目录就全
         没了 —— 那正是主仓库被删/搬走后读者唯一亲手给对的答案。原样搬运、不做
         清洗 —— 清洗是 Host 那边 normalizeWorktreeMains 的职责。 */
      worktreeMains: {},
      /* worktreeMains 的来源账（host 65-worktree.js 映射命中后自动写、saveWorktreeMain
         同步维护）：键与本体一一对应，值 {via:'mapping', from, to, at} 说「这条答案
         是目录映射命中后 Host 自动记录的，当时命中的是哪条规则」。与 worktreeMains
         同一条先例：配置页保存的是**整份**配置，客户端的归一化把它丢了的话，读者
         在配置页改一次 git 路径，各 worktree「答案是怎么来的」的账就全没了 —— 说明
         页与配置页的来源小字从此说不出「自动记录（目录映射）」。原样搬运、不做
         清洗 —— 清洗是 Host 那边 normalizeWorktreeMainsMeta 的职责。 */
      worktreeMainsMeta: {},
      /* 生效仓库的跨浏览器记忆（按工作区分键，host 61-repos.js 的 appliedRepoSnapshot
         读、saveAppliedRepo 写）。与 repos 同一条先例：配置页保存的是**整份**配置，
         客户端的归一化把它丢了的话，读者在配置页改一次 git 路径，各工作区记住的
         生效仓库就全没了。原样搬运、不做清洗 —— 清洗是 Host 那边 normalizeAppliedRepos
         的职责。 */
      appliedRepos: {},
      /* worktree 的目录映射（host 65-worktree.js 识别主目录时套用，编辑器在
         79-globalconfig.js 的「worktree」组）。与 repos 同一条先例：配置页保存的是
         **整份**配置，客户端的归一化把它丢了的话，读者在配置页改一次 git 路径，
         手工配好的目录映射就全没了。原样搬运、不做清洗 —— 清洗是 Host 那边
         normalizeWorktreeDirMappings 的职责（quickCommands 那种「两边都归一化」
         是编辑器要当场数条数校验的特例，这里的编辑器只拦「条数」，形状交给 Host）。 */
      worktreeDirMappings: [],
      /* 分支会话历史的三格（host 79c-branchhistory.js 注入与登记；开关编辑器在
         79-globalconfig.js 的「分支会话历史」组与 chip 上的小滑块，提示词编辑器在
         80-panel.js 的项目配置档）。与 repos 同一条先例：配置页保存的是**整份**
         配置，客户端的归一化把它们丢了的话，读者在配置页改一次 git 路径，各工作区
         的开关、各分支的专用提示词与按分支记下的会话账就全没了。原样搬运、不做
         清洗 —— 清洗是 Host 那边 normalizeBranch* 的职责。 */
      branchHistory: { defaultOn: false, maxSessions: 20, workspaces: {} },
      branchPrompts: {},
      branchSessions: {},
      /* 远程 transport 的判定记录（host 11-remote.js 首次判定后写、70-config.js
         归一化）。与 repos 同一条先例：配置页保存的是**整份**配置，客户端的
         归一化把它丢了的话，读者在配置页改一次 git 路径，各远端工作区「首次
         判定、永久记录」的账就全没了 —— 下一次读全都重新探测。原样搬运、不做
         清洗 —— 清洗是 Host 那边 normalizeRemoteTransports 的职责。 */
      remoteTransports: {},
      /* ── GitHub Actions（面板「Actions」页签，客户端 71-gh-pane.js / host
          71-gh-http.js）。五格与 repos 同一条先例：ghToken 在客户端永远只有哨兵
          {saved:true, tail:'abcd4'} 或空串（真值只住 Host 那份 dsh-git-idea.json，
          git/config 的答复里就被换掉了）；ghOAuthClientId / ghProxy 是读者手填的
          两格文本；ghRepos（工作区 → "owner/repo" 覆盖）与 ghWorkflows（工作区 →
          yaml 路径数组）照 appliedRepos 的 map 形状。全部原样搬运、不做清洗 ——
          清洗是 Host 那边 cleanGhToken / normalizeGhRepos / normalizeGhWorkflows
          的职责。 */
      ghToken: '',
      ghOAuthClientId: '',
      ghProxy: '',
      ghRepos: {},
      ghWorkflows: {},
    }
    let pluginConfig = Object.assign({}, PLUGIN_CONFIG_DEFAULTS)
    let pluginConfigPath = ''
    let pluginConfigLoaded = false
    let pluginConfigError = ''
    const pluginConfigSignal = createSignal(function () { return pluginConfig })
    const usePluginConfig = pluginConfigSignal.use

    /* 每次**Host 确认过**的配置计数。屏幕上那份草稿是即时的（`savePluginConfig` 当场
       改内存，400ms 后才落盘），所以「问 Host 一件事」不能挂在草稿上：挂上去的话每敲
       一个键都是一次询问，而且问到的是 Host 手里那份还没更新的配置 —— 真机上量到的
       是界面永远慢一步。这个计数只在答复带着配置回来时才动（初次读取、保存成功）。 */
    let pluginConfigCommitted = 0
    const pluginConfigCommittedSignal = createSignal(function () { return pluginConfigCommitted })
    const usePluginConfigCommitted = pluginConfigCommittedSignal.use

    function normalizePluginConfig(raw) {
      const out = Object.assign({}, PLUGIN_CONFIG_DEFAULTS)
      if (raw == null || typeof raw !== 'object') return out
      if (typeof raw.initBranch === 'string') out.initBranch = raw.initBranch.trim().slice(0, 120)
      out.cherryPickRecord = raw.cherryPickRecord === true
      if (typeof raw.gitPath === 'string') out.gitPath = raw.gitPath.trim().slice(0, 400)
      if (typeof raw.remoteBashPath === 'string') out.remoteBashPath = raw.remoteBashPath.trim().slice(0, 400)
      out.fetchPrune = raw.fetchPrune !== false
      out.pullRebase = raw.pullRebase === true
      out.pushSetUpstream = raw.pushSetUpstream === true
      out.refreshOnComplete = raw.refreshOnComplete !== false
      out.pushOnAllComplete = raw.pushOnAllComplete === true
      /* repos 见上面 PLUGIN_CONFIG_DEFAULTS 里的说明：原样搬运，Host 那边负责清洗。 */
      out.repos = raw.repos != null && typeof raw.repos === 'object' && !Array.isArray(raw.repos) ? raw.repos : {}
      /* repoDirs 同 repos 一条先例：原样搬运，Host 那边负责清洗。 */
      out.repoDirs = raw.repoDirs != null && typeof raw.repoDirs === 'object' && !Array.isArray(raw.repoDirs) ? raw.repoDirs : {}
      /* hiddenRepos 同 repos / repoDirs 一条先例：原样搬运，Host 那边负责清洗。 */
      out.hiddenRepos = raw.hiddenRepos != null && typeof raw.hiddenRepos === 'object' && !Array.isArray(raw.hiddenRepos) ? raw.hiddenRepos : {}
      out.quickCommands = normalizeQuickCommands(raw.quickCommands)
      /* drafts 同 repos 一条先例：原样搬运，Host 那边负责清洗（见 PLUGIN_CONFIG_DEFAULTS
         里那一格的说明）。 */
      out.drafts = raw.drafts != null && typeof raw.drafts === 'object' && !Array.isArray(raw.drafts) ? raw.drafts : {}
      /* syncRemedy 同 drafts 一条先例：原样搬运，Host 那边负责清洗
         （normalizeSyncRemedy）。 */
      out.syncRemedy = raw.syncRemedy != null && typeof raw.syncRemedy === 'object' && !Array.isArray(raw.syncRemedy) ? raw.syncRemedy : {}
      /* worktreeMains 同 repos/drafts 一条先例：原样搬运，Host 那边负责清洗。 */
      out.worktreeMains = raw.worktreeMains != null && typeof raw.worktreeMains === 'object' && !Array.isArray(raw.worktreeMains) ? raw.worktreeMains : {}
      /* worktreeMainsMeta 同 worktreeMains 一条先例：原样搬运，Host 那边负责清洗
         （normalizeWorktreeMainsMeta）。 */
      out.worktreeMainsMeta = raw.worktreeMainsMeta != null && typeof raw.worktreeMainsMeta === 'object' && !Array.isArray(raw.worktreeMainsMeta) ? raw.worktreeMainsMeta : {}
      /* appliedRepos 同 repos/drafts/worktreeMains 一条先例：原样搬运，Host 那边负责清洗。 */
      out.appliedRepos = raw.appliedRepos != null && typeof raw.appliedRepos === 'object' && !Array.isArray(raw.appliedRepos) ? raw.appliedRepos : {}
      /* worktreeDirMappings 是数组款的原样搬运（repos 一族是对象款）：条目形状与
         清洗都在 Host（normalizeWorktreeDirMappings），这里只守住「不是数组就当
         没有配置」的底。 */
      out.worktreeDirMappings = Array.isArray(raw.worktreeDirMappings) ? raw.worktreeDirMappings : []
      /* branchHistory / branchPrompts / branchSessions 同 repos 一族的原样搬运（对象
         款）：形状与清洗都在 Host（normalizeBranchHistory 等），这里只守住「不是
         对象就当没有配置」的底。 */
      out.branchHistory = raw.branchHistory != null && typeof raw.branchHistory === 'object' && !Array.isArray(raw.branchHistory) ? raw.branchHistory : {}
      out.branchPrompts = raw.branchPrompts != null && typeof raw.branchPrompts === 'object' && !Array.isArray(raw.branchPrompts) ? raw.branchPrompts : {}
      out.branchSessions = raw.branchSessions != null && typeof raw.branchSessions === 'object' && !Array.isArray(raw.branchSessions) ? raw.branchSessions : {}
      /* remoteTransports 同 branchSessions 一条先例：原样搬运，Host 那边负责清洗。 */
      out.remoteTransports = raw.remoteTransports != null && typeof raw.remoteTransports === 'object' && !Array.isArray(raw.remoteTransports) ? raw.remoteTransports : {}
      /* GitHub Actions 五格同 remoteTransports 一条先例：原样搬运。ghToken 特别的
         一句：它可能是哨兵对象（{saved:true, tail}）—— 那正是「宿主存着 token」的
         样子，照原样收下，保存整份配置时再原样传回，宿主见到哨兵就保留旧值。 */
      const ghTokenRaw = raw.ghToken
      out.ghToken = typeof ghTokenRaw === 'string' ? ghTokenRaw
        : (ghTokenRaw != null && typeof ghTokenRaw === 'object' && !Array.isArray(ghTokenRaw) ? ghTokenRaw : '')
      out.ghOAuthClientId = typeof raw.ghOAuthClientId === 'string' ? raw.ghOAuthClientId : ''
      out.ghProxy = typeof raw.ghProxy === 'string' ? raw.ghProxy : ''
      out.ghRepos = raw.ghRepos != null && typeof raw.ghRepos === 'object' && !Array.isArray(raw.ghRepos) ? raw.ghRepos : {}
      out.ghWorkflows = raw.ghWorkflows != null && typeof raw.ghWorkflows === 'object' && !Array.isArray(raw.ghWorkflows) ? raw.ghWorkflows : {}
      return out
    }

    /* 快捷命令清单的形状：[{id,name,command}]。与 host 70-config.js 的 normalizeConfig
       是同一条规矩的两半 —— 客户端这份管「屏幕上见到的」，编辑器靠它数清条数（上限
       50，超出的那次保存由编辑器自己拦下并说明，这里静默截断只作兜底）。 */
    const QUICK_COMMANDS_MAX = 50
    const QUICK_NAME_MAX = 120
    const QUICK_TEMPLATE_MAX = 2000
    function normalizeQuickCommands(raw) {
      if (!Array.isArray(raw)) return []
      const out = []
      for (let i = 0; i < raw.length && out.length < QUICK_COMMANDS_MAX; i += 1) {
        const one = raw[i]
        if (one == null || typeof one !== 'object') continue
        const name = typeof one.name === 'string' ? one.name.trim().slice(0, QUICK_NAME_MAX) : ''
        const command = typeof one.command === 'string' ? one.command.slice(0, QUICK_TEMPLATE_MAX) : ''
        if (name.length === 0 || command.trim().length === 0) continue
        const id = typeof one.id === 'string' && one.id.trim().length > 0 ? one.id.trim().slice(0, 200)
          : (name + '-' + String(Date.now()))
        out.push({ id: id, name: name, command: command })
      }
      return out
    }

    function adoptPluginConfig(data) {
      if (data != null) {
        if (typeof data.path === 'string') pluginConfigPath = data.path
        if (data.config !== undefined) pluginConfig = normalizePluginConfig(data.config)
        pluginConfigError = ''
      }
      pluginConfigCommitted += 1
      pluginConfigSignal.notify()
      pluginConfigCommittedSignal.notify()
    }

    function loadPluginConfig() {
      if (pluginConfigLoaded) return
      pluginConfigLoaded = true
      callHost('git/config', {}).then(adoptPluginConfig).catch(function (failure) {
        pluginConfigError = failureText(failure)
        pluginConfigSignal.notify()
      })
    }

    /* What is on screen is the draft and updates at once; the file follows when
       the typing stops. Every keystroke of a branch name used to be its own RPC
       and its own write of the config file, and the settings page asks for one on
       each `onChange`. */
    const CONFIG_SAVE_MS = 400
    let configSaveTimer = null

    function writePluginConfig() {
      const request = { config: pluginConfig }
      /* 写在部署的配置目录里，也就是任何工作区之外：带上这个页面在哪个会话里，Host
         才能用这个会话的沙箱策略去写（没有会话时写不出去，而那种失败必须说得出来）。 */
      if (lastSessionId.length > 0) request.sessionId = lastSessionId
      callHost('git/config-save', request).then(function (result) {
        if (result == null || result.ok !== true) {
          /* git 那套「这台机器 / 这个沙箱不让我做这件事」的说法是同一份（见
             commandDetail）：这里也走它，免得写不进去时屏幕上什么都没有。 */
          pluginConfigError = commandDetail(result) || text(result != null ? result.error : '') || '保存失败'
          pluginConfigSignal.notify()
          return
        }
        adoptPluginConfig(result)
      }).catch(function (failure) {
        pluginConfigError = failureText(failure)
        pluginConfigSignal.notify()
      })
    }

    function savePluginConfig(next) {
      pluginConfig = normalizePluginConfig(next)
      pluginConfigError = ''
      pluginConfigSignal.notify()
      if (configSaveTimer != null) { configSaveTimer(); configSaveTimer = null }
      configSaveTimer = timerOf().timeout(function () {
        configSaveTimer = null
        writePluginConfig()
      }, CONFIG_SAVE_MS)
    }
