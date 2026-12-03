/* ── plugin-side configuration ──

   Split from the browser-local presentation preferences on purpose. "Which
   branch should a new repository start on" is a property of this plugin, not of
   whoever happens to be looking at it, so it belongs beside the deployment's
   own settings rather than in one browser's localStorage. When this becomes an
   ordinary plugin this file is exactly what its config section would own. */

let configPathCache
let configCache = null

async function configPath() {
  if (configPathCache !== undefined) return configPathCache
  const probe = await invoke('printf %s "${DSH_HOME:-$HOME/.dsh}"', {}, null, { timeoutMs: 10000 })
  const home = probe.exitCode === 0 ? probe.stdout.trim() : ''
  configPathCache = home.length > 0 ? home + '/dsh-git-idea.json' : null
  return configPathCache
}

function normalizeConfig(raw) {
  const out = {
    initBranch: 'main', cherryPickRecord: false,
    /* Which git to run. Empty means "the one on the deployment's PATH", which is
       what every command used before this key existed. */
    gitPath: '',
    /* ── 读少量 git 元数据走哪条路（58-gitdata.js 的抽象层）──
       'auto'（默认）= 能进程内直读就直读、说不清就回退命令行；'js' = 同一个偏好（直读
       优先，失败照旧回退）；'cli' = 一律起 git 子进程（改造前的行为，出问题时的退路）。
       两种可用的取值在行为上完全一样（'js' 只是把「我就要直读」说出来），差别只在
       日志与排障时心里有数。这一轮只做后端读取与默认值，配置页的那一栏是 TODO
       （79-globalconfig.js 目前还没有它，默认值 auto 就是老行为加一层兜底）。 */
    gitDataMode: 'auto',
    /* 远端 Windows 主机的 Git Bash 路径（ssh:// 会话 + cmd 方言时的 transport 用）。
       空 = 自动发现。语义说明写在客户端配置页那半（79-globalconfig.js）。 */
    remoteBashPath: '',
    /* The three choices the plugin itself makes about the network — each one is
       the argument this plugin passes, not a copy of a git setting: `git fetch`
       is `--all --prune` here, pull merges, and a push to a branch with no
       upstream asks first. git's own `push.default` / `pull.rebase` still apply
       underneath and are not overridden. */
    fetchPrune: true, pullRebase: false, pushSetUpstream: false,
    /* 会话完成后的两件事（客户端 92-chip.js 听 DSH 的会话状态）：跑完自动刷新一次，
       全部跑完（稳定 5 秒）后自动推一次。默认「只刷新、不推送」—— 刷新只是把屏幕
       上已有的数字对齐现实，推送却是把读者的工作发到远端，没问过就不能替他做。 */
    refreshOnComplete: true, pushOnAllComplete: false,
    /* 手动登记的仓库，按工作区分组（61-repos.js）。放在这份配置而不是浏览器
       localStorage：它描述的是「这个项目有哪些仓库」，跟着项目走 —— 换浏览器、
       换机器打开同一个工作区，清单应该还是同一份；localStorage 那层（20-prefs.js）
       留给「这台浏览器怎么看」。 */
    repos: {},
    /* 手动登记的「含仓库目录」，与 repos 平行（61-repos.js）：里面不一定有 .git，
       但子孙里嵌着仓库（monorepo 的外层壳、按项目整理的仓库仓库集）。存的是目录
       本身，`git/repos` 每次读时对它们各跑一遍同款扫描，扫到的仓库照常进清单。
       归一化与 repos 完全同一套（normalizeRepoMap）：形状相同 —— 工作区 → 绝对
       路径数组 —— 该拦的东西也一样，两份清洗各写一遍只会漂移。 */
    repoDirs: {},
    /* 隐藏的仓库，与 repos / repoDirs 平行（61-repos.js 的 hiddenReposOf）：
       工作区 → 绝对路径数组。**隐藏 = 从这个工作区的所有「仓库清单」里消失**，所以
       过滤发生在 Host 的 readWorkspaceRepos 那一头（repos / missing / links 与
       dirRepos 的子孙列表一起过滤；manual 是登记账，原样带回），客户端拿到的是已经
       藏好的清单、自己不再过滤一遍 —— 变更页「全部」计数、历史页仓库下拉、工作树页
       的仓库组、配置页「仓库」组因此自然一致。隐藏**不改** repos / repoDirs：手动
       登记仍然在册，恢复（unhide）就回原来那一组。不写进浏览器 localStorage，理由
       与 repos 同一条（这是这个项目有哪些仓库的事实，不是某台浏览器怎么看它）。
       归一化用同一个函数（normalizeRepoMap）：形状相同，该拦的东西也一样。 */
    hiddenRepos: {},
    /* 排除目录，与 repos / repoDirs / hiddenRepos 平行、同一副骨架（61-repos.js 的
       excludedDirsOf）：工作区 → 绝对路径数组。**语义 = 排除该目录及其任意级子孙**：
       `git/repos` 的扫描在那两处 find 里把这个目录连同它下面**任意深度**的后代一起
       剪掉（`-prune`），所以「vendor 里嵌的一堆仓库」「某个不想看的仓库集」不会出现
       在清单里，扫描也不再往里走（大目录树上这也是省时间的那一半）。与 hiddenRepos
       的区别：隐藏是「扫到了但列表里不显示」，排除是「根本不扫进去」—— 排除的目录
       下面有几万个目录时，前者仍然要付那份 find 的钱。手动登记（repos）不受排除
       影响：手动登记优先，登记过的仓库照常出现在清单里（它就在 find 的射程之外，
       由另一条 `[ -e …/.git ]` 那一半单独回答）。
       归一化与 repos 完全同一套（normalizeRepoMap）：形状相同 —— 工作区 → 绝对路径
       数组 —— 该拦的东西也一样。 */
    excludedDirs: {},
    /* 快捷命令（面板的 ⚡ 按钮，78-actions.js 两侧）。跟 repos 同一个理由：它描述的
       是「这个项目要一键跑什么」，跟着插件走而不是跟着某台浏览器。 */
    quickCommands: [],
    /* 提交信息草稿，按生效仓库的根绝对路径一仓一份（下面的 normalizeDrafts 与
       draftRead/draftSave）。跟 repos、quickCommands 同一个理由：它描述的是「这个
       项目写到一半的那条提交信息」，跟着项目走 —— 换浏览器、换机器打开同一个
       工作区，草稿还是同一份；客户端 20-prefs.js 那份整配置归一化也照 repos 的
       先例原样搬运它，设置页一次整份保存不至于把草稿抹掉。 */
    drafts: {},
    /* 推送被拒时自动补救用哪种拉取：仓库根路径 → 'merge' | 'rebase'（下面的
       normalizeSyncRemedy）。缺这一格 = 跟随全局 pullRebase。与 drafts 同一形状、
       同一套清洗、同一个上限：它也是「这个项目的事实」（这个仓库的历史该怎么合），
       换浏览器、换机器都该还在。写入口复用既有的 `git/config-save` 整份写，不单开
       一条 RPC —— 理由写在 normalizeSyncRemedy 上面那段。 */
    syncRemedy: {},
    /* worktree → 主目录（65-worktree.js 的 saveWorktreeMain 写，wtMainSnapshot 读）。
       键是链接工作区（worktree/子模块这类 .git 是文件的目录）的绝对路径，值是它
       指向的主仓库绝对路径。跟 repos 同一个理由：它描述的是「这个项目的这个
       worktree 属于哪个主仓库」，主仓库被删/搬走后读者手动改对的那个答案必须跟着
       项目走，而不是跟着某台浏览器；客户端 20-prefs.js 同样照 repos 的先例原样
       搬运，配置页一次整份保存不至于把手工配置的主目录抹掉。 */
    worktreeMains: {},
    /* worktreeMains 的来源账（65-worktree.js 的 readWtMain 自动写、saveWorktreeMain
       同步维护）：{ "<worktree绝对路径>": {via:'mapping', from, to, at} }。与
       worktreeMains 本体一一对应 —— 本体只说「主目录在哪」，这一格说「这个答案
       是怎么来的」：via 只认 'mapping'（目录映射命中后 Host 自动记录的那条），
       from / to 是当时命中的那条映射规则原文，at 是记录时刻。读者在配置页与
       说明页据此把「手动配置」和「映射命中后的自动记录」分开说（不说谎）；
       手动保存会把该键的记录删掉 —— 手动答案的来源就是读者自己，不再是映射。
       跟 worktreeMains 同一条先例放这份配置、同一个清洗口径（normalizeWorktreeMainsMeta），
       客户端 20-prefs.js 同样原样搬运。 */
    worktreeMainsMeta: {},
    /* 生效仓库的跨浏览器记忆：{ "<工作区绝对路径>": "<仓库绝对路径>" }。
       读者在这个工作区里单击选定的仓库是这个项目的事实，不是某台浏览器怎么看它 ——
       按工作区（不是按会话）存进这份配置，换浏览器、换机器、开新会话都还是它。
       浏览器 localStorage 那层（客户端 10-state.js 的 APPLIED_REPOS_KEY）降级为
       首帧快速通道：后端答复落地前后端为准。客户端 20-prefs.js 照 repos 的先例
       原样搬运，设置页一次整份保存不至于把这份记忆抹掉。 */
    appliedRepos: {},
    /* worktree 的目录映射：[{id,from,to}]（65-worktree.js 识别主目录时套用）。
       一整棵目录树从别的机器拷来时（Windows 上建好的 worktree 拿到 Linux 用），
       .git 链接文件里记的主仓库路径是**那台机器**的（D:/code/…），这台机器的
       git 与文件系统都读不动它 —— worktree 于是被当成 broken-gitlink。这份映射
       就是读者替面板做的「虚拟机挂载」式翻译：识别主目录时，路径以 from 开头的
       那一段整段换成 to（前缀匹配，D:/… 与 D:\\… 两种写法都认）。跟 repos 同一个
       理由放这份配置而不是浏览器 localStorage：它描述的是「这台机器上目录长什么样」，
       跟着部署走；数组形状（含稳定 id）参考 quickCommands，编辑器在客户端
       79-globalconfig.js 的「worktree」组。 */
    worktreeDirMappings: [],
    /* 分支会话历史（79c-branchhistory.js 注入与登记，编辑器在客户端 79-globalconfig.js
       的「分支会话历史」组与 chip 上的小滑块）。跟 repos / appliedRepos 同一个理由
       放这份配置而不是浏览器 localStorage：它描述的是「这个工作区记了哪些分支、开没
       开注入」，跟着部署走 —— 换浏览器、换机器打开同一个工作区，开关与历史账都还是
       同一份。三格形状见下面各自的归一化函数。 */
    branchHistory: { defaultOn: false, maxSessions: 20, workspaces: {} },
    branchPrompts: {},
    branchSessions: {},
    /* 远程 transport 的判定记录（11-remote.js 首次判定后写，normalizeRemoteTransports
       归一化）：{ "<工作区 ssh:// 路径>": {dialect:'posix'|'cmd', bash, at} }。
       每个远端工作区只在第一次需要时探测一次登录 shell 方言（Linux/macOS = POSIX，
       Windows OpenSSH = cmd），结论永久落在这里 —— 之后这个工作区直接读记录，不再
       探测。跟 repos / appliedRepos 同一个理由放这份配置而不是进程内存：它描述的是
       「那台远端是什么机器」，换会话、换浏览器、重启部署都还是同一个答案。 */
    remoteTransports: {},
    /* ── GitHub Actions（客户端 71-gh-pane.js / host 71-gh-http.js）──
       ghToken 只住这份文件（客户端只见哨兵 {saved:true, tail}，见 71-gh-http.js 的
       ghConfigForClient / ghMergeSentinelToken）；ghOAuthClientId 是设备码「网页授权」
       用的 OAuth App Client ID；ghProxy 本版本是占位（空 = 直连，说明见 71-gh-http.js
       顶部）。ghRepos（工作区 → "owner/repo" 覆盖，可看别的仓库）与 ghWorkflows
       （工作区 → yaml 路径数组，客户端过滤 runs 用）与 appliedRepos 同一条先例：
       键值清洗归 Host（normalizeGhRepos / normalizeGhWorkflows），客户端原样搬运。 */
    ghToken: '', ghOAuthClientId: '', ghProxy: '',
    ghRepos: {},
    ghWorkflows: {},
  }
  if (raw == null || typeof raw !== 'object') return out
  if (isStr(raw.initBranch)) out.initBranch = raw.initBranch.trim().slice(0, 120)
  out.cherryPickRecord = raw.cherryPickRecord === true
  if (isStr(raw.gitPath)) out.gitPath = cleanGitPath(raw.gitPath)
  /* 直读开关（58-gitdata.js）：只认 auto / js / cli 三个词，别的拼法一律落回默认
     auto —— 一个读不懂的值最坏的结果是「照旧能用」，不该是「把读关掉」。 */
  if (isStr(raw.gitDataMode)) {
    const mode = raw.gitDataMode.trim().toLowerCase()
    out.gitDataMode = mode === 'js' || mode === 'cli' ? mode : 'auto'
  }
  /* 远端 Windows 主机的 Git Bash 路径（11-remote.js 的 cmd 方言通道用）。空 =
     自动发现（where git 向上推 bin\bash.exe，WSL 存根拒绝）。与 gitPath 同一套
     清洗，另加 cmd 命令行的两样拒收：双引号与 %（见 cleanRemoteBashPath）。 */
  if (isStr(raw.remoteBashPath)) out.remoteBashPath = cleanRemoteBashPath(raw.remoteBashPath)
  out.fetchPrune = raw.fetchPrune !== false
  out.pullRebase = raw.pullRebase === true
  out.pushSetUpstream = raw.pushSetUpstream === true
  out.refreshOnComplete = raw.refreshOnComplete !== false
  out.pushOnAllComplete = raw.pushOnAllComplete === true
  out.repos = normalizeRepoMap(raw.repos)
  /* repoDirs 与 repos 同一个函数归一化（键值形状相同，见 PLUGIN 默认值处说明）。 */
  out.repoDirs = normalizeRepoMap(raw.repoDirs)
  /* hiddenRepos 与 repos 也是同一个函数（形状相同：工作区 → 绝对路径数组）。 */
  out.hiddenRepos = normalizeRepoMap(raw.hiddenRepos)
  /* excludedDirs 与 repos 还是同一个函数（形状相同：工作区 → 绝对路径数组）。 */
  out.excludedDirs = normalizeRepoMap(raw.excludedDirs)
  out.quickCommands = normalizeQuickCommands(raw.quickCommands)
  out.drafts = normalizeDrafts(raw.drafts)
  /* syncRemedy 与 drafts 同一个函数家族（键是仓库根的绝对路径、条数同一个上限），
     区别只在值是一枚枚举而不是一段文本 —— 见 normalizeSyncRemedy。 */
  out.syncRemedy = normalizeSyncRemedy(raw.syncRemedy)
  out.worktreeMains = normalizeWorktreeMains(raw.worktreeMains)
  /* worktreeMainsMeta 与本体同一条路进出（65-worktree.js 的自动记录与手动维护
     都在同一份 writeConfigFile 里带上它），归一化也跟着同一处。 */
  out.worktreeMainsMeta = normalizeWorktreeMainsMeta(raw.worktreeMainsMeta)
  out.appliedRepos = normalizeAppliedRepos(raw.appliedRepos)
  out.worktreeDirMappings = normalizeWorktreeDirMappings(raw.worktreeDirMappings)
  out.branchHistory = normalizeBranchHistory(raw.branchHistory)
  out.branchPrompts = normalizeBranchPrompts(raw.branchPrompts)
  out.branchSessions = normalizeBranchSessions(raw.branchSessions)
  out.remoteTransports = normalizeRemoteTransports(raw.remoteTransports)
  /* GitHub Actions 的五格（71-gh-http.js）。ghToken 这里只收字符串 —— 客户端传回的
     哨兵对象在 writeConfigFile 里已被 ghMergeSentinelToken 换回真值（或空），到不了
     这一步的非字符串一律当没有。 */
  out.ghToken = cleanGhToken(raw.ghToken)
  out.ghOAuthClientId = cleanGhClientId(raw.ghOAuthClientId)
  out.ghProxy = cleanGhProxy(raw.ghProxy)
  out.ghRepos = normalizeGhRepos(raw.ghRepos)
  out.ghWorkflows = normalizeGhWorkflows(raw.ghWorkflows)
  return out
}

