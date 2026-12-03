/* ─────────────── 一个工作区里的所有仓库 ───────────────

   这个插件原本的模型是「一个会话工作区 = 一个仓库」，但一个工作区里完全可能
   嵌着好几个仓库（monorepo 里各自独立的 .git、旁边 clone 下来的参考项目）。
   下面三件事都是为那个事实服务的：

     · `git/repos`      扫一遍工作区，把所有仓库目录列出来（外加这个工作区在
                         配置里手动登记过的仓库，和它们「还在不在」的答案）；
     · `git/repos-save` 把一个路径登记成/移出这个工作区的手动仓库清单；
     · 配置里的形状     `repos: { "<工作区>": ["<仓库绝对路径>", …] }`。

   v0.2.9 加了第二份登记清单 `repoDirs`（与 repos 平行，同一工作区键）：里面是
   「自己没有 .git、但子孙里嵌着仓库」的目录（monorepo 的外层壳、按项目整理的
   仓库集）。`git/repos` 对它们在同一趟 spawn 里各扫一遍子孙，扫到的仓库照常
   并进清单；目录 → 子孙仓库的对应关系用答复新增的 `dirRepos` 带回去，客户端
   据此把列表分组。登记时不再要求路径自己就是仓库：有 `.git` 的进 repos（行为
   不变），没有 `.git` 但存在且是目录的进 repoDirs —— 「必须是仓库才能登记」
   的旧限制只剩「路径得存在」。

   手动清单放在插件配置（70-config.js）而不是浏览器 localStorage（20-prefs.js），
   理由写在 normalizeConfig 那里：它描述的是**这个项目**有哪些仓库，不是某台浏览器
   怎么看它 —— 换一个浏览器、换一台机器打开同一个工作区，清单应该还是那一份。 */

/* 扫描跳过这些目录名：它们是依赖或构建产物，里面的嵌套仓库既不是读者要找的，
   又把扫描拖慢（node_modules 一个就能有几万个目录）。名字大小写敏感 —— 刻意不加
   -iname：误伤一个 Build/ 里的仓库只是少显示一项，而忽略大小写会在大小写敏感的
   文件系统上多走一遍所有目录的比较。 */
const REPO_SCAN_SKIP = [
  'node_modules', 'bower_components', 'vendor', 'Pods', 'Carthage',
  'target', 'dist', 'build', 'out', '.gradle',
  '.venv', 'venv', '__pycache__', '.cache',
]

/* find 的深度与数量上限，两个都是扫描时间的硬边界：
   深度 —— 真正嵌套的仓库很少超过三四层，再深的多半是依赖里的副本；
   数量 —— head 在 shell 里就掐断输出，一个怪物工作区也不能让这条通道挤爆。 */
const REPO_SCAN_DEPTH = 6
const REPO_SCAN_HEAD = 400
const REPO_LIST_MAX = 64

/* 一条 shell 命令回答全部三个问题：工作区里有哪些仓库（find），手动登记过的
   每个路径现在还是不是一个仓库（逐个 `[ -e "$p"/.git ]`），以及每个登记的
   「含仓库目录」里扫到了哪些子孙仓库。合成一次 spawn 是这个文件一贯的规矩 ——
   通道一次只跑一个处理函数，两次便宜的总比一次便宜加一次贵的好。`.git` 既可以
   是目录（普通仓库）也可以是文件（worktree/submodule 的 gitlink），所以不加
   -type；`-prune -print` 让匹配到的 .git 自己也不再往里走。

   find 那一半是一只 while-read 管道（v1 只回 `R:<仓库根>`，v1.1 起分两色）：每一行
   .git 现场判 `[ -f ]` —— 是文件就是 gitlink，仓库根发 `W:`（worktree/子模块，答复
   的 links 那一列）；是目录或别的就发 `R:`。分色放在管道里而不是读回来再 stat 一遍，
   是为了让「哪个仓库是链接的」与「有哪些仓库」同一条命令答完，spawn 数一个不加；
   head 的数量截断仍在管道上游（掐的是 find 的行，while-read 收到的都是完整的行，
   不会出现半截路径）。while 在管道右侧的子 shell 里跑，只往 stdout 打标记，没有
   别的状态要带回来。

   登记目录那一半（v0.2.9）是同一套 find 管道原样再跑一遍，只有行首标记不同：
   `D<序号>R:/D<序号>W:<仓库根>` —— 序号是它在 dirs 实参里的下标，答复据此映射
   「目录 → 它的子孙仓库」，R/W 两色的含义与工作区那半一字不差。序号放在 D 和
   色标之间，首个 `:` 之前只有数字和色标，路径里就算有冒号也切不错列。目录已经
   不在（`[ -d ]` 不成立）的不扫、发 `DX<序号>:<目录>` —— 客户端要把它摆进
   missing 让人移除，不是安静地装作没登记过。每个目录独立过一遍 head 封顶：
   一个登记目录扫爆了不该吃掉别的目录的配额。 */
/* find 的 `-path` 模式要当 glob 看：路径里真有一个 `*`、`?`、`[`、`]`（或者反斜杠）
   时，不转义就会匹配到别的目录（实测：排除 `/ws/a[1]` 会连 `/ws/a1` 一起剪掉）。
   逐个字符加反斜杠是 find/fnmatch 的转义写法（不用 -name 那一套，-path 同样认）。
   与 shq 是两件事：shq 负责「这个字符串原样送到 shell」，这里负责「到了 find 手里
   它还是一个字面路径」。 */
function findGlobEscape(value) {
  const raw = String(value == null ? '' : value)
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i)
    if (ch === '\\' || ch === '*' || ch === '?' || ch === '[' || ch === ']') out += '\\' + ch
    else out += ch
  }
  return out
}

/* ── 排除目录的 find 剪枝条件（任意级子孙）──

   语义是「这个目录连同它下面**任意深度**的后代都不扫」。`-prune` 只对「命中的那个
   目录」生效 —— 它让 find 不再往里走，于是整棵子树自然消失，不需要按层写条件。
   两条 `-path`：目录自身（`/ws/vendor`）与它的任意级后代（`/ws/vendor/*`）。后者在
   前者已经 `-prune` 掉的实际运行里是冗余的（find 到不了那些节点），但它把语义写成了
   不依赖遍历顺序的样子：即便某个 find 实现先判后一条、或起点不是 `/ws/vendor` 的
   祖先，`/ws/vendor/a/b/c/d` 也照样命中。

   为什么 `*` 能跨层：find 的 `-path` 走 fnmatch，**默认不启用 FNM_PATHNAME**，
   `*` 匹配包括 `/` 在内的任意字符，所以 `/ws/vendor/*` 一次性覆盖全部层级 ——
   这正是「不限一层」的实现。模式里的字面路径先过 findGlobEscape，再 shq 送进 shell。 */
function reposExcludePrune(excluded) {
  const parts = []
  const list = Array.isArray(excluded) ? excluded : []
  for (let i = 0; i < list.length; i += 1) {
    const one = repoKeyOf(String(list[i] == null ? '' : list[i]))
    /* 根目录不是一条可排除的项（排除 `/` 等于什么都不扫）：保存那一头已经拒了
       等于工作区根的路径，这里再兜一次。 */
    if (one.length === 0 || one === '/') continue
    const glob = findGlobEscape(one)
    parts.push('-path ' + shq(glob))
    parts.push('-path ' + shq(glob + '/*'))
  }
  if (parts.length === 0) return ''
  return '\\( ' + parts.join(' -o ') + ' \\) -prune -o '
}

