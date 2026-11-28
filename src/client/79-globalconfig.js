    /* ── 面板「配置」页的另一半：全局配置 ──

       原先这里是一页挂在 DSH 设置面板（左下角 → 设置）里的「dsh-git-idea配置」，
       2026-10 起整页搬进面板的「配置」页，作为与「项目配置」并列的一档作用域：
       插件自己的行为、git 在这台机器上的位置、提交身份与换行符，还有只属于这个
       浏览器的外观与节奏。搬动只换了住处，没换读写路径 —— 还是 20-prefs.js 那两层
       （插件配置走 Host 的 json，本浏览器走 localStorage），Host 那半一行都不用动。

       这个文件必须排在 80-panel.js 之前：GitConfigPane 在「全局」那一档渲染
       GitGlobalConfigPane（构建脚本的顺序契约：只用上面定义过的东西）。 */

    /* ── 提交身份：写在 git 自己的配置里 ──

       这一组和插件配置文件不是一回事：`user.name` / `user.email` 是 git 的
       设置，写进去以后终端里的 git、IDEA、钩子看到的都是同一个作者。所以这里既读
       又写，而且落点只有一个：这台机器的 git 配置（`--global`）—— 机器上的 git 就
       是一份，写本地那份是项目自己的事，归配置页「项目配置」档管（80-panel.js），
       两档各说各的，这里不再挑写进哪。

       面板不替你署名：空着的框一个字节都不写（`git config user.name ''` 正是「empty
       ident name」那个错误的来路），两个都空就什么也不做并说清楚。 */
    function GitIdentityGroup(props) {
      /* 面板把手里的 session id 递下来；组件单独渲染（测试）时退回
         lastSession —— chip 一直挂在输入框旁，是它把这件事记下来的那个面。 */
      const remembered = useLastSession()
      const sessionId = props != null && typeof props.sessionId === 'string' && props.sessionId.length > 0
        ? props.sessionId
        : remembered
      const [state, setState] = React.useState(null)
      const [name, setName] = React.useState('')
      const [email, setEmail] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState('')
      const [problem, setProblem] = React.useState('')

      /* 只把 session id 交给 Host，路径由它自己从会话的工作区解出来 —— 和面板、
         chip 走的是同一条路，也就落在这个会话的沙箱策略里。 */
      const request = function () {
        return sessionId.length > 0 ? { sessionId: sessionId } : {}
      }
      const load = function () {
        callHost('git/identity', request()).then(function (data) {
          setState(data)
          setProblem('')
          /* 预填：先给此刻生效的那一份，没有再给机器上的那一份。读者要改的就是它。 */
          const effectiveName = text(data.name)
          const effectiveEmail = text(data.email)
          setName(effectiveName.length > 0 ? effectiveName : text(data.globalName))
          setEmail(effectiveEmail.length > 0 ? effectiveEmail : text(data.globalEmail))
        }, function (failure) { setProblem(failureText(failure)) })
      }
      React.useEffect(function () { load() }, [sessionId])

      const save = function () {
        if (busy) return
        setBusy(true)
        setNote('')
        setProblem('')
        /* host 的 git/identity-save 还收 scope，客户端固定发 global：这一组只管
           这台机器的那份，写本地归项目档（80-panel.js），不让读者在这里挑。 */
        const payload = { scope: 'global', name: name, email: email }
        if (sessionId.length > 0) payload.sessionId = sessionId
        callHost('git/identity-save', payload).then(function (result) {
          setBusy(false)
          setState(result)
          setNote('已写进这台机器的 git 配置：' + result.written.join('、'))
        }, function (failure) {
          setBusy(false)
          setProblem(failureText(failure))
        })
      }

      const ready = state != null
      const missing = ready && state.needsIdentity === true
      const source = function (value, origin) {
        const one = text(value)
        if (one.length === 0) return '没有配'
        const from = text(origin)
        return from.length === 0 ? one : (one + '（来自 ' + from + '）')
      }

      return h('div', null,
        h('div', { className: 'dsh-git-set-group' }, '提交身份（写在 git 自己的配置里）'),
        h('div', { className: 'dsh-git-set-hint' },
          'git 不知道作者是谁时会拒绝提交，而这台机器上终端里的 git 也用同一份配置。面板空着的框一个字节都不写。'),

        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '此刻生效'),
          h('span', { className: missing === true ? 'dsh-git-set-hint dsh-git-warn' : 'dsh-git-set-hint' },
            ready !== true ? '正在读取…'
              : (missing === true
                ? '还缺：' + (state.nameMissing === true ? '名字' : '邮箱') + ' —— 提交会被 git 拒绝'
                : (source(state.name, state.nameOrigin) + ' · ' + source(state.email, state.emailOrigin))))),

        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '名字'),
          h('input', {
            className: 'dsh-git-input dsh-git-set-input',
            placeholder: '提交里显示的名字',
            value: name,
            onChange: function (event) { setName(event.target.value) },
          })),

        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '邮箱'),
          h('input', {
            className: 'dsh-git-input dsh-git-set-input',
            placeholder: 'you@example.com',
            value: email,
            onChange: function (event) { setEmail(event.target.value) },
          })),

        h('div', { className: 'dsh-git-set-row' }, h('span', { className: 'dsh-git-set-label' }, '写进哪里'),
          h('span', { className: 'dsh-git-set-hint' }, '写进这台机器的 git 配置（--global）—— 项目自己的那份归配置页「项目配置」档')),

        h('div', { className: 'dsh-git-set-row' },
          h('button', {
            type: 'button', className: 'dsh-git-btn dsh-git-primary',
            disabled: busy,
            onClick: save,
          }, busy ? '写入中…' : '写入 git 配置'),
          h('span', { className: 'dsh-git-set-hint' }, '写进去就是以后所有提交的作者，别的工具也看得到')),

        note.length > 0 ? h('div', { className: 'dsh-git-set-row dsh-git-set-hint' }, note) : null,
        problem.length > 0 ? h('div', { className: 'dsh-git-set-row dsh-git-error' }, problem) : null)
    }

    /* ── git 位置：这台机器上的哪个 git ──

       每一行命令都以同一个词开头，而那个词默认来自部署的 PATH。装在不在这条 PATH 上的
       地方（Homebrew 前缀、IDE 自带的 git、nix profile）时，面板以前只会说「这台机器
       上找不到 git」—— 既是错的，也没给出下一步。所以它是个设置。 */
    /* ── GitHub 授权（全局档的一组）：token 与设备码「网页授权」的入口 ──

       ghToken 手贴（fine-grained 或 classic PAT），也可以在「Actions」页签里走设备
       码流程（那需要先配 OAuth App 的 Client ID）。token 的存储与展示都在宿主那半
       （71-gh-http.js 的哨兵约定）：这一格的输入框只收「新贴的值」—— 框里是空的
       就什么都不写，配置里现有的 token（客户端只见哨兵）原样留着；「清除授权」才
       把空串写进去。两个都空 = 未授权，Actions 页签就只剩匿名能看的那部分。 */
    function GitGhAuthGroup() {
      const plugin = usePluginConfig()
      const [tokenDraft, setTokenDraft] = React.useState('')
      const [clientDraft, setClientDraft] = React.useState(
        plugin != null && typeof plugin.ghOAuthClientId === 'string' ? plugin.ghOAuthClientId : '')
      const [proxyDraft, setProxyDraft] = React.useState(
        plugin != null && typeof plugin.ghProxy === 'string' ? plugin.ghProxy : '')
      React.useEffect(function () {
        setClientDraft(plugin != null && typeof plugin.ghOAuthClientId === 'string' ? plugin.ghOAuthClientId : '')
      }, [plugin != null ? plugin.ghOAuthClientId : ''])
      React.useEffect(function () {
        setProxyDraft(plugin != null && typeof plugin.ghProxy === 'string' ? plugin.ghProxy : '')
      }, [plugin != null ? plugin.ghProxy : ''])

      const setPluginKey = function (key, value) {
        const next = Object.assign({}, plugin)
        next[key] = value
        savePluginConfig(next)
      }
      const commitToken = function (value) {
        setTokenDraft(value)
        /* 只有真贴了内容才写：空串不是「清空 token」的意思（那有专门的按钮）——
           不然归一化把哨兵顶掉，一次误触的退格就把授权抹了。 */
        if (value.trim().length > 0) setPluginKey('ghToken', value.trim())
      }
      const authorized = ghTokenAuthorized(plugin)
      const tail = ghTokenTail(plugin)

      return h('div', null,
        h('div', { className: 'dsh-git-set-group' }, 'GitHub 授权'),
        h('div', { className: 'dsh-git-set-hint' },
          '「Actions」页签用它读 GitHub API：未授权也能看公共仓库（匿名 60 次/小时），授权后 5000 次/小时，私有仓库只有授权后读得到。'),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '令牌（PAT）'),
          h('input', {
            className: 'dsh-git-input dsh-git-set-input',
            placeholder: authorized === true
              ? '已保存（尾号 ' + (tail.length > 0 ? tail : '----') + '）—— 贴新 token 覆盖'
              : '贴 GitHub PAT（fine-grained 或 classic）',
            value: tokenDraft,
            onChange: function (event) { commitToken(event.target.value) },
          }),
          authorized === true
            ? h('button', {
              type: 'button', className: 'dsh-git-btn',
              title: '删掉已保存的 token，回到未授权（匿名）',
              onClick: function () { setTokenDraft(''); setPluginKey('ghToken', '') },
            }, '清除授权')
            : null),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, ''),
          h('span', { className: 'dsh-git-set-hint' },
            'token 只保存在部署配置目录旁的 dsh-git-idea.json 里；浏览器与界面日志里只有尾 4 位。手贴后立刻生效（输入框留在原地，方便核对贴没贴全）。')),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, 'OAuth Client ID'),
          h('input', {
            className: 'dsh-git-input dsh-git-set-input',
            placeholder: 'OAuth App 的 Client ID（可选）',
            value: clientDraft,
            onChange: function (event) { setPluginKey('ghOAuthClientId', event.target.value) },
          })),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, ''),
          h('span', { className: 'dsh-git-set-hint' },
            '填了它，「Actions」页签才会出现「用 GitHub 网页授权」按钮（设备码方式：不用手贴 token，网页确认一次，token 由宿主直接收进配置）。')),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, 'API 代理'),
          h('input', {
            className: 'dsh-git-input dsh-git-set-input',
            placeholder: '留空 = 直连 api.github.com',
            value: proxyDraft,
            onChange: function (event) { setPluginKey('ghProxy', event.target.value) },
          })),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, ''),
          h('span', { className: 'dsh-git-set-hint' },
            '当前版本此格仅作占位（配了也仍是直连）；部署在代理链后面时，给 DSH 进程的环境加 NODE_USE_ENV_PROXY=1，让 Node 的 fetch 走环境代理。')))
    }

    function GitToolchainGroup(props) {
      /* 面板把手里的 session id 递下来（GitIdentityGroup 同一个先例）；组件单独渲染
         （测试）时退回 lastSession。探测跟着会话的沙箱策略走 —— 面板里真正跑起来的
         git 命令用的就是它，答出来的才是这台机器在该会话里的真实答案；不带会话的
         探测会落进部署默认策略，而那条策略跑不跑得动是沙箱自己的事。 */
      const remembered = useLastSession()
      const sessionId = props != null && typeof props.sessionId === 'string' && props.sessionId.length > 0
        ? props.sessionId
        : remembered
      const plugin = usePluginConfig()
      const committed = usePluginConfigCommitted()
      const [draftPath, setDraftPath] = React.useState(plugin.gitPath)
      const [tool, setTool] = React.useState(null)
      React.useEffect(function () { setDraftPath(plugin.gitPath) }, [plugin.gitPath])

      const request = function () {
        return sessionId.length > 0 ? { sessionId: sessionId } : {}
      }
      const probe = function () {
        callHost('git/toolchain', request()).then(function (data) { setTool(data) }, function (failure) {
          setTool({ ok: false, path: '', version: '', found: false, reason: 'probe-failed', error: failureText(failure) })
        })
      }
      /* 问的时机是**Host 确认过之后**，不是敲键的时候：草稿是即时的，而
         `savePluginConfig` 有 400ms 去抖，落盘之后 Host 才回话。挂在草稿上问，
         问到的是上一份配置 —— 真机上量到的就是界面永远慢一步（写入坏路径之后那一行
         还说「来自 PATH」，要等下一次改动才改口）；挂在每次按键上还会把一次询问变成
         每个字符一次。`committed` 只在答复带着配置回来时动。 */
      React.useEffect(function () { probe() }, [committed, sessionId])

      const commitPath = function (value) {
        setDraftPath(value)
        const next = Object.assign({}, plugin)
        next.gitPath = value
        savePluginConfig(next)
      }
      const found = tool != null && tool.found === true
      const reason = tool == null ? '' : text(tool.reason)
      /* 「检查跑不起来」与「机器上没有 git」是两回事：前者把真实原因亮出来
         （沙箱拦下的原话、宿主拒答的原话），后者才轮到「装上它」。 */
      const verdict = tool == null
        ? '正在检查…'
        : (found
          ? ('现在用的是 ' + tool.path + (tool.fromPath === true ? '（来自 PATH）' : '（设置里写的就是它）')
            + ' · ' + text(tool.version))
          : (reason === 'configured-missing'
            ? '设置里写的这个路径不可用：它不存在，或者不是可执行文件。面板里的每条命令都会失败。'
            : reason === 'probe-blocked'
              ? ('这条检查在沙箱里没跑成' + (text(tool.path).length > 0 ? '（git 在 ' + tool.path + '）' : '')
                + '：' + (text(tool.detail).length > 0 ? tool.detail : '宿主没有给出原因')
                + '。机器上未必没有 git —— 面板的命令跟着会话的沙箱策略走，多半不受这条影响。')
              : reason === 'probe-failed' || text(tool.platform) === 'probe-failed'
                ? ('检查没能完成：' + (text(tool.error).length > 0 ? tool.error : '宿主没有给出原因')
                  + '。这不是「这台机器上没有 git」。')
                : '这台机器的 PATH 上没有 git。装上它，或者在下面写一个绝对路径。'))

      return h('div', null,
        h('div', { className: 'dsh-git-set-group' }, 'git 位置'),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '可执行文件'),
          h('input', {
            className: 'dsh-git-input dsh-git-set-input',
            placeholder: '留空 = 用 PATH 里的 git',
            value: draftPath,
            onChange: function (event) { commitPath(event.target.value) },
          })),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, ''),
          h('span', { className: found === true ? 'dsh-git-set-hint' : 'dsh-git-set-hint dsh-git-warn' }, verdict)),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, ''),
          h('button', { type: 'button', className: 'dsh-git-btn', onClick: probe }, '再检查一次'),
          h('span', { className: 'dsh-git-set-hint' }, '面板读、写、初始化用的都是这一个；会话工作区是 ssh:// 远程主机时，指的是那台远端机上的 git')))
    }

    /* ── 远程主机：ssh:// 会话的三方言判定与 Git Bash 通道 ──

       会话工作区是 ssh:// 远程工作区时，那台远端可能是 Linux / macOS（POSIX
       登录 shell，脚本原样透传）、也可能是 Windows OpenSSH（登录 shell 是
       cmd.exe，POSIX git 脚本必败，面板只会说「不是 git 仓库」）。插件的对策：
       首次需要时判定一次方言 —— 测得 POSIX、测得 cmd、没测出来按 POSIX 兜底，
       三种状态分得清清楚楚 —— 测得的结论**按工作区永久记录**进插件配置
       （host 70-config.js 的 remoteTransports），之后这个工作区直接读记录、
       不再探测；cmd 方言才走 Git Bash 通道（`cd /d "<路径>" && "<bash>" -s`，
       脚本原文从 stdin 喂入）。通道要的 bash 在配置里手填，空则远端自动发现
       （where git 向上推同树 bin\bash.exe；C:\Windows\System32\bash.exe 是 WSL
       存根，明确拒绝）。这一组把三态结论、通道状态与发现失败的原因说给人听，
       并让记录可见、可清（清了下一读重新判定）。 */
    function RemoteTransportGroup(props) {
      const remembered = useLastSession()
      const sessionId = props != null && typeof props.sessionId === 'string' && props.sessionId.length > 0
        ? props.sessionId
        : remembered
      const plugin = usePluginConfig()
      const [draftPath, setDraftPath] = React.useState(plugin.remoteBashPath)
      const [snap, setSnap] = React.useState(null)
      const [checking, setChecking] = React.useState(false)
      const [clearing, setClearing] = React.useState(false)
      const [note, setNote] = React.useState('')
      React.useEffect(function () { setDraftPath(plugin.remoteBashPath) }, [plugin.remoteBashPath])

      const load = function (refresh) {
        const payload = refresh === true ? { refresh: true } : {}
        if (sessionId.length > 0) payload.sessionId = sessionId
        callHost('git/remote-transport', payload).then(function (data) {
          setSnap(data)
          setChecking(false)
        }, function (failure) {
          setSnap({ ok: false, remote: false, reason: 'rpc-failed', detail: failureText(failure) })
          setChecking(false)
        })
      }
      React.useEffect(function () { load(false) }, [sessionId])

      const commitPath = function (value) {
        setDraftPath(value)
        const next = Object.assign({}, plugin)
        next.remoteBashPath = value
        savePluginConfig(next)
      }

      /* 永久记录的那半句：有记录说记录（何时判的），没有就不说。 */
      const recordedNote = function () {
        const at = snap != null && typeof snap.recordedAt === 'number' ? snap.recordedAt : 0
        if (!(at > 0)) return '判定已按工作区永久记录，之后不再探测'
        const said = new Date(at)
        return '判定已按工作区永久记录（' + (isNaN(said.getTime()) ? String(at) : said.toLocaleString()) + '），之后不再探测'
      }
      const detail = snap == null ? '' : text(snap.detail)
      const dialect = snap == null ? '' : text(snap.dialect)
      const verdict = snap == null
        ? '正在检查…'
        : (snap.ok === false
          ? '读不到通道状态：' + detail
          : (snap.remote !== true
            ? '本会话不是 ssh:// 远程工作区 —— 这一组只在远程会话里有答案，本地会话的 git 命令不走这一通道。'
            : (dialect === 'posix-fallback' || (dialect === 'posix' && snap.measured !== true)
              ? '方言没测出来（' + (detail.length > 0 ? detail : '远端没有应答') + '），本次按 POSIX 兜底透传；兜底不是结论，没有写入永久记录，之后会自动重探。'
              : (dialect === 'posix'
                ? '测得 POSIX 主机（Linux/macOS）：脚本原样透传，不需要 Git Bash 通道。' + recordedNote() + '。'
                : (text(snap.bash).length > 0
                  ? ('测得 Windows 主机（登录 shell 是 cmd.exe）：git 命令经 Git Bash 执行 —— ' + text(snap.bash)
                    + (snap.source === 'config' ? '（配置页指定的）' : '（自动发现的）'))
                  + '。' + recordedNote() + '。' + (detail.length > 0 ? ' · ' + detail : '')
                  : (detail.length > 0 ? detail : '测得 Windows 主机，但 Git Bash 通道还没就绪：在下面手填远端 bash 的绝对路径。'))))))

      const clearRecord = function () {
        if (clearing) return
        setClearing(true)
        setNote('')
        const payload = sessionId.length > 0 ? { sessionId: sessionId } : {}
        callHost('git/remote-transport-clear', payload).then(function (result) {
          setClearing(false)
          setNote(result != null && result.cleared === true
            ? '已清除这个工作区的判定记录：下一次读会重新判定（测得的新结论会重新落记录）。'
            : '这个工作区本来就没有判定记录。')
          load(false)
        }, function (failure) {
          setClearing(false)
          setNote('清除失败：' + failureText(failure))
        })
      }

      return h('div', null,
        h('div', { className: 'dsh-git-set-group' }, '远程主机（ssh:// 会话的三方言判定与 Git Bash 通道）'),
        h('div', { className: 'dsh-git-set-hint' },
          '远端可能是 Linux / macOS（POSIX，脚本原样透传）或 Windows（登录 shell 是 cmd.exe，git 命令改经 Git Bash 执行）。首次读取时判定一次并按工作区永久记录，之后不再探测；判定状态与记录见下面。Windows 的通道要一个 bash：填 Git for Windows 的 bash.exe 绝对路径（例：D:\\soft\\Git\\bin\\bash.exe），留空则自动发现 —— System32 下的 bash.exe 是 WSL 存根，不会采用。'),

        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '远程 bash 路径'),
          h('input', {
            className: 'dsh-git-input dsh-git-set-input',
            placeholder: '留空 = 自动发现（where git 向上推 bin\\bash.exe）',
            value: draftPath,
            onChange: function (event) { commitPath(event.target.value) },
          })),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '判定与通道'),
          h('span', {
            className: text(snap != null && snap.remote === true && dialect === 'cmd' && text(snap.bash).length === 0
              ? 'dsh-git-set-hint dsh-git-warn' : 'dsh-git-set-hint'),
          }, verdict)),
        snap != null && snap.remote === true && snap.origin === 'record'
          ? h('div', { className: 'dsh-git-set-row' },
            h('span', { className: 'dsh-git-set-label' }, ''),
            h('button', {
              type: 'button', className: 'dsh-git-btn', disabled: clearing,
              onClick: clearRecord,
            }, clearing ? '清除中…' : '清除这个工作区的判定记录'),
            h('span', { className: 'dsh-git-set-hint' }, note.length > 0 ? note : '删掉永久记录，下一次读重新判定（怀疑远端换过系统时用）'))
          : null,
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, ''),
          h('button', {
            type: 'button', className: 'dsh-git-btn', disabled: checking,
            onClick: function () { setChecking(true); load(true) },
          }, checking ? '检查中…' : '再检查一次'),
          h('span', { className: 'dsh-git-set-hint' }, '绕开缓存重新解析远端 bash')))
    }

    /* ── 换行符：写在 ~/.gitconfig 里的那两个键 ──

       项目档的换行组（80-panel.js）答的是「这个仓库怎么办」，这一组答的是「这台机器
       默认怎么办」：两行读写都落在 `--global` 那份（~/.gitconfig），终端里的 git 用
       同一份，没有自己答案的仓库也吃它。读写走 74-identity.js 的两条新路由
       （git/global-config 读、git/global-config-save 写），都带上 session id ——
       全局写没有仓库可指名，会话是唯一能说出该用哪份沙箱策略的东西（identitySave
       的 global 分支同一个先例）。

       每行下拉首项固定「不设置（清掉 --global 的这条）」＝ unset：项目档的「跟随
       全局」清掉的是 local、退回机器那份，这里清掉的本身就是机器那份。选中即写
       （即清），答复里的 config 为准重画、不回显输入（identitySave /
       projectConfigSave 的同一条原则）。

       宿主旧版兜底：DSH 不重启时正在运行的宿主进程没有这两条新路由，callHost 会把
       10-state.js HOST_NOT_READY 重试耗尽的原话（is not registered）带回来 —— 那与
       这个仓库、与 git 都无关，照 80-panel.js remoteHostOld 的路数给一行灰字出路
       （重启 DSH 后这里才能读写），不甩错误原文；其余失败照 GitIdentityGroup 的
       problem 路子把 git 的原话说出来。 */
    function GitCrlfGroup(props) {
      const sessionId = props != null && typeof props.sessionId === 'string' ? props.sessionId : ''
      const [snap, setSnap] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState('')
      const [problem, setProblem] = React.useState('')

      /* 与读同形的请求底座：读写都带上 session id（上面注释里的那条先例）。 */
      const request = function () {
        return sessionId.length > 0 ? { sessionId: sessionId } : {}
      }
      const load = function () {
        callHost('git/global-config', request()).then(function (data) {
          setSnap(data)
          setProblem('')
        }, function (failure) {
          const said = failureText(failure)
          setSnap({ ok: false, stderr: said })
          /* 宿主旧版那一种不上 problem：下面那行灰字出路替它说话，原文不上屏；
             其余失败照 GitIdentityGroup 的路子把话说出来。 */
          if (said.indexOf(HOST_NOT_READY) < 0) setProblem(said)
        })
      }
      React.useEffect(function () { load() }, [sessionId])

      const configOf = function (key) {
        const one = snap != null && snap.config != null ? snap.config[key] : null
        return one != null ? one : { global: '', globalOrigin: '' }
      }
      /* 读失败里的宿主旧版那一种：与远端组 remoteHostOld 同一条判据。 */
      const hostOld = snap != null && snap.ok !== true
        && text(snap.stderr).indexOf(HOST_NOT_READY) >= 0

      const saveLine = function (key, next) {
        if (busy) return
        setBusy(true)
        setNote('')
        setProblem('')
        const payload = request()
        if (next.length === 0) payload.unset = [key]
        else payload.set = (function () { const one = {}; one[key] = next; return one })()
        callHost('git/global-config-save', payload).then(function (result) {
          setBusy(false)
          if (result == null || result.ok !== true) {
            setProblem(commandDetail(result) || '保存失败')
            return
          }
          /* 读回来而不是回显输入：写进去的值 git 怎么记下的，以此刻的问询为准。 */
          setSnap(result)
          setNote(next.length === 0
            ? ('已清掉 --global 的 ' + key + '：这台机器不再有这条默认值')
            : ('已写进这台机器的 git 配置：' + key + ' = ' + next))
        }, function (failure) {
          setBusy(false)
          setProblem(failureText(failure))
        })
      }

      /* 一行的画法照项目档 lineSelect（80-panel.js）：标签 + 下拉 + 右边一句话。
         右边那句话答「当前全局值与来源」，宿主旧版时如实说读不到。 */
      const line = function (key, choices, title) {
        const entry = configOf(key)
        const value = text(entry.global)
        const options = [h('option', {
          key: 'unset', value: '',
          title: '清掉 --global 的 ' + key + '（本来没配也算成功）',
        }, '不设置（清掉 --global 的这条）')]
        for (let i = 0; i < choices.length; i += 1) {
          options.push(h('option', { key: choices[i], value: choices[i] }, choices[i]))
        }
        return h('div', { className: 'dsh-git-set-row', key: key },
          h('span', { className: 'dsh-git-set-label' }, key),
          h('select', {
            className: 'dsh-git-set-select', value: value, title: title,
            disabled: busy || hostOld === true,
            onChange: function (event) { saveLine(key, event.target.value) },
          }, options),
          h('span', { className: 'dsh-git-set-hint' },
            hostOld === true
              ? '宿主旧版，读不到'
              : ('当前全局：' + (value.length > 0
                ? value + (text(entry.globalOrigin).length > 0 ? '（来自 ' + entry.globalOrigin + '）' : '')
                : '未配置'))))
      }

      return h('div', null,
        h('div', { className: 'dsh-git-set-group' }, '换行符（这台机器的 git 换行配置）'),
        h('div', { className: 'dsh-git-set-hint' },
          '这两行写的是 --global 那份（~/.gitconfig），终端里的 git 用同一份。autocrlf=true 检出转 CRLF、提交转回 LF，input 只在提交时转 LF，false 不转；safecrlf 是把关开关，换行转换不可逆（行尾抹过一遍还原不回去）时 true 让 git 拒绝、warn 只警告、false 不把关。选中即写，首项「不设置」＝清掉 --global 的这条。'),

        line('core.autocrlf', ['true', 'false', 'input'], '检出时把 LF 转 CRLF、提交时转回 LF（input 只在提交时转 LF，false 什么都不转）'),
        line('core.safecrlf', ['true', 'false', 'warn'], '换行转换不可逆（会丢字）时的把关开关：true 让 git 拒绝这次操作、warn 只警告照做、false 不把关'),

        hostOld === true
          ? h('div', { className: 'dsh-git-set-row dsh-git-set-hint' },
            '换行符这两行要在重启 DSH、加载新版宿主之后才能读写 —— 现在运行的宿主进程还是旧版，没有这两条路由；重启 DSH 后回到这里，这里显示的才是一份真正的答案')
          : null,

        note.length > 0 ? h('div', { className: 'dsh-git-set-row dsh-git-set-hint' }, note) : null,
        problem.length > 0 ? h('div', { className: 'dsh-git-set-row dsh-git-error' }, problem) : null)
    }

    /* ── worktree 的目录映射编辑器：列表态 + 编辑态 ──

        「配置 → 全局配置」的 worktree 组专用（不像快捷命令编辑器那样还有历史页
        ⚡ 菜单那一处使用）。结构照 QuickCommandsEditor 同一副骨架：列表态 + 编辑
        态、删除两段式（第一次点把按钮换成「确认删除」）、上限 50 条 —— 超出的那次
        新增不保存并把原因说在编辑器里（Host 归一化里的截断只是兜底）。配置读写
        走 usePluginConfig / savePluginConfig，那一层已有 400ms 去抖，这里不另开炉灶。
        条目的形状清洗不在客户端做（20-prefs.js 里 worktreeDirMappings 一格的说明）：
        这里只拦「两条都填了」，空半条的条目保存不了；Host 那边 normalizeWorktreeDirMappings
        收尾。 */
    const WORKTREE_DIR_MAPPINGS_MAX = 50
    let worktreeDirMappingSeq = 0
    function worktreeDirMappingId() {
      worktreeDirMappingSeq += 1
      return 'wdm-' + String(Date.now()) + '-' + String(worktreeDirMappingSeq)
    }
    function WorktreeDirMappingsEditor(props) {
      const plugin = usePluginConfig()
      const mappings = plugin != null && Array.isArray(plugin.worktreeDirMappings) ? plugin.worktreeDirMappings : []
      const [mode, setMode] = React.useState('list')
      const [draft, setDraft] = React.useState({ id: null, from: '', to: '' })
      const [problem, setProblem] = React.useState('')
      const [armDel, setArmDel] = React.useState('')

      const startNew = function () {
        setDraft({ id: null, from: '', to: '' })
        setProblem('')
        setArmDel('')
        setMode('edit')
      }
      const startEdit = function (one) {
        setDraft({ id: one.id, from: text(one.from), to: text(one.to) })
        setProblem('')
        setArmDel('')
        setMode('edit')
      }
      const backToList = function () {
        setProblem('')
        setArmDel('')
        setMode('list')
      }

      const save = function () {
        const from = draft.from.trim()
        const to = draft.to.trim()
        if (from.length === 0 || to.length === 0) { setProblem('原目录和替换目录都要填'); return }
        const list = mappings.slice()
        let at = -1
        for (let i = 0; i < list.length; i += 1) if (list[i].id === draft.id) { at = i; break }
        if (at < 0) {
          if (list.length >= WORKTREE_DIR_MAPPINGS_MAX) {
            setProblem('最多 ' + String(WORKTREE_DIR_MAPPINGS_MAX) + ' 条 —— 先删掉几条再新增，这条没有保存')
            return
          }
          list.push({ id: worktreeDirMappingId(), from: from, to: to })
        } else {
          list[at] = { id: draft.id, from: from, to: to }
        }
        savePluginConfig(Object.assign({}, plugin, { worktreeDirMappings: list }))
        setProblem('')
        setMode('list')
      }

      /* 删除也走两段式（QuickCommandsEditor 同款）：第一次点把按钮换成「确认删除」，
         配置只在第二次点时写。 */
      const drop = function (one) {
        if (armDel !== one.id) { setArmDel(one.id); return }
        const next = []
        for (let i = 0; i < mappings.length; i += 1) if (mappings[i].id !== one.id) next.push(mappings[i])
        savePluginConfig(Object.assign({}, plugin, { worktreeDirMappings: next }))
        setArmDel('')
      }

      if (mode === 'edit') {
        return h('div', { className: 'dsh-git-qc-box' },
          h('div', { key: 'h', className: 'dsh-git-qc-head' }, draft.id == null ? '新建目录映射' : '编辑目录映射'),
          h('label', { key: 'f', className: 'dsh-git-qc-field' },
            h('span', { key: 'k', className: 'dsh-git-qc-k' }, '原目录（另一台机器上的前缀）'),
            clearable('wdmf', h('input', {
              className: 'dsh-git-input', placeholder: '例：D:/code/www/gs/zuodian', autoFocus: true,
              value: draft.from,
              onChange: function (event) {
                setDraft({ id: draft.id, from: event.target.value, to: draft.to })
              },
            }), draft.from.length > 0, function () {
              setDraft({ id: draft.id, from: '', to: draft.to })
            })),
          h('label', { key: 't', className: 'dsh-git-qc-field' },
            h('span', { key: 'k', className: 'dsh-git-qc-k' }, '替换目录（这台机器上的路径）'),
            clearable('wdmt', h('input', {
              className: 'dsh-git-input', placeholder: '例：/code/www/gs/zuodian',
              value: draft.to,
              onChange: function (event) {
                setDraft({ id: draft.id, from: draft.from, to: event.target.value })
              },
            }), draft.to.length > 0, function () {
              setDraft({ id: draft.id, from: draft.from, to: '' })
            })),
          h('div', { key: 'x', className: 'dsh-git-qc-hint' },
            '识别 worktree 的主目录时，路径以原目录开头的那一段整段替换成替换目录（前缀匹配，D:/… 与 D:\\… 两种写法都认；从上到下第一条配上的生效）。'),
          problem.length > 0 ? h('div', { key: 'er', className: 'dsh-git-error' }, problem) : null,
          h('div', { key: 'a', className: 'dsh-git-qc-actions' },
            h('button', { key: 'ok', type: 'button', className: 'dsh-git-btn dsh-git-primary', onClick: save }, '保存'),
            h('button', { key: 'no', type: 'button', className: 'dsh-git-btn', onClick: backToList }, '取消')))
      }

      const rows = []
      if (mappings.length === 0) {
        rows.push(h('div', { key: 'none', className: 'dsh-git-menu-dim dsh-git-qc-empty' },
          '还没有目录映射。worktree 从别的机器整棵拷来（如在 Windows 上建好拿到这台 Linux 用）',
          h('br'), '而 .git 里记的还是那台机器的路径时，配一条：',
          h('br'), 'D:/code/www/gs/zuodian → /code/www/gs/zuodian'))
      } else {
        for (let i = 0; i < mappings.length; i += 1) {
          const one = mappings[i]
          rows.push(h('div', { key: one.id, className: 'dsh-git-wdm-row' },
            h('span', { key: 'f', className: 'dsh-git-wdm-from', title: text(one.from) }, text(one.from)),
            h('span', { key: 'a', className: 'dsh-git-qc-k' }, '→'),
            h('span', { key: 't', className: 'dsh-git-wdm-to', title: text(one.to) + '\n' + '路径以 ' + text(one.from) + ' 开头的那一段替换成 ' + text(one.to) }, text(one.to)),
            h('button', {
              key: 'e', type: 'button', className: 'dsh-git-btn', title: '编辑这条目录映射',
              onClick: function (event) { stopEvent(event); startEdit(one) },
            }, '编辑'),
            h('button', {
              key: 'd', type: 'button',
              className: 'dsh-git-btn' + (armDel === one.id ? ' dsh-git-danger' : ''),
              title: armDel === one.id ? '再点一次确认删除' : '删除这条目录映射',
              onClick: function (event) { stopEvent(event); drop(one) },
            }, armDel === one.id ? '确认删除' : '删除')))
        }
      }
      return h('div', { className: 'dsh-git-qc-box' },
        h('div', { key: 'h', className: 'dsh-git-qc-head' },
          '目录映射' + (mappings.length > 0
            ? '（' + String(mappings.length) + '/' + String(WORKTREE_DIR_MAPPINGS_MAX) + '）' : '')),
        rows,
        h('div', { key: 'a', className: 'dsh-git-qc-actions' },
          h('button', { key: 'new', type: 'button', className: 'dsh-git-btn', onClick: startNew }, '新增'),
          h('span', { key: 'n', className: 'dsh-git-menu-dim' }, '保存在插件配置里，识别 worktree 主目录时套用')))
    }

    /* ── 全局配置这一档的整页 ──

       老设置页 GitSettingsSection 的正文，去掉页首大标题（作用域切换那排已经说了
       「全局配置」）。中间的组收进左右两列（46-css.js 的 dsh-git-set-cols，窄面板
       正文放不下两列时自动叠回单列 —— 叠回去先左列后右列，先后与拆分前的 DOM
       一致）：左列插件自己的行为（存下面的 dsh-git-idea.json），右列 git 与这台
       机器（git 位置、换行符、提交身份 --global）加只属于本浏览器的一组收尾；
       页首说明与 pluginConfigError 行留在两列之外、照旧整页宽。 */
    function GitGlobalConfigPane(props) {
      const sessionId = props != null && typeof props.sessionId === 'string' ? props.sessionId : ''
      const settings = useGitSettings()
      const [draft, setDraft] = React.useState(settings)
      const plugin = usePluginConfig()
      const [pdraft, setPdraft] = React.useState(plugin)

      React.useEffect(function () { setDraft(settings) }, [settings])
      React.useEffect(function () { setPdraft(plugin) }, [plugin])

      const setPlugin = function (key, value) {
        const next = Object.assign({}, pdraft)
        next[key] = value
        setPdraft(next)
        savePluginConfig(next)
      }

      /* 「分支会话历史」组（79c-branchhistory.js 的全局半）：改的是
         pdraft.branchHistory 里嵌着的那两格（defaultOn / maxSessions）—— 嵌套键没有
         setPlugin 那样的平铺写法，这里只做一层浅拷贝再换格，走同一个整份保存通道。
         host 归一化拦得住的（越界数字、非布尔）这里也先拦一遍：数字不合 1–50 就不
         落笔，输入框里留着读者打到一半的草稿。 */
      const bhOf = function (source) {
        const one = source != null && typeof source.branchHistory === 'object' && source.branchHistory != null
          ? source.branchHistory
          : {}
        return {
          defaultOn: one.defaultOn === true,
          maxSessions: typeof one.maxSessions === 'number' && isFinite(one.maxSessions) && one.maxSessions >= 1
            ? one.maxSessions
            : 20,
        }
      }
      const setBranchHistory = function (key, value) {
        const next = Object.assign({}, pdraft)
        const one = Object.assign({}, bhOf(pdraft))
        one[key] = value
        next.branchHistory = one
        setPdraft(next)
        savePluginConfig(next)
      }
      const [maxDraft, setMaxDraft] = React.useState(String(bhOf(plugin).maxSessions))
      React.useEffect(function () { setMaxDraft(String(bhOf(plugin).maxSessions)) }, [plugin])

      const apply = function (next) {
        setDraft(next)
        saveSettings(next)
      }
      const set = function (key, value) {
        const next = Object.assign({}, draft)
        next[key] = value
        apply(next)
      }

      return h('div', {
        className: 'dsh-git-global',
        ref: function (node) {
          loadSettings(node != null ? node.ownerDocument : null)
          loadPluginConfig()
        },
      },
        h('div', { className: 'dsh-git-set-hint' },
          '这一半不跟着仓库走：保存在部署配置目录旁的 dsh-git-idea.json，换浏览器、换仓库都一致 —— 最后一组「本浏览器」例外，只管这个浏览器自己的外观与节奏。'),

        /* 中间的组收进左右两列（46-css.js 的 dsh-git-set-cols：grid + auto-fit/
           minmax，不用 JS 量宽）。分列按「这一组改的是谁」切：左列全是插件自己
           的行为，读写都在上面那个 dsh-git-idea.json；右列是 git 与这台机器的
           （git 位置、换行符、提交身份 --global），末尾再挂只属于本浏览器的一组
           —— 窄面板叠回单列时先左列后右列，先后次序与拆分前的 DOM 一致。 */
        h('div', { className: 'dsh-git-set-cols' },
          /* 左列：插件自己的行为（dsh-git-idea.json）。 */
          h('div', { className: 'dsh-git-set-col' },
            h('div', { className: 'dsh-git-set-group' }, '插件配置'),
            h('div', { className: 'dsh-git-set-hint' },
              pluginConfigPath.length > 0
                ? ('保存在 ' + pluginConfigPath + ' —— 换浏览器也一致')
                : '保存在部署配置目录旁的 dsh-git-idea.json —— 换浏览器也一致'),

            h('div', { className: 'dsh-git-set-row' },
              h('span', { className: 'dsh-git-set-label' }, '初始化仓库的默认分支'),
              clearable('init', h('input', {
                className: 'dsh-git-input dsh-git-set-input',
                placeholder: 'main',
                value: pdraft.initBranch,
                onChange: function (event) { setPlugin('initBranch', event.target.value) },
              }), pdraft.initBranch.length > 0, function () { setPlugin('initBranch', '') }, 'dsh-git-clearable-set'),
              h('span', { className: 'dsh-git-set-hint' }, '引导页「在此初始化仓库」会用它执行 git init -b；留空则用 git 自己的默认值')),

            h('div', { className: 'dsh-git-set-row' },
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: pdraft.cherryPickRecord === true,
                  onChange: function (event) { setPlugin('cherryPickRecord', event.target.checked) },
                }),
                h('span', null, 'cherry-pick 时记录来源（-x）'))),

            h('div', { className: 'dsh-git-set-group' }, '远程同步'),
            h('div', { className: 'dsh-git-set-hint' },
              '这三条是面板给 git 的实参，不是 git 自己的设置：下面没勾的，就是 git 原本的行为（`push.default`、`pull.rebase` 照旧生效）。'),

            h('div', { className: 'dsh-git-set-row' },
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: pdraft.fetchPrune !== false,
                  onChange: function (event) { setPlugin('fetchPrune', event.target.checked) },
                }),
                h('span', null, 'fetch 时删掉远端已经删了的远程分支（--prune）'))),

            h('div', { className: 'dsh-git-set-row' },
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: pdraft.pullRebase === true,
                  onChange: function (event) { setPlugin('pullRebase', event.target.checked) },
                }),
                h('span', null, 'pull 用 rebase 而不是 merge（--rebase）'))),

            h('div', { className: 'dsh-git-set-row' },
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: pdraft.pushSetUpstream === true,
                  onChange: function (event) { setPlugin('pushSetUpstream', event.target.checked) },
                }),
                h('span', null, '推送没有上游的分支时直接推上去并设上游（push -u）'))),

            h('div', { className: 'dsh-git-set-row' },
              h('span', { className: 'dsh-git-set-label' }, '也就是'),
              h('span', { className: 'dsh-git-set-hint' },
                'git fetch --all' + (pdraft.fetchPrune !== false ? ' --prune' : '')
                + ' · git pull' + (pdraft.pullRebase === true ? ' --rebase' : '')
                + ' · ' + (pdraft.pushSetUpstream === true ? 'git push -u <remote> <branch>（没有上游时）' : 'git push（没有上游时由面板问一句）'))),

            /* 快捷命令的管理组：和历史页 ⚡ 菜单里的编辑器是同一个组件（78-actions.js）——
               同一份配置、同一套校验，两处改的都是同一样东西。 */
            h('div', { className: 'dsh-git-set-group' }, '快捷命令'),
            h('div', { className: 'dsh-git-set-hint' },
              '自定义命令模板，历史页的 ⚡ 按钮一键执行；{branch}、{hash} 这类变量按当前分支和选中的提交代值。与那个菜单共用同一份（也保存在上面那个 json 里）。'),
            h(QuickCommandsEditor, { key: 'qc', initial: 'list' }),

            /* worktree 组（本组现在只有「目录映射」一项，组名留给以后的 worktree 全局
                设置）：它描述的是「这台机器上目录长什么样」（别的机器的路径在本机叫
                什么），跟插件与机器走而不是跟某个项目走，所以放全局档。 */
            h('div', { className: 'dsh-git-set-group' }, 'worktree'),
            h('div', { className: 'dsh-git-set-hint' },
              'worktree 的 .git 链接文件里记着主仓库的目录路径；整棵目录树从别的机器拷来时（如在 Windows 上建好、拿到这台 Linux 机器用），里面记的还是那台机器的路径（D:/code/…），这台机器的 git 读不动它。下面的「目录映射」类似虚拟机挂载的目录映射：识别 worktree 的主目录时，路径以「原目录」开头的那一段整段替换成「替换目录」（前缀匹配替换，D:/… 与 D:\\… 两种写法都认），换算出的主仓库就能被面板认出、打开。'),
            h(WorktreeDirMappingsEditor, { key: 'wdm' }),

            /* 「分支会话历史」组：两个全局默认值（工作区级的显式开关在 chip 分支名
                右边的小滑块上，项目配置档里还有生效状态与各分支的专用提示词）。
                它描述的是「这个部署对新工作区的默认态度」，跟插件走而不是跟某台
                浏览器，所以放全局档、落上面那个 json。 */
            h('div', { className: 'dsh-git-set-group' }, '分支会话历史'),
            h('div', { className: 'dsh-git-set-hint' },
              '本插件按工作区 × 分支自动记录每个会话的 id；开关打开的工作区，每个新对话发出第一条消息时宿主自动附加一段「本分支历史会话 id」的说明，模型可据此回溯本分支先前的对话。开关按工作区记忆（chip 分支名右边的小滑块），没单独设置过的工作区按这里的默认算。'),

            h('div', { className: 'dsh-git-set-row' },
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: bhOf(pdraft).defaultOn === true,
                  onChange: function (event) { setBranchHistory('defaultOn', event.target.checked) },
                }),
                h('span', null, '新工作区默认开启')),
              h('span', { className: 'dsh-git-set-hint' }, '关着时照样登记账，只是不往对话里注入；单开某个工作区用那只小滑块')),

            h('div', { className: 'dsh-git-set-row' },
              h('span', { className: 'dsh-git-set-label' }, '注入历史会话条数上限'),
              h('input', {
                className: 'dsh-git-input dsh-git-set-input',
                type: 'number', min: 1, max: 50,
                value: maxDraft,
                onChange: function (event) {
                  setMaxDraft(event.target.value)
                  const parsed = parseInt(event.target.value, 10)
                  if (isFinite(parsed) && parsed >= 1 && parsed <= 50) setBranchHistory('maxSessions', parsed)
                },
              }),
              h('span', { className: 'dsh-git-set-hint' }, '1–50，默认 20；注入时取该分支最近 N 条（不含当前会话）'))),

            /* GitHub 授权（71-gh-pane.js 的哨兵约定在这里的「令牌」一格落地）：
               「Actions」页签的读数凭据与设备码授权的 Client ID 都在这一组。 */
            h(GitGhAuthGroup, { key: 'gh-auth' }),

          /* 右列：git 与这台机器（组件根上还各有一层自己的包装 div），末尾收
             「本浏览器」一组。 */
          h('div', { className: 'dsh-git-set-col' },
            h(GitToolchainGroup, { key: 'tool', sessionId: sessionId }),

            h(RemoteTransportGroup, { key: 'remote', sessionId: sessionId }),

            h(GitCrlfGroup, { key: 'crlf', sessionId: sessionId }),

            h(GitIdentityGroup, { key: 'ident', sessionId: sessionId }),

            h('div', { className: 'dsh-git-set-group' }, '本浏览器'),
            h('div', { className: 'dsh-git-set-hint' }, '这些只是外观和使用节奏，换浏览器各管各的。'),

            h('div', { className: 'dsh-git-set-row' },
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: draft.watchChip === true,
                  onChange: function (event) { set('watchChip', event.target.checked) },
                }),
                h('span', null, '面板关着时也监测，让按钮上的分支名和改动数保持实时'))),

            h('div', { className: 'dsh-git-set-row' },
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: draft.hoverSwitch === true,
                  onChange: function (event) { set('hoverSwitch', event.target.checked) },
                }),
                h('span', null, '鼠标停在输入框旁的 Git 按钮上，弹出分支切换卡片（点一下就切）'))),

            /* 「对话框里的网络键」（PRD 第 6/7 节）：与顶栏四个网络键右键菜单里的
               「放入对话框」是同一份状态（dialogNetKeys），只写在这个浏览器里。
               勾上 → 那颗键以一颗小键的形式长到输入框分支名的左边；次序固定为
               fetch → pull → rebase → push，与勾选先后无关。 */
            h('div', { className: 'dsh-git-set-row' },
              h('span', { className: 'dsh-git-set-label' }, '对话框里的网络键'),
              h('span', { className: 'dsh-git-set-hint' },
                '与顶栏四个网络键右键菜单里的「放入对话框」是同一份状态；只写在这个浏览器里')),
            h('div', { className: 'dsh-git-set-row' },
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: (draft.dialogNetKeys || []).indexOf('fetch') >= 0,
                  onChange: function () { toggleDialogNetKey('fetch') },
                }),
                h('span', null, '取回 ⇣')),
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: (draft.dialogNetKeys || []).indexOf('pull') >= 0,
                  onChange: function () { toggleDialogNetKey('pull') },
                }),
                h('span', null, '拉取 ↓')),
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: (draft.dialogNetKeys || []).indexOf('rebase') >= 0,
                  onChange: function () { toggleDialogNetKey('rebase') },
                }),
                h('span', null, '变基 ↷')),
              h('label', { className: 'dsh-git-set-check' },
                h('input', {
                  type: 'checkbox', checked: (draft.dialogNetKeys || []).indexOf('push') >= 0,
                  onChange: function () { toggleDialogNetKey('push') },
                }),
                h('span', null, '同步 ⇅'))),

            h('div', { className: 'dsh-git-set-row' },
              h('span', { className: 'dsh-git-set-label' }, '面板尺寸'),
              h('span', { className: 'dsh-git-set-hint' },
                panelSize.w > 0 || panelSize.h > 0
                  ? (String(panelSize.w) + ' × ' + String(panelSize.h) + ' 像素')
                  : '跟随输入框宽度 / 74vh'),
              h('button', {
                type: 'button', className: 'dsh-git-btn',
                onClick: function () { publishPanelSize({ w: 0, h: 0 }); savePanelSize() },
              }, '恢复默认尺寸')),

            h('div', { className: 'dsh-git-set-row' },
              h('span', { className: 'dsh-git-set-label' }, '切换器的记忆'),
              h('span', { className: 'dsh-git-set-hint' }, '最近使用与收藏只写在这个浏览器里'),
              h('button', {
                type: 'button', className: 'dsh-git-btn',
                onClick: function () { clearBranchMemory() },
              }, '清除最近使用与收藏')),

            h('div', { className: 'dsh-git-set-row' },
              h('button', {
                type: 'button', className: 'dsh-git-btn',
                onClick: function () { apply(Object.assign({}, SETTINGS_DEFAULTS)) },
              }, '本浏览器全部恢复默认')))),

        /* 保存失败的报错行留在两列之外、整页宽 —— 出错的话要一眼看见，不跟哪一列
           绑在一起（原先排在换行符与提交身份两组之间，收列后挪到页尾）。 */
        pluginConfigError.length > 0
          ? h('div', { className: 'dsh-git-set-row dsh-git-error' }, '保存失败：' + pluginConfigError)
          : null)
    }