/* 快捷命令清单：[{id,name,command}]。id 是客户端起的稳定串（名称+时间戳），这里只负责
   「形状对、不超限」：名字/模板为空的条目丢掉，超过 50 条的截断 —— Host 是这份文件的
   最后一道关卡，客户端归一化（20-prefs.js）拦得住的这里也得拦得住。 */
const QUICK_COMMANDS_MAX = 50
const QUICK_NAME_MAX = 120
const QUICK_COMMAND_LEN_MAX = 2000
function normalizeQuickCommands(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (let i = 0; i < raw.length && out.length < QUICK_COMMANDS_MAX; i += 1) {
    const one = raw[i]
    if (one == null || typeof one !== 'object') continue
    const name = isStr(one.name) ? one.name.trim().slice(0, QUICK_NAME_MAX) : ''
    const command = isStr(one.command) ? one.command.slice(0, QUICK_COMMAND_LEN_MAX) : ''
    if (name.length === 0 || command.trim().length === 0) continue
    const id = isStr(one.id) && one.id.trim().length > 0 ? one.id.trim().slice(0, 200)
      : (name + '-' + String(Date.now()))
    out.push({ id: id, name: name, command: command })
  }
  return out
}

/* 工作区 → 手动仓库清单。键和值都是磁盘上的路径，唯一的清洗是「绝对路径、去重、
   封顶」：一个也读不出来的键比一个被悄悄改写过的键诚实 —— 目录被删掉这件事由
   `git/repos` 每次读的时候报出来（missing），配置里先留着原文。 */