function reposScanCommand(workspace, manual, dirs, excluded) {
  const skip = REPO_SCAN_SKIP.map(function (name) { return '-name ' + shq(name) }).join(' -o ')
  /* 排除项插在「跳过名单」与「找 .git」之间：跳过名单管依赖目录名，排除项管读者
     点名的那几棵子树，两者都是「别往里走」，但原因与落点不同，各判各的。
     起点先过 repoKeyOf（去尾斜杠）：`-path` 的绝对模式要与 find 输出的路径逐字对齐，
     起点写着 `/ws/` 而排除项是 `/ws/vendor` 时，find 吐的是 `/ws//vendor`，一条都对
     不上 —— 归一化起点就没有这种拼法差异。 */
  const root = shq(repoKeyOf(String(workspace == null ? '' : workspace)))
  const prune = reposExcludePrune(excluded)
  const lines = [
    '{ find ' + root + ' -maxdepth ' + String(REPO_SCAN_DEPTH)
      + ' \\( ' + skip + ' \\) -prune -o ' + prune + '-name .git -prune -print 2>/dev/null'
      + ' | head -n ' + String(REPO_SCAN_HEAD)
      + ' | while IFS= read -r p; do',
    'case "$p" in */.git) ;; *) continue ;; esac',
    'if [ -f "$p" ]; then printf \'W:%s\\n\' "${p%/.git}"; else printf \'R:%s\\n\' "${p%/.git}"; fi',
    'done; }',
  ]
  for (let i = 0; i < manual.length; i += 1) {
    const quoted = shq(manual[i])
    lines.push('if [ -e ' + quoted + '/.git ]; then printf \'M:%s\\n\' ' + quoted
      + '; else printf \'G:%s\\n\' ' + quoted + '; fi')
  }
  for (let i = 0; i < dirs.length; i += 1) {
    /* 原样拼进 `[ -d ]` 与 `DX:`（答复要按它和配置里的登记项对上号，去尾斜杠会让
       「目录已不在」与 keptDirs 对不上），只有 find 的起点过 repoKeyOf —— 理由与
       工作区那半相同（`-path` 要对齐 find 吐出来的拼法）。 */
    const raw = String(dirs[i] == null ? '' : dirs[i])
    const quoted = shq(raw)
    const root = shq(repoKeyOf(raw))
    const tag = 'D' + String(i)
    lines.push('if [ -d ' + quoted + ' ]; then')
    lines.push('{ find ' + root + ' -maxdepth ' + String(REPO_SCAN_DEPTH)
      + ' \\( ' + skip + ' \\) -prune -o ' + prune + '-name .git -prune -print 2>/dev/null'
      + ' | head -n ' + String(REPO_SCAN_HEAD)
      + ' | while IFS= read -r p; do',
    'case "$p" in */.git) ;; *) continue ;; esac',
    'if [ -f "$p" ]; then printf \'' + tag + 'W:%s\\n\' "${p%/.git}"; else printf \'' + tag + 'R:%s\\n\' "${p%/.git}"; fi',
    'done; }',
    'else printf \'' + tag + 'X:%s\\n\' ' + quoted + '; fi')
  }
  return lines.join('\n')
}

/* 工作区作为配置里的键：去掉尾部的斜杠（同一个目录两种写法要在配置里是同一个键），
   但根目录的 "/" 要留住。 */
function repoKeyOf(path) {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed.length > 0 ? trimmed : '/'
}

function manualReposOf(config, workspace) {
  const map = config != null && config.repos != null ? config.repos : null
  const list = map == null ? undefined : map[repoKeyOf(workspace)]
  return list === undefined ? [] : list
}

/* 登记的「含仓库目录」清单：与 manualReposOf 同一副骨架，读的是 repoDirs 那一格。 */
function repoDirsOf(config, workspace) {
  const map = config != null && config.repoDirs != null ? config.repoDirs : null
  const list = map == null ? undefined : map[repoKeyOf(workspace)]
  return list === undefined ? [] : list
}

/* 被隐藏的仓库（v0.4.0，与 repos / repoDirs 平行、同一副骨架）：客户端 24-repos.js
   的行右键「隐藏这个仓库」与折叠标题行右键「显示隐藏的仓库 / 全部恢复」都写这一格
   （经 git/repos-save 的 hide / unhide / unhideAll）。语义写在 70-config.js 的默认值
   那里：隐藏 = 从这个工作区的所有仓库清单里消失，所以过滤在下面的 readWorkspaceRepos
   里做（一次过滤，所有消费者一起变短），客户端拿到的是已经藏好的清单。 */
function hiddenReposOf(config, workspace) {
  const map = config != null && config.hiddenRepos != null ? config.hiddenRepos : null
  const list = map == null ? undefined : map[repoKeyOf(workspace)]
  return list === undefined ? [] : list
}

/* 被排除的目录（v0.5.0，与上面三份清单平行、同一副骨架）：语义 = **排除该目录及其
   任意级子孙**。它不参与「过滤清单」，而是参与**扫描本身**：那两处 find 把整棵子树
   剪掉（reposScanCommand 的 prune），所以它下面的仓库压根不会被发现 —— 与 hiddenRepos
   的「扫到了但不显示」是两件事（那个仍要付遍历的钱，大目录树上正是这里省下的）。
   写入口是 git/repos-save 的 exclude / unexclude，读入口是下面 readWorkspaceRepos 的
   `excluded` 字段（客户端标题行用它在菜单里列「已排除的目录（N）」）。 */
function excludedDirsOf(config, workspace) {
  const map = config != null && config.excludedDirs != null ? config.excludedDirs : null
  const list = map == null ? undefined : map[repoKeyOf(workspace)]
  return list === undefined ? [] : list
}

/* 一条路径是不是在这本隐藏账里。存储里的路径与清单里的路径可能只差尾部斜杠
   （读者手填过 /a/b/，扫描给的是 /a/b），所以按 repoKeyOf 的口径比 —— 与分组、
   与 Host 的配置键都是同一个读法。只有根目录 '/' 例外地保留它自己。 */
function repoPathSame(a, b) {
  return repoKeyOf(String(a == null ? '' : a)) === repoKeyOf(String(b == null ? '' : b))
}

/* 读一遍：扫描 + 合并手动清单 + 扫登记目录的子孙。手动清单里已经不在（或已不是
   仓库）的路径单独放在 `missing` 里 —— 配置是持久化的，目录会被删掉；这里宁可报
   出来让人移除，也不能让一条死路径把面板弄崩。扫描那半现在带颜色（reposScanCommand）：
   R=普通仓库、W=`.git` 是文件的仓库（worktree/子模块），两色都进 repos，W 的根另外
   进 `links` —— 客户端在仓库行旁标一个「wt」小标，说明这一行不是独立仓库而是链接
   工作区。登记目录那半发的是 `D<序号>R/W:` 与 `DX<序号>:`（标记协议见
   reposScanCommand）：子孙仓库照常进 repos/links（两半扫到同一个仓库时靠 found
   去重 —— 比如登记目录就嵌在工作区里，两边都会扫到它）；「目录 → 子孙仓库」另用
   `dirRepos` 带回去，客户端分组要用，Host 层不去重 —— 同一棵子孙出现在工作区组
   和目录组是客户端按最长前缀分组的事，这里把原始对应关系诚实带出去就好。 */