const REPO_MAP_WORKSPACES = 128
const REPO_MAP_PER_WORKSPACE = 64
/* 这份配置里一切「路径形」的键与值的准入口径：本地磁盘路径以 / 开头；ssh:// 远程
   工作区的会话里，仓库与工作区是 `ssh://<alias>/<绝对路径>` 的拼法 —— 61-repos.js
   的扫描脚本从工作区起点原样带出前缀，appliedRepos、drafts、branchHistory 的键
   因此也都是它。语义不变：键还是「工作区/仓库的原样拼法」，只是远程拼法从
   「被静默丢掉」变成「照常存取」。 */
const SSH_STORED_RE = /^ssh:\/\/[^/]+\//

function isStoredPath(value) {
  if (!isStr(value)) return false
  return value.charAt(0) === '/' || SSH_STORED_RE.test(value)
}

function normalizeRepoMap(raw) {
  const out = {}
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
  let kept = 0
  for (const key in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    if (kept >= REPO_MAP_WORKSPACES) break
    const list = raw[key]
    if (!Array.isArray(list)) continue
    const clean = []
    for (let i = 0; i < list.length && clean.length < REPO_MAP_PER_WORKSPACE; i += 1) {
      const path = list[i]
      if (!isStr(path)) continue
      const trimmed = path.trim()
      if (!isStoredPath(trimmed) || trimmed.length > 4096) continue
      if (clean.indexOf(trimmed) < 0) clean.push(trimmed)
    }
    if (clean.length > 0) { out[key] = clean; kept += 1 }
  }
  return out
}