async function readWorkspaceRepos(input) {
  /* 扫的是**会话自己的工作区**，不是当前生效的仓库：读操作按 repo 参数化之后，
     面板可能正看着工作区外的某个路径，而仓库清单跟随的是项目本身。 */
  const workspace = sessionWorkdir(input)
  if (workspace === undefined) {
    return { ok: false, error: 'no-path', workspace: null, repos: [], manual: [], missing: [], links: [], dirs: [], dirRepos: {}, hidden: [], excluded: [] }
  }
  const config = await readConfigFile()
  const manual = manualReposOf(config, workspace)
  const dirs = repoDirsOf(config, workspace)
  /* 排除账（excludedDirsOf）：只喂给下面的扫描命令（它不会出现在「被过滤的清单」里
     —— 那些仓库根本没被扫到），另外原样带回答复，供客户端画「已排除的目录（N）」。 */
  const excluded = excludedDirsOf(config, workspace).slice()
  /* 隐藏账（hiddenReposOf）：下面所有「仓库清单」的数组都按它过滤 —— 一次过滤，
     面板的每一处消费者（变更页「全部」计数、历史页仓库下拉、工作树页的仓库组、配置页
     「仓库」组）一起变短，客户端不再自己过滤一遍（两边各写一份迟早漂移）。登记目录
     本身（dirs）不过滤：「隐藏登记目录」不是一个动作（见 PRD 2.5）。 */
  const hidden = hiddenReposOf(config, workspace).slice()
  const hiddenOf = {}
  for (let i = 0; i < hidden.length; i += 1) hiddenOf[repoKeyOf(hidden[i])] = true
  const visible = function (list) {
    const out = []
    for (let i = 0; i < list.length; i += 1) {
      if (hiddenOf[repoKeyOf(list[i])] !== true) out.push(list[i])
    }
    return out
  }
  /* 30s：正常工作区这条 find 是毫秒级的，但慢挂载上的大树真能走好几秒 —— 它不常
     发生，可一旦发生不该把后面的请求都堵到默认的 120s。登记目录在同一趟里扫，
     超时预算共用这一份。 */
  const probe = await invoke(reposScanCommand(workspace, manual, dirs, excluded), argsAt(input, sessionWorkdir(input)), null, { timeoutMs: 30000 })
  if (probe.exitCode !== 0 && probe.stdout.length === 0) {
    return { ok: false, error: 'scan-failed', workspace: workspace, repos: [], manual: manual, missing: [], links: [], dirs: [], dirRepos: {}, hidden: hidden.slice(0, REPO_LIST_MAX),
      excluded: excluded.slice(0, REPO_LIST_MAX),
      stderr: probe.stderr.slice(0, 400), sandboxDenied: probe.sandboxDenied === true }
  }
  const found = []
  const gone = []
  const linked = []
  const dirRepos = {}
  const rows = probe.stdout.split('\n')
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]
    if (row.length === 0) continue
    if (row.charAt(0) === 'D') {
      /* 登记目录那一半：DX=目录已不在（进 missing 让人移除）；DR/DW=子孙仓库，
         色标与序号在首个 `:` 之前（序号是纯数字，不会被路径里的冒号骗到）。 */
      const cut = row.indexOf(':', 1)
      if (cut < 2) continue
      if (row.charAt(cut - 1) === 'X') {
        const path = row.slice(cut + 1)
        if (path.length > 0 && gone.indexOf(path) < 0) gone.push(path)
        continue
      }
      const seq = parseInt(row.slice(1, cut - 1), 10)
      const kind = row.charAt(cut - 1)
      const root = row.slice(cut + 1)
      /* 序号越界（配置在扫描进行中被改写）或行被通道截半的：丢掉，宁少勿错。 */
      if (!(seq >= 0) || seq >= dirs.length) continue
      /* root 的准入口径用 isStoredPath（70-config.js）：远程工作区的会话里，
         扫描从 ssh://… 的起点原样带出前缀，仓库根是 `ssh://<alias>/<绝对路径>`
         的拼法，一样要收。 */
      if ((kind !== 'R' && kind !== 'W') || root.length === 0 || isStoredPath(root) !== true) continue
      const dir = dirs[seq]
      if (dirRepos[dir] === undefined) dirRepos[dir] = []
      if (dirRepos[dir].indexOf(root) < 0) dirRepos[dir].push(root)
      if (found.indexOf(root) < 0) found.push(root)
      if (kind === 'W' && linked.indexOf(root) < 0) linked.push(root)
      continue
    }
    if (row.indexOf('M:') === 0 || row.indexOf('G:') === 0) {
      /* 手动清单那一半：M=还在的仓库，G=已经不在（或已不是仓库）的路径。 */
      const path = row.slice(2)
      if (row.charAt(0) === 'M' && found.indexOf(path) < 0) found.push(path)
      else if (row.charAt(0) === 'G') gone.push(path)
      continue
    }
    /* find 那一半（管道里已经判完 [ -f ]）：R=普通仓库，W=.git 是文件的仓库根。
       输出被通道截断的话最后一行可能只剩半截 —— 不以 R:/W: 开头、或根为空的行
       直接丢掉，宁少勿错。 */
    const kind = row.charAt(0) === 'R' || row.charAt(0) === 'W' ? row.charAt(0) : ''
    if (kind === '') continue
    const root = row.slice(2)
    if (root.length === 0 || isStoredPath(root) !== true) continue
    if (found.indexOf(root) < 0) found.push(root)
    if (kind === 'W' && linked.indexOf(root) < 0) linked.push(root)
  }
  found.sort()
  gone.sort()
  linked.sort()
  /* dirs 只带「登记且还在」的（丢了的那几条已经在 missing 里）；dirRepos 的键序
     跟着 dirs，每目录的清单同样排序、封顶 —— 分组是客户端的事，这里的职责只是
     把对应关系按稳定的顺序交出去。 */
  const keptDirs = []
  for (let i = 0; i < dirs.length; i += 1) if (gone.indexOf(dirs[i]) < 0) keptDirs.push(dirs[i])
  keptDirs.sort()
  const sortedDirRepos = {}
  for (let i = 0; i < keptDirs.length; i += 1) {
    const list = dirRepos[keptDirs[i]]
    sortedDirRepos[keptDirs[i]] = (list === undefined ? [] : list).slice(0, REPO_LIST_MAX).sort()
  }
  /* 答复里的每一份清单都已经过隐藏账过滤（visible）：repos / manual / links /
     missing 与 dirRepos 的每个数组一起过滤 —— 「隐藏」的承诺是「从所有仓库清单的
     消费者里消失」，漏掉哪个数组，读者就会在某一处重新看见它。`hidden` 另把账本身
     带回去（排序、封顶）：客户端靠它画折叠标题行的「隐藏 M」与「显示隐藏的仓库」
     二级菜单，不再自己维护一份镜像。 */
  const visibleFound = visible(found)
  const sortedDirReposVisible = {}
  for (let i = 0; i < keptDirs.length; i += 1) {
    const list = sortedDirRepos[keptDirs[i]]
    sortedDirReposVisible[keptDirs[i]] = visible(list === undefined ? [] : list)
  }
  return {
    ok: true, workspace: workspace,
    /* 合并、去重、按路径排序：列表的顺序是路径的性质，不是 git 回答的顺序。 */
    repos: visibleFound.slice(0, REPO_LIST_MAX),
    /* manual 是**登记账**，不是给读者看的清单：隐藏不动它（PRD 2.3「隐藏不动
       repos / repoDirs，手动登记仍然在册，恢复即回原组」），所以这里刻意不过滤 ——
       客户端拿它判断「这一行是不是手动登记的」（× 按钮 / 菜单里的「从列表移除」），
       隐藏的路径根本不会有行，留在账上不会有任何视觉后果；恢复的时候它也就原样
       回原来那一组。 */
    manual: manual,
    missing: visible(gone),
    /* links 与 repos 同一套排序与封顶：清单是给人读的，顺序稳定比什么都要紧。 */
    links: visible(linked).slice(0, REPO_LIST_MAX),
    dirs: keptDirs,
    dirRepos: sortedDirReposVisible,
    /* 隐藏账：排序 + 封顶（与别的清单同一套口径）。它是「藏了哪些」的完整答案，
       恢复入口（折叠标题行右键）逐条读它。 */
    hidden: hidden.slice(0, REPO_LIST_MAX).sort(),
    /* 排除账：同样是「这个工作区排除了哪些」的完整答案（排序 + 封顶，与其它清单同一
       套口径）。客户端标题行右键据此画「已排除的目录（N）›」并逐条取消排除；它**不**
       过滤任何清单 —— 排除是在扫描里生效的，扫不到的仓库自然不在上面那几份里。 */
    excluded: excluded.slice(0, REPO_LIST_MAX).sort(),
    truncated: visibleFound.length > REPO_LIST_MAX,
  }
}