/* worktree → 主目录。清洗口径与 normalizeRepoMap 一致：键（链接工作区的绝对路径）
   与值（主目录的绝对路径）都必须是「非空字符串 + 以 / 开头」，超长的整条丢掉 ——
   4096 与 REPO_MAP 同款，是磁盘路径的边界而不是 git 的；条数封顶 64（一个项目的
   worktree 数远够用了，drafts 的 DRAFT_REPOS_MAX 同一个数）。清洗后为空的映射就
   存空对象：一个读不出来的条目比一个被悄悄改写过的条目诚实。 */
const WT_MAIN_MAP_MAX = 64
const WT_MAIN_PATH_MAX = 4096

function normalizeWorktreeMains(raw) {
  const out = {}
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
  let kept = 0
  for (const key in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    if (kept >= WT_MAIN_MAP_MAX) break
    const worktree = key.trim()
    const main = isStr(raw[key]) ? raw[key].trim() : ''
    if (!isStoredPath(worktree) || worktree.length > WT_MAIN_PATH_MAX) continue
    if (!isStoredPath(main) || main.length > WT_MAIN_PATH_MAX) continue
    out[worktree] = main
    kept += 1
  }
  return out
}

/* worktreeMainsMeta 的清洗（默认值处那段说明的执行体）：键的口径与 normalizeWorktreeMains
   完全同款（trim 后 isStoredPath、≤4096、条数同一个封顶 —— 它与本体一一对应，本体
   进不来这个映射的键它也进不来）；值必须是 {via, from, to, at} 形状：via 只认
   'mapping'（其余来源字段还没长出来，形状不对的整条丢弃 —— 记不清来源的账比一条
   编造的账诚实），from / to 是当时命中的映射规则原文、非空 trim 后 ≤4096（DIR_MAPPING_PATH_MAX
   同一个数 —— 它就是从 worktreeDirMappings 里抄出来的两条），at 是记录时刻（读不出记
   0，remoteTransports 的 at 同一条规矩：显示与判断都不依赖它成立）。 */
function normalizeWorktreeMainsMeta(raw) {
  const out = {}
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
  let kept = 0
  for (const key in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    if (kept >= WT_MAIN_MAP_MAX) break
    const worktree = key.trim()
    if (!isStoredPath(worktree) || worktree.length > WT_MAIN_PATH_MAX) continue
    const value = raw[key]
    if (value == null || typeof value !== 'object' || Array.isArray(value)) continue
    if (value.via !== 'mapping') continue
    const from = isStr(value.from) ? value.from.trim() : ''
    const to = isStr(value.to) ? value.to.trim() : ''
    if (from.length === 0 || to.length === 0) continue
    if (from.length > DIR_MAPPING_PATH_MAX || to.length > DIR_MAPPING_PATH_MAX) continue
    out[worktree] = {
      via: 'mapping', from: from, to: to,
      at: typeof value.at === 'number' && isFinite(value.at) && value.at >= 0 ? value.at : 0,
    }
    kept += 1
  }
  return out
}

/* 工作区 → 生效仓库（61-repos.js 的 saveAppliedRepo 写、appliedRepoSnapshot 读）。
   键是工作区的绝对路径（repoKeyOf 的口径 —— 去掉尾部斜杠后的样子），值是读者在
   这个工作区里单击选定的仓库根绝对路径。清洗口径与 normalizeWorktreeMains 完全
   一致：键与值都必须是「非空、以 / 开头、≤4096 字符」的字符串（去首尾空白 ——
   同一个目录两种写法得是同一个键），4096 与 REPO_MAP / WT_MAIN 同款，是磁盘路径
   的边界而不是 git 的；条数封顶 64（WT_MAIN_MAP_MAX / DRAFT_REPOS_MAX 同一个数，
   读者点不出更多「工作区 × 仓库」的组合）。清洗后条目不足不报错、为空就存空
   映射：一个读不出来的条目比一个被悄悄改写过的条目诚实。 */