/* 登记或移除。add 按探测结果分流：有 `.git` → 手动仓库清单（行为与从前一字不差）；
   没有 `.git` 但存在且是目录 → 「含仓库目录」清单（v0.2.9 的新能力 —— 它自己不是
   仓库，扫的是子孙，git/repos 每次读都会照扫）；不存在 → missing。移除从两份
   清单里都试着删：调用方（客户端）只知道「这一行在列表里」，不知道它在哪份账上，
   幂等地两边都删才是对的；两边都不在就照旧原样返回当前清单，一个字节不写。

   v0.4.0 起同一个入口还管「隐藏」的三件事（hide / unhide / unhideAll）：与
   add / remove 一样「必须且只能有一个动作」—— 一次往返只换一件事，写错一个键
   不会变成两件事同时发生。隐藏账（hiddenRepos）与 repos / repoDirs 平行：
   **隐藏不动那两份清单**，手动登记仍然在册，恢复（unhide）就回原来那一组；
   隐藏也**不做磁盘探测**（账本动作：那个目录此刻在不在、还是不是仓库，是下一次
   读清单时的事，恢复一个已经不在的路径照样允许 —— 它落回 missing 行，可以再用
   「从列表移除」清掉）。三个动作都是写完返回最新清单（readWorkspaceRepos 的答复
   已经按新账过滤过），客户端一次往返就把整份列表换成新的。

   v0.5.0 再加两个动作 exclude / unexclude（标题行右键「添加排除目录…」与「已排除
   的目录 ›」里的取消排除）：语义是**排除该目录及其任意级子孙**，落进 excludedDirs，
   由 reposScanCommand 的 find 剪枝生效。与 hide 的两点不同，都写在这里：
     · **必须探测磁盘**：排除的是一个「扫描范围」，路径不存在（写错了）、是文件、
       或者等于工作区根本身（那会把整个工作区排除干净、一个仓库都扫不出来）时，
       存下去只会让读者以为生效了。所以这一条跟 add 一样先问一趟 shell。
     · 重复添加是**幂等成功**（与 add 的同值早退同一纪律）：不写盘、原样返回当前
       清单，客户端照常刷新、照常说「已排除」—— 读者点重了一下不是错误。 */