const APPLIED_MAP_MAX = 64
const APPLIED_PATH_MAX = 4096

function normalizeAppliedRepos(raw) {
  const out = {}
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
  let kept = 0
  for (const key in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    if (kept >= APPLIED_MAP_MAX) break
    const workspace = key.trim()
    const repo = isStr(raw[key]) ? raw[key].trim() : ''
    if (!isStoredPath(workspace) || workspace.length > APPLIED_PATH_MAX) continue
    if (!isStoredPath(repo) || repo.length > APPLIED_PATH_MAX) continue
    out[workspace] = repo
    kept += 1
  }
  return out
}

/* worktree 的目录映射清单：[{id,from,to}]。与 quickCommands 是同一条规矩的两半
   （quickCommands 同款注释在前面）：id 是客户端起的稳定串，这里只负责「形状对、
   不超限」—— from / to 为空的条目丢掉（映射一条腿谈不上替换），超过 50 条的截断。
   Host 是这份文件的最后一道关卡，客户端归一化拦得住的这里也得拦得住。
   与 worktreeMains 那批「绝对路径、以 / 开头」的清洗**刻意不同**：from 记的正是
   别的机器的路径（Windows 的 D:/code/…），盘符开头不是错误；两边共同的口径只有
   去首尾空白与长度 —— 4096 与 WT_MAIN_PATH_MAX 同款，是磁盘路径的边界，超长的
   整条丢掉（quickCommands 的 name/command 是「截断」，这里不学它：路径截半截
   会得到一个恰好匹配别处的前缀，比没有更害人）。 */
const WORKTREE_DIR_MAPPINGS_MAX = 50
const DIR_MAPPING_PATH_MAX = 4096

function normalizeWorktreeDirMappings(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (let i = 0; i < raw.length && out.length < WORKTREE_DIR_MAPPINGS_MAX; i += 1) {
    const one = raw[i]
    if (one == null || typeof one !== 'object') continue
    const from = isStr(one.from) ? one.from.trim() : ''
    const to = isStr(one.to) ? one.to.trim() : ''
    if (from.length === 0 || to.length === 0) continue
    if (from.length > DIR_MAPPING_PATH_MAX || to.length > DIR_MAPPING_PATH_MAX) continue
    const id = isStr(one.id) && one.id.trim().length > 0 ? one.id.trim().slice(0, 200)
      : (from + '-' + String(Date.now()))
    out.push({ id: id, from: from, to: to })
  }
  return out
}

/* ── 分支会话历史的三格（79c-branchhistory.js 的注入与登记） ──

   branchHistory 工作区开关的清洗照 normalizeAppliedRepos 的口径：键必须是 /
   开头的绝对路径（trim 后 ≤4096，同一个目录两种写法得是同一个键），条数封顶
   128（REPO_MAP_WORKSPACES 同一个数）；值必须是布尔，非布尔的条目整个丢弃 ——
   「没设置过」和「设置成了奇怪的值」在生效值上都落回 defaultOn，但配置里只留
   前者，读答复才答得出 on:null（跟随全局）而不是一个编造的 false。defaultOn
   布尔、默认 false；maxSessions 整数 1–50、默认 20，越界与非整数一律回默认。 */
const BRANCH_HISTORY_WS_MAX = 128
const BRANCH_HISTORY_PATH_MAX = 4096
const BRANCH_HISTORY_MAX_SESSIONS_DEFAULT = 20

function normalizeBranchHistory(raw) {
  const out = { defaultOn: false, maxSessions: BRANCH_HISTORY_MAX_SESSIONS_DEFAULT, workspaces: {} }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
  out.defaultOn = raw.defaultOn === true
  if (typeof raw.maxSessions === 'number' && isFinite(raw.maxSessions)
    && Math.floor(raw.maxSessions) === raw.maxSessions
    && raw.maxSessions >= 1 && raw.maxSessions <= 50) {
    out.maxSessions = raw.maxSessions
  }
  if (raw.workspaces == null || typeof raw.workspaces !== 'object' || Array.isArray(raw.workspaces)) return out
  let kept = 0
  for (const key in raw.workspaces) {
    if (!Object.prototype.hasOwnProperty.call(raw.workspaces, key)) continue
    if (kept >= BRANCH_HISTORY_WS_MAX) break
    const workspace = key.trim()
    if (!isStoredPath(workspace) || workspace.length > BRANCH_HISTORY_PATH_MAX) continue
    const value = raw.workspaces[key]
    if (value !== true && value !== false) continue
    out.workspaces[workspace] = value
    kept += 1
  }
  return out
}

/* branchPrompts：工作区 → 分支 → 提示词文本。工作区数与清洗口径同
   normalizeBranchHistory（≤128、/ 开头绝对路径 ≤4096）；每工作区的分支数 ≤64
   （REPO_MAP_PER_WORKSPACE 同一个数）、分支名 trim 后非空 ≤200 字符、单条文本
   ≤4000 字符（DRAFT_LEN_MAX 同一个数）；空文本 = 删除该条 —— 「清空了输入框」
   也是一条答案，配置里没有这个键就是「空」的存储形状。清洗后一格分支都不剩的
   工作区整个丢掉：一个读不出来的条目比一个被悄悄改写过的条目诚实。 */
const BRANCH_PROMPT_WS_MAX = 128
const BRANCH_PROMPT_PATH_MAX = 4096
const BRANCH_PROMPT_BRANCH_MAX = 64
const BRANCH_PROMPT_BRANCH_LEN_MAX = 200
const BRANCH_PROMPT_TEXT_MAX = 4000