async function saveWorkspaceRepo(input) {
  const workspace = sessionWorkdir(input)
  if (workspace === undefined) {
    return { ok: false, error: 'no-path', workspace: null, repos: [], manual: [], missing: [], dirs: [], dirRepos: {}, hidden: [], excluded: [] }
  }
  const add = input != null && isStr(input.add) ? input.add.trim() : ''
  const remove = input != null && isStr(input.remove) ? input.remove.trim() : ''
  const hide = input != null && isStr(input.hide) ? input.hide.trim() : ''
  const unhide = input != null && isStr(input.unhide) ? input.unhide.trim() : ''
  const unhideAll = input != null && input.unhideAll === true
  const exclude = input != null && isStr(input.exclude) ? input.exclude.trim() : ''
  const unexclude = input != null && isStr(input.unexclude) ? input.unexclude.trim() : ''
  const given = (add.length > 0 ? 1 : 0) + (remove.length > 0 ? 1 : 0)
    + (hide.length > 0 ? 1 : 0) + (unhide.length > 0 ? 1 : 0) + (unhideAll === true ? 1 : 0)
    + (exclude.length > 0 ? 1 : 0) + (unexclude.length > 0 ? 1 : 0)
  if (given !== 1) {
    /* 老两条（add / remove）之间的冲突与「一个都没给」沿用原来那句话：既有调用方与
       回归套件（gp61 / gp82 / gp103）钉的就是它，这一轮只是又多了两个动作，不是改了
       老规矩。 */
    const legacy = hide.length === 0 && unhide.length === 0 && unhideAll !== true
      && exclude.length === 0 && unexclude.length === 0
    return {
      ok: false,
      error: legacy ? 'exactly one of add or remove is required'
        : 'exactly one of add, remove, hide, unhide, unhideAll, exclude or unexclude is required',
    }
  }
  const config = await readConfigFile()
  let list = manualReposOf(config, workspace).slice()
  let dirList = repoDirsOf(config, workspace).slice()
  let hiddenList = hiddenReposOf(config, workspace).slice()
  let excludedList = excludedDirsOf(config, workspace).slice()
  if (add.length > 0) {
    if (isStoredPath(add) !== true) return { ok: false, error: 'absolute path required', path: add }
    const check = await probeShell(input, 'if [ -e ' + shq(add) + '/.git ]; then echo repo; elif [ -d ' + shq(add) + ' ]; then echo dir; else echo none; fi')
    const kind = check.stdout.trim()
    if (kind === 'none') return { ok: false, error: 'missing', path: add }
    if (kind === 'repo') {
      if (list.indexOf(add) >= 0) return await readWorkspaceRepos(input)
      list.push(add)
    } else {
      if (dirList.indexOf(add) >= 0) return await readWorkspaceRepos(input)
      dirList.push(add)
    }
  } else if (remove.length > 0) {
    const next = []
    for (let i = 0; i < list.length; i += 1) if (list[i] !== remove) next.push(list[i])
    const nextDirs = []
    for (let i = 0; i < dirList.length; i += 1) if (dirList[i] !== remove) nextDirs.push(dirList[i])
    /* 两份清单都没删掉东西（remove 本来就不在）= 照旧原样返回当前清单，一个字节
       不写 —— 与旧版只对 repos 早退同一纪律。 */
    if (next.length === list.length && nextDirs.length === dirList.length) return await readWorkspaceRepos(input)
    list = next
    dirList = nextDirs
  } else if (hide.length > 0) {
    if (isStoredPath(hide) !== true) return { ok: false, error: 'absolute path required', path: hide }
    /* 同一条已经在账上：不写盘、原样返回当前清单（与 add / remove 的同值早退同一
       纪律 —— 重申式点击常来同值，别的键也少冒一次被并发写回抹掉的风险）。 */
    let already = false
    for (let i = 0; i < hiddenList.length; i += 1) if (repoPathSame(hiddenList[i], hide)) already = true
    if (already === true) return await readWorkspaceRepos(input)
    hiddenList.push(hide)
  } else if (unhide.length > 0) {
    if (isStoredPath(unhide) !== true) return { ok: false, error: 'absolute path required', path: unhide }
    const next = []
    for (let i = 0; i < hiddenList.length; i += 1) if (repoPathSame(hiddenList[i], unhide) !== true) next.push(hiddenList[i])
    /* 账上本来就没有这一条：一个字节不写，原样返回当前清单。 */
    if (next.length === hiddenList.length) return await readWorkspaceRepos(input)
    hiddenList = next
  } else if (exclude.length > 0) {
    /* 排除一个目录（及其任意级子孙）。三条守卫，全部在写盘之前过，任何一条不过都
       返回 ok:false + 一句中文，配置一个字节不动：
         ① 必须是绝对路径（isStoredPath：本地 / 开头，ssh:// 工作区是本插件一贯的
            拼法）；② 必须存在、且真的是一个目录（是文件给另一句话）；③ 不能等于
            工作区根 —— 那等于把整个工作区排除掉，扫描将永远一个仓库都扫不出来，
            与其让它「看起来生效了」，不如当场说清。 */
    if (isStoredPath(exclude) !== true) {
      return {
        ok: false, error: 'absolute path required', path: exclude,
        stderr: '要排除的是哪个目录？路径必须是绝对路径（本地以 / 开头；ssh:// 工作区用 ssh://<主机>/<路径> 的拼法）',
      }
    }
    if (repoPathSame(exclude, workspace) === true) {
      return {
        ok: false, error: 'workspace-root', path: exclude,
        stderr: '这是会话工作区本身：把它排除掉就一个仓库都扫不出来了 —— 要排除的是工作区里面的某棵子树',
      }
    }
    const probe = await probeShell(input, 'if [ -d ' + shq(exclude) + ' ]; then echo dir; elif [ -e ' + shq(exclude) + ' ]; then echo file; else echo none; fi')
    const kind = probe.stdout.trim()
    if (kind !== 'dir') {
      if (kind === 'file') {
        return {
          ok: false, error: 'not-a-directory', path: exclude,
          stderr: '这是一个文件，不是目录 —— 只能排除目录（连同它下面任意层级的子孙）',
        }
      }
      if (kind === 'none') {
        return {
          ok: false, error: 'missing', path: exclude,
          stderr: '这个目录不存在：' + exclude,
        }
      }
      /* 探不动（远端通道断、权限、沙箱）：如实说，别把它当成「不存在」。 */
      const said = probe.stderr.trim()
      return {
        ok: false, error: 'probe-failed', path: exclude,
        sandboxDenied: probe.sandboxDenied === true,
        stderr: '看不了这个路径：' + (said.length > 0 ? said : '退出码 ' + String(probe.exitCode)) + ' —— 没有写进配置',
      }
    }
    /* 同一条已经在账上（尾部斜杠的写法差异不算两条）：幂等成功，不写盘。 */
    let already = false
    for (let i = 0; i < excludedList.length; i += 1) if (repoPathSame(excludedList[i], exclude)) already = true
    if (already === true) return await readWorkspaceRepos(input)
    /* 存归一化之后的拼法（去尾斜杠）：`-path` 模式与 find 吐出来的绝对路径要逐字
       对得上，两处拼法差一个斜杠就剪不掉。repoPathSame 之后也认这条账。 */
    excludedList.push(repoKeyOf(exclude))
  } else if (unexclude.length > 0) {
    /* 取消排除：校验与那边同一套（绝对路径、不能是工作区根），但**不探测磁盘** ——
       要取消的是一条「扫描范围」，盘上那个目录已经没了也照样该能从账上清掉（与
       unhide 同一条纪律：账本动作不做磁盘探测）。 */
    if (isStoredPath(unexclude) !== true) {
      return {
        ok: false, error: 'absolute path required', path: unexclude,
        stderr: '要取消排除的是哪个目录？路径必须是绝对路径（本地以 / 开头；ssh:// 工作区用 ssh://<主机>/<路径> 的拼法）',
      }
    }
    const next = []
    for (let i = 0; i < excludedList.length; i += 1) if (repoPathSame(excludedList[i], unexclude) !== true) next.push(excludedList[i])
    /* 账上本来就没有这一条：一个字节不写，原样返回当前清单。 */
    if (next.length === excludedList.length) return await readWorkspaceRepos(input)
    excludedList = next
  } else {
    if (hiddenList.length === 0) return await readWorkspaceRepos(input)
    hiddenList = []
  }
  /* 写的还是那份完整配置（readConfigFile 拿到的已是归一化过的，repos 随行）；只动
     这一个工作区的那一条，别的键原样带过去。四份清单一并写：add / remove /
     hide / exclude 那几支只改了自己那份，另外几份写回的是原值（writeConfigFile 会
     归一化，空数组那一格因此自然消失 —— 全部恢复 / 取消完排除之后配置里不留一行
     空账）。 */
  const repos = Object.assign({}, config.repos)
  repos[repoKeyOf(workspace)] = list
  const repoDirs = Object.assign({}, config.repoDirs)
  repoDirs[repoKeyOf(workspace)] = dirList
  const hiddenRepos = Object.assign({}, config.hiddenRepos)
  hiddenRepos[repoKeyOf(workspace)] = hiddenList
  const excludedDirs = Object.assign({}, config.excludedDirs)
  excludedDirs[repoKeyOf(workspace)] = excludedList
  const written = await writeConfigFile(Object.assign({}, config, { repos: repos, repoDirs: repoDirs, hiddenRepos: hiddenRepos, excludedDirs: excludedDirs }), argsAt(input, null))
  if (written.ok !== true) return written
  /* 答复带的是合并后的新清单：客户端一次往返就能把整份列表换成新的。 */
  return await readWorkspaceRepos(input)
}

/* ── 生效仓库的后端账（按工作区一格）──

   单击选定的生效仓库过去只记在浏览器的 localStorage 里，而且键是「会话 id」：
   会话 id 一换（开新对话）、浏览器一换、缓存一清，账就没了，面板于是回落到
   工作区默认仓库 —— 读者切了几次的仓库「过一会老是变回第一个」，正是这个 bug。
   生效仓库跟着的应该是这个工作区，不是某一次对话：所以它按工作区分键存进插件
   配置（normalizeConfig 的 appliedRepos），换浏览器、换机器、开新会话都还是它。

   为什么读改写都放在 Host、客户端只递「这个会话、哪个仓库」：config-save 是
   「整份换掉」的写法 —— 客户端先读整份、改一个键、再整体写回，读与写之间别人
   落盘的键（另一台浏览器刚存的草稿、全局档正在改的 git 路径）会被这一次整体
   写回悄悄抹掉，draftSave 同一条理由（70-config.js 那一段写全了）。这里与
   saveWorkspaceRepo 一样只动自己那一格，其余键原样带过去，谁也抹不掉谁。 */

/* 读当前工作区记的生效仓库。repo 非空时顺手探测一次它还在不在、git 还读不读得
   动 —— 记的账是持久化的，目录会被删/搬走；**.git 是文件（worktree/子模块）时
   里面那条 gitdir 还可能指向别处**（Windows 上建的 worktree 整棵拷来 Linux，
   gitdir 写的是 D:/ 盘符路径），文件在、git 却读不动。两种坏都答空串（不套用），
   但**不删账**：也许只是暂时挂不上，读者下一次单击自然会覆写它。stale: true 把
   「账上有、盘上读不了」这件事说破，客户端据此安静维持现状 —— 不做这一步，账
   就会每次打开面板把读者自动带进「这个目录不是 Git 仓库」的说明页。 */
async function appliedRepoSnapshot(input) {
  const workspace = sessionWorkdir(input)
  if (workspace === undefined) {
    return { ok: false, error: 'no-path', workspace: null, repo: '' }
  }
  const config = await readConfigFile()
  const key = repoKeyOf(workspace)
  const found = config.appliedRepos[key]
  let repo = isStr(found) ? found : ''
  if (repo.length > 0) {
    /* probeShell 的 workdir 是会话自己的目录 —— 正合「检查别处路径」的教条：
       要检查的这个仓库多半不在会话目录里，拿它当 workdir 只会在 spawn 那一步
       就失败。`[ -e ]` 加一道 `rev-parse --absolute-git-dir`：前者只证明 .git
       这个文件/目录在，后者才是「git 认这是不是一个仓库」—— worktree 的
       gitlink 指向不存在的 gitdir 时前者真、后者假。与面板打开时对每个仓库的
       身份读数（64-history.js readPanelIdentity）同一道判据，账本与面板才不会
       各说各话。一次 spawn，是账本的自检，不是仓库读数，不进读缓存。 */
    const check = await probeShell(input, 'if [ -e ' + shq(repo) + '/.git ] && '
      + gitCmd() + ' -C ' + shq(repo) + ' rev-parse --absolute-git-dir >/dev/null 2>&1; then echo repo; else echo gone; fi')
    if (check.stdout.trim() !== 'repo') {
      return { ok: true, workspace: workspace, repo: '', stale: true }
    }
  }
  return { ok: true, workspace: workspace, repo: repo }
}

/* 存/清当前工作区的生效仓库。repo 空串 = 删除语义（这个工作区回到默认回落），
   非空必须是 / 开头、不超过 APPLIED_PATH_MAX 的绝对路径。**不做存在性探测**：
   客户端只会把扫描清单里的路径送来，而读的那条（appliedRepoSnapshot）已经对
   死路径自愈 —— 存进一个此刻还在、明天被删的路径，不是这次保存该拦的事。

   同值早退：重申式单击常来同值 —— 与账上完全一致的那一次连盘都不该碰
   （draftSave 同一条纪律），别的键也少冒一次被并发写回抹掉的风险。 */
async function saveAppliedRepo(input) {
  const workspace = sessionWorkdir(input)
  if (workspace === undefined) {
    return { ok: false, error: 'no-path', workspace: null }
  }
  const repo = input != null && isStr(input.repo) ? input.repo.trim() : ''
  if (repo.length > 0 && (isStoredPath(repo) !== true || repo.length > APPLIED_PATH_MAX)) {
    return { ok: false, error: 'absolute path required', repo: repo }
  }
  const config = await readConfigFile()
  const map = Object.assign({}, config.appliedRepos)
  const key = repoKeyOf(workspace)
  if (repo.length === 0) delete map[key]
  else map[key] = repo
  /* 改完的副本与原账逐键一致（含「删一条本来就没有的」）= 一个字节不用写。 */
  if (map[key] === config.appliedRepos[key]) {
    return { ok: true, workspace: workspace, repo: repo, unchanged: true }
  }
  /* 写这份文件要这个会话的沙箱策略 —— 它在任何工作区之外（writeConfigFile 的
     那段说明），argsAt 把 sessionId 带上，理由与 saveWorkspaceRepo 相同。 */
  const written = await writeConfigFile(Object.assign({}, config, { appliedRepos: map }), argsAt(input, null))
  if (written.ok !== true) return written
  return { ok: true, workspace: workspace, repo: repo }
}

/* ── 真实删除一个仓库的文件夹（git/repo-delete，不可恢复）──

   语义是「把磁盘上的整个目录递归删掉」：含 .git、未跟踪文件、未提交改动、没推送的
   提交。它不是 git clean（那只动未跟踪路径）、不是「从列表移除」（那只是账本动作）、
   也不是「隐藏」。破坏性动作错不起，所以这一条是**两段式确认以后**才会到的最后一道
   关卡：客户端第一次点只把菜单项变红字，第二次点才发这条 RPC（25-worktree.js /
   80-panel.js 的 armed 先例），到这里照办，不再多问一遍（那个读者是同一个人）。

   守卫全在动磁盘**之前**过，任何一条不过都返回 ok:false + 中文原因，磁盘一个字节
   不动（与 79e-fileops.js 的三个文件系统动作同一条纪律）：

     1. repo 为空 / 不是绝对路径（isStoredPath，ssh:// 拼法算绝对）→ absolute path required；
     2. repo 与会话工作区相同、或它是工作区的上级目录 → 拒。这一条挡的是最容易毁掉
        整个项目的一次手滑；比较用**归一化后的绝对路径**（fileOpCollapse 把 .. 走上去、
        重复斜杠合并掉），所以 /a/b/../b、/a/b/ 这类写法与 /a/b 一样被拦住 ——
        「.. 越界」不是另一条规则，是同一条规则在归一化之后的必然结果；
     3. 路径已经不存在 → 不报错，按「已经没了」处理：只清账本，答 removed:'gone'；
     4. 路径存在但 [ -e <path>/.git ] 不成立 → 拒 not-a-repository。这一条挡的是
        「读者以为在删一个仓库、其实在删一个普通目录」—— 只想让它从列表消失的话，
        隐藏与从列表移除都在，不必动磁盘；
     5. 上面都过才动手：本地且本机有 fs/promises → fsp.rm(path, {recursive:true,
        force:true})；远程工作区（ssh://）或没有 fsp（动态桥那半的拼接体里没有那个
        import）→ 远端 shell 的 `rm -rf -- <absolute>`。判据与 79e-fileops.js 的
        fileOpRemove 一字不差（fileOpImplOf：在不在本机 × 有没有 fsp，两条缺一不可
        —— 只看 fsp 会把远端机器上的绝对路径拿到本机上删）。

   删成功后清 repos / repoDirs / hiddenRepos 里这一条，appliedRepos 正好是它时清掉
   （面板于是回落到清单里第一个可见仓库），invalidateRepo(repo) 掉读缓存，答复里带
   合并后的最新清单（与 git/repos-save 同一条「一次往返换掉整份列表」纪律）。

   它不进「命令」页：不是 git 命令（77-cmdrec.js 只记 git 命令）；成败靠客户端块内
   note / 提示条说。 */