function normalizeBranchPrompts(raw) {
  const out = {}
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
  let kept = 0
  for (const key in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    if (kept >= BRANCH_PROMPT_WS_MAX) break
    const workspace = key.trim()
    if (!isStoredPath(workspace) || workspace.length > BRANCH_PROMPT_PATH_MAX) continue
    const value = raw[key]
    if (value == null || typeof value !== 'object' || Array.isArray(value)) continue
    const perWorkspace = {}
    for (const branch in value) {
      if (!Object.prototype.hasOwnProperty.call(value, branch)) continue
      if (Object.keys(perWorkspace).length >= BRANCH_PROMPT_BRANCH_MAX) break
      const name = isStr(branch) ? branch.trim() : ''
      if (name.length === 0 || name.length > BRANCH_PROMPT_BRANCH_LEN_MAX) continue
      const text = isStr(value[branch]) ? value[branch].slice(0, BRANCH_PROMPT_TEXT_MAX) : ''
      if (text.trim().length === 0) continue
      perWorkspace[name] = text
    }
    if (Object.keys(perWorkspace).length > 0) { out[workspace] = perWorkspace; kept += 1 }
  }
  return out
}

/* branchSessions：工作区 → 分支 → 会话账 [{id, at}]，最新的在数组头部。前两层的
   封顶与清洗与 branchPrompts 完全同一套（≤128 工作区、每工作区 ≤64 分支、分支名
   trim 非空 ≤200）；每分支的会话 ≤200 条，超限裁尾部 —— 这格是插件自己写的账
   （79c-branchhistory.js 登记时就在头部插入并裁尾），这里的归一化是文件被手改 /
   旧版本读走之后兜底的那道关卡：条目必须是 {id, at} 形状，id 非空字符串 ≤200、
   at 是数字（读不出时记 0，排序无意义但形状诚实）。 */
const BRANCH_SESSION_WS_MAX = 128
const BRANCH_SESSION_PATH_MAX = 4096
const BRANCH_SESSION_BRANCH_MAX = 64
const BRANCH_SESSION_BRANCH_LEN_MAX = 200
const BRANCH_SESSIONS_MAX = 200
const BRANCH_SESSION_ID_MAX = 200

function normalizeBranchSessions(raw) {
  const out = {}
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
  let kept = 0
  for (const key in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    if (kept >= BRANCH_SESSION_WS_MAX) break
    const workspace = key.trim()
    if (!isStoredPath(workspace) || workspace.length > BRANCH_SESSION_PATH_MAX) continue
    const value = raw[key]
    if (value == null || typeof value !== 'object' || Array.isArray(value)) continue
    const perWorkspace = {}
    for (const branch in value) {
      if (!Object.prototype.hasOwnProperty.call(value, branch)) continue
      if (Object.keys(perWorkspace).length >= BRANCH_SESSION_BRANCH_MAX) break
      const name = isStr(branch) ? branch.trim() : ''
      if (name.length === 0 || name.length > BRANCH_SESSION_BRANCH_LEN_MAX) continue
      const list = Array.isArray(value[branch]) ? value[branch] : []
      const clean = []
      for (let i = 0; i < list.length && clean.length < BRANCH_SESSIONS_MAX; i += 1) {
        const one = list[i]
        if (one == null || typeof one !== 'object') continue
        const id = isStr(one.id) ? one.id.trim() : ''
        if (id.length === 0 || id.length > BRANCH_SESSION_ID_MAX) continue
        clean.push({ id: id, at: typeof one.at === 'number' && isFinite(one.at) ? one.at : 0 })
      }
      if (clean.length > 0) perWorkspace[name] = clean
    }
    if (Object.keys(perWorkspace).length > 0) { out[workspace] = perWorkspace; kept += 1 }
  }
  return out
}

/* 远程 transport 的判定记录（normalizeConfig 默认值处那段说明）：键是工作区的
   ssh:// 拼法（SSH_STORED_RE 口径 —— 本地工作区没有远端半，进不来这个映射），
   值必须是 {dialect, bash, at} 形状：dialect 只认 'posix' / 'cmd' 两值（三是
   「没测出来按 POSIX 兜底」，那不是结论，不落记录 —— 11-remote.js 的选择）；
   bash 是 cmd 方言用的 Git Bash 路径，走 cleanRemoteBashPath 同一套清洗、cmd
   记录里洗成空的整条丢掉（一条没有 bash 的 cmd 记录每次都得重探，攒着只是
   假账），posix 记录的 bash 恒为空串；at 是判定时刻（读不出记 0，配置页显示
   与失效判断都不依赖它成立）。清洗口径与 branchSessions 同一条思路：Host 是
   这份文件的最后一道关卡，条数封顶 128（BRANCH_HISTORY_WS_MAX 同一个数）、
   键 trim 后 ≤4096。 */
const REMOTE_TRANSPORT_WS_MAX = 128
const REMOTE_TRANSPORT_PATH_MAX = 4096

function normalizeRemoteTransports(raw) {
  const out = {}
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
  let kept = 0
  for (const key in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    if (kept >= REMOTE_TRANSPORT_WS_MAX) break
    const workspace = key.trim()
    if (SSH_STORED_RE.test(workspace) !== true || workspace.length > REMOTE_TRANSPORT_PATH_MAX) continue
    const value = raw[key]
    if (value == null || typeof value !== 'object' || Array.isArray(value)) continue
    if (value.dialect !== 'posix' && value.dialect !== 'cmd') continue
    const bash = value.dialect === 'cmd' && isStr(value.bash) ? cleanRemoteBashPath(value.bash) : ''
    if (value.dialect === 'cmd' && bash.length === 0) continue
    out[workspace] = {
      dialect: value.dialect,
      bash: bash,
      at: typeof value.at === 'number' && isFinite(value.at) && value.at >= 0 ? value.at : 0,
    }
    kept += 1
  }
  return out
}