async function repoDeleteRun(input) {
  const workspace = sessionWorkdir(input)
  if (workspace === undefined) {
    return { ok: false, error: 'no-path', stderr: '这个会话的工作区还没确定 —— 没有动磁盘上的任何东西' }
  }
  const raw = input != null && isStr(input.repo) ? input.repo.trim() : ''
  if (raw.length === 0 || isStoredPath(raw) !== true) {
    return {
      ok: false, error: 'absolute path required', repo: raw,
      stderr: '要删的是哪一条仓库？路径必须是绝对路径（以 / 开头）—— 没有动磁盘上的任何东西',
    }
  }
  const target = repoKeyOf(raw)
  const targetRemote = remotePartsOf(target)
  /* 远端那一半把 ssh://<alias>/<远端绝对路径> 折成远端机器上的绝对路径（Windows
     盘符前面那个斜杠要摘掉，见 79e-fileops.js 的 fileOpRemoteAbsolute）；本地就是
     路径自己。fileOpCollapse 合并重复斜杠、把 .. 走上去（字符级，不依赖 node:path，
     片段里也没有它）。 */
  const targetAbsolute = fileOpCollapse(targetRemote === undefined
    ? fileOpTrimSlash(target)
    : fileOpTrimSlash(fileOpRemoteAbsolute(targetRemote.remotePath)))
  const wsKey = repoKeyOf(workspace)
  const wsRemote = remotePartsOf(wsKey)
  const wsAbsolute = fileOpCollapse(wsRemote === undefined
    ? fileOpTrimSlash(wsKey)
    : fileOpTrimSlash(fileOpRemoteAbsolute(wsRemote.remotePath)))
  /* 守卫 2：工作区本身、或它的上级目录（含根目录 —— 它是所有人的上级）。 */
  const isAncestor = targetAbsolute === '/' || wsAbsolute === targetAbsolute
    || wsAbsolute.indexOf(targetAbsolute + '/') === 0
  if (isAncestor === true) {
    return {
      ok: false, error: 'workspace-path', repo: raw, absolute: targetAbsolute,
      stderr: '这是会话工作区本身（或它的上级目录），不能从这里删 —— '
        + '要删的是**工作区里面**的某个仓库目录（工作区：' + wsAbsolute + '）',
    }
  }
  /* 守卫 3 / 4 的证据来自一趟 shell（一次 spawn 问完两件事：在不在、是不是仓库根）。
     probeShell 的 workdir 是会话自己的目录，正合「检查别处路径」的教条。 */
  const probe = await probeShell(input,
    'if [ -e ' + shq(targetAbsolute) + ' ]; then if [ -e ' + shq(targetAbsolute) + '/.git ]; then echo repo; else echo no-git; fi; else echo gone; fi')
  const kind = probe.stdout.trim()
  if (kind !== 'repo' && kind !== 'no-git' && kind !== 'gone') {
    const said = probe.stderr.trim()
    return {
      ok: false, error: 'probe-failed', repo: raw, absolute: targetAbsolute,
      sandboxDenied: probe.sandboxDenied === true,
      stderr: '看不了这个路径：' + (said.length > 0 ? said : '远端退出码 ' + String(probe.exitCode))
        + ' —— 没有动磁盘上的任何东西',
    }
  }
  if (kind === 'no-git') {
    return {
      ok: false, error: 'not-a-repository', repo: raw, absolute: targetAbsolute,
      stderr: '这不是一个仓库根（里面没有 .git）—— 只想让它从列表消失请用「隐藏」或「从列表移除」',
    }
  }
  let removed = 'gone'
  if (kind === 'repo') {
    /* 守卫 5：两条实现路径，判据与 79e-fileops.js 的 fileOpRemove 一字不差。 */
    const impl = fileOpImplOf(targetRemote, fileOpHasFsp())
    if (impl === 'local') {
      const local = fsp
      try {
        await local.rm(targetAbsolute, { recursive: true, force: true })
      } catch (error) {
        return {
          ok: false, error: 'remove-failed', repo: raw, absolute: targetAbsolute,
          stderr: '删除失败：' + fileOpDetail(error) + ' —— 有些东西可能已经删掉了',
        }
      }
    } else {
      /* `rm -rf --`：目录连同里面的文件一起，与菜单上说的话一致；-- 让以 - 开头的
         名字也安全。POSIX 方言（Windows 主机由它自己的 bash 读这段脚本）。 */
      const removedProbe = await invoke('rm -rf -- ' + shq(targetAbsolute), argsAt(input, null), null, { timeoutMs: 60000 })
      if (removedProbe.exitCode !== 0) {
        const said = removedProbe.stderr.trim()
        return {
          ok: false, error: 'remove-failed', repo: raw, absolute: targetAbsolute,
          sandboxDenied: removedProbe.sandboxDenied === true,
          stderr: '删除失败：' + (said.length > 0 ? said : '远端退出码 ' + String(removedProbe.exitCode))
            + ' —— 有些东西可能已经删掉了',
        }
      }
    }
    removed = 'dir'
  }
  /* 清账本：四条清单里这一条（repos / repoDirs / hiddenRepos 三份持久账，
     appliedRepos 只在正好是它的时候清 —— 那是「生效仓库回落到第一个可见仓库」的
     后端那一半）。三份清单的过滤用 repoPathSame，尾部斜杠的写法差异不算两条。 */
  const config = await readConfigFile()
  const key = repoKeyOf(workspace)
  const keepOut = function (list) {
    const out = []
    const source = Array.isArray(list) ? list : []
    for (let i = 0; i < source.length; i += 1) if (repoPathSame(source[i], target) !== true) out.push(source[i])
    return out
  }
  const repos = Object.assign({}, config.repos)
  repos[key] = keepOut(config.repos[key])
  const repoDirs = Object.assign({}, config.repoDirs)
  repoDirs[key] = keepOut(config.repoDirs[key])
  const hiddenRepos = Object.assign({}, config.hiddenRepos)
  hiddenRepos[key] = keepOut(config.hiddenRepos[key])
  const appliedRepos = Object.assign({}, config.appliedRepos)
  if (repoPathSame(appliedRepos[key], target) === true) delete appliedRepos[key]
  const written = await writeConfigFile(
    Object.assign({}, config, { repos: repos, repoDirs: repoDirs, hiddenRepos: hiddenRepos, appliedRepos: appliedRepos }),
    argsAt(input, null))
  if (written.ok !== true) return written
  /* 这个仓库的读缓存（refs / status / refs 表……）现在描述的是一个不存在的目录，
     留着只会让下一次读拿到旧账。 */
  invalidateRepo(target)
  const fresh = await readWorkspaceRepos(input)
  /* 答复 = 删除结果 + 最新清单：客户端一次往返就把整份列表换成新的，与
     git/repos-save 同一条纪律。扫描那一半就算失败了，删除本身也是成了的 ——
     所以 ok 跟着删除结果走，清单带的是 fresh 里那份（空就空，客户端照画）。 */
  return Object.assign({}, fresh, {
    ok: true, repo: target, absolute: targetAbsolute, removed: removed,
  })
}