/* ── 这份配置文件走 shell，不走文件服务 ──

   它住在部署的配置目录里（`<DSH_HOME>/dsh-git-idea.json`），也就是**任何工作区之外**。
   文件服务是按工作区发策略的，而这条路径不在任何一个工作区里：写它的时候拿到的是部署
   默认那份策略（workspace-write），于是被拒绝 —— 而且拒得安静：面板里点了保存、磁盘上
   一个字节没变、屏幕上什么也没说。这是真机上抓到的（改用 `git` 路径时）。

   所以它和这个插件改的所有东西走同一条路：`invoke` + 会话自己的沙箱策略（`sandboxFor`），
   失败时答复里带着 sandboxDenied 和 git 那句话，界面上说得出为什么。读也一样走这条路，
   免得读到一个地方、写到另一个地方。 */

async function readConfigFile() {
  if (configCache !== null) return configCache
  const path = await configPath()
  if (path === null) { configCache = applyConfig(normalizeConfig(null)); return configCache }
  /* `[ -f … ]` 先说有没有这个文件：不存在不是错误，是「还没有配置过」。 */
  const probe = await invoke('[ -f ' + shq(path) + ' ] && cat ' + shq(path) + '\n', {}, null, { timeoutMs: 10000 })
  if (probe.exitCode !== 0) { configCache = applyConfig(normalizeConfig(null)); return configCache }
  try {
    configCache = applyConfig(normalizeConfig(JSON.parse(probe.stdout)))
  } catch (error) {
    console.error('dsh-git-idea: could not parse the plugin config', String(error))
    configCache = applyConfig(normalizeConfig(null))
  }
  return configCache
}

async function writeConfigFile(raw, args) {
  const path = await configPath()
  if (path === null) return { ok: false, error: '无法确定配置目录', stderr: '读不出部署的配置目录' }
  /* 哨兵合并（71-gh-http.js 的 ghMergeSentinelToken）必须在 normalizeConfig 之前：
     客户端整份保存的配置里 ghToken 若是 {saved:true, tail} 哨兵，这里要换成
     configCache 里的真值，normalizeConfig 才收得到字符串 —— 哨兵对象本身活不过
     normalizeConfig 那一道（非字符串一律当没有），先换再洗。 */
  const next = normalizeConfig(ghMergeSentinelToken(raw))
  try {
    /* `mkdir -p` 先来一次：`DSH_HOME` 可以指到一个还不存在的目录，而重定向不会替
       你建目录。`printf %s` 而不是 heredoc —— 值里可能有引号、反斜杠、换行，`shq`
       一个都不挑。 */
    const dir = path.slice(0, path.lastIndexOf('/'))
    const written = await invoke(
      'mkdir -p ' + shq(dir) + ' && printf %s ' + shq(JSON.stringify(next, null, 2) + '\n') + ' > ' + shq(path) + '\n',
      args, null, { timeoutMs: 10000 })
    if (written.exitCode !== 0) {
      return {
        ok: false, path: path,
        error: written.sandboxDenied === true ? '文件沙箱不允许写这个配置文件' : '写不进这个配置文件',
        stderr: written.stderr, stdout: written.stdout,
        sandboxDenied: written.sandboxDenied === true,
        noGit: false,
      }
    }
    /* 换了一个 git，所有读的答案都可能跟着变 —— 可能从「读不动这个目录」变成读得动，
       反过来也一样。缓存不作废的话，读者在配置页的全局档里把路径改对了，面板还在拿上一个二进
       制留下的答案说话（这条是 fixture 抓出来的：改完之后同一棵树仍然回答旧的那一份）。 */
    const before = gitExe
    const bashBefore = configCache !== null ? configCache.remoteBashPath : null
    configCache = applyConfig(next)
    if (before !== gitExe) invalidateRepo(null)
    /* 换了一个远端 bash（或清空了它）：按主机别名缓存的发现结果全部作废，下一读
       按新配置重新解析（gitExe 那条纪律的同款）。各工作区的判定记录同样要重审
       —— cmd 记录里的 bash 与新配置不一致时记录过期、重探覆写（11-remote.js 的
       transportForWorkdir 负责审），先把进程内的 memo 清掉才有那一审。 */
    if (bashBefore !== null && bashBefore !== next.remoteBashPath) {
      invalidateRemoteBash()
      invalidateRemoteTransports()
    }
    return { ok: true, path: path, config: next }
  } catch (error) {
    const detail = error != null && error.message !== undefined ? String(error.message) : String(error)
    return { ok: false, error: detail, path: path }
  }
}

/* ── 提交信息草稿：按生效仓库分键，跟着这份配置走 ──

   提交信息过去只活在浏览器的输入框里：提交成功就被清空，换个浏览器、换台机器
   打开同一个工作区，写到一半的那条信息就没了。它和 repos、quickCommands 是同一类
   东西 —— 描述「这个项目写到一半的那条提交信息」，跟着项目走而不是跟着某台浏览器
   —— 落点也相同：这份配置文件。键是生效仓库的根绝对路径，一仓一份互不干扰；
   monorepo 里几个仓库各自写到一半的信息，谁也不盖谁的。

   为什么是独立的 git/draft-read / git/draft-save，而不是让客户端拿着整份配置走
   git/config-save：config-save 是「整份换掉」的写法 —— 客户端每存一次草稿都得
   先读一遍完整配置、改一个键、再整体写回，读与写之间落进的任何别的键（全局配置
   那边正在改的、另一台浏览器刚写的）都会被这一次整体写回悄悄抹掉。草稿的读改写
   放在 Host（readConfigFile 的缓存上只动 drafts 这一片，其余键原样带过去，与
   61-repos.js 的 saveWorkspaceRepo 同一条路），客户端只递「哪个仓库、这条信息」，
   谁也抹不掉谁。

   归一化与 quickCommands/repoMap 同一条思路：Host 是这份文件的最后一道关卡，
   客户端拦得住的这里也得拦得住。单条封顶 4000 字符（git 对提交信息没有硬上限，
   这里防的是把配置文件写成一条信息的长河）、最多 64 个仓库、键必须是 / 开头的
   绝对路径（客户端发来的就是 Host 解出来的仓库根）；清洗之后只剩空白的条目直接
   丢掉 —— 「空」也是一条信息（读者清空了输入框），配置里没有这个键就是「空」
   的存储形状。 */