/* ── 列一层目录（git/fs-dirs）：给「选择目录」弹窗用的只读接口 ──

   仓库树标题行右键的「添加仓库…」与「添加排除目录…」都先用一个弹窗选本机目录
   （交互照 dsh-ssh-workspace 的「选择本地目录」）。这个接口是那个弹窗的唯一数据源：
   只列**一层**（不递归），默认只回目录，`all: true` 时也回文件（弹窗现在不用它，
   留着是因为「挑一个文件」是同一个对话框迟早要答的问题，多一个分支比多一条 RPC 便宜）。

   几个刻意的取舍：

     · **命令行而不是 fs 服务**：与这个文件别的探测同一条路（invoke + 会话自己的
       沙箱策略），ssh:// 工作区的会话因此天然答的是**那台远端机器**上的目录 ——
       「本机」在这个插件里一贯指「这个会话的命令在哪台机器上跑」。本地会话就是
       本机，一个字节的额外逻辑都没有。
     · **path 缺省取会话工作区**：弹窗一打开就该落在项目里，而不是读者的家目录。
     · `parent` 由 Host 算（字符串切，不 stat）：根目录答 null，弹窗据此把「返回上级」
       按钮置灰。Windows 盘符根（`D:/`）同样答 null。
     · 符号链接**按目录处理**（`[ -d ]` 跟随），但只列一层，所以不存在递归问题；
       断链（指向不存在）既不是目录也不是文件，安静跳过。
     · 只读：不建目录、不改任何东西。名字里带换行的那种目录这条协议表达不了（行协议
       的老限制），跳过不影响其它项。

   答复：`{ ok, path, parent, entries: [{name, path}], truncated, code?, error? }`。
   错误时 `error` 直接是中文句子（弹窗原文照抄成「无法加载目录：…」），`code` 是给
   排障用的短码。 */
const FS_DIRS_MAX = 500

/* 上一级目录：根 / 盘符根答 null，其余切掉最后一段。纯字符串（片段里没有 node:path，
   远端也不该为此多跑一趟）。 */
function fsDirParentOf(absolute) {
  if (!isStr(absolute) || absolute.length === 0) return null
  if (absolute === '/') return null
  const drive = /^([A-Za-z]:)\//.exec(absolute)
  if (drive !== null) {
    /* `D:/x` → `D:/`；`D:/` 自己已经是根，答 null（盘符根没有上一级）。 */
    const lead = drive[1]
    if (absolute.length <= lead.length + 1) return null
    const at = absolute.lastIndexOf('/')
    return at <= lead.length ? lead + '/' : absolute.slice(0, at)
  }
  const cut = absolute.lastIndexOf('/')
  if (cut < 0) return null
  return cut === 0 ? '/' : absolute.slice(0, cut)
}

async function fsDirsSnapshot(input) {
  const raw = input != null && isStr(input.path) ? input.path.trim() : ''
  const workspace = sessionWorkdir(input)
  const target = raw.length > 0 ? raw : (isStr(workspace) ? workspace : '')
  if (target.length === 0) {
    return {
      ok: false, code: 'no-path', error: '这个会话的工作区还没确定，先打开一个工作区再选目录',
      path: null, parent: null, entries: [],
    }
  }
  if (isStoredPath(target) !== true) {
    return {
      ok: false, code: 'absolute path required',
      error: '要列的是哪个目录？路径必须是绝对路径（本地以 / 开头；ssh:// 工作区用 ssh://<主机>/<路径> 的拼法）',
      path: target, parent: null, entries: [],
    }
  }
  /* 存储拼法（可能是 ssh://<alias>/<远端绝对路径>）与 shell 认的绝对路径是两样：
     命令里要用后者，答复里要用前者（客户端拿答复的 path 继续往下走）。远端那一半
     的换算在本插件里是 fileOpRemoteAbsolute / fileOpCollapse 这一套（79e-fileops.js），
     与 repoDeleteRun 同一个用法。 */
  const remote = remotePartsOf(target)
  const absolute = fileOpCollapse(remote === undefined
    ? fileOpTrimSlash(target)
    : fileOpTrimSlash(fileOpRemoteAbsolute(remote.remotePath)))
  if (absolute.length === 0) {
    return { ok: false, code: 'absolute path required', error: '这个路径不像一条绝对路径', path: target, parent: null, entries: [] }
  }
  /* 一条命令答完三种拒绝 + 一份清单：在不在、是不是目录、读不读得动，然后才是列举。
     `-mindepth 1` 跳过起点自己，`-maxdepth 1` 只列一层；目录判定放在 while 里做，
     因为 `-type d` 不跟随符号链接，而读者选目录时看到的那条链接几乎总是个目录。 */
  const wantFiles = input != null && input.all === true
  const script = 'd=' + shq(absolute) + '\n'
    + 'if [ ! -e "$d" ]; then printf \'E:missing\\n\'\n'
    + 'elif [ ! -d "$d" ]; then printf \'E:not-a-directory\\n\'\n'
    + 'elif [ ! -r "$d" ] || [ ! -x "$d" ]; then printf \'E:denied\\n\'\n'
    + 'else find "$d" -mindepth 1 -maxdepth 1 -print 2>/dev/null | while IFS= read -r one; do\n'
    + 'if [ -d "$one" ]; then printf \'D:%s\\n\' "$one"\n'
    + (wantFiles === true ? 'elif [ -f "$one" ]; then printf \'F:%s\\n\' "$one"\n' : '')
    + 'fi\ndone\nfi\n'
  const probe = await invoke(script, argsAt(input, sessionWorkdir(input)), null, { timeoutMs: 20000 })
  const lines = probe.stdout.split('\n')
  const entries = []
  let truncated = false
  let refused = ''
  for (let i = 0; i < lines.length; i += 1) {
    const row = lines[i]
    if (row.length === 0) continue
    if (row.indexOf('E:') === 0) { refused = row.slice(2); continue }
    const kind = row.charAt(0)
    if ((kind !== 'D' && kind !== 'F') || row.charAt(1) !== ':') continue
    const full = row.slice(2)
    if (full.length === 0) continue
    if (entries.length >= FS_DIRS_MAX) { truncated = true; continue }
    const at = full.lastIndexOf('/')
    const name = at < 0 ? full : full.slice(at + 1)
    if (name.length === 0) continue
    /* 答复里的路径回到「存储拼法」：远端工作区补回 ssh://<alias> 前缀，客户端手里的
       path 于是与服务端同一套写法（下一次请求原样递回来），配置里的角色也一致。
       形状固定 {name, path}（`all: true` 只是可能多回几条文件，字段不换）。 */
    entries.push({ name: name, path: remote === undefined ? full : 'ssh://' + remote.alias + full })
  }
  if (refused.length > 0) {
    const said = refused === 'missing'
      ? '这个目录不存在：' + absolute
      : (refused === 'not-a-directory'
        ? '这不是一个目录：' + absolute
        : '没有读这个目录的权限：' + absolute)
    return { ok: false, code: refused, error: said, path: target, parent: null, entries: [] }
  }
  /* 命令本身失败（不是上面那三种，例如远端通道断了）且没有任何输出：如实报。 */
  if (probe.exitCode !== 0 && lines.length <= 1) {
    const stderr = probe.stderr.trim()
    return {
      ok: false, code: 'list-failed',
      error: '列不出这个目录：' + (stderr.length > 0 ? stderr : '退出码 ' + String(probe.exitCode)),
      path: target, parent: null, entries: [], sandboxDenied: probe.sandboxDenied === true,
    }
  }
  entries.sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0) })
  const parentAbsolute = fsDirParentOf(absolute)
  return {
    ok: true, path: target,
    parent: parentAbsolute === null ? null : (remote === undefined ? parentAbsolute : 'ssh://' + remote.alias + parentAbsolute),
    entries: entries, truncated: truncated,
  }
}