const DRAFT_REPOS_MAX = 64
const DRAFT_LEN_MAX = 4000
const DRAFT_KEY_MAX = 4096

function normalizeDrafts(raw) {
  const out = {}
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
  let kept = 0
  for (const key in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    if (kept >= DRAFT_REPOS_MAX) break
    if (key.length === 0 || key.length > DRAFT_KEY_MAX || isStoredPath(key) !== true) continue
    const value = raw[key]
    if (!isStr(value)) continue
    const clean = value.slice(0, DRAFT_LEN_MAX)
    if (clean.trim().length === 0) continue
    out[key] = clean
    kept += 1
  }
  return out
}

/* ── 推送被拒时的自动补救方式：仓库根路径 → 'merge' | 'rebase' ──

   与 drafts 同一形状（仓库根的绝对路径做键）、同一套路径口径（isStoredPath：
   本地以 / 开头，ssh:// 工作区的仓库是 ssh://<alias>/<绝对路径>）、同一个条数上限
   （DRAFT_REPOS_MAX：读者点不出一百个不同的仓库）。区别只有两处：值只认 'merge'
   与 'rebase' 两个词（别的拼法整条丢掉 —— 一个读不懂的值最坏的结果是「跟随全局」，
   不该是「悄悄按合并来」）；键不做 trim 改写（键必须与仓库根逐字相等，改写过就
   命中不了，那比丢掉更坏）。

   写入口复用 `git/config-save` 整份写，不单开一条 RPC：drafts 需要单开，是因为它
   按输入框按键触发、整份写会把同时打开的别的配置改动抹掉；补救方式是点一下就定的
   一次性选择，与配置页那三选一同一条路（它们本来就是同一份值），照 traces /
   quickCommands 的先例走整份写即可 —— 少一条 RPC 就少一处要维护的读写口径。 */
const SYNC_REMEDY_MODES = ['merge', 'rebase']

function normalizeSyncRemedy(raw) {
  const out = {}
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
  let kept = 0
  for (const key in raw) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    if (kept >= DRAFT_REPOS_MAX) break
    if (key.length === 0 || key.length > DRAFT_KEY_MAX || isStoredPath(key) !== true) continue
    const mode = raw[key]
    if (!isStr(mode)) continue
    const clean = mode.trim().toLowerCase()
    if (SYNC_REMEDY_MODES.indexOf(clean) < 0) continue
    out[key] = clean
    kept += 1
  }
  return out
}

/* 读一个仓库的草稿。没有就是空串：客户端拿它填输入框，空串恰好就是「无草稿」。
   读是安静的——路径不像话也答空串，不报错：一个读不出草稿的路径，值得的是
   一个空框，不是一条错误。 */
async function draftRead(input) {
  const repo = input != null && isStr(input.repo) ? input.repo.trim() : ''
  const key = repoKeyOf(repo)
  if (repo.length === 0 || isStoredPath(repo) !== true) return { ok: true, repo: key, message: '' }
  const config = await readConfigFile()
  const found = config.drafts[key]
  return { ok: true, repo: key, message: isStr(found) ? found : '' }
}

/* 存一个仓库的草稿。同值不写盘：防抖的保存常在停手之后又来一次同值的，同值的
   那一次连盘都不该碰。写失败原样返回（ok:false 带原因），客户端只把它送进
   控制台 —— 草稿不承载任何主流程，写不进去不能变成一次操作失败。 */
async function draftSave(input) {
  const repo = input != null && isStr(input.repo) ? input.repo.trim() : ''
  const message = input != null && isStr(input.message) ? input.message : ''
  if (repo.length === 0 || repo.length > DRAFT_KEY_MAX || isStoredPath(repo) !== true) {
    return { ok: false, error: 'a repository path is required' }
  }
  const key = repoKeyOf(repo)
  const clean = message.slice(0, DRAFT_LEN_MAX)
  const config = await readConfigFile()
  const drafts = Object.assign({}, config.drafts)
  if (clean.trim().length === 0) delete drafts[key]
  else {
    if (drafts[key] === undefined && Object.keys(drafts).length >= DRAFT_REPOS_MAX) {
      return { ok: false, error: 'too many drafts', repo: key }
    }
    drafts[key] = clean
  }
  if (drafts[key] === config.drafts[key]) return { ok: true, repo: key, unchanged: true }
  /* 写这份文件要这个会话的沙箱策略（它在任何工作区之外，见 writeConfigFile），
     所以调用必须带着 sessionId —— 客户端的 saveDraft 递了。 */
  const written = await writeConfigFile(Object.assign({}, config, { drafts: drafts }), argsAt(input, null))
  if (written.ok !== true) return written
  return { ok: true, repo: key }
}

async function initSnapshot(input, desc) {
  const target = repoFrom(input, null)
  if (target === undefined) return { ok: false, error: 'no-path', stderr: '无法确定要初始化的目录', repo: null }
  const kind = await pathKind(input, target)
  if (kind !== 'dir') {
    return {
      ok: false, error: 'bad-path', repo: target,
      stderr: kind === 'file' ? '目标是一个文件，不是目录' : '目标目录不存在，无法在此初始化仓库',
    }
  }
  const branch = input != null && isStr(input.branch) ? input.branch.trim() : ''
  /* Through `argsAt`, so the session id survives: `git init` is a write, and a
     request that loses its session runs under the deployment's default sandbox
     policy rather than this reader's — which is a "Permission denied" on a
     directory the reader can write to perfectly well. desc 是「命令」页（77-cmdrec.js）
     的中文名，由 RPC 调用点传入。 */
  const args = argsAt(input, target)
  if (branch.length > 0) return await panelMutate(args, ['init', '-b', branch], { desc: desc })
  return await panelMutate(args, ['init'], { desc: desc })
}

