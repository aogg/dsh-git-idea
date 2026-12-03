    /* ── 面板能长多高：跟着输入框的位置走 ──

       新会话的输入框垂直居中于屏幕，而面板从输入框上沿向上生长（bottom:100%），
       74vh 的默认高度会把头部（.dsh-git-top）整个顶出视口上沿。面板打开期间，实际
       渲染的高度被「输入框上沿之上的空间」钳制；日志列表本身是虚拟滚动
       （12-window.js 按容器 clientHeight 算可见行），容器一矮显示条数自动变少，
       列表那半边不用动。 */
    const PANEL_DEFAULT_VH = 0.74    /* 与 46-css.js 里 .dsh-git-pop 的 74vh 是同一个数 */
    const PANEL_ANCHOR_GAP = 8       /* .dsh-git-pop 的 margin-bottom：面板与输入框的间距 */
    const PANEL_ANCHOR_SAFETY = 1    /* 亚像素取整的余量：头部差 1px 被裁也看得难受 */
    const PANEL_MIN_HEIGHT = 160     /* 下限：极端情况下宁可顶部被裁一点，也不能面板缩没 */

    /* ── 这个仓库是不是浅克隆（⇣ 右键菜单两项的可用性）──

       数字来自 Host 的面板读（`git rev-parse --is-shallow-repository`，塞在同一条
       读脚本里，见 host/62-panel.js 的 PANEL_SHALLOW_PREFIX 与 host/64-history.js）：
       一个布尔，跟着**每一次**面板读（全树与路径读都带）落地刷新。取全量 / 浅取这类
       会改变它本身的动作之后，面板再把下一次读推成全树读（见 ctxFetchItems 与
       runOpApply 的 needFull 那两句），菜单因此不会停在旧答案上。

       存成模块级（不在面板 state 里），是因为菜单是「右键那一刻」才渲染的 —— 它读
       当下的值，与面板的渲染节奏无关。

       三态：true（浅克隆）/ false（完整克隆）/ undefined（还没读到过）。
       「不知道」绝不能当 false 用：那会把两项置灰在一个其实该能点的仓库上，而且
       挂着的理由是错的。 */
    const repoShallowState = {}
    function setRepoShallow(repo, value) {
      const key = text(repo)
      if (key.length === 0 || typeof value !== 'boolean') return
      repoShallowState[key] = value
    }
    function repoShallowOf(repo) {
      const key = text(repo)
      return key.length > 0 && typeof repoShallowState[key] === 'boolean' ? repoShallowState[key] : undefined
    }
    /* 浅取那两项共用的深度：与「历史一页 200 条」（40-format.js 的 PAGE_COMMITS）
       是同一个数 —— 读者在两处看到的「200」说的是同一件事。 */
    const FETCH_SHALLOW_DEPTH = 200

    /* ── 历史页「正在重新读取」轻提示的两道时间闸 ──

       按回车之后屏幕上一点动静都没有：本机快仓库一次图读 20–60ms，Windows 挂载上
       几秒 —— 而「有动静」这件事本身也得有节制，否则每敲一次回车就闪一下，比没有
       提示更烦。两个阈值各管一头（单位毫秒，配合下面 GitPanel 里的 logBusy* 那套账）：

       LOG_BUSY_SHOW_MS：请求在这么短的窗口里就回来了，提示**完全不显示**（上了屏
         又要立刻撤的那一下，人眼只能捕到一次闪）。120ms 落在「一次快速回读」与
         「人的动作间隔」之间 —— 80-panel.js 里 HOST_RETRY_MS 也是 120，同一档。
       LOG_BUSY_HOLD_MS：一旦上过屏，至少挂这么久才许撤。60ms 就消失的转圈等于
         没有，200ms 是「看得见、又不碍事」的下限（62-branchstate.js 的
         FLY_CLOSE_MS＝220 是同一档手感）。 */
    const LOG_BUSY_SHOW_MS = 120
    const LOG_BUSY_HOLD_MS = 200

    /* 面板 absolute 定位在输入区 overlay 槽位的容器里，那个容器随输入框移动（新会话
       居中、发送第一条消息后落底）。可用高度要量它，不能量面板自己：面板的 top 会随
       钳制后的高度变化，拿自己当锚点就成了自我反馈。offsetParent 会跳过不生成盒子的
       display:contents 包裹层（.dsh-git-layer）直达真正的定位容器；实在问不到容器
       （没有布局的环境）就退化为面板自己 —— 面板贴着容器上沿（bottom:100% 加
       margin-bottom:8px），容器上沿 ≈ 面板 top + 面板高 + 8。 */
    /* ── 历史页多选与右键的三个纯函数 ──

       Shift+点击的范围、右键动作的目标集、多选合并查看的连续性，都是「对着眼前
       graph.commits」的纯计算 —— 放在组件外面，单测可以从产物里整段抽出来验。

       图上的 commits 永远按新→旧排（git log 的顺序），下面所有「顺序」说的都是它。 */

    /* 右键动作的目标集（PhpStorm：动作作用于 selection）：右键行在多选里且多选
       多于一条时 = 整份 multiSel（按图序，新→旧）；否则就是右键那一条。 */
    function ctxTargetHashes(hash, multi) {
      if (Array.isArray(multi) && multi.length > 1 && multi.indexOf(hash) >= 0) return multi.slice()
      return [hash]
    }

    /* Shift+点击的范围：锚点行到本次点击行（谁新谁旧都行），按图顺序整段（含两端）。
       任一行不在眼前这份列表里（筛选变了、图重读了）返回 null —— 调用方退化为
       普通单选，不猜。 */
    function graphSliceBetween(commits, from, to) {
      if (!Array.isArray(commits)) return null
      let a = -1
      let b = -1
      for (let i = 0; i < commits.length; i += 1) {
        const hash = commits[i] != null ? commits[i].hash : undefined
        if (hash === from && a < 0) a = i
        if (hash === to && b < 0) b = i
      }
      if (a < 0 || b < 0) return null
      const out = []
      if (a <= b) {
        for (let i = a; i <= b; i += 1) out.push(commits[i].hash)
      } else {
        for (let i = b; i <= a; i += 1) out.push(commits[i].hash)
      }
      return out
    }

    /* 多选的「段」：按图序挑出选区行（新→旧），并回答合并查看/整段改写关心的三件事：
       contiguous —— 相邻两条里，较新一条的 hash 必须出现在较旧一条的 parents 里
       （这才是「可以整段重写」的一条链）；base —— 最旧一条的第一父提交（squash /
       drop 的区间起点）；head —— 最新一条（它同时是 HEAD 才能动整段）。选区里有行
       已不在图上、或不足两条，返回 null。 */
    function selectionSpan(commits, multi) {
      if (!Array.isArray(multi) || multi.length < 2 || !Array.isArray(commits)) return null
      const picked = []
      for (let i = 0; i < commits.length; i += 1) {
        const row = commits[i]
        const hash = row != null ? row.hash : undefined
        if (typeof hash !== 'string' || multi.indexOf(hash) < 0 || picked.indexOf(hash) >= 0) continue
        picked.push(hash)
      }
      if (picked.length !== multi.length) return null
      const byHash = {}
      for (let i = 0; i < commits.length; i += 1) {
        const row = commits[i]
        if (row != null && typeof row.hash === 'string') byHash[row.hash] = row
      }
      let contiguous = true
      for (let i = 0; i + 1 < picked.length; i += 1) {
        const newer = byHash[picked[i]]
        const parents = newer != null && Array.isArray(newer.parents) ? newer.parents : []
        if (parents.indexOf(picked[i + 1]) < 0) { contiguous = false; break }
      }
      const oldest = byHash[picked[picked.length - 1]]
      const base = oldest != null && Array.isArray(oldest.parents) && oldest.parents.length > 0
        ? oldest.parents[0] : ''
      return { targets: picked, contiguous: contiguous, base: base, head: picked[0] }
    }

    /* hash 的短写：菜单与提示条里的「短 hash」就是前 7 位（git 的默认短写）。 */
    function hashShort(hash) {
      return typeof hash === 'string' && hash.length > 7 ? hash.slice(0, 7) : text(hash)
    }

    /* 字节数的人话（「已复制完整差异 12.3 KB」）：KB 一位小数、去尾零，过了 MB
       就换档。进来的一律先 parseFloat（答复里是数字，但字段值从消息那头过来，
       对比和运算前的转换是这里的老规矩）；答不上来（0、负数、NaN）回空串，
       提示条就不带这一段。 */
    function sizeKb(bytes) {
      const n = parseFloat(bytes)
      if (!isFinite(n) || n <= 0) return ''
      if (n >= 1048576) return String(parseFloat((n / 1048576).toFixed(1))) + ' MB'
      return String(parseFloat((n / 1024).toFixed(1))) + ' KB'
    }

    const panelAnchorBox = function (node) {
      if (node == null) return null
      const host = node.offsetParent != null ? node.offsetParent : node.parentElement
      if (host != null && typeof host.getBoundingClientRect === 'function') {
        const box = host.getBoundingClientRect()
        /* 有宽或高才可信：display:none（面板藏着时）与无布局环境里 rect 全是 0，
           那个 0 不能当成「输入框贴着视口顶」。 */
        if (parseFloat(box.width) > 0 || parseFloat(box.height) > 0) return box
      }
      if (typeof node.getBoundingClientRect === 'function') {
        const own = node.getBoundingClientRect()
        if (parseFloat(own.height) > 0) {
          return { top: parseFloat(own.top) + parseFloat(own.height) + PANEL_ANCHOR_GAP }
        }
      }
      return null
    }

    /* ── 面板的「配置」页：项目配置与全局配置 ──

       这一页分两档作用域，切换排在页首（记号用头部视图切换同一套 dsh-git-cview）：

       · 项目配置 —— 排两块：插件级的「会话完成」一组留在外框之外（它 setPlugin，
         不跟本页编辑目标走）；之后「仓库」一大组 —— 顶部用 24-repos.js 的受控单选
         变体挑本页在编辑哪个仓库（多仓库时列出工作区扫到与手动登记的全部仓库，
         默认当前生效仓库），受切换仓库影响的几组收在它里面做下级（缩进 + 左侧
         竖线，46-css.js 的 dsh-git-set-scope / -scope-body，组头点名目标仓库），
         下级容器里再分左右两列（dsh-git-set-cols，窄面板自动叠回单列）：左列
         写键 —— 只写该仓库 .git/config 的提交身份、git 自己管换行符的两个键
         （core.autocrlf / core.safecrlf），链接工作区还有「worktree 主目录」；
         右列读清单 —— 远端表（长在 .git/config 里，走 git remote 自己的三条
         子命令，74-identity.js）和最末一组「git 忽略项」（GitIgnoredScanGroup，
         同样跟本页编辑目标走：只读扫描这一个仓库、每个 worktree 工作树（主/链接
         都标），列出被 git 忽略的文件与目录）。
       · 全局配置 —— 跟着插件与这台机器走（79-globalconfig.js 的 GitGlobalConfigPane，
         原先是 DSH 设置面板里的「dsh-git-idea配置」页，2026-10 起搬到这里）：初始化
         分支、远程同步实参、快捷命令、git 位置、提交身份（--global）、换行符
         （--global）、以及只属于本浏览器的外观与节奏，同样左右两列排开 —— 左列
         插件自己的行为，右列 git 与这台机器 + 本浏览器。

       两档共用同一套 dsh-git-set-* 排版（沿袭自原先那页设置页的样式），双栏也是
       共用的一对类（dsh-git-set-cols / dsh-git-set-col，46-css.js）。 */

    /* ── 右键菜单（ContextMenu）：提交行 / 分支行 / 顶栏 ↑ 的推送菜单共用的一块浮层 ──

       与 ⚡ 下拉不同，它锚的是**光标**而不是触发按钮，所以没有「触发按钮也算
       里面」这回事：点在菜单外（document 捕获阶段的 pointerdown）、Escape 都关。
       开合走 78-actions.js 的 useOutsideDismiss。

       两根开关，都只给仓库树那一副菜单拨（24-repos.js），其余调用方一个字节不变：

       · closeOnScroll（缺省 true = 保持既有行为）：滚动 / resize 就关。挂的是
         **document 捕获阶段**的 scroll —— 页面上任何一处滚动（对话流输出、DSH
         侧栏、面板自己的 .dsh-git-side/.dsh-git-clist）都会落到这里。对提交行/分支行
         那类菜单没问题（它们跟着自己的列表走），但对仓库树菜单就是灾：读者刚打开
         菜单、鼠标一移开那一行、甚至只是对话流在输出，菜单就没了。仓库树菜单因此
         传 false —— 打开后不再被任何滚动关掉，只有点外面 / Esc / 选中一项 才走。
         代价是滚动后菜单留在原处（光标锚的浮层，本来就只对那一刻的光标负责）。
       · consumeClick（缺省 false）：见 useOutsideDismiss 的 options.consume ——
         点外面关掉时把这一下点击整段吃掉，不让它穿透到菜单底下那一行仓库。 */
    function ContextMenu(props) {
      const [box] = React.useState(function () { return { node: null } })
      const closeOnScroll = props.closeOnScroll !== false
      useOutsideDismiss(props.open, props.onClose, [box], { consume: props.consumeClick === true })
      React.useEffect(function () {
        if (props.open !== true) return undefined
        const doc = panelNode != null ? panelNode.ownerDocument : null
        if (doc == null || typeof doc.addEventListener !== 'function') return undefined
        const gone = function (event) {
          const target = event != null && event.target != null ? event.target : null
          const self = box.node
          if (self != null && typeof self.contains === 'function' && target != null
            && typeof target.nodeType === 'number' && self.contains(target) === true) return
          props.onClose()
        }
        const view = doc.defaultView
        if (closeOnScroll === true) doc.addEventListener('scroll', gone, true)
        if (view != null && typeof view.addEventListener === 'function') view.addEventListener('resize', gone)
        return function () {
          doc.removeEventListener('scroll', gone, true)
          if (view != null && typeof view.removeEventListener === 'function') view.removeEventListener('resize', gone)
        }
      }, [props.open, closeOnScroll])
      if (props.open !== true) return null
      return h('div', {
        className: 'dsh-git-menu', ref: function (node) { box.node = node },
        style: { position: 'fixed', left: String(props.x) + 'px', top: String(props.y) + 'px', right: 'auto' },
      }, props.children)
    }

    /* ── 右键菜单里的二级子菜单（悬停父项，在它右侧展开）──

       本体是 position:fixed 的光标锚浮层，子菜单 absolute 挂在父项右侧就够 ——
       画法抄分支卡那批（46-css.js 的 dsh-git-menu-fly 对照 dsh-git-bs-fly，悬停
       高亮同一枚 --dsw-alias-interactive-bg-hover）。父项与子菜单包进同一个
       relative 的格子，onMouseLeave 挂在格子上：从父项斜着走进子菜单的路径整段
       都在格子里，不会半路收掉。开合是格子自己的 state —— 菜单一关整个浮层卸载，
       state 跟着没了，面板不用再记一份；菜单开着时右键另一行，pointerdown 先把
       旧菜单整个关掉（useOutsideDismiss）再开新的，同样是崭新的格子。悬停即开
       不加延时：右键菜单拢共几项，不是分支卡那种几百行的长列表，误触面很小。 */
    function MenuSub(props) {
      const [open, setOpen] = React.useState(false)
      return h('div', {
        className: 'dsh-git-menu-sub',
        onMouseEnter: function () { if (props.disabled !== true) setOpen(true) },
        onMouseLeave: function () { setOpen(false) },
      },
        h('button', {
          type: 'button',
          className: 'dsh-git-menu-item dsh-git-menu-item-sub'
            + (open === true ? ' dsh-git-menu-item-on' : ''),
          disabled: props.disabled === true,
          title: props.title,
        },
          h('span', { className: 'dsh-git-menu-item-label' }, props.label),
          h('span', { className: 'dsh-git-menu-sub-caret' }, h(Icon, { name: 'right', size: 10 }))),
        open === true ? h('div', { className: 'dsh-git-menu-fly' }, props.children) : null)
    }

    /* ── 文件行的「重命名…」：贴着右键位置的一个小卡片 ──

       为什么不是 window.prompt：原生框会占住整个窗口、离右键那一行很远，而且没法把
       「主名」预先选中（改名十次有九次只想换主名，扩展名不该每次都重敲一遍）。

       为什么不用 qc-overlay 那套覆盖层：重命名是行上的局部动作，盖掉整个面板（连
       左栏的仓库树、顶上的分支都不见了）比它要解决的问题还大。所以它和右键菜单
       一样是 position:fixed 的光标锚浮层，坐标由面板用 ctxMenuPos 那次右键记下的
       位置换算好递进来（面板根带 transform 时换算成相对面板的坐标，同一套换法）。

       开合只有一处：面板 state（props.state 非 null 就在），关掉即卸载 —— 输入框里
       敲到一半的名字不需要在关掉后还活着。Esc / 点外面由 useOutsideDismiss 收口
       （与右键菜单同一个工具），这里不再自己挂 keydown —— 两处各关一次会让
       「Esc 取消」和「点外面取消」走两条不同的路。

       提交失败留在框里就地显示（宿主说的是人话：名字非法、目标已存在、路径没了）：
       读者刚敲的名字还在，改一下就能重试；把框关掉只留顶上的错误条，等于让他从头
       再来一次。 */
    function FileRenameBox(props) {
      const state = props.state
      const [value, setValue] = React.useState(state.name)
      const [said, setSaid] = React.useState('')
      const [sending, setSending] = React.useState(false)
      const [box] = React.useState(function () { return { node: null } })
      const [input] = React.useState(function () { return { node: null } })
      /* 发送中不许点外面 / Esc 关掉：请求已经出门，框却没了，答复落地时无处可显示
         （与推送确认框「推到一半没有取消可言」同一条纪律）。 */
      useOutsideDismiss(sending !== true, function () { props.onClose() }, [box])
      /* 打开即聚焦并选中「主名」：a.txt 选中 a、b.tar.gz 选中 b.tar；目录与没扩展名
         的文件整串选中。npm 风格的点文件（.gitignore）整串选中 —— 开头的点不是
         扩展名分隔符，按扩展名切会变成「全不选」。 */
      React.useEffect(function () {
        const node = input.node
        if (node == null) return
        if (typeof node.focus === 'function') node.focus()
        if (typeof node.setSelectionRange !== 'function') return
        const name = String(state.name)
        const cut = name.lastIndexOf('.')
        const end = state.dir === true || cut <= 0 ? name.length : cut
        node.setSelectionRange(0, end)
      }, [])
      const submit = function () {
        if (sending === true) return
        const name = value.trim()
        /* 客户端先拦一遍（与宿主同一份 renameNameProblem）：明显的错不用等一趟往返，
           浮层里当场说明；「目标已存在」这种只有宿主知道的事由答复带回来。 */
        const why = renameNameProblem(name)
        if (why.length > 0) { setSaid(why); return }
        if (name === String(state.name)) { setSaid('名字和现在一样，没有要改的'); return }
        setSaid('')
        setSending(true)
        props.onConfirm(name).then(function () { setSending(false) }, function (failure) {
          setSending(false)
          setSaid(failureText(failure))
        })
      }
      return h('div', {
        className: 'dsh-git-fbox', ref: function (node) { box.node = node },
        style: { left: String(props.x) + 'px', top: String(props.y) + 'px' },
      },
        h('div', { key: 'h', className: 'dsh-git-fbox-head' },
          (state.dir === true ? '重命名目录' : '重命名文件') + ' ' + (state.bare.length > 0 ? state.bare : state.name)),
        h('input', {
          key: 'i', className: 'dsh-git-input', value: value, autoFocus: true,
          placeholder: '新名字',
          onChange: function (event) { setValue(event.target.value) },
          onKeyDown: function (event) {
            if (event.key !== 'Enter') return
            if (typeof event.preventDefault === 'function') event.preventDefault()
            submit()
          },
        }),
        said.length > 0 ? h('div', { key: 'e', className: 'dsh-git-fbox-err' }, said) : null,
        h('div', { key: 'a', className: 'dsh-git-fbox-actions' },
          h('button', {
            key: 'ok', type: 'button', className: 'dsh-git-btn dsh-git-primary',
            disabled: sending === true, title: '回车确认 / Esc 取消',
            onClick: submit,
          }, sending === true ? '重命名中…' : '确定'),
          h('button', {
            key: 'no', type: 'button', className: 'dsh-git-btn',
            disabled: sending === true, title: '关掉这个浮层，什么都不改',
            onClick: function () { props.onClose() },
          }, '取消')))
    }

    /* ── 日志工具条的「分支范围」筛选：触发器 + 浮动下拉面板 ──

       之前是原生 <select>，它的下拉列表宽度跟着触发器走 —— 触发器再放宽，列表里
       的长分支名照样被截成省略号。现在列表是 position:fixed 的浮动面板：宽度
       max-content 自适应最宽的分支名（46-css.js 的 .dsh-git-lfsel，92vw/560px
       封顶再省略号），不再受触发器宽度限制；触发器保持原来「分支：值 + caret + ×」
       的窄样子（宽度仍由调用方用 lfWidth 量给 style）。

       定位抄 ContextMenu：打开时量触发器的视口坐标，面板放在正下方 4px，左右钳进
       视口（8px 边距），下方放不下且上方放得下才翻到上方；面板自身的宽高要挂载后
       才量得到，所以 clamp 用的都是实际值，useLayoutEffect 赶在上屏前改完，看不见
       0,0 的那一帧。面板根节点在宽度拖拽动画那阵带着 translateX，fixed 后代的包含
       块会变成面板根 —— 那时坐标换成相对面板的，与 ctxMenuPos 同一套换法。

       关闭也抄 ContextMenu 的全套：点外面（useOutsideDismiss，触发按钮也算里面，
       否则点它会先关后开）、Esc、document 捕获阶段的滚动（面板自己列表内的滚动
       目标在面板里，不算滚走）与 window resize。选中即关。键盘：↑/↓ 循环移高亮、
       Enter 选中并关闭，高亮初始落在当前选中项并滚进可视区；键盘事件接在触发器与
       面板两处（行按钮不抢焦点，指针路径不受影响），Esc 由 useOutsideDismiss 管。

       选中语义一字不改地交给 props.onPick（原 select onChange 的那套：换范围必清
       选中提交），× 的清除走 props.onClear。 */
    function BranchScopeSelect(props) {
      const [open, setOpen] = React.useState(false)
      const [highlight, setHighlight] = React.useState(-1)
      const [place, setPlace] = React.useState({ left: 0, top: 0 })
      const [trigger] = React.useState(function () { return { node: null } })
      const [box] = React.useState(function () { return { node: null } })
      const [listBox] = React.useState(function () { return { node: null } })
      useOutsideDismiss(open, function () { setOpen(false) }, [box, trigger])
      /* 滚动与 resize 都算「面板离开了它该在的位置」，一并关掉；面板自己列表内的
          滚动目标在面板里，照 ContextMenu 的判法放行 —— 长列表才读得下去。 */
      React.useEffect(function () {
        if (open !== true) return undefined
        const doc = panelNode != null ? panelNode.ownerDocument : null
        if (doc == null || typeof doc.addEventListener !== 'function') return undefined
        const gone = function (event) {
          const target = event != null && event.target != null ? event.target : null
          const self = box.node
          if (self != null && typeof self.contains === 'function' && target != null
            && typeof target.nodeType === 'number' && self.contains(target) === true) return
          setOpen(false)
        }
        doc.addEventListener('scroll', gone, true)
        const view = doc.defaultView
        if (view != null && typeof view.addEventListener === 'function') view.addEventListener('resize', gone)
        return function () {
          doc.removeEventListener('scroll', gone, true)
          if (view != null && typeof view.removeEventListener === 'function') view.removeEventListener('resize', gone)
        }
      }, [open])
      /* 打开即定位：打开那一次渲染后面板已挂载（ref 已落），量触发器与面板的实际
          宽高再算坐标；量不到 DOM（测试环境）就停在 0,0，不炸。 */
      useLayoutEffect(function () {
        if (open !== true) return undefined
        const node = trigger.node
        if (node == null || typeof node.getBoundingClientRect !== 'function') return undefined
        const rect = node.getBoundingClientRect()
        let left = parseFloat(rect.left)
        let top = parseFloat(rect.bottom) + 4
        const panel = box.node
        const width = panel != null && typeof panel.offsetWidth === 'number' ? panel.offsetWidth : 0
        const height = panel != null && typeof panel.offsetHeight === 'number' ? panel.offsetHeight : 0
        const doc = node.ownerDocument
        const view = doc != null ? doc.defaultView : null
        if (view != null && typeof view.innerWidth === 'number') {
          /* 靠右越界的收回来（8px 边距）；面板比视口还宽时钳到左缘同一条线上。 */
          const vw = parseFloat(view.innerWidth)
          if (left + width > vw - 8) left = vw - 8 - width
          if (left < 8) left = 8
          /* 下方装不下而上方装得下才翻上去 —— 上方只是「更多空」时不翻，免得
             面板明明放得下还跳到头顶去。两头都装不下时留在下方，列表自己滚。 */
          const vh = parseFloat(view.innerHeight)
          if (top + height > vh - 8) {
            const above = parseFloat(rect.top) - 4 - height
            if (above >= 8) top = above
          }
        }
        /* 面板根带 transform（宽度拖拽动画那阵）时 fixed 坐标换成相对面板的
            （同 ctxMenuPos）。getComputedStyle 在没有布局的环境可能拿不到 ——
            量不到就按没 transform 处理，跟 ctxMenuPos 的兜底一致。 */
        let shifted = false
        const root = panelNode
        if (root != null && typeof root.getBoundingClientRect === 'function'
          && view != null && typeof view.getComputedStyle === 'function') {
          try {
            shifted = view.getComputedStyle(root).transform !== 'none'
          } catch (error) {
            shifted = false
          }
        }
        if (shifted === true) {
          const rootRect = root.getBoundingClientRect()
          left -= parseFloat(rootRect.left)
          top -= parseFloat(rootRect.top)
        }
        setPlace(function (previous) {
          if (previous.left === left && previous.top === top) return previous
          return { left: left, top: top }
        })
        return undefined
      }, [open])
      /* 高亮行滚进可视区：打开（高亮 = 当前选中项）与 ↑/↓ 挪动都要。手算 scrollTop
          而不用 scrollIntoView —— 后者会把整条祖先链一起滚，外层文档跟着动，工具条
          就被顶出视野了。列表是 position:relative（.dsh-git-lfsel-list），行的
          offsetTop 才是相对列表自己的。 */
      React.useEffect(function () {
        if (open !== true || highlight < 0) return undefined
        const list = listBox.node
        if (list == null || list.children == null) return undefined
        const row = list.children[highlight]
        if (row == null || typeof row.offsetTop !== 'number' || typeof list.scrollTop !== 'number') return undefined
        const top = row.offsetTop
        const bottom = top + row.offsetHeight
        if (top < list.scrollTop) list.scrollTop = top
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
        return undefined
      }, [open, highlight])
      const close = function () { setOpen(false) }
      const pickAt = function (at) {
        const option = props.options[at]
        close()
        if (option != null) props.onPick(option.value)
      }
      const moveBy = function (delta) {
        setHighlight(function (previous) {
          const count = props.options.length
          if (count === 0) return -1
          return ((previous < 0 ? 0 : previous) + delta + count) % count
        })
      }
      const onKey = function (event) {
        if (open !== true) return
        const key = event != null ? event.key : null
        if (key === 'ArrowDown' || key === 'ArrowUp') {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          moveBy(key === 'ArrowDown' ? 1 : -1)
        } else if (key === 'Enter') {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (highlight >= 0) pickAt(highlight)
        }
      }
      const toggle = function () {
        if (open === true) { close(); return }
        let at = 0
        for (let i = 0; i < props.options.length; i += 1) {
          if (props.options[i].value === props.value) { at = i; break }
        }
        setHighlight(at)
        setOpen(true)
      }
      const rows = props.options.map(function (option, at) {
        const picked = option.value === props.value
        /* 行里放完整名（props.options 的 label 是给触发器的短标签，title 才是全名
            —— 不截断正是这个面板存在的理由）；没有全名的（例如当前分支还没读到）
            退回短标签。超宽的行由面板的 max-width 兜底，省略号 + title 收尾。 */
        const full = option.title != null && option.title.length > 0 ? option.title : option.label
        return h('button', {
          key: 'o:' + option.value, type: 'button',
          className: 'dsh-git-lfsel-item'
            + (picked === true ? ' dsh-git-lfsel-item-on' : '')
            + (at === highlight ? ' dsh-git-lfsel-item-hl' : ''),
          title: option.title,
          onClick: function (event) { stopEvent(event); pickAt(at) },
          /* 悬停即接管高亮：指针与键盘共用一份高亮，Enter 选中的才是眼睛看着的那行。 */
          onMouseEnter: function () { setHighlight(at) },
        },
          h('span', { key: 'm', className: 'dsh-git-lfsel-mark' }, picked === true ? '✓' : ''),
          h('span', { key: 'n', className: 'dsh-git-lfsel-name' }, full))
      })
      return h('label', { className: 'dsh-git-lf dsh-git-lf-on', title: props.hint },
        h('span', { className: 'dsh-git-lf-k' }, '分支：'),
        h('button', {
          type: 'button', className: 'dsh-git-lfsel-btn',
          style: props.widthStyle,
          title: props.title,
          ref: function (node) { trigger.node = node },
          onClick: toggle,
          onKeyDown: onKey,
        }, props.label),
        h('span', { className: 'dsh-git-lf-caret' }, h(Icon, { name: 'down', size: 10 })),
        /* × 与旧 select 时代同款（stopEvent + preventDefault）：preventDefault 拦的是
            label 把点击转发给触发器那一下 —— 不拦的话 × 一下面板又被打开。 */
        props.scoped === true ? h('button', {
          type: 'button', className: 'dsh-git-lf-x', title: '清除分支筛选',
          onClick: function (event) {
            stopEvent(event)
            if (event != null && typeof event.preventDefault === 'function') event.preventDefault()
            props.onClear()
          },
        }, '×') : null,
        open === true
          ? h('div', {
              key: 'panel', className: 'dsh-git-lfsel',
              style: { left: String(place.left) + 'px', top: String(place.top) + 'px' },
              ref: function (node) { box.node = node },
              onKeyDown: onKey,
              /* 面板垫在 label 里，点面板空白处的那下点击会被 label 按规矩转发给
                  触发器，面板就被自己关掉了 —— 一律 preventDefault 掉这个转发。 */
              onClick: function (event) {
                stopEvent(event)
                if (event != null && typeof event.preventDefault === 'function') event.preventDefault()
              },
            },
              h('div', {
                key: 'list', className: 'dsh-git-lfsel-list',
                ref: function (node) { listBox.node = node },
              }, rows))
          : null)
    }

    /* ── 「行：」提交信息行数选择器：整体可点的触发器 + 浮动下拉面板 ──

       上一版照作者/时间画的是原生 <select>，结果只有数字本身点得出下拉 ——「行：」
       标签与 caret 点了没反应（label 对原生 select 下拉的转发不生效）。现在照上面
       BranchScopeSelect 同款重做：整枚控件就是一个 button（「行：」标签、当前值与
       下箭头 caret 全在按钮里），点任何一处都开合；下拉列表是 position:fixed 的
       浮动面板，样式整套复用 .dsh-git-lfsel 那一族（max-content 宽对 8 个短选项
       绰绰有余），当前项 ✓、hover 与键盘高亮同 .dsh-git-lfsel-item。

       定位与关闭整套照抄 BranchScopeSelect：打开时量触发器的视口坐标、面板放正下
       4px、左右钳进视口（8px 边距）、下方放不下且上方放得下才翻上去；点外
       （useOutsideDismiss）/ Esc / document 捕获滚动 / window resize 一并关。
       「轻量版」与它的三处差别：① 触发器不分「标签 + 值」两截 —— 选项最长才
       「全部」二字，不存在长名撑破触发器的问题，也就不需要 lfWidth 量宽；
       ② 没有 × 清除键（显示设置无「清除」语义）；③ 不带高亮滚进可视区的 effect
       —— 8 行 × 26px ≈ 208px，永远装进列表的 330px 上限，那段滚动逻辑在这里是
       死代码。没有抽公共 hook：这份文件里 ContextMenu 与 BranchScopeSelect 各自
       持有自己的开合与定位 effect 是先例，为这点复用去动 BranchScopeSelect 不值
       那份回归面。外面那层 label 连同触发器与面板一起进 useOutsideDismiss 的
       「里面」名单（一个 wrap 盒就罩住了全部，不必再分别列 trigger/panel）——
       否则点 label 的 4px 边环会先被点外逻辑关掉、随后的 click 又把它打开。

       语义一字不改：纯显示设置 —— 不进 filterCount、没有 ×、不动选中提交、不发
       任何 git 读；'all' 原样、数字钳 1..10 的归一化留在调用方的 onPick 里
       （与旧 select onChange 同一套）。 */
    const MSG_LINES_CHOICES = [1, 2, 3, 4, 5, 8, 10, 'all']
    function msgLinesLabel(value) { return value === 'all' ? '全部' : String(value) }
    function MsgLinesSelect(props) {
      const [open, setOpen] = React.useState(false)
      const [highlight, setHighlight] = React.useState(-1)
      const [place, setPlace] = React.useState({ left: 0, top: 0 })
      const [wrap] = React.useState(function () { return { node: null } })
      const [box] = React.useState(function () { return { node: null } })
      const [listBox] = React.useState(function () { return { node: null } })
      useOutsideDismiss(open, function () { setOpen(false) }, [wrap])
      /* 滚动与 resize 都算「面板离开了它该在的位置」，一并关掉；面板自己列表内的
          滚动目标在面板里，照 BranchScopeSelect 的判法放行 —— 长列表才读得下去。 */
      React.useEffect(function () {
        if (open !== true) return undefined
        const doc = panelNode != null ? panelNode.ownerDocument : null
        if (doc == null || typeof doc.addEventListener !== 'function') return undefined
        const gone = function (event) {
          const target = event != null && event.target != null ? event.target : null
          const self = box.node
          if (self != null && typeof self.contains === 'function' && target != null
            && typeof target.nodeType === 'number' && self.contains(target) === true) return
          setOpen(false)
        }
        doc.addEventListener('scroll', gone, true)
        const view = doc.defaultView
        if (view != null && typeof view.addEventListener === 'function') view.addEventListener('resize', gone)
        return function () {
          doc.removeEventListener('scroll', gone, true)
          if (view != null && typeof view.removeEventListener === 'function') view.removeEventListener('resize', gone)
        }
      }, [open])
      /* 打开即定位：打开那一次渲染后面板已挂载（ref 已落），量触发器与面板的实际
          宽高再算坐标；量不到 DOM（测试环境）就停在 0,0，不炸。与 BranchScopeSelect
          逐行同一套：靠右越界收回（8px 边距）、下方装不下且上方装得下才翻上去、
          面板根带 transform 时 fixed 坐标换成相对面板的。 */
      useLayoutEffect(function () {
        if (open !== true) return undefined
        const node = wrap.node
        if (node == null || typeof node.getBoundingClientRect !== 'function') return undefined
        const rect = node.getBoundingClientRect()
        let left = parseFloat(rect.left)
        let top = parseFloat(rect.bottom) + 4
        const panel = box.node
        const width = panel != null && typeof panel.offsetWidth === 'number' ? panel.offsetWidth : 0
        const height = panel != null && typeof panel.offsetHeight === 'number' ? panel.offsetHeight : 0
        const doc = node.ownerDocument
        const view = doc != null ? doc.defaultView : null
        if (view != null && typeof view.innerWidth === 'number') {
          const vw = parseFloat(view.innerWidth)
          if (left + width > vw - 8) left = vw - 8 - width
          if (left < 8) left = 8
          const vh = parseFloat(view.innerHeight)
          if (top + height > vh - 8) {
            const above = parseFloat(rect.top) - 4 - height
            if (above >= 8) top = above
          }
        }
        let shifted = false
        const root = panelNode
        if (root != null && typeof root.getBoundingClientRect === 'function'
          && view != null && typeof view.getComputedStyle === 'function') {
          try {
            shifted = view.getComputedStyle(root).transform !== 'none'
          } catch (error) {
            shifted = false
          }
        }
        if (shifted === true) {
          const rootRect = root.getBoundingClientRect()
          left -= parseFloat(rootRect.left)
          top -= parseFloat(rootRect.top)
        }
        setPlace(function (previous) {
          if (previous.left === left && previous.top === top) return previous
          return { left: left, top: top }
        })
        return undefined
      }, [open])
      const close = function () { setOpen(false) }
      const pickAt = function (at) {
        const value = MSG_LINES_CHOICES[at]
        close()
        if (value !== undefined) props.onPick(value)
      }
      const moveBy = function (delta) {
        setHighlight(function (previous) {
          const count = MSG_LINES_CHOICES.length
          return ((previous < 0 ? 0 : previous) + delta + count) % count
        })
      }
      const onKey = function (event) {
        if (open !== true) return
        const key = event != null ? event.key : null
        if (key === 'ArrowDown' || key === 'ArrowUp') {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          moveBy(key === 'ArrowDown' ? 1 : -1)
        } else if (key === 'Enter') {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (highlight >= 0) pickAt(highlight)
        }
      }
      const toggle = function () {
        if (open === true) { close(); return }
        let at = 0
        for (let i = 0; i < MSG_LINES_CHOICES.length; i += 1) {
          if (MSG_LINES_CHOICES[i] === props.value) { at = i; break }
        }
        setHighlight(at)
        setOpen(true)
      }
      const rows = MSG_LINES_CHOICES.map(function (value, at) {
        const picked = value === props.value
        return h('button', {
          key: 'o:' + String(value), type: 'button',
          className: 'dsh-git-lfsel-item'
            + (picked === true ? ' dsh-git-lfsel-item-on' : '')
            + (at === highlight ? ' dsh-git-lfsel-item-hl' : ''),
          title: msgLinesLabel(value),
          onClick: function (event) { stopEvent(event); pickAt(at) },
          /* 悬停即接管高亮：指针与键盘共用一份高亮，Enter 选中的才是眼睛看着的那行。 */
          onMouseEnter: function () { setHighlight(at) },
        },
          h('span', { key: 'm', className: 'dsh-git-lfsel-mark' }, picked === true ? '✓' : ''),
          h('span', { key: 'n', className: 'dsh-git-lfsel-name' }, msgLinesLabel(value)))
      })
      return h('label', {
        className: 'dsh-git-lf', title: props.hint,
        ref: function (node) { wrap.node = node },
      },
        /* 「行：」标签与 caret 都长在触发器按钮里 —— 整枚控件任何一处都能点开。 */
        h('button', {
          type: 'button', className: 'dsh-git-msgsel-btn',
          title: props.title,
          onClick: toggle,
          onKeyDown: onKey,
        },
          h('span', { key: 'k', className: 'dsh-git-lf-k' }, '行：'),
          msgLinesLabel(props.value),
          h('span', { key: 'c', className: 'dsh-git-lf-caret' }, h(Icon, { name: 'down', size: 10 }))),
        open === true
          ? h('div', {
              key: 'panel', className: 'dsh-git-lfsel',
              style: { left: String(place.left) + 'px', top: String(place.top) + 'px' },
              ref: function (node) { box.node = node },
              onKeyDown: onKey,
              /* 面板垫在 label 里，点面板空白处的那下点击会被 label 按规矩转发给
                  触发器，面板就被自己关掉了 —— 一律拦掉这个转发。 */
              onClick: function (event) {
                stopEvent(event)
                if (event != null && typeof event.preventDefault === 'function') event.preventDefault()
              },
            },
              h('div', {
                key: 'list', className: 'dsh-git-lfsel-list',
                ref: function (node) { listBox.node = node },
              }, rows))
          : null)
    }

    /* ── 「仓库」「工作树」切换器：历史页搜索行最前面、变更页页头那两个下拉 ──

       两个下拉回答的是同一件事的两半：「这一页现在对着哪个仓库 / 哪个工作区」。它们
       的**语义就是该页左栏那一次单击**（PRD 方案 A，逐条写在调用点的注释里）：

         · 历史页：选仓库 = 切生效仓库（仓库行单击）；选工作树 = 按那个工作区的分支
           过滤历史（worktree 行单击，pickBranch 那一套），**不切生效仓库**；
         · 变更页：选仓库 = 切生效仓库；选工作树 = 把生效仓库切到那个工作区
           （worktree 行单击，repoSingle 那一套）。

       数据全是面板已经加载的那几份（仓库清单、worktree 清单 + refs）：这两个下拉
       不发任何一条新读数。就这么两条账，抽个组件出来是因为两边要长得一模一样；
       开合/定位/关闭整套照抄 MsgLinesSelect（原生 select 的下拉列表宽度跟着触发器
       走，长路径会被截成省略号，而这里要读的正是「哪个工作区」）。三只下拉各持
       自己的开合与定位 effect 是本文件的既有先例（见上面 MsgLinesSelect 的注释：
       为这点复用去动 BranchScopeSelect 不值那份回归面）。

       选项与禁用：
         · options[i] = { value, label, title, note, disabled } —— label 是触发器与行
           里的短标签（仓库取短名、工作区取目录短名），title 是全名（路径 + 分支），
           note 是行尾一小段压暗说明（工作树那半用它写 prunable、分支名），
           disabled 的项照旧列出来、置灰、点了不发 onPick（禁用不是藏起来）。
         · 整个控件不可用（只有一个仓库 / 工作树清单读不到 / 空清单）时传 disabled
           + note：触发器置灰、悬停把原因说清 —— 与「禁用不是藏起来」同一条规矩。 */
    function ScopeSelect(props) {
      const [open, setOpen] = React.useState(false)
      const [highlight, setHighlight] = React.useState(-1)
      const [place, setPlace] = React.useState({ left: 0, top: 0 })
      const [wrap] = React.useState(function () { return { node: null } })
      const [box] = React.useState(function () { return { node: null } })
      const options = Array.isArray(props.options) ? props.options : []
      const off = props.disabled === true
      /* 控件不可用时把面板也收掉（数据在开着的时候变成了「不可用」）：不做这一步，
         触发器灰了、旧面板还浮在那儿。 */
      React.useEffect(function () {
        if (off === true && open === true) setOpen(false)
        return undefined
      }, [off])
      useOutsideDismiss(open, function () { setOpen(false) }, [wrap])
      /* 滚动与 resize 都算「面板离开了它该在的位置」，一并关掉；面板自己列表内的
         滚动目标在面板里，照 ContextMenu 的判法放行。 */
      React.useEffect(function () {
        if (open !== true) return undefined
        const doc = panelNode != null ? panelNode.ownerDocument : null
        if (doc == null || typeof doc.addEventListener !== 'function') return undefined
        const gone = function (event) {
          const target = event != null && event.target != null ? event.target : null
          const self = box.node
          if (self != null && typeof self.contains === 'function' && target != null
            && typeof target.nodeType === 'number' && self.contains(target) === true) return
          setOpen(false)
        }
        doc.addEventListener('scroll', gone, true)
        const view = doc.defaultView
        if (view != null && typeof view.addEventListener === 'function') view.addEventListener('resize', gone)
        return function () {
          doc.removeEventListener('scroll', gone, true)
          if (view != null && typeof view.removeEventListener === 'function') view.removeEventListener('resize', gone)
        }
      }, [open])
      /* 打开即定位：量触发器的视口坐标，面板放正下方 4px、左右钳进视口（8px 边距），
         下方放不下且上方放得下才翻上去；面板根带 transform 时换成相对面板的坐标
         （ctxMenuPos 同一套换法）。量不到 DOM（测试环境）就停在 0,0，不炸。 */
      useLayoutEffect(function () {
        if (open !== true) return undefined
        const node = wrap.node
        if (node == null || typeof node.getBoundingClientRect !== 'function') return undefined
        const rect = node.getBoundingClientRect()
        let left = parseFloat(rect.left)
        let top = parseFloat(rect.bottom) + 4
        const panel = box.node
        const width = panel != null && typeof panel.offsetWidth === 'number' ? panel.offsetWidth : 0
        const height = panel != null && typeof panel.offsetHeight === 'number' ? panel.offsetHeight : 0
        const doc = node.ownerDocument
        const view = doc != null ? doc.defaultView : null
        if (view != null && typeof view.innerWidth === 'number') {
          const vw = parseFloat(view.innerWidth)
          if (left + width > vw - 8) left = vw - 8 - width
          if (left < 8) left = 8
          const vh = parseFloat(view.innerHeight)
          if (top + height > vh - 8) {
            const above = parseFloat(rect.top) - 4 - height
            if (above >= 8) top = above
          }
        }
        let shifted = false
        const root = panelNode
        if (root != null && typeof root.getBoundingClientRect === 'function'
          && view != null && typeof view.getComputedStyle === 'function') {
          try {
            shifted = view.getComputedStyle(root).transform !== 'none'
          } catch (error) {
            shifted = false
          }
        }
        if (shifted === true) {
          const rootRect = root.getBoundingClientRect()
          left -= parseFloat(rootRect.left)
          top -= parseFloat(rootRect.top)
        }
        setPlace(function (previous) {
          if (previous.left === left && previous.top === top) return previous
          return { left: left, top: top }
        })
        return undefined
      }, [open])
      const close = function () { setOpen(false) }
      const pickAt = function (at) {
        const option = options[at]
        if (option == null) return
        if (option.disabled === true) return
        close()
        props.onPick(option.value)
      }
      /* 键盘只在可用项之间走：禁用项列出来是给读者看的，不是给他选的。 */
      const moveBy = function (delta) {
        setHighlight(function (previous) {
          const usable = []
          for (let i = 0; i < options.length; i += 1) {
            if (options[i] != null && options[i].disabled !== true) usable.push(i)
          }
          if (usable.length === 0) return -1
          let at = usable.length - 1
          for (let i = 0; i < usable.length; i += 1) {
            if (usable[i] === previous) { at = i; break }
          }
          const next = Math.min(usable.length - 1, Math.max(0, at + delta))
          const wrapped = delta > 0 && at === usable.length - 1 ? 0 : (delta < 0 && at === 0 ? usable.length - 1 : next)
          return usable[wrapped]
        })
      }
      const onKey = function (event) {
        if (open !== true) return
        const key = event != null ? event.key : null
        if (key === 'ArrowDown' || key === 'ArrowUp') {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          moveBy(key === 'ArrowDown' ? 1 : -1)
        } else if (key === 'Enter') {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (highlight >= 0) pickAt(highlight)
        } else if (key === 'Escape') {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          close()
        }
      }
      const toggle = function () {
        if (off === true) return
        if (open === true) { close(); return }
        let at = 0
        for (let i = 0; i < options.length; i += 1) {
          if (options[i] != null && options[i].value === props.value) { at = i; break }
        }
        setHighlight(at)
        setOpen(true)
      }
      const rows = options.map(function (option, at) {
        const one = option == null ? {} : option
        const picked = one.value === props.value
        const full = one.title != null && one.title.length > 0 ? one.title : text(one.label)
        return h('button', {
          key: 'o:' + text(one.value), type: 'button',
          className: 'dsh-git-lfsel-item'
            + (picked === true ? ' dsh-git-lfsel-item-on' : '')
            + (at === highlight ? ' dsh-git-lfsel-item-hl' : '')
            + (one.disabled === true ? ' dsh-git-lfsel-item-off' : ''),
          title: full,
          disabled: one.disabled === true,
          onClick: function (event) { stopEvent(event); pickAt(at) },
          onMouseEnter: function () { setHighlight(at) },
        },
          h('span', { key: 'm', className: 'dsh-git-lfsel-mark' }, picked === true ? '✓' : ''),
          h('span', { key: 'n', className: 'dsh-git-lfsel-name' }, text(one.label)),
          text(one.note).length > 0
            ? h('span', { key: 's', className: 'dsh-git-lfsel-note' }, text(one.note))
            : null)
      })
      /* 触发器：前缀格（「仓库：」/「工作树：」）+ 当前项的短标签 + caret。整枚控件
         就是一个 button，点任何一处都开合（原生 select 只有数字能点的那一版教训）。 */
      const why = off === true && text(props.note).length > 0 ? text(props.note) : text(props.hint)
      /* 类名多挂一个 dsh-git-scope（触发器多挂 dsh-git-scope-btn）：这一族与「作者 /
         时间 / 分支范围」那些**筛选器**共用 .dsh-git-lf 的观感，但它们不是筛选 ——
         换的是「这一页对着哪个仓库 / 工作区」，不是「筛掉哪些提交」。测试按类名认
         「筛选器有几个、第一个是谁」时（gp37/gp40），这个标记就是那道分界线。 */
      return h('label', {
        className: 'dsh-git-lf dsh-git-scope',
        title: why,
        ref: function (node) { wrap.node = node },
      },
        h('button', {
          type: 'button', className: 'dsh-git-lfsel-btn dsh-git-scope-btn',
          style: props.widthStyle,
          title: off === true ? why : text(props.title),
          disabled: off === true,
          onClick: toggle,
          onKeyDown: onKey,
        },
          h('span', { key: 'k', className: 'dsh-git-lf-k' }, text(props.field) + '：'),
          text(props.label),
          h('span', { key: 'c', className: 'dsh-git-lf-caret' }, h(Icon, { name: 'down', size: 10 }))),
        open === true
          ? h('div', {
              key: 'panel', className: 'dsh-git-lfsel',
              style: { left: String(place.left) + 'px', top: String(place.top) + 'px' },
              ref: function (node) { box.node = node },
              onKeyDown: onKey,
              /* 面板垫在 label 里，点面板空白处的那下会被 label 转发给触发器 ——
                 一律拦掉这个转发（否则点空白就把面板关了）。 */
              onClick: function (event) {
                stopEvent(event)
                if (event != null && typeof event.preventDefault === 'function') event.preventDefault()
              },
            },
              h('div', { key: 'list', className: 'dsh-git-lfsel-list' }, rows))
          : null)
    }

    /* ── 远程签出的二选一确认框（qc-overlay 里那块 qc-box）──

       右键「远程」组的分支点「签出」、本地同名分支已存在时开它。两个出口都切到
       本地分支，区别只在本地分支要指向哪：保守的一边原地不动（本地提交保留），
       激进的一边 reset --hard 到远端 —— 本地独有的提交与未提交改动一并丢弃，这份
       危险写不进弹层正文那么长的话，就写全在按钮 title 里（命令 + 丢什么），按钮
       本身给 danger 红（远端删除二次确认的同一个语义）。Esc 与点在底板上都关：
       Esc 走 78-actions.js 的 useOutsideDismiss（捕获阶段 document 监听，不依赖
       焦点在层里 —— 读者多半刚点完右键，焦点还不在框内）；底板那下由外层 overlay
       的 onClick 接。 */
    function RemoteExistsConfirm(props) {
      const pick = props.pick
      const [box] = React.useState(function () { return { node: null } })
      useOutsideDismiss(props.open, props.onClose, [box])
      if (props.open !== true) return null
      return h('div', { key: 'box', className: 'dsh-git-qc-box', ref: function (node) { box.node = node } },
        h('div', { key: 'h', className: 'dsh-git-qc-head' },
          '本地已有分支 ' + pick.local + '，远端 ' + pick.name + ' 也在 —— 选择这次的签出动作'),
        h('div', { key: 'hint', className: 'dsh-git-hint' },
          '两个选择都会切到 ' + pick.local + '，区别只在本地分支要指向哪：保留它现在的提交，还是改成远端那份。'),
        h('div', { key: 'a', className: 'dsh-git-qc-actions' },
          h('button', {
            key: 'local', type: 'button', className: 'dsh-git-btn dsh-git-primary',
            disabled: props.busy === true,
            title: 'git switch ' + pick.local + ' —— 本地分支与它已有的提交原样保留',
            onClick: function (event) { stopEvent(event); props.onLocal() },
          }, '切换到本地分支'),
          h('button', {
            key: 'reset', type: 'button', className: 'dsh-git-btn dsh-git-danger',
            disabled: props.busy === true,
            title: 'git switch ' + pick.local + ' + git reset --hard ' + pick.name
              + ' —— 本地分支改成与远端完全一致：本地独有的提交与未提交的改动都会被丢弃，找不回来',
            onClick: function (event) { stopEvent(event); props.onReset() },
          }, '用远端覆盖'),
          h('button', {
            key: 'no', type: 'button', className: 'dsh-git-btn',
            disabled: props.busy === true,
            onClick: function (event) { stopEvent(event); props.onClose() },
          }, '取消')))
    }

    /* ── 推送确认弹窗（两段式推送的第一段；qc-overlay 里那块 qc-box）──

       用户主动发起的推送都先过这里：git/push-preview 把将要推的提交列出来
       （短 hash、说明、作者、相对时间），点「推送」才发真正的 git/push。
       props.state 是面板那份 pushConfirm（branch/repo/setUpstream/preview/
       loading/running/error），预览的读在面板自己的 effect 里 —— 组件只管画与手势。

       几种形状：读取中一行灰字；本地不存在（localExists === false）把出路说在
       红字里、不出「推送」按钮 —— 这是推送事故（对着本地不存在的分支跑 push，
       git 报 src refspec 天书）在弹窗里的提前半步；预览失败把原话说在框内；上游
       已知列出提交行（ahead 为 0 时没有可推的，按钮换成「关闭」）；没有上游翻成
       「设置上游并推送」的说明态 —— 远端已在打开前挑好的（右键推送 / 横幅那两条，
       setUpstream 带着）直接说将执行什么；顶栏 ↑ 这条要到预览答复才知道，远端由
       面板按 guessPushRemote 同一套规矩猜好传进来（props.guess），猜不出时按钮
       不出、props.guessNote 把出路（「修改跟踪分支…」）说出来。标题下常显一行
       「仓库 · 分支」小字 —— 仓库选错在推送前就能看出来。

       推送中（running）按钮全禁、Esc 与点遮罩一起失效 —— 推到一半的推送没有
       「取消」可言。useOutsideDismiss 的 onClose 闭包停在 open 翻真的那一帧
       （effect 依赖只有 [open]），running 后来的变化它看不见，所以经 guard 盒子
       每帧刷新最新的 onClose，旧闭包照样走到新判断（BranchPicker 的 live 盒子
       同一个做法）。 */
    function PushConfirmBox(props) {
      const state = props.state
      const preview = state.preview
      const running = state.running === true
      const loading = state.loading === true
      const commits = preview != null && preview.ok === true && Array.isArray(preview.commits) ? preview.commits : []
      const ahead = preview != null && typeof preview.ahead === 'number' ? preview.ahead : commits.length
      const behind = preview != null && typeof preview.behind === 'number' ? preview.behind : 0
      const noUpstream = preview != null && preview.ok === true && preview.upstream == null
      /* 本地不存在（2026-10-15 推送事故的提前半步）：预览带回来的 localExists ===
         false = 这个仓库里根本没有这个分支 —— 这件事在读者点「推送」之前就该说破
         （Host git/push 的 branch-missing 是点了之后的最后一道闸，这里是提前的那
         道）。它蕴含 noUpstream（本地分支都不在，@{u} 必然问不出来），所以一切
         判断都排在 noUpstream 前面；命令强制空串 —— 「推送」按钮自然就不出。 */
      const localMissing = preview != null && preview.ok === true && preview.localExists === false
      const guess = text(props.guess)
      /* 这次推送最终会以什么命令形状执行（按钮 title 与「将执行」那行都从这来）。
         带 -u 的两个来处：打开前就定好的（setUpstream），与顶栏 ↑ 读完预览才发现
         没有上游、按老规矩现猜的（guess）。本地不存在时永远空串 —— 推送无从谈起。 */
      const command = localMissing === true
        ? ''
        : (state.setUpstream != null
          ? 'git push -u ' + state.setUpstream.remote + ' ' + state.setUpstream.branch
          : (noUpstream === true && guess.length > 0 ? 'git push -u ' + guess + ' ' + text(state.branch) : (noUpstream === true ? '' : 'git push')))
      /* 常显小字用的两个名字：分支取预览答复的（detached 是 null → 退回请求里的
         state.branch，再退回 HEAD），仓库取预览答复的实际仓库路径（顶栏 ↑ 这条在
         预览回来前只有生效仓库可说）。短名用 24-repos.js 的 repoBaseName（路径最后
         一段）—— 推送弹窗只是认一下仓库，不需要同名消歧的完整短名算法。 */
      const branchLabel = preview != null && text(preview.branch).length > 0
        ? text(preview.branch)
        : (text(state.branch).length > 0 ? text(state.branch) : 'HEAD')
      const repoShown = preview != null && text(preview.repo).length > 0 ? text(preview.repo) : text(state.repo)
      const repoShort = repoShown.length > 0 ? repoBaseName(repoShown) : '当前生效仓库'
      const upName = preview != null && text(preview.upstream).length > 0
        ? text(preview.upstream)
        : (state.setUpstream != null ? state.setUpstream.remote + '/' + state.setUpstream.branch : '')
      const canPush = loading !== true && running !== true && command.length > 0
        && (noUpstream === true || ahead > 0)
      const [guard] = React.useState(function () { return { onClose: null } })
      guard.onClose = props.onClose
      useOutsideDismiss(props.open === true, function () {
        if (typeof guard.onClose === 'function') guard.onClose()
      }, [props.box])
      if (props.open !== true) return null

      const rows = []
      for (let i = 0; i < commits.length; i += 1) {
        const one = commits[i]
        rows.push(h('div', {
          key: text(one.hash) + ':' + String(i), className: 'dsh-git-trow',
          title: text(one.hash) + (text(one.subject).length > 0 ? '\n' + text(one.subject) : ''),
        },
          h('span', { key: 'h', className: 'dsh-git-phash' }, text(one.short)),
          h('span', { key: 's', className: 'dsh-git-psub' }, text(one.subject)),
          h('span', { key: 'a', className: 'dsh-git-pwho' }, text(one.author)),
          h('span', { key: 'd', className: 'dsh-git-pwhen' }, relativeDate(one.date))))
      }

      /* 标题与正文按读到的形状说：读取中、本地不存在、读失败、没有上游、没有可推
         的、正常列表。本地不存在排在没有上游前面 —— 后者是前者的必然推论，先说
         更要紧的那句。 */
      const head = loading === true && preview == null
        ? '推送：正在读取要推的提交…'
        : (localMissing === true
            ? '「' + branchLabel + '」在本地不存在 —— 这个仓库里没有这个分支'
            : (noUpstream === true
                ? '「' + (text(state.branch).length > 0 ? text(state.branch) : 'HEAD') + '」还没有上游 —— 先设置上游并推送'
                : (preview != null && preview.ok !== true
                    ? '推送：读不到要推的提交'
                    : (ahead === 0
                        ? '推送 ' + (upName.length > 0 ? upName : '上游')
                        : '推送 ' + String(ahead) + ' 个提交到 ' + (upName.length > 0 ? upName : '上游')))))
      const body = []
      if (loading === true && preview == null) {
        body.push(h('div', { key: 'wait', className: 'dsh-git-hint' }, '正在读取要推送的提交…'))
      } else if (localMissing === true) {
        /* 红字（dsh-git-error，与预览失败同款）把出路说全：仓库路径照实给 ——
           读者拿它对一眼「这是不是我项目的那个仓库」，两条出路各接一种搞错的形状。 */
        body.push(h('div', { key: 'nolocal', className: 'dsh-git-error', style: { whiteSpace: 'pre-wrap', fontSize: '11px', lineHeight: '16px' } },
          '仓库 ' + repoShown + ' 里没有分支 ' + branchLabel + ' —— 它可能已被删除、或只在远端存在。两条出路：'
            + '在左栏分支列表里右键它选「签出」，建出本地分支后再推；'
            + '或者先确认顶部分支芯片当前打开的是项目所在仓库（现在是 ' + repoShort + '），再推。'))
      } else if (preview != null && preview.ok !== true) {
        const said = text(preview.stderr)
        body.push(h('div', { key: 'bad', className: 'dsh-git-error', style: { whiteSpace: 'pre-wrap', fontSize: '11px', lineHeight: '16px' } },
          said.length > 0 ? said : '读不到推送预览（git/push-preview 失败）'))
      } else if (noUpstream === true) {
        body.push(h('div', { key: 'cmd', className: 'dsh-git-hint' },
          command.length > 0
            ? '将执行 ' + command + '（绑定上游并推送）。确认后才会真正推送。'
            : text(props.guessNote)))
      } else {
        if (ahead === 0) {
          body.push(h('div', { key: 'none', className: 'dsh-git-hint' },
            '当前分支与上游一致，没有要推送的提交'
            + (behind > 0 ? '；本地同时落后上游 ' + String(behind) + ' 个提交 —— 推送会被拒绝，先 ↓ 拉取' : '')))
        }
        if (commits.length > 0) {
          body.push(h('div', { key: 'list', className: 'dsh-git-pushlist' }, rows))
          if (preview != null && preview.hasMore === true) {
            body.push(h('div', { key: 'more', className: 'dsh-git-hint' },
              '提交较多，只列出最新的 ' + String(commits.length) + ' 条 —— 确认后仍然全部推送'))
          }
        }
        if (ahead > 0 && behind > 0) {
          body.push(h('div', { key: 'behind', className: 'dsh-git-hint' },
            '注意：本地同时落后上游 ' + String(behind) + ' 个提交，远端没动过才推得上去 —— 需要时先 ↓ 拉取再推'))
        }
      }
      if (running === true) {
        body.push(h('div', { key: 'run', className: 'dsh-git-hint' }, '推送中… 完成前这个框不会关，也不用再做别的。'))
      }
      if (text(state.error).length > 0) {
        body.push(h('div', { key: 'err', className: 'dsh-git-error', style: { whiteSpace: 'pre-wrap', fontSize: '11px', lineHeight: '16px' } }, text(state.error)))
      }

      /* head / 正文各行 / 按钮排都是 qc-box 的直接孩子 —— 那块盒子是 flex 列、
         gap:8px，中间不再垫一层（垫了就把行距全挤没了）。标题下常显一行小字：
         「仓库 · 分支」。事故的另一半根因是仓库张冠李戴（外层 dsh 工作区仓库 ≠
         嵌在里面的项目仓库）—— 把「这次推的是哪个仓库的哪个分支」常驻在标题下，
         选错了仓库在推送前就能看出来，不用等 git 的天书。 */
      const kids = [h('div', { key: 'h', className: 'dsh-git-qc-head' },
        running === true ? h('span', { key: 'spin', className: 'dsh-git-spin' }, '↑') : null,
        head),
        h('div', { key: 'meta', className: 'dsh-git-hint' },
          '仓库 ' + repoShort + ' · 分支 ' + branchLabel)].concat(body)
      kids.push(h('div', { key: 'a', className: 'dsh-git-qc-actions' },
        canPush === true
          ? h('button', {
              key: 'go', type: 'button', className: 'dsh-git-btn dsh-git-primary',
              disabled: running === true,
              title: command + (noUpstream === true ? ' —— 绑定上游并推送' : ''),
              onClick: function (event) { stopEvent(event); props.onPush(noUpstream === true) },
            },
              running === true
                ? [h('span', { key: 's', className: 'dsh-git-spin' }, '↑'), ' 推送中…']
                : (noUpstream === true ? '推送并设为上游（' + guess + '）' : '推送'))
          : (loading !== true && running !== true
              ? (preview != null && preview.ok !== true
                  ? h('span', { key: 'idle', className: 'dsh-git-hint' }, '稍后重试')
                  : (noUpstream === true
                      ? null  /* 出路已经说在正文那行，按钮排不再补一句。 */
                      : h('span', { key: 'idle', className: 'dsh-git-hint' }, '现在没有要推送的东西')))
              : null),
        h('button', {
          key: 'no', type: 'button', className: 'dsh-git-btn',
          disabled: running === true,
          title: running === true ? '推送进行中，不能取消' : '关闭弹窗，不推送',
          onClick: function (event) { stopEvent(event); props.onClose() },
        }, running === true ? '推送中…' : (canPush === true ? '取消' : '关闭'))))
      return h('div', { className: 'dsh-git-qc-box', ref: props.boxRef }, kids)
    }

    /* ── 「编辑提交消息…」对话框（reword）──

       qc-box 覆盖层家族的一块（qc-overlay 里那块 qc-box）：打开时原始消息已经由
       面板的 seed effect 预填进 textarea；Ctrl/Cmd+Enter 保存、Esc 取消（Esc 走
       useOutsideDismiss，捕获阶段的 document 监听 —— 读者多半刚点完右键，焦点
       还不在框内）；保存中按钮全禁，错误说在框内。 */
    function RewordMessageBox(props) {
      const state = props.state
      const running = state.running === true
      const canSave = running !== true && text(state.message).trim().length > 0
      const [box] = React.useState(function () { return { node: null } })
      useOutsideDismiss(true, function () {
        if (running !== true) props.onClose()
      }, [box])
      const onKey = function (event) {
        if (event.key === 'Enter' && (event.ctrlKey === true || event.metaKey === true)) {
          event.preventDefault()
          if (canSave === true) props.onSave()
          return
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          if (running !== true) props.onClose()
        }
      }
      return h('div', { className: 'dsh-git-qc-box', ref: function (node) { box.node = node }, onKeyDown: onKey },
        h('div', { key: 'h', className: 'dsh-git-qc-head' },
          '编辑提交消息 ' + hashShort(state.hash),
          running === true ? h('span', { key: 's', className: 'dsh-git-spin' }, '…') : null),
        h('div', { key: 'hint', className: 'dsh-git-hint' },
          '改写会换掉这个提交（以及它之后所有提交）的 hash —— 已推送的提交改写要强推。保存前一个字节都不会动。'),
        h('textarea', {
          key: 'ta', className: 'dsh-git-input', rows: 8,
          value: text(state.message),
          disabled: running === true,
          placeholder: '这条提交的完整消息（标题 + 空行 + 正文）',
          onChange: function (event) { props.onMessage(event.target.value) },
        }),
        text(state.error).length > 0
          ? h('div', { key: 'err', className: 'dsh-git-error', style: { whiteSpace: 'pre-wrap', fontSize: '11px', lineHeight: '16px' } }, text(state.error))
          : null,
        h('div', { key: 'a', className: 'dsh-git-qc-actions' },
          h('button', {
            key: 'ok', type: 'button', className: 'dsh-git-btn dsh-git-primary',
            disabled: canSave !== true,
            title: 'git ' + (running === true ? '正在改写…' : 'commit --amend / rebase -i，把这条消息写进提交'),
            onClick: function (event) { stopEvent(event); if (canSave === true) props.onSave() },
          }, running === true ? '改写中…' : '保存'),
          h('button', {
            key: 'no', type: 'button', className: 'dsh-git-btn',
            disabled: running === true,
            onClick: function (event) { stopEvent(event); props.onClose() },
          }, '取消')))
    }

    /* ── 「合并提交… / 批量删除提交…」的确认框（作用于整个选区）──

       列出选区提交（消息由 git/commit-messages 取，合并消息从它们预填、可编辑）；
       删除那档把「连同改动一并丢弃」说在前头。确认即关框发动作（拣选/还原同一条
       「动作发起即关」的规矩），失败错误条可见。 */
    function SelRewriteBox(props) {
      const state = props.state
      const squash = state.mode === 'squash'
      const rows = Array.isArray(state.list) ? state.list.slice().reverse() : []
      const [box] = React.useState(function () { return { node: null } })
      useOutsideDismiss(true, props.onClose, [box])
      const onKey = function (event) {
        if (event.key === 'Enter' && (event.ctrlKey === true || event.metaKey === true)) {
          event.preventDefault()
          props.onConfirm()
          return
        }
        if (event.key === 'Escape') { event.preventDefault(); props.onClose() }
      }
      return h('div', { className: 'dsh-git-qc-box', ref: function (node) { box.node = node }, onKeyDown: onKey },
        h('div', { key: 'h', className: 'dsh-git-qc-head' },
          squash === true
            ? '合并选中的 ' + String(state.targets.length) + ' 条提交'
            : '删除选中的 ' + String(state.targets.length) + ' 条提交'),
        state.loading === true
          ? h('div', { key: 'wait', className: 'dsh-git-hint' }, '正在读取选区提交…')
          : h('div', { key: 'list', className: 'dsh-git-pushlist' }, rows.map(function (one, at) {
              return h('div', {
                key: text(one.hash) + ':' + String(at), className: 'dsh-git-trow',
                title: text(one.hash) + (text(one.message).length > 0 ? '\n' + text(one.message) : ''),
              },
                h('span', { key: 'h', className: 'dsh-git-phash' }, hashShort(one.hash)),
                h('span', { key: 's', className: 'dsh-git-psub' }, text(one.subject)))
            })),
        squash === true
          ? h('textarea', {
              key: 'ta', className: 'dsh-git-input', rows: 6,
              value: text(state.message),
              placeholder: '合并后这一条的完整消息（已按各提交的消息拼好，可以改）',
              onChange: function (event) { props.onMessage(event.target.value) },
            })
          : h('div', { key: 'warn', className: 'dsh-git-hint' },
              '删除会把这些提交**连同它们带来的改动一并丢弃** —— 工作区里将看不到这些改动。提交本身在 reflog 里还能找约 30 天，成功后成功条会把找回的命令给全。'),
        text(state.error).length > 0
          ? h('div', { key: 'err', className: 'dsh-git-error', style: { whiteSpace: 'pre-wrap', fontSize: '11px', lineHeight: '16px' } }, text(state.error))
          : null,
        h('div', { key: 'a', className: 'dsh-git-qc-actions' },
          h('button', {
            key: 'ok', type: 'button',
            className: 'dsh-git-btn dsh-git-primary' + (squash !== true ? ' dsh-git-danger' : ''),
            disabled: state.loading === true || (squash === true && text(state.message).trim().length === 0),
            title: squash === true
              ? 'git reset --soft 到选区最旧一条的父提交，再把合计改动提交为一条'
              : 'git reset --hard 到选区最旧一条的父提交 —— 提交与改动一起消失',
            onClick: function (event) { stopEvent(event); props.onConfirm() },
          }, squash === true ? '合并为一条' : '确认删除'),
          h('button', {
            key: 'no', type: 'button', className: 'dsh-git-btn',
            onClick: function (event) { stopEvent(event); props.onClose() },
          }, '取消')))
    }

    /* ── 「git 忽略项」分组（配置页「仓库」组的第四个下级组）──

       与收在它前面的三个下级组（提交身份 / 远端 / 换行符）如今是一类账了：都吃
       「本页正在编辑的那个仓库」（页首受控单选的 targetRepo，默认当前生效仓库）。
       过去这一组自扫一份清单 —— 页首仓库清单里的**全部**可选仓库，扫完按仓库
       分组展示，等于在配置页里又长出一个仓库选择来；而「看哪个仓库的忽略项」
       页首那行单选本来就在回答，两份选择只会打架（在 A 上配置、扫到的却是
       B 的忽略项）。所以收敛成一份：单选指向谁就只扫谁，扫完自然也只有它的
       结果，仓库那一层选择就地消失。

       被忽略的文件是每个工作树各一份的，所以这一个仓库仍要逐个 worktree
       工作树（主工作区 + git worktree add 出来的链接工作区）列一遍，行上标
       主/链接与分支。数据来自 Host 的 git/ignored-scan（65-worktree.js 下半，
       不进读缓存 —— 要的就是「现在点、现在看」），点按钮才发，结果只住 React
       state：不持久化、不自动刷新，换会话面板重挂即清零；换编辑目标则整份作废
       —— 留着上一个仓库的忽略项，读者会当成眼前这个仓库的。

       纯只读也写在明面上：扫描不写 .git/config、不动文件系统、更不删任何被忽略的
       项，分组说明与按钮 tooltip 都这么说。

       交互防重入：扫描在飞时按钮禁用（再点无效），单飞不排队 —— 结果回来整份替换
       上一次的。「作废」不用多记一笔账：答复里的仓库路径就是扫描时的目标，渲染时
       对不上眼前的编辑目标就当没扫过（scanLive）。展示按 工作树 → 条目 两层折叠
       —— 扫的本就是单仓库，结果里不再有仓库这层（组头已经点名它是谁，再出一行
       仓库折叠头只算重复）；工作树行默认收起、单击展开条目（折叠惯例与
       RepoSwitcher / WorktreeBox 同一家：标题行即折叠开关、跟着组件挂载走；2000
       条的清单不该开门就糊一脸）。类名另起 dsh-git-ign- 前缀，不混 dsh-git-repo-* /
       -wt-* —— 那两批是测试按个数认的控件（46-css.js 的说明），折叠三角这类没人
       按个数认的小记号才借。 */
    function GitIgnoredScanGroup(props) {
      const sessionId = props.sessionId
      const repos = Array.isArray(props.repos) ? props.repos : []
      const labels = props.labels != null ? props.labels : {}
      const [scan, setScan] = React.useState(null)
      const [scanning, setScanning] = React.useState(false)
      const [problem, setProblem] = React.useState('')
      /* 折叠账：只剩工作树那本，按「仓库路径 \0 工作树路径」记 —— 单仓库结果里
         没有仓库这层，仓库账随折叠头一起撤了。默认全部收起：第一次看到的是
         「每个工作树有多少」，条目要点开看。 */
      const [folded, setFolded] = React.useState(function () { return { trees: {} } })
      /* 宿主旧版（git/ignored-scan 还没注册）：与「远端」组的 remoteHostOld 同一个
         判据 —— callHost 把 HOST_NOT_READY 重试耗尽的原话带回来，那与仓库、与 git
         都无关，甩原文只会把读者引去查仓库。 */
      const hostOld = problem.indexOf(HOST_NOT_READY) >= 0

      const toggle = function (key) {
        setFolded(function (prev) {
          const next = { trees: Object.assign({}, prev.trees) }
          next.trees[key] = next.trees[key] !== true
          return next
        })
      }

      const runScan = function () {
        if (scanning === true) return
        setScanning(true)
        setProblem('')
        const body = sessionId.length > 0 ? { sessionId: sessionId } : {}
        body.repos = repos.slice()
        callHost('git/ignored-scan', body).then(function (data) {
          setScanning(false)
          if (data == null || data.ok !== true) {
            setProblem(commandDetail(data) || '扫描失败')
            return
          }
          setScan(data)
        }, function (failure) {
          setScanning(false)
          setProblem(failureText(failure))
        })
      }

      const rows = []
      /* 本组吃的是「本页正在编辑的那个仓库」（挂载点只递一个元素进来）：组头与
         三个写配置的组头一样点名它的短名 —— 扫的是谁，看一眼组头就知道。目标
         还没就位（面板还没读到生效仓库）时退回泛称。 */
      const ignTarget = repos.length > 0 ? text(repos[0]) : ''
      rows.push(h('div', { key: 'head', className: 'dsh-git-set-group dsh-git-set-group-row' },
        h('span', null, 'git 忽略项（只读' + (ignTarget.length > 0 ? ' ' + repoShortName(labels, ignTarget) : '') + '）'),
        h('button', {
          type: 'button', className: 'dsh-git-btn dsh-git-primary',
          disabled: scanning === true || repos.length === 0,
          title: repos.length === 0
            ? '上面还没有选中的仓库 —— 先在「仓库」清单里点一行，再来扫描'
            : '只扫上面选中的这个仓库（含每个 worktree 工作树）被 git 忽略的文件与目录。只读：不写 .git、不动文件、不删任何被忽略的项',
          onClick: function () { runScan() },
        }, scanning === true ? '扫描中…' : '扫描忽略项')))

      rows.push(h('div', { key: 'hint', className: 'dsh-git-set-hint' },
        '只扫上面选中的这一个仓库（本页编辑目标，默认当前生效仓库），它的每个 worktree 工作树各列一遍：忽略规则按 .gitignore、.git/info/exclude 与全局排除一起算，整个被忽略的目录折成一行带尾斜杠。结果不保存、不自动刷新，每次都是点了按钮现扫；扫描只读，不会改任何文件。'))

      if (repos.length === 0) {
        rows.push(h('div', { key: 'norepos', className: 'dsh-git-set-hint' },
          '上面还没有选中的仓库 —— 先在「仓库」清单里点一行，再来扫忽略项。'))
        return h('div', { className: 'dsh-git-ign' }, rows)
      }

      if (problem.length > 0) {
        rows.push(h('div', { key: 'problem', className: 'dsh-git-set-hint dsh-git-warn' },
          hostOld === true
            ? '忽略项扫描要在重启 DSH、加载新版宿主之后才可用 —— 现在运行的宿主进程还是旧版；重启后回到这里再点一次扫描'
            : '扫描失败：' + problem))
      }

      /* 眼前这份扫描还是不是这个仓库的：答复自报仓库路径，对不上编辑目标就当
         没扫过（换目标不作废会被读者当成眼前仓库的忽略项）。 */
      const scanLive = scan != null && Array.isArray(scan.repos) && scan.repos.length === 1
        && text(scan.repos[0].path) === ignTarget
      if (scan == null || scanLive !== true) {
        if (problem.length === 0) {
          rows.push(h('div', { key: 'unscanned', className: 'dsh-git-set-hint' },
            scanning === true ? '正在扫描…' : '还没扫描过 —— 点右上角的「扫描忽略项」开始。'))
        }
        return h('div', { className: 'dsh-git-ign' }, rows)
      }

      /* 两把闸的汇总说明（Host 的 truncated / timedOut）：先讲「数字为什么少」，
         再讲「哪些格子没扫」—— 都说清楚边界，不装作结果完整。 */
      if (scan.truncated === true) {
        rows.push(h('div', { key: 'truncated', className: 'dsh-git-set-hint dsh-git-warn' },
          '忽略项太多，清单在 2000 条处截断 —— 数字比实际少。'))
      }
      if (scan.timedOut === true) {
        rows.push(h('div', { key: 'timedout', className: 'dsh-git-set-hint dsh-git-warn' },
          '扫描总时长到了上限（约 30 秒）：标着「没有扫」的工作树是到点后停下来的，再点一次扫描可以重试。'))
      }

      const reports = Array.isArray(scan.repos) ? scan.repos : []
      if (reports.length === 0) {
        rows.push(h('div', { key: 'empty', className: 'dsh-git-set-hint' }, '这个仓库没有扫出来。'))
        return h('div', { className: 'dsh-git-ign' }, rows)
      }

      /* 单棵工作树条目区的展示上限：拿到 2000 条也只展开渲染 300 条，更多的一句话
         交代 —— 一次糊几千行 DOM 谁都不好受，要看的那几条多半在前排。 */
      const ITEM_SHOW_MAX = 300

      for (let i = 0; i < reports.length; i += 1) {
        const one = reports[i]
        const repoPath = text(one.path)
        const trees = Array.isArray(one.worktrees) ? one.worktrees : []
        if (one.ok !== true) {
          rows.push(h('div', { key: 'repofail:' + repoPath, className: 'dsh-git-ign-wt dsh-git-ign-gone' },
            h('span', { className: 'dsh-git-ign-note' }, '这个仓库没扫出来：' + text(one.reason))))
          continue
        }
        if (trees.length === 0) {
          rows.push(h('div', { key: 'nobare:' + repoPath, className: 'dsh-git-ign-wt dsh-git-ign-gone' },
            h('span', { className: 'dsh-git-ign-note' }, '这个仓库没有可用的工作树（bare 仓库只有版本库，扫不了忽略项）')))
          continue
        }
        for (let t = 0; t < trees.length; t += 1) {
          const wt = trees[t]
          const wtPath = text(wt.path)
          const isMain = wt.main === true
          const branch = text(wt.branch)
          const wtKey = repoPath + '\u0000' + wtPath
          const wtOpen = folded.trees[wtKey] === true
          const okWt = wt.ok !== false
          const items = Array.isArray(wt.items) ? wt.items : []
          const wtTitle = [wtPath, isMain ? '主工作区' : 'git worktree add 出来的链接工作区',
            wt.detached === true ? '游离 HEAD（不站任何分支）' : (branch.length > 0 ? '分支：' + branch : '——')]
          if (okWt === true) {
            wtTitle.push(wtOpen === true ? '单击收起条目清单' : '单击展开条目清单')
          }
          rows.push(h('div', {
            key: 'wt:' + wtKey,
            className: 'dsh-git-ign-wt' + (okWt === true ? '' : ' dsh-git-ign-gone'),
            title: wtTitle.join('\n'),
            onClick: okWt === true ? function () { toggle(wtKey) } : undefined,
          },
            h('span', { className: 'dsh-git-repo-caret' + (wtOpen === true ? '' : ' dsh-git-repo-caret-off') },
              okWt === true ? h(Icon, { name: 'down', size: 10 }) : null),
            h('span', { className: 'dsh-git-ign-tag' + (isMain === true ? '' : ' dsh-git-ign-tag-link') },
              isMain === true ? '主' : '链接'),
            h('span', { className: 'dsh-git-ign-branch' },
              wt.detached === true ? '游离 HEAD' : (branch.length > 0 ? branch : '——')),
            h('span', { className: 'dsh-git-ign-count' },
              okWt === true
                ? (items.length === 0 ? '没有忽略项' : items.length + ' 项' + (wt.truncated === true ? '（不完整）' : ''))
                : '没有扫')))
          if (okWt !== true) {
            rows.push(h('div', { key: 'wtfail:' + wtKey, className: 'dsh-git-ign-wt dsh-git-ign-gone' },
              h('span', { className: 'dsh-git-ign-note' }, '读取失败：' + text(wt.reason))))
            continue
          }
          if (wtOpen !== true) continue
          const itemRows = []
          if (items.length === 0) {
            itemRows.push(h('div', { key: 'none', className: 'dsh-git-ign-item dsh-git-ign-note' },
              '这个工作树没有被 git 忽略的文件'))
          } else {
            for (let k = 0; k < items.length && k < ITEM_SHOW_MAX; k += 1) {
              const item = items[k]
              itemRows.push(h('div', {
                key: 'it:' + k,
                className: 'dsh-git-ign-item' + (item.dir === true ? ' dsh-git-ign-item-dir' : ''),
              }, text(item.path)))
            }
            if (items.length > ITEM_SHOW_MAX) {
              itemRows.push(h('div', { key: 'more', className: 'dsh-git-ign-item dsh-git-ign-note' },
                '…还有 ' + (items.length - ITEM_SHOW_MAX) + ' 项没有显示（这个工作树共 ' + items.length + ' 项）'))
            }
          }
          rows.push(h('div', { key: 'items:' + wtKey, className: 'dsh-git-ign-items' }, itemRows))
        }
      }

      return h('div', { className: 'dsh-git-ign' }, rows)
    }

    /* ── 配置页「分支会话历史」组（项目配置档，与「会话完成」并列）──

        宿主半（79c-branchhistory.js）按工作区 × 分支记会话账、按开关注入历史 id；
        这一组的编辑面：生效状态一行（带 [跟随全局默认]，仅工作区有显式值时出现）、
        当前分支的专用提示词（保存 / 清除走 git/branch-prompt-save）、已配提示词的
        分支的**收纳列表**（默认收起 —— 一行分支名 + 会话数，展开才编辑，不平铺占
        屏）。状态全部来自 64-branchhistory.js 的镜像：进页 refresh 一次拿「现在」，
        保存成功用答复就地更新。 */
    function GitBranchHistoryGroup(props) {
      const remembered = useLastSession()
      const sessionId = props != null && typeof props.sessionId === 'string' && props.sessionId.length > 0
        ? props.sessionId
        : remembered
      useBranchHistoryVersion()
      const state = branchHistoryStateFor(sessionId)
      const [promptDraft, setPromptDraft] = React.useState('')
      const [promptBranch, setPromptBranch] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState('')
      const [problem, setProblem] = React.useState('')
      const [open, setOpen] = React.useState(false)
      const [editing, setEditing] = React.useState('')
      const [editDraft, setEditDraft] = React.useState('')
      const [armDel, setArmDel] = React.useState('')

      React.useEffect(function () { refreshBranchHistoryState(sessionId) }, [sessionId])

      /* 当前分支专用提示词的草稿：分支没读到不预填；分支在、且草稿还不属于它时，
         用账里那份预填（保存成功换来的新账不覆盖正在打的字 —— promptBranch 已对上
         就不动）。 */
      React.useEffect(function () {
        const branch = state != null && typeof state.branch === 'string' ? state.branch : ''
        if (branch.length === 0) { setPromptBranch(''); return }
        if (promptBranch === branch) return
        const current = state != null && state.prompts != null && typeof state.prompts[branch] === 'string'
          ? state.prompts[branch]
          : ''
        setPromptBranch(branch)
        setPromptDraft(current)
      }, [state, promptBranch])

      const branchNow = state != null && typeof state.branch === 'string' ? state.branch : ''
      const workspaceNow = state != null && typeof state.workspace === 'string' ? state.workspace : ''
      const statusLine = state == null
        ? '正在读取…'
        : (workspaceNow.length === 0
          ? '读不到当前工作区 —— 会话确定工作区之后这里才有答案'
          : (state.on === true
            ? '本工作区：开（工作区设置）'
            : (state.on === false
              ? '本工作区：关（工作区设置）'
              : (state.effective === true ? '本工作区：开（跟随全局默认）' : '本工作区：关（跟随全局默认）'))))
      const hasExplicit = state != null && (state.on === true || state.on === false)

      const runSave = function (branch, value, doneNote) {
        if (busy === true) return
        setBusy(true)
        setNote('')
        setProblem('')
        const payload = { sessionId: sessionId, branch: branch, text: value }
        let pending
        try {
          pending = callHost('git/branch-prompt-save', payload)
        } catch (error) {
          setBusy(false)
          setProblem(failureText(error))
          return
        }
        Promise.resolve(pending).then(function (result) {
          setBusy(false)
          if (result == null || result.ok !== true) {
            setProblem(commandDetail(result) || text(result != null ? result.error : '') || '保存失败')
            return
          }
          adoptBranchHistoryReply(sessionId, result)
          setNote(doneNote)
        }, function (failure) {
          setBusy(false)
          setProblem(failureText(failure))
        })
      }

      const savePrompt = function () {
        if (busy === true) return
        if (branchNow.length === 0) {
          setProblem('当前分支读不到 —— 游离 HEAD（detached）或这个工作区还不是仓库，先确认分支再写提示词')
          return
        }
        const value = promptDraft
        runSave(branchNow, value, value.trim().length === 0
          ? '已清除「' + branchNow + '」的专用提示词（注入改用默认说明）'
          : '已保存「' + branchNow + '」的专用提示词')
      }

      const promptNames = state != null && state.prompts != null && typeof state.prompts === 'object'
        ? Object.keys(state.prompts).sort()
        : []
      const counts = state != null && state.counts != null && typeof state.counts === 'object' ? state.counts : {}

      const startEdit = function (name) {
        setEditing(name)
        setEditDraft(typeof state.prompts[name] === 'string' ? state.prompts[name] : '')
        setArmDel('')
        setNote('')
        setProblem('')
      }
      const saveEdit = function (name) {
        if (busy === true) return
        runSave(name, editDraft, editDraft.trim().length === 0
          ? '已清除「' + name + '」的专用提示词'
          : '已保存「' + name + '」的专用提示词')
        setEditing('')
        setEditDraft('')
      }
      const dropPrompt = function (name) {
        if (armDel !== name) { setArmDel(name); return }
        setArmDel('')
        if (busy === true) return
        runSave(name, '', '已清除「' + name + '」的专用提示词')
        if (editing === name) { setEditing(''); setEditDraft('') }
      }

      const rows = []
      if (open === true) {
        if (promptNames.length === 0) {
          rows.push(h('div', { key: 'none', className: 'dsh-git-set-row dsh-git-set-hint' },
            '还没有分支配过专用提示词 —— 上面「当前分支专用提示词」保存一条，这里就会收进一行'))
        }
        for (let i = 0; i < promptNames.length; i += 1) {
          const name = promptNames[i]
          const count = typeof counts[name] === 'number' && isFinite(counts[name]) ? counts[name] : 0
          rows.push(h('div', { key: 'row:' + name, className: 'dsh-git-set-row' },
            h('span', { className: 'dsh-git-set-label', title: name }, name),
            h('span', { className: 'dsh-git-set-hint' }, String(count) + ' 个会话'),
            h('button', {
              type: 'button', className: 'dsh-git-btn', title: '展开编辑这条专用提示词',
              onClick: function () { startEdit(name) },
            }, '编辑'),
            h('button', {
              type: 'button', className: 'dsh-git-btn' + (armDel === name ? ' dsh-git-danger' : ''),
              title: armDel === name ? '再点一次确认删除' : '删除这条专用提示词（注入改回默认说明）',
              onClick: function () { dropPrompt(name) },
            }, armDel === name ? '确认删除' : '删除')))
          if (editing === name) {
            rows.push(h('div', { key: 'edit:' + name, className: 'dsh-git-set-row' },
              h('span', { className: 'dsh-git-set-label' }, '提示词'),
              h('textarea', {
                className: 'dsh-git-input dsh-git-set-input',
                rows: 4,
                placeholder: '「' + name + '」注入时的正文（清空保存 = 删除这条）',
                value: editDraft,
                disabled: busy === true,
                onChange: function (event) { setEditDraft(event.target.value) },
              }),
              h('button', {
                type: 'button', className: 'dsh-git-btn dsh-git-primary', disabled: busy === true,
                title: '保存这条专用提示词',
                onClick: function () { saveEdit(name) },
              }, busy === true ? '保存中…' : '保存'),
              h('button', {
                type: 'button', className: 'dsh-git-btn', disabled: busy === true,
                onClick: function () { setEditing(''); setEditDraft('') },
              }, '收起')))
          }
        }
      }

      return h('div', null,
        h('div', { className: 'dsh-git-set-group' }, '分支会话历史'),
        h('div', { className: 'dsh-git-set-hint' },
          '本插件按工作区 × 分支自动记录每个会话的 id；开关打开后，这个工作区的每个新对话发出第一条消息时，宿主自动附加一段「本分支历史会话 id」的说明，模型可据此回溯本分支先前的对话。开关在 chip 分支名右边那只小滑块上，按工作区记忆、存部署配置，换浏览器一致。'),

        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '生效状态'),
          h('span', { className: 'dsh-git-set-hint' }, statusLine),
          hasExplicit === true
            ? h('button', {
              type: 'button', className: 'dsh-git-btn', disabled: busy === true,
              title: '删掉这个工作区的显式开关，回到全局默认（全局档「新工作区默认开启」说了算）',
              onClick: function () { switchBranchHistory(sessionId, 'reset') },
            }, '跟随全局默认')
            : null),

        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '当前分支'),
          h('span', { className: 'dsh-git-set-hint' },
            state == null ? '…' : (branchNow.length > 0 ? branchNow : '读不到（游离 HEAD 或这里还不是仓库）'))),

        h('div', { className: 'dsh-git-set-group' }, '当前分支专用提示词'),
        h('div', { className: 'dsh-git-set-hint' },
          '这个分支注入时替换默认说明的正文（末尾仍会接上历史会话 id 列表）；只作用于当前分支，换分支去分支行切换后再来。'),
        h('div', { className: 'dsh-git-set-row' },
          h('textarea', {
            className: 'dsh-git-input dsh-git-set-input',
            rows: 4,
            placeholder: branchNow.length > 0 ? '「' + branchNow + '」注入时的正文（留空 = 用默认说明）' : '当前分支读不到，先确认分支',
            value: promptDraft,
            disabled: busy === true || branchNow.length === 0,
            onChange: function (event) { setPromptDraft(event.target.value) },
          })),
        h('div', { className: 'dsh-git-set-row' },
          h('button', {
            type: 'button', className: 'dsh-git-btn dsh-git-primary', disabled: busy === true || branchNow.length === 0,
            onClick: savePrompt,
          }, busy === true ? '保存中…' : '保存'),
          h('button', {
            type: 'button', className: 'dsh-git-btn', disabled: busy === true || branchNow.length === 0,
            title: '清除当前分支的专用提示词（注入改回默认说明）',
            onClick: function () { setPromptDraft(''); savePrompt() },
          }, '清除')),

        h('div', { className: 'dsh-git-set-group dsh-git-set-group-row' },
          h('button', {
            type: 'button', className: 'dsh-git-btn',
            title: open === true ? '收起已配提示词的分支' : '展开已配提示词的分支（收纳在这里，不平铺占屏）',
            onClick: function () { setOpen(open !== true) },
          }, (open === true ? '▾ ' : '▸ ') + '已配置提示词的分支 · ' + String(promptNames.length))),
        rows,

        note.length > 0 ? h('div', { className: 'dsh-git-set-row dsh-git-set-hint' }, note) : null,
        problem.length > 0 ? h('div', { className: 'dsh-git-set-row dsh-git-error' }, problem) : null)
    }

    /* 配置页「worktree 主目录」组的模块级读数缓存：按仓库路径记 git/wt-main 的答复。
        进入配置页或换编辑目标时查它，命中就不发请求（不发 ≠ 不刷新：保存成功会把
        最新答复写回这一格）；面板级那面 wtMain 读数另有 React state，两份互不干扰
        —— 这里的缓存只服务「别每帧发、别每次进页都发」这一件事。 */
    const cfgWtMainCache = {}

    function GitConfigPane(props) {
      const sessionId = props.sessionId
      /* 两档作用域：项目（本仓库的 .git/config）与全局（插件与这台机器，79-globalconfig.js）。
         选哪档是「这个浏览器怎么用这一页」的偏好，落在浏览器本地那份 settings 里，
         下次打开还在；首次进来是项目 —— 面板本来就是对着当前仓库说话的。 */
      const prefs = useGitSettings()
      const [scope, setScope] = React.useState(prefs.configScope === 'global' ? 'global' : 'project')
      const pickScope = function (next) {
        setScope(next)
        if (prefs.configScope !== next) saveSettings(Object.assign({}, prefs, { configScope: next }))
      }
      const scopeTab = function (id, label, hint) {
        return h('button', {
          key: id, type: 'button',
          className: 'dsh-git-cview' + (scope === id ? ' dsh-git-cview-on' : ''),
          title: hint,
          onClick: function () { pickScope(id) },
        }, label)
      }
      const scopeTabs = h('div', { className: 'dsh-git-cfg-tabs' },
        scopeTab('project', '项目配置', '关于哪个仓库由页首「仓库」组挑（默认当前生效仓库）：会话完成后自动刷新/推送、只写 --local 的提交身份、换行符与远端'),
        scopeTab('global', '全局配置', '跟着插件与这台机器走：初始化分支、远程同步、快捷命令、git 位置、提交身份（--global）、换行符（--global）与本浏览器的外观'))
      const plugin = usePluginConfig()
      const autoPushNote = useAutoPush()
      const [snap, setSnap] = React.useState(null)
      const [name, setName] = React.useState('')
      const [email, setEmail] = React.useState('')
      /* 「远端」组的另一份读数（git/remotes）：身份/换行符的快照里没有它，单独问。
         rName/rUrl 是添加区的两个草稿框；editRemote/editUrl 是行内「改地址」的那一格
         （null = 没有行在编辑）；armRemote 记着删除按钮已上膛的那一行（再点一次才是
         git remote remove）。 */
      const [remoteSnap, setRemoteSnap] = React.useState(null)
      const [rName, setRName] = React.useState('')
      const [rUrl, setRUrl] = React.useState('')
      const [editRemote, setEditRemote] = React.useState(null)
      const [editUrl, setEditUrl] = React.useState('')
      const [armRemote, setArmRemote] = React.useState('')
      /* 组头 ⟳ 那次重读的在飞标记，与 busy 分开：busy 说的是「在写 .git/config」，
         重读只是读，不该顺带把整页输入禁掉 —— 禁的只有这枚键自己。 */
      const [remoteRefreshing, setRemoteRefreshing] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState('')
      const [problem, setProblem] = React.useState('')

      /* ── 多仓库：这一页在编辑哪个仓库（24-repos.js 的同一份清单）──

         项目配置过去只发会话 id，仓库由宿主从会话工作区解；一个工作区嵌着好几个
         仓库之后，「眼前这个仓库」成了可挑的 —— 页首这组「仓库」复用历史/变更页
         那份清单（扫描 + 手动 + missing），单击行只换**本页**的编辑目标。选择态按
         repoViews 的先例按会话 + pane（'config'）独立记，绝不调 applyRepo：配置页
         改哪个仓库的 .git/config，不该反过来改面板在看哪个仓库。默认目标 = 当前
         生效仓库；请求显式带 repo: <路径>（宿主 repoFrom 显式路径优先，缺省才回退
         会话工作区），sessionId 照旧带上 —— 写配置的沙箱策略跟着这个会话走。 */
      useRepoViews()
      const effective = text(props.effective)
      const repoList = props.repoList != null ? props.repoList : repoListEmpty()
      const pickable = reposShown(repoList, effective)
      const storedPick = repoSelection(sessionId, 'config')
      /* 清单里已经没有的旧选择（手动仓库被移除、或扫描还没落地）不作数：退回生效
         仓库。missing 行不可选，所以只对 shown 这半边核对。 */
      const targetRepo = storedPick.length > 0 && pickable.indexOf(storedPick[0]) >= 0
        ? storedPick[0]
        : effective
      /* 写答复落地时要问「目标现在还是不是它」：run/runRemote 的回调闭着的是发起
         那次渲染的旧值，比不得 —— 这里放一只随渲染更新的小盒子（draftBox /
         cmdLogBox 同款），回调时读到的永远是当前目标。 */
      const [targetBox] = React.useState(function () { return { repo: '' } })
      targetBox.repo = targetRepo

      /* 换编辑目标共用的一步：上一目标的半截话一并放下。名字/邮箱草稿是「对着眼下
         这个仓库要说的话」，仓库换了话就换了对象，留着只会被写进别的仓库；远端行
         的编辑与上膛、两条提示同理由。快照与远端表也清掉 —— 下面的读认 targetRepo，
         会立刻重读，别让读者盯着上一个仓库的值以为是这一个的。 */
      const adoptTarget = function (one) {
        setRepoSelection(sessionId, 'config', [one])
        setSnap(null)
        setRemoteSnap(null)
        setName(''); setEmail(''); setRName(''); setRUrl('')
        setEditRemote(null); setEditUrl(''); setArmRemote('')
        /* 主目录组的草稿同样是对着上一个仓库打的字：目标一换就清（读数 effect 会按
           新目标重新预填 configured ?? auto mainDir）。 */
        setWtDraft(''); setWtNote(''); setWtProblem('')
        setNote(''); setProblem('')
      }
      const pickRepo = function (path) {
        const one = text(path)
        if (one.length === 0 || one === targetRepo) return
        adoptTarget(one)
      }

      /* ── 三个下级组的组头：点名当前编辑目标的短名 ──

         「这三组写的是哪个仓库」是它们最要紧的一句话，收进「仓库」组之后由组头自己
         回答：短名取 24-repos.js 的同一份清单、同一份标签（repoLabelMap / repoShortName，
         与切换器行、两处分组头同一个来源），仓库一换组头跟着换。目标还没读到
         （effective 没回来、也没存过选择）时没有短名可点，退回原来的泛称文案。 */
      const cfgLabels = repoLabelMap(pickable)
      const targetShortName = targetRepo.length > 0 ? repoShortName(cfgLabels, targetRepo) : ''
      const identGroupTitle = targetShortName.length > 0
        ? '提交身份（只写 ' + targetShortName + ' 的 .git/config）'
        : '提交身份（只写这个项目的 .git/config）'
      const remoteGroupTitle = targetShortName.length > 0
        ? '远端（' + targetShortName + ' 的 remote 清单）'
        : '远端（这个仓库的 remote 清单）'
      const crlfGroupTitle = targetShortName.length > 0
        ? '换行符（' + targetShortName + ' 的 git 换行配置）'
        : '换行符（git 自己的换行配置）'

      /* 只把 session id 交给 Host（全局配置 GitIdentityGroup 同一条路）：路径由 Host
          从会话的工作区解出来，写配置的沙箱策略也跟着这个会话走。多仓库之后这页
          在编辑哪个仓库就明说哪条路径 —— 显式路径优先，缺省（还没读到生效仓库时）
          照旧回退会话工作区。 */
      const request = function () {
        const body = sessionId.length > 0 ? { sessionId: sessionId } : {}
        if (targetRepo.length > 0) body.repo = targetRepo
        return body
      }
      React.useEffect(function () {
        let alive = true
        callHost('git/project-config', request()).then(function (data) {
          if (alive !== true) return
          setSnap(data)
          setProblem('')
        }, function (failure) {
          if (alive !== true) return
          setProblem(failureText(failure))
        })
        return function () { alive = false }
      }, [sessionId, targetRepo])

      /* 远端清单单独读（Host 每次都真跑 git remote -v，不进缓存）：失败落在这个组
         自己的说明行里（「远端列表没读出来：…」），不去占页面底部那条 problem ——
         那条是身份/换行符写失败的位置，两组互不遮蔽。读法只有一份（readRemotes），
         挂载与组头的 ⟳（remoteReload）各自发起：只读且幂等，答复按落地顺序覆盖，
         正好是「最后一次读算数」。 */
      const readRemotes = function (land) {
        callHost('git/remotes', request()).then(land, function (failure) {
          land({ ok: false, stderr: failureText(failure) })
        })
      }
      React.useEffect(function () {
        let alive = true
        readRemotes(function (snap) { if (alive === true) setRemoteSnap(snap) })
        return function () { alive = false }
      }, [sessionId, targetRepo])

      /* ── worktree 主目录组的读数：进入配置页 / pick 变化时按 pick 路径问一次 ──

         模块级缓存（cfgWtMainCache）命中就直接用，不命中才发 git/wt-main；答复按
         仓库对上号才上屏（targetBox 同一个「目标切走了就别上屏」的道理）。读失败
         折成 ok:false 的占位 —— 组只在 kind 对得上时渲染，读不出来整组消失，与
         「这不是 worktree」同一种安静。 */
      const [wtSnap, setWtSnap] = React.useState(null)
      const [wtDraft, setWtDraft] = React.useState('')
      const [wtBusy, setWtBusy] = React.useState(false)
      const [wtNote, setWtNote] = React.useState('')
      const [wtProblem, setWtProblem] = React.useState('')
      React.useEffect(function () {
        if (scope !== 'project' || targetRepo.length === 0) return undefined
        let alive = true
        const forRepo = targetRepo
        const hit = cfgWtMainCache[forRepo]
        if (hit !== undefined) {
          setWtSnap(hit)
          setWtDraft(function (previous) { return previous.length > 0 ? previous : (hit != null && hit.ok === true && text(hit.mainDir).length > 0 ? text(hit.mainDir) : '') })
          return undefined
        }
        callHost('git/wt-main', request()).then(function (data) {
          cfgWtMainCache[forRepo] = data
          if (alive !== true) return
          setWtSnap(data)
          const prefill = data != null && data.ok === true && text(data.mainDir).length > 0 ? text(data.mainDir) : ''
          setWtDraft(function (previous) { return previous.length > 0 ? previous : prefill })
        }, function (failure) {
          console.error('dsh-git-idea: could not read worktree main of ' + forRepo, failureText(failure))
          if (alive === true) setWtSnap({ ok: false, repo: forRepo, error: 'unavailable' })
        })
        return function () { alive = false }
      }, [sessionId, targetRepo, scope])

      /* 组头的 ⟳：只重发上面那次读。busy 期间禁用 —— 同一页可能正在写 .git/config，
         先让写动作把话（note/problem）说完。它自己也不碰那两条：note/problem 是写
         动作的位置，一次刷新不该把它们抹掉。宿主还是旧版时它会一直失败（10-state.js
         的 HOST_NOT_READY 重试耗尽原话，见 remoteHostOld），灰字说明行把出路讲清；
         哪天重启了 DSH 加载了新版宿主，点它就能把清单读出来。 */
      const remoteReload = function () {
        if (busy === true || remoteRefreshing === true) return
        setRemoteRefreshing(true)
        readRemotes(function (snap) {
          setRemoteSnap(snap)
          setRemoteRefreshing(false)
        })
      }

      const configOf = function (key) {
        const one = snap != null && snap.config != null ? snap.config[key] : null
        return one != null ? one : { local: '', global: '', effective: '', localOrigin: '', globalOrigin: '', effectiveOrigin: '' }
      }

      /* 写（或清）之后 Host 读回来的是新快照：照它重画。只重画摸过的那几格 —— 只动
         换行符不该把读者打到一半的名字弄没。 */
      const run = function (payload, said) {
        if (busy) return
        setBusy(true)
        setNote('')
        setProblem('')
        const body = request()
        if (payload != null) Object.assign(body, payload)
        const forRepo = targetBox.repo
        callHost('git/project-config-save', body).then(function (result) {
          setBusy(false)
          /* 编辑目标已经切走：这份答复属于上一个仓库，一个字节都不上屏 ——
             setSnap 会把新目标的读数顶掉（与 10-state.js 的 repoEpoch 同一个问题）。 */
          if (targetBox.repo !== forRepo) return
          if (result == null || result.ok !== true) {
            setProblem(commandDetail(result) || '保存失败')
            return
          }
          setSnap(result)
          const written = Array.isArray(result.written) ? result.written : []
          const unset = Array.isArray(result.unset) ? result.unset : []
          if (written.indexOf('user.name') >= 0 || unset.indexOf('user.name') >= 0) setName(text(result.config['user.name'].local))
          if (written.indexOf('user.email') >= 0 || unset.indexOf('user.email') >= 0) setEmail(text(result.config['user.email'].local))
          setNote(text(said).length > 0 ? said : '已写进 ' + text(result.repo) + ' 的 .git/config')
        }, function (failure) {
          setBusy(false)
          setProblem(failureText(failure))
        })
      }

      /* 全局配置 setPlugin 的同款：草稿即时、落盘有 400ms 去抖（20-prefs.js）。 */
      const setPlugin = function (key, value) {
        const next = Object.assign({}, plugin)
        next[key] = value
        savePluginConfig(next)
      }

      /* ── 「GitHub Actions」组（项目档）的草稿与保存 ──

         两格都按生效仓库（props.effective，appliedRepos 的同一个键口径）分键：
         ghRepos[workspace] = "owner/repo" 覆盖（看别的仓库的 Actions 用），
         ghWorkflows[workspace] = yaml 路径数组（页签里的过滤 chips，runs 按
         run.path 等值过滤）。草稿用 null 表示「还没动过」—— 框里显示配置里已存
         的那份；Blur/Enter 才落盘（setPlugin 有 400ms 去抖，这里只管别把没打完的
         字写进去）。形状的清洗归宿主（71-gh-http.js 的 normalizeGhRepos / 
         normalizeGhWorkflows），这里原样搬运 —— 非法的值下一轮配置读回时就被
         清掉了（「原样搬运、清洗归 Host」的项目铁律）。 */
      const ghWorkspace = effective
      const ghSaved = ghOverrideOfConfig(plugin, ghWorkspace)
      const [ghRepoDraft, setGhRepoDraft] = React.useState(null)
      const ghWorkflowsSaved = ghWorkflowsOfConfig(plugin, ghWorkspace)
      const [ghWfDraft, setGhWfDraft] = React.useState(null)
      const saveGhRepo = function () {
        const value = (ghRepoDraft != null ? ghRepoDraft : ghSaved).trim()
        if (value === ghSaved) return
        const map = plugin.ghRepos != null && typeof plugin.ghRepos === 'object' && !Array.isArray(plugin.ghRepos)
          ? Object.assign({}, plugin.ghRepos) : {}
        if (value.length === 0) delete map[ghWorkspace]
        else map[ghWorkspace] = value
        setPlugin('ghRepos', map)
      }
      const saveGhWorkflows = function () {
        const text = (ghWfDraft != null ? ghWfDraft : ghWorkflowsSaved.join(', '))
        const list = []
        const parts = text.split(/[\s,]+/)
        for (let i = 0; i < parts.length; i += 1) {
          const one = parts[i]
          if (ghIsStr(one) && one.length > 0 && list.indexOf(one) < 0) list.push(one)
        }
        const same = list.length === ghWorkflowsSaved.length && ghWorkflowsSaved.every(function (one, i) { return one === list[i] })
        if (same === true) return
        const map = plugin.ghWorkflows != null && typeof plugin.ghWorkflows === 'object' && !Array.isArray(plugin.ghWorkflows)
          ? Object.assign({}, plugin.ghWorkflows) : {}
        if (list.length === 0) delete map[ghWorkspace]
        else map[ghWorkspace] = list
        setPlugin('ghWorkflows', map)
      }

      /* 全局配置 GitIdentityGroup 的 source() 同款：值 + 它来自哪个文件。 */
      const source = function (value, origin) {
        const one = text(value)
        if (one.length === 0) return '没有配'
        const from = text(origin)
        return from.length === 0 ? one : (one + '（来自 ' + from + '）')
      }
      const globalPlaceholder = function (value) {
        const one = text(value)
        return one.length > 0 ? '留空 = 用全局（' + one + '）' : '留空 = 用全局（当前全局也未配置）'
      }

      const nameNow = configOf('user.name')
      const emailNow = configOf('user.email')
      const autocrlf = configOf('core.autocrlf')
      const safecrlf = configOf('core.safecrlf')
      const inside = snap != null && snap.insideRepo === true
      const nameMissing = inside && text(nameNow.effective).length === 0
      const emailMissing = inside && text(emailNow.effective).length === 0
      const identMissing = nameMissing || emailMissing
      /* 「清掉本项目覆盖」作用的那几个键：填过（local 有值）的才在列。 */
      const localKeys = []
      const ALL_KEYS = ['user.name', 'user.email', 'core.autocrlf', 'core.safecrlf']
      for (let i = 0; i < ALL_KEYS.length; i += 1) {
        if (text(configOf(ALL_KEYS[i]).local).length > 0) localKeys.push(ALL_KEYS[i])
      }
      const nameDraft = text(name).trim()
      const emailDraft = text(email).trim()

      /* 换行符那两行的通用画法：下拉第一项固定是「跟随全局」（括号里带全局当前值，
          没配就说没配），右边一句话答「此刻生效」。选中即写（或即清）—— 这两个键
          没有草稿可言，选错一次的成本由 git 自己的语义兜着，而清掉随时可回。 */
      const lineSelect = function (key, entry, choices, title) {
        const value = text(entry.local)
        const options = [h('option', {
          key: 'follow', value: '',
          title: '清掉本项目的 ' + key + '，用回全局那份（本来没配也算成功）',
        }, '跟随全局' + (text(entry.global).length > 0 ? '（全局当前：' + entry.global + '）' : '（全局未配置）'))]
        for (let i = 0; i < choices.length; i += 1) {
          options.push(h('option', { key: choices[i], value: choices[i] }, choices[i]))
        }
        return h('div', { className: 'dsh-git-set-row', key: key },
          h('span', { className: 'dsh-git-set-label' }, key),
          h('select', {
            className: 'dsh-git-set-select', value: value, title: title,
            disabled: busy || inside !== true,
            onChange: function (event) {
              const next = event.target.value
              if (next.length === 0) run({ unset: [key] }, '已清掉 ' + key + ' 的本项目覆盖，用回全局')
              else {
                const setPayload = {}
                setPayload[key] = next
                run({ set: setPayload }, '已把 ' + key + ' = ' + next + ' 写进' + (targetRepo.length > 0 ? ' ' + targetRepo : '本项目'))
              }
            },
          }, options),
          h('span', { className: 'dsh-git-set-hint' },
            '此刻生效：' + (text(entry.effective).length > 0
              ? entry.effective + '（来自 ' + (text(entry.effectiveOrigin).length > 0 ? entry.effectiveOrigin : '全局') + '）'
              : '未配置')))
      }

      /* ── 「远端」组 ──

         三个动作各是各的 payload（Host 一次只收一个：add / setUrl / remove）。成功
         答复带的是 Host 重新读出的远端表 —— 照它重画（读回来而不是回显输入，与身份
         /换行符两组同一条原则），提示行的地址也从表里取（git 此刻的答案，不是打进去
         的那串）；然后 props.onChanged() 把面板整体刷新一遍 —— 分支树的「远程」分组
         跟着变。 */
      const remoteInside = remoteSnap != null && remoteSnap.ok === true && remoteSnap.insideRepo === true
      const remotes = remoteSnap != null && remoteSnap.ok === true && Array.isArray(remoteSnap.remotes) ? remoteSnap.remotes : []
      const remoteUrlNow = function (result, name) {
        const list = result != null && Array.isArray(result.remotes) ? result.remotes : []
        for (let i = 0; i < list.length; i += 1) {
          if (list[i] != null && text(list[i].name) === name) return text(list[i].url)
        }
        return ''
      }
      const runRemote = function (payload, onOk) {
        if (busy) return
        setBusy(true)
        setNote('')
        setProblem('')
        const body = request()
        Object.assign(body, payload)
        const forRepo = targetBox.repo
        callHost('git/remotes-save', body).then(function (result) {
          setBusy(false)
          /* 同 run：目标切走后落地的旧答复不上屏，onChanged 也不再整面板刷 ——
             那次改动发生在别的仓库，与眼下正在看的没有关系。 */
          if (targetBox.repo !== forRepo) return
          if (result == null || result.ok !== true) {
            setProblem(commandDetail(result) || '远端操作失败')
            return
          }
          setRemoteSnap(result)
          setEditRemote(null)
          setEditUrl('')
          setArmRemote('')
          if (typeof onOk === 'function') onOk(result)
          if (typeof props.onChanged === 'function') props.onChanged()
        }, function (failure) {
          setBusy(false)
          setProblem(failureText(failure))
        })
      }
      const remoteAdd = function () {
        const wanted = { name: rName.trim(), url: rUrl.trim() }
        if (wanted.name.length === 0 || wanted.url.length === 0) return
        runRemote({ add: wanted }, function (result) {
          setRName('')
          setRUrl('')
          /* 可连续添加：框一清就能添下一个；提示行带上 git 记下的地址。 */
          const now = remoteUrlNow(result, wanted.name)
          setNote('已添加远端 ' + wanted.name + (now.length > 0 ? ' → ' + now : ''))
        })
      }
      const remoteSetUrl = function (name) {
        const wanted = editUrl.trim()
        if (name.length === 0 || wanted.length === 0) return
        runRemote({ setUrl: { name: name, url: wanted } }, function (result) {
          const now = remoteUrlNow(result, name)
          setNote('已把远端 ' + name + ' 的地址改为 ' + (now.length > 0 ? now : wanted))
        })
      }
      const remoteRemove = function (name) {
        if (name.length === 0) return
        runRemote({ remove: { name: name } }, function () {
          setNote('已删除远端 ' + name)
        })
      }
      const remoteEditStart = function (name, url) {
        setArmRemote('')
        setEditRemote(name)
        setEditUrl(url)
      }
      const remoteEditStop = function () {
        setEditRemote(null)
        setEditUrl('')
      }

      /* 远端每一行的画法：名字 + fetch 地址（push 不同才一并显示）。改地址是行内
         编辑（回车保存、Esc 退出，不弹层 —— 这一页没有弹层的先例）；删除两段式
         确认，第二次点才是 git remote remove（78-actions.js 删快捷命令同款 arm）。
         不是仓库时全部按钮禁用，说明行解释为什么。 */
      const remoteRows = []
      for (let i = 0; i < remotes.length; i += 1) {
        const one = remotes[i]
        const remoteName = one != null ? text(one.name) : ''
        if (remoteName.length === 0) continue
        const fetchUrl = one != null ? text(one.url) : ''
        const pushUrl = one != null ? text(one.pushUrl) : ''
        const editing = editRemote === remoteName
        remoteRows.push(h('div', { className: 'dsh-git-set-row', key: remoteName },
          h('span', { className: 'dsh-git-set-label', title: remoteName }, remoteName),
          editing
            ? h('input', {
                className: 'dsh-git-input dsh-git-set-input', autoFocus: true,
                placeholder: '新地址（URL）', value: editUrl, disabled: busy,
                onChange: function (event) { setEditUrl(event.target.value) },
                onKeyDown: function (event) {
                  if (event.key === 'Enter') remoteSetUrl(remoteName)
                  if (event.key === 'Escape') remoteEditStop()
                },
              })
            : h('span', { className: 'dsh-git-set-hint dsh-git-set-url', title: fetchUrl },
                fetchUrl.length > 0 ? fetchUrl + (pushUrl.length > 0 ? '（push：' + pushUrl + '）' : '') : '（没有地址）'),
          editing
            ? h('button', {
                key: 'save', type: 'button', className: 'dsh-git-btn dsh-git-primary',
                disabled: busy || editUrl.trim().length === 0,
                title: 'git remote set-url ' + remoteName + ' <地址>',
                onClick: function () { remoteSetUrl(remoteName) },
              }, '保存')
            : h('button', {
                key: 'edit', type: 'button', className: 'dsh-git-btn',
                disabled: busy || remoteInside !== true,
                title: '改这个远端的地址（git remote set-url）',
                onClick: function () { remoteEditStart(remoteName, fetchUrl) },
              }, '改地址'),
          editing
            ? h('button', {
                key: 'cancel', type: 'button', className: 'dsh-git-btn',
                disabled: busy,
                onClick: function () { remoteEditStop() },
              }, '取消')
            : (armRemote === remoteName
              ? h('button', {
                  key: 'del', type: 'button', className: 'dsh-git-btn dsh-git-danger',
                  disabled: busy || remoteInside !== true,
                  title: '再点一次确认删除（git remote remove ' + remoteName + '）',
                  onClick: function () { remoteRemove(remoteName) },
                }, '确认删除')
              : h('button', {
                  key: 'del', type: 'button', className: 'dsh-git-btn',
                  disabled: busy || remoteInside !== true,
                  title: '删除这个远端（git remote remove ' + remoteName + '）—— 删除前会先确认一次',
                  onClick: function () { remoteEditStop(); setArmRemote(remoteName) },
                }, '删除'))))
      }

      /* 宿主还没加载新版的那一种失败：git/remotes 这条路由在旧宿主进程里不存在，
         callHost 把 10-state.js HOST_NOT_READY 重试耗尽后的原话（is not registered
         原样带回）抛到这里 —— 它与这个仓库、与 git 都无关，甩原文只会把读者引去查
         仓库；照上面 insideRepo:false 那行灰字的说法讲出路（重启 DSH 加载新版宿主，
         回来点组头的 ⟳ 重读一次），不带错误原文。其余失败（git 真的失败了）照旧
         给原文。 */
      const remoteHostOld = remoteSnap != null && remoteSnap.ok !== true
        && text(remoteSnap.stderr).indexOf(HOST_NOT_READY) >= 0

      /* 组头的说明行：宿主旧版、读不出来、不是仓库、空表、正常，各说各的话。 */
      const remoteGroupHint = remoteSnap == null
        ? '正在读取…'
        : (remoteHostOld === true
          ? '远端管理要在重启 DSH、加载新版宿主之后才生效 —— 现在运行的宿主进程还是旧版，读不到远端清单；重启 DSH 后回到这里点组头的 ⟳ 重读一次'
          : (remoteSnap.ok !== true
            ? '远端列表没读出来：' + (text(remoteSnap.stderr).length > 0 ? text(remoteSnap.stderr) : 'git remote -v 失败')
            : (remoteInside !== true
              ? '这个会话的工作区还不是 Git 仓库 —— 远端加不了也改不了'
              : (remotes.length === 0
                ? '还没有配置任何远端 —— 添加一个之后，fetch / pull / push 与分支树的「远程」分组才有内容'
                : 'fetch / pull / push 推向谁、分支树「远程」分组里有什么，都跟着这份清单走；名字之外每个远端还各有 push 地址'))))

      /* 主目录组的保存与清除：git/wt-main-save 的答复就是最新一份 wt-main 读数 ——
          照它重画本组（读回来而不是回显输入，与身份/远端两组同一条原则），写回
          模块级缓存，再 props.onChanged() 让面板级那份 wtMain 读数重读（Host 侧
          已按 tag 失效 'wt-main'，重读必是新账）。错误话术走 repoSaveProblem
          （24-repos.js 同一份词）：把 ok:false 的答复折成它认得的 failure 形状。 */
      const wtSaveProblemOf = function (result, path) {
        const failure = new Error(commandDetail(result) || '保存失败')
        failure.reply = result
        return repoSaveProblem(failure, path)
      }
      const saveWtMain = function () {
        const dir = wtDraft.trim()
        if (dir.length === 0 || wtBusy === true) return
        setWtBusy(true)
        setWtNote('')
        setWtProblem('')
        const body = request()
        body.add = dir
        const forRepo = targetBox.repo
        callHost('git/wt-main-save', body).then(function (result) {
          setWtBusy(false)
          if (targetBox.repo !== forRepo) return
          if (result == null || result.ok !== true) {
            setWtProblem(wtSaveProblemOf(result, dir))
            return
          }
          cfgWtMainCache[forRepo] = result
          setWtSnap(result)
          setWtNote('已配置主目录（手动配置）：' + text(result.mainDir))
          if (typeof props.onChanged === 'function') props.onChanged()
        }, function (failure) {
          setWtBusy(false)
          setWtProblem(failureText(failure))
        })
      }
      const clearWtMain = function () {
        if (wtBusy === true) return
        setWtBusy(true)
        setWtNote('')
        setWtProblem('')
        const body = request()
        body.remove = true
        const forRepo = targetBox.repo
        callHost('git/wt-main-save', body).then(function (result) {
          setWtBusy(false)
          if (targetBox.repo !== forRepo) return
          if (result == null || result.ok !== true) {
            setWtProblem(wtSaveProblemOf(result, forRepo))
            return
          }
          cfgWtMainCache[forRepo] = result
          setWtSnap(result)
          setWtNote('已清除配置：主目录回到自动识别')
          if (typeof props.onChanged === 'function') props.onChanged()
        }, function (failure) {
          setWtBusy(false)
          setWtProblem(failureText(failure))
        })
      }

      /* ── 「worktree 主目录」下级组：编辑目标是链接工作区时才出现 ──

          与提交身份/换行符同列（配置页 scope-body 的左列，dsh-git-set-col），
          同样只作用于本页编辑目标。答复必须对上当前的 pick 才画（adoptTarget
          之后的一帧里 wtSnap 还是上一个仓库的，比不得）；kind 是 linked /
          broken-gitlink 之外的（普通仓库、bare、目录缺失……）整组安静 ——
          普通 repo 没有主目录可配。 */
      const wtSnapNow = wtSnap != null && wtSnap.ok === true && text(wtSnap.repo) === targetRepo ? wtSnap : null
      const wtKind = wtSnapNow != null ? text(wtSnapNow.kind) : ''
      const wtGroupOn = wtSnapNow != null && (wtKind === 'linked' || wtKind === 'broken-gitlink')
      const wtGroupTitle = (targetShortName.length > 0 ? 'worktree 主目录（' + targetShortName + '）' : 'worktree 主目录')
      const wtGroupHint = wtKind === 'linked'
        ? '这个仓库是链接工作区（.git 是链接文件，worktree 或子模块）：它自己没有版本库，读写的都是主仓库那头。主目录多半已自动找到；主仓库被删/搬走时，把新位置填在下面告诉面板。'
        : '这个仓库的 .git 是链接文件，但它指向的主仓库读不到（多半被删了或搬走了）—— 面板原来只能当它「不是仓库」。把主仓库的新位置填在下面，历史、变更、提交就都能照常用。'
      const wtMainDir = wtSnapNow != null ? text(wtSnapNow.mainDir) : ''
      const wtConfigured = wtSnapNow != null ? text(wtSnapNow.configured) : ''
      const wtMainOk = wtSnapNow != null && wtSnapNow.mainOk === true
      /* 来源小字三种来路各说各的话：config 来源按 mainVia 分「手动配置」与「自动
         记录（目录映射）」—— 后者是 Host 按映射命中自动写进配置的那条（65-worktree.js
         的 autoRecord），说成「手动配置」就是说谎；auto 来源维持原样，映射换算的
         仍说「目录映射找到」。 */
      const wtSourceWord = wtSnapNow == null ? '' : (wtSnapNow.mainSource === 'config'
        ? (wtSnapNow.mainVia === 'mapping' ? '自动记录（目录映射）' : '手动配置')
        : (wtSnapNow.mainMapped === true ? '目录映射找到' : '自动找到'))
      /* 映射真的换了前缀时命中的那条规则（host 65-worktree.js 的 mappedRule）：
         原样画一行 from → to —— 「主目录是怎么换算出来的」在这里对得上账。 */
      const wtMappedRule = wtSnapNow != null && wtSnapNow.mappedRule != null ? wtSnapNow.mappedRule : null
      const wtGroupNode = wtGroupOn !== true ? null : h('div', { className: 'dsh-git-wtmain' },
        h('div', { className: 'dsh-git-set-group' }, wtGroupTitle),
        h('div', { className: 'dsh-git-set-hint' }, wtGroupHint),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '主目录'),
          wtMainDir.length > 0
            ? h('span', { className: 'dsh-git-set-hint dsh-git-set-url', title: wtMainDir },
              wtMainDir + '（' + wtSourceWord + (wtMainOk ? '' : ' · 目录不在了') + '）')
            : h('span', { className: 'dsh-git-set-hint' }, '读不到：gitlink 配不上一个存在的目录（在下面配一个现存的目录即可）')),
        wtMappedRule != null
          ? h('div', { className: 'dsh-git-set-row' },
            h('span', { className: 'dsh-git-set-label' }, '命中规则'),
            h('span', { className: 'dsh-git-set-hint dsh-git-set-url', title: wtMappedRule.from + ' → ' + wtMappedRule.to },
              wtMappedRule.from + ' → ' + wtMappedRule.to))
          : null,
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '配置主目录'),
          h('input', {
            className: 'dsh-git-input dsh-git-set-input',
            placeholder: '主仓库目录的绝对路径',
            value: wtDraft,
            disabled: wtBusy === true,
            title: '存进插件配置（worktreeMains），换浏览器/换机器打开同一工作区还在',
            onChange: function (event) { setWtDraft(event.target.value); setWtNote('') },
            onKeyDown: function (event) { if (event.key === 'Enter') saveWtMain() },
          }),
          h('button', {
            type: 'button', className: 'dsh-git-btn dsh-git-primary',
            disabled: wtBusy === true || wtDraft.trim().length === 0,
            title: '把这个目录记成本页编辑目标的主仓库',
            onClick: saveWtMain,
          }, wtBusy === true ? '保存中…' : '保存'),
          wtConfigured.length > 0
            ? h('button', {
              type: 'button', className: 'dsh-git-btn',
              disabled: wtBusy === true,
              title: '删掉这条配置，主目录回到自动识别（git 与 gitlink 文本）',
              onClick: clearWtMain,
            }, '清除配置')
            : null,
          wtNote.length > 0 ? h('span', { className: 'dsh-git-set-hint' }, wtNote) : null),
        wtProblem.length > 0 ? h('div', { className: 'dsh-git-set-row dsh-git-error' }, wtProblem) : null)

      const rNameDraft = rName.trim()
      const rUrlDraft = rUrl.trim()

      const sessionHint = props.sessionAware === true
        ? '会话跑完那一刻自动做一次 ⟳ 级别的整棵树刷新：chip 的分支名/改动数、变更/历史页跟着更新，命令页若开着也重读 —— 刚被会话新建的文件只有全树读能看见，这正是它该刷的时机。'
        : '当前环境不支持会话状态监听（bridge 版没有会话状态的 props），这两条开关不起作用。'

      /* 全局那一档整个交给 79-globalconfig.js：项目这半的快照（身份/换行符/远端）
         与它的草稿状态都还留在这只组件里，切回来不必重读。 */
      if (scope === 'global') {
        return h('div', { className: 'dsh-git-set dsh-git-config' },
          scopeTabs,
          h(GitGlobalConfigPane, { key: 'global', sessionId: sessionId }))
      }

      return h('div', { className: 'dsh-git-set dsh-git-config' },
        scopeTabs,

        /* ── 会话完成（插件级）：setPlugin 写的是插件自己的配置，不跟本页编辑目标
           走 —— 留在「仓库」组外、放最前；自动推送提示里照实说「作用于生效仓库、
           不随本页正在编辑的仓库走」。 ── */
        h('div', { className: 'dsh-git-set-group' }, '会话完成'),
        h('div', { className: 'dsh-git-set-hint' }, sessionHint),

        h('div', { className: 'dsh-git-set-row' },
          h('label', { className: 'dsh-git-set-check' },
            h('input', {
              type: 'checkbox', checked: plugin.refreshOnComplete !== false,
              onChange: function (event) { setPlugin('refreshOnComplete', event.target.checked) },
            }),
            h('span', null, '会话完成时刷新 git 状态'))),

        h('div', { className: 'dsh-git-set-row' },
          h('label', { className: 'dsh-git-set-check' },
            h('input', {
              type: 'checkbox', checked: plugin.pushOnAllComplete === true,
              onChange: function (event) { setPlugin('pushOnAllComplete', event.target.checked) },
            }),
            h('span', null, '所有会话都完成时自动推送')),
          h('span', { className: 'dsh-git-set-hint' },
            '本页所有会话（含子代理会话）都停止运行且稳定 5 秒后，对当前生效仓库执行一次 push（等同顶栏 ↑；生效仓库是页首「仓库」列表里带 ● 的那行，不随本页正在编辑的仓库走）；只推「领先远端且没有未解决冲突」的分支，失败只记录不重试。')),

        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '最近一次自动推送'),
          h('span', { className: 'dsh-git-set-hint' },
            autoPushNote == null ? '还没有自动推送过'
              : (cmdClock(autoPushNote.time) + ' · ' + (autoPushNote.ok === true ? '成功' : '失败') + '：' + text(autoPushNote.detail)))),

        /* ── 分支会话历史（插件级，与「会话完成」并列）：开关与账都按工作区走，
            不随本页编辑目标走 —— 组件自己带着生效状态、当前分支提示词与收纳列表。 ── */
        h(GitBranchHistoryGroup, { key: 'branch-history', sessionId: sessionId }),

        /* ── 「仓库」一组：顶部挑本页编辑目标（受控单选，行为不动），受切换仓库影响
           的几组收在外框里做下级 —— 缩进 + 左侧竖线（46-css.js 的 dsh-git-set-scope
           / -scope-body），一眼读出「这几块属于上面选中的那个仓库」；点名目标短名的
           组头还是那三个（identGroupTitle / remoteGroupTitle / crlfGroupTitle），
           外框里另有条件出现的「worktree 主目录」和只读的「git 忽略项」，下级容器
           内部再分左右两列（见 scope-body 那条注释）。 ── */
        h('div', { className: 'dsh-git-set-scope' },
          h('div', { className: 'dsh-git-set-group' }, '仓库（这一页在编辑哪个仓库）'),
          h('div', { className: 'dsh-git-set-hint' },
            '收在本组内的提交身份、远端、换行符三个下级组（编辑目标是 worktree 链接工作区时，还会多出一个「worktree 主目录」组），读写的都是这里选中的仓库，默认是当前生效仓库（带 ● 的行）。单击行只换本页的编辑目标 —— 面板的生效仓库（历史、提交、推送用的那个）不跟着换，要换生效仓库去「历史」或「变更」页的仓库列表。会话工作区本身不是仓库时这组照常可用：把仓库、或嵌着仓库的目录用「＋ 添加目录」登记进来，就能直接配置它。最末的「git 忽略项」是只读扫描，跟这里的单选走 —— 只扫选中仓库的每个工作树。'),
          h(RepoSwitcher, {
            key: 'cfg-repos',
            sessionId: sessionId, pane: 'config', list: repoList, effective: effective,
            pick: targetRepo,
            onSingle: function (path) { pickRepo(path) },
            /* 「＋ 添加目录」与历史页是同一份持久清单、同一套报错话术（saveManualRepo /
               repoSaveProblem 都在 24-repos.js）；加成功的那一下顺手把新仓库选为本页
               目标 —— 读者加它就是要在它身上做配置。移除的正好是本页目标时退回
               生效仓库，别留在一条刚被移除的路径上。 */
            onAdd: function (path) {
              return saveManualRepo(sessionId, { add: path }).then(function (data) {
                adoptTarget(text(path))
                return data
              })
            },
            onRemove: function (path) {
              return saveManualRepo(sessionId, { remove: path }).then(function (data) {
                if (text(path) === targetRepo) adoptTarget('')
                return data
              })
            },
          }),

          /* scope-body 的内部从纵排放宽成左右两列（46-css.js 的 dsh-git-set-cols：
             grid + auto-fit/minmax，面板正文不够两列宽时自动叠回单列，不用 JS 量宽；
             竖线缩进还是这条规则自己的 border-left）。左列收「写进这个仓库的键」
             —— 提交身份、换行符，加链接工作区才有的「worktree 主目录」，行数
             固定、高度稳；右列收「从这个仓库读出来的清单」—— 远端表、git 忽略项
             扫描，条目跟着仓库长，伸长只往右列去。下面的下级组读写的都是这里
             选中的仓库。 */
          h('div', { className: 'dsh-git-set-scope-body dsh-git-set-cols' },
            /* 左列：写进仓库的键值表单。 */
            h('div', { className: 'dsh-git-set-col' },
              h('div', { className: 'dsh-git-set-group' }, identGroupTitle),
              h('div', { className: 'dsh-git-set-hint' },
                '这里只写 --local，全局那份不受影响。要改这台机器的那一份，切到上面的「全局配置 → 提交身份」—— 那边才选得到写进哪台机器。'),

              h('div', { className: 'dsh-git-set-row' },
                h('span', { className: 'dsh-git-set-label' }, '此刻生效'),
                h('span', { className: identMissing === true ? 'dsh-git-set-hint dsh-git-warn' : 'dsh-git-set-hint' },
                  snap == null ? '正在读取…'
                    : (inside !== true
                      ? '这个会话的工作区还不是 Git 仓库 —— 下面只能看全局那份'
                      : (identMissing === true
                        ? '还缺：' + (nameMissing === true ? '名字' : '') + (nameMissing === true && emailMissing === true ? '/' : '') + (emailMissing === true ? '邮箱' : '') + ' —— 提交会被 git 拒绝'
                        : (source(nameNow.effective, nameNow.effectiveOrigin) + ' · ' + source(emailNow.effective, emailNow.effectiveOrigin)))))),

              h('div', { className: 'dsh-git-set-row' },
                h('span', { className: 'dsh-git-set-label' }, '名字（user.name）'),
                h('input', {
                  className: 'dsh-git-input dsh-git-set-input',
                  placeholder: globalPlaceholder(nameNow.global),
                  value: name,
                  disabled: inside !== true,
                  onChange: function (event) { setName(event.target.value) },
                })),

              h('div', { className: 'dsh-git-set-row' },
                h('span', { className: 'dsh-git-set-label' }, '邮箱（user.email）'),
                h('input', {
                  className: 'dsh-git-input dsh-git-set-input',
                  placeholder: globalPlaceholder(emailNow.global),
                  value: email,
                  disabled: inside !== true,
                  onChange: function (event) { setEmail(event.target.value) },
                })),

              h('div', { className: 'dsh-git-set-row' },
                h('button', {
                  type: 'button', className: 'dsh-git-btn dsh-git-primary',
                  disabled: busy || inside !== true || (nameDraft.length === 0 && emailDraft.length === 0),
                  title: '把填了的键写进' + (targetRepo.length > 0 ? ' ' + targetRepo + ' ' : '本项目')
                    + '的 .git/config；空着的框一个字节都不写',
                  onClick: function () {
                    const setPayload = {}
                    if (nameDraft.length > 0) setPayload['user.name'] = nameDraft
                    if (emailDraft.length > 0) setPayload['user.email'] = emailDraft
                    /* 提示行点名落点：多仓库之后「本项目」不再只有一个候选，写到哪要说全。 */
                    run({ set: setPayload }, '已写进 ' + (targetRepo.length > 0 ? targetRepo : '本项目') + ' 的 .git/config')
                  },
                }, busy ? '写入中…' : '写入本项目'),
                h('button', {
                  type: 'button', className: 'dsh-git-btn',
                  disabled: busy || inside !== true || localKeys.length === 0,
                  title: '对填过的键执行 git config --local --unset（本来就没配也算成功）',
                  onClick: function () { run({ unset: localKeys }, '已清掉本项目覆盖，用回全局') },
                }, '清掉本项目覆盖，用回全局'),
                h('span', { className: 'dsh-git-set-hint' },
                  localKeys.length > 0 ? '本项目覆盖了：' + localKeys.join('、') : '本项目没有覆盖任何键')),

              h('div', { className: 'dsh-git-set-group' }, crlfGroupTitle),
              h('div', { className: 'dsh-git-set-hint' },
                '两条都是 git 的换行符配置，同样只写上面选中的仓库（--local）：autocrlf=true 检出转 CRLF、提交转回 LF，input 只在提交时转 LF，false 不转；safecrlf 是把关开关，换行转换不可逆（行尾抹过一遍还原不回去）时 true 让 git 拒绝、warn 只警告、false 不把关。改动立即写进该仓库的 .git/config；选「跟随全局」= 清掉该仓库的这条（不存在算成功）。'),

              lineSelect('core.autocrlf', autocrlf, ['true', 'false', 'input'], '检出时把 LF 转 CRLF、提交时转回 LF（input 只在提交时转 LF，false 什么都不转）'),
              lineSelect('core.safecrlf', safecrlf, ['true', 'false', 'warn'], '换行转换不可逆（会丢字）时的把关开关：true 让 git 拒绝这次操作、warn 只警告照做、false 不把关'),

              /* ── 推送被拒时的自动补救（PRD 4.3：与 ↑ 右键「自动补救方式 ›」同一份）──

                 值就是插件配置的 syncRemedy[仓库根路径]，一仓一份、换浏览器换机器都
                 还在；「跟随全局」= 删掉这一格，由「全局配置 → 远程同步」的 pullRebase
                 说了算。两处读写同一个键（78-actions.js 的 setRepoRemedy / repoRemedyOf），
                 所以右键里选完，这里立刻就是同一个答案。

                 刻意只是**一小行**（不另开一个组）：这个三选一是「换个拉法」那一类，
                 与上面的换行符两条同属「只写这个仓库的键」，再起一个组头只会让人以为
                 多了一块新东西。 */
              h('div', { className: 'dsh-git-set-row' },
                h('span', { className: 'dsh-git-set-label' }, '推送被拒时的自动补救'),
                h('select', {
                  className: 'dsh-git-set-select',
                  value: repoRemedyChoiceOf(targetRepo),
                  title: '合并拉取 = git pull（造合并提交）；变基拉取 = git pull --rebase（历史一条直线）；跟随全局 = 由「全局配置 → 远程同步」的 pullRebase 决定',
                  disabled: targetRepo.length === 0,
                  onChange: function (event) {
                    const mode = event.target.value === 'merge' || event.target.value === 'rebase' ? event.target.value : ''
                    setRepoRemedy(targetRepo, mode)
                    setNote(mode.length > 0
                      ? '这个仓库的自动补救方式：' + remedyLabelOf(mode)
                      : '这个仓库的自动补救方式：跟随全局设置（现在是' + remedyLabelOf(repoRemedyOf(targetRepo)) + '）')
                  },
                }, [
                  h('option', { key: 'global', value: '' },
                    '跟随全局（现在是' + remedyLabelOf(plugin.pullRebase === true ? 'rebase' : 'merge') + '）'),
                  h('option', { key: 'merge', value: 'merge' }, '合并拉取（git pull）'),
                  h('option', { key: 'rebase', value: 'rebase' }, '变基拉取（git pull --rebase）'),
                ])),
              h('div', { className: 'dsh-git-set-row dsh-git-set-hint' },
                '顶栏 ↑ 推送被远端拒绝（远端有你没有的提交）时，自动用哪种方式拉取后再推一次（只补救一轮）；'
                + '与 ↑ 右键「自动补救方式 ›」是同一份。认证、权限、钩子、网络不补救。'),

              /* 「worktree 主目录」：又一个下级组，编辑目标是链接工作区（worktree /
                 子模块）时才出现 —— wtGroupNode 自己认 kind，普通仓库/bare 整组不画。
                 原样整块挪进左列，与提交身份/换行符同列（46-css.js 里它的 flush
                 规则跟着换了 nesting）。 */
              wtGroupNode),

            /* 右列：读出来的清单，会伸长。 */
            h('div', { className: 'dsh-git-set-col' },
              /* 组头行：标题吃剩余宽度，⟳ 贴行尾。不管读数成没成、宿主新不新版它都在 ——
                 宿主旧版时它就是重启 DSH 之后的那把重试钥匙（remoteReload）；busy 或自己
                 在飞时禁用。画法用差异头部同款的图标键（.dsh-git-tool-ico，55-diff.js 的
                 diffIconButton 同一套类），这一页不新造按钮长相。 */
              h('div', { className: 'dsh-git-set-group dsh-git-set-group-row' },
                h('span', null, remoteGroupTitle),
                h('button', {
                  type: 'button', className: 'dsh-git-tool dsh-git-tool-ico',
                  disabled: busy || remoteRefreshing,
                  title: '重新读取远端清单（git remote -v，不进缓存）—— 宿主旧版时报错属预期，重启 DSH 后这里能把清单读出来',
                  onClick: function () { remoteReload() },
                }, '⟳')),
              h('div', { className: 'dsh-git-set-hint' }, remoteGroupHint),

              remoteRows,

              h('div', { className: 'dsh-git-set-row' },
                h('span', { className: 'dsh-git-set-label' }, '新远端'),
                h('input', {
                  className: 'dsh-git-input dsh-git-set-input',
                  placeholder: '名字（如 origin / upstream）',
                  value: rName,
                  disabled: busy || remoteInside !== true,
                  onChange: function (event) { setRName(event.target.value) },
                  onKeyDown: function (event) { if (event.key === 'Enter') remoteAdd() },
                }),
                h('input', {
                  className: 'dsh-git-input dsh-git-set-input',
                  placeholder: '地址（https://… 或 git@…）',
                  value: rUrl,
                  disabled: busy || remoteInside !== true,
                  onChange: function (event) { setRUrl(event.target.value) },
                  onKeyDown: function (event) { if (event.key === 'Enter') remoteAdd() },
                }),
                h('button', {
                  type: 'button', className: 'dsh-git-btn dsh-git-primary',
                  disabled: busy || remoteInside !== true || rNameDraft.length === 0 || rUrlDraft.length === 0,
                  title: 'git remote add <名字> <地址>；成功后框清空，可以接着添下一个',
                  onClick: function () { remoteAdd() },
                }, '添加远端'),
                h('span', { className: 'dsh-git-set-hint' }, '名字不能有空白；地址删除后就没了，git 不会替你记住。')),

              /* 「git 忽略项」：只读的下级组、跟本页编辑目标走 —— 只扫 targetRepo
                 这一个仓库（单选行）：扫完也只有它的结果，仓库那一层选择就地消失。
                 短名标签与切换器同源（cfgLabels），目标还没就位时递空清单、组内
                 自己说「还没有选中的仓库」。 */
              h(GitIgnoredScanGroup, {
                key: 'ignored-scan', sessionId: sessionId,
                repos: targetRepo.length > 0 ? [targetRepo] : [], labels: cfgLabels })))),

        /* ── 「GitHub Actions」组（插件级，键跟着生效仓库走）：ghRepos 覆盖与
           ghWorkflows 过滤清单。放在「仓库」组外框之后、页尾 —— 它的键是**生效
           仓库**（面板正在看的那个，带 ● 的行），与本页编辑目标（pick）是两回事，
           不收进外框；也不往身份组前面插（页面前半是身份/远端的既有输入顺序，
           gp49 按前两个 input 断言）。 */
        h('div', { className: 'dsh-git-set-group' },
          'GitHub Actions' + (targetShortName.length > 0 ? '（生效仓库 ' + targetShortName + '）' : '')),
        h('div', { className: 'dsh-git-set-hint' },
          '「Actions」页签读哪个仓库的运行记录：默认取 origin（要是 github.com）；在下面填 owner/repo（或整条 https / git@ / ssh:// 地址，面板记下的是 owner/repo 两段）就能看**别的**仓库的 Actions —— 配了覆盖的仓库不问 origin。留空 = 跟随 origin。'),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '仓库覆盖'),
          h('input', {
            className: 'dsh-git-input dsh-git-set-input',
            placeholder: 'owner/repo（如 mays-hi/dsh-git-idea）',
            value: ghRepoDraft != null ? ghRepoDraft : ghSaved,
            disabled: ghWorkspace.length === 0,
            onChange: function (event) { setGhRepoDraft(event.target.value) },
            onBlur: saveGhRepo,
            onKeyDown: function (event) { if (event.key === 'Enter') saveGhRepo() },
          }),
          ghSaved.length > 0 ? h('span', { className: 'dsh-git-set-hint' }, '已配覆盖：' + ghSaved) : null),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, '只看这些 workflow'),
          h('input', {
            className: 'dsh-git-input dsh-git-set-input',
            placeholder: ghWorkflowsSaved.length > 0 ? '逗号或空格分隔，留空 = 全部' : '.github/workflows/ci.yml, .github/workflows/release.yml',
            value: ghWfDraft != null ? ghWfDraft : ghWorkflowsSaved.join(', '),
            disabled: ghWorkspace.length === 0,
            title: '填 workflow 的 yaml 路径；页签顶部会按这份清单给过滤 chips，runs 按 run.path 等值过滤，不发额外请求',
            onChange: function (event) { setGhWfDraft(event.target.value) },
            onBlur: saveGhWorkflows,
            onKeyDown: function (event) { if (event.key === 'Enter') saveGhWorkflows() },
          })),
        h('div', { className: 'dsh-git-set-row' },
          h('span', { className: 'dsh-git-set-label' }, ''),
          h('span', { className: 'dsh-git-set-hint' },
            '按生效仓库分键保存（换浏览器一致）；清空即删除该键。授权（token）在全局配置档的「GitHub 授权」组里。')),

        note.length > 0 ? h('div', { className: 'dsh-git-set-row dsh-git-set-hint' }, note) : null,
        problem.length > 0 ? h('div', { className: 'dsh-git-set-row dsh-git-error' }, problem) : null)
    }

    function GitPanel(props) {
      const plugin = usePluginConfig()
      const prefs = useGitSettings()
      const sessionId = props.sessionId
      const switcher = useSwitchMode()
      const switching = useSwitchingTo()
      const [tab, setTab] = React.useState('log')
      /* Which repository this panel shows is not a panel setting: it is the
         session's workspace, and the Host resolves it from the session. The one
         exception is a path the reader picked on the setup page after the
         workspace turned out not to be a repository yet. */
      const [appliedRepo, setAppliedRepo] = React.useState(sessionRepo(sessionId))
      /* 这个会话的工作区，上一次读到的样子（如果还在记忆里）。DSH 换会话时这里会
         整个重挂，但"重挂"不等于"要重新测"——同一个工作区里换会话，Host 和全局读数
         拿到的本来就是同一份答案（见 10-state.js 的 rememberedPanel）。先把它铺上，
         挂载时那次读照旧发出，用答复确认或纠正。 */
      const [remembered] = React.useState(function () { return rememberedPanel(sessionId) })
      const [refs, setRefs] = React.useState(null)
      const [authors, setAuthors] = React.useState(null)
      const [graph, setGraph] = React.useState(null)
      const [detail, setDetail] = React.useState(null)
      /* ── 历史页右栏（CommitDetail）的窄屏折叠 ──
         narrowBody 量的是 .dsh-git-body 这块地（54-changes.js 的 useNarrowWidth，
         同一张槽表、同一个 560px 阈值：280 的详情栏 + 主列表至少还要留一列读得
         动的）；detailOpen 是读者的意愿 —— null＝没动过手时折叠与否跟 narrow 走
         （窄=折叠、宽=展开即现状），动过手以后 resize 只更新事实。与变更页提交栏
         的 commitOpen 互不干扰：两块地各量各的，两只开关各记各的。 */
      const narrowBody = useNarrowWidth('logbody')
      const [detailOpen, setDetailOpen] = React.useState(null)
      const [work, setWork] = React.useState(remembered === null ? null : remembered.status)
      /* The working tree, read separately from the repository's identity: on a
         Windows-mounted worktree that part alone costs seconds, and nothing on
         screen needs it before the frame is drawn. */
      const [status, setStatus] = React.useState(remembered === null ? null : remembered.status)
      const [maxCount, setMaxCount] = React.useState(PAGE_COMMITS)
      const [message, setMessage] = React.useState('')
      /* ── 提交信息草稿的账本（信息本体在 Host 的插件配置里，70-config.js 的 drafts）
         repo：这只输入框此刻属于哪个仓库（null = 还没有仓库落到它头上）；
         timer：挂着的防抖保存定时器；value：输入框此刻的内容镜像 —— 草稿读回来
         时要回答「框是不是空的」，而 that 回答不能靠闭包里的 message（effect 跑的
         那一刻拍下来的旧值，答复落地时早就过期了）。client 侧没有 useRef，沿 box
         模式（57-cmdlog.js 的 cmdLogBox、55-diff.js 的 rowBox 同款）。 */
      const [draftBox] = React.useState(function () { return { repo: null, timer: null, value: '' } })
      const [selected, setSelected] = React.useState(null)
      const [selectedKey, setSelectedKey] = React.useState(null)
      const [activeRef, setActiveRef] = React.useState('')
      const [allRefs, setAllRefs] = React.useState(false)
      const [searchDraft, setSearchDraft] = React.useState('')
      const [search, setSearch] = React.useState('')
      /* IDEA's two switches beside the log search: `.*` reads the text as a
         regular expression, `Cc` makes it case sensitive. Both are off by
         default, which is exactly the search this panel had before they
         existed — literal text, ignoring case. */
      const [regexSearch, setRegexSearch] = React.useState(false)
      const [caseSensitive, setCaseSensitive] = React.useState(false)
      const [author, setAuthor] = React.useState('')
      const [datePreset, setDatePreset] = React.useState('all')
      /* ── 「行：」提交信息显示行数（显示设置，不是筛选）──
         1 = 只显示 subject（与从前逐像素一致）；2/3/4/5/8/10 = 显示前 N 行；
         'all' = 完整提交信息。body 数据随图一起返回（64-history.js 的 format 末位
         %b），切档只重画、不重读；不进 filterCount、没有 ×、不动选中。与作者/
         时间同款的 useState，不做持久化。消费方：50-log.js 的 CommitList/CommitRow。 */
      const [msgLines, setMsgLines] = React.useState(1)
      const [pathDraft, setPathDraft] = React.useState('')
      const [pathFilter, setPathFilter] = React.useState('')
      /* ── 历史页「正在重新读取」的轻提示（搜索框右端的转圈 + 计数左边的字）──

         触发源只有一条：历史读的 effect（下面 `git/graph` 那一条）每发一次请求就
         记一笔。搜索回车、×清空、`.*`/`Cc`、作者/时间/路径/分支范围、加载更多、⟳
         都只是让那条 effect 的依赖变一次 —— 所以提示与「谁触发的」无关，也就不会
         漏掉任何一条路，更不用各写一套判定。

         **绝不清空列表**：提示是叠加的，旧列表原地留着（50-log.js 的「正在读取提交
         历史…」只在 graph==null 时说，翻不到这里），答复一到整份替换 —— 与从前一样。

         三道防线（防闪、防串、防卡死）：
         1. 防闪：LOG_BUSY_SHOW_MS 内回返就一次都不显示；显示过就至少挂
            LOG_BUSY_HOLD_MS（阈值含义见文件头的常量注释）。
         2. 防串（竞态）：每次读发一个 seq，只有「最新那一条」的答复能撤提示。连按
            回车/连续换词时旧请求晚归一律忽略（它连 setGraph 都过不了 alive 那道门）。
         3. 防卡死：在飞计数 inflight 每次开读 +1、每次结束（成功/失败/被顶替）−1，
            显示还要再判一次 inflight>0 —— 账漏结的最坏结果是「不显示」，不是「一直
            显示」；切页签/换仓库/卸载另有 logBusyReset 直接推进 seq 并拆定时器。

         状态只有这一份（logBusy）：两处呈现同源。null=没在显示；{searching}=在显示，
         searching 决定说「搜索中…」还是「读取中…」（以及搜索框那枚转圈的 title）。
         纯运行期 useState，不进 prefs / localStorage —— 它描述的是「此刻」，不是设置。 */
      const [logBusy, setLogBusy] = React.useState(null)
      /* 上面那套账的非渲染部分（序号、在飞数、两只定时器、上屏时刻）：client 侧没有
         useRef，沿 draftBox / pickAnchor / graphBox 同一个写法。 */
      const [logBusyBox] = React.useState(function () {
        return { seq: 0, done: 0, inflight: 0, shownAt: 0, showTimer: null, hideTimer: null }
      })
      const logBusyClearTimers = function () {
        const box = logBusyBox
        if (box.showTimer != null) { box.showTimer(); box.showTimer = null }
        if (box.hideTimer != null) { box.hideTimer(); box.hideTimer = null }
      }
      /* 上屏：seq 必须仍是最新那一条（并发读里旧的 showTimer 已被 start 拆掉，这道
         判据是兜底），且确实还有读在飞（防卡死的同一条理由）。 */
      const logBusyShow = function (seq, searching) {
        const box = logBusyBox
        box.showTimer = null
        if (seq !== box.seq || seq <= box.done || box.inflight <= 0) return
        box.shownAt = Date.now()
        setLogBusy({ searching: searching })
      }
      /* 一次历史读开始：发号、记在飞、起（或复用）提示。返回这一次的 seq。 */
      const logBusyStart = function (searching) {
        const box = logBusyBox
        box.seq += 1
        box.inflight += 1
        const seq = box.seq
        /* 上一次读留着一个待撤的定时器：新读接上了，这个「撤」当场作废 —— 屏上要是
           还亮着，显示器就连续着，不闪。 */
        if (box.hideTimer != null) { box.hideTimer(); box.hideTimer = null }
        if (box.shownAt !== 0) {
          /* 已经亮着：只换那句话（搜索中… / 读取中…），shownAt 不动 —— 最短显示窗口
             从「第一次上屏」算，不因为中途换了个词而重新计。 */
          setLogBusy({ searching: searching })
          return seq
        }
        if (box.showTimer != null) { box.showTimer(); box.showTimer = null }
        box.showTimer = timerOf().timeout(function () { logBusyShow(seq, searching) }, LOG_BUSY_SHOW_MS)
        return seq
      }
      /* 一次历史读结束（成功、失败、或答复迟到被顶替都走这一处）。 */
      const logBusyEnd = function (seq) {
        const box = logBusyBox
        box.inflight = box.inflight > 0 ? box.inflight - 1 : 0
        /* 旧请求：账照结（在飞数要减），屏上那枚一动不动 —— 它现在是新请求在管，
           不许被这个晚归的答复提前撤掉。 */
        if (seq !== box.seq) return
        box.done = seq
        if (box.showTimer != null) { box.showTimer(); box.showTimer = null }
        if (box.shownAt === 0) {
          /* 还没上过屏（LOG_BUSY_SHOW_MS 内就回来了）：直接确认没显示，一次都没闪过。 */
          setLogBusy(null)
          return
        }
        const held = Date.now() - box.shownAt
        const remaining = LOG_BUSY_HOLD_MS - held
        box.hideTimer = timerOf().timeout(function () {
          box.hideTimer = null
          box.shownAt = 0
          setLogBusy(null)
        }, remaining > 0 ? remaining : 0)
      }
      /* 复位（切页签离开历史页 / 换仓库 / 卸载）：seq 推进一位让所有在飞答复的结账都
         变成「旧答复」（不会再把提示点亮），两只定时器全拆，屏上立刻撤掉 —— 转圈不
         许跟着人跑到别的页面或别的仓库。 */
      const logBusyReset = function () {
        const box = logBusyBox
        logBusyClearTimers()
        box.seq += 1
        box.done = box.seq
        box.inflight = 0
        box.shownAt = 0
        setLogBusy(null)
      }
      /* 面板收起 / 换会话就是整块卸载：提示与它的两只定时器一起拆掉，迟到的答复
         也不会往已经不在的组件里 setState。 */
      React.useEffect(function () {
        return function () { logBusyReset() }
      }, [])
      const [collapsed, setCollapsed] = React.useState({})
      const [error, setError] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      /* ── 头部同步组（⟳⇣↓↑）各自的运行中标记 ──

         busy 是面板级的：一抬起来四个键一起 40% 透明、提交框/右键菜单/快捷命令全部
         锁死。同步组的一次点击只有那一个键在干活，不该连坐整个面板。

         ⇣ ↓ ↷ ↑ 四个键的「谁在跑」住在 78-actions.js 的共享层里（syncActionRunning
         + useSyncActionRunning）：chip 悬停卡片上的同一批按钮写的是同一份状态，所以
         卡片里按下的 pull 会让面板的 ↓ 跟着转、跟着禁用 —— 两处不会各说各话。
         ⟳ 不进那一份：它补的是「把屏上这份读重来一遍」，不是一条 git 动作，两个
         surface 也没有第二个 ⟳。 */
      const [syncRunning, setSyncRunning] = React.useState({})
      const syncActionRuns = useSyncActionRunning()
      const setSyncKey = function (key, on) {
        setSyncRunning(function (previous) {
          if (previous[key] === on) return previous
          const nextRun = Object.assign({}, previous)
          if (on) nextRun[key] = true
          else delete nextRun[key]
          return nextRun
        })
      }
      /* Shared with the chip and the switcher rather than local: a switch made
         from the hover card happens while this panel is hidden, and it must not
         come back to the foreground still showing the branch it used to be on. */
      const reloadAt = useDataVersion()
      const [size, setSize] = React.useState(panelSize)
      /* ── 历史页分栏（两道竖向分割线）：模块账 logSplit（10-state.js，按工作区上账）
         的组件面 —— signal 一响就重画；splitting 记着正在拖哪道（null = 没在拖），
         拖动中给 body 挂 dsh-git-splitting 禁选中。宽屏才有的东西：窄屏折叠形态
         一个都不渲染，CSS 变量也不挂（46-css.js 按变量算线位），折叠行为一字不改。 */
      const split = logSplitSignal.use()
      const [splitting, setSplitting] = React.useState(null)
      /* fetch 新分支高亮账（10-state.js）的订阅：信号一响就重画 —— 集合写入时
         分支行挂上 dsh-git-branch-new，清扫到点摘掉。账按仓库分格，面板只管听这一
         声铃（useBranchPrefs 同款裸订阅，返回值没人用）；读集合发生在 RefTree 渲染
         时（下面的 newBranchesOf）。 */
      useBranchHighlights()
      /* 锚点容器（输入区 overlay 槽位）量到的 {top, ceiling, vh}。null = 还没量过
         （首帧、或没有布局的环境），此时不钳制，维持 CSS 的 74vh / 记忆的 size.h。
         top 是锚点上沿（面板下沿就在它上面 8px）；ceiling 是真实上界（14-geometry.js
         的 clipCeiling：沿祖先量到的最近裁剪边界——会话滚动体的可见上沿——比视口
         上沿低，量不到时为 null，钳制按 0 处理，即 15ab5a3 的旧边界）。vh、top、
         ceiling 一起量、一起进变化判据：默认期望高度是 74% 个视口，只盯 top 的话
         纵向 resize 就漏掉了；只盯 top+vh 的话，滚动体自己的位移（页头伸缩、布局
         变化、滚动位置）也会漏。 */
      const [anchor, setAnchor] = React.useState(null)
      /* 这个挂载自己的面板节点。panelNode 是全局单值，同一页挂着多个会话时，别的
         会话一重画它就被指到别人的节点上；量锚点必须认自己这一块。 */
      const [nodeBox] = React.useState(function () { return { node: null } })
      const [armed, setArmed] = React.useState('')
      const [prompt, setPrompt] = React.useState(null)
      /* ── Ctrl+点击的多选提交 ──

         与单选（selected）独立并存：普通点击照旧单选+读详情，Ctrl/Cmd+点击把那一行
         挑进/移出这份集合；拣选/还原/标签/分支按钮仍作用于单选那条。存的是 hash 数组，
         顺序跟着图走（图重读后会按眼前的列表修剪一次）。 */
      const [multiSel, setMultiSel] = React.useState([])
      /* ── Shift+点击范围多选的锚点行 ──

         锚点 = 最近一次普通点击或 Ctrl 点击的那行；Shift 点击以它为起点扩一段，
         且不动锚点（可以连续扩）。挂箱不挂 state（pushBox.resolve 同一个先例）：
         pickCommit 是 memo 化提交行共用的 useCallback，锚点若进 state 就得进依赖，
         行级记忆全被打破 —— 箱子让回调永远读到最新的那一个，回调本身保持稳定。 */
      const [pickAnchor] = React.useState(function () { return { hash: null } })
      /* 渲染期现成的 graph.commits 交给箱子，Shift 扩选时回调读它（panelBox.status
         同一个写法）：回调不依赖 graph，重读历史不会重建任何一行的回调。 */
      const [graphBox] = React.useState(function () { return { commits: null } })
      /* ⚡（快捷命令）下拉的开合：null = 关着。 */
      const [menuOpen, setMenuOpen] = React.useState(null)
      /* ── 右键菜单（提交行 / 分支行共用）──

         ctxMenu 存 {kind, x, y, …}：kind='commit' 带 hash（动作目标就是右键那一条，
         与 Ctrl 多选无关）；kind='branch' 带名字、是否远程、属于哪个仓库。arm/force
         是分支删除的两段式确认（-d 被拒才给 -D），busy 是它在飞的那一下。 */
      const [ctxMenu, setCtxMenu] = React.useState(null)
      const [ctxArm, setCtxArm] = React.useState('')
      const [ctxForce, setCtxForce] = React.useState('')
      const [ctxBusy, setCtxBusy] = React.useState(false)
      /* ── 文件行的「重命名…」浮层（FileRenameBox）──
         null = 关着；非 null 是 { repo, path, bare, name, dir, untracked, x, y } ——
         右键那一行的仓库 / 相对路径 / 现在这个名字，外加菜单打开时的光标坐标（浮层
         贴着它弹，与右键菜单同一套定位）。名字的合法性判断在浮层里（宿主再守一次），
         这里只记住「要改哪一个」。 */
      const [fileRename, setFileRename] = React.useState(null)
      /* ── 行号右键菜单（55-diff.js 的 gutter）的视图级状态 ──

         blameOn：注解开关（同一屏两段差异、左右两栏共享一个开关）；blameData 是
         当前 diff 目标的 blame 读数（key 对不上就是过期，等下面那条 effect 重读）。
         fragOpen：「收起未更改的片段」的全局态 —— 默认收起（IDEA 同款），展开后
         DiffView 第一次按大上下文重读，此后收放只换画法。 */
      const [blameOn, setBlameOn] = React.useState(false)
      const [blameData, setBlameData] = React.useState(null)
      const [fragOpen, setFragOpen] = React.useState(false)
      /* 快捷命令的统一执行确认框（拿着哪条定义）与编辑器覆盖层（'new' 直接进编辑态、
         'list' 进列表态）。 */
      const [qcConfirm, setQcConfirm] = React.useState(null)
      const [qcEditor, setQcEditor] = React.useState(null)
      /* 绿色成功条（快捷命令的输出、删除分支的结果句）：和 error 同一个提示位，下一次
         操作开始时一起清掉 —— 提示位的规矩是一次只说一件事。 */
      const [okNote, setOkNote] = React.useState('')
      /* 下拉按钮的节点盒：「点外面关掉」要把触发按钮算在里面（见 78-actions.js
         的 useOutsideDismiss），否则点按钮会先被关一次、又被 click 开一次。 */
      const [quickBox] = React.useState(function () { return { node: null } })
      const [needsUpstream, setNeedsUpstream] = React.useState(false)
      /* pull 的上游选择层：null 是关着，非 null（{}）是开着 —— 开着时正文上面盖一层
         远端分支选择（RemotePickList，70-branchpicker.js）。点行 = runOp('git/pull',
         {setUpstream})，成功后 runOp 自己关掉它并写成功条。 */
      const [pullPick, setPullPick] = React.useState(null)
      /* 右键远程分支「签出」遇本地同名分支的二选一层：null 关着；非 null 是
         { name, repo, local } —— name 是完整远端名（origin/feat/x）、local 是去掉
         远端前缀的本地名、repo 是右键那一行自己的仓库（空串就随 ctxRun 落回生效
         仓库）。原先只报一句错误条把读者支去「本地」组，现在开着时正文上面盖一块
         确认框：直切本地分支，或用远端覆盖本地分支。 */
      const [remotePick, setRemotePick] = React.useState(null)
      /* 「修改跟踪分支」的选择层：null 关着；非 null 是 {name, repo} —— 右键的那个
         本地分支（HEAD 组与「本地」组的行都算，远程组的行没有这一项）。开着时正文
         上面盖一层远端分支选择（RemotePickList，70-branchpicker.js，与 pull 的上游
         选择同一块板子）：点行 = ctxSetUpstream 绑定，层里的「取消跟踪」走 unset。 */
      const [upstreamPick, setUpstreamPick] = React.useState(null)
      /* ── 推送确认弹窗（两段式推送的第一段；PushConfirmBox 渲染）──

         走两段式的推送（顶栏 ↑ 右键菜单与分支行右键推送子菜单里的「显示待推送
         列表」、右栏「推送并设为上游」）先开这个框列出将推的提交，点「推送」才发
         真正的 git/push；「直接推送 / 强制推送」不再过这道框（顶栏 ↑ 左键与分支行
         右键的子菜单直达）。null 关着；非 null 是 { branch, repo, setUpstream,
         note, preview, loading, running, error }：branch/repo 是要推的分支与它的
         仓库（空串 = 生效仓库的当前分支）；setUpstream 非 null = 这次推的是
         push -u（分支行右键 / 横幅在打开前就把远端挑好了，顶栏 ↑ 的菜单项要等预览
         答复才知道有没有上游）；note 是成功后上成功条的话（顶栏 ↑ 的菜单项与老路
         一致不上条）；preview / loading / running / error 是框自己的读与推。
         92-chip.js 的「所有会话完成自动推送」是后台自动化，不开这个框 ——
         两段式只管人点的推送。

         pushBox.resolve 挂着 openPushConfirm 那个 promise 的出口：顶栏 ↑ 菜单
         「显示待推送列表」的 runSync 链靠它在弹窗收起的那一刻熄灯 —— ↑ 的转圈
         因此跨满整个弹窗生命期（转着就点不动，顺手挡住了「弹窗开着再点一次」）；
         其余入口没人等这个 promise，接住丢掉即可。挂箱不挂 state：resolve 要在
         关闭动作的那一帧被找到，而不是跟着某次渲染走（panelBox.refreshDone
         同一个道理）。 */
      const [pushConfirm, setPushConfirm] = React.useState(null)
      /* 「编辑提交消息…」的对话框（reword）：null 关着；非 null 是 { hash, head,
         message, loaded, running, error } —— head 是菜单体检答复里那份 HEAD（reword
         的 expect），message 是 git/commit-messages 取回的原始消息（开框即预填，
         读回来前 loaded=false），error 说在框内。seed 比对与 pushConfirm 同款：
         关掉重开之后，迟到的答复不许盖到新框上。 */
      const [rewordBox, setRewordBox] = React.useState(null)
      /* 「合并提交… / 批量删除提交…」的确认框（作用于整个选区）：null 关着；非 null
         是 { mode: 'squash'|'drop', targets, base, expect, list, loading, message,
         error } —— targets 按图序（新→旧），base/expect 是 git/squash、git/drop
         要的区间起点与读图时 HEAD；list 是 commit-messages 取回的消息（squash 的
         合并消息从它预填）。 */
      const [selRewrite, setSelRewrite] = React.useState(null)
      const [pushBox] = React.useState(function () { return { resolve: null } })
      /* 弹窗自己的节点盒：「点外面关掉」要把框算在里面（useOutsideDismiss 的
         boxes），qc-box 的 ref 由 PushConfirmBox 的 boxRef 写进来。 */
      const [pushBoxDom] = React.useState(function () { return { node: null } })
      /* 弹窗的预览读：seed 一立（loading 且 preview 还空）就发 git/push-preview，
         答复按发出时的那份 state 记名落座 —— 函数式更新里对不上号的直接丢，读者
         已经关掉重开过一次的话，迟到的答复不许盖到新弹窗上。失败也折成 ok:false
         落在框内：覆盖层把外面那条错误条盖住了，框必须自己会说。上游缺失那次推送
         失败后的重读（pushConfirmRun 里把 preview 拍回 null）也走这一条。 */
      React.useEffect(function () {
        if (pushConfirm === null || pushConfirm.preview !== null || pushConfirm.loading !== true) return undefined
        const seed = pushConfirm
        const request = base(seed.repo)
        if (seed.branch.length > 0) request.branch = seed.branch
        let alive = true
        rpc('git/push-preview', request, '读不到推送预览').then(function (reply) {
          if (alive !== true) return
          setPushConfirm(function (previous) {
            if (previous !== seed) return previous
            return Object.assign({}, previous, { preview: reply, loading: false })
          })
        }, function (failure) {
          if (alive !== true) return
          const said = failureText(failure)
          setPushConfirm(function (previous) {
            if (previous !== seed) return previous
            return Object.assign({}, previous, { preview: { ok: false, stderr: said }, loading: false })
          })
        })
        return function () { alive = false }
      }, [pushConfirm])
      /* The file whose patch is on screen, and a counter the refresh button
         bumps. Null means the list the reader came from is on screen — the two
         lists that can open a diff (the changes tree, a commit's file list) both
         end in this one view, which is why it lives here and not in either. */
      const [diffTarget, setDiffTarget] = React.useState(null)
      const [diffAt, setDiffAt] = React.useState(0)
      /* ── 一页看全部差异（55b-diffall.js 的 DiffAllView）──

         与 diffTarget 同一个「占满正文的下钻」形状：变更页头部那枚「全部差异」把它
         立起来，左上角箭头放下去。diffTarget 非空时画的是单文件差异 —— 从这一页的
         组头点进一个文件就是那个顺序，所以两者的优先级是 diffTarget 先；从差异返回
         时把 diffTarget 清掉，这一页还在（读者回到组列表，而不是被弹回变更树）。 */
      const [allDiffOpen, setAllDiffOpen] = React.useState(false)
      /* 全部差异页自己的临时状态（哪些组折着、滚到哪了）：钻进单文件差异时那一页会
         卸载，状态放组件里会随卸载丢掉 —— 放进面板的这个盒里，返回时原样回来。不做
         浏览器持久化：一次速览的临时姿势，记住了下次进来反倒像「少了几个文件」。 */
      const [allDiffBox] = React.useState(function () { return { folded: {}, scrollTop: 0 } })
      /* ── blame 注解的读（git/blame，只读；记录由中央层记成「读取」）──

         开关开着、且当前 diff 目标还没有它自己的读数时发一次；key 对不上（换文件、
         换提交、换仓库）就重读，同一目标的读数留在手里 —— 开关的翻转让窄条显隐，
         不再动 git。key 由 kind|repo|path|ref 拼成，diffRepo 盖章（多仓库分组里
         点开的文件属于它自己那个仓库，与 git/diff 的 repo 参数同一语义）。 */
      React.useEffect(function () {
        if (blameOn !== true || diffTarget === null) return undefined
        const kind = text(diffTarget.kind)
        if (kind !== 'file' && kind !== 'commit' && kind !== 'range' && kind !== 'local') return undefined
        const repo = text(diffTarget.repo).length > 0 ? text(diffTarget.repo) : appliedRepo
        const key = kind + '|' + repo + '|' + text(diffTarget.path) + '|' + text(diffTarget.ref)
        if (blameData != null && blameData.key === key) return undefined
        let alive = true
        /* 注解版本跟着右栏走：file/local 两路右栏是工作区文件（local 的右栏是
           工作区那一版），commit 是该提交的 blob，range 是 base..head 的 head。 */
        const mode = kind === 'commit' ? 'commit' : (kind === 'range' ? 'range' : 'worktree')
        const payload = { sessionId: sessionId, mode: mode, path: text(diffTarget.path), repo: repo }
        if (mode !== 'worktree') payload.ref = text(diffTarget.ref)
        callHost('git/blame', payload).then(function (reply) {
          if (alive !== true) return
          setBlameData(reply != null && reply.ok === true
            ? { key: key, lines: Array.isArray(reply.lines) ? reply.lines : [] }
            : { key: key, lines: [], error: reply != null ? text(reply.stderr) : '' })
        }, function (failure) {
          if (alive !== true) return
          setBlameData({ key: key, lines: [], error: failureText(failure) })
        })
        return function () { alive = false }
      }, [blameOn, diffTarget, blameData])
      /* 三方合并冲突界面（59-merge.js）：与 diffTarget 同一个「占满正文的下钻」
         形状 —— 从变更页的冲突行进来，回去也是变更页。谁开着以最后点的那行为准，
         两把状态互斥（打开一个就清另一个），正文永远只有一块屏。 */
      const [mergeTarget, setMergeTarget] = React.useState(null)
      /* ── 命令页的读数（57-cmdlog.js 只管画）──

         null = 这个会话还没有任何读数：第一次生成发生在弹窗打开那一刻的后台预读里。
         读数里记着它属于哪个会话 —— 组件没重挂而 sessionId 变了的场合（防御；DSH
         换会话通常是整块重挂），旧列表不当作「已读」，也不当作「自己人」（合并时
         sessionId 对不上原样返回）。 */
      const [cmdLog, setCmdLog] = React.useState(null)
      /* 在飞的那次读取的序号：连续两次「重新读取」时，旧答复不许翻盘（和
         repoEpoch 是同一个问题，见 10-state.js）。opens 数面板打开过几次 —— 每次
         打开都算一次刷新时机，读数里记下自己是在第几次打开时发起的；open 只是
         「此刻开着吗」的备忘，面板藏起来时放掉，下次再开 opens 才会加一。 */
      const [cmdLogBox] = React.useState(function () { return { seq: 0, opens: 0, open: false, workspace: '' } })
      /* 合并后的长度上限：两次读之间命令再多，列表也不无限长 —— 与 Host 侧一页的
         量级（limit 500）比留足了余量，截掉的只是排序后最旧的尾巴。读的答复与
         liveBus 的推送走同一条合并路（57-cmdlog.js 的 cmdlogMergeRows）。 */
      const CMDLOG_LIVE_MAX = 600
      /* Which collapsed untracked directories are open, and what is inside the
         ones that have been read. Keyed by the directory's path; the read happens
         on the click that opens one, never for the whole tree up front. */
      const [untrackedOpen, setUntrackedOpen] = React.useState({})
      const [untrackedFiles, setUntrackedFiles] = React.useState({})
      /* ── 变更树的勾选 = 选中（纯前端状态，不发任何 git 命令）──

         勾选框不再表示「在不在索引里」—— 它只标记「批量操作的目标」：勾上的行是
         「添加」按钮与提交按钮要动的对象，取消勾选只是取消标记。真正的暂存只发生在
         四个显式入口：各组工具条的「添加」、右键菜单「暂存」、「全部暂存」、以及
         提交按钮对勾选中尚未暂存路径的自动 add（git/commit 的 input.paths）。

         账本按路径记（与 collapsed / untrackedOpen 同一套前缀规矩：生效仓库的键不带
         前缀，多仓库分组的键带 仓库+\u001f 前缀），git status 刷新后按路径保留 ——
         条目从树里消失的路径渲染时自然过滤，路径回来勾选还在。放面板这一层而不是
         ChangesPane 里，有两个硬理由：开差异时 ChangesPane 整个卸载（body 二选一），
         state 跟着蒸发；差异头部的勾选框（55-diff.js）要读写同一份账。 */
      const [checked, setChecked] = React.useState({})
      /* ── the working tree, read by pathspec ──

         `git status` stats every tracked file and walks every untracked
         directory. Measured on this reader's repository (a Windows-mounted
         worktree): 7.4s for the whole tree, 13.6s cold, 13.0s with
         `--untracked-files=all` — and **0.5s** for the same command asked about
         the 36 paths the changes tree was showing. They are the same answer for
         everything that is on screen.

         So the whole tree is read on its own clock (opening a repository the
         plugin has not read yet, the refresh button, and once every fullReadGapMs
         while the changes tab is on screen), and everything the reader does
         between those — a tick, an edit to a file that is already listed, a stage,
         a commit — is confirmed by a read of the paths involved. A file that was
         clean and is now modified is the one thing a pathspec read cannot see; the
         whole-tree read is what catches it, which is why it still happens on a
         clock.

         The snapshot, the cost of the last whole-tree read and whether the next
         read has to be a whole one live in one object rather than in the state
         alone: an effect keeps the render it was created in, so a callback
         registered once would otherwise read a stale `status` for as long as its
         dependencies do not move. */
      const [panelBox] = React.useState(function () {
        return {
          status: remembered === null ? null : remembered.status,
          /* 记忆里那份先当屏上的快照用，挂载时的那次全树读照旧发出：要么命中 Host 的
             按仓库缓存（同一个工作区，几毫秒），要么给出真正的新答案。 */
          needFull: remembered !== null,
          repo: '',
          costMs: remembered === null ? 0 : remembered.costMs,
          lastFull: false,
          mutations: Promise.resolve(),
          /* 同步组（⇣↓↑）自己的串行链，画法同 mutations：键进了这条链的动作一个跑完
             再轮下一个，链不因失败中毒。⟳ 是纯读触发，不进这条链。 */
          syncs: Promise.resolve(),
          /* ⟳ 点击时挂上的一次性完成回调（见 refresh / settleRefresh）：那一次重读
             真正落地（或读失败）时由 loadWork 调掉并摘下 —— 时钟驱动的自动重读
             不挂也不调，所以那条路点不亮按钮。挂箱不挂 state：回调要在读落地的那
             一帧被找到，而不是跟着某次渲染走。 */
          refreshDone: null,
        }
      })
      panelBox.status = status
      /* Shift 扩选的回调从箱子里读图（见 graphBox 的注释）。 */
      graphBox.commits = graph != null && graph.ok === true && Array.isArray(graph.commits) ? graph.commits : null
      /* 一次全树读占住整条通道多久 —— 下一次该隔多久再量一遍由它决定（fullReadGapMs）。
         进 state 的原因只有一个：间隔变了要把那个时钟重新起一遍。记忆里那份带着上次
         实测的代价，第一帧就把时钟的间隔定对。 */
      const [treeCost, setTreeCost] = React.useState(remembered === null ? 0 : remembered.costMs)

      /* work is the only truth about whether this path is a usable repository.
         Everything that reads refs, history or the index is gated on it, so a
         non-repository shows one purposeful setup page instead of three panes
         that each report a different flavour of failure. */
      const repoOk = work != null && work.ok === true
      const needsSetup = work != null && work.ok !== true

      /* 读数按答复里的仓库记，不是按这次请求写的那个：请求里常常只有会话 id（Host 才知道
         这个会话的工作区在哪）。收窄与否也是按这个路径记的。 */
      const treeKey = function (status, fallback) {
        const resolved = status != null ? text(status.repo) : ''
        return resolved.length > 0 ? resolved : fallback
      }

      const base = function (repo) {
        const request = { sessionId: sessionId }
        if (repo.length > 0) request.repo = repo
        return request
      }

      /* ⟳ 的运行中怎么熄灯：refresh() 把一次性回调挂在箱上，loadWork 里每一条会终止
         的路都来调它 —— 全树读正常落地、答复被 epoch 作废、读到「不是仓库」、读失败，
         全都算落地。调一次就摘：早熄一帧只是少转半圈，长转不熄才是事故。 */
      const settleRefresh = function () {
        const done = panelBox.refreshDone
        if (done == null) return
        panelBox.refreshDone = null
        done()
      }

      /* ── 一次身份读，两个发起者：同一拍里只问一次 ──

         `git/panel quick` 的两个发起者是 loadWork（换仓库 / 切页签 / 一次 bump 之后的
         常规读路）和下面「面板成为屏上的那块面」那段（重开面板时的 flush + 补读）。
         重开面板时两条 effect 在同一个提交里跑：前者因为 freshAt 变了、后者因为
         props.active 变了。同一拍两问同一件事，答案还一样 —— 真机上每开一次变更页就
         多一次 0.1–0.4s 的往返（经代理时更贵）。

         合并只吃「多余的那一份」，顺序口径一点不动：答复仍然是**先**到的身份、整树读
         仍然由调用方在它落地之后自己发（loadWork 的 then 里那一句），所以「先身份后整
         树」照旧，整树读该怎么延后就怎么延后。

         ── 只合并**在飞**的那一条，不缓存落地的答复 ──

         落地答复不进复用池，理由是两次实测踩到的坑：它可能是某次 flush **之前**算出来
         的，而复用它就等于把 flush 要修掉的旧账原样留下 ——
           · 重开面板那一拍（openBox 先发 flush）若复用上一次开面板的旧答复，身份校正
             等于没做；
           · 会话完成那一刷（92-chip.js：git/flush + bump）若复用 1 秒前的答复，↑ 的
             待推送数就停在旧值 —— gp52 的「完成刷新」当场红给你看。
         所以 fresh（前面刚 flush 过的请求，openBox 那条）一条都不复用；普通读路也只
         等**同一拍里在飞**的那条（key 与 epoch 都对得上），它一定发出在这条请求的
         前一刻、比重新发一次只新不旧。 */
      const [identBox] = React.useState(function () {
        return { pending: null, pendingKey: '', pendingEpoch: -1 }
      })
      const readIdentity = function (request, fresh) {
        const wanted = fresh === true
        const key = request.repo === undefined ? '\u0000' + sessionId : request.repo
        const epoch = repoEpoch(request.repo === undefined ? '' : request.repo, sessionId)
        /* 常规读路（loadWork）：同一拍里已经有这条仓库、这个 epoch 的身份读在飞 ——
           等它，不再发一份。 */
        if (wanted !== true && identBox.pending != null
          && identBox.pendingKey === key && identBox.pendingEpoch === epoch) {
          return identBox.pending
        }
        const asked = callHost('git/panel', Object.assign({ quick: true }, request))
        /* 登记与清账挂在这条链上，答复原样（失败也原样）交回调用方：这里只管「谁在
           飞」，不替调用方决定一次失败该不该说 —— 各自的失败口径不动。 */
        const settled = asked.then(function (data) {
          if (identBox.pending === settled) identBox.pending = null
          return data
        }, function (failure) {
          if (identBox.pending === settled) identBox.pending = null
          throw failure
        })
        identBox.pending = settled
        identBox.pendingKey = key
        identBox.pendingEpoch = epoch
        return settled
      }

      /* Identity first, working tree after. The identity answer is what decides
         whether this path is a repository at all, so waiting for `git status`
         before drawing anything made every switch to an unused workspace feel
         like the panel had hung. `paths` names the paths a partial read is
         about; null asks for the whole working tree. */
      const loadWork = function (repo, paths) {
        const request = base(repo)
        const asked = request.repo === undefined ? '' : request.repo
        const epoch = repoEpoch(asked, sessionId)
        readIdentity(request, false).then(function (data) {
          /* A mutation since this read started makes the answer describe the
             repository before it — see repoEpoch. */
          if (epoch !== repoEpoch(asked, sessionId)) { settleRefresh(); return }
          setWork(data)
          if (data == null || data.ok !== true) { settleRefresh(); setStatus(null); return }
          const full = paths == null || paths.length === 0
          const work = Object.assign({}, request)
          if (!full) work.paths = paths
          const started = Date.now()
          /* 全树那一次在飞的时候，全局那份读数就是「还没核对过」：chip 这时说的是
             「正在核对」，而不是继续报一个它没验证过的数字。 */
          /* 读数按**答复里的仓库**记，不是按这次请求写的那个：请求里常常只有会话 id
             （Host 才知道这个会话的工作区在哪），而读数要能被 chip 按路径查到。 */
          const resolved = text(data.repo).length > 0 ? text(data.repo) : asked
          const finished = treeCountReadStart(resolved)
          callHost('git/panel', work).then(function (reply) {
            finished()
            /* ⟳ 的熄灯点放在 finished() 后面、早退判断前面：这一次读不管算不算数
               （epoch 作废、仓库切走）都算落地，别让按钮替一次作废的读长转。 */
            settleRefresh()
            /* A read that came back after the path changed is not this path's
               answer; the effect below will load the new one anyway. */
            if (asked !== appliedRepo && asked.length > 0) return
            if (epoch !== repoEpoch(asked, sessionId)) return
            panelBox.lastFull = full
            /* 只问几条路径的那种读有多贵：贵到一定程度就说明父目录扫进了大树，这个仓库
               从此收窄（见 pathsOfInterest）。 */
            if (full !== true) pathsReadSpent(resolved, Math.round(Date.now() - started))
            /* 浅克隆与否（⇣ 右键菜单那两项靠它置灰）：两条读路都带这个字段
               （Host 把它塞在面板自己那条脚本里，见 62-panel.js 的
               PANEL_SHALLOW_PREFIX），所以路径读也顺手刷新它 —— 答复里没带
               （老版本 Host、读不动 git）就保持旧值。 */
            if (reply != null) setRepoShallow(resolved, reply.shallow)
            if (full) {
              /* 全树那一次花了多久，读数记下来。 */
              const cost = Math.round(Date.now() - started)
              panelBox.needFull = false
              panelBox.costMs = cost
              setTreeCost(cost)
              setStatus(reply != null && reply.ok === true ? reply : null)
              return
            }
            /* A partial answer says nothing about the rest of the tree: it is
               folded into the snapshot on screen, never put in its place. */
            setStatus(function (previous) { return mergePanelStatus(previous, reply) })
          }).catch(function () { finished(); settleRefresh(); setStatus(null) })
        }).catch(function (failure) {
          setError(failureText(failure))
          settleRefresh()
        })
      }

      /* 快照能站多久。便宜的签名和路径读合起来覆盖了「已经显示着的那些路径」，它们
         看不见的只有一件事：**本来干净、刚刚被改**的文件（或者一个干净目录里新出现的
         文件）。那一次全树读在这台机器上是 5–8s，而且占住整条通道，所以它挂在时钟上，
         而且间隔按上一次实测的代价来定（fullReadGapMs：至少 30s，最多 5 分钟）。 */
      /* 量完就写进全局那一份读数（见 10-state.js）：面板是唯一既读全树、又读屏上那些
         路径的地方，chip 上那个数字就来自这里 —— 两块屏幕于是不会各说各话。乐观的
         tick（点击就地改的那份快照）也走这里，所以 chip 上的数字跟着手指走。 */
      React.useEffect(function () {
        if (status == null || status.ok !== true) return
        /* 按答复里的仓库记：没应用过路径时请求里只有会话 id，而这份读数要能被 chip
           按它查到的那个路径找到（Host 在答复里把会话的工作区解析成了路径）。 */
        publishTreeRead(treeKey(status, appliedRepo), status, panelBox.lastFull === true, panelBox.costMs)
      }, [status, appliedRepo])

      /* Whether this read may be about the paths on screen instead of the whole
         tree: whenever there is a snapshot to fold it into. */
      const readChanges = function () {
        const snapshot = panelBox.status
        /* 屏上有快照，问的就是屏上那些路径（0.2s）；换仓库、或明确要求整棵树时才重读
           全部。一次「提交」之后的读因此也是 0.3s，而不是 8–10s。 */
        const whole = panelBox.needFull === true || snapshot == null || snapshot.ok !== true
        loadWork(appliedRepo, whole ? null : pathsOfInterest(snapshot, treeKey(snapshot, appliedRepo)))
      }

      /* Read the whole tree again, now. The flush is what makes it a read rather
         than a repaint of the Host's cache; the refresh button and the clock both
         go through here. */
      const reloadChanges = function () {
        panelBox.needFull = true
        callHost('git/flush', base(appliedRepo)).then(bump, bump)
      }

      /* ── 面板成为屏上的那块面时，↑ 的数不许是 Host 缓存里的旧答案 ──

         读缓存在 Host 手里从不过期（60-reads.js），新鲜度全靠有人先 flush：轮询的
         签名（30-watch.js）、会话完成那一刷（92-chip.js）、⟳，都是「先 flush 再读」。
         但三条路都会断 —— 轮询要时钟（无 timer 服务的前端组合里整条不存在）、完成的
         一刷页面藏着时记成欠账要等回可见、⟳ 要人点。真机的现场就是：agent 连提十来
         个提交，面板关了再开，↑ 上的待推送数还停在几个提交之前 —— 因为重开重发的
         身份读命中了那份没人 flush 过的缓存。
         所以「面板变成屏上的那块面」本身就是一次 flush 时机：只作废身份与分支两格
         （tags，几十微秒），再补一次 0.1–0.4s 的身份读把 work.ahead 校正回来。图、
         作者、refs、整树读的缓存一格不动 —— 重开面板照旧接近零成本，只有那个必须
         新鲜的数字重新问了一遍。开着的期间切仓库也算一次「成为」（新仓库同名格
         同样作废）；在飞期间的一次变更（repoEpoch）照旧让迟到的答复作废。
         ── 与 loadWork 合成一次 ——
         这一拍里 loadWork 也会发一条自己的身份读（freshAt 变了，见上面那个 effect），
         两条原本是两次同样的往返。现在这条先发（effect 声明在 loadWork 那条之前），
         loadWork 那条经 readIdentity(request, false) 直接等在飞的那一份 —— 于是只剩
         一次往返。反方向不行：这条要的是 flush 之后的新账，复用任何更早发出的答复都
         等于没 flush（见 readIdentity 那段注释）。 */
      const [openBox] = React.useState(function () { return { flushedFor: null } })
      React.useEffect(function () {
        if (props.active !== true) { openBox.flushedFor = null; return undefined }
        const request = base(appliedRepo)
        const key = request.repo === undefined ? '\u0000' + sessionId : request.repo
        if (openBox.flushedFor === key) return undefined
        openBox.flushedFor = key
        const asked = request.repo === undefined ? '' : request.repo
        const epoch = repoEpoch(asked, sessionId)
        callHost('git/flush', Object.assign({ tags: ['panel-ident', 'branches'] }, request)).catch(function () {})
        readIdentity(request, true).then(function (data) {
          if (data == null || data.ok !== true) return
          if (epoch !== repoEpoch(asked, sessionId)) return
          setWork(data)
        }, function () {})
        return undefined
      }, [props.active, appliedRepo, sessionId])

      const resetFilters = function () {
        setActiveRef('')
        setAllRefs(false)
        setSearch('')
        setSearchDraft('')
        setRegexSearch(false)
        setCaseSensitive(false)
        setAuthor('')
        setDatePreset('all')
        setPathDraft('')
        setPathFilter('')
      }

      /* viaAdoption：收养路径（后端账落地那一面的 effect）专用。账是 adoptHostRepo
         刚从后端搬来的，内存、快速通道、后端三处已经一致，再走 rememberRepo 只会
         多发一次同值 save —— 与「收养不回写后端」的规矩（10-state.js adoptHostRepo
         那段注释）对着干。这里只做面板这侧的整套重置与换仓。 */
      const applyRepo = function (next, viaAdoption) {
        if (viaAdoption !== true) rememberRepo(sessionId, next)
        setAppliedRepo(next)
        setStatus(null)
        panelBox.status = null
        panelBox.needFull = true
        panelBox.repo = ''
        setMaxCount(PAGE_COMMITS)
        /* 换仓库：屏上那枚「正在读取」说的是上一个仓库的读，跟着那次读一起作废
           （接着那一次新读会自己重新起算，见 logBusyStart）。 */
        logBusyReset()
        resetFilters()
        setSelected(null)
        setSelectedKey(null)
        setDetail(null)
        setDiffTarget(null)
        setMergeTarget(null)
        /* 多选、下拉、覆盖层都是「对着眼前这份列表」的状态：仓库一换全部作废。 */
        setMultiSel([])
        setMenuOpen(null)
        setCtxMenu(null)
        setQcConfirm(null)
        setQcEditor(null)
        setPullPick(null)
        setRewordBox(null)
        setSelRewrite(null)
        setOkNote('')
        setUntrackedOpen({})
        setUntrackedFiles({})
        /* 生效仓库一换，「这一批改动」就是另一批了：全部差异页没有理由留着。 */
        setAllDiffOpen(false)
      }

      /* 生效仓库的后端账落地（10-state.js 的 adoptHostRepo 发的 applied 信号）：
         本页还没亲手点过仓库时，面板跟着换到后端记的那个 —— 等价于「带着上次的选择
         打开面板」，所以走 applyRepo 整套重置，与单击同一套路径；只有「记」那一步
         省掉（viaAdoption）—— 账本来就是从后端来的，回写一次同值纯属冗余。本页亲手
         点过（liveRepoChosen）或已一致时一个字节不动。 */
      const appliedVersion = useRepoApplied()
      React.useEffect(function () {
        const next = sessionRepo(sessionId)
        if (next.length === 0 || next === appliedRepo) return
        if (appliedRepo.length > 0 && liveRepoChosen(sessionId) === true) return
        applyRepo(next, true)
      }, [appliedVersion, sessionId, appliedRepo])

      const bump = bumpData

      /* ── 多仓库（24-repos.js）：这个工作区里的仓库清单，和两块侧栏各自的选择 ──

         清单在面板首帧**之后**异步落地：ensureWorkspaceRepos 只发起，落地靠 signal
         让正在渲染的树重画 —— 首帧一个字节都不为它等。生效仓库（effectiveRepo）永远
         只跟仓库行的单击走：多选和「全部」是所在那一栏的显示方式，历史、chip、提交、
         推送继续用 effectiveRepo，这是有意的设计 —— 把几个仓库的提交历史并进同一张
         图，排序、分页和筛选都得重新发明，而读者要找的那一个提交只会在一个仓库里。 */
      useRepoList()
      useRepoViews()
      /* 多选的变更分组，每组的快照来自全局那份工作区读数（10-state.js）：读数动了
         的 signal 这里也得听，否则 chip 那边量完，分组里的数字不跟着动。 */
      useTreeVersion()
      const repoList = repoListForSession(sessionId)
      const effectiveRepo = appliedRepo.length > 0 ? appliedRepo : (repoOk ? text(work.repo) : '')
      /* 命令页首帧垫底账的键：这个会话自己的工作区路径（与宿主 76-cmdlog.js 的归位
         口径同一个 sessionWorkdir）。仓库清单还没落地时用 63c 里那条极小的
         「会话 → 工作区」指针先找到同一个工作区那一格 —— 指针不承载记录数据，记录
         永远按工作区路径存；等仓库清单答复到了，以 workspaceOf 的权威值为准。 */
      const cmdLogWorkspace = workspaceOf(sessionId)
      const cmdLogCacheWorkspace = cmdLogWorkspace.length > 0 ? cmdLogWorkspace : cmdlogHintGet(sessionId)
      const shownRepos = reposShown(repoList, effectiveRepo)
      const logSel = repoSelection(sessionId, 'log')
      const changeSel = repoSelection(sessionId, 'changes')
      const logSelKey = logSel.join('\u0000')
      const changeSelKey = changeSel.join('\u0000')

      /* ── 提交信息草稿：按生效仓库存在 Host 的插件配置里 ──

         提交信息过去只活在浏览器的内存里，提交成功那一刻就被清空 —— 换个浏览器、
         换台机器打开同一个工作区，写到一半的那条信息就没了。现在它按生效仓库的根
         路径一仓一份存进 Host（git/draft-read / git/draft-save，70-config.js 的
         drafts），打开面板、切仓库时读回来，输入停手约一秒自动存。两个数与两条
         纪律：

           · DRAFT_LEN_MAX 与 Host 的上限同款（4000）：Host 是最后一道关卡，但
             客户端先把超长的截掉，省一次注定被截的往返；
           · 防抖 900ms（配置页那份整配置保存是 400ms，见 20-prefs.js）：草稿的
             保存多得多（每一段连续输入一次），再快就要在连续输入时排队写盘；
           · 保存的 repo 在排程那一刻就闭上：读者打完字立刻切仓库，挂着的保存
             仍写到**原来那个**仓库名下 —— 内容是它的，不能记到新仓库头上；
           · 只 console，不上错误条：草稿服务的是「下次还能看见」，存不进去
             不值得挤掉提示位上真正的错误（error 一次只说一件事的规矩），
             更不能让提交、暂存这些主流程沾光。 */
      const DRAFT_LEN_MAX = 4000
      const DRAFT_SAVE_MS = 900

      const saveDraft = function (repo, value) {
        if (repo.length === 0) return
        /* 带上会话：配置文件在任何工作区之外，写它的沙箱策略来自这个会话
           （70-config.js 写文件那一段的说明），不带就落到部署默认那份、被拒。 */
        callHost('git/draft-save', { repo: repo, message: value, sessionId: sessionId })
          .then(null, function (failure) {
            console.error('dsh-git-idea: 提交信息草稿保存失败:', failureText(failure))
          })
      }

      const scheduleDraftSave = function (repo, value) {
        if (repo.length === 0) return
        if (draftBox.timer !== null) { draftBox.timer(); draftBox.timer = null }
        draftBox.timer = timerOf().timeout(function () {
          draftBox.timer = null
          saveDraft(repo, value)
        }, DRAFT_SAVE_MS)
      }

      /* 提交这类「马上要用」的时刻不等防抖：挂着的保存立刻落一次。 */
      const flushDraftSave = function (repo, value) {
        if (draftBox.timer !== null) { draftBox.timer(); draftBox.timer = null }
        saveDraft(repo, value)
      }

      /* 输入框的每一次变化都从这里走：先上屏，再排一次防抖的草稿保存。清空（
         clearable 的 ×）也走它 —— 「空」同样要记到 Host，否则清掉的草稿会在
         下次打开时从配置里长回来。镜像跟着记一笔：草稿读回来时判断「框是不是
         空的」用的就是它（见下面那个 effect）。 */
      const changeMessage = function (next) {
        draftBox.value = next
        setMessage(next)
        scheduleDraftSave(effectiveRepo, next)
      }

      /* ── 草稿什么时候读：生效仓库头一次落定、或切到另一个仓库的那一次 ──

         「藏着不发读、重开零成本」是面板自己的规矩（6aede2c），草稿这一份读
         （Host 的读缓存，毫秒级）也不该例外：仓库已经在框的名下时，重开面板
         一个字节都不读。换浏览器、换页面是组件新挂，draftBox.repo 还是 null，
         第一次打开正好落在「仓库头一次落定」这一格 —— 跨浏览器的那一次读
         就是它。同一仓库重开也不重读：框里这份就是最新的（每次输入都在往
         Host 存），读回来反而是拿旧答案覆盖新输入。

         填入的规矩：**仅空框才填入** —— 读回来的草稿只填得进一只空框，框里已经
         有字（上一个仓库留下的、或读者刚敲的）就一个字节不动：读者看得见的那行
         字，不许被一次网络答复悄悄换掉。答复落地时仓库又切走了（draftBox.repo
         不再是当时问的那个）：那是别的仓库的草稿，一个字节不填。读失败安静放过：
         空框照旧，主流程与此无关。 */
      React.useEffect(function () {
        if (props.active !== true) return undefined
        const repo = effectiveRepo
        if (repo.length === 0) return undefined
        if (draftBox.repo === repo) return undefined
        draftBox.repo = repo
        let alive = true
        callHost('git/draft-read', { repo: repo }).then(function (reply) {
          if (alive !== true || draftBox.repo !== repo) return
          if (draftBox.value.length > 0) return
          const next = reply != null && typeof reply.message === 'string'
            ? reply.message.slice(0, DRAFT_LEN_MAX) : ''
          draftBox.value = next
          setMessage(next)
        }, function () {})
        return function () { alive = false }
      }, [effectiveRepo, props.active])

      React.useEffect(function () {
        if (props.ready !== true) return
        /* 每个工作区只扫一次（24-repos.js 里按会话去重）。工作区本身是不是仓库不
           用来判断要不要扫 —— 嵌着好几个仓库的普通目录，恰恰是最需要这份清单的地方
           （「未检测到仓库」的说明页下面就挂着同一份列表）。 */
        ensureWorkspaceRepos(sessionId)
      }, [sessionId, props.ready])

      /* 仓库行的单击：切生效仓库 + 清掉这一栏的多选（树跟着生效仓库走回单仓库现状）。
         和说明页「打开这个目录」同一条路径，chip、历史、提交全都跟着换。 */
      const repoSingle = function (pane, path) {
        setRepoSelection(sessionId, pane, [])
        if (path === appliedRepo) return
        applyRepo(path)
        loadWork(path)
      }

      const repoAll = function (pane) {
        setRepoSelection(sessionId, pane, shownRepos)
      }

      const repoAdd = function (path) { return saveManualRepo(sessionId, { add: path }) }
      const repoRemove = function (path) { return saveManualRepo(sessionId, { remove: path }) }
      /* 排除目录两件（v0.5.0，24-repos.js 标题行右键的「添加排除目录…」与
         「已排除的目录 ›」）：与上面两条同一条 git/repos-save 入口、同一份持久清单
         （excludedDirs），答复里带着合并后的整份清单（adoptReposReply 一次换新，
         所以调用方不必自己再读一遍）。语义 = 排除该目录**及其任意级子孙**，剪枝在
         host 的 find 里生效（61-repos.js 的 reposExcludePrune）。 */
      const repoExclude = function (path) { return saveManualRepo(sessionId, { exclude: path }) }
      const repoUnexclude = function (path) { return saveManualRepo(sessionId, { unexclude: path }) }

      /* ── worktree 块「快速创建」（25-worktree.js v1.3）的 RPC 回调 ──

          表单只出业务字段（{mode, name?, at?, path, force}），这里补会话与仓库
          （base = {sessionId, repo?}，repo 是生效仓库 —— 块里的清单本来就按它读的）
          统一发 git/worktree-add（注册在 80-rpc.js，执行体 addWorktree 在
          65-worktree.js：校验、argv 组装、成功答复带最新 worktrees 清单都在那头）。
          rpc 手势与 70-branchpicker.js 的 git/branch-create 同一条：失败抛 Error、
          原始答复挂在 failure.reply 上给表单折人话。成功后与「host 答了但失败」时都
          走 ⟳/完成刷新同一条 bumpData 读路 —— panelMutate 已在 host 那头无条件整仓
          失效读缓存，bump 推 freshAt 让 worktrees / refs / 状态 / 图全部重读（答复里
          虽自带最新 worktrees 清单，但其余读数也得跟上这次变更）；真没答复的运输层
          失败什么都没发生，不动版本。历史/变更两页的 worktreeProps 共用这一个闭包。 */
      const worktreeAdd = function (fields) {
        return rpc('git/worktree-add', Object.assign(base(effectiveRepo), fields), '新建 worktree 失败')
          .then(function (reply) {
            bump()
            return reply
          }, function (failure) {
            if (failure.reply !== undefined) bump()
            throw failure
          })
      }

      /* ── worktree 清除（25-worktree.js v1.4）的 RPC 回调 ──

          与 worktreeAdd 同一条手势：块里只出业务字段（{path}，要清掉的那个工作区），
          这里补会话与仓库（base = {sessionId, repo: 生效仓库} —— 块里的清单本来就按
          它读的）统一发 git/worktree-remove（注册在 80-rpc.js，执行体 removeWorktree
          在 65-worktree.js：对现读清单三道校验、panelMutate 执行 git worktree
          remove、成功答复带最新 worktrees 清单）。失败也 bump（host 那头的整仓失效
          可能已经发生）但把失败原样抛回 —— 折人话是块的事：清除的成败走块内 note
          （worktree 块辅助信息的格调），不上面板顶部错误横幅。历史/变更两页的
          worktreeProps 共用这一个闭包。 */
      const worktreeRemove = function (fields) {
        return rpc('git/worktree-remove', Object.assign(base(effectiveRepo), fields), '清除 worktree 失败')
          .then(function (reply) {
            bump()
            return reply
          }, function (failure) {
            if (failure.reply !== undefined) bump()
            throw failure
          })
      }

      /* ── worktree 行右键的四个就地动作（25-worktree.js v1.5）──

         共同事实：**执行目录 = 被右键的那一行**（请求里的 repo 是那个工作区目录），
         生效仓库默认一动不动 —— 两个例外写在下面（去变更页提交、反向提交撞冲突）。
         双侧读缓存失效是宿主的活（68-detail.js 的 panelMutate）：请求里带 appliedRepo，
         宿主把执行目录与生效仓库两侧一起作废 —— 否则切完分支行上的小字、推完 ↑ 徽章
         都还是旧账，读者会以为没生效并重复点。

         三个提交动作（soft / revert / drop）汇成一个入口：块只递 {kind, path, head}
         （head 是行上那份 HEAD，撤销与丢弃拿它当防呆 expect），这里发对应的 RPC、把
         成败折成块内 note 的 {ok, text} —— 答复永远 resolve，不把 RPC 的失败原样抛给
         块（块只画 note，不做第二次折话）。 */
      const worktreeCommitAction = function (fields) {
        const repo = text(fields != null ? fields.path : '')
        const head = text(fields != null ? fields.head : '')
        const kind = text(fields != null ? fields.kind : '')
        const request = base(repo)
        if (appliedRepo.length > 0 && appliedRepo !== repo) request.appliedRepo = appliedRepo
        const short = hashShort(head)
        const done = function (reply) {
          bump()
          if (kind === 'soft') {
            const staged = reply != null && typeof reply.stagedCount === 'number' ? reply.stagedCount : -1
            return {
              ok: true,
              text: '已撤销 ' + short + ' 这一条提交：分支退回上一条，那个工作区里的文件一个字节没动，改动都在暂存区'
                + (staged >= 0 ? '（暂存区里现在有 ' + String(staged) + ' 项）' : '') + '。',
            }
          }
          if (kind === 'drop') {
            const preHead = reply != null ? text(reply.preHead) : ''
            return {
              ok: true,
              text: '已丢弃 ' + short + ' 这一条提交（连同它带来的改动）。误丢可以在 reflog 里找回（约 30 天）：'
                + (preHead.length > 0 ? 'git reset --hard ' + preHead : 'git reflog 里找它'),
            }
          }
          return { ok: true, text: '已为 ' + short + ' 反向提交一条（历史不改，新增的那条内容正好抵消它）。' }
        }
        const failed = function (failure) {
          bump()
          /* 反向提交撞上冲突 = git 把现场留在那个工作区里，而面板的「正在还原 / 继续 /
             中止」横幅只对**生效仓库**说话（sequencer 读数来自面板快照）。所以这一条
             是「动作失败也要切上下文」的例外：把它切到生效位置并跳到变更页，让读者在
             那里看到横幅。判据：答复不是 ok 且 git 说它停在半成品里（宿主 git/sequence
             在失败答复上补的 sequencer 一格）；那一格压根读不到（运输层失败、旧宿主）
             就按「可能停在半成品」保守处理 —— 切过去只会让读者多看一眼，不会害他。 */
          if (kind === 'revert') {
            const reply = failure != null ? failure.reply : undefined
            const stuck = reply == null || text(reply.sequencer).length > 0
            if (stuck === true && repo.length > 0) {
              setDiffTarget(null)
              setMergeTarget(null)
              setAllDiffOpen(false)
              setTab('changes')
              repoSingle('changes', repo)
            }
          }
          return { ok: false, text: failureText(failure) }
        }
        if (kind === 'soft') {
          return rpc('git/soft-undo', Object.assign(request, { expect: head }), '撤销提交失败')
            .then(done, failed)
        }
        if (kind === 'drop') {
          /* headParent：丢的永远是 HEAD 那一条，退到 HEAD^ 由宿主现解（客户端手上只有
             清单里的 HEAD，算不出父提交）。expect 仍是行上那份 HEAD —— 防呆照旧。 */
          return rpc('git/drop', Object.assign(request, { headParent: true, expect: head }), '丢弃提交失败')
            .then(done, failed)
        }
        return rpc('git/sequence', Object.assign(request, { op: 'revert', action: 'start', target: head }), '反向提交失败')
          .then(done, failed)
      }

      /* 「去变更页提交…」：切到变更页 + 把生效仓库切到那个工作区（repoSingle，内含
         applyRepo 的整套重置与 git/repo-applied-save 落盘）。**另外必须清掉面板勾选
         账本里「不带仓库前缀」的那一层**：那本账的键规矩是「单仓库视图裸键、多仓库分组
         带仓库前缀」，而 applyRepo 切仓库时不清这本账 —— 于是切过去以后，上一个仓库攒
         的裸键勾选会就地变成新仓库的勾选，读者从没勾过的文件会被提交。**git 的索引/
         暂存一个字节不动**：那是真 git 状态，动了就是删读者的活。

         点的正好是当前生效仓库时 repoSingle 原地返回（不重复切、不重置视图），这里补
         一次 bump 让它重读 —— 「去提交」这个手势的承诺是「按这个仓库重新看一遍」。 */
      const worktreeOpenChanges = function (path) {
        const at = text(path)
        setChecked(function (previous) {
          const next = {}
          for (const key in previous) {
            if (Object.prototype.hasOwnProperty.call(previous, key) !== true) continue
            /* 带 \u001f 的是分组仓库的键（别的仓库的提交没有发生，原样留着）；不带
               前缀的那一层属于「上一个生效仓库」，跳过去之后就没有意义了。 */
            if (key.indexOf('\u001f') >= 0) next[key] = previous[key]
          }
          return next
        })
        setDiffTarget(null)
        setMergeTarget(null)
        setAllDiffOpen(false)
        setTab('changes')
        if (at === appliedRepo) { bump(); return }
        repoSingle('changes', at)
      }

      /* 「推送…」：复用顶栏 ↑ 那条两段式确认路（openPushConfirm → git/push-preview →
         点「推送」才 git/push），执行目录 = 这个工作区。数据前提：猜远端要读「这个目录
         的分支数据」，而面板那本账（repoRefs）通常只对生效仓库有 —— 所以打开确认框
         之前先补读一份记进同一本账；读不到也记成 ok:false，框里那句「读不到分支数据，
         无法判断往哪个远端推」就是这时该说的话（不硬猜）。 */
      const worktreePush = function (path, branch) {
        const repo = text(path)
        const name = text(branch)
        if (repo.length === 0 || name.length === 0) return
        if (repo === appliedRepo) {
          ctxPush(name, '')
          return
        }
        const known = repoRefs[repo]
        if (known != null && known.ok === true) {
          ctxPush(name, repo)
          return
        }
        callHost('git/refs', base(repo)).then(function (data) {
          setRepoRefs(function (previous) {
            const next = Object.assign({}, previous)
            next[repo] = data
            return next
          })
          /* 刚读到的这一份直接交给 ctxPush：本帧闭包里那本 repoRefs 还是旧的，等它
             重渲染就等于把「猜远端」退化成「读不到分支数据」（ctxPush 会因此不发框）。 */
          ctxPush(name, repo, data)
        }, function (failure) {
          console.error('dsh-git-idea: could not read refs of ' + repo, failureText(failure))
          const missing = { ok: false, local: [], current: [], remote: [] }
          setRepoRefs(function (previous) {
            const next = Object.assign({}, previous)
            next[repo] = missing
            return next
          })
          ctxPush(name, repo, missing)
        })
      }

      /* ── 仓库行右键菜单的动作（24-repos.js v0.4.0，PRD「仓库列表右键菜单」）──

         共同事实：**执行目录 = 被右键的那一行**（请求里的 repo 是那个仓库路径），
         生效仓库默认一动不动 —— 两个例外写在下面（去变更页提交、隐藏/删除掉的是
         当前生效仓库时回落到第一个可见仓库）。请求里带上 appliedRepo 时，宿主的
         写路径会把执行目录与生效仓库两侧读缓存一起作废（68-detail.js 的 panelMutate）
         —— 否则切完分支、推完提交，行上的小字与 ↑ 徽章都还是旧账。

         每个回调都答一个 {ok, text}（或它的 Promise）：块内 note 只负责显示，
         折人话在这里做（repoActionProblem 是 24-repos.js 的那一份）。成败不上面板
         顶部错误横幅 —— 仓库块与 worktree 块的辅助信息同一格调。 */

      /* 隐藏 / 恢复 / 全部恢复：三个都是账本动作，走 git/repos-save 的同一条入口
         （saveManualRepo 内部 rpc + adoptReposReply，答复带的是合并后的整份清单）。
         隐藏或删除掉当前生效仓库时，生效仓库要回落到清单里第一个可见仓库 ——
         由下面那个 effect 统一做（它看清单的 hidden，不写回隐藏账）。 */
      const repoHide = function (path) {
        const at = text(path)
        if (at.length === 0) return Promise.resolve({ ok: false, text: '这一行没有仓库路径 —— 没有做任何改动' })
        return saveManualRepo(sessionId, { hide: at }).then(function () {
          bump()
          return { ok: true, text: '已隐藏 ' + at + '：所有仓库清单都不再列出它；在仓库列表折叠处的标题行上右键可以恢复' }
        }, function (failure) {
          return { ok: false, text: repoSaveProblem(failure, at) }
        })
      }

      const repoUnhide = function (path) {
        const at = text(path)
        if (at.length === 0) return Promise.resolve({ ok: false, text: '这一行没有仓库路径 —— 没有做任何改动' })
        return saveManualRepo(sessionId, { unhide: at }).then(function () {
          bump()
          return { ok: true, text: '已恢复 ' + at + '：它回到清单里原来的分组（盘上已经不在了的话，会落回「已不存在」那一行）' }
        }, function (failure) {
          return { ok: false, text: repoSaveProblem(failure, at) }
        })
      }

      const repoUnhideAll = function () {
        return saveManualRepo(sessionId, { unhideAll: true }).then(function () {
          bump()
          return { ok: true, text: '已恢复这个工作区里所有隐藏的仓库（账本动作，不做磁盘探测）' }
        }, function (failure) {
          return { ok: false, text: repoSaveProblem(failure, '') }
        })
      }

      /* 真实删除文件夹（不可恢复）：宿主那边把守卫全部走完才动磁盘，答复带着删除
         结果与合并后的最新清单 —— 这里 adopt 一次就把整份列表换掉（同 git/repos-save
         的「一次往返换掉整份列表」纪律），再 bump 让仓库其它读数重读。失败把宿主
         那句中文原话折给 note（repoActionProblem 认得出 not-a-repository /
         workspace-path 这些码）。

         **生效仓库回落在这一步里显式做**（隐藏那一路由下面的 effect 管，删除这一路
         管不了）：被删掉的那一条既不在新清单的 repos 里、也不在 hidden 里（宿主连
         隐藏账一起清了），所以「hidden 里有 appliedRepo」那条 effect 永远不会为它
         触发 —— 不补这一下，appliedRepo 就停在一条已经不存在的路径上：`reposShown`
         的兜底会把它塞进列表画成一行，点开是「不是 Git 仓库」，直到读者亲手点别的
         仓库才恢复。规矩与隐藏同一句话（PRD 2.3）：回落到清单里第一个可见仓库，
         清单空了就回落到「没有生效仓库」的既有兜底（applyRepo('')，effectiveRepo
         于是取 work.repo）。
         动手条件只有一条：**答复确实带回了一份清单**（ok===true 且 repos 是数组，
         rpc 只在 ok===true 时才走到这里）。正在扫描 / 读失败的那些帧根本到不了这一
         行，所以不会把刚从 localStorage 恢复的 appliedRepo 误清。 */
      const repoDelete = function (path) {
        const at = text(path)
        if (at.length === 0) return Promise.resolve({ ok: false, text: '这一行没有仓库路径 —— 没有动磁盘上的任何东西' })
        const request = { sessionId: sessionId, repo: at }
        if (appliedRepo.length > 0 && appliedRepo !== at) request.appliedRepo = appliedRepo
        return rpc('git/repo-delete', request, '删除失败').then(function (data) {
          adoptReposReply(sessionId, data)
          bump()
          /* 删掉的正好是生效仓库：从答复里取第一个可见仓库（applyRepo 会把这次回落
             记进 appliedRepos —— 那是「当前该看哪个」的答案，不是隐藏账）。 */
          const wasApplied = at === appliedRepo
          let fellBackTo = ''
          if (wasApplied === true) {
            fellBackTo = data != null && Array.isArray(data.repos) && data.repos.length > 0 ? text(data.repos[0]) : ''
            applyRepo(fellBackTo)
          }
          const said = data != null && data.removed === 'gone'
            ? '这个路径已经不在磁盘上了：只把它从账本里清掉（repos / repoDirs / 隐藏账 / 生效仓库）—— ' + at
            : '已删除 ' + at + '（含 .git 与里面所有文件，不可恢复）'
          return {
            ok: true,
            text: said + (wasApplied === true
              ? '\n生效仓库已切到 ' + (fellBackTo.length > 0 ? fellBackTo : '（清单里没有可见仓库了 —— 面板回到工作区本身的兜底）')
              : ''),
          }
        }, function (failure) {
          bump()
          return { ok: false, text: repoActionProblem(failure, at) }
        })
      }

      /* 重新扫描仓库（标题行右键）：与面板 ⟳ 同一语义，重跑 git/repos。整仓读缓存
         不动（⟳ 那条才需要 flush：它重新读的是仓库内容，这条读的是「有哪些仓库」）。 */
      const repoRescan = function () {
        rescanWorkspaceRepos(sessionId)
        bump()
      }

      /* 取回 / 拉取 / 推送：执行目录都是被右键那一行。 */
      const repoFetch = function (path) {
        const at = text(path)
        const request = base(at)
        if (appliedRepo.length > 0 && appliedRepo !== at) request.appliedRepo = appliedRepo
        return rpc('git/fetch', request, '取回失败').then(function (reply) {
          /* 生效仓库那一行照顶栏 ⇣ 的秩序：先钉基线再 bump（分支树闪一下净新增
             的分支）；别的行只 bump，基线是生效仓库的事。 */
          if (appliedRepo === at) armBranchFetchBaseline(at)
          bump()
          const said = reply != null && reply.command != null ? text(reply.command) : ''
          return { ok: true, text: '已取回远端引用：' + at + (said.length > 0 ? '\n' + said : '') }
        }, function (failure) {
          bump()
          return { ok: false, text: failureText(failure) }
        })
      }

      /* 拉取：没有上游时沿用面板既有的兜底（pullPlanOf：refs 里有同名远端分支就先
         绑定再拉；都没有就打开远端分支选择层）。面板这边没有一个「属于别行仓库」
         的选择层，所以 pick 那一种结论落成一句话：用分支行右键「修改跟踪分支…」
         绑一个上游再回来拉。判断本身不重写 —— pullPlanOf 是面板与 chip 分支卡共用
         的那一份，这里只备它的输入（有没有上游 / 工作区状态是否已知 / refs）。 */
      const repoPull = function (path) {
        const at = text(path)
        if (at.length === 0) return Promise.resolve({ ok: false, text: '这一行没有仓库路径 —— 没有发任何请求' })
        const isEffective = appliedRepo === at
        const workKnown = isEffective
          ? (work != null && work.ok === true && work.detached !== true)
          : true
        /* 「这个分支有没有上游」：生效仓库那一行问面板已经读好的 work（最权威）；
           别的行读 refs.local 里这一条分支的 upstream（分支树用的就是这一格）——
           有上游就不带 setUpstream，避免把一次「已经绑好了」的分支再绑一遍
           （多一条 git 命令、多一条「命令」页记录）。都答不上来就按没有处理：
           pullPlanOf 会给「先绑定再拉」或「用分支行右键绑一个」的出路。 */
        const hasUpstreamOf = function (refsData) {
          if (isEffective) return work != null && work.ok === true && text(work.upstream).length > 0
          if (refsData == null || refsData.ok !== true) return false
          const current = Array.isArray(refsData.current) && refsData.current.length > 0 ? text(refsData.current[0]) : ''
          if (current.length === 0) return false
          const local = Array.isArray(refsData.local) ? refsData.local : []
          for (let i = 0; i < local.length; i += 1) {
            if (local[i] != null && text(local[i].data) === current) return text(local[i].upstream).length > 0
          }
          return false
        }
        const request = function () {
          const built = base(at)
          if (appliedRepo.length > 0 && appliedRepo !== at) built.appliedRepo = appliedRepo
          return built
        }
        const run = function (payload) {
          return rpc('git/pull', Object.assign(request(), payload == null ? {} : payload), '拉取失败')
            .then(function (reply) {
              bump()
              const bound = reply != null && reply.upstreamSet === true && reply.setUpstream != null
                ? '（已绑定上游 ' + text(reply.setUpstream.remote) + '/' + text(reply.setUpstream.branch) + '）'
                : ''
              if (reply != null && reply.popConflict === true) {
                return {
                  ok: true,
                  text: '拉取完成，但恢复暂存（stash pop）撞了冲突：改动大部分已回工作区，冲突文件已标出 —— '
                    + '解决后 git add，stash 条目用 git stash drop 清掉',
                }
              }
              return { ok: true, text: '已拉取：' + at + bound }
            }, function (failure) {
              bump()
              return { ok: false, text: failureText(failure) }
            })
        }
        /* 生效仓库这一行用面板已经有的那份 refs（runOp 的同一份账）：省一次读。 */
        const decide = function (refsData) {
          const plan = pullPlanOf({
            payload: {},
            hasUpstream: hasUpstreamOf(refsData),
            workKnown: workKnown,
            refs: refsData,
          })
          if (plan.kind === 'apply') return run(plan.payload)
          if (plan.kind === 'pick') {
            const name = text(plan.currentName)
            return Promise.resolve({
              ok: false,
              text: '这个分支还没有上游（' + (name.length > 0 ? name : at) + '），refs 里也没有同名的远端分支 —— '
                + '先用分支行右键「修改跟踪分支…」给它绑一个上游，再回来拉取',
            })
          }
          /* read-refs：refs 还没读到（首帧、刚换仓库、上次读失败）。补读一次，
             读不动就直接 pull —— 与 decidePull 里「第二次仍旧读不动就直接拉」同一条。 */
          return callHost('git/refs', base(at)).then(function (data) {
            if (data != null && data.ok === true) {
              setRepoRefs(function (previous) {
                const next = Object.assign({}, previous)
                next[at] = data
                return next
              })
            }
            const again = pullPlanOf({ payload: {}, hasUpstream: hasUpstreamOf(data), workKnown: workKnown, refs: data })
            if (again.kind === 'apply') return run(again.payload)
            if (again.kind === 'pick') {
              return {
                ok: false,
                text: '这个分支还没有上游，refs 里也没有同名的远端分支 —— 先用分支行右键「修改跟踪分支…」给它绑一个上游，再回来拉取',
              }
            }
            return run(null)
          }, function () {
            return run(null)
          })
        }
        const known = isEffective ? refs : repoRefs[at]
        if (known != null && known.ok === true) return decide(known)
        return decide(null)
      }

      /* 推送：复用顶栏 ↑ 那条两段式确认路（先 git/refs 补读该仓库 → push-preview →
         点「推送」才 git/push），执行目录 = 这一行。分支名先问 refs 的 current ——
         非生效仓库在客户端没有别的读数；问不到（游离 HEAD / 空仓库）就明确说，
         不猜一个分支名去推。 */
      const repoPush = function (path) {
        const at = text(path)
        if (at.length === 0) return Promise.resolve({ ok: false, text: '这一行没有仓库路径 —— 没有发任何请求' })
        const known = repoRefs[at]
        const open = function (refsData) {
          const currents = refsData != null && refsData.ok === true && Array.isArray(refsData.current) ? refsData.current : []
          const branch = currents.length > 0 ? text(currents[0]) : ''
          if (branch.length === 0) {
            return {
              ok: false,
              text: '这个仓库没有检出分支（游离 HEAD 或还没有第一条提交），没有可推的分支 —— '
                + '先在分支列表里切到一条分支再来推',
            }
          }
          /* worktreePush 认「仓库自己读到的 refs」：它已经把这份读数塞进 repoRefs 并
             交给 ctxPush，确认框里那句「仓库 · 分支」就是这一行。没猜出远端时
             ctxPush 不会开框，而是在面板顶部说明原因 —— 所以这里的话术只承诺
             「交给了那只确认框」，不承诺框一定开了（worktree 行的「推送…」同一条）。 */
          worktreePush(at, branch)
          return {
            ok: true,
            text: '已交给顶栏那只推送确认框：' + at + ' · ' + branch
              + '（点「推送」才真的推；没有可用远端时会在面板顶部说明原因，面板不给强制推送）',
          }
        }
        if (known != null && known.ok === true) return Promise.resolve(open(known))
        return callHost('git/refs', base(at)).then(function (data) {
          setRepoRefs(function (previous) {
            const next = Object.assign({}, previous)
            next[at] = data
            return next
          })
          return open(data)
        }, function (failure) {
          return { ok: false, text: '读不到这个仓库的分支数据，无法判断要推哪个分支：' + failureText(failure) }
        })
      }

      /* 复制仓库路径：写剪贴板；写不进时 note 里给出「手动选中复制」的出路（与
         copyTextToClipboard 的既有用法同一套回调）。 */
      const repoCopyPath = function (path) {
        const at = text(path)
        if (at.length === 0) return Promise.resolve({ ok: false, text: '这一行没有仓库路径' })
        return new Promise(function (resolve) {
          copyTextToClipboard(at, function () {
            resolve({ ok: true, text: '已复制仓库路径：' + at })
          }, function () {
            resolve({ ok: false, text: '浏览器不让写剪贴板 —— 路径是 ' + at + '，可以手动选中复制' })
          })
        })
      }

      /* ── 清单变了以后：生效仓库被隐藏 / 被删掉时回落到第一个可见仓库 ──

         隐藏与删除都是「把这一行从所有清单里拿走」，而生效仓库是另一本账
         （appliedRepos）—— 不清就会留下一个只在这本账里存在的仓库：面板会为它画一行
         （reposShown 的兜底）、点开是一页「不是 Git 仓库」。规矩（PRD 2.3）：回落到
         清单里第一个可见仓库，没有可见的就回落到工作区本身的既有兜底（applyRepo('')，
         effectiveRepo 于是取 work.repo，与「还没选过仓库」一字不差）。
         **不把这次回落写回隐藏账**：它只是「当前该看哪个」的答案，隐藏是「这个仓库
         不存在于清单里」的事实，两件事不能互相改写。
         依赖只有清单内容（hidden 的键串）与生效仓库：同值不重跑，收敛一次就停。 */
      const hiddenKey = (Array.isArray(repoList.hidden) ? repoList.hidden : []).join('\u0000')
      React.useEffect(function () {
        if (appliedRepo.length === 0) return
        const hiddenNow = Array.isArray(repoList.hidden) ? repoList.hidden : []
        let hidden = false
        for (let i = 0; i < hiddenNow.length; i += 1) {
          if (text(hiddenNow[i]) === appliedRepo) { hidden = true; break }
        }
        if (hidden !== true) return
        const visible = Array.isArray(repoList.repos) && repoList.repos.length > 0 ? text(repoList.repos[0]) : ''
        applyRepo(visible)
      }, [hiddenKey, appliedRepo])

      /* 两块侧栏的属性包：组件本身由 RefTree / ChangesPane 用 h() 挂（RepoSwitcher 有
         自己的 useState —— 当函数直接调会把它的钩子混进父组件的钩子序列，换页时数量
         一变就是坏状态）。

         repoBaseProps 是「老那一套」：配置页的受控单选变体与面板说明页底下那份清单
         只拿它（不传 v0.4.0 的回调 → 行右键菜单、标题行右键、块内 note 一个都不出现，
         与从前逐字节相同）。repoPropsFor 在两块侧栏用，把就地操作的十个入口补齐。 */
      const repoBaseProps = function (pane) {
        return {
          sessionId: sessionId, pane: pane, list: repoList, effective: effectiveRepo,
          onSingle: function (path) { repoSingle(pane, path) },
          onAll: function () { repoAll(pane) },
          onAdd: repoAdd, onRemove: repoRemove,
        }
      }

      const repoPropsFor = function (pane) {
        return Object.assign(repoBaseProps(pane), {
          onRepoHide: repoHide,
          onRepoUnhide: repoUnhide,
          onRepoUnhideAll: repoUnhideAll,
          onRepoDelete: repoDelete,
          onRepoRescan: repoRescan,
          onRepoOpenChanges: worktreeOpenChanges,
          onRepoFetch: repoFetch,
          onRepoPull: repoPull,
          onRepoPush: repoPush,
          onRepoCopyPath: repoCopyPath,
          /* v0.5.0：标题行右键的「添加仓库… / 添加排除目录… / 已排除的目录 ›」。
             只在这两处（历史页、变更页左栏）给 —— 配置页的受控单选变体与说明页
             那份清单拿的是 repoBaseProps，于是一个手势都不多。 */
          onRepoExclude: repoExclude,
          onRepoUnexclude: repoUnexclude,
        })
      }

      /* ── what a hidden panel costs ──

         The panel stays mounted when it is closed, so a change in the repository
         used to make it re-read the history, the author list, the refs and the
         commit detail while nobody was looking — and then re-render a few hundred
         rows it was about to show anyway. Every one of those reads is cheap when
         the Host cache is warm, but the re-render is not, and none of it was
         visible.

         So a hidden panel does not re-read: it keeps the version it last
         rendered, and the moment it becomes visible again its reads jump to the
         current version and run once, in one pass. Opening a panel that owes
         nothing costs no request and no re-render at all. */
      const [rendered, setRendered] = React.useState(reloadAt)
      const freshAt = props.active === true ? reloadAt : rendered
      React.useEffect(function () {
        if (props.active === true && rendered !== reloadAt) setRendered(reloadAt)
        return undefined
      }, [props.active, reloadAt, rendered])

      /* Refresh has to actually re-read. The Host memoises reads per repository,
         so the button first drops that repository's cached entries and only then
         bumps the counter every read effect below depends on. Without the flush
         it would repaint stale data and look like nothing happened.

         ── ⟳ 与屏上打开的差异 ──

         差异头部那只 ⟳（55-diff.js 的「重新读取这个文件的差异」）只换补丁：视图
         不动、补丁重读。工具条这只 ⟳ 过去只管整棵树：落地后变更列表是**新账**，
         可打开的那块补丁原样停在刷新前 —— diffSig 只在「这一行的样子变了」时才动，
         一行没变补丁就不重读；选区/多选又被下面清掉，选区合并查看开出来的差异连
         右列与来路一起没了。读者看到的正是「点仓库时差异是新的，⟳ 之后差异就没了
         （不再是对的东西）」——两只刷新键在「读者正盯着的那块屏」上各说各话。

         统一的语义按差异头部那只来：⟳ 落地的那一拍把 diffAt 也 +1（diffSig 随之
         变，DiffView 的读取 effect 按新账重发 git/diff），视图本身不关 —— diffTarget
         原样留着，这一行还在变更列表里的话，由「打开的差异跟着这一行现在的样子走」
         那段按新行重对；选区视图（kind 'range'）的 ref 是 base..head，同样重读得动。
         +1 放在挂箱的落地回调里而不是点击那一刻：转圈停了看到的就是新补丁，而且
         那时整树读已落地，行的新样子已定，一次 ⟳ 至多重读一遍补丁。函数式更新：
         刷新期间读者若点过差异头部的 ⟳，两下各加各的，不互相顶掉。 */
      const refresh = function () {
        setArmed('')
        /* 刷新 = 整棵树重读：多选对着的是旧列表，一并清掉（见下面那个筛选 effect 的
           注释）。差异视图不在这行里清 —— 见上面的「⟳ 与屏上打开的差异」。 */
        setMultiSel([])
        setOkNote('')
        /* ⟳ 的熄灯时机是这次重读真正落地，不是 flush 回来 —— flush 只保证下一读不作弊。
           回调挂 panelBox.refreshDone，loadWork 的落地点（settleRefresh）调掉；熄灯的
           同一拍把打开的差异换新账（见上面的注释）。 */
        panelBox.refreshDone = function () {
          setSyncKey('refresh', false)
          setDiffAt(function (previous) { return previous + 1 })
        }
        setSyncKey('refresh', true)
        reloadChanges()
      }

      /* ── 同步组的运行中包装器（⇣↓↷↑，⟳ 纯读不进链）──

         先立标记再发起：动作排在链里等前一个跑完时，按钮已经在转了 —— 点下去的那
         一帧就得到「收到了」的反馈，而不是等前一个结束才亮。防抖、串行链、标记熄灭
         的时机全在 78-actions.js 的 runSyncAction 里（那一份与 chip 分支卡共用同一
         条链、同一份运行中状态 —— 两处同时点不会开两条 git 命令）。⟳ 走本地的
         setSyncKey：它不是一条 git 动作，熄灯挂在全树读落地（refreshDone）上。 */
      const syncRunningKey = function (key) {
        if (key === 'refresh') return syncRunning[key] === true
        return syncActionRuns[key] === true
      }
      const runSync = function (key, go) {
        if (syncRunningKey(key) === true) return null
        if (key === 'refresh') {
          setSyncKey('refresh', true)
          go()
          return null
        }
        return runSyncAction(key, go)
      }

      /* ── 「有会话刚跑完」的那声铃（92-chip.js 敲，这里听）──

         只把 needFull 立起来，读仍然走下面那条 [freshAt] 的老路 —— 铃和 chip 的
         bump 本来就是同一次完成里的两下，读者看到的仍是**一次**整树读，而不是两个
         组件各读各的。面板关着时读不动（freshAt 冻结），但 needFull 留着：下次打开
         那一帧补上 —— 那时读者正要看，正该是完整的。 */
      const [bellBox] = React.useState(function () { return { at: 0 } })
      const bell = useTreeReload()
      React.useEffect(function () {
        if (bell === bellBox.at) return undefined
        bellBox.at = bell
        panelBox.needFull = true
        return undefined
      }, [bell])

      /* 哪些操作能把整棵树改掉：切分支、pull、merge/cherry-pick/revert（开始、继续、
         跳过、中止都算）会重写工作区/引用，它们的答案必须是一次全树读。别的（提交、
         暂存、取消暂存、fetch、push、tag、建/删分支）只动索引或引用 —— 那里用屏上
         那些路径确认就够了。真机上量到的是：一次全树读 8–10s，而且这期间整条 RPC
         通道都被它占着，为一次「提交」让读者等十秒、十秒内点什么都要排队，是没有
         道理的。文件右键菜单的三件（从修订中获取 / 还原所选更改 / 删除所选更改，
         61-filemenu.js）落在这张表上：它们动的路径恰恰多半**不在**变更页的屏上
         （checkout / clean 尤其）—— 路径收窄的确认读看不见那些路径，答案必须
         是一次全树读。 */
      const REWRITES_TREE = ['git/checkout', 'git/pull', 'git/sequence', 'git/init',
        'git/get-from-rev', 'git/revert-paths', 'git/clean-paths',
        /* 文件行的资源管理三件（61-filemenu.js 的第四组）：忽略会让未跟踪路径从树上
           消失、改名会把一条路径换成另一条、删除把路径整个拿掉 —— 三种都是「屏上有
           哪些路径」变了，路径收窄的确认读看不见变化前那些路径，答案必须是一次全树读。 */
        'file/ignore', 'file/rename', 'file/remove']

      /* One path for every panel operation. A failed operation still re-reads,
         because the failures that matter — a conflicting cherry-pick, merge or
         revert — leave the repository in a different state than they found it. */
      /* ── pull 的上游兜底 ──

         这个分支还没有 upstream 时，pull 本来只会以 git 的「no tracking
         information」收场。这里替它把这一步做完：refs 里查得到同名远端分支 →
         带 setUpstream 直接跑（Host 先 set-upstream-to 再 pull）；查不到 → 打开
         选择层（pullPick），一条 pull 都不发。其余情况 —— 已有 upstream、
         detached、分支未出生、refs 读不动 —— 照旧原样发 pull，行为一字不变。 */
      /* 第三参 syncKey 是同步组的键（'fetch'/'pull'/'push'）：头部四键点击进来的路
         不抬面板级 busy（那件事只有那一个键在跑，syncRunning 各记各的就够，其余 UI
         照常可交互），promise 要返回去 —— runSync 的串行链靠它等这次动作落地。没传
         键的既有调用方（右键菜单、选择层、sequencer）一字不变，仍用全局 busy。

         返回值是**判决** `{ok, reply, stop}`（既有调用方一个都不读它，行为不变；
         ↑ 左键的「推 → 失败补救 → 再推」读它决定下一步）：
           · ok:true → reply 是那条命令的答复；
           · ok:false → reply 是失败答复（git 的原话在 commandDetail 里），stop 说明
             是不是停在了「选上游」这一层：'pick' = 打开了远端分支选择层，一条命令
             都没发出去。 */
      const runOpApply = function (method, payload, syncKey) {
        const ownRun = syncKey != null && syncKey !== ''
        if (ownRun !== true) {
          if (busy) return
          setBusy(true)
        }
        setArmed('')
        setError(null)
        setOkNote('')
        setNeedsUpstream(false)
        /* 不覆盖已经立起来的 needFull：顶栏 ⇣ 右键那两项（取全量历史 / 浅取近 N
           条）在发命令之前就把 needFull 立起来 —— 它们改的是**历史深度**，而
           「这个仓库是不是浅克隆」只跟着全树读回来（host 64-history.js）。一行
           覆盖的话，那次读会退回路径读、答复里没有 shallow，菜单就停在旧答案上
           （取全量之后两项还亮着）。REWRITES_TREE 说的是「这次动作非全树不可」，
           不是「这次动作必须把之前的要求撤销」。 */
        panelBox.needFull = panelBox.needFull === true || REWRITES_TREE.indexOf(method) >= 0
        const request = base(appliedRepo)
        if (payload != null) Object.assign(request, payload)
        return rpc(method, request).then(function (reply) {
          if (ownRun !== true) setBusy(false)
          if (method === 'git/pull' && reply != null && reply.upstreamSet === true && reply.setUpstream != null) {
            /* 绑定+拉取这一次成功（两个入口共用 runOp）：成功条写明绑到了哪。 */
            setOkNote('已绑定上游 ' + text(reply.setUpstream.remote) + '/' + text(reply.setUpstream.branch) + ' 并拉取')
            setPullPick(null)
          }
          if (method === 'git/pull' && reply != null && reply.popConflict === true) {
            /* 暂存后拉取的最后一撞：pull 本身成了、stash pop 放回改动时撞了冲突 ——
               git 把 stash 条目留着（丢不掉），出路在这里说全（checkout 那边的
               popConflict 是同一句话的形状，70-branchpicker.js 的 choose）。 */
            setError('拉取完成，但恢复暂存（stash pop）撞了冲突：改动大部分已回工作区，冲突文件已标出 —— '
              + '解决后 git add，stash 条目用 git stash drop 清掉（git stash list 可核对）。')
          }
          /* fetch 成功先钉基线再 bump（次序有讲究）：基线是 refsTreeStored（63-storedlists.js）
             里该仓最近一份 ok 答复 —— 此刻它还是 fetch 前的样子；bump 一推，refs effect
             的重读答复一到，settleBranchFetch（10-state.js）就拿它结算净新增的分支并
             让分支树闪一下。顶栏 ⇣ 与它的右键两件（unshallow / 浅取）都汇在 runOp 的
             这一个成功回调里。这不是唯一的 arm 口：插件内另两个 fetch 入口各自在自己
             的成功回调里 arm（本文件 ctxFetchRemote 的 onOk、70-branchpicker.js
             runCardSync 的成功分支），三处都是「成功之后、refs 重读之前」，没有一处是
             发请求前就 arm。 */
          if (method === 'git/fetch') armBranchFetchBaseline(appliedRepo)
          bump()
          /* 判决：这条命令自己的答复交回去（↑ 左键的补救流程读它判成没成）。 */
          return { ok: true, reply: reply, stop: '' }
        }, function (failure) {
          if (ownRun !== true) setBusy(false)
          if (method === 'git/pull' && payload != null && payload.setUpstream != null) {
            const said = failureText(failure)
            /* 绑定这一步发现远端分支其实不在（refs 数据过期，git 的原话是
               "the requested upstream branch 'x/y' does not exist"）：回落到选择层
               让读者挑一个真的在的，不把这句裸着甩出来。其余失败（绑定成功而 pull
               撞上冲突等）把层关掉 —— upstream 已经留着，错误条要看得见。 */
            if (said.indexOf('does not exist') >= 0) {
              setPullPick({})
              bump()
              return { ok: false, reply: failure.reply, stop: 'pick' }
            }
            setPullPick(null)
          }
          setError(failureText(failure))
          if (method === 'git/push') {
            /* 「这个分支还没有上游」是一次可以自己走完的失败：设置里开了这一条时，
               就把横幅本来要问的那一步直接做掉（同一个请求，带上 setUpstream）。问过
               的那一次不再自动重试 —— 它要是也失败，横幅照旧出现，读者还有得按。
               规则本体是 pushRetryPlanOf（78-actions.js）：面板与 chip 分支卡共用
               同一份，猜远端的口径（origin 优先 → 唯一远端 → 都不满足就不猜）也在
               那里，两处不会各猜各的。 */
            const plan = pushRetryPlanOf({
              message: failureText(failure),
              alreadySetUpstream: payload != null && payload.setUpstream === true,
              pushSetUpstream: plugin.pushSetUpstream === true,
              refs: refs,
              currentName: currentName,
            })
            if (plan.retry === true) {
              /* 重试把键带下去、promise 接回来：链上的等待以重试落地为准，别让 ⟳⇣↓↑
                 的运行中标记在重试还没跑时就熄掉。 */
              return runOp('git/push', plan.payload, syncKey)
            }
            if (plan.needsUpstream === true) setNeedsUpstream(true)
          }
          bump()
          return { ok: false, reply: failure.reply, stop: '' }
        })
      }

      /* 判断本身只吃一份 refs 答复：refs 还没读到过（首帧、刚换仓库、上次读失败）
         时由 runOp 先补一次读再进来，别因为缓存未到就弹层。syncKey 只是过路键，
         原样交给 runOpApply —— 走到「打开选择层、不发 rpc」的分支时什么也不返回，
         同步组的运行中标记随即熄（选择层本身就是下一步反馈）。

         **规则本体不在这里**：``pullPlanOf``（78-actions.js）是面板与 chip 分支卡
         共用的那一份 —— 两边各自准备输入（这半边读 work/refs，卡片读自己那张卡的
         分支行），判断与「绑哪个上游」只写一次。这里只把它的三种结论落成面板的三种
         界面：apply → 发 rpc；read-refs → 补读一次再进来；pick → 打开远端分支选择层。 */
      const decidePull = function (refsData, payload, syncKey, alreadyReadRefs) {
        const plan = pullPlanOf({
          payload: payload,
          hasUpstream: work != null && work.ok === true && text(work.upstream).length > 0,
          workKnown: work != null && work.ok === true && work.detached !== true,
          refs: refsData,
        })
        if (plan.kind === 'apply') return runOpApply('git/pull', plan.payload, syncKey)
        if (plan.kind === 'read-refs' && alreadyReadRefs !== true) {
          /* 补读一次 refs 再进来。第二次仍旧读不动就直接拉 —— 没有这道闸，一份
             永远读不动的 refs 会变成一条原地打转的补读循环（gp51 的 ok:false 那条
             用例就是这么把它逼出来的）。 */
          return callHost('git/refs', base(appliedRepo)).then(function (data) {
            setRefs(data)
            /* 补读之后仍旧走判断：判决一路传回去（↑ 左键的补救流程要它）。 */
            return decidePull(data, payload, syncKey, true)
          }, function () {
            return runOpApply('git/pull', payload, syncKey)
          })
        }
        if (plan.kind === 'read-refs') return runOpApply('git/pull', payload, syncKey)
        /* pick：一条命令都没发，同步就此停下（调用方据此说「先选好远端分支并拉取」）。 */
        setPullPick({})
        return { ok: false, reply: null, stop: 'pick' }
      }

      const runOp = function (method, payload, syncKey) {
        if (method !== 'git/pull' || (payload != null && payload.setUpstream != null)) {
          return runOpApply(method, payload, syncKey)
        }
        /* work 还没读到（面板首帧）：上游未知，照旧直接 pull —— 别在旧数据上猜。 */
        if (work == null || work.ok !== true || text(work.upstream).length > 0) {
          return runOpApply(method, payload, syncKey)
        }
        /* refs 还没读到过（或上次读失败）：先读一次再判断（别弹空窗）；读不动就按
           老路直接 pull，git 的拒绝原话照旧上屏。 */
        if (refs == null || refs.ok !== true) {
          return callHost('git/refs', base(appliedRepo)).then(function (data) {
            setRefs(data)
            /* 刚读过一次：再读不动就直接拉（alreadyReadRefs 挡住第二次补读）。 */
            return decidePull(data, payload, syncKey, true)
          }, function () {
            return runOpApply(method, payload, syncKey)
          })
        }
        return decidePull(refs, payload, syncKey)
      }

      /* ── ↑ 左键 = 推送优先 + 失败自动补救（只一轮）──

         PRD（`.dsh/tmp/product/顶栏同步按钮/PRD.md`）第 3 节：先 git push，推成功就
         结束；推失败才看 git 的报错，按 remedyPlanOf 分类：

           · retry-pull    ← 远端有你没有的提交（非快进 / [rejected] / fetch first /
                             remote contains work）。按**项目级补救方式**拉取一次
                             （merge → git pull，rebase → git pull --rebase），拉成功
                             后再 push 一次。第二推仍是普通 push，绝不 --force。
           · setup-upstream ← 没有上游：这一支在 runOpApply 的 push 失败回调里已经
                             走完了（pushRetryPlanOf：设置开着就补一次 -u 推送，没开
                             就立右栏横幅），这里不重复做，也不再往错误条上补话。
           · none          ← 认证 / 权限 / 钩子 / 网络：一次都不重试，错误条 = git 的
                             原话 + 「（没有做任何自动补救）」。
           · already-remedied ← 这一轮已经补救过：不再补救（防循环）。

         **只做一轮**：推 → 拉 → 推，到此为止。第二次推还是失败就直接报错，不再拉、
         不再推 —— 自动的事必须有界。

         拉取那一步不新写规则：走既有的 runOp（里面有 pullPlanOf 的上游兜底），所以
         「分支还没有上游」时会进上游选择层 —— 同步就此停下，告诉读者先选好远端分支
         并拉取，再按一次。 */
      const runPushThenRemedy = function () {
        return runSync('push', function () {
          return runOp('git/push', null, 'push').then(function (first) {
            const got = first == null ? { ok: false, reply: null, stop: '' } : first
            if (got.ok === true) {
              setOkNote('推送完成：已推送当前分支')
              return null
            }
            /* 补救方式与它那一格配置都按「面板此刻真正在看的仓库」取（effectiveRepo，
               与 ↑ 右键子菜单同一份口径）：新会话里 appliedRepo 还是空串时，读者刚在
               右键里点的那一格才认得出来 —— 否则这里回落成全局，眼前点的「变基拉取」
               会被静默无视。 */
            const plan = remedyPlanOf({
              message: commandDetail(got.reply),
              mode: repoRemedyOf(effectiveRepo),
              alreadyRemedied: false,
            })
            if (plan.kind === 'setup-upstream') {
              /* 已在 push 的失败回调里走完（-u 补推或「需要上游」横幅），这里不再
                 动作、也不往错误条上补「没有补救」—— 那句是给不可自愈的错说的。 */
              return null
            }
            if (plan.kind === 'already-remedied') return null
            if (plan.kind === 'none') {
              setError(syncRemedyNoneNote(commandDetail(got.reply)))
              return null
            }
            /* retry-pull：按项目级补救方式拉一次（merge 带 merge:true，rebase 带
               rebase:true，跟随全局两个都不带、让 pullRebase 说了算；请求体由
               remedyPullPayloadOf 一份给出，argv 在 Host 成形）。 */
            const pullPayload = remedyPullPayloadOf(effectiveRepo)
            return runOp('git/pull', pullPayload, 'pull').then(function (pulled) {
              const got2 = pulled == null ? { ok: false, reply: null, stop: '' } : pulled
              if (got2.ok !== true) {
                if (got2.stop === 'pick') {
                  setError('推送被远端拒绝（远端有你没有的提交），但这个分支还没有上游 —— '
                    + '先在下方选好远端分支并拉取，再按一次 ↑（这次没有再次推送）')
                  return null
                }
                setError(syncRemedyPullFailNote(commandDetail(got2.reply)))
                return null
              }
              return runOp('git/push', null, 'push').then(function (second) {
                const got3 = second == null ? { ok: false, reply: null, stop: '' } : second
                if (got3.ok === true) {
                  setOkNote(syncRemedyDoneNote(plan.mode))
                  return null
                }
                /* 第二推失败：不再补救，只报 git 的原话。 */
                setError(commandDetail(got3.reply) || '推送失败')
                return null
              })
            })
          })
        })
      }

      const startDrag = function (axis) {
        return function (event) {
          if (event.button != null && event.button !== 0) return
          event.preventDefault()
          event.stopPropagation()
          const node = panelNode
          if (node == null) return
          const doc = node.ownerDocument
          const view = doc != null ? doc.defaultView : null
          const startX = event.clientX
          const startY = event.clientY
          const startW = node.offsetWidth
          const startH = node.offsetHeight
          const maxW = view != null ? view.innerWidth - 24 : 2400
          const maxH = view != null ? view.innerHeight - 24 : 1600
          const clampW = function (value) { return Math.round(value < 420 ? 420 : (value > maxW ? maxW : value)) }
          const clampH = function (value) { return Math.round(value < 220 ? 220 : (value > maxH ? maxH : value)) }
          const onMove = function (move) {
            const next = { w: panelSize.w, h: panelSize.h }
            /* the panel stays centred, so one pixel of edge travel is two pixels
               of width */
            if (axis === 'w' || axis === 'e' || axis === 'nw' || axis === 'ne') {
              const delta = (axis === 'e' || axis === 'ne' ? move.clientX - startX : startX - move.clientX) * 2
              next.w = clampW(startW + delta)
            }
            if (axis === 'n' || axis === 'nw' || axis === 'ne') {
              next.h = clampH(startH + (startY - move.clientY))
            }
            publishPanelSize(next)
          }
          const onUp = function () {
            if (doc != null) {
              doc.removeEventListener('pointermove', onMove)
              doc.removeEventListener('pointerup', onUp)
              doc.removeEventListener('pointercancel', onUp)
            }
            savePanelSize(doc)
          }
          if (doc != null) {
            doc.addEventListener('pointermove', onMove)
            doc.addEventListener('pointerup', onUp)
            doc.addEventListener('pointercancel', onUp)
          }
        }
      }

      const submitPrompt = function () {
        if (prompt == null) return
        const kind = prompt.kind
        const value = prompt.value.trim()
        if (value.length === 0) return
        /* 分支行右键菜单的两个输入框：「新建分支…」以右键那条为起点（prompt.at 钉着
            它），确认即建好并切过去（git/branch-create 的 at 形状）；「重命名分支…」
            的旧名钉在 prompt.name 上 —— 输入框改的只是 value，旧名不能跟着漂。两个
            动作的仓库都随 prompt.repo 落回右键那一行自己的仓库（ctxRun 同一条路）。 */
        if (kind === 'branch-at') {
          setPrompt(null)
          ctxRun('git/branch-create', { name: value, at: text(prompt.at) }, text(prompt.repo), '新建分支失败', function () {
            setOkNote('已新建分支 ' + value + '（以 ' + text(prompt.at) + ' 为起点）并切了过去')
          })
          return
        }
        if (kind === 'branch-rename') {
          setPrompt(null)
          ctxRun('git/branch-rename', { name: text(prompt.name), to: value }, text(prompt.repo), '重命名分支失败', function () {
            setOkNote('已把分支 ' + text(prompt.name) + ' 重命名为 ' + value)
          })
          return
        }
        const at = selected !== null ? selected : ''
        setPrompt(null)
        if (kind === 'tag') runOp('git/tag', { name: value, at: at })
        else runOp('git/branch-create', { name: value, at: at })
      }

      React.useEffect(function () {
        if (!repoOk || props.ready !== true) return undefined
        let alive = true
        /* 生效仓库报一声（10-state.js 的 markBranchHighlightScope）：真换了仓库就把
           别的仓的高亮格清掉（切仓库即失效）；同一仓库的重入在那一头被挡住，不清。 */
        markBranchHighlightScope(appliedRepo)
        /* 首帧垫底（63-storedlists.js 的盘账）：内存里还没有这个仓库的账（刷新后
           必然如此，或刚从别的仓库切过来）就先把盘上那份摆上去画。RPC 照发，答复
           一到整个盖掉 —— 盘账只管「首帧不空」，已持有同一仓库的 ok 内存账时不许
           被盘上那份覆盖（盘账只旧不新）。 */
        const seed = appliedRepo.length > 0 ? refsTreeStored.get(appliedRepo) : null
        if (seed != null) {
          setRefs(function (previous) {
            if (previous != null && previous.ok === true && text(previous.repo) === appliedRepo) return previous
            return seed
          })
        }
        callHost('git/refs', base(appliedRepo)).then(function (data) {
          if (alive !== true) return
          /* 内容级去重：与内存现账逐字一致就不 setRefs（重画抖动停掉）；盘账的
             put 自己再比一次，一致就不落盘。答复 ok!==true 维持照画现状，另外删
             该仓的盘账条目 —— 仓库读不动了，不许在下一次刷新还魂（运输层失败不
             删：与 chip 的分支名同一套规矩）。 */
          setRefs(function (previous) {
            if (previous != null && sameStoredJSON(previous, data)) return previous
            return data
          })
          if (data != null && data.ok === true) refsTreeStored.put(appliedRepo, data)
          else refsTreeStored.drop(appliedRepo)
          /* fetch 新分支的结算口（10-state.js）：挂起的 fetch 基线在这里被这份答复
             消费 —— 内容变没变都要走这一步（setRefs 的去重只管重画；「fetch 之后
             refs 恰好没变」的那次 fetch 也要把基线收掉，否则它会一直挂着等下一份）。 */
          settleBranchFetch(appliedRepo, data)
        }).catch(function (failure) {
          if (alive) setError(failureText(failure))
        })
        return function () { alive = false }
      }, [appliedRepo, repoOk, freshAt, props.ready])

      /* 多选时左栏按仓库分组，每个选中仓库各要一份自己的 ref 表。Host 那边按仓库缓存
         这份读（invalidateRepo 同一套失效），所以这里每次 selection/refresh 直接问，
         便宜的命中不用省。 */
      const [repoRefs, setRepoRefs] = React.useState({})
      React.useEffect(function () {
        if (tab !== 'log' || props.ready !== true || logSelKey.length === 0) return undefined
        let alive = true
        const repos = logSelKey.split('\u0000')
        /* 首帧垫底（63-storedlists.js 的盘账）：多选里内存还没有 ok 账的仓库，先把
           盘上那份种进去 —— 刷新后或换一组选中的第一帧，分组头下面就有分支行。
           各仓的 git/refs 照发，答复到了按内容决定盖不盖。 */
        setRepoRefs(function (previous) {
          let next = previous
          for (let i = 0; i < repos.length; i += 1) {
            const repo = repos[i]
            const current = next[repo]
            if (current != null && current.ok === true) continue
            const hit = refsTreeStored.get(repo)
            if (hit == null) continue
            if (next === previous) next = Object.assign({}, previous)
            next[repo] = hit
          }
          return next
        })
        for (let i = 0; i < repos.length; i += 1) {
          const repo = repos[i]
          callHost('git/refs', { sessionId: sessionId, repo: repo }).then(function (data) {
            if (alive !== true) return
            /* 内容级去重（63-storedlists.js）：与该仓内存现账逐字一致就不写 state
               也不落盘 —— 各仓答复先来后到，互不牵连。ok!==true 删该仓盘账条目。 */
            setRepoRefs(function (previous) {
              const current = previous[repo]
              if (current != null && sameStoredJSON(current, data)) return previous
              const next = Object.assign({}, previous)
              next[repo] = data
              return next
            })
            if (data != null && data.ok === true) refsTreeStored.put(repo, data)
            else refsTreeStored.drop(repo)
            /* fetch 新分支的结算口（多选这半）：生效仓库 fetch 后 bump，这里也会跟着
               重读 —— 生效仓库的答复多半先从上面那条 effect 到达，arm 在那头已被
               消费，这里对同一仓库的第二次 settle 自然落空；若该仓库只在多选列表里
               被读到（比如面板刚切进多选的那一拍），这一口就是唯一的结算机会。 */
            settleBranchFetch(repo, data)
          }).catch(function (failure) {
            /* 一份 ref 表读不动不该连别的组也不画：记进日志，那一组显示「无法读取
               分支」。 */
            console.error('dsh-git-idea: could not read refs of ' + repo, failureText(failure))
            if (alive !== true) return
            refsTreeStored.drop(repo)
            setRepoRefs(function (previous) {
              const next = Object.assign({}, previous)
              next[repo] = { ok: false, local: [], current: [], remote: [] }
              return next
            })
          })
        }
        return function () { alive = false }
      }, [logSelKey, tab, freshAt, props.ready])

      /* ── 工作树块（25-worktree.js）的读数：永远跟随生效仓库 ──

         依赖与上面 git/refs 那条 effect 同一组：
           · appliedRepo —— 一切「切生效仓库」的路径（仓库块单击行、说明页「打开这个
             目录」、多选分组头单击、分支行双击的 pickBranch）最后都落在 setAppliedRepo
             上，这里跟着换仓库重读，整块换数据；
           · freshAt（reloadAt 的可见版）—— ⟳、变更 git 命令后的 bump、watcher 签名
             变化都推它；Host 那边每次整仓失效本来就把 'worktrees' 一格一起作废
             （65-worktree.js），重读拿到的必是新账；
           · repoOk / props.ready —— 不是仓库、面板没就绪时不读。
         失败不上横幅：答复 ok:false（非仓库、git 读不动）与运输层失败都折成
         ok:false 的占位，块自己退化成灰说明行 —— 工作树是辅助信息，error 位一次
         只说一件事的规矩不给它挤（catch 里只留一行控制台）。 */
      const [worktrees, setWorktrees] = React.useState(null)
      React.useEffect(function () {
        if (!repoOk || props.ready !== true) return undefined
        let alive = true
        /* 首帧垫底（63-storedlists.js 的盘账），与上面 git/refs 那条同一套：内存里
           还没有这个仓库的账就先画盘上那份，RPC 照发，答复一到整个盖掉。 */
        const seed = appliedRepo.length > 0 ? worktreesStored.get(appliedRepo) : null
        if (seed != null) {
          setWorktrees(function (previous) {
            if (previous != null && previous.ok === true && text(previous.repo) === appliedRepo) return previous
            return seed
          })
        }
        callHost('git/worktrees', base(appliedRepo)).then(function (data) {
          if (alive !== true) return
          /* 内容级去重：与内存现账逐字一致就不 setWorktrees；put 内部对盘账再比
             一次，一致就不落盘。答复 ok!==true 删该仓盘账条目（运输层失败不删）。 */
          setWorktrees(function (previous) {
            if (previous != null && sameStoredJSON(previous, data)) return previous
            return data
          })
          if (data != null && data.ok === true) worktreesStored.put(appliedRepo, data)
          else worktreesStored.drop(appliedRepo)
        }).catch(function (failure) {
          console.error('dsh-git-idea: could not read worktrees', failureText(failure))
          if (alive) setWorktrees({ ok: false, repo: appliedRepo.length > 0 ? appliedRepo : null, error: 'unavailable', worktrees: [] })
        })
        return function () { alive = false }
      }, [appliedRepo, repoOk, freshAt, props.ready])

      /* ── worktree 主目录（git/wt-main）的读数：与上面 worktrees 同一组依赖 ──

         生效仓库是链接工作区（worktree/子模块）时，worktree 块的「主目录」行、配置
         页仓库组的「worktree 主目录」下级组吃的都是这一份。失败折成 ok:false 占位、
         不上横幅 —— 与 worktrees 同一个格调（辅助读数，error 位一次只说一件事）。
         git/wt-main-save 那边（配置页保存）在 Host 侧已按 tag 失效 'wt-main' 一格，
         这里保存成功后 props.onChanged() → bump() 推 freshAt，effect 重读拿到的必是
         新账。 */
      /* ── GitHub Actions 页签的显示判定（71-gh-pane.js）──

         origin 是不是 github.com 要问远端（git/remotes，74-identity.js 的
         remotesSnapshot：一条 `git remote -v`，Host 不缓存）；ghRepos 里这个工作区
         配了 owner/repo 覆盖时无条件显示，不用问。判定是打开页签之前的事，所以这
         条读挂在面板级（仓库一换就重问），不是页签挂了才读 —— 那样按钮永远等不到
         该不该出现的答案。 */
      const [ghRemoteSnap, setGhRemoteSnap] = React.useState(null)
      React.useEffect(function () {
        if (!repoOk || props.ready !== true) return undefined
        let alive = true
        setGhRemoteSnap(null)
        callHost('git/remotes', base(appliedRepo)).then(function (data) {
          if (alive !== true) return
          setGhRemoteSnap(data)
        }, function () {
          if (alive !== true) return
          setGhRemoteSnap({ ok: false, insideRepo: false, remotes: [] })
        })
        return function () { alive = false }
      }, [appliedRepo, repoOk, sessionId, props.ready])
      /* 「Actions」页签的显示判定：ghRepos 里这个工作区配了覆盖就无条件显示；
         否则要 origin 是 github.com（ghRemotesHaveGithub 读上面那条 git/remotes
         答复）。远端还没读到时不显示 —— 按钮晚到一帧没关系，不该出现的按钮先闪
         一下才有关系。声明跟着 ghRemoteSnap 走（先声明后使用，TDZ 教过一遍了）。 */
      const ghTabVisible = ghOverrideOfConfig(plugin, effectiveRepo).length > 0
        || (ghRemoteSnap != null && ghRemoteSnap.ok === true && ghRemoteSnap.insideRepo === true
          && ghRemotesHaveGithub(ghRemoteSnap.remotes))
      const [wtMain, setWtMain] = React.useState(null)
      React.useEffect(function () {
        if (!repoOk || props.ready !== true) return undefined
        let alive = true
        callHost('git/wt-main', base(appliedRepo)).then(function (data) {
          if (alive) setWtMain(data)
        }).catch(function (failure) {
          console.error('dsh-git-idea: could not read worktree main', failureText(failure))
          if (alive) setWtMain({ ok: false, repo: appliedRepo.length > 0 ? appliedRepo : null, error: 'unavailable' })
        })
        return function () { alive = false }
      }, [appliedRepo, repoOk, freshAt, props.ready])

      /* ── 工作树页（26-wtreepane.js）的读数：面板打开后台预读，之后全走 bump ──

          生成与刷新的时机完全学命令页那套（readCmdLog 那块的同一副骨架）：
            · null = 这个会话还没有读数，第一次生成发生在面板打开那一刻的后台预读
              里 —— 不用先切到这一页；面板藏着时不发读（open 位放掉，下次打开算
              新的刷新时机）。
            · freshAt —— ⟳、变更 git 命令后的 bump、watcher 签名变化都推它；宿主那
              头每次整仓失效本来就把各仓的 'worktrees' 一格一起作废
              （65-worktree.js），聚合读重跑拿到的必是新账。
            · 生效仓库一换（effectiveRepo）—— 行上的 isEffective 高亮与生效组的
              ↑↓ 徽章都要跟着换；宿主各仓的读缓存热时这次重读毫秒级。
          只有这一页开着才为后两条补读 —— 读者没在看，就让它一直旧着，切过来那一
          刻自然补上（命令页同一条规矩）。手里已有清单就绝不清空、绝不置 loading
          （refreshing 只挂一句轻的），失败不顶掉清单（错误原话记进读数，清单照常
          能用 —— 命令页后台刷新失败的同一处理）。 */
      const [wtreeData, setWtreeData] = React.useState(null)
      const [wtreeBox] = React.useState(function () { return { seq: 0, opens: 0, open: false } })
      const readWtreeTree = function (at, opens) {
        wtreeBox.seq += 1
        const seq = wtreeBox.seq
        setWtreeData(function (previous) {
          if (previous != null && previous.sessionId === sessionId) {
            return Object.assign({}, previous, { at: at, opens: opens, refreshing: true })
          }
          return { sessionId: sessionId, loading: true, at: at, opens: opens }
        })
        const request = { sessionId: sessionId }
        if (effectiveRepo.length > 0) request.repo = effectiveRepo
        callHost('git/worktree-tree', request).then(function (data) {
          if (seq !== wtreeBox.seq) return
          setWtreeData(function (previous) {
            if (previous != null && previous.sessionId !== sessionId) return previous
            if (data != null && data.ok === true) {
              /* 内容级去重（63-storedlists.js 同一思路）：组树没变就不重画 ——
                 ⟳ / watcher 触发的重读在内容没变时静默落地。 */
              if (previous != null && Array.isArray(previous.groups) === true
                && previous.effective === data.effective && previous.workspace === data.workspace
                && sameStoredJSON(previous.groups, data.groups) === true) {
                return Object.assign({}, previous, { at: at, opens: opens, refreshing: false })
              }
              return Object.assign({}, data, { sessionId: sessionId, at: at, opens: opens, refreshing: false })
            }
            const said = data != null && text(data.error).length > 0 ? text(data.error) : '读不了仓库清单'
            if (previous != null && Array.isArray(previous.groups) === true) {
              return Object.assign({}, previous, { at: at, opens: opens, refreshing: false, error: said })
            }
            return { sessionId: sessionId, error: said, at: at, opens: opens }
          })
        }, function (failure) {
          if (seq !== wtreeBox.seq) return
          const said = failureText(failure)
          setWtreeData(function (previous) {
            if (previous != null && previous.sessionId !== sessionId) return previous
            if (previous != null && Array.isArray(previous.groups) === true) {
              return Object.assign({}, previous, { at: at, opens: opens, refreshing: false, error: said })
            }
            return { sessionId: sessionId, error: said, at: at, opens: opens }
          })
        })
      }
      React.useEffect(function () {
        if (props.active !== true || props.ready !== true) {
          /* 藏着不发读；把「开着」放掉，下次再打开又算一次新的刷新时机。 */
          wtreeBox.open = false
          return undefined
        }
        if (wtreeBox.open !== true) {
          wtreeBox.open = true
          wtreeBox.opens += 1
        }
        if (wtreeData === null || wtreeData.sessionId !== sessionId) {
          readWtreeTree(freshAt, wtreeBox.opens)
          return undefined
        }
        if (wtreeData.opens !== wtreeBox.opens) {
          readWtreeTree(freshAt, wtreeBox.opens)
          return undefined
        }
        /* at 落后于 freshAt（仓库 bump 过）或生效仓库换了，且这一页正开着：补读。
           生效仓库的比对按 repoGroupPath 归一（尾斜杠两种写法是同一个目录），空串
           （生效仓库还没落定）不参与 —— 免得追着「宿主答的会话工作区」空转。 */
        const wtreeEffectiveNow = repoGroupPath(effectiveRepo)
        if ((wtreeData.at !== freshAt
          || (wtreeEffectiveNow.length > 0 && wtreeData.effective !== wtreeEffectiveNow)) && tab === 'wtree') {
          readWtreeTree(freshAt, wtreeBox.opens)
        }
        return undefined
      }, [props.active, props.ready, sessionId, wtreeData, freshAt, effectiveRepo, tab])

      /* 分支树里双击分支。repo 为空 = 今天的单仓库树，行为一字不差；带仓库 = 多选
         分组里双击「切到那个仓库并只看这个分支」—— 两步并成一步，否则在多选视图里
         双击一个分支什么都不发生，看起来就像双击坏了。 */
      const pickBranch = function (repo, name) {
        if (repo.length === 0) {
          setAllRefs(false)
          setActiveRef(name)
          return
        }
        setRepoSelection(sessionId, 'log', [])
        applyRepo(repo)
        loadWork(repo)
        setAllRefs(false)
        setActiveRef(name)
      }

      /* shortlog walks the entire history, so it is deferred until the history
         tab can actually show the author dropdown. The changes tab never needs
         it, and the Host caches it once fetched. */
      React.useEffect(function () {
        if (!repoOk || props.ready !== true || tab !== 'log') return undefined
        let alive = true
        callHost('git/authors', base(appliedRepo)).then(function (data) {
          if (alive) setAuthors(data)
        }).catch(function () {
          if (alive) setAuthors(null)
        })
        return function () { alive = false }
      }, [appliedRepo, repoOk, tab, freshAt, props.ready])

      /* ── 命令页的读数：弹窗打开就预读，之后所有刷新都走后台异步 + 增量合并 ──

         过去是「第一次切到那页才读，每次重读整表翻新」：读者切过来先看一页
         「正在读取命令记录…」，答复到了 500 条列表整个重摆一遍。现在生成挪到弹窗
         打开那一刻（后台、不等切页），之后的每个刷新时机（切到命令页、这页开着时
         仓库 bump、点「重新读取」）都走同一条后台路：手里已有这个会话的列表就绝不
         清空、绝不置 loading，读完按行身份增量合并 —— 屏上只多出新的几行、正在跑的
         行补上退出码。

         与其它「切到那页才读」的读一样，这里不因切走页签作废在飞的那次读：读一遍
         不该白读。答复落地全走函数式 setState，基于**最新**的 state 合并 —— 在飞
         期间 liveBus 插进来的行不会被旧闭包里的旧列表覆盖回去；sessionId 对不上时
         原样返回（那是换会话前留下的读数，谁也不许动它）。

         「重新读取」与打开预读、切页补读、bump 补读走的是同一条路：Host 那边只有
         「把面板记录取一遍」一件事（76-cmdlog.js），没有需要强制的全量扫描。 */
      const readCmdLog = function (at, opens) {
        cmdLogBox.seq += 1
        const seq = cmdLogBox.seq
        /* 首帧垫底（63c-cmdlogstore.js）：盘上这个工作区上次那份快照，先画出来。
           RPC 下面照发 —— 不拦读、不省读、不加轮询与定时器。盘账只在「手里还没有
           任何列表」的那一格用；同一会话手里已有列表时一次都不读盘。 */
        const seed = cmdLogCacheWorkspace.length > 0 ? cmdlogStoreLayer.get(cmdLogCacheWorkspace) : null
        setCmdLog(function (previous) {
          if (previous == null || previous.sessionId !== sessionId) {
            if (seed != null) {
              return {
                sessionId: sessionId, commands: seed.rows, truncated: seed.clipped,
                at: at, opens: opens, fromCache: true, cacheIds: seed.rows.map(function (one) { return String(one.id) }),
              }
            }
            return { sessionId: sessionId, loading: true, at: at, opens: opens }
          }
          /* 同一会话手里已有列表 → 后台刷新：列表原样留着，只挂 refreshing。
             还没有任何列表（第一次生成）才整页「正在读取命令记录…」。 */
          if (Array.isArray(previous.commands) === true) {
            return Object.assign({}, previous, { at: at, opens: opens, refreshing: true })
          }
          if (seed != null) {
            return {
              sessionId: sessionId, commands: seed.rows, truncated: seed.clipped,
              at: at, opens: opens, refreshing: true, fromCache: true,
              cacheIds: seed.rows.map(function (one) { return String(one.id) }),
            }
          }
          return { sessionId: sessionId, loading: true, at: at, opens: opens }
        })
        callHost('git/command-log', { sessionId: sessionId, limit: 500 }).then(function (data) {
          if (seq !== cmdLogBox.seq) return
          /* 盘账的写入口（63c-cmdlogstore.js）：ok 答复按工作区落一格（put 内部再清洗
             一遍、运行中的行丢掉、超预算就不写盘）；ok:false（读不了记录）删掉该
             工作区的格并落盘；data 为空不当作业务失败（运输层失败走下面那个 catch，
             同样不删，让下次刷新还有垫底）。工作区优先用答复里的（宿主刚从会话解出
             来的权威路径），没有才用渲染期这份。 */
          const replyWorkspace = data != null && text(data.workspace).length > 0
            ? text(data.workspace)
            : cmdLogCacheWorkspace
          if (replyWorkspace.length > 0) {
            if (data != null && data.ok === true) {
              cmdlogHintPut(sessionId, replyWorkspace)
              cmdlogStoreLayer.put(replyWorkspace, Array.isArray(data.commands) ? data.commands : [], { clipped: data.truncated === true })
            } else if (data != null) {
              /* ok:false 时宿主多半连工作区都没解出来（data.workspace 为空）：
                 把这个会话可能对应的几个工作区都删一遍（答复里的、仓库清单已经
                 解出来的、这条读发起时手里那份、指针里记的）。宁多删一格空盘，
                 也不让错的记录在下一次刷新还魂。 */
              const dropKeys = [replyWorkspace, cmdLogBox.workspace, cmdLogCacheWorkspace, cmdlogHintGet(sessionId)]
              const seenDrop = {}
              for (let i = 0; i < dropKeys.length; i += 1) {
                const one = text(dropKeys[i])
                if (one.length === 0 || seenDrop[one] === true) continue
                seenDrop[one] = true
                cmdlogStoreLayer.drop(one)
              }
            }
          }
          setCmdLog(function (previous) {
            if (previous == null || previous.sessionId !== sessionId) return previous
            /* ok:false（确定不了会话工作区、RPC 本身失败……）是「读得了答复、读不了
               记录」：原话在 data.error 里，折成空列表就成了「这个面板没跑过 git」。 */
            if (data == null || data.ok !== true) {
              const said = data != null && text(data.error).length > 0 ? text(data.error) : '读不了命令记录'
              /* 手里有列表：错误不顶掉列表 —— 原话记进读数，画的事归 57-cmdlog.js
                 （挂在列表上方）；只有首读就失败才整页只显错误。 */
              if (Array.isArray(previous.commands) !== true) {
                return { sessionId: sessionId, error: said, at: at, opens: opens }
              }
              return Object.assign({}, previous, { at: at, opens: opens, refreshing: false, error: said })
            }
            /* 盘账垫出来的那几行在真答复面前整份换掉：只把它们从旧列表里摘出去
               （在飞期间实时推送插进来的新行保留），再按行身份与答复合并。同一条命令
               不会因为「盘上一份 + 答复一份」画两遍（id 相同，cmdlogMergeRows 去重）。 */
            let base = previous.commands
            if (Array.isArray(previous.cacheIds) === true) {
              const cached = {}
              for (let i = 0; i < previous.cacheIds.length; i += 1) cached[previous.cacheIds[i]] = true
              base = (Array.isArray(base) ? base : []).filter(function (one) {
                return one == null || cached[String(one.id)] !== true
              })
            }
            return {
              sessionId: sessionId,
              /* 增量合并，不是整表翻新：同 key 新答复为准，旧独有的行保留 */
              commands: cmdlogMergeRows(base, Array.isArray(data.commands) ? data.commands : [], CMDLOG_LIVE_MAX),
              truncated: data.truncated === true,
              at: at,
              opens: opens,
              refreshing: false,
            }
          })
        }, function (failure) {
          if (seq !== cmdLogBox.seq) return
          /* 运输层失败（请求本身没回来）：盘账一个字节都不删，让下次刷新还有垫底。 */
          setCmdLog(function (previous) {
            if (previous == null || previous.sessionId !== sessionId) return previous
            const said = failureText(failure)
            if (Array.isArray(previous.commands) !== true) {
              return { sessionId: sessionId, error: said, at: at, opens: opens }
            }
            return Object.assign({}, previous, { at: at, opens: opens, refreshing: false, error: said })
          })
        })
      }

      /* 工作区路径晚于面板首帧落地（仓库清单是异步扫回来的）：落地那一刻先看盘上
         有没有这个工作区的快照，有就补画 —— 此时 git/command-log 可能还在飞，也可能
         已经答完（那就不需要垫）。与上面 readCmdLog 里的垫底是同一格，不会重复：
         手里已有 commands 就直接返回。 */
      React.useEffect(function () {
        if (props.active !== true || props.ready !== true) return undefined
        if (cmdLogCacheWorkspace.length === 0) return undefined
        const seed = cmdlogStoreLayer.get(cmdLogCacheWorkspace)
        if (seed == null) return undefined
        setCmdLog(function (previous) {
          if (previous != null && previous.sessionId === sessionId
            && (Array.isArray(previous.commands) === true || previous.error != null)) return previous
          return {
            sessionId: sessionId, commands: seed.rows, truncated: seed.clipped,
            at: freshAt, opens: cmdLogBox.opens, fromCache: true,
            cacheIds: seed.rows.map(function (one) { return String(one.id) }),
          }
        })
        return undefined
      }, [props.active, props.ready, sessionId, cmdLogCacheWorkspace])

      /* 工作区路径的权威值一旦落地就记进 box：命令记录答复可能比仓库清单晚，答复
         里又不一定带 workspace（ok:false 就带不了），落盘 / 删格要有这个值兜底。
         放 effect 里而不是渲染期，纯为了不写渲染副作用。 */
      React.useEffect(function () {
        if (cmdLogWorkspace.length > 0) cmdLogBox.workspace = cmdLogWorkspace
      }, [cmdLogWorkspace])

      /* 什么时候该发读：手里那份读数「过期」了才发 —— 过期有三种形状，各有各的
         时机。换会话（对不上 sessionId）：当作未读，重新生成；新的一次打开（读数
         是在第几次打开时发起的，比不上当前的次数）：每次打开都算一次刷新时机，预读
         就从这里发生，不等读者切页 —— 这两条都不看页签，面板默认开在「历史」，预读
         要照发；打开之后过的期（at 落后于 freshAt，即仓库 bump 过）：只有命令页
         开着才补读 —— 读者没在看这一页，就让它一直旧着，切过来那一刻自然补上。
         切走再切回、期间没有 bump 也没有重开：读数既新又是这次打开里发起的，什么
         都不发。 */
      React.useEffect(function () {
        if (props.active !== true || props.ready !== true) {
          /* 藏着不发读；把「开着」放掉，下次再打开又算一次新的刷新时机。 */
          cmdLogBox.open = false
          return undefined
        }
        if (cmdLogBox.open !== true) {
          cmdLogBox.open = true
          cmdLogBox.opens += 1
        }
        if (cmdLog === null || cmdLog.sessionId !== sessionId) {
          readCmdLog(freshAt, cmdLogBox.opens)
          return undefined
        }
        if (cmdLog.opens !== cmdLogBox.opens) {
          readCmdLog(freshAt, cmdLogBox.opens)
          return undefined
        }
        if (cmdLog.at !== freshAt && tab === 'cmdlog') {
          readCmdLog(freshAt, cmdLogBox.opens)
          return undefined
        }
        return undefined
      }, [props.active, props.ready, sessionId, cmdLog, freshAt, tab])

      /* ── 命令页的实时推送（真包的 client-pre.js 提供 liveBus；bridge 版没有，
         typeof 守卫让它安静跳过，面板照旧靠整读）──

         Host 在面板每次变更命令开始/结束时广播（77-cmdrec.js），这里把消息缝进手里
         的列表：cmdlog-start 走和答复同一条增量合并路（57-cmdlog.js 的
         cmdlogMergeRows，按行身份去重/原地更新）—— 不再无条件 unshift：刚开的命令
         多半已经在最近一次答复里了，再前插一次就是两行；合并还会把它摆到 time 降序
         该在的位置（最新，自然在最前）。cmdlog-exit 按 id 就地改退出码（带 ms 时
         连耗时一起，老宿主的推送没有 ms 就只改退出码 —— 向后兼容）。函数式
         setState 保证缝合落在最新的列表上，不与在飞的答复互相覆盖。 */
      React.useEffect(function () {
        if (typeof liveBus === 'undefined' || liveBus == null || typeof liveBus.subscribe !== 'function') return undefined
        return liveBus.subscribe(function (message) {
          if (message == null || typeof message !== 'object') return
          setCmdLog(function (previous) {
            if (previous == null || previous.sessionId !== sessionId) return previous
            if (message.kind === 'cmdlog-start') {
              const entry = message.entry
              if (entry == null || typeof entry !== 'object' || entry.id == null) return previous
              if (Array.isArray(previous.commands) !== true) return previous
              return Object.assign({}, previous,
                { commands: cmdlogMergeRows(previous.commands, [entry], CMDLOG_LIVE_MAX) })
            }
            if (message.kind === 'cmdlog-exit') {
              if (Array.isArray(previous.commands) !== true) return previous
              let moved = false
              const next = previous.commands.map(function (one) {
                if (one == null || one.id !== message.id) return one
                moved = true
                return Object.assign({}, one, {
                  exitCode: typeof message.exitCode === 'number' ? message.exitCode : null,
                  durationMs: typeof message.ms === 'number' ? message.ms : (one != null ? one.durationMs : null),
                })
              })
              return moved === true ? Object.assign({}, previous, { commands: next }) : previous
            }
            return previous
          })
        })
      }, [sessionId])

      React.useEffect(function () {
        if (props.ready !== true) return undefined
        /* 换了仓库：屏幕上那份快照是别人的，只能整棵树重读一次。同一个仓库上的一次
           bump（仓库在屏幕底下动过了）问的是屏上那些路径 —— 见 readChanges。标签页
           不进这个判据：从「历史」切到「变更」不改变工作区是什么样。 */
        if (panelBox.repo !== appliedRepo) {
          panelBox.repo = appliedRepo
          panelBox.needFull = true
        }
        readChanges()
        return undefined
      }, [appliedRepo, tab, freshAt, props.ready, sessionId])

      /* A read that came back “not a repository” while the session was still
         being resolved must not be the last word: closing and reopening the
         panel asks again. A working repository keeps its snapshot — that is
         what makes reopening instant — so only a failed verdict is retried. */
      React.useEffect(function () {
        if (props.active !== true || props.ready !== true) return
        if (work == null || work.ok === true) return
        readChanges()
      }, [props.active, props.ready])

      /* ── 整棵树的那只时钟，只在有人看的时候走 ──

         Nothing else notices a file that was clean and has just been modified,
         or a new file in a directory with nothing changed in it. That read is
         seconds on a slow mount, so it happens while the changes tab is the thing
         on screen and nowhere else.

         ── 为什么必须门控「页面藏没藏」──

         过去的判据只有「仓库能读 + 面板开着 + 停在变更页」：浏览器切到后台、标签页
         压在别的窗口底下，这只钟照走，每 `fullReadGapMs(treeCost)`（至少 30 秒、最
         多 5 分钟）一轮。一轮不是一个请求：reloadChanges 先发 git/flush，bump 之后
         又带起身份读 + 整树读，再捎上 refs / 作者 / 图 / 命令页那几次重读 —— 真机
         实测一轮 6 个 RPC。挂机 10 分钟 = 20 轮 ≈ 120 次往返，换来的是一块没人看着
         的屏；读者经代理访问时，一次往返的价钱还要再乘一遍。

         所以：页面藏着就不响（判据复用 30-watch.js 的 livePageHidden —— 同一个口径，
         watcherTick 也是这么判的）。回前台补一次（下一条 effect，只听
         visibilitychange，不排任何定时器）。

         ── 为什么没把「整树」收敛成「屏上那几条路径」──

         这只钟唯一的活就是发现**屏上还没有的行**：本来干净、刚刚被改的文件，或者
         一个干净目录里新出现的文件。路径读（pathsOfInterest 那套）按定义只回答它被
         问到的那几条路径，新的脏路径它永远看不见 —— 把它挂在这只钟上，等于每轮花一
         次往返把屏上已经知道的事再确认一遍，而这一问早就有人问了：30-watch.js 的深
         签名 tick（entry.paths 来自 setWatchPaths，路径就是屏上那些），它同样在页面
         藏着时跳过。屏上那几条路径的「读完就收窄」也已经在用着（一次 bump 之后问
         0.3s，整树 8–10s，见 readChanges）。所以这里保留整树读、把门控做在它身上：
         收敛做不到（收敛了这只钟就没有意义），门控做得到，代价也全在门控上。
         另一个事实：真的挂机回来，落地的是**一次**整树读，而不是攒下的那二十次。 */
      React.useEffect(function () {
        if (!repoOk || props.ready !== true || props.active !== true || tab !== 'changes') return undefined
        return timerOf().interval(function () {
          /* 藏着的这一响不读：欠的那一次由下面「回前台」那条补（补完就不再欠）。 */
          if (livePageHidden() === true) return
          reloadChanges()
        }, fullReadGapMs(treeCost))
      }, [appliedRepo, repoOk, props.active, props.ready, tab, treeCost])

      /* ── 回前台补一次：同一只时钟的欠账，不是第二只时钟 ──

         藏起来的这段时间里上面那只钟没响，而「干净文件刚被改」只有整树读看得见 ——
         不补就等于这段时间什么都没发生。补的方式照抄时钟的那一响（reloadChanges：
         flush 之后整树读一次），但只在**真的欠着**的时候补：距上一次整树读还没到一个
         fullReadGapMs（treeReadDue），说明这一响本来也还没到，切出去三秒又切回来的
         前台往返不该换来一次 8–10s 的整树读 —— 那正是门控要省下的东西。
         已经有一次读在飞（treeCountReading）时也不叠：落地的就是眼下的账，再发一份
         只是把同一条通道排长。
         监听挂在面板自己的 document 上，随 effect 拆（不占插件生命周期，也不新增
         定时器：一次可见性跳变 = 一次判断，多数情况下连一个请求都不发）。 */
      React.useEffect(function () {
        if (!repoOk || props.ready !== true || props.active !== true || tab !== 'changes') return undefined
        const node = panelNode
        const doc = node != null && node.ownerDocument != null
          ? node.ownerDocument
          : (typeof document !== 'undefined' && document != null ? document : null)
        if (doc == null || typeof doc.addEventListener !== 'function') return undefined
        const onVisible = function () {
          if (doc.hidden === true) return
          const snapshot = panelBox.status
          if (snapshot == null || snapshot.ok !== true) return
          const repo = treeKey(snapshot, appliedRepo)
          if (treeReadDue(repo) !== true) return
          if (treeCountReading(repo) === true) return
          reloadChanges()
        }
        doc.addEventListener('visibilitychange', onVisible)
        return function () { doc.removeEventListener('visibilitychange', onVisible) }
      }, [appliedRepo, repoOk, props.active, props.ready, tab])

      /* ── 多选的变更分组：每个选中仓库一份工作区快照 ──

         快照全部走全局那份读数（publishTreeRead/treeRecord）：读过的仓库在这里是
         免费的，chip 和单仓库面板量过的都能直接用；没有快照、或这份快照过期
         （treeReadDue）的仓库才发一次全树读。一次全树读是这条通道上最贵的东西，
         多选不改变这一点 —— 所以只补缺的，不在每次重画时全量重读。 */
      React.useEffect(function () {
        if (tab !== 'changes' || props.ready !== true || changeSelKey.length === 0) return undefined
        let alive = true
        const repos = changeSelKey.split('\u0000')
        for (let i = 0; i < repos.length; i += 1) {
          const repo = repos[i]
          const record = treeRecord(repo)
          if (record !== null && record.status != null && treeReadDue(repo) !== true) continue
          const started = Date.now()
          const finished = treeCountReadStart(repo)
          callHost('git/panel', { sessionId: sessionId, repo: repo }).then(function (reply) {
            finished()
            if (alive !== true || reply == null || reply.ok !== true) return
            publishTreeRead(repo, reply, true, Date.now() - started)
          }, function (failure) {
            finished()
            /* 快照读不下来那一组显示「无法读取这个仓库的变更」，别的组照画；失败
               记进日志，不升到面板的错误横幅 —— 横幅说的是生效仓库的事。 */
            console.error('dsh-git-idea: could not read the working tree of ' + repo, failureText(failure))
          })
        }
        return function () { alive = false }
      }, [changeSelKey, tab, props.ready, freshAt, sessionId])

      /* 多选时只 watch 选中的那几个仓库（不是清单里的全部 —— watcher 是真的在跑
         git 的，多一个仓库就多一份签名核对请求）。深度那半和单仓库一样只在变更页
         正在被看时开，问的路径也是那个仓库自己的脏路径。 */
      React.useEffect(function () {
        if (props.ready !== true || props.active !== true || tab !== 'changes' || changeSelKey.length === 0) return undefined
        const repos = changeSelKey.split('\u0000')
        const stops = []
        for (let i = 0; i < repos.length; i += 1) {
          stops.push(watchRepo(repos[i], sessionId, bump, true))
          setWatchPaths(repos[i], sessionId, treeReadPaths(repos[i]))
        }
        return function () { for (let i = 0; i < stops.length; i += 1) stops[i]() }
      }, [changeSelKey, tab, props.active, props.ready, sessionId])

      React.useEffect(function () {
        /* 不在历史页 / 这一页还读不动：屏上那枚轻提示立刻撤掉 —— 切页签离开历史
           页、仓库失效、面板还没 ready 都走这一句（转圈不带去别的页面）。 */
        if (!repoOk || props.ready !== true || tab !== 'log') { logBusyReset(); return undefined }
        let alive = true
        const request = base(appliedRepo)
        request.maxCount = maxCount
        if (allRefs) request.allRefs = true
        else if (activeRef.length > 0) request.ref = activeRef
        if (search.length > 0) {
          request.search = search
          if (regexSearch === true) request.regex = true
          if (caseSensitive === true) request.caseSensitive = true
        }
        if (author.length > 0) request.author = author
        const since = dateSince(datePreset)
        if (since.length > 0) request.since = since
        if (pathFilter.length > 0) request.path = pathFilter
        /* ── 首帧垫底（63b-logstore.js 的盘账）──

           刷新后 / 刚打开面板时内存里的 graph 是空的，首帧只能画「正在读取提交历史…」，
           要等 git/graph 回来。盘上记着「这个仓库 + 这组筛选」上次那份答复，就先把它
           setGraph 画出来（列表不空、图能画）；git/graph 下面照发 —— 不拦读、不省读、
           不加轮询、不加定时器，答复一到整份覆盖。

           命中条件是三样：同一仓库（生效仓库还没解析出来时用身份答复里的 repo，答复
           本来就按它记）、同一份查询签名（logGraphTag，见 63b）、盘上那份 page 不小于
           这次的 maxCount（盘上要得比这次少就可能缺后段提交，宁可当没垫）。

           内存里已有同一个仓库的 ok 答复时不被盘账盖：那份是本次运行刚读回来的，只旧
           不新的盘账不许把它换掉；换仓库（仓库路径不同）则照常垫新仓库那份，免得等待
           期间一直画着上一个仓库的列表。

           选中行不凭缓存决定：盘账只喂列表首帧与图，selected / 提交详情一律等真答复
           （答复里若还有 pickedCommit 才保留选中并读详情）—— 列表不许替读者选。 */
        const seedRepo = appliedRepo.length > 0 ? appliedRepo : treeKey(work, '')
        const graphTag = logGraphTag(request)
        if (seedRepo.length > 0) {
          const seed = logGraphStored.get(seedRepo, graphTag, maxCount)
          if (seed != null) {
            setGraph(function (previous) {
              if (previous != null && previous.ok === true && text(previous.repo) === seedRepo) return previous
              return seed
            })
          }
        }
        /* 这次读要亮的那句话在这里定下来：搜索词非空＝「搜索中…」，其余（作者/时间/
           路径/分支范围、加载更多、⟳、清空搜索）＝「读取中…」。上不上屏、什么时候撤
           由阈值与 seq 说了算（见 logBusy* 与 LOG_BUSY_* 的注释）。 */
        const busySeq = logBusyStart(search.length > 0)
        /* 结账只许结一次：下面那个 .catch 既要接「请求被拒」也要接「then 里抛的错」，
           不加这道闸就会把在飞计数减两次、提示提前撤掉。 */
        let settled = false
        const endBusy = function () {
          if (settled === true) return
          settled = true
          logBusyEnd(busySeq)
        }
        callHost('git/graph', request).then(function (data) {
          endBusy()
          if (!alive) return
          /* 盘账的写入口（63b-logstore.js）：ok 答复按「仓库 + 签名」落一格（put 内部
             再清洗一遍、超预算就不写盘）；ok:false（仓库没了 / git 出错）删掉该仓该签名
             的账并落盘；data 为空不当作业务失败（运输层失败走下面那个 catch，同样不删，
             让下次刷新还有垫底）。仓库按答复里的 repo 记 —— 请求里常常只有会话 id。 */
          const replyRepo = data != null && text(data.repo).length > 0 ? text(data.repo) : seedRepo
          if (replyRepo.length > 0) {
            if (data != null && data.ok === true) logGraphStored.put(replyRepo, graphTag, maxCount, data)
            else if (data != null) logGraphStored.drop(replyRepo, graphTag)
          }
          setGraph(data)
          /* Nothing is selected until a commit is clicked. Re-reading the history
             keeps whatever was picked if it is still in the new list, and drops it
             otherwise — the list must never pick for the reader. */
          const commits = data != null && data.ok === true && Array.isArray(data.commits) ? data.commits : []
          let keep = ''
          for (let i = 0; i < commits.length; i += 1) {
            if (text(commits[i].hash) === pickedCommit) { keep = pickedCommit; break }
          }
          setSelected(keep.length > 0 ? keep : null)
          if (keep.length === 0) {
            pickedCommit = ''
            setDetail(null)
            return
          }
          const detailRequest = base(appliedRepo)
          detailRequest.hash = keep
          callHost('git/commit-detail', detailRequest).then(function (chosen) {
            if (alive) setDetail(chosen)
          }).catch(function () {})
        }).catch(function (failure) {
          /* 失败也要把提示撤掉（见 logBusyEnd），错误照旧进那条横幅。 */
          endBusy()
          if (alive) setError(failureText(failure))
        })
        return function () { alive = false }
      }, [appliedRepo, activeRef, allRefs, search, regexSearch, caseSensitive, author, datePreset, pathFilter, maxCount, tab, repoOk, freshAt, props.ready])

      /* The panel node exists by the time effects run, so its document is the
         first place a remembered size or preference can be read from. */
      React.useEffect(function () {
        const node = panelNode
        const doc = node != null ? node.ownerDocument : null
        loadPanelSize(doc)
        loadSettings(doc)
        /* 面板首帧的 appliedRepo 是渲染期从 sessionRepo 拿的快照：平时账早被 chip
           读好了（它每页必挂），这里补一次 doc 交接兜底 —— 万一面板先于 chip 到场
           （单测直接挂面板、或未来的挂载顺序变化），账也赶在下次询问前就位。 */
        loadAppliedRepos(doc)
        /* 左栏三份列表（分支树 / worktree / 仓库清单）的垫底账同在这里交 doc：
           63-storedlists.js 的 loadStoredLists，懒加载一次，随后的首帧垫底读就能
           命中（loadChipLabels 同一条先例）。 */
        loadStoredLists(doc)
        /* 历史页中间那份提交列表（git/graph 答复）的垫底账同在这里交 doc：
           63b-logstore.js 的 logGraphStored.load，懒加载一次，随后的首帧垫底读就能
           命中（与上面 loadStoredLists 同一排、同一条先例）。 */
        logGraphStored.load(doc)
        /* 「命令」页那份快照的首帧垫底账同在这里交 doc：63c-cmdlogstore.js 的
           cmdlogStoreLayer.load，懒加载一次，随后的首帧垫底读就能命中（与上面两
           排同一先例）。 */
        cmdlogStoreLayer.load(doc)
        /* 面板先于 chip 到场时，doc 是在这一句才交进来的：上面那些「首帧垫底」
           effect 可能已经用空 store 跑过一遍。这里补一次：工作区路径（或指针）此刻
           能不能找到那一格，找到就 setCmdLog 画出来 —— 触发的那次重画也会把
           cmdLogCacheWorkspace 从空串换成指针里的值。手里已经有真列表 / 错误就不动。 */
        const seedWorkspace = cmdLogWorkspace.length > 0 ? cmdLogWorkspace : cmdlogHintGet(sessionId)
        if (seedWorkspace.length > 0) {
          const seed = cmdlogStoreLayer.get(seedWorkspace)
          if (seed != null) {
            setCmdLog(function (previous) {
              if (previous != null && previous.sessionId === sessionId
                && (Array.isArray(previous.commands) === true || previous.error != null)) return previous
              return {
                sessionId: sessionId, commands: seed.rows, truncated: seed.clipped,
                at: freshAt, opens: cmdLogBox.opens, fromCache: true,
                cacheIds: seed.rows.map(function (one) { return String(one.id) }),
              }
            })
          }
        }
        loadPluginConfig()
        /* 面板先于 chip 到场时的兜底：后端账这一问也在这里发（appliedAsked 去重，
           与 chip 谁先到都只问一次）。 */
        ensureAppliedRepo(sessionId)
        if (panelSize.w > 0 || panelSize.h > 0) setSize({ w: panelSize.w, h: panelSize.h })
      }, [])

      /* the settings page can reset the geometry while this panel is open */
      React.useEffect(function () {
        return panelSizeSignal.subscribe(function () {
          setSize({ w: panelSize.w, h: panelSize.h })
        })
      }, [])

      /* ── 工作区账随仓库上账（10-state.js 的 applyWorkspaceLayout）──
         effectiveRepo（生效仓库路径 —— 账本选的那把工作区键）解析出来、或读者切了
         仓库的那一刻，把那个工作区记的面板尺寸与分栏宽度摆上来：publish 即通知，
         size 与 split 两份组件账同一帧跟上。挂载那次按声明序跑在本文件 mount effect
         （loadPanelSize 交 doc + 读旧全局兜底）之后；空键（还没解析出来）由它自己
         挡下，等 resolved 再上。 */
      React.useEffect(function () {
        applyWorkspaceLayout(effectiveRepo)
      }, [effectiveRepo])

      /* ── 面板打开期间，跟着输入框量 ──

         「发送第一条消息后输入框立刻从居中落到底部」这种 DOM 位移对插件没有事件
         可听，只能自己量：active 期间用一个 rAF 循环每帧读一次锚点容器的 rect.top
         与真实上界（clipCeiling），与上次差超过 1px 才 setState —— 没动的帧只读
         一个 rect 加十几个 computedStyle、零渲染；窗口 resize（rect 会变）也顺带被
         覆盖。active 变 false 时取消循环。

         上界必须和锚点同帧同量：hero→settling→active 的相位切换没有事件，居中的
         输入框落底、页头伸缩、滚动体自己被滚，全都是「下一帧 rect 就不一样」的事，
         rAF 循环是唯一靠得住的跟随方式。

         用 useLayoutEffect 是为了让「打开面板」的那一帧就把高度钳住：先画一帧
         74vh、下一帧再缩回来，正好闪一下头部跑出视口的样子。 */
      useLayoutEffect(function () {
        if (props.active !== true) return undefined
        const doc = nodeBox.node != null ? nodeBox.node.ownerDocument : null
        const view = doc != null ? doc.defaultView : null
        let raf = 0
        let lastTop = NaN
        let lastVh = NaN
        let lastCeiling = NaN
        const readAnchor = function () {
          /* 跳出主对话（floated）后，面板本体住进了 body 级浮层，offsetParent 是
             浮层自己，量它就成了「以视口为锚」。改量入口探针（GitPopover 留在槽位
             里的那只 1×1 盒）：它的 offsetParent 还是输入框卡片，和旧面板量到的是
             同一个锚。穿过 anchorBox 读 .node，首帧 ref 没回来就先按面板自己量。 */
          const probeNow = props.floated === true && props.anchorBox != null
            ? props.anchorBox.node : null
          const box = panelAnchorBox(probeNow != null ? probeNow : nodeBox.node)
          const top = box == null ? NaN : parseFloat(box.top)
          const vh = view != null ? parseFloat(view.innerHeight) : NaN
          if (!isFinite(top)) return
          /* 真实上界：会话滚动体（或任何会裁竖向溢出的祖先）的可见上沿。量不到
             （没有布局的环境、祖先全不裁）时是 null，钳制按 0 —— 即视口上沿。
             浮层路径没有滚动体祖先，唯一的界就是视口上沿：这格直接空着（NaN），
             与「量不到」同义。 */
          let ceilingNum = NaN
          if (props.floated !== true) {
            const ceiling = clipCeiling(nodeBox.node, view)
            ceilingNum = isFinite(ceiling) ? ceiling : NaN
          }
          /* 「上次」是 NaN 的第一帧必须判成动过 —— 比较式 `Math.abs(x - NaN) > 1`
             恒为 false，把第一帧也算「没动」的话，一次都不会 setState，钳制就永远
             不生效（15ab5a3 正是栽在这里：锚点从没写进 state，hero 相位照旧显示
             不全）。上界/vh 的「有没有」变化（NaN↔数值）也算动过。 */
          const ceilingMoved = isFinite(ceilingNum) !== isFinite(lastCeiling)
            || (isFinite(ceilingNum) && Math.abs(ceilingNum - lastCeiling) > 1)
          if (!isFinite(lastTop) || Math.abs(top - lastTop) > 1
            || isFinite(vh) !== isFinite(lastVh) || (isFinite(vh) && Math.abs(vh - lastVh) > 1)
            || ceilingMoved) {
            lastTop = top
            lastVh = vh
            lastCeiling = ceilingNum
            setAnchor({ top: lastTop, ceiling: isFinite(ceilingNum) ? ceilingNum : null, vh: lastVh })
          }
        }
        readAnchor()
        if (view == null || typeof view.requestAnimationFrame !== 'function') return undefined
        const tick = function () {
          readAnchor()
          raf = view.requestAnimationFrame(tick)
        }
        raf = view.requestAnimationFrame(tick)
        return function () { view.cancelAnimationFrame(raf) }
      }, [props.active])

      /* The panel keeps one listener on its repository for as long as it is
         ready — freshness arrives as Host pushes either way, so opening or
         closing the panel changes nothing about the registration. */
      React.useEffect(function () {
        if (!repoOk || props.ready !== true) return undefined
        /* The deep signature is the one that notices edits inside files, and it
           is the expensive one; it is worth paying only while the changes tab is
           the thing being looked at. */
        return watchRepo(appliedRepo, sessionId, bump, tab === 'changes')
      }, [appliedRepo, repoOk, sessionId, props.ready, tab])

      /* The watcher's deep tick asks about the paths on screen, so it has to be
         told which ones they are. Nothing else drives this: a snapshot that
         changed is exactly a change in what is worth watching. Declared after the
         registration above, so on the render where it first fires there is an
         entry to write into. */
      React.useEffect(function () {
        if (status == null || status.ok !== true) return
        setWatchPaths(appliedRepo, sessionId, pathsOfInterest(status, treeKey(status, appliedRepo)))
      }, [status, appliedRepo, sessionId])

      /* One identity for as long as the repository does not change: the commit
         rows are memoised, and a handler rebuilt on every render would defeat
         every one of them — including for the rows whose own state did not move. */
      const openCommit = useCallback(function (hash) {
        setSelected(hash)
        pickedCommit = hash
        const request = base(appliedRepo)
        request.hash = hash
        rpc('git/commit-detail', request).then(function (data) {
          setDetail(data)
        }, function (failure) {
          setError(failureText(failure))
        })
      }, [appliedRepo, sessionId])

      /* 提交行的点击入口：普通点击照旧走 openCommit；Ctrl/Cmd+点击只动多选；Shift+点击
         扩一段（见 pickCommit 本体与 pickAnchor 的注释）。用函数式 setState 与箱子
         （graphBox / pickAnchor）喂图，所以这个回调不依赖 multiSel 与 graph ——
         行级 memo 仍然成立。 */
      const pickCommit = useCallback(function (hash, event) {
        const shift = event != null && event.shiftKey === true
        const ctrl = event != null && (event.ctrlKey === true || event.metaKey === true)
        if (shift === true && ctrl !== true) {
          /* Shift+点击要 preventDefault：浏览器把它当「扩展文字选区」，不拦的话
             一划就把提交行的文字选蓝了。 */
          if (event != null && typeof event.preventDefault === 'function') event.preventDefault()
          const slice = graphSliceBetween(graphBox.commits, pickAnchor.hash, hash)
          if (slice !== null && slice.length > 1) {
            /* 整段（含两端）按图序写入；selected/openCommit 跟点击行；锚点不动 ——
               连着扩两次，第二段从同一个锚点算起（IDEA 同款）。 */
            setMultiSel(slice)
            openCommit(hash)
            return
          }
          /* 无锚点（或锚点行已不在眼前这份列表里）：退化为普通单选，并把这一行
             立成新锚点。 */
          pickAnchor.hash = hash
          openCommit(hash)
          return
        }
        /* 普通点击与 Ctrl 点击都把锚点挪到这一行：下一次 Shift 点击从它算起。 */
        pickAnchor.hash = hash
        if (ctrl === true) {
          setMultiSel(function (previous) {
            const at = previous.indexOf(hash)
            if (at >= 0) {
              const next = previous.slice()
              next.splice(at, 1)
              return next
            }
            return previous.concat([hash])
          })
          return
        }
        openCommit(hash)
      }, [openCommit])

      /* ── 右键菜单的两个人口 ──

         提交行：右键 = 先按左键单选的同一条路选中（openCommit），再在光标处开菜单；
         Ctrl 多选不动，菜单里的「拣选/还原」作用于整个选区（PhpStorm：动作作用于
         selection，见 ctxTargetHashes），其余项仍对右键那一条。分支行：带这一组的
         种类（本地/远程/HEAD）与所属仓库（多选分组里的分支删除要落在它自己的仓库
         上）。开新菜单时把上一次的两段式确认作废。传给 memo 化提交行的回调必须
         稳定，否则行级记忆全被打破 —— 所以 openCommitMenu 是 useCallback。
         check: null 是菜单体检（git/edit-check）的「还没回」占位，seed 比对见下面
         那条 effect —— 迟到的答复不许盖到新菜单上（pushConfirm 的预览同一个做法）。 */
      const openCommitMenu = useCallback(function (hash, event) {
        openCommit(hash)
        setCtxMenu({
          kind: 'commit', hash: hash, check: null,
          x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
          y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
        })
      }, [openCommit])

      /* ── 菜单体检：菜单开着就问一次「能不能改写」 ──

         git/edit-check 对目标集（右键行 ∈ multiSel 且多选>1 时是整份 multiSel，
         否则是右键那一条）逐条答 reachable / pushed / isHead / isRoot，外带此刻的
         HEAD。菜单项的置灰与 title 说的原因（已推送要强推 / 不在当前分支历史上 /
         根提交暂不支持）全从这份答复读；没回来之前「编辑提交消息…」等改写项一律
         置灰 —— 菜单先开、体检后到，置灰变可用是肉眼可见的一帧，比放行一个查
         过会失败的动作诚实。只读（记录由中央层记成「读取」）；失败折成 {ok:false} 存着，菜单
         项照旧置灰并说「检查没通过」的原因。 */
      React.useEffect(function () {
        if (ctxMenu === null || ctxMenu.kind !== 'commit' || ctxMenu.check !== null) return undefined
        const seed = ctxMenu
        const request = base(appliedRepo)
        request.hashes = ctxTargetHashes(seed.hash, multiSel)
        let alive = true
        callHost('git/edit-check', request).then(function (reply) {
          if (alive !== true) return
          setCtxMenu(function (previous) {
            if (previous !== seed) return previous
            const check = reply != null && reply.ok === true ? reply : { ok: false, stderr: reply != null ? text(reply.stderr) : '' }
            return Object.assign({}, previous, { check: check })
          })
        }, function (failure) {
          if (alive !== true) return
          setCtxMenu(function (previous) {
            if (previous !== seed) return previous
            return Object.assign({}, previous, { check: { ok: false, stderr: failureText(failure) } })
          })
        })
        return function () { alive = false }
      }, [ctxMenu])

      /* head（可选）：右键的这行是不是它所在仓库的当前分支。HEAD 组的行天然是，
         「本地」组里由树按各仓库自己的 current 认（多选分组里生效仓库的 currentName
         认不得别的仓库的当前分支）—— 签出项的置灰认它，不认名字巧不巧相同。
         remoteName（可选）：右键的这行属于哪个远端（本地 / HEAD 行的树递空串）。远端
         行的 name 是完整的 <远端>/<分支>，菜单要发给 Host 的是拆开的两半（删除远端分
         支的 git push <远端> --delete <分支>、更新远端只要那个远端名），所以在这里
         拆一次存进 ctxMenu：两个动作读的是同一份拆法，不会各拆各的。拆法只认**第一
         段** —— 与 Host 66-refs.js 的 readRefs 把 refs/remotes 下第一个 / 之前当作远
         端名同一个口径（远端名里带 / 的情形 git 自己就分不清，不在这里发明第二套）。
         远端行不可能是当前分支：head 一律按 false 记 —— 本地真有一条叫 origin/x 的
         分支时，树按名字算出来的 onHead 会让「合并到当前分支」在远端行上置灰，说的
         是「已经在这个分支上」，那是假话。 */
      const openBranchMenu = function (name, kind, repo, event, head, remoteName) {
        const remote = kind === 'remote' ? text(remoteName) : ''
        const written = text(name)
        const remoteBranch = remote.length > 0 && written.indexOf(remote + '/') === 0
          ? written.slice(remote.length + 1)
          : ''
        setCtxArm('')
        setCtxForce('')
        setCtxMenu({
          kind: 'branch', name: name, remote: kind === 'remote', head: kind !== 'remote' && head === true,
          remoteName: remote, remoteBranch: remoteBranch, repo: text(repo),
          x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
          y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
        })
      }

      /* ── 文件（与目录）行的右键菜单（61-filemenu.js 的菜单本体）──

         五棵文件树（单提交详情 / 合并视图 / 差异右列两路 / 变更页）把「右键的是
         哪一行」拼成 target 递上来；这里只记光标坐标与 target。两段式确认沿用
         ctxArm 那一格（键串带路径 —— 武装之后换行再右键，旧武装对不上新键，自然
         失效），开新菜单先作废上一次的武装，与 openBranchMenu 同一条规矩。这是
         提交行/分支行右键同一条规矩 —— 先拦掉浏览器自带的菜单（preventDefault +
         stopPropagation）再交给面板；文件行之前漏了这条，导致原生菜单跟着自定义
         菜单一起弹，现在收口在这一个汇聚点补齐，五棵树一并修好。 */
      const openFileMenu = function (target, event) {
        if (event != null) {
          event.preventDefault()
          event.stopPropagation()
        }
        setCtxArm('')
        setCtxMenu({
          kind: 'file', target: target, repo: target != null ? text(target.repo) : '',
          x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
          y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
        })
      }

      /* ── 行号（gutter）右键菜单（61-filemenu.js 的 gutterMenuItems）──

         差异视图的行号/记号格右键打开（55-diff.js 挂 onContextMenu）；菜单状态是
         视图级的 —— 同一屏两段差异与左右两栏共享同一组开关（ blame 开关、收起
         未更改片段、四个外观偏好），菜单本体只读当前值 + 翻转回调。与文件行菜单
         同一条汇聚点规矩：先拦掉浏览器自带菜单再交给面板。 */
      const openGutterMenu = function (event) {
        if (event != null) {
          event.preventDefault()
          event.stopPropagation()
        }
        setCtxMenu({
          kind: 'gutter',
          x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
          y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
        })
      }

      /* 分支行的删除：两段式确认 —— -d 被拒（提交没合并到别处）才给出 -D，-D
         也要再确认一次。成功后关菜单、提示条说一声；失败菜单留着（强制删除
         那一项要在这里出现）。 */
      const ctxBranchRemove = function (name, force) {
        if (ctxBusy === true || busy === true) return
        setCtxBusy(true)
        const scope = ctxMenu != null && text(ctxMenu.repo).length > 0 ? base(ctxMenu.repo) : base(appliedRepo)
        rpc('git/branch-delete', Object.assign({}, scope, { name: name, force: force === true }), '删除分支失败')
          .then(function () {
            setCtxBusy(false)
            bump()
            setCtxArm('')
            setCtxForce('')
            setOkNote('已删除分支 ' + name + (force === true ? '（强制 -D，未合并的提交已随分支丢弃）' : ''))
            setCtxMenu(null)
          }, function (failure) {
            const detail = failureText(failure)
            setCtxBusy(false)
            bump()
            if (force !== true && detail.indexOf('not fully merged') >= 0) {
              setCtxForce(name)
              setCtxArm('')
              setError('git 拒绝安全删除 ' + name + '：它的提交还没有合并到别处。')
              return
            }
            setError(detail)
          })
      }

      /* ── 远端分支的删除（右键「删除远端分支…」）──

         与本地删除一样两段式：第一次点只武装，第二次点才发 RPC。武装键串把仓库 +
         远端 + 分支三件一起写进去，理由和文件行那条是同一条（openFileMenu 的注释）：
         ctxArm 只有一格，如果键里只有分支名，origin/x 与 github/x（或仓库 A 的 x 与
         仓库 B 的 x）会互相命中 —— 换一行右键时上一次的武装替这一行生效，那一下删掉
         的是一条读者没确认过的远端分支。远端分支删了没有 reflog 可找回，这个误命中
         是不可逆的。仓库按 ctxBranchRemove 同一个算法解析（右键那一行的仓库优先，
         空串落回生效仓库），键串里就不留「空仓库 = 生效仓库」这种会随切仓库漂的值。 */
      const remoteDelKeyOf = function (menu) {
        if (menu == null || menu.kind !== 'branch' || menu.remote !== true) return ''
        const repo = text(menu.repo).length > 0 ? text(menu.repo) : appliedRepo
        return 'rdel:' + repo + '\u001f' + text(menu.remoteName) + '/' + text(menu.remoteBranch)
      }

      /* 第二段：真删。成功后关菜单、提示条说清删的是远端服务器上的哪一条（别人的
         跟踪会失效这件事也得说出来 —— 本地提示条是这条改动唯一会被人读到的地方）；
         失败保留菜单 —— 与本地删除同一规矩，错误条在菜单底下能看见，读者可以就地
         再点一次或者关掉菜单去查远端。 */
      const ctxBranchRemoveRemote = function (remote, branch) {
        if (ctxBusy === true || busy === true) return
        setCtxBusy(true)
        const scope = ctxMenu != null && text(ctxMenu.repo).length > 0 ? base(ctxMenu.repo) : base(appliedRepo)
        rpc('git/branch-delete-remote', Object.assign({}, scope, { remote: remote, branch: branch }), '删除远端分支失败')
          .then(function () {
            setCtxBusy(false)
            bump()
            setCtxArm('')
            setCtxForce('')
            setOkNote('已删除远端分支 ' + remote + '/' + branch
              + '（远端服务器上那条已经没了，别人基于它的跟踪会失效）')
            setCtxMenu(null)
          }, function (failure) {
            setCtxBusy(false)
            bump()
            setError(failureText(failure))
          })
      }

      /* ── 分支行右键「更新这个远端」（只 fetch 那一个远端，不带 --all）──

         走 ctxRun 与其它分支行动作同一条路（busy 保护、失败落错误条、成功 bump 刷新），
         fetch 前的分支名基线（armBranchFetchBaseline）挂在 ctxRun 的成功回调 onOk 里：
         只有这次 fetch 真成功才立基线，失败不留陈账 —— 与「只有 git/fetch 成功才 arm」
         那条边界（10-state.js 的账注释）口径一致。
         「成功之后」仍然赶在 refs 重读之前 —— onOk 在 bump() 之后同步执行，而 bump 只
         推 freshAt（一次 setState），那次 git/refs 重读要等下一次 effect 才发请求；基线
         读的是 refsTreeStored 里该仓最近一份 ok 答复，此刻还是 fetch 前的样子，settle
         拿它比出净新增才有东西可闪。与顶栏 runOp 的「先钉基线再 bump」是同一个意图的
         两种摆法，次序等价（这里不能挪到 bump 之前：ctxRun 的 bump 在 onOk 之前，不
         为这一次 fetch 改 ctxRun 的时序，免得影响别的分支行动作）。
         目标仓库是右键那一行自己的仓库（与 ctxBranchRemove 同一个算法），多选分组
         里别的仓库的远端也照样只动它自己的那一份引用。 */
      const ctxFetchRemote = function (remote, repo) {
        if (busy === true || ctxBusy === true) return
        ctxRun('git/fetch', { remote: remote }, repo, '更新远端失败', function () {
          armBranchFetchBaseline(text(repo).length > 0 ? text(repo) : appliedRepo)
          setOkNote('已更新远端 ' + remote + '（只抓了这一个远端）')
        })
      }

      /* ── 修改跟踪分支 ──

         右键菜单「修改跟踪分支…」的两步动作：绑定（git/branch-upstream 带
         {name, upstream:{remote,branch}}，Host 拼的是 git branch
         --set-upstream-to=<remote>/<branch> <本地分支>）与取消（{name, unset:true}，
         --unset-upstream）。成功后 bump 刷新 refs、提示条说绑到了哪；失败把层关掉、
         错误条说 git 的原话 —— 覆盖层把提示位也盖住了，留着层错误就看不见。 */
      const upstreamOfBranch = function (branch, repo, refsOverride) {
        /* 这个分支现在的上游，从树用的同一份 refs 数据里读（单仓库树是 refs，
           多选分组树是 repoRefs 按仓库那几份）。读不到（还没读到 / 那份失败）返回
           null —— 「取消跟踪」不禁用，让 git 用它的原话再挡一次。
           refsOverride：调用点手上那份更新的分支数据（worktree 行右键「推送…」刚补
           读过），不传就是原来的读法。 */
        const data = refsOverride != null
          ? refsOverride
          : (text(repo).length > 0 ? repoRefs[repo] : refs)
        if (data == null || data.ok !== true || !Array.isArray(data.local)) return null
        for (let i = 0; i < data.local.length; i += 1) {
          const row = data.local[i]
          if (row != null && text(row.data) === branch) return text(row.upstream)
        }
        return ''
      }
      const ctxSetUpstream = function (name, repo, pick) {
        if (busy === true) return
        /* 多选分组里右键的分支要落回它自己的仓库（ctxBranchRemove 同一个算法）。 */
        const scope = text(repo).length > 0 ? base(repo) : base(appliedRepo)
        const payload = pick === null
          ? { name: name, unset: true }
          : { name: name, upstream: { remote: pick.remote, branch: pick.branch } }
        setBusy(true)
        rpc('git/branch-upstream', Object.assign({}, scope, payload), '修改跟踪分支失败').then(function () {
          setBusy(false)
          bump()
          setUpstreamPick(null)
          setOkNote(pick === null
            ? '已取消 ' + name + ' 的上游跟踪'
            : '已把 ' + name + ' 的上游设为 ' + pick.remote + '/' + pick.branch)
        }, function (failure) {
          setBusy(false)
          bump()
          setUpstreamPick(null)
          setError(failureText(failure))
        })
      }

      /* ── 分支行右键菜单的动作（签出 / 新建分支 / 推送 / 重命名 / 远程签出）──

         与 ctxBranchRemove / ctxSetUpstream 同一条路：rpc 直发、仓库落在右键那一行
         自己的仓库上（多选分组里每个仓库各是各的）、成功失败都 bump。菜单项的
         onClick 先 setCtxMenu(null) 再进来 —— 动作没有两段式，错误条直接可见。
         needFull 沿 runOpApply 的同一张表：签出会整棵改写工作区，要的是一次全树读。 */
      const ctxRun = function (method, payload, repo, said, onOk) {
        if (busy === true || ctxBusy === true) return
        const scope = text(repo).length > 0 ? base(repo) : base(appliedRepo)
        setBusy(true)
        setArmed('')
        setError(null)
        setOkNote('')
        panelBox.needFull = REWRITES_TREE.indexOf(method) >= 0
        rpc(method, Object.assign({}, scope, payload), said).then(function (reply) {
          setBusy(false)
          bump()
          if (typeof onOk === 'function') onOk(reply)
        }, function (failure) {
          setBusy(false)
          bump()
          setError(failureText(failure))
        })
      }

      /* ── 文件行「重命名…」的提交 ──

         与 ctxRun 只差一处：失败要把原因交回浮层（框里就地显示），而不是只上错误条
         —— 框关掉以后读者刚敲的名字就没了，等于从头再来。所以这里 return 那条
         promise（成功 resolve、失败 reject），刷新与提示位照旧走那一套：rpc →
         bump()（needFull 让变更树整树重读）、成功写 okNote，失败不在这里写 error
         （框里已经有一份，两处说同一句话是噪音）。 */
      const fileRenameRun = function (name) {
        if (fileRename == null) return Promise.resolve()
        if (busy === true || ctxBusy === true) return Promise.reject(new Error('当前有操作在跑，等它结束再改名'))
        const repoNow = text(fileRename.repo).length > 0 ? text(fileRename.repo) : appliedRepo
        panelBox.needFull = true
        setBusy(true)
        setError(null)
        setOkNote('')
        return rpc('file/rename', Object.assign({}, base(repoNow), { path: fileRename.path, name: name }), '重命名失败')
          .then(function (reply) {
            setBusy(false)
            bump()
            const to = reply != null ? text(reply.to) : name
            /* 旧路径那笔勾选跟着作废（新名字从没进过账；两笔一起清是让「改名之后
               再改回来」也不会凭空带着一个旧勾）。 */
            setCheckedAt(repoNow, [fileRename.path, to], false)
            setFileRename(null)
            setOkNote('已重命名为 ' + to
              + (fileRename.untracked === true ? '' : '（已跟踪的路径改名后 git 会显示成删除 + 新的未跟踪，这是预期）'))
          }, function (failure) {
            setBusy(false)
            bump()
            throw failure
          })
      }

      /* 签出本地分支：git switch <分支>。上游状态、菜单收放都不用这里管 ——
         树的 ★ 与 tsub 小字跟着 bump 后的 refs 自己挪。 */
      const ctxCheckout = function (name, repo) {
        ctxRun('git/checkout', { name: name }, repo, '签出失败', function () {
          setOkNote('已切到分支 ' + name)
        })
      }

      /* 签出远程分支：本地名取去掉远端前缀的那一段（origin/feat/x → feat/x）。
         本地同名分支已存在时不发请求 —— 开二选一确认层（remotePick）：两个出口都
         切到本地那份，区别只在本地分支要指向哪。refs 数据过期漏了同名分支的话，
         git 自己的拒绝（a branch named 'feat/x' already exists）会把原话带上错误
         条，两道都明确。 */
      const ctxCheckoutRemote = function (name, repo) {
        const slash = name.indexOf('/')
        const local = slash > 0 ? name.slice(slash + 1) : name
        const data = text(repo).length > 0 ? repoRefs[repo] : refs
        if (data != null && data.ok === true && Array.isArray(data.local)) {
          for (let i = 0; i < data.local.length; i += 1) {
            const row = data.local[i]
            if (row != null && text(row.data) === local) {
              setRemotePick({ name: name, repo: text(repo), local: local })
              return
            }
          }
        }
        ctxRun('git/checkout', { name: name, asNewLocal: true }, repo, '签出失败', function () {
          setOkNote('已把 ' + name + ' 签出为本地分支 ' + local + '，并跟踪 ' + name)
        })
      }

      /* 二选一层的两个出口。都先关层再走 ctxRun：动作发起即关（busy 是 ctxRun 自己
         置的），与右键菜单动作「没有两段式」同一规矩 —— 失败时错误条在层底下直接
         可见，成功写成功条。
         · 直切：本地分支与其提交原样保留，等价于右键「本地」组的那一行。
         · 覆盖：切过去之后把本地分支重置到远端 —— 本地独有的提交与未提交改动都会
           被丢弃，这份危险写在按钮 title 里，确认靠读者自己这一下。 */
      const ctxCheckoutRemoteLocal = function (pick) {
        setRemotePick(null)
        ctxRun('git/checkout', { name: pick.local }, pick.repo, '签出失败', function () {
          setOkNote('已切到分支 ' + pick.local)
        })
      }
      const ctxCheckoutRemoteReset = function (pick) {
        setRemotePick(null)
        ctxRun('git/checkout', { name: pick.name, resetLocal: true }, pick.repo, '签出失败', function () {
          setOkNote('已把 ' + pick.local + ' 重置到 ' + pick.name + ' 并切换过去（本地独有的提交已丢弃）')
        })
      }

      /* 推送（子菜单「显示待推送列表」这条确认路）：有上游 → 按上游的远端 -u 重申
         着推（无害）；无上游 → 远端取 origin（若存在）否则仓库唯一远端，同样 -u
         推送并把上游绑过去（与「修改跟踪分支…」呼应）。仓库没有远端、或多远端而
         分支没有上游时，不发请求 —— 这两件事菜单替读者猜不出来，提示条把出路
         （「修改跟踪分支…」）指给他。远端清单从树同源的那份 refs 数据里拿，不为
         这一次推送新发请求。直接推（不弹框）走 ctxPushDirect，在下面。 */
      /* ── 两段式推送：先弹确认框，点「推送」才真推 ──

         三个入口都汇到 openPushConfirm：顶栏 ↑ 右键菜单的「显示待推送列表」（当前
         分支、生效仓库）、分支行右键推送子菜单的「显示待推送列表」（ctxPush 的
         两条路原样：有上游按上游的远端 -u 重申；无上游挑好远端 -u 绑定）、右栏
         横幅「推送并设为上游」。打开前就知道远端的入口把 setUpstream 带着进来
         （PushConfirmBox 直接说将执行什么）；顶栏 ↑ 不带 —— 有没有上游要等预览
         答复。返回的 promise 在弹窗收起时才落定：顶栏 ↑ 菜单项的 runSync 链等它
         熄灯，其余入口没人等。

         「没有上游」时框里按 ctxPush 原来那套规矩现猜远端（guessPushRemote：origin
         优先 → 唯一远端 → 都不满足就不猜）：猜得出就给「推送并设为上游」的确认
         按钮；猜不出把出路说成一句话（与 ctxPush 的两句提示同款话术），不开天窗、
         也不发请求。 */
      /* 猜远端的数据源：refs 就是当前生效仓库的那份读数 —— 确认的仓库与它一致时
         直接用（顶栏 ↑ 与横幅这条，repoRefs 只在多选时才有账，单选下拿 repoRefs
         认账会把「推送并设为上游」的按钮饿没）；只有跨仓库的确认（分支行右键推送
         别的仓库分支）才去 repoRefs 按仓庘认账，没读过就认输（guessNote 说破）。 */
      const pushConfirmData = pushConfirm === null ? null
        : (text(pushConfirm.repo).length > 0 && pushConfirm.repo !== appliedRepo
            ? (repoRefs[pushConfirm.repo] !== undefined ? repoRefs[pushConfirm.repo] : null)
            : refs)
      const pushGuessRemote = pushConfirm !== null && pushConfirm.setUpstream === null ? guessPushRemote(pushConfirmData) : ''
      const pushGuessNote = (function () {
        if (pushConfirm === null || pushConfirm.setUpstream !== null) return ''
        if (pushConfirmData == null || pushConfirmData.ok !== true) return '读不到分支数据，无法判断往哪个远端推 —— 等分支列表读出来再试'
        const remotes = Array.isArray(pushConfirmData.remote) ? pushConfirmData.remote : []
        if (remotes.length === 0) return '这个仓库没有配置远端，无法推送'
        return '该分支没有上游，仓库有多个远端，请先用分支行右键「修改跟踪分支…」指定远端'
      })()

      const closePushConfirm = function () {
        setPushConfirm(null)
        const done = pushBox.resolve
        pushBox.resolve = null
        if (typeof done === 'function') done()
      }

      const openPushConfirm = function (branch, repo, setUpstream, note) {
        if (pushBox.resolve !== null) return Promise.resolve()
        const seed = {
          branch: text(branch), repo: text(repo),
          setUpstream: setUpstream != null && typeof setUpstream === 'object'
            ? { remote: text(setUpstream.remote), branch: text(setUpstream.branch) } : null,
          note: text(note),
          preview: null, loading: true, running: false, error: '',
        }
        setPushConfirm(seed)
        return new Promise(function (resolve) { pushBox.resolve = resolve })
      }

      /* 第二段：真推。弹窗不关，进推送中态（按钮全禁、转圈、Esc/遮罩一起失效）；
         成功关框 + bump + 成功条（note 为空 = 顶栏 ↑ 这条路，老行为本来就不上条）。
         失败把 git 的原话留在框内，外面的错误条同步写一份 —— 弹窗一关它还在老
         位置，失败后的补救与从前同一个地方。上游缺失的那次失败（预览之后上游被人
         摘了这类竞态）把预览作废重读：读到没有上游，框自己翻出「推送并设为上游」
         的重试按钮；setNeedsUpstream 一并立着，弹窗关掉后横幅照旧在 —— 横幅那条
         老补救原样保留，只是推的动作进了框。 */
      const pushConfirmRun = function (withUpstream) {
        if (pushConfirm === null) return
        const state = pushConfirm
        if (state.running === true || state.loading === true) return
        const setUpstream = withUpstream === true
          ? (state.setUpstream != null ? state.setUpstream
              : (pushGuessRemote.length > 0 ? { remote: pushGuessRemote, branch: state.branch } : null))
          : null
        /* 猜不出远端还硬来就是盲推 —— 按钮在这种情况下本来就不出现，这里再挡一道。 */
        if (withUpstream === true && setUpstream == null) return
        const payload = setUpstream != null
          ? { setUpstream: true, remote: setUpstream.remote, branch: setUpstream.branch }
          : {}
        setPushConfirm(function (previous) {
          return Object.assign({}, previous, { running: true, error: '' })
        })
        /* 推的是哪一本仓库的缓存要一起管：执行目录不是生效仓库时（worktree 行右键的
           「推送…」）把生效仓库递下去，宿主两侧一起失效 —— 否则推完 ↑ 徽章、上游小字
           都还是旧账（68-detail.js 的 panelMutate 那条「双侧失效」）。 */
        const pushRequest = Object.assign({}, base(state.repo), payload)
        if (state.repo !== appliedRepo && appliedRepo.length > 0) pushRequest.appliedRepo = appliedRepo
        rpc('git/push', pushRequest, '推送失败').then(function () {
          bump()
          if (state.note.length > 0) setOkNote(state.note)
          closePushConfirm()
        }, function (failure) {
          const said = failureText(failure)
          bump()
          setError(said)
          const plainPush = setUpstream === null
          const upstreamMiss = plainPush === true && said.indexOf('upstream') >= 0
          if (upstreamMiss === true) setNeedsUpstream(true)
          setPushConfirm(function (previous) {
            /* 只有拿「没有上游」怪不了别人的那次失败才翻预览：带 -u 的推送失败
               另有原因，框里已经有原话，重读只会把错误行顶掉。 */
            return Object.assign({}, previous, {
              running: false, error: said,
              preview: upstreamMiss === true ? null : previous.preview,
            })
          })
        })
      }

      /* ── 「编辑提交消息…」（reword） ──

         菜单项点开对话框：先按菜单体检答复里的 HEAD 定下 expect，再由下面那条
         seed effect 取原始消息预填。保存走 rpc 直发（不进 runOp 的全局错误条）——
         错误要说在框内，保存中禁按钮，成功关框 + 选中新 hash（newHead）。 */
      const openReword = function (hash) {
        const check = ctxMenu != null && ctxMenu.check != null && ctxMenu.check.ok === true ? ctxMenu.check : null
        setCtxMenu(null)
        setRewordBox({
          hash: hash,
          /* expect：体检那刻的 HEAD。体检没回/失败就是空串 —— reword 的防呆在
             Host 还有最后一道（head-moved），这里空着只是少一层提前的比对。 */
          head: check != null ? text(check.head) : '',
          message: '', loaded: false, running: false, error: '',
        })
      }

      React.useEffect(function () {
        if (rewordBox === null || rewordBox.loaded === true || rewordBox.running === true) return undefined
        const seed = rewordBox
        const request = base(appliedRepo)
        request.hashes = [seed.hash]
        callHost('git/commit-messages', request).then(function (reply) {
          const row = reply != null && reply.ok === true && Array.isArray(reply.messages) && reply.messages.length > 0
            ? reply.messages[0] : null
          setRewordBox(function (previous) {
            if (previous !== seed) return previous
            return Object.assign({}, previous, {
              loaded: true,
              message: row != null ? text(row.message) : '',
              error: row != null ? previous.error : '读不到这条提交的原始消息，只能从空白写起',
            })
          })
        }, function (failure) {
          setRewordBox(function (previous) {
            if (previous !== seed) return previous
            return Object.assign({}, previous, { loaded: true, error: '读不到这条提交的原始消息：' + failureText(failure) })
          })
        })
        return undefined
      }, [rewordBox])

      const rewordSave = function () {
        if (rewordBox === null || rewordBox.running === true) return
        const seed = rewordBox
        if (seed.message.trim().length === 0) return
        setRewordBox(function (previous) { return Object.assign({}, previous, { running: true, error: '' }) })
        const request = base(appliedRepo)
        request.hash = seed.hash
        request.message = seed.message
        request.expect = seed.head
        rpc('git/reword', request, '改写提交消息失败').then(function (reply) {
          bump()
          setRewordBox(null)
          const newHead = reply != null ? text(reply.newHead) : ''
          setOkNote('已修改提交消息 ' + hashShort(newHead.length > 0 ? newHead : seed.hash))
          /* 改写换了 hash：选中新行，详情跟着新提交走。 */
          if (newHead.length > 0) openCommit(newHead)
        }, function (failure) {
          bump()
          setRewordBox(function (previous) {
            if (previous !== seed) return previous
            return Object.assign({}, previous, { running: false, error: failureText(failure) })
          })
        })
      }

      /* ── 「合并提交… / 批量删除提交…」（作用于整个选区） ──

         菜单项点开确认框：列出选区提交（seed effect 取消息），合并消息从各提交的
         消息拼接预填（空行分隔、可编辑）。确认即关框发动作（拣选/还原同一条「动作
         发起即关」的规矩），失败错误条可见；删除成功的话成功条把 reflog 的找回
         通道说全（preHead 在答复里）。 */
      const openSelRewrite = function (mode, span, expectHead) {
        setCtxMenu(null)
        setSelRewrite({
          mode: mode,
          targets: span.targets,
          base: span.base,
          expect: expectHead,
          list: null, loading: true, message: '', error: '',
        })
      }

      React.useEffect(function () {
        if (selRewrite === null || selRewrite.list !== null) return undefined
        const seed = selRewrite
        const request = base(appliedRepo)
        /* commit-messages 一次最多 20 条：超出的选区只预填前 20 条的消息，框里
           说一声（squash 本身对条数没有限制）。 */
        const capped = seed.targets.slice(0, 20)
        request.hashes = capped.slice().reverse()
        let alive = true
        callHost('git/commit-messages', request).then(function (reply) {
          if (alive !== true) return
          const rows = reply != null && reply.ok === true && Array.isArray(reply.messages) ? reply.messages : null
          setSelRewrite(function (previous) {
            if (previous !== seed) return previous
            if (rows === null) {
              return Object.assign({}, previous, {
                loading: false,
                error: '读不到选区提交的消息：' + (reply != null ? text(reply.stderr) : ''),
              })
            }
            /* rows 按请求的顺序回来（最旧→最新）；合并消息按最旧→最新拼，读起来
               才是一条提交史。 */
            const parts = []
            for (let i = 0; i < rows.length; i += 1) {
              const said = text(rows[i].message).trim()
              if (said.length > 0) parts.push(said)
            }
            return Object.assign({}, previous, {
              loading: false,
              list: rows,
              message: parts.join('\n\n'),
              error: rows.length < capped.length || seed.targets.length > 20
                ? '选区超过 20 条，合并消息只预填了最旧的 20 条' : previous.error,
            })
          })
        }, function (failure) {
          if (alive !== true) return
          setSelRewrite(function (previous) {
            if (previous !== seed) return previous
            return Object.assign({}, previous, { loading: false, error: '读不到选区提交的消息：' + failureText(failure) })
          })
        })
        return function () { alive = false }
      }, [selRewrite])

      const selRewriteRun = function () {
        if (selRewrite === null || busy === true) return
        const seed = selRewrite
        if (seed.mode === 'squash' && seed.message.trim().length === 0) return
        setSelRewrite(null)
        setBusy(true)
        setError(null)
        setOkNote('')
        if (seed.mode === 'squash') {
          /* git/squash 的语义就是 base..HEAD 整段合一 —— 这里的 base 是最旧选中项
             的父提交，expect 是菜单体检那刻的 HEAD（要求它就是选区最新一条才开的项）。 */
          rpc('git/squash', { base: seed.base, message: seed.message, expect: seed.expect }, '合并提交失败')
            .then(function () {
              setBusy(false)
              setMultiSel([])
              bump()
              setOkNote('已把 ' + String(seed.targets.length) + ' 条提交合并为一条新提交')
            }, function (failure) {
              setBusy(false)
              bump()
              setError(failureText(failure))
            })
          return
        }
        rpc('git/drop', { base: seed.base, expect: seed.expect }, '删除提交失败')
          .then(function (reply) {
            setBusy(false)
            setMultiSel([])
            bump()
            const preHead = reply != null ? text(reply.preHead) : ''
            setOkNote('已删除 ' + String(seed.targets.length) + ' 条提交（连同它们的改动一并丢弃）。'
              + (preHead.length > 0 ? '误删可在 reflog 里找回：git reset --hard ' + preHead
                : '误删可在 reflog 里找回（约 30 天内）。'))
          }, function (failure) {
            setBusy(false)
            bump()
            setError(failureText(failure))
          })
      }

      /* 推送（子菜单「显示待推送列表」的确认路）：这里不直接推。远端挑好就开确认
          框（openPushConfirm），真正的推送在读者点「推送」之后由 pushConfirmRun
          发 —— 命令与从前一次不差，只是隔了一道确认。不弹框的「直接推送 / 强制
          推送」走下面的 ctxPushDirect。 */
      /* refsOverride：调用点手上有更新的那份分支数据时直接交给它（worktree 行右键的
         「推送…」刚补读过那个目录的 refs，而本闭包里的 repoRefs 还是上一帧的 —— 不等
         一次重渲染，猜远端要的答案就在手里）。不传就是原来的读法，一字不变。 */
      const ctxPush = function (name, repo, refsOverride) {
        const data = refsOverride != null
          ? refsOverride
          : (text(repo).length > 0 ? repoRefs[repo] : refs)
        const upstream = upstreamOfBranch(name, repo, refsOverride)
        /* null 是「refs 这份读数根本没读到」：上游与远端都无从判断，说清楚原因比
           硬挑一个远端（可能挑错、还 -u 改绑）诚实。 */
        if (upstream === null) {
          setError('读不到分支数据，无法判断 ' + name + ' 的上游 —— 等分支列表读出来再推')
          return
        }
        if (upstream.length > 0) {
          const slash = upstream.indexOf('/')
          const remote = slash > 0 ? upstream.slice(0, slash) : upstream
          openPushConfirm(name, repo, { remote: remote, branch: name }, '已推送 ' + name + ' 到 ' + upstream)
          return
        }
        const remotes = data != null && data.ok === true && Array.isArray(data.remote) ? data.remote : []
        let chosen = ''
        for (let i = 0; i < remotes.length; i += 1) {
          if (text(remotes[i].name) === 'origin') { chosen = 'origin'; break }
        }
        if (chosen.length === 0 && remotes.length === 1) chosen = text(remotes[0].name)
        if (chosen.length === 0) {
          setError(remotes.length === 0
            ? '这个仓库没有配置远端，无法推送 ' + name
            : '该分支没有上游，仓库有多个远端，请先用「修改跟踪分支…」指定远端')
          return
        }
        openPushConfirm(name, repo, { remote: chosen, branch: name }, '已推送 ' + name + ' 并绑定上游 ' + chosen + '/' + name)
      }

      /* ── 分支行右键「直接推送 / 强制推送」（不弹确认框的那条新路）──

         确认框（ctxPush → openPushConfirm）管「推之前先看一眼」；这里管「我知道
         要推什么，别拦我」。远端按 ctxPush 的同一套规矩挑：先取上游
         （upstreamOfBranch）斜杠前的那段 —— 分支跟着谁就推给谁；没有上游按
         guessPushRemote 现猜（origin 优先 → 仓库唯一远端）；都挑不出沿用 ctxPush
         的两句原话 setError，不发请求。推的是 git/push 带 {remote, branch}
         （Host 拼成 refspec 推送，不带 -u —— 改上游绑定是「显示待推送列表」那条
         确认路的专属，直接推不顺手改别人的跟踪关系）。走 ctxRun：仓库落在右键
         那一行自己的仓库上（多选分组里各是各的），失败错误条直接可见 —— 与拉取/
         变基这些菜单动作同一条规矩。 */
      const ctxPushDirect = function (name, repo, force) {
        const upstream = upstreamOfBranch(name, repo)
        if (upstream === null) {
          setError('读不到分支数据，无法判断 ' + name + ' 的上游 —— 等分支列表读出来再推')
          return
        }
        const data = text(repo).length > 0 ? repoRefs[repo] : refs
        let remote = ''
        if (upstream.length > 0) {
          const slash = upstream.indexOf('/')
          remote = slash > 0 ? upstream.slice(0, slash) : upstream
        } else {
          remote = guessPushRemote(data)
        }
        if (remote.length === 0) {
          const remotes = data != null && data.ok === true && Array.isArray(data.remote) ? data.remote : []
          setError(remotes.length === 0
            ? '这个仓库没有配置远端，无法推送 ' + name
            : '该分支没有上游，仓库有多个远端，请先用「修改跟踪分支…」指定远端')
          return
        }
        const payload = force === true
          ? { remote: remote, branch: name, force: true }
          : { remote: remote, branch: name }
        ctxRun('git/push', payload, repo, '推送失败')
      }

      /* ── 多选的清空与修剪 ──

         多选是「对着眼前这份列表」选出来的：分支范围、筛选、搜索一变，所选的那段就
         不再是眼前这段；仓库切换、⟳、切页签各自在自己的路径上清（applyRepo /
         refresh / 下面这个 tab effect）。 */
      React.useEffect(function () { setMultiSel([]) }, [activeRef, allRefs, search, regexSearch, caseSensitive, author, datePreset, pathFilter])
      React.useEffect(function () { setMultiSel([]) }, [tab])
      /* 图重读之后把多选里已不在列表上的提交剪掉：多选高亮与 {hashes} 变量代值说的
         都得是眼前真实存在的行，顺序也顺手换成图上的顺序（{hashes} 变量按它代值）。 */
      React.useEffect(function () {
        if (multiSel.length === 0) return
        if (graph == null || graph.ok !== true || !Array.isArray(graph.commits)) return
        setMultiSel(function (previous) {
          const keep = []
          for (let i = 0; i < graph.commits.length; i += 1) {
            const hash = text(graph.commits[i].hash)
            if (previous.indexOf(hash) >= 0) keep.push(hash)
          }
          return keep.length === previous.length ? previous : keep
        })
      }, [graph])

      /* ── 选区的「段」：多选合并查看与整段改写（合并提交/批量删除）的共同判据 ──

         多选多于一条时按图与 multiSel 算一次（纯函数 selectionSpan）：连续与否、
         区间起点 base、最新一条 head。连续且 base 有着落（最旧一条不是根提交）才有
         base..head 可言 —— 视图的读、菜单里「合并提交… / 批量删除提交…」的可用
         条件都从这一份来，两处说的是同一件事。 */
      const selSpan = multiSel.length > 1 && graphBox.commits !== null ? selectionSpan(graphBox.commits, multiSel) : null
      const selSpanKey = selSpan != null && selSpan.contiguous === true && selSpan.base.length > 0
        ? selSpan.base + '..' + selSpan.head
        : null
      /* 选区视图的读：只在连续时发（git/commit-detail 的 {base, head} 形态）。
         答复带着发出时的 key 回家，渲染只认眼前这份 key —— 选区换段的迟到答复
         不会盖到新段上（pushConfirm 的 seed 比对同一个问题）。 */
      const [rangeRead, setRangeRead] = React.useState(null)
      React.useEffect(function () {
        if (selSpanKey === null) return undefined
        let alive = true
        const request = base(appliedRepo)
        request.base = selSpan.base
        request.head = selSpan.head
        callHost('git/commit-detail', request).then(function (reply) {
          if (alive) setRangeRead({ key: selSpanKey, reply: reply })
        }, function (failure) {
          if (alive) setRangeRead({ key: selSpanKey, reply: { ok: false, stderr: failureText(failure) } })
        })
        return function () { alive = false }
      }, [selSpanKey])

      const toggle = function (path) {
        setCollapsed(function (previous) {
          const next = Object.assign({}, previous)
          if (next[path] === true) delete next[path]
          else next[path] = true
          return next
        })
      }

      /* Opening a collapsed untracked directory: the list of files inside is one
         read, asked for at that moment and not before. The entry for this path is
         dropped first so the rows say "正在读取…" instead of showing the previous
         listing — after a stage or a commit that listing is what changed.
         `at` 多选分组里带过来：读哪个仓库的目录、展开状态按哪个仓库记 —— 两个仓库
         里同名目录各开各的，互不顶掉。 */
      const toggleUntracked = function (dir, at) {
        const repo = at != null && at.length > 0 ? at : ''
        const key = repo.length > 0 ? repo + '\u001f' + dir : dir
        if (untrackedOpen[key] === true) {
          const closed = Object.assign({}, untrackedOpen)
          delete closed[key]
          setUntrackedOpen(closed)
          return
        }
        const opened = Object.assign({}, untrackedOpen)
        opened[key] = true
        setUntrackedOpen(opened)
        setUntrackedFiles(function (previous) {
          const next = Object.assign({}, previous)
          delete next[key]
          return next
        })
        const request = base(repo.length > 0 ? repo : appliedRepo)
        request.dir = dir
        callHost('git/untracked', request).then(function (data) {
          const files = data != null && data.ok === true && Array.isArray(data.files) ? data.files : []
          setUntrackedFiles(function (previous) {
            const next = Object.assign({}, previous)
            next[key] = files
            return next
          })
        }).catch(function (failure) {
          setError(failureText(failure))
          setUntrackedFiles(function (previous) {
            const next = Object.assign({}, previous)
            next[key] = []
            return next
          })
        })
      }

      /* ── 勾选账本的两支笔 ──

         setCheckedAt：整段路径一批置/清（目录行、组头一次勾的就是一组叶子）。与
         collapsed 同一条前缀规矩：repo 为空 = 生效仓库（单仓库视图），键不带前缀；
         多仓库分组的回调带仓库全路径，键带前缀 —— 两个仓库里同名文件各勾各的。

         clearCheckedFor：提交成功后清掉这次真的兑现了的勾选。原来是一把全清（生效
         仓库的两种键形状都不问内容），可「勾了但没兑现」的账不该跟着消失：勾选账本
         是读者的选区，刷新后已经不存在、或这次没进 picked 也没在索引里的路径，清掉
         就等于替读者做了一次没发生的决定。所以只清**兑现清单**里的键：commit 前
         add 进去的 picked（含展开出来的叶子）、本来就在索引里随这次提交走的路径、
         stageAll 兜底时工作区全部被 add 的那些。路径键与目录键都认 —— picked 里有
         目录（尾斜杠）时，它盖住的叶子一并算兑现。别的仓库的分组勾选原样留着 ——
         它们的提交没有发生。 */
      const setCheckedAt = function (repo, paths, on) {
        const at = text(repo)
        const prefix = at.length > 0 ? at + '\u001f' : ''
        setChecked(function (previous) {
          const next = Object.assign({}, previous)
          for (let i = 0; i < paths.length; i += 1) {
            const path = text(paths[i])
            if (path.length === 0) continue
            const key = prefix + path
            if (on === true) next[key] = true
            else delete next[key]
          }
          return next
        })
      }
      const clearCheckedFor = function (fulfilledPaths) {
        const groupPrefix = appliedRepo.length > 0 ? appliedRepo + '\u001f' : ''
        const fulfilled = {}
        const fulfilledDirs = []
        const list = Array.isArray(fulfilledPaths) ? fulfilledPaths : []
        for (let i = 0; i < list.length; i += 1) {
          const path = text(list[i])
          if (path.length === 0) continue
          fulfilled[path] = true
          if (path.slice(-1) === '/') fulfilledDirs.push(path)
        }
        /* 一条已兑现的路径算不算在这个键上：同一条路径；目录键盖住的叶子；以及反
           过来的那一种 —— 键是目录（尾斜杠）、而这次确实有它底下的路径进了索引
           （勾整片目录、「添加」把叶子逐个 add 完、目录条目在刷新后消失的那种顺序：
           目录键自己已不在 changes 里，但它兑现的正是这些叶子）。 */
        const delivered = function (path) {
          if (fulfilled[path] === true) return true
          for (let i = 0; i < fulfilledDirs.length; i += 1) {
            if (path.length > fulfilledDirs[i].length && path.indexOf(fulfilledDirs[i]) === 0) return true
          }
          if (path.slice(-1) === '/') {
            for (const key in fulfilled) {
              if (Object.prototype.hasOwnProperty.call(fulfilled, key) !== true) continue
              if (key.length > path.length && key.indexOf(path) === 0) return true
            }
          }
          return false
        }
        setChecked(function (previous) {
          const next = {}
          for (const key in previous) {
            if (!Object.prototype.hasOwnProperty.call(previous, key)) continue
            let path = key
            const cut = key.indexOf('\u001f')
            if (cut >= 0) {
              /* 别的仓库（含单仓库视图下所有带前缀的键 —— 前缀属于分组里的仓库，
                 不一定是生效仓库）：它们的提交没有发生，原样留着。 */
              if (groupPrefix.length === 0 || key.indexOf(groupPrefix) !== 0) {
                next[key] = previous[key]
                continue
              }
              path = key.slice(groupPrefix.length)
            }
            /* 无 \u001f 的键只可能来自单仓库视图的生效仓库（\u001f 是控制字符，
               不会出现在路径里 —— 与 collapsed 的键位约定同一条底线）。 */
            if (path.length > 0 && delivered(path) === true) continue
            next[key] = previous[key]
          }
          return next
        })
      }

      /* The mutation's own answer. Asked about the paths that changed, it costs a
         fraction of a whole-tree read, so the tick the reader just made is
         confirmed while they are still looking at it — and if another click has
         happened since, this reply is not about the state on screen any more and
         is dropped. `at` names the repository the paths belong to; empty means
         the applied one, which is the only case this ever was. */
      const confirmStaged = function (paths, at) {
        const repo = at != null && at.length > 0 ? at : appliedRepo
        const request = base(repo)
        request.paths = paths
        const epoch = repoEpoch(repo, sessionId)
        const finished = treeCountReadStart(repo)
        callHost('git/panel', request).then(function (reply) {
          finished()
          if (epoch !== repoEpoch(repo, sessionId)) return
          if (reply == null || reply.ok !== true) return
          /* 只有生效仓库的快照在这块屏上（setStatus）；别的仓库的确认读并进全局那份
             读数 —— 多选的变更分组和 chip 都从那里画。 */
          if (repo !== appliedRepo) {
            const record = treeRecord(repo)
            if (record != null && record.status != null) {
              publishTreeRead(repo, mergePanelStatus(record.status, reply), false, null)
            }
            return
          }
          setStatus(function (previous) { return mergePanelStatus(previous, reply) })
        }, function () { finished() })
      }

      /* ── one mutation after another, and none of them dims the panel ──

         A tick used to raise the panel's `busy` flag for as long as `git add`
         took (98–236ms measured, plus the read behind it), and `busy` is a
         panel-wide thing: the four header tools and the commit button render at
         40–45% opacity while it is up, and the commit button's own label swaps to
         `处理中…`, so the row's box moving was accompanied by the toolbar and the
         commit pane blinking on every single tick. What the flag was also buying
         is bought here instead: the two things a burst of clicks needs are order
         (the reader's calls reach git in the order they made them, so a tick and
         the untick after it cannot land reversed) and a commit that sees the
         index the reader sees (`git add` and `git commit` are separate processes,
         and a commit that starts before the add has finished commits the index
         from before the tick). */
      const queueMutation = function (run) {
        const next = panelBox.mutations.then(run, run)
        /* The chain itself must not carry a rejection forward: a failed `git add`
           is reported on screen, not by poisoning every mutation after it. */
        panelBox.mutations = next.then(function () {}, function () {})
        return next
      }

      /* ── 未跟踪目录的展开清单：进索引的东西要从清单里消失 ──

         展开时读回来的文件清单（untrackedFiles）是一份缓存。git add 掉某片叶子之后
         它就不再是未跟踪的了，可缓存还列着它 —— 展开行（?）与新的暂存行（A）于是
         同时出现：同一个文件两行、树里两个同名目录节点。所以改动索引的入口在这里
         把兑现的路径从清单里剔除；清单被整片清空时，那条目录也从屏上快照的
         untracked 里撤下（整片都进索引了，`?? dir/` 不再成立）。空数组本身留着：
         展开行说「没有文件」，下次折叠再展开会重读一份新的。 */
      const coveredByPaths = function (path, paths) {
        for (let i = 0; i < paths.length; i += 1) {
          const pick = text(paths[i])
          if (pick.length === 0) continue
          if (path === pick) return true
          if (pick.slice(-1) === '/' && path.length > pick.length && path.indexOf(pick) === 0) return true
        }
        return false
      }
      const repoKeysOf = function (repo) {
        return function (key) {
          const cut = key.indexOf('\u001f')
          /* 带前缀的键只在仓库对得上时算本仓库的；不带前缀的键来自单仓库视图
             （生效仓库），照旧算它。 */
          if (cut < 0) return true
          if (repo.length === 0) return false
          return key.slice(0, cut) === repo
        }
      }
      const pruneUntrackedListings = function (paths, repo) {
        if (paths.length === 0) return
        const mine = repoKeysOf(repo)
        setUntrackedFiles(function (previous) {
          let touched = false
          const next = {}
          for (const key in previous) {
            if (!Object.prototype.hasOwnProperty.call(previous, key)) continue
            if (mine(key) !== true) { next[key] = previous[key]; continue }
            const list = Array.isArray(previous[key]) ? previous[key] : null
            if (list === null) { next[key] = previous[key]; continue }
            const keep = []
            let dropped = false
            for (let i = 0; i < list.length; i += 1) {
              const inside = text(list[i])
              if (inside.length > 0 && coveredByPaths(inside, paths) === true) { dropped = true; continue }
              keep.push(list[i])
            }
            if (dropped === true) { touched = true; next[key] = keep } else { next[key] = previous[key] }
          }
          return touched === true ? next : previous
        })
      }
      /* 整片都进了索引的未跟踪目录（清单里每一条都被这次 add 盖住）：这些目录的
         `?? dir/` 条目在乐观快照里已经没有意义。 */
      const fullyStagedDirs = function (paths, repo) {
        const dirs = []
        if (paths.length === 0) return dirs
        const mine = repoKeysOf(repo)
        for (const key in untrackedFiles) {
          if (!Object.prototype.hasOwnProperty.call(untrackedFiles, key) || mine(key) !== true) continue
          const list = Array.isArray(untrackedFiles[key]) ? untrackedFiles[key] : null
          if (list === null || list.length === 0) continue
          let all = true
          for (let i = 0; i < list.length; i += 1) {
            const inside = text(list[i])
            if (inside.length === 0) continue
            if (coveredByPaths(inside, paths) !== true) { all = false; break }
          }
          if (all !== true) continue
          const cut = key.indexOf('\u001f')
          dirs.push(cut >= 0 ? key.slice(cut + 1) : key)
        }
        return dirs
      }
      const setStaged = function (files, staged, at) {
        if (files.length === 0) return
        const repo = at != null && at.length > 0 ? at : appliedRepo
        const paths = []
        for (let i = 0; i < files.length; i += 1) {
          const path = text(files[i].path)
          if (path.length > 0) paths.push(path)
        }
        if (paths.length === 0) return
        /* Everything already in flight describes the index before this call; one
           of those replies landing after it would paint the tick back to empty. */
        bumpRepoEpoch(repo, sessionId)
        const epoch = repoEpoch(repo, sessionId)
        const before = panelBox.status
        /* 乐观补丁只打在生效仓库那份屏上快照（panelBox.status 是它的）；多选分组里
           别的仓库没有本地快照可打，那一格等确认读回来再亮。 */
        const patched = repo === appliedRepo ? stageLocally(before, files, staged) : null
        if (patched !== null) {
          if (staged === true) {
            /* 展开清单里不再列这些路径；整片进索引的目录条目也一并撤下（理由见
               pruneUntrackedListings / fullyStagedDirs）。 */
            const gone = fullyStagedDirs(paths, repo)
            if (gone.length > 0) {
              const untracked = []
              for (let i = 0; i < patched.untracked.length; i += 1) {
                if (gone.indexOf(entryPath(patched.untracked[i])) >= 0) continue
                untracked.push(patched.untracked[i])
              }
              patched.untracked = untracked
            }
            pruneUntrackedListings(paths, repo)
          }
          panelBox.status = patched
          setStatus(patched)
        }
        const request = base(repo)
        request.paths = paths
        queueMutation(function () {
          return rpc(staged ? 'git/stage' : 'git/unstage', request).then(function () {
            setError(null)
            /* Only the newest click may paint from a read. A reply about a state
               the reader has already moved past — the tick this one replaced —
               would put that box back where it was for a frame. */
            if (epoch === repoEpoch(repo, sessionId)) confirmStaged(paths, repo)
          }, function (failure) {
            setError(failureText(failure))
            /* git did not do it, so those paths go back to what git last said —
               read, not from a snapshot that a later click has already moved on
               from. The newest click's own read is the one that answers. */
            if (epoch === repoEpoch(repo, sessionId)) confirmStaged(paths, repo)
          })
        })
      }

      /* ── 组工具条的四件套：添加 / 还原 / 暂存（54-changes.js 的工具条）──

         「添加」那一件就是 git add，走上面那个 setStaged —— add 本来就幂等，不需要
         自己的处理器（勾选已经是纯选中了，能走到按钮手的只有显式点击）。这几件不同：
         restore 把路径从索引和工作区一起抹回 HEAD，stash 把它们收进 stash 栈，答案都
         是「那几个路径现在干净了」，善后因此照 setStaged 的样子：只问那几条路径的
         确认读（confirmStaged，0.2s 那条路），列表里那几行立刻消失，不为它们排一次
         全树读。

         与点框（纯选中，零 rpc）不同，这些按钮要动面板的 busy：它们各只有一次点击、
         没有乐观补丁可打（git 说了算），点下去到读回来之间，按钮自己得看得见在忙 ——
         「不许让面板闪」的规矩（见 queueMutation 的注释）买的是连点，这里没有连点。 */
      const pickedPaths = function (files) {
        const paths = []
        for (let i = 0; i < files.length; i += 1) {
          const path = text(files[i].path)
          if (path.length > 0) paths.push(path)
        }
        return paths
      }

      const runGroupOp = function (method, files, at, extra, note) {
        const paths = pickedPaths(files)
        if (paths.length === 0) return
        const repo = at != null && at.length > 0 ? at : appliedRepo
        setBusy(true)
        setError(null)
        setOkNote('')
        /* 与 setStaged 同一个理由：在飞的读描述的是这次操作之前的仓库。 */
        bumpRepoEpoch(repo, sessionId)
        const epoch = repoEpoch(repo, sessionId)
        const request = base(repo)
        request.paths = paths
        if (extra != null) Object.assign(request, extra)
        queueMutation(function () {
          return rpc(method, request).then(function () {
            setBusy(false)
            setError(null)
            setOkNote(note(paths.length))
            if (epoch === repoEpoch(repo, sessionId)) confirmStaged(paths, repo)
          }, function (failure) {
            setBusy(false)
            setError(failureText(failure))
            /* git 没做成也要重读那几条路径：失败的原因（比如 stash 拒绝）常常已经改了
               它们的状态，屏幕不能停留在操作前的那一份上。 */
            if (epoch === repoEpoch(repo, sessionId)) confirmStaged(paths, repo)
          })
        })
      }

      /* 还原：git restore --source=HEAD --staged --worktree。破坏性，客户端已经两段式
         确认过；成功的话把「做了什么」说在成功条里，读者不用猜那几个文件去了哪。 */
      const revertPicked = function (files, at) {
        runGroupOp('git/restore', files, at, null, function (n) {
          return '已还原 ' + String(n) + ' 项：索引和工作区都回到 HEAD（被删的文件也已恢复）。'
        })
      }

      /* 暂存（stash）：非破坏，成功条里得说怎么拿回来 —— 不说的话 stash 就是黑洞。 */
      const stashPicked = function (files, at) {
        const count = pickedPaths(files).length
        runGroupOp('git/stash', files, at,
          { message: 'dsh-git-idea：暂存 ' + String(count) + ' 个文件' },
          function (n) {
            return '已收进 stash：' + String(n) + ' 项。git stash pop 可找回（git stash list 里能看到这一次）。'
          })
      }

      const changes = status != null && status.ok === true ? mergeChanges(status) : []
      let stagedCount = 0
      for (let i = 0; i < changes.length; i += 1) if (changes[i].staged === true) stagedCount += 1

      /* 多选时页签上的数字是**所有选中仓库**的合计（合计的每份都来自全局读数，
         treeCount）；没有多选时就是生效仓库那一个 —— 和今天一样。 */
      let changesBadge = changes.length
      if (changeSel.length > 0) {
        changesBadge = 0
        for (let i = 0; i < changeSel.length; i += 1) changesBadge += treeCount(changeSel[i])
      }
      /* 变更分组的每一组：{repo, status}，status 为 null 表示那次全树读还在飞。 */
      const changeGroups = changeSel.length > 0 ? changeSel.map(function (repo) {
        const record = treeRecord(repo)
        return { repo: repo, status: record === null ? null : record.status }
      }) : null

      const setStagedAll = function () {
        setStaged(changes, stagedCount === 0)
      }

      /* checkedPaths：变更页提交栏传来的勾选未暂存路径（生效仓库那一份）。非空时
         请求带 paths —— Host 在 commit 之前先 `git add -- 这些路径`，勾选即随
         这次提交走；不传 stageAll。为空时行为与从前一字不差：索引里有东西就裸提
         交，索引是空的（一件都没勾也没暂存过）才 stageAll 兜底。 */
      const commit = function (checkedPaths) {
        setBusy(true)
        const request = base(appliedRepo)
        request.message = message.trim()
        const picked = Array.isArray(checkedPaths)
          ? checkedPaths.filter(function (path) { return typeof path === 'string' && path.length > 0 })
          : []
        /* stageAll 兜底（一件都没勾、索引也空）：工作区全部进索引，变更树里的路径
           因此全都算兑现 —— 清账那一支要按这个口径算，否则「全部暂存并提交」之后
           账本里还挂着一批旧勾。 */
        const useStageAll = picked.length === 0 && stagedCount === 0
        if (picked.length > 0) request.paths = picked
        else if (useStageAll === true) request.stageAll = true
        /* 这次提交兑现了哪些勾选（清账用，见 clearCheckedFor）：picked（commit 前
           add 进去的，含展开出来的叶子）+ 本来就在索引里、随这次提交走的 + stageAll
           兜底时被全部 add 的。其余勾选原样留着 —— 它们没兑现。 */
        const delivered = picked.slice()
        for (let i = 0; i < changes.length; i += 1) {
          if (useStageAll !== true && changes[i].staged !== true) continue
          const path = text(changes[i].path)
          if (path.length > 0) delivered.push(path)
        }
        /* 提交用的就是屏上这一条：不等防抖，先把它按生效仓库存进 Host，草稿与
           这次提交才不会各说各话（同值在 Host 那边不写盘，多这一次往返都没有）。 */
        flushDraftSave(effectiveRepo, message)
        /* Behind the ticks rather than racing them: the button is no longer
           disabled while an `git add` is in flight, so the queue is what keeps
           the commit from describing an index the reader has already moved
           past. */
        queueMutation(function () {
          return rpc('git/commit', request, '提交失败').then(function () {
            setBusy(false)
            setError(null)
            /* 提交成功不再清空信息。清空买不到任何东西：git 已经把这条信息写进
               提交对象，输入框里那一份只是屏上的草稿；而连续提交（拆几次提交、
               或紧接着再提一次）恰恰要沿用同一条信息。它已经随 flush 存进 Host
               按这个仓库记着 —— 真想要空框，clearable 的 × 一下，那也是一条被
               记下来的「空」。 */
            /* 勾选账本跟着这次提交清账，只清兑现的那些（理由见 clearCheckedFor）；
               失败不清 —— 重试还得靠原来那批勾。 */
            clearCheckedFor(delivered)
            panelBox.needFull = false
            bump()
          }, function (failure) {
            setBusy(false)
            setError(failureText(failure))
          })
        })
      }

      const currentBranch = graph != null && graph.ok === true ? text(graph.currentBranch) : (refs != null && refs.ok === true && refs.current.length > 0 ? refs.current[0] : '')
      const branchValue = allRefs ? '@all' : (activeRef.length > 0 ? activeRef : '@current')
      /* Short labels: the branch trigger sits inside an inline "分支：…" cell, so
         "当前分支（main）" would be the widest thing in the toolbar. */
      /* 触发器里只放短标签（原生 select 时代留下的习惯：太长的名字会被裁半截字形，
         不如主动收短）；完整名在 title 里，也在浮动下拉面板的行里 —— 分支列表
         显示全名正是 BranchScopeSelect（本文件上方）要解决的问题。 */
      const shortRef = function (name) { return name.length > 12 ? name.slice(0, 11) + '…' : name }
      const branchOptions = [
        { value: '@current', label: '当前' + (currentBranch.length > 0 ? ' ' + shortRef(currentBranch) : ''), title: currentBranch },
        { value: '@all', label: '所有分支', title: '所有分支' },
      ]
      if (refs != null && refs.ok === true) {
        for (let i = 0; i < refs.local.length; i += 1) {
          branchOptions.push({ value: refs.local[i].data, label: shortRef(refs.local[i].data), title: refs.local[i].data })
        }
        for (let i = 0; i < refs.remote.length; i += 1) {
          for (let k = 0; k < refs.remote[i].refs.length; k += 1) {
            branchOptions.push({ value: refs.remote[i].refs[k].data, label: shortRef(refs.remote[i].refs[k].data), title: refs.remote[i].refs[k].data })
          }
        }
      }

      const authorLabels = { '': '作者' }
      const authorOptions = [h('option', { key: '__all', value: '' }, '作者')]
      if (authors != null && authors.ok === true) {
        for (let i = 0; i < authors.authors.length; i += 1) {
          const who = authors.authors[i]
          const value = who.email.length > 0 ? who.email : who.name
          authorLabels[value] = who.name
          authorOptions.push(h('option', {
            key: 'a' + i, value: value, title: who.name + ' · ' + String(who.count) + ' 个提交',
          }, who.name))
        }
      }

      const filterCount = (allRefs || activeRef.length > 0 ? 1 : 0)
        + (author.length > 0 ? 1 : 0)
        + (datePreset !== 'all' ? 1 : 0)
        + (pathFilter.length > 0 ? 1 : 0)
      const hasFilter = filterCount > 0 || search.length > 0
      const commitCount = graph != null && graph.ok === true ? graph.commits.length : 0
      const selectedCommit = selected !== null ? text(selected) : ''
      const canAct = repoOk && busy !== true && selectedCommit.length > 0
      const currentName = refs != null && refs.ok === true && refs.current.length > 0 ? refs.current[0] : ''
      const ahead = work != null && work.ok === true ? work.ahead : 0
      const behind = work != null && work.ok === true ? work.behind : 0
      const sequencer = work != null && work.ok === true ? text(work.sequencer) : ''
      const conflicts = status != null && status.ok === true ? status.unmerged.length : 0

      /* ── 快捷命令：变量上下文 + 执行 ──

         单选/详情属于「选中的那一条」（detail 就是它），{hashes} 属于多选（无多选退化为
         选中单条）。执行成功给绿色成功条（stdout 尾部 ~400 字符），失败进 error 区说
         「命令 + 原话」；两条路都照 runOp 的善后 bump 一次 —— 自定义命令可能动了 refs，
         Host 那边也把读缓存作废了（78-actions.js 的 quickRun）。放在 currentBranch /
         selectedCommit / detail 都已就位的地方：上下文是每帧现算的字面量。 */
      const quickCommands = plugin != null && Array.isArray(plugin.quickCommands) ? plugin.quickCommands : []
      const quickCtx = {
        branch: currentBranch,
        upstream: work != null && work.ok === true ? text(work.upstream) : '',
        hash: selectedCommit,
        hashes: multiSel.length > 0 ? multiSel.join(' ') : selectedCommit,
        subject: detail != null && detail.ok === true ? text(detail.subject) : '',
        author: detail != null && detail.ok === true ? text(detail.author) : '',
        email: detail != null && detail.ok === true ? text(detail.email) : '',
        date: detail != null && detail.ok === true ? text(detail.date) : '',
        tags: detail != null && detail.ok === true && Array.isArray(detail.tags) ? detail.tags.join(',') : '',
      }
      const runQuick = function (command) {
        if (busy) return
        setBusy(true)
        setQcConfirm(null)
        setQcEditor(null)
        setMenuOpen(null)
        setError(null)
        setOkNote('')
        const request = base(appliedRepo)
        request.command = command
        rpc('git/quick', request, '快捷命令执行失败').then(function (result) {
          setBusy(false)
          const raw = text(result.stdout).replace(/\s+$/, '')
          const shown = raw.length > 400 ? '…' + raw.slice(raw.length - 400) : raw
          setOkNote('$ ' + command + '\n' + (shown.length > 0 ? shown : '（没有输出）'))
          bump()
        }, function (failure) {
          setBusy(false)
          const said = commandDetail(failure.reply)
          setError('$ ' + command + '\n' + (said.length > 0 ? said : failureText(failure)))
          bump()
        })
      }

      const tool = function (key, label, title, onClick, options) {
        const opts = options == null ? {} : options
        const classes = ['dsh-git-tool']
        if (opts.danger === true) classes.push('dsh-git-danger')
        if (opts.on === true) classes.push('dsh-git-tool-on')
        /* 运行中的键（同步组专用，见 syncGroup）：字符转起来、title 说一声、按钮
           自身禁用防重复点击 —— 只锁自己，旁边的键照常可点。转的是包字符的 span
           而不是按钮：transform 对按钮的文字节点不生效，inline-block 的 span 才
           吃得到（CSS 里补，BranchIcon 是 svg 天生就吃）。 */
        const running = opts.running === true
        if (running) classes.push('dsh-git-tool-run')
        /* 图标键的 -ico 变体不再由这里出：拣选/还原/标签/分支搬进右键菜单后，这条
           工具条上只剩带字（或带字符图形）的键 —— 26px 方块的画法只属于差异头部。 */
        const parts = [running ? h('span', { key: 'l', className: 'dsh-git-spin' }, label) : label]
        if (typeof opts.badge === 'number' && opts.badge > 0) {
          parts.push(h('span', { key: 'b', className: 'dsh-git-tool-badge' }, String(opts.badge)))
        }
        return h('button', {
          key: key, type: 'button', className: classes.join(' '),
          disabled: opts.disabled === true,
          title: running ? title + '（运行中…）' : title,
          onClick: onClick,
          /* 右键菜单（目前只有 ↑ 用）：与左键同走 options 一格递进来，没给的键是
             undefined —— React 视同没有这个 handler，其余四键一字不变。 */
          onContextMenu: opts.onContextMenu,
        }, parts)
      }

      /* Syncing is a repository-level act, so it belongs in the panel header
         beside the branch it acts on — not in the commit graph's own toolbar,
         which is about the selected commit. The middle toolbar keeps only what
         the selection scopes. */
      /* 五个键的禁用只看「自己是不是在跑」，不再看面板级 busy：一个键转圈时，其余
         四个照常可点（点了进共享那条链排队），提交框、右键菜单、快捷命令也
         全程照常 —— busy 不再为这五个动作抬起来。 */
      const syncGroup = h('div', { className: 'dsh-git-sync' },
        tool('refresh', '⟳', '重新读取仓库（忽略缓存）', function () { runSync('refresh', refresh) },
          { disabled: !repoOk || syncRunningKey('refresh'), running: syncRunningKey('refresh') }),
        tool('fetch', '⇣', 'fetch：从所有远端取回最新引用（右键：取全量历史 / 浅取近 200 条）', function () { runSync('fetch', function () { return runOp('git/fetch', null, 'fetch') }) },
          { disabled: !repoOk || syncRunningKey('fetch'), running: syncRunningKey('fetch'),
            /* 右键：浅克隆那两件（取全量历史 / 浅取近 N 条）摆在光标处。菜单与顶栏
               ↑ 的推送菜单共用同一块 ContextMenu 浮层（光标锚定、点外/Esc/滚动/
               resize 关闭全是白拿的），内容在 ctxFetchItems 里按「这个仓库是不是浅
               克隆」收放。仓库没读出来时左键本来就是禁的，右键也不开菜单 —— 与 ↑
               同一条规矩。 */
            onContextMenu: function (event) {
              event.preventDefault()
              event.stopPropagation()
              if (repoOk !== true) return
              setCtxMenu({
                kind: 'fetch',
                x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
                y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
              })
            } }),
        /* ↓ 的右键（ctxPullItems）：三件「换个拉法」摆在光标处。运行态与左键同一
           条 runSync('pull', …) —— 转圈、再点保护、错误条全共用。仓库没读出来时
           左键本来就是禁的，右键也不开菜单 —— 与 ⇣ / ↑ 同一条规矩。 */
        tool('pull', '↓', 'pull：拉取并合入当前分支', function () { runSync('pull', function () { return runOp('git/pull', null, 'pull') }) },
          { disabled: !repoOk || syncRunningKey('pull'), running: syncRunningKey('pull'), badge: behind,
            onContextMenu: function (event) {
              event.preventDefault()
              event.stopPropagation()
              if (repoOk !== true) return
              setCtxMenu({
                kind: 'pull',
                x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
                y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
              })
            } }),
        /* 「rebase 更新」：↓ 的变基款。更新即变基 —— `git pull --rebase`（Host 无视
            pull.rebase 配置：按钮明说的要求，配置压不住），先 fetch 再把当前分支的
            本地提交摘下来重放到上游之后，历史保持一条直线、不造合并提交。走 runOp
            的 git/pull 同一条路（syncKey 沿用 'pull' 的先例：不抬面板级 busy，只是
            「这个动作自己在跑」的过路标记），所以没有上游时与 ↓ 一样进上游选择层，
            而不是甩一句 git 的天书。badge 不加 —— 领先/落后的数字是 ↓↑ 的事，这个
            键的语义说在 title 里。右键本单新开（ctxRebaseItems）：第一项与左键同路，
            最后一项是「放入对话框」—— 四个网络键里它是唯一一个原先没有右键菜单的。 */
        tool('rebase', '↷', 'rebase 更新：先 fetch 再把当前分支变基到上游（git pull --rebase，无视 pull.rebase 配置）',
          function () { runSync('rebase', function () { return runOp('git/pull', { rebase: true }, 'pull') }) },
          { disabled: !repoOk || syncRunningKey('rebase'), running: syncRunningKey('rebase'),
            /* ↷ 的右键（ctxRebaseItems）：本单新开。第一项与左键同路（变基更新），
               最后一项是「放入对话框」—— 四个网络键里它是唯一一个原先没有右键菜单
               的，读者想把它放进对话框，得有一条能开菜单的路。 */
            onContextMenu: function (event) {
              event.preventDefault()
              event.stopPropagation()
              if (repoOk !== true) return
              setCtxMenu({
                kind: 'rebase',
                x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
                y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
              })
            } }),
        /* ↑ 单击 = 推送优先 + 失败自动补救（PRD `.dsh/tmp/product/顶栏同步按钮/`）：
           先 git push；推成功就结束（成功条「推送完成：已推送当前分支」）；推失败才
           看 git 的原话 —— 「远端有你没有的提交」就按**项目级**补救方式拉一次
           （右键「自动补救方式 ›」里选，一仓一份），拉成功后再推一次；只补救一轮，
           第二次还失败就直接报错。「没有上游」走既有的自动设上游补推 / 右栏横幅；
           认证、权限、钩子、网络一次都不重试，错误条写 git 的原话 +「（没有做任何
           自动补救）」。detached（游离 HEAD）没有分支名可确认，照旧直接推，git 自己
           的原话（You are not currently on a branch）上错误条。runSync 照旧：转圈、
           再点保护。右键在光标处弹 kind='push' 的上下文菜单（ctxPushItems），与提交/
           分支行共用同一块 ContextMenu 浮层 —— 光标锚定、点外/Esc/滚动/resize 关闭
           全是白拿的。 */
        tool('push', '↑', 'push：推送当前分支；被远端拒绝（远端有你没有的提交）时按项目补救方式拉取后再推一次（只补救一轮）；'
          + '认证 / 权限 / 钩子 / 网络不重试（右键：只推送（失败不补救） / 强制推送 / 显示待推送列表 / 自动补救方式 › / 放入对话框）',
          function () { runPushThenRemedy() },
          { disabled: !repoOk || syncRunningKey('push'), running: syncRunningKey('push'), badge: ahead,
            onContextMenu: function (event) {
              /* 拦掉浏览器自带菜单的规矩与提交行/分支行同一条（preventDefault +
                 stopPropagation）；仓库没读出来时左键本来就是禁的，右键也不开菜单。 */
              event.preventDefault()
              event.stopPropagation()
              if (repoOk !== true) return
              setCtxMenu({
                kind: 'push',
                x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
                y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
              })
            } }))

      const branchTitle = (currentName.length > 0 ? currentName : 'HEAD')
        + (ahead > 0 ? ' · 领先 ' + String(ahead) : '')
        + (behind > 0 ? ' · 落后 ' + String(behind) : '')
      /* The branch chip is the switcher's handle: the name is already the thing
         the eye goes to, so making it the button saves a trip to the sidebar for
         the most frequent branch operation there is. */
      const branchChip = h('button', {
        key: 'chip', type: 'button',
        className: 'dsh-git-branch-chip' + (switcher === 'panel' ? ' dsh-git-branch-chip-on' : ''),
        title: switching !== null ? '正在切到 ' + switching + '…' : branchTitle + ' · 点击切换分支',
        onClick: function () { setSwitchMode(switcher === 'panel' ? null : 'panel') },
      },
        h(BranchIcon, { key: 'i', size: 13, spin: switching !== null }),
        h('span', { key: 'n', className: 'dsh-git-branch-name' }, currentName.length > 0 ? currentName : 'HEAD'),
        ahead > 0 ? h('span', { key: 'a', className: 'dsh-git-ab' }, '↑' + String(ahead)) : null,
        behind > 0 ? h('span', { key: 'b', className: 'dsh-git-ab' }, '↓' + String(behind)) : null)

      /* Inside the header, which spans the panel: the card then starts at the
         panel's left margin however many rows the header wraps to, and there is
         no measured offset to keep in sync. */
      const switchCard = switcher === 'panel'
        ? h('div', {
            key: 'sw', className: 'dsh-git-switch dsh-git-switch-panel',
            /* The same mark the hover card carries. Without it the card counts as
               "the panel behind the switcher", so pressing a branch row dismissed
               the card on pointerdown and the click never reached the row. */
            ref: function (node) { switcherNode = node },
          },
            h(BranchPicker, {
              sessionId: sessionId,
              repo: appliedRepo,
              mode: 'panel',
              dirty: status != null && status.ok === true
                ? status.staged.length + status.unstaged.length + status.untracked.length + status.unmerged.length
                : 0,
              onDone: function () { setSwitchMode(null) },
              onClose: function () { setSwitchMode(null) },
            }))
        : null

      /* The log toolbar follows IDEA's: the commit actions stay where they were,
         then one search box, then a display setting (the 「行：」 message-lines
         picker — not a filter) and every filter as an inline "name: value"
         trigger that clears itself. No bordered select boxes and no second row,
         so the graph keeps the height that row used to cost. */
      const lfCaret = h('span', { key: 'c', className: 'dsh-git-lf-caret' }, h(Icon, { name: 'down', size: 10 }))
      /* A native select is as wide as its WIDEST option, not the value it is
         showing: with the arrow suppressed that left "作者：mays" floating in a
         112px box with the caret and the × parked at the far end. Sizing the
         control to the label it currently displays keeps the three together.
         cap 是每条控件自己的上限：作者/时间还是 132；分支范围也是从这套量出来
         （触发器给 300）—— 但它的下拉列表已经是浮动面板（BranchScopeSelect），
         宽度自适应最宽的分支名，不再受触发器宽度限制；300 现在只管触发器关着时
         那个短标签，长名靠省略号 + title 兜住。 */
      const labelWidth = function (label, cap) {
        let w = 0
        for (let i = 0; i < label.length; i += 1) w += label.charCodeAt(i) > 0x2e80 ? 11.5 : 6.3
        /* +6 of slack: a select that is a hair too narrow clips its own text, and
           a clipped branch name is worse than six spare pixels. */
        return Math.min(cap != null ? cap : 132, Math.max(16, Math.round(w) + 6))
      }
      const lfWidth = function (label, cap) { return { width: String(labelWidth(label, cap)) + 'px' } }
      const lfClear = function (key, name, onClear) {
        return h('button', {
          key: key, type: 'button', className: 'dsh-git-lf-x', title: '清除' + name + '筛选',
          onClick: function (event) {
            stopEvent(event)
            /* The trigger is a <label> around a <select>: without preventDefault
               the click would also fall through and open the dropdown we are
               clearing. */
            if (event != null && typeof event.preventDefault === 'function') event.preventDefault()
            onClear()
          },
        }, '×')
      }

      const searchBox = h('div', {
        key: 'search', className: 'dsh-git-logsearch',
        title: '按提交信息或提交 ID 前缀筛选（短 hash / 完整 40 位都行），回车生效',
      },
        h('span', { key: 'i', className: 'dsh-git-logsearch-ico' }, h(Icon, { name: 'search', size: 13 })),
        h('input', {
          key: 'q', className: 'dsh-git-logsearch-input',
          placeholder: '搜索提交信息或 ID 前缀…',
          value: searchDraft,
          onChange: function (event) { setSearchDraft(event.target.value) },
          onKeyDown: function (event) { if (event.key === 'Enter') setSearch(searchDraft.trim()) },
        }),
        /* 搜索框右端：正在重新读取历史时这里转起来（× 的左边）。图标与左端那枚
           占位的搜索镜同一颗（13px，尺寸不改，只是转），所以框宽不变；title 说清
           这一转是哪一次读 —— 搜索词非空是「按搜索词」，其余筛选/刷新是「重新
           读取」。与计数左边那行小字同源（logBusy 一份账驱动）。 */
        logBusy !== null ? h('span', {
          key: 'busy', className: 'dsh-git-logsearch-busy dsh-git-spin',
          title: logBusy.searching === true ? '正在按搜索词重新读取提交历史' : '正在重新读取提交历史',
        }, h(Icon, { name: 'search', size: 13 })) : null,
        /* Shown as soon as there is anything to clear, applied or not: the box
           holds the draft, so an un-applied query is still one click from gone. */
        searchDraft.length > 0 || search.length > 0 ? h('button', {
          key: 'x', type: 'button', className: 'dsh-git-logsearch-x', title: '清空搜索',
          onClick: function () { setSearchDraft(''); setSearch('') },
        }, '×') : null)

      let branchLabel = branchOptions[0].label
      let branchFull = branchOptions[0].title
      for (let i = 0; i < branchOptions.length; i += 1) {
        if (branchOptions[i].value === branchValue) {
          branchLabel = branchOptions[i].label
          branchFull = branchOptions[i].title
          break
        }
      }
      const branchScoped = allRefs || activeRef.length > 0
      /* 分支范围的触发器 + 浮动下拉面板（本文件上方的 BranchScopeSelect）。选中
          语义与旧 select 的 onChange 一字不改：换范围必清选中提交 —— 历史都换一套
          了，旧的高亮没有继续成立的意义。× 回到默认范围（当前分支），照旧。 */
      const pickBranchScope = function (next) {
        setSelectedKey(null)
        if (next === '@all') { setAllRefs(true); setActiveRef('') }
        else if (next === '@current') { setAllRefs(false); setActiveRef('') }
        else { setAllRefs(false); setActiveRef(next) }
      }
      const branchFilter = h(BranchScopeSelect, {
        key: 'f:branch',
        options: branchOptions,
        value: branchValue,
        scoped: branchScoped,
        label: branchLabel,
        title: branchFull != null && branchFull.length > 0 ? branchFull : '当前分支',
        /* 触发器的宽度仍是 lfWidth 那套（cap 300 只管关着时的短标签，见 labelWidth
            的注释）；面板自己的宽度走 CSS 的 max-content，不吃这个数。 */
        widthStyle: lfWidth(branchLabel, 300),
        hint: '分支范围：历史只显示这个分支能到达的提交',
        onPick: pickBranchScope,
        onClear: function () {
          setSelectedKey(null); setAllRefs(false); setActiveRef('')
        },
      })

      const authorOn = author.length > 0
      const authorFilter = h('label', {
        key: 'f:author', className: 'dsh-git-lf' + (authorOn ? ' dsh-git-lf-on' : ''), title: '作者',
      },
        authorOn ? h('span', { key: 'k', className: 'dsh-git-lf-k' }, '作者：') : null,
        h('select', {
          key: 's', className: 'dsh-git-lf-select', value: author,
          style: lfWidth(authorLabels[author] !== undefined ? authorLabels[author] : '作者'),
          onChange: function (event) { setAuthor(event.target.value) },
        }, authorOptions),
        lfCaret,
        authorOn ? lfClear('x', '作者', function () { setAuthor('') }) : null)

      let dateLabel = '时间'
      for (let i = 0; i < DATE_PRESETS.length; i += 1) {
        if (DATE_PRESETS[i].id === datePreset) dateLabel = DATE_PRESETS[i].id === 'all' ? '时间' : DATE_PRESETS[i].label
      }
      const dateOn = datePreset !== 'all'
      const dateFilter = h('label', {
        key: 'f:date', className: 'dsh-git-lf' + (dateOn ? ' dsh-git-lf-on' : ''), title: '时间范围',
      },
        dateOn ? h('span', { key: 'k', className: 'dsh-git-lf-k' }, '时间：') : null,
        h('select', {
          key: 's', className: 'dsh-git-lf-select', value: datePreset,
          style: lfWidth(dateLabel),
          onChange: function (event) { setDatePreset(event.target.value) },
        }, DATE_PRESETS.map(function (preset) {
          /* Unset reads as the field's own name, the way IDEA's toolbar does. */
          return h('option', { key: preset.id, value: preset.id }, preset.id === 'all' ? '时间' : preset.label)
        })),
        lfCaret,
        dateOn ? lfClear('x', '时间', function () { setDatePreset('all') }) : null)

      const pathOn = pathDraft.length > 0 || pathFilter.length > 0
      const pathFilterNode = h('label', {
        key: 'f:path', className: 'dsh-git-lf' + (pathOn ? ' dsh-git-lf-on' : ''), title: '只看某个路径的历史，回车生效',
      },
        pathOn ? h('span', { key: 'k', className: 'dsh-git-lf-k' }, '路径：') : null,
        h('input', {
          key: 'i', className: 'dsh-git-lf-input',
          /* Grows with what is typed, so a draft never scrolls inside 44px. */
          style: { width: String(Math.min(110, Math.max(pathOn ? 40 : 46, 24 + pathDraft.length * 6))) + 'px' },
          placeholder: pathOn ? '' : '路径',
          value: pathDraft,
          onChange: function (event) { setPathDraft(event.target.value) },
          onKeyDown: function (event) {
            if (event.key === 'Enter') setPathFilter(pathDraft.trim())
            if (event.key === 'Escape') { setPathDraft(''); setPathFilter('') }
          },
        }),
        pathOn ? lfClear('x', '路径', function () { setPathDraft(''); setPathFilter('') }) : null)

      /* ── 「行：」显示选择器（右端簇里、提交计数的紧左边）──
         选项 1（默认）/2/3/4/5/8/10/全部：选 N 时每条提交显示信息的前 N 行
         （第 1 行是 subject，其余来自 body），「全部」显示完整信息。画法是上面
         MsgLinesSelect 的触发器 + 浮动面板（整枚控件可点），不再是原生 select。
         它是显示设置：不进 filterCount、没有 × 清除键、不动选中提交、不发任何
         git 读；归一化（'all' 原样、数字钳 1..10）照旧只动 msgLines 这一个 state。
         位置在右端的 dsh-git-tail 簇里 —— 计数永远最右，它紧贴其左（见 CSS）。 */
      const msgLinesSelect = h(MsgLinesSelect, {
        key: 'f:msglines',
        value: msgLines,
        title: msgLinesLabel(msgLines),
        hint: '显示提交信息行数：第 1 行是标题，其余行来自正文，「全部」显示完整提交信息',
        onPick: function (next) {
          if (next === 'all') { setMsgLines('all'); return }
          const parsed = parseInt(next, 10)
          setMsgLines(parsed >= 1 && parsed <= 10 ? parsed : 1)
        },
      })

      /* ── 「仓库」「工作树」两个下拉（PRD 方案 A：语义 = 该页左栏那一次单击）──
         历史页放在这条搜索工具条最前面、变更页放进页头那一行（视图开关旁边）。数据
         只用面板已经加载的那几份（shownRepos + worktrees + refs），**不发新读数**：
         仓库清单本来就在面板首帧之后落地，worktree 清单那条读 effect 的依赖是
         [appliedRepo, repoOk, freshAt, props.ready]、不分 tab，两页都白拿。
         空态/不可用一律以「置灰 + 悬停说清」呈现（禁用不是藏起来）：
           · 只有一个仓库：照旧显示当前那一个，置灰并说明没有可切换的第二个；
           · worktree 清单读取中 / 读取失败 / 空清单：置灰 + 三种原因各一句；
           · 折叠态与此无关：折叠只是收起块里的行，这两本账一直读着；
           · 当前项是 prunable 行：照旧标出来（行尾小字写「目录已丢失」）；变更页那种
             「切过去看改动」的语义下它不可选，历史页按分支过滤仍可选（只改历史视图，
             一个字节不碰 git）。
         窄宽时让位走这条工具条的既有单行惯例：触发器是 flex:0 1 auto + 省略号
         （.dsh-git-lfsel-btn），先挤窄自己，不换行、不把后面的同步键推下去。
         语义两页各一半（见各自 onPick）：历史页选工作树 = pickBranch（**不切生效
         仓库**）；变更页选工作树 = repoSingle（切生效仓库）。 */
      const repoLabelsNow = repoLabelMap(shownRepos)
      const repoPickOptions = []
      for (let i = 0; i < shownRepos.length; i += 1) {
        const path = text(shownRepos[i])
        if (path.length === 0) continue
        repoPickOptions.push({
          value: path,
          label: repoShortName(repoLabelsNow, path),
          title: path,
          note: path === effectiveRepo ? '当前' : '',
        })
      }
      const wtRowsNow = worktrees != null && worktrees.ok === true && Array.isArray(worktrees.worktrees) ? worktrees.worktrees : []
      const worktreePickOptions = function (repoModeOn) {
        const options = []
        for (let i = 0; i < wtRowsNow.length; i += 1) {
          const one = wtRowsNow[i]
          if (one == null || one.bare === true) continue
          const path = text(one.path)
          if (path.length === 0) continue
          const branch = one.detached === true ? '' : text(one.branch)
          const prunable = one.prunable === true
          const locked = one.locked === true
          const sub = branch.length > 0 ? branch : (one.detached === true ? '游离 HEAD' : '——')
          options.push({
            value: path,
            label: repoBaseName(path),
            title: path + '\n分支 ' + sub + (prunable ? '\n目录已丢失（git 里的登记还在）' : '')
              + (locked ? '\n已锁定' + (text(one.lockReason).length > 0 ? '：' + text(one.lockReason) : '') : ''),
            note: sub + (prunable ? ' · 目录已丢失' : ''),
            /* 变更页（repoModeOn）：目录已丢失的工作区切过去也看不了改动 —— 与左栏那
               一行「不可点」同一本账；历史页：过滤是一个分支名，目录丢了不影响这件事，
               只有「没有分支可过滤」（游离 HEAD）才禁。 */
            disabled: repoModeOn === true ? prunable : branch.length === 0,
          })
        }
        return options
      }
      const pickLabelOf = function (options, value, cap) {
        let label = ''
        for (let i = 0; i < options.length; i += 1) {
          if (options[i].value === value) { label = options[i].label; break }
        }
        return label.length > cap ? label.slice(0, cap) + '…' : label
      }
      const worktreePickNote = function () {
        if (worktrees == null) return '正在读取 worktree…'
        if (worktrees.ok !== true) return '读不到 worktree 清单（这里可能不是 git 仓库）'
        if (wtRowsNow.length === 0) return '没有通过 git worktree 添加的工作区（主目录不算）'
        return ''
      }
      const repoPickOf = function (pane) {
        const value = text(effectiveRepo)
        const label = pickLabelOf(repoPickOptions, value, 12)
        return h(ScopeSelect, {
          key: 'f:repo',
          field: '仓库',
          options: repoPickOptions,
          value: value,
          label: label.length > 0 ? label : (value.length > 0 ? repoBaseName(value) : '——'),
          title: value,
          hint: '这一页对着哪个仓库：与左栏仓库行单击同一件事（切生效仓库，历史 / 变更 / 提交都跟着换）',
          note: repoPickOptions.length <= 1 ? '这个工作区只有一个仓库 —— 没有可切换的第二个' : '',
          disabled: repoPickOptions.length <= 1,
          widthStyle: lfWidth(label.length > 0 ? label : '仓库', 96),
          onPick: function (path) { repoSingle(pane, path) },
        })
      }
      const wtPickOf = function (pane, repoModeOn) {
        const options = worktreePickOptions(repoModeOn)
        /* 当前项：仓库模式按路径（path == 生效仓库，与块里 ● 的判法同源）；历史模式
           按分支（那个工作区站着的分支 == 历史正过滤的分支，与块里 ● 同一个值）。 */
        let currentPath = ''
        for (let i = 0; i < wtRowsNow.length; i += 1) {
          const one = wtRowsNow[i]
          if (one == null || one.bare === true) continue
          const path = text(one.path)
          if (repoModeOn === true) {
            if (path === effectiveRepo) { currentPath = path; break }
            continue
          }
          if (one.detached === true) continue
          if (text(one.branch).length > 0 && text(one.branch) === activeRef) { currentPath = path; break }
        }
        const label = pickLabelOf(options, currentPath, 14)
        return h(ScopeSelect, {
          key: 'f:wt',
          field: '工作树',
          options: options,
          value: currentPath,
          label: label.length > 0 ? label : '全部',
          title: currentPath.length > 0 ? currentPath : '（没有选中工作树）',
          hint: repoModeOn === true
            ? '把生效仓库切到哪个工作区：与左栏 worktree 行单击同一件事（变更列表跟着换仓库）'
            : '按哪个工作区的分支过滤历史：与左栏 worktree 行单击同一件事（只改历史视图 —— 不 checkout、不切分支、不切生效仓库）',
          note: worktreePickNote(),
          disabled: options.length === 0,
          widthStyle: lfWidth(label.length > 0 ? label : '工作树', 110),
          onPick: function (path) {
            if (repoModeOn === true) { repoSingle(pane, path); return }
            for (let i = 0; i < wtRowsNow.length; i += 1) {
              const one = wtRowsNow[i]
              if (one != null && text(one.path) === path) {
                /* 与块里行单击同一个表达式：多选分组时先收拢回单仓库（pickBranch 的
                   那个 repo 参数），单仓库时不带仓库、只 setActiveRef。 */
                pickBranch(logSel.length > 0 ? effectiveRepo : '', text(one.branch))
                return
              }
            }
          },
        })
      }
      const logRepoPick = repoPickOf('log')
      const logWtPick = wtPickOf('log', false)
      const changesRepoPick = repoPickOf('changes')
      const changesWtPick = wtPickOf('changes', true)

      /* IDEA's arrangement of this strip: what you filter with on the left,
         what you do with the result on the right. */
      /* 提示亮着时整条工具条带一档 dsh-git-tools-busy：右端簇多了一行「搜索中…」，
         118px 的预留（CSS 按「行：选择器 + 六位计数」量的）容不下第四样，这一档把
         预留临时加宽，让「让位」发生在可以收缩的搜索框上（本模块既有的让位规矩，
         见 46-css.js 里 .dsh-git-tools 那条注释），而不是让这行字压到 ⚡ 键上。 */
      const toolbar = h('div', {
        className: 'dsh-git-tools' + (logBusy !== null ? ' dsh-git-tools-busy' : ''),
      },
        logRepoPick,
        logWtPick,
        searchBox,
        h('button', {
          key: 're', type: 'button', className: 'dsh-git-lf-flag' + (regexSearch === true ? ' dsh-git-lf-on' : ''),
          title: '正则表达式：把搜索词按正则解释（默认按字面匹配）',
          onClick: function () { setRegexSearch(regexSearch !== true) },
        }, '.*'),
        h('button', {
          key: 'cs', type: 'button', className: 'dsh-git-lf-flag' + (caseSensitive === true ? ' dsh-git-lf-on' : ''),
          title: '区分大小写（默认忽略大小写）',
          onClick: function () { setCaseSensitive(caseSensitive !== true) },
        }, 'Cc'),
        branchFilter,
        authorFilter,
        dateFilter,
        pathFilterNode,
        filterCount >= 2 ? h('button', {
          key: 'clear', type: 'button', className: 'dsh-git-lclear', title: '清除全部筛选',
          onClick: function () { resetFilters() },
        }, '全部清除') : null,
        h('span', { key: 'grow', className: 'dsh-git-grow' }),
        h('span', { key: 'sep', className: 'dsh-git-tsep' }),
        /* 拣选/还原/标签/分支那四个「作用于选中提交」的图标键不在这里了：它们搬进了
           提交行的右键菜单（对右键那条生效，见 ContextMenu），分支的复制/新建/删除
           也住进了分支行的右键菜单 —— 工具条只留过滤器和右边这个开菜单的按钮。 */
        h('span', { key: 'acts', className: 'dsh-git-acts' },
          h('button', {
            key: 'quick', type: 'button',
            className: 'dsh-git-acts-btn' + (menuOpen === 'quick' ? ' dsh-git-acts-btn-on' : ''),
            title: '快捷命令：一键执行自定义的命令模板（变量按当前分支和选中的提交代值）',
            disabled: !repoOk,
            ref: function (node) { quickBox.node = node },
            onClick: function (event) {
              stopEvent(event)
              setMenuOpen(menuOpen === 'quick' ? null : 'quick')
            },
          }, '⚡'),
          menuOpen === 'quick'
            ? h(QuickCommandsMenu, {
                key: 'q', open: true,
                onClose: function () { setMenuOpen(null) },
                trigger: quickBox,
                commands: quickCommands, ctx: quickCtx,
                onPick: function (one) { setMenuOpen(null); setQcConfirm(one) },
                onCreate: function () { setMenuOpen(null); setQcEditor('new') },
                onManage: function () { setMenuOpen(null); setQcEditor('list') },
              })
            : null),
        /* 右端一枚绝对定位的簇（.dsh-git-tail）：「行：」选择器紧贴提交计数的
           左边，计数永远还是最右一个 —— 计数几位数两者都不会重叠（簇内同一
           条 flex 行、同一档 gap，不用给选择器写死「计数宽 + 间距」的魔法数）。
           选择器照旧是显示设置：不进 filterCount、没有 ×、不动选中、不发读。 */
        h('span', { key: 'tail', className: 'dsh-git-tail' },
          /* 提交计数左边一行小字：正在重新读取历史时说一句，读完自己撤。搜索词非空
             说「搜索中…」，其余（作者/时间/路径/分支范围、加载更多、⟳、清空搜索）
             说「读取中…」—— 与搜索框那枚转圈是同一份账（logBusy），不各写一套判定；
             列表本身保持原样，这行字只是叠在工具栏上的提示。 */
          logBusy !== null ? h('span', {
            key: 'busy', className: 'dsh-git-busy dsh-git-dim',
            title: '正在重新读取提交历史：列表保留现有内容，读完自动替换',
          }, logBusy.searching === true ? '搜索中…' : '读取中…') : null,
          msgLinesSelect,
          /* Pinned to the right end of the strip, and short: the room it reserves
             is room the filters cannot use, and "200 条" says as much as
             "200 条匹配" once the filters above it are visible. */
          h('span', {
            key: 'count', className: 'dsh-git-count dsh-git-dim',
            title: String(commitCount) + (hasFilter ? ' 条匹配当前筛选' : ' 条提交'),
          }, String(commitCount))))

      /* 内联输入行：打标签 / 从提交新建分支（提交行右键）、以某分支为起点新建分支 /
         重命名分支（分支行右键）共用这一行。Enter 确认、Esc 取消。 */
      const promptRow = prompt === null ? null
        : h('div', { className: 'dsh-git-prompt' },
        h('span', { key: 'l', className: 'dsh-git-hint' },
          prompt.kind === 'tag' ? '标签名'
            : prompt.kind === 'branch-rename' ? '新名字'
            : (prompt.kind === 'branch-at' ? '新分支名（起点 ' + text(prompt.at) + '）' : '新分支名')),
        clearable('i', h('input', {
          key: 'i', className: 'dsh-git-input', autoFocus: true, value: prompt.value,
          placeholder: prompt.kind === 'tag' ? '例如 v1.0.0' : '例如 feature/login',
          /* 这几种 prompt 身上带着动作要用的格子（起点分支 / 旧名 / 仓库）：输入与
             清空只能换 value，其余字段一个都不能丢 —— 旧写法整包换掉（只留 kind），
             在只有 kind+value 的年代无所谓，branch-at / branch-rename 进来后就会
             把起点和旧名忘在第一次按键里。 */
          onChange: function (event) { setPrompt(Object.assign({}, prompt, { value: event.target.value })) },
          onKeyDown: function (event) {
            if (event.key === 'Enter') submitPrompt()
            if (event.key === 'Escape') setPrompt(null)
          },
        }), prompt.value.length > 0, function () { setPrompt(Object.assign({}, prompt, { value: '' })) }),
        h('button', {
          key: 'ok', type: 'button', className: 'dsh-git-btn dsh-git-primary',
          disabled: prompt.value.trim().length === 0, onClick: submitPrompt,
        }, prompt.kind === 'branch-rename' ? '重命名' : '创建'),
        h('button', {
          key: 'no', type: 'button', className: 'dsh-git-btn',
          onClick: function () { setPrompt(null) },
        }, '取消'))

      const SEQ_LABELS = { 'cherry-pick': '拣选', 'revert': '还原', 'merge': '合并', 'rebase': '变基' }
      const seqLabel = SEQ_LABELS[sequencer] !== undefined ? SEQ_LABELS[sequencer] : sequencer
      const doAbort = function () {
        setArmed('')
        runOp('git/sequence', { op: sequencer, action: 'abort' })
      }
      const banner = sequencer.length === 0 ? null : h('div', { className: 'dsh-git-banner' },
        h('span', { key: 't', className: 'dsh-git-banner-text' },
          '正在' + seqLabel + '：' + (conflicts > 0 ? String(conflicts) + ' 个文件冲突' : '等待提交')),
        tool('seq-cont', sequencer === 'merge' ? '提交合并' : '继续',
          sequencer === 'merge' ? '冲突解决并暂存后提交这次合并' : '冲突解决并暂存后继续',
          function () { runOp('git/sequence', { op: sequencer, action: 'continue' }) },
          { disabled: busy }),
        sequencer === 'merge' ? null : tool('seq-skip', '跳过', '跳过这个提交',
          function () { runOp('git/sequence', { op: sequencer, action: 'skip' }) },
          { disabled: busy }),
        armed === 'abort'
          ? tool('seq-abort', '确认中止', '放弃本次' + seqLabel + '，回到操作前的状态', doAbort, { disabled: busy, danger: true })
          : tool('seq-abort', '中止', '放弃本次' + seqLabel,
              function () { setArmed('abort') }, { disabled: busy }))

      /* 「推送并设为上游」的横幅。远端不取 refs.remote[0]：ctxPush 的同一条规则
         （guessPushRemote）—— origin 优先 → 仓库唯一远端 → 都不满足就不渲染自动推
         的按钮，横幅还在（「忽略」），话换成 ctxPush 那句：替读者挑一个远端并 -u
         绑上去，赌错的成本是上游指向一个他没想过的远端，出路是右键「修改跟踪分支…」
         自己指定（选择层按远端分组，多远端都能挑）。 */
      const upstreamBanner = needsUpstream === true && refs != null && refs.ok === true
        && Array.isArray(refs.remote) && refs.remote.length > 0
      const upstreamGuess = upstreamBanner ? guessPushRemote(refs) : ''
      const upstreamHint = upstreamBanner !== true ? null : h('div', { className: 'dsh-git-prompt' },
        h('span', { key: 'l', className: 'dsh-git-hint' },
          upstreamGuess.length > 0
            ? '这个分支还没有上游'
            : '该分支没有上游，仓库有多个远端 —— 请先用分支行右键「修改跟踪分支…」指定远端'),
        upstreamGuess.length > 0 ? h('button', {
          key: 'u', type: 'button', className: 'dsh-git-btn dsh-git-primary', disabled: busy,
          title: 'git push -u ' + upstreamGuess + ' ' + currentName + '（先弹确认框，点「推送」才真推）',
          onClick: function () {
            /* 两段式：远端在这里挑好带进确认框，框里点「推送」才发（pushConfirmRun
               发的命令与这行 title 一字不差）。repo 带生效仓库 —— 与顶栏 ↑ 同一条
               规矩，空串会把推送落到会话工作区（外层无远端仓库）。横幅先留着 ——
               确认成功关框时 setNeedsUpstream 还立着的话横幅还在，读者可以「忽略」
               掉它。 */
            openPushConfirm(currentName, appliedRepo, { remote: upstreamGuess, branch: currentName }, '')
          },
        }, '推送并设为上游（' + upstreamGuess + '）') : null,
        h('button', { key: 'n', type: 'button', className: 'dsh-git-btn', onClick: function () { setNeedsUpstream(false) } }, '忽略'))

      const shownRef = allRefs ? '' : (activeRef.length > 0 ? activeRef : (graph != null && graph.ok === true ? text(graph.ref) : ''))
      const effectiveSelection = selectedKey !== null ? selectedKey : shownRef

      /* ── the view switch lives in the header ──

         IDEA keeps this switch in the tool window's own toolbar, and that is
         where it belongs: it changes how the pane below is read. On a row of its
         own above the list it was a full line of the panel's height spent on two
         words, so it rides here instead — and only while the changes tab is the
         one on screen, because on the history it would toggle nothing. */
      const changesView = prefs.changesView === 'flat' ? 'flat' : 'tree'
      const viewButton = function (id, name, hint) {
        return h('button', {
          key: id,
          type: 'button',
          className: 'dsh-git-cview' + (changesView === id ? ' dsh-git-cview-on' : ''),
          title: hint,
          onClick: function () { saveSettings(Object.assign({}, prefs, { changesView: id })) },
        }, name)
      }
      /* ── 视图开关（树 / 扁平）与「全部差异」是两种东西 ──

         树 / 扁平是同一个列表的两种**布局**：互斥、选中态留在原地，所以它们住在一
         枚分段胶囊（dsh-git-cviews）里。「全部差异」是**钻进另一个页面**（整页换掉、
         还要返回），不是第三种布局 —— 塞进同一个胶囊里，读者会以为它是第三种布局，
         点下去会以为「列表没了」。所以胶囊保持原样，它做成胶囊**右边一枚独立的按钮**
         （同一个字号/高度，无胶囊底，与胶囊隔 8px）。窄宽时两者一起换行也无妨。 */
      const viewSwitch = needsSetup || tab !== 'changes' ? null : h('span', {
        key: 'views', className: 'dsh-git-viewbar',
      },
        /* 变更页那两只「仓库 / 工作树」下拉（PRD 方案 A）：与这一行的视图开关、「全部
           差异」同一排 —— 它们回答的是同一个问题「这一页现在对着哪个仓库 / 工作区」，
           所以和「这一页怎么读」放在一起。语义与左栏那一次单击逐字一致：选仓库 =
           切生效仓库，选工作树 = 把生效仓库切到那个工作区（repoSingle）。 */
        changesRepoPick,
        changesWtPick,
        h('span', { key: 'capsule', className: 'dsh-git-cviews' },
          viewButton('tree', '树', '文件树视图：按目录折叠'),
          viewButton('flat', '扁平', '扁平文件视图：每个文件一行，名字在前、目录压暗，按路径排序')),
        h('button', {
          key: 'all',
          type: 'button',
          className: 'dsh-git-cview dsh-git-cview-page',
          /* 没有任何改动时置灰：点进去看一张空页不是「速览」，只是浪费一次往返。 */
          disabled: changesBadge <= 0,
          title: changesBadge <= 0
            ? '当前没有改动可看'
            : '把这一批改动全摊在一页里看，按文件分组、只看差异行',
          onClick: function () { setAllDiffOpen(true); setDiffTarget(null); setMergeTarget(null) },
        }, '全部差异'))

      const header = h('div', { className: 'dsh-git-top' },
        h('span', { className: 'dsh-git-title' }, 'Git'),
        needsSetup
          ? h('span', { className: 'dsh-git-hint' }, '未检测到仓库')
          : h('div', { className: 'dsh-git-tabs' },
              /* The count on 变更 is what makes the changed files findable at
                 all: the panel opens on the history, and a tab that only says
                 "变更" gives no sign that anything is waiting behind it. */
              h('button', { type: 'button', className: 'dsh-git-tab' + (tab === 'changes' ? ' dsh-git-tab-on' : ''),
                title: changeSel.length > 0
                  ? String(changesBadge) + ' 个未提交改动（' + String(changeSel.length) + ' 个仓库的合计，点开逐仓库看）'
                  : (changesBadge > 0
                    ? String(changesBadge) + ' 个文件有未提交的改动，点开可以逐个看差异'
                    : '未提交的改动'),
                onClick: function () { setTab('changes'); setDiffTarget(null); setMergeTarget(null); setAllDiffOpen(false) } },
                '变更',
                changesBadge > 0 ? h('span', { key: 'n', className: 'dsh-git-tool-badge' }, String(changesBadge)) : null),
              h('button', { type: 'button', className: 'dsh-git-tab' + (tab === 'log' ? ' dsh-git-tab-on' : ''),
                title: '提交历史', onClick: function () { setTab('log'); setDiffTarget(null); setMergeTarget(null); setAllDiffOpen(false) } }, '历史'),
              /* 工作树页：每个仓库一组的 worktree 全景（26-wtreepane.js）。不带数字
                  角标 —— 与命令页同一条理由：组数既不稳定也不指导任何操作，数量在
                  页里说。 */
              h('button', { type: 'button', className: 'dsh-git-tab' + (tab === 'wtree' ? ' dsh-git-tab-on' : ''),
                title: '工作树全景：每个仓库一组 —— 主目录与它经 git worktree add 建出的链接工作树',
                onClick: function () { setTab('wtree'); setDiffTarget(null); setMergeTarget(null); setAllDiffOpen(false) } }, '工作树'),
              /* 命令页不带数字角标：面板执行过多少条 git 命令，这个数既不稳定也
                 不指导任何操作，放在页签上只是噪音；数量在读进来之后说在页面里。 */
              h('button', { type: 'button', className: 'dsh-git-tab' + (tab === 'cmdlog' ? ' dsh-git-tab-on' : ''),
                title: '这个 git 面板自己执行过的 git 命令',
                onClick: function () { setTab('cmdlog'); setDiffTarget(null); setMergeTarget(null); setAllDiffOpen(false) } }, '命令'),
              /* 配置页分两档：项目配置只关于眼前这个仓库（只写 --local 的提交身份、
                 git 自己的两个换行键、远端清单），全局配置（79-globalconfig.js）管
                 插件与这台机器 —— 原先 DSH 设置面板里的那一页搬到了这里。 */
              h('button', { type: 'button', className: 'dsh-git-tab' + (tab === 'config' ? ' dsh-git-tab-on' : ''),
                title: '项目配置与全局配置：项目管眼前这个仓库（会话完成后自动刷新/推送、提交身份、换行符与远端），全局管插件与这台机器（初始化分支、远程同步、快捷命令、git 位置、提交身份、本浏览器外观）',
                onClick: function () { setTab('config'); setDiffTarget(null); setMergeTarget(null); setAllDiffOpen(false) } }, '配置'),
              /* GitHub Actions：只在「origin 是 github.com」或「ghRepos 配了覆盖」时
                 出现（ghTabVisible，判定在上面的 ghRemoteSnap 那块）。切页签同样
                 收起 diff 与合并的钻下 —— 与其它四个按钮同一套手势。 */
              ghTabVisible === true
                ? h('button', { type: 'button', className: 'dsh-git-tab' + (tab === 'gh' ? ' dsh-git-tab-on' : ''),
                  title: 'GitHub Actions：这个仓库（或项目配置里覆盖的仓库）的 workflow 运行记录',
                  onClick: function () { setTab('gh'); setDiffTarget(null); setMergeTarget(null); setAllDiffOpen(false) } }, 'Actions')
                : null),
        needsSetup ? null : syncGroup,
        needsSetup ? null : branchChip,
        h('span', { key: 'grow', className: 'dsh-git-grow' }),
        viewSwitch,
        switchCard)

      /* What the diff on screen was read from. The file's own state as the last
         workspace read reported it, so staging it (from here or from the tree)
         re-reads the patch instead of leaving the old one up, plus the counter
         the refresh button bumps. */
      let diffSig = String(diffAt)
      if (diffTarget !== null && diffTarget.kind === 'file' && status != null && status.ok === true) {
        for (let i = 0; i < changes.length; i += 1) {
          if (changes[i].path === diffTarget.path) {
            diffSig += '|' + (changes[i].staged === true ? 'S' : '-') + text(changes[i].indexCode) + text(changes[i].workCode)
            break
          }
        }
      }

      let body
      /* 多选分组里点开的差异属于**那个**仓库的文件：diff 请求和它的暂存都带着仓库
         走；单仓库的 target 没有这一格，照旧落在生效仓库上。 */
      const diffRepo = diffTarget !== null && text(diffTarget.repo).length > 0 ? text(diffTarget.repo) : appliedRepo
      if (work == null) {
        body = h('div', { className: 'dsh-git-pane dsh-git-dim' }, '正在读取仓库…')
      } else if (needsSetup) {
        /* 说明页下面挂同一份仓库清单：工作区本身不是仓库时，这份清单恰恰是出路 ——
           里面嵌着的仓库点一下就打开（单击 = 切生效仓库，与左栏那条同一手势）。 */
        body = h('div', { key: 'setupwrap', className: 'dsh-git-setupwrap' },
          h(RepoSetup, {
            key: 'setup:' + appliedRepo + '|' + text(work.repo),
          sessionId: sessionId,
          initial: text(work.repo),
          reason: text(work.reason),
          /* git's own stderr only adds information when git itself misbehaved.
             For "no repository here" the explanation above already says it, and
             the raw fatal: line would just be noise. */
          stderr: text(work.reason) === 'git-error' ? text(work.stderr).slice(0, 400) : '',
          onOpen: function (next) {
            applyRepo(next)
            loadWork(next)
          },
        }),
        /* 这一份清单只承担「点一行就打开它」：老那一套 props（repoBaseProps）就够了 ——
           v0.4.0 的就地操作（行右键菜单、标题行右键、块内 note）在这一页不出现，
           说明页的样子与从前逐字节相同（PRD 3 的最后一句）。 */
        h('div', { key: 'setup-repos', className: 'dsh-git-setup-repos' }, h(RepoSwitcher, repoBaseProps('log'))))
      } else if (mergeTarget !== null) {
        /* 三方合并冲突界面占正文（和 diff 同一个下钻形状）。应用成功走既有刷新路：
           ⟳ 级整树重读（冲突组的消失、提交区警告的撤下都由它带出来），成功条说一句
           人话 —— 注意顺序：refresh() 自己会清 okNote，所以先刷新再记。 */
        body = h(MergeView, {
          key: 'merge',
          target: mergeTarget,
          sessionId: sessionId,
          onBack: function () { setMergeTarget(null) },
          onApplied: function (reply) {
            setMergeTarget(null)
            refresh()
            setOkNote('已解决 ' + mergeTarget.path + ' 的冲突并标记已解决'
              + (reply != null && reply.repo != null ? '（' + text(reply.repo) + '）' : ''))
          },
          /* ⚙ 的落点：面板自己的「配置」页。DSH 全局设置面板没有受支持的编程打开
             入口（59-merge.js 顶部说明过），面板内能到的设置类页面就是这一页。 */
          onSettings: function () { setMergeTarget(null); setTab('config') },
        })
      } else if (diffTarget !== null) {
        /* The diff takes the body, whichever list opened it, and the way back is
           the arrow in its own header — a drill-down rather than a third pane,
           because a pane narrow enough to fit beside two other columns is not
           wide enough to read a patch in. */
        /* ── 右列的数据：这个补丁是从哪个列表点开的，那个列表就跟过来 ──

           提交那一路直接用当前 detail 的文件（没有多仓库问题：一次提交属于它自己
           的仓库）；变更那一路是工作区快照 —— 多选分组里点开的文件属于**它自己
           那个**仓库，右列得是那个仓库的变更（全局那份读数，10-state.js 的
           treeRecord），拿屏上生效仓库的列表凑数会把两个仓库的路径混在一列。 */
        let diffRail = null
        /* railChanges 提升到这一层：下面「打开的差异跟着这一行现在的样子走」要在
           kind === 'file' 且 diffRepo !== appliedRepo 时去这一份读数里找那行现在的
           样子，而它只在变更那一路才有值 —— 声明留在 if/else 的哪一半里，这一层就
           够不着（半个代理的旧稿在这里留过一个 ReferenceError，多仓库分组点开的
           diff 一渲染就炸）。提交那一路它保持 changes 原值，没人读它。 */
        let railChanges = changes
        /* 右列也带 listKind / rev / repo（61-filemenu.js 的菜单在右列行的挂点上要
           用 —— rev 是「这棵文件树所属的提交」，range 那路取 selSpan.head 而不是
           base..head 表达式：菜单的从修订中获取 / 与本地比较都要单个 hash）。 */
        if (diffTarget.kind === 'commit') {
          if (detail != null && detail.ok === true && Array.isArray(detail.files) && detail.files.length > 0) {
            diffRail = { kind: 'commit', files: detail.files, listKind: 'commit', rev: text(detail.hash), repo: '' }
          }
        } else if (diffTarget.kind === 'range') {
          /* 选区视图点开的差异：右列是同一份合计清单（selectionSpan 的读，key 在
             眼前才算数）—— 退路也是它，与单提交那一路同一个形状。 */
          const rangeRail = rangeRead != null && rangeRead.key === selSpanKey ? rangeRead.reply : null
          if (rangeRail != null && rangeRail.ok === true && Array.isArray(rangeRail.files) && rangeRail.files.length > 0) {
            diffRail = { kind: 'commit', files: rangeRail.files, listKind: 'range', rev: selSpan != null ? text(selSpan.head) : '', repo: '' }
          }
        } else if (diffTarget.kind === 'local') {
          /* 「与本地比较」（文件右键菜单开的新 diff）：右列还是它的来处那棵文件树
             —— 提交详情在场用提交的，选区读在场用选区的。换文件走 diffRailOpen
             的 local 分支，kind 与 ref 不丢。 */
          if (detail != null && detail.ok === true && Array.isArray(detail.files) && detail.files.length > 0) {
            diffRail = { kind: 'commit', files: detail.files, listKind: 'commit', rev: text(detail.hash), repo: '' }
          } else {
            const rangeRail = rangeRead != null && rangeRead.key === selSpanKey ? rangeRead.reply : null
            if (rangeRail != null && rangeRail.ok === true && Array.isArray(rangeRail.files) && rangeRail.files.length > 0) {
              diffRail = { kind: 'commit', files: rangeRail.files, listKind: 'range', rev: selSpan != null ? text(selSpan.head) : '', repo: '' }
            }
          }
        } else {
          if (diffRepo !== appliedRepo) {
            const record = treeRecord(diffRepo)
            railChanges = record != null && record.status != null && record.status.ok === true
              ? mergeChanges(record.status) : []
          }
          diffRail = { kind: 'changes', changes: railChanges, listKind: 'worktree', rev: '', repo: diffRepo }
        }
        /* ── 打开的差异跟着这一行现在的样子走 ──

           diffTarget 记的是点开那一刻那一行的快照；可头部的「暂存」按钮（和补丁的
           分节，diffRequests 吃 target.staged）要回答的是「此刻这条路径的改动在不在
           索引里」，而暂存按钮、乐观补丁与确认读先后改掉 status 里的这一行 —— 拿
           点开时的旧快照画，按钮就说了不算。这里不写 state（渲染途中不许 set）：
           从同一份变更读数里把这一行现在的样子合出一枚新 target 交给 DiffView，
           补丁的分节因此也跟着对（头部那只勾选框已经改管选中账了，见下面 checked
           那一格 —— 它不读这份快照）；diffTarget 本身原样留着 —— 右列导航、返回键
           要的还是「当初点开的那一行」。多选分组里点开的文件属于它自己的仓库，找
           这一行得去那一仓的读数（railChanges）里找，生效仓库的 changes 里没有它。
           找不到（未跟踪目录展开后点开的文件、文件已被提交或还原掉）就照旧用旧
           快照 —— 和今天一字不差。 */
        let diffTargetNow = diffTarget
        if (diffTarget.kind === 'file') {
          const source = diffRepo !== appliedRepo ? railChanges : changes
          for (let i = 0; i < source.length; i += 1) {
            if (source[i].path === diffTarget.path) {
              diffTargetNow = changeDiffTarget(source[i], text(diffTarget.repo))
              break
            }
          }
        }
        /* 右列换文件：提交那一路 ref 不动、只换 path/from/status（和提交详情里
           点开一个文件是同一条路，diffSig 随 shape 变化自动重读补丁）；选区那一路
           同理，ref 钉在 base..head 上；与本地比较那一路 ref 钉在提交上（换一个
           文件继续比本地）；变更那一路走 changeDiffTarget，仓库跟着文件原来的
           那一格走。 */
        const diffRailOpen = diffRail === null ? undefined : function (file) {
          if (diffTarget.kind === 'commit') {
            setDiffTarget({
              kind: 'commit',
              path: text(file.path),
              from: text(file.from),
              ref: text(diffTarget.ref),
              status: text(file.status),
            })
            return
          }
          if (diffTarget.kind === 'range') {
            setDiffTarget({
              kind: 'range',
              path: text(file.path),
              from: text(file.from),
              ref: text(diffTarget.ref),
              status: text(file.status),
            })
            return
          }
          if (diffTarget.kind === 'local') {
            setDiffTarget({
              kind: 'local',
              path: text(file.path),
              from: '',
              ref: text(diffTarget.ref),
              status: text(file.status),
            })
            return
          }
          setDiffTarget(changeDiffTarget(file, text(diffTarget.repo)))
        }
        body = h(DiffView, {
          key: 'diff',
          target: diffTargetNow,
          repo: diffRepo,
          /* blame 注解（行号菜单开关的读数）与行号菜单的动作挂点：读数 key 对不上
             当前目标时 DiffView 那边画空条，等上面那条 effect 把新读数送进来。 */
          blame: blameOn === true ? blameData : null,
          fragOpen: fragOpen,
          onGutterMenu: openGutterMenu,
          /* 「查看文件」的路径根：diff 有自己的仓库（多仓库分组里点开的）就用它，
             没有才落生效仓库 —— 后者兜住「还没应用过任何路径、appliedRepo 还是空」
             的首屏，work.repo 是 Host 解出来的仓库绝对路径。viewFileButton 拿它拼
             绝对路径再对照会话工作区。 */
          repoRoot: diffRepo.length > 0 ? diffRepo : effectiveRepo,
          sessionId: sessionId,
          sig: diffSig,
          busy: busy,
          rail: diffRail,
          onOpenFile: diffRailOpen,
          onFileContext: openFileMenu,
          collapsed: collapsed,
          onToggle: toggle,
          onBack: function () { setDiffTarget(null) },
          onRefresh: function () { setDiffAt(diffAt + 1) },
          onStage: diffTarget.kind === 'file'
            ? function (staged) { setStaged([{ path: diffTarget.path }], staged, diffRepo) }
            : undefined,
          /* 头部勾选框的选中账（勾选=选中，见 checked 的注释）：只服务变更页点开的
             worktree 文件 diff（kind === 'file' 只有这一条路）。键按勾选账本自己的
             前缀规矩拼 —— 这里的仓库取 diffTarget 原带的那个（单仓库=空串、多仓库
             =分组仓库），不是 diffRepo 落到生效仓库后的那份，两套名字在这里对齐。 */
          checked: diffTarget.kind === 'file'
            ? checked[(text(diffTarget.repo).length > 0 ? text(diffTarget.repo) + '\u001f' : '') + text(diffTarget.path)] === true
            : undefined,
          onToggleCheck: diffTarget.kind === 'file'
            ? function () {
                const at = text(diffTarget.repo)
                const key = (at.length > 0 ? at + '\u001f' : '') + text(diffTarget.path)
                setCheckedAt(at, [text(diffTarget.path)], checked[key] !== true)
              }
            : undefined,
          /* ── 按行暂存（55-diff.js 的行选择模式）的两个落点 ──

             成功：整树重读（refresh 会把勾选、提交区、列表都换成操作后的样子）+ 差
             异重读（setDiffAt 让 DiffView 的读取 effect 按新账重发 git/diff）+ 提示条
             说清动了多少行。顺序要紧：refresh() 自己会清 okNote，提示必须写在它后面
             —— 反过来的话那句话会被这一下抹掉。失败：把 git 的原话（或宿主那句人话）
             送进面板的错误条，索引一个字节没动 —— 这一屏的补丁原样留着，读者可以
             重新读一次再选。 */
          onLineStageApplied: diffTarget.kind === 'file'
            ? function (reply, mode, spots, hunks) {
                const at = text(diffTarget.repo)
                /* ── 这个文件退出列表勾选 ──
                   提交按钮的自动 add 对勾选项做事，而按行暂存已经把索引里那几行挑好
                   了；勾着的话提交前那次 `git add -- <路径>` 会把整文件连同调试日志
                   一起塞进索引 —— 白挑。与「添加到忽略」写完清勾选同一先例：动作成功
                   的那一刻就撤掉这本账，并在提示条同一句里说清。 */
                const key = (at.length > 0 ? at + '\u001f' : '') + text(diffTarget.path)
                const wasChecked = checked[key] === true
                if (wasChecked === true) setCheckedAt(at, [text(diffTarget.path)], false)
                refresh()
                setDiffAt(function (previous) { return previous + 1 })
                const did = mode === 'staged' ? '已取消暂存 ' : '已暂存 '
                setOkNote(did + String(spots) + ' 处（' + String(hunks) + ' 段）：' + text(diffTarget.path)
                  + (wasChecked === true ? '；这个文件已退出勾选，点提交只提交索引里那部分' : ''))
              }
            : undefined,
          onLineStageFailed: diffTarget.kind === 'file'
            ? function (message) { setError(text(message).length > 0 ? message : '按行暂存没有做成') }
            : undefined,
        })
      } else if (tab === 'changes' && allDiffOpen) {
        /* 一页看全部差异（55b-diffall.js）：变更页整页钻下，与单文件差异同一个形状。
           数据全在这一页自己手里（两次 git/diff-all：已暂存 + 未暂存），面板只负责
           三件事 —— 返回、把组头点开的文件交给 diffTarget、以及给一个会变的 sig 让它
           知道该重读。 */
        body = h(DiffAllView, {
          key: 'diffall',
          sessionId: sessionId,
          repo: appliedRepo,
          /* 折叠与滚动位置的家（见上面 allDiffBox 的注释）。 */
          box: allDiffBox,
          /* 侧栏 Ctrl 多选了别的仓库时，这一页只聚合生效仓库 —— 话写在页头，
             读者不会把「别的仓库没进来」当成漏了文件。 */
          scopeNote: changeGroups === null ? ''
            : '这次只聚合生效仓库 ' + repoShortName(repoLabelMap(shownRepos), appliedRepo) + '（侧栏可切仓库）',
          /* 与单文件差异的 diffSig 同一类账：⟳（diffAt）、整树重读（freshAt）、按行
             暂存落地都会让它变，这一页跟着重读。 */
          sig: String(diffAt) + '|' + String(freshAt),
          onBack: function () { setAllDiffOpen(false) },
          /* 组头右键：复用文件行那张菜单（至少「复制完整差异」在），范围与单文件
             那一行一致 —— listKind 是工作区那一路，staged 只在这个文件只有已暂存
             那一段时才为真（两段都有时按未暂存读，与「与本地比较」那一行的口径
             同源）。 */
          onFileContext: function (one, event) {
            openFileMenu(fileMenuTarget('worktree', '', appliedRepo, one.path, {
              untracked: one.untracked === true, staged: one.staged === true,
              conflict: false, from: text(one.from), raw: one,
            }), event)
          },
          onOpenFile: function (one) {
            setDiffTarget(changeDiffTarget({
              path: one.path,
              staged: one.section === 'staged',
              /* 未暂存那一段的「有未暂存改动」标记：changeDiffTarget 读它决定要不要
                 读 worktree 分节（空串 = 只要另一段）。 */
              workCode: one.section === 'staged' ? '' : 'M',
              displayCode: one.status,
              untracked: one.untracked === true,
            }))
          },
        })
      } else if (tab === 'changes') {
        body = h(ChangesPane, {
          work: status,
          collapsed: collapsed,
          busy: busy,
          message: message,
          selectedKey: selectedKey,
          onToggle: toggle,
          onSelect: function (key) { setSelectedKey(key) },
          onSetStaged: setStaged,
          onSetStagedAll: setStagedAll,
          /* 勾选账本（勾选=选中）：整本按前缀规矩传下去，scope 自己剥出本仓库那一片
             （makeScope 的 localView）；写回统一走 onSetCheckedAt —— 单仓库 scope
             传空仓库（键不带前缀），多仓库分组带各自的仓库全路径。 */
          checked: checked,
          onSetCheckedAt: setCheckedAt,
          /* 提交信息的变化都从 changeMessage 走（含 clearable 的清空）：上屏之外
             还要排一次防抖的草稿保存 —— 见上面草稿那一块。 */
          onMessage: changeMessage,
          onCommit: commit,
          /* 默认变更列表工具条的还原/暂存：与 onSetStaged 同一套「单仓库不带仓库、多仓库
             带仓库」的接法（见 makeScope 的转发）。 */
          onRevert: revertPicked,
          onStash: stashPicked,
          /* 多仓库：侧栏、分组、按仓库落下去的四个回调。分组为 null 时（单选/没多选）
             变更树与今天完全一样 —— 分组、键名、勾选手势一字不差。 */
          repoProps: repoPropsFor('changes'),
          /* 工作树块（25-worktree.js）：数据复用面板级 worktrees/refs 读数 —— 那
             两条 effect 的依赖是 [appliedRepo, repoOk, freshAt, props.ready]，不分
             tab，变更页白拿，不为此多发一次读数。这里的行点击不是过滤历史而是
             「切生效仓库」：走 repoSingle —— 多选时先收拢回单仓库再切到那个工作
             区，变更列表跟着新仓库重读；点的就是当前生效工作区时 repoSingle 原地
             返回，无副作用。只给 onPickWorktree、不给 onPickBranch/activeRef/repo，
             WorktreeBox 自己退回按路径高亮的仓库模式（25-worktree.js 顶部注释）。
             onWorktreeAdd（25-worktree.js v1.3）：worktree 块「快速创建」表单的发单
             回调（上面 worktreeAdd 统一发 git/worktree-add + bump 重读）；表单创建
             成功后的「切到新工作区」在本页走下面现成的 onPickWorktree —— 变更列表
             直接切过去。refs 递分支树同一份（refs.local[i].data = 本地分支短名、
             refs.remote[j].refs[k].data = origin/x 全短名）：表单的检出提示清单与
             「新分支撞名」预检都从它免费查。 */
          worktreeProps: {
            data: worktrees,
            refs: refs,
            effective: effectiveRepo,
            /* 主目录行（25-worktree.js v1.2）：wtMain 是面板级那份 git/wt-main 读数；
               onOpenMain 与仓库行单击同一条 repoSingle 路（切生效仓库 + 变更列表重读）；
               onConfigure 切到配置页并把本页编辑目标对到生效仓库 —— setRepoSelection
               的 'config' 格就是配置页读的那个 pick（GitConfigPane 的 storedPick），
               是现成入口，不必新造。 */
            wtMain: wtMain,
            onOpenMain: function (path) { repoSingle('changes', path) },
            onConfigure: function () {
              if (effectiveRepo.length > 0) setRepoSelection(sessionId, 'config', [effectiveRepo])
              setTab('config')
            },
            onPickWorktree: function (path) { repoSingle('changes', path) },
            onWorktreeAdd: worktreeAdd,
            /* onWorktreeRemove（25-worktree.js v1.4）：worktree 块清除（游离 / 目录
               已失联的行右键、块头「…」一键清除）的发单回调 —— 上面 worktreeRemove
               统一发 git/worktree-remove + bump 重读；清单刷新全靠 bump，块自己
               不再按答复清单刷一遍。 */
            onWorktreeRemove: worktreeRemove,
            /* ── v1.5 四个就地动作（80-panel.js 上面那三个闭包）──
               sessionId：块里的分支切换器浮层要它（BranchPicker 的每条请求都带会话）；
               sequencer：半成品现场只对生效仓库有读数，块据此把「已推送到远端 /
                   半成品」那几格灰掉（非生效仓库的现场由宿主在写路径里拒）；
               onWorktreeCommitAction / onWorktreeOpenChanges / onWorktreePush：撤销·
               反向·丢弃 / 跳去变更页 / 推送。三个提交动作答复 {ok, text}，块写进自己的
               note 格（与清除的成败报账同一落点）。 */
            sessionId: sessionId,
            sequencer: sequencer,
            onWorktreeCommitAction: worktreeCommitAction,
            onWorktreeOpenChanges: worktreeOpenChanges,
            onWorktreePush: worktreePush,
          },
          groups: changeGroups,
          onRepoSingle: function (path) { repoSingle('changes', path) },
          onSetStagedAt: function (repo, files, staged) { setStaged(files, staged, repo) },
          onRevertAt: function (repo, files) { revertPicked(files, repo) },
          onStashAt: function (repo, files) { stashPicked(files, repo) },
          onToggleUntrackedAt: function (repo, dir) { toggleUntracked(dir, repo) },
          onOpenDiffAt: function (repo, file) { setDiffTarget(changeDiffTarget(file, repo)) },
          /* 冲突行：点开的是三方合并界面（59-merge.js），不是 diff —— 双码红色那批
             行的活儿是「做选择」，普通补丁给不了。仓库跟着行走（多仓库分组里点开的
             冲突属于它自己那个仓库），单仓库的调用不带仓库 = 生效仓库。 */
          onOpenConflictAt: function (repo, file) {
            setMergeTarget({ repo: text(repo), path: text(file.path), code: text(file.workCode) })
          },
          /* 文件右键菜单（61-filemenu.js）：仓库跟着行走 —— 菜单里的还原/删除/
             显示历史都要落在这一行自己那个仓库上，与 onOpenDiffAt 同一条规矩。
             target 由行那一侧拼好（repo 为空 = 组仓库由这里盖章）。 */
          onFileContextAt: function (repo, target, event) {
            openFileMenu(Object.assign({}, target, { repo: text(repo) }), event)
          },
          /* One click on a file row, in either list, is what opens the patch —
             selecting a row in IDEA's commit window and getting its diff on the
             right is the same gesture, and a row that only highlights leaves the
             reader with no way to the text at all. */
          onOpenDiff: function (file) { setDiffTarget(changeDiffTarget(file)) },
          /* 单仓库那份的冲突行点击（54-changes.js 的 scope 转发）；与 onOpenDiff 的
             关系同上 —— 这一条只服务「冲突组」的行，别的行不会走到它。 */
          onOpenConflict: function (file) {
            setMergeTarget({ repo: '', path: text(file.path), code: text(file.workCode) })
          },
          untrackedOpen: untrackedOpen,
          untrackedFiles: untrackedFiles,
          onToggleUntracked: toggleUntracked,
        })
      } else if (tab === 'wtree') {
        /* 工作树页（26-wtreepane.js）：只画手里那份数据 —— 打开面板时的后台预读、
           ⟳ / bump / 切生效仓库后的重读都在上面那条 [wtreeData] effect 里，组件自身
           不发读数（25-worktree.js 同一条纪律）。单击行 = repoSingle('changes', …)：
           与变更页 worktree 块的 onPickWorktree 同一条既有语义 —— 多选先收拢回单
           仓库、生效仓库切到该行路径、变更列表跟着重读；点的就是当前生效目录时
           repoSingle 原地返回，无副作用。labels 与仓库清单同名同标（一个仓库在
           面板里只有一个短名），workspace 给折叠账分键，refs 给生效组的 ↑↓ 徽章
           免费查。 */
        body = h(WtreePane, {
          data: wtreeData,
          refs: refs,
          effective: effectiveRepo,
          workspace: workspaceOf(sessionId),
          labels: repoLabelMap(shownRepos),
          onPick: function (path) { repoSingle('changes', path) },
        })
      } else if (tab === 'cmdlog') {
        /* 只读页：列表是上面那条后台路攒下的读数（面板自己执行过的 git 命令）。
           点「重新读取」也是同一条路：不清列表、不置 loading，读完增量合并 —— 和
           弹窗打开、bump 一个待遇。 */
        body = h(CommandLogPane, {
          log: cmdLog,
          onReload: function () { readCmdLog(freshAt, cmdLogBox.opens) },
        })
      } else if (tab === 'config') {
        /* 远端表一变就当作仓库动过一次：分支树的「远程」分组、顶栏 ↑ 的数都从
           refs 来（Host 那边 panelMutate 已失效读缓存），bump 走 ⟳ 同一条读路
           把它们刷新。 */
        body = h(GitConfigPane, {
          sessionId: sessionId, sessionAware: props.sessionAware === true,
          /* 多仓库：项目档页首的「仓库」组吃的就是侧栏这份清单，默认编辑目标 =
             生效仓库 —— 都从这里递进去，配置页自己不再解一遍。 */
          repoList: repoList, effective: effectiveRepo,
          onChanged: function () { bump() },
        })
      } else if (tab === 'gh') {
        /* GitHub Actions（71-gh-pane.js）：懒加载就是它自己 —— 组件挂载才发
           git/gh-actions，未授权时连这条也不发（页内只有手动 ⟳）。 */
        body = h(GhActionsPane, {
          sessionId: sessionId, effective: effectiveRepo,
          sessionAware: props.sessionAware === true,
        })
      } else {
        /* ── 右栏（CommitDetail）的窄屏折叠：三种形态，宽屏只有第三种 ──
           折叠（窄屏默认）：CommitDetail 整个不渲染，右缘一条竖向展开条
             dsh-git-detailbar（竖排「提交详情 ▸」，已选中提交附文件数），点了展开；
           窄屏展开：详情栏照旧渲染，顶上加一条收起键 dsh-git-detailfold —— 与折叠
             条是同一只开关（detailOpen）的两副面孔；外面包一层 dsh-git-detailwrap
             纵排，CommitDetail 本体与 .dsh-git-detail 一个字没动（52-detail.js 没
             改），group-title 的文字原样；
           宽屏（含量不到宽度的替身）：detailNode 原样直挂 —— .dsh-git-body 的
             className、子节点与改动前逐字节一致（ref 不进渲染结果），这是不变量。 */
        const detailCollapsed = detailOpen === null ? narrowBody.narrow : detailOpen === false
        /* ── 选区视图：多选连续时详情栏换成「n 条提交合并视图」 ──

           rangeRead 只认眼前的段（key 比对，见 selSpanKey 的注释）；不连续的多选
           维持单提交详情，顶部给一条置灰入口说清为什么点不动。 */
        const rangeNow = rangeRead != null && rangeRead.key === selSpanKey ? rangeRead.reply : null
        const rangeActive = selSpan != null && selSpan.contiguous === true && selSpan.base.length > 0
        const rangeBlocked = selSpan != null && selSpan.contiguous !== true
        const detailNode = rangeActive === true
          ? h(RangeDetail, {
              span: selSpan,
              reply: rangeNow,
              collapsed: collapsed,
              /* 文件树复制要的仓库根：历史详情只显示生效仓库的历史，所以前缀就是它
                 （52-detail.js 的 absoluteRepoPath 按它拼绝对路径）。 */
              repoPath: effectiveRepo,
              selectedKey: selectedKey,
              onToggle: toggle,
              onSelect: function (key) { setSelectedKey(key) },
              baseShort: hashShort(selSpan.base),
              headShort: hashShort(selSpan.head),
              rangeLabel: '（' + hashShort(selSpan.base) + '..' + hashShort(selSpan.head) + ' 的合计）',
              onOpenDiff: function (file) {
                setDiffTarget({
                  kind: 'range',
                  path: text(file.path),
                  from: text(file.from),
                  ref: selSpanKey,
                  status: text(file.status),
                })
              },
              /* 文件右键菜单（61-filemenu.js 的 target 由 52-detail.js 拼好）。 */
              onFileContext: openFileMenu,
              onExit: function () { setMultiSel([]) },
            })
          : h(CommitDetail, {
              detail: detail, collapsed: collapsed, selectedKey: selectedKey,
              /* 同上：文件树复制键的绝对路径前缀 = 面板当前在看的仓库。 */
              repoPath: effectiveRepo,
              onToggle: toggle, onSelect: function (key) { setSelectedKey(key) },
              /* A file in a commit is the commit's own read: same path, but the
                 two states are that commit and its first parent. */
              onOpenDiff: function (file) {
                setDiffTarget({
                  kind: 'commit',
                  path: text(file.path),
                  from: text(file.from),
                  ref: detail != null ? text(detail.hash) : '',
                  status: text(file.status),
                })
              },
              /* 文件右键菜单：target 的 rev 是 detail.hash（52-detail.js 拼好）。 */
              onFileContext: openFileMenu,
            })
        /* 不连续多选的置灰入口：解释为什么不能合并查看（选区不连续）。 */
        const rangeAside = rangeBlocked === true
          ? h('div', {
              className: 'dsh-git-rangeblock',
              title: '选区不连续，不能合并查看：中间隔着未选中的提交，base..head 的合计改动会把它们也算进来',
            }, '已选中 ' + String(selSpan.targets.length) + ' 条提交 —— 选区不连续，不能合并查看（Ctrl+点击把中间的行补上，或逐条移出）')
          : null
        const detailSide = narrowBody.narrow === true
          ? h('div', { className: 'dsh-git-detailwrap' },
            h('div', {
              className: 'dsh-git-detailfold',
              title: '收起提交详情（收起后从右缘那条「提交详情」展开条再展开）',
              onClick: function () { setDetailOpen(false) },
            },
              h('span', { className: 'dsh-git-detailfold-label' }, '提交详情'),
              h('span', { className: 'dsh-git-detailfold-glyph' }, '▾')),
            rangeAside,
            detailNode)
          : (rangeAside !== null ? [rangeAside, detailNode] : detailNode)
        /* 折叠态的那一条：已选中提交时附文件数，空态/错态只写「提交详情」——
           空着还报数是噪音。 */
        const detailBar = h('div', {
          className: 'dsh-git-detailbar',
          title: '展开提交详情（提交的文件列表与信息收在这里）',
          onClick: function () { setDetailOpen(true) },
        },
          h('span', { className: 'dsh-git-detailbar-label' }, '提交详情'),
          h('span', { className: 'dsh-git-detailbar-glyph' }, '▸'),
          detail != null && detail.ok === true && detail.files.length > 0
            ? h('span', { className: 'dsh-git-detailbar-count' }, String(detail.files.length) + ' 个文件')
            : null)
        /* ── 两道竖向分割线（宽屏才有）──

           窄屏（narrowBody.narrow，46-css.js 207 行起的折叠形态）一个都不渲染、
           CSS 变量也不挂 —— 现有折叠行为一字不改。宽屏把两个把手挂进 body：
           absolute 定位不占布局，位置由 body 上的两个 CSS 变量算（46-css.js 的
           dsh-git-split-*），平时隐形、hover 亮起，与边角 grip 同一副骨架。右把手
           只在详情栏真的展开时挂：宽屏偶尔停在折叠态（从窄屏收着拖宽回来），那条
           28px 展开条没有可拖的宽度。变量只写在这里一处，左栏与详情栏的宽度、两道
           把手的位置吃的是同一份 split —— 拖动重画时三者永远对齐。 */
        const wideBody = narrowBody.narrow !== true
        const splitStyle = wideBody !== true ? undefined : {
          '--dsh-git-left-w': String(split.left) + 'px',
          '--dsh-git-detail-w': String(split.detail) + 'px',
        }
        /* 拖动手感照抄边角 grip 的 startDrag：pointer 事件（按下 preventDefault +
           stopPropagation，document 级 move/up/cancel）、拖动中 dsh-git-splitting
           禁选中、松手落账（saveWorkspaceLayout，尺寸与分栏一格齐落）。钳制在按下
           那一刻量定：body 现宽（54-changes.js 量 .dsh-git-body 的同一款 clientWidth，
           量不到按 0 —— 只剩固定上下限兜底）减去主列表至少要留的 280
           （LOG_SPLIT_MAIN_MIN，54-changes.js 量法表里的同一个数）与另一侧此刻的
           宽，中间那列永远最后被挤；min/max 的先后写死「下限赢」，body 特别窄时
           两栏保底、主列表暂时让步，回到宽处再拖就复原。 */
        const startSplitDrag = function (side) {
          return function (event) {
            if (event.button != null && event.button !== 0) return
            event.preventDefault()
            event.stopPropagation()
            const node = panelNode
            if (node == null) return
            const doc = node.ownerDocument
            /* 把手是 body 的直接孩子：从它拿 .dsh-git-body 本尊量宽与左缘。 */
            const bodyNode = event.currentTarget != null && event.currentTarget.parentElement != null
              ? event.currentTarget.parentElement
              : null
            const bodyW = bodyNode != null && typeof bodyNode.clientWidth === 'number'
              ? parseInt(bodyNode.clientWidth, 10) : 0
            const bodyRect = bodyNode != null && typeof bodyNode.getBoundingClientRect === 'function'
              ? bodyNode.getBoundingClientRect() : null
            const startLeft = logSplit.left
            const startDetail = logSplit.detail
            /* 右侧此刻真占多宽：宽屏折叠态（28px 展开条）时左把手的活动余量按 28
               算，不按记忆里的详情宽白扣一块。 */
            const rightW = detailCollapsed === true ? 28 : startDetail
            const leftMax = bodyW > 0
              ? Math.min(LOG_SPLIT_LEFT_MAX, bodyW - LOG_SPLIT_MAIN_MIN - rightW)
              : LOG_SPLIT_LEFT_MAX
            const detailMax = bodyW > 0
              ? Math.min(LOG_SPLIT_DETAIL_MAX, bodyW - LOG_SPLIT_MAIN_MIN - startLeft)
              : LOG_SPLIT_DETAIL_MAX
            const clampSide = function (value, min, max) {
              return Math.round(Math.max(min, Math.min(value, max)))
            }
            const onMove = function (move) {
              if (bodyRect == null) return
              if (side === 'left') {
                publishLogSplit({
                  left: clampSide(move.clientX - parseFloat(bodyRect.left), LOG_SPLIT_LEFT_MIN, leftMax),
                  detail: startDetail,
                })
              } else {
                publishLogSplit({
                  left: startLeft,
                  detail: clampSide(parseFloat(bodyRect.right) - move.clientX, LOG_SPLIT_DETAIL_MIN, detailMax),
                })
              }
            }
            const onUp = function () {
              if (doc != null) {
                doc.removeEventListener('pointermove', onMove)
                doc.removeEventListener('pointerup', onUp)
                doc.removeEventListener('pointercancel', onUp)
              }
              setSplitting(null)
              saveWorkspaceLayout()
            }
            if (doc != null) {
              doc.addEventListener('pointermove', onMove)
              doc.addEventListener('pointerup', onUp)
              doc.addEventListener('pointercancel', onUp)
            }
            setSplitting(side)
          }
        }
        body = h('div', {
          className: 'dsh-git-body' + (splitting !== null ? ' dsh-git-splitting' : ''),
          ref: narrowBody.attach,
          style: splitStyle,
        },
          h('div', { className: 'dsh-git-left' },
            h(RefTree, {
              refs: refs, collapsed: collapsed, selectedKey: effectiveSelection,
              headName: currentName,
              /* fetch 新分支高亮（10-state.js 的账）：按行所属仓库查名字集，行上据此
                 挂 dsh-git-branch-new（46-css.js 的一次性淡出）。单仓库的行归属生效
                 仓库（树那头递上来的 repo 是 ''），多选分组各行归属各自仓库；signal
                 的订阅在组件顶上（useBranchHighlights），账变这里就会重画。 */
              newBranchesOf: function (repo) {
                return branchHighlightNamesOf(repo.length > 0 ? repo : appliedRepo)
              },
              /* The changes that are not committed yet, shown on the branch they
                 would be committed to. Zero until the working-tree read lands,
                 which is why the badge appears a moment after the tree. */
              dirty: status != null && status.ok === true
                ? status.staged.length + status.unstaged.length + status.untracked.length + status.unmerged.length
                : 0,
              onToggle: toggle, onSelect: function (key) { setSelectedKey(key) },
              activeRef: shownRef,
              /* 多仓库：仓库列表区（HEAD 分组上方）与多选时的按仓库分组。groups 为
                 null 时这棵树和今天是同一棵 —— 同一函数、空前缀。 */
              repoProps: repoPropsFor('log'),
              /* 工作树块（25-worktree.js）：数据永远跟生效仓库（上面那条 effect 的
                 依赖就是 appliedRepo + freshAt）。refs 递分支树同一份 —— 徽章按分支
                 名免费查，不为块单独读数；activeRef 与分支树的 scope 高亮同一个值，
                 两边的「选中」因此说的是同一个分支。repo 是 pickBranch 的仓库参数：
                 单仓库历史传 ''（今天的主路，只 setActiveRef）；多选分组里传生效
                 仓库，让 pickBranch「先 applyRepo 再 setActiveRef」那支跑 —— 单击
                 即收拢回单仓库并按该分支过滤历史。 */
              worktreeProps: {
                data: worktrees,
                refs: refs,
                effective: effectiveRepo,
                activeRef: shownRef,
                repo: logSel.length > 0 ? effectiveRepo : '',
                onPickBranch: pickBranch,
                /* 主目录行（25-worktree.js v1.2）：与变更页同一组动作 —— 打开主目录
                   走 repoSingle('log', …)（先收拢多选再切生效仓库），配置进配置页。 */
                wtMain: wtMain,
                onOpenMain: function (path) { repoSingle('log', path) },
                onConfigure: function () {
                  if (effectiveRepo.length > 0) setRepoSelection(sessionId, 'config', [effectiveRepo])
                  setTab('config')
                },
                /* 「快速创建」（25-worktree.js v1.3）：发单回调与变更页同一个
                   worktreeAdd；本页不给 onPickWorktree —— 创建成功后的「切到新工作
                   区」由表单按答复清单里那个工作区站着的分支调 onPickBranch（游离 /
                   清单没带回分支时没有 onPickWorktree 可落，就只剩 bump 那次刷新）。 */
                onWorktreeAdd: worktreeAdd,
                /* 「清除」（25-worktree.js v1.4）：发单回调与变更页同一个
                   worktreeRemove —— 游离 / 目录已失联的行右键、块头「…」一键清除
                   都走它（git/worktree-remove + bump 重读）。 */
                onWorktreeRemove: worktreeRemove,
                /* v1.5 的四个就地动作：与变更页同一组闭包（撤销·反向·丢弃 /
                   跳去变更页 / 推送）。历史页这里**不给** onPickWorktree —— 那一条
                   从左栏单击到右键的「去变更页提交…」是一条显式的跨页手势，由
                   worktreeOpenChanges 自己做切页 + 切仓库，不必让块以为自己是仓库
                   模式的块（那会改掉行单击的语义）。 */
                sessionId: sessionId,
                sequencer: sequencer,
                onWorktreeCommitAction: worktreeCommitAction,
                onWorktreeOpenChanges: worktreeOpenChanges,
                onWorktreePush: worktreePush,
              },
              groups: logSel.length > 0 ? logSel.map(function (repo) {
                return { repo: repo, refs: repoRefs[repo] === undefined ? null : repoRefs[repo] }
              }) : null,
              onRepoSingle: function (path) { repoSingle('log', path) },
              onPickBranch: pickBranch,
              onBranchContext: openBranchMenu,
            })),
          wideBody === true
            ? h('div', {
                className: 'dsh-git-split dsh-git-split-l',
                title: '拖动调整左栏宽度（分支树）',
                onPointerDown: startSplitDrag('left'),
              })
            : null,
          h('div', { className: 'dsh-git-main' },
            toolbar,
            promptRow,
            upstreamHint,
            h(CommitList, {
              graph: graph,
              selected: selected,
              multi: multiSel,
              /* 「行：」显示行数：纯显示 prop，列表自己换行高重画，不发任何读。 */
              msgLines: msgLines,
              onPick: pickCommit,
              onContext: openCommitMenu,
              /* Functional, not `maxCount + PAGE_COMMITS`: two clicks before the
                 next render would otherwise both read the same old value and lose
                 a page. */
              onLoadMore: function () { setMaxCount(function (n) { return n + PAGE_COMMITS }) },
            })),
          wideBody === true && detailCollapsed !== true
            ? h('div', {
                className: 'dsh-git-split dsh-git-split-r',
                title: '拖动调整详情栏宽度（提交详情）',
                onPointerDown: startSplitDrag('detail'),
              })
            : null,
          detailCollapsed === true ? detailBar : detailSide)
      }

      const popProps = {
        className: 'dsh-git-pop' + (props.active === true ? '' : ' dsh-git-hidden')
          + (switcher === 'panel' ? ' dsh-git-pop-overflow' : ''),
        ref: function (node) { panelNode = node; nodeBox.node = node },
      }
      if (props.floated === true) {
        /* ── 跳出主对话：视口坐标定位（16-portal.js 的 body 级浮层）──

           老几何原句照搬，只是包含块从输入区槽位换成了视口大小的浮层：底边钉在
           锚点（输入框卡片）上沿之上 8px（= bottom:100% + margin-bottom:8px）、
           水平贴着锚点居中（= translateX(-50%)）。宽度不再受主对话约束 ——
           better-sidebar 把主对话压窄也压不到面板：拖过的记忆宽度优先（钳进视口），
           没拖过 = 锚点宽 - 16（老 left:8/right:8 的自然宽），下限 GIT_FLOAT_MIN_W。
           两端一律收进视口 8px；不写 transform（右键菜单那套「面板带 transform 时
           坐标换算」就不用走）。 */
        const probeNow = props.anchorBox != null ? props.anchorBox.node : null
        const measureFrom = probeNow != null ? probeNow : nodeBox.node
        const view = gitFloatViewportOf(measureFrom)
        const box = panelAnchorBox(measureFrom)
        const vw = view != null ? view.vw : NaN
        const vh = view != null ? view.vh : NaN
        const anchorTop = box != null && isFinite(parseFloat(box.top)) ? parseFloat(box.top) : NaN
        const anchorLeft = box != null && isFinite(parseFloat(box.left)) ? parseFloat(box.left) : NaN
        const anchorW = box != null && isFinite(parseFloat(box.width)) ? parseFloat(box.width) : NaN
        let w = size.w > 0
          ? size.w
          : (isFinite(anchorW) ? Math.max(anchorW - 16, GIT_FLOAT_MIN_W) : GIT_FLOAT_MIN_W)
        if (isFinite(vw)) w = Math.min(w, Math.max(vw - 16, 280))
        let left = NaN
        if (isFinite(vw)) {
          if (isFinite(anchorLeft) && isFinite(anchorW)) {
            left = anchorLeft + (anchorW - w) / 2
            if (left + w > vw - 8) left = vw - 8 - w
            if (left < 8) left = 8
          } else {
            left = (vw - w) / 2
          }
        }
        const bottom = isFinite(vh)
          ? (isFinite(anchorTop) ? Math.max(0, vh - anchorTop + PANEL_ANCHOR_GAP) : 8)
          : NaN
        const floatStyle = { right: 'auto', margin: '0px' }
        if (isFinite(w)) floatStyle.width = String(Math.round(w)) + 'px'
        if (isFinite(left)) floatStyle.left = String(Math.round(left)) + 'px'
        if (isFinite(bottom)) floatStyle.bottom = String(Math.round(bottom)) + 'px'
        popProps.style = floatStyle
      } else if (size.w > 0) {
        popProps.style = { width: size.w + 'px', left: '50%', right: 'auto', transform: 'translateX(-50%)' }
      }
      /* 高度：记忆的 size.h（没有就是默认 74vh）是「期望」，实际渲染时再被「锚点
         上沿之上的可见空间」钳一道 —— 只改这一个 style，size / panelSize 的记忆语义
         完全不动，空间恢复后自然回到期望值（拖拽记下的期望高度也照此被钳制但不丢）。
         没量到锚点（anchor 为 null）时一行都不写，维持原样。
         可见空间的上界不是视口上沿（0），是真实上界 ceiling（14-geometry.js 的
         clipCeiling）：面板长在会话滚动体里面，超出滚动体上沿的部分永远滚不回来。
         hero 相位输入框垂直居中、锚点上沿在屏幕中段，旧算法会把面板顶推到视口顶
         附近，正好整条头部落在滚动体上沿之上被裁 —— ceiling 就是量给它的。 */
      const sizeH = parseFloat(size.h)
      const wantH = sizeH > 0 ? sizeH
        : (anchor != null && parseFloat(anchor.vh) > 0 ? Math.round(parseFloat(anchor.vh) * PANEL_DEFAULT_VH) : 0)
      const ceilingH = anchor != null && anchor.ceiling != null && isFinite(parseFloat(anchor.ceiling))
        ? parseFloat(anchor.ceiling)
        : 0
      const availH = anchor != null && isFinite(anchor.top)
        ? Math.floor(parseFloat(anchor.top) - PANEL_ANCHOR_GAP - PANEL_ANCHOR_SAFETY - ceilingH)
        : 0
      let panelH = 0
      /* 记忆过高度就照旧写 inline（哪怕空间够，也维持和从前一样的渲染路径）；没记忆
         时只有默认 74vh 真的放不下才写 —— 平时仍交给 CSS，跟随窗口。 */
      if (wantH > 0 && (sizeH > 0 || availH < wantH)) {
        panelH = wantH
        if (availH > 0 && availH < panelH) panelH = availH
        if (panelH < PANEL_MIN_HEIGHT) panelH = PANEL_MIN_HEIGHT
        popProps.style = Object.assign({}, popProps.style, { height: panelH + 'px' })
      }

      /* ── 光标锚浮层的坐标（右键菜单与重命名浮层共用）──

         坐标：position:fixed 写的是视口坐标，但面板根节点在宽度记忆过时带着
         translateX(-50%) 的 transform —— 带 transform 的祖先会成了 fixed 后代的
         包含块，那时坐标得换成「相对面板」的那一套，否则菜单错位一个面板左上角。
         量得到（getComputedStyle 在）就换，量不到（测试、无布局环境）原样用视口
         坐标。两个浮层共用这一支，是因为它们都得贴着同一个光标位置弹。 */
      const viewportFixed = function (x, y) {
        const node = panelNode
        if (node == null || typeof node.getBoundingClientRect !== 'function') return { left: x, top: y }
        let shifted = false
        try {
          const doc = node.ownerDocument
          const view = doc != null ? doc.defaultView : null
          if (view != null && typeof view.getComputedStyle === 'function') {
            shifted = view.getComputedStyle(node).transform !== 'none'
          }
        } catch (error) { shifted = false }
        if (shifted !== true) return { left: x, top: y }
        const rect = node.getBoundingClientRect()
        return { left: x - rect.left, top: y - rect.top }
      }
      /* 右键菜单的坐标（内容：提交菜单四项的禁用条件与原四个图标键一致——!canAct
         置灰，动作目标是右键那一条（ctxMenu.hash，与单选此时恰好是同一个）；分支
         菜单按远程/本地收放，删除走两段式确认（ctxArm/ctxForce，见 ctxBranchRemove）。 */
      const ctxMenuPos = function () {
        return viewportFixed(ctxMenu.x, ctxMenu.y)
      }
      /* ── 提交行右键菜单的内容 ──

         目标集（PhpStorm：动作作用于 selection）：右键行在多选里且多选>1 时，
         拣选/还原/合并提交/批量删除作用于整份选区（按图序、执行时最旧→最新）；
         其余项（打标签/新建分支/编辑消息/复制）永远对右键那一条。
         改写类三项（编辑消息/合并提交/批量删除）的置灰与原因话术都读菜单体检
         （ctxMenu.check）：已推送到远端（改写要强推）、不在当前分支历史上、根
         提交、体检没回 —— 各说各的原因；多选时话术把「这 n 条」说进。 */
      const ctxMenuTargets = ctxMenu === null || ctxMenu.kind !== 'commit'
        ? [] : ctxTargetHashes(ctxMenu.hash, multiSel)
      const ctxMany = ctxMenuTargets.length > 1
      const ctxSaid = ctxMany === true ? '这 ' + String(ctxMenuTargets.length) + ' 条' : '这个提交'
      /* 菜单体检的几格里找右键那条（编辑消息永远只改右键那一条）。 */
      const ctxSelfCheck = ctxMenu === null || ctxMenu.check == null || ctxMenu.check.ok !== true
        || !Array.isArray(ctxMenu.check.checks)
        ? null
        : ctxMenu.check.checks.find(function (one) { return one != null && one.hash === ctxMenu.hash }) || null
      /* 编辑消息的不可编辑原因（IDEA 同款话术，一条一条说清楚）。两个 why 在每次
         渲染都算一遍（不挑菜单种类），而 check 这个字段只有提交行菜单才有 ——
         分支行菜单上是 undefined。所以「还没体检」的判定要用 == null：null 是
         提交行菜单「体检没回」的占位，undefined 是分支行菜单「根本没有体检」；
         两种都走「正在检查」的置灰话术（分支行菜单不用这三项，话术不会被看见，
         但读它的时候不能炸）。 */
      const ctxRewordWhy = (function () {
        if (canAct !== true) return '当前有操作在跑，等它结束'
        if (ctxMenu === null || ctxMenu.check == null) return '正在检查这个提交能不能改写…'
        if (ctxMenu.check.ok !== true) return '检查没通过：' + (text(ctxMenu.check.stderr).length > 0 ? text(ctxMenu.check.stderr) : '读不到仓库状态')
        if (ctxSelfCheck === null) return '检查没通过：没拿到这个提交的体检结果'
        if (ctxSelfCheck.reachable !== true) return '不在当前分支历史上，改写它不会生效'
        if (ctxSelfCheck.isRoot === true) return '根提交暂不支持改写消息'
        if (ctxSelfCheck.pushed === true) return '已推送到远端，改写要强推'
        return ''
      })()
      /* 整段改写（合并提交/批量删除）的可用条件与原因：目标集 ≥2 且连续、最新
         一条就是当前 HEAD、选区未推送、最旧一条有父提交（squash/drop 的区间起点）。 */
      const ctxSelWhy = (function () {
        if (canAct !== true) return '当前有操作在跑，等它结束'
        if (selSpan === null || selSpan.targets.length < 2) return '先按住 Ctrl/Shift 选中连续的提交（至少 2 条），再右键其中一条'
        if (selSpan.contiguous !== true) return '选区不连续（中间隔着别的提交）—— 只有连成一条链的提交才能整段' + (ctxMany === true ? '' : '')
        if (selSpan.base.length === 0) return '选区里最旧一条是根提交，它之前没有提交了，整段无从谈起'
        if (ctxMenu === null || ctxMenu.check == null) return '正在检查这个提交能不能改写…'
        if (ctxMenu.check.ok !== true) return '检查没通过：' + (text(ctxMenu.check.stderr).length > 0 ? text(ctxMenu.check.stderr) : '读不到仓库状态')
        /* 答复形状也要守：ok 为真但没有 checks 清单（应答被裁过、旧宿主）与「没拿到
           结果」同罪 —— 不能拿 undefined 去 find。 */
        if (Array.isArray(ctxMenu.check.checks) !== true) return '检查没通过：没拿到选区最新一条的体检结果'
        const headCheck = ctxMenu.check.checks.find(function (one) { return one != null && one.hash === selSpan.head })
        if (headCheck === undefined || headCheck === null) return '检查没通过：没拿到选区最新一条的体检结果'
        if (headCheck.isHead !== true) return '最新选中的要就是当前 HEAD（整段改写从它往前生效）'
        for (let i = 0; i < ctxMenu.check.checks.length; i += 1) {
          const one = ctxMenu.check.checks[i]
          if (one != null && one.pushed === true && selSpan.targets.indexOf(one.hash) >= 0) {
            return '选区里有已推送到远端的提交，改写要强推'
          }
        }
        return ''
      })()
      /* ── 远端行「删除远端分支…」的武装键（分支行菜单用，算在这里是因为每次渲染
         都要算一遍：kind 不是分支行就是空串，两个远端/两个仓库的同名分支因此不会
         互相命中，见 remoteDelKeyOf 上面的注释）。 ── */
      const ctxRemoteDelKey = remoteDelKeyOf(ctxMenu)
      /* ── 顶栏 ↑ 的右键菜单内容（kind === 'push'）──

         左键已经直接推，右键把「怎么推」的三个变体摆在光标处：直接推送与左键同一条
         runSync 路（git push，进「命令」页、失败上错误条、↑ 转圈照旧）；强制推送
         是同一目标多带 force:true（Host 拼 --force-with-lease，远端被人先推过时
         拒绝）；两段式确认框收进「显示待推送列表」—— 想先看清单的人从这里进，
         框自己的行为（预览、推送中锁框、失败留框内）一字不变。detached 时
         currentName 是空串，确认框列不出「哪个分支的哪些提交」，这一项置灰并把
         原因写在 title 里。禁用条件与 ↑ 按钮自己对齐（repoOk / 正在推）。 */
      const pushSyncGuard = !repoOk || syncRunningKey('push')

      /* ── 「放入对话框」（四个网络键的右键菜单最后一项）──

         放进去的账是本浏览器偏好 dialogNetKeys（20-prefs.js）：放进去的键画在对话
         输入框那颗分支芯片里、分支名的左边（92-chip.js）。同一项在四张菜单里都排
         最后，文案随「此刻在不在里面」在「放入对话框 / 从对话框移出」之间切换 ——
         可逆，所以不置红、不用两段式确认。 */
      const ctxDialogItem = function (spec) {
        const glyph = spec.glyph
        const has = inDialogNetKeys(spec.key)
        return h('button', {
          key: 'dlg-' + spec.key, type: 'button', className: 'dsh-git-menu-item',
          title: has
            ? '把「' + spec.name + ' ' + glyph + '」这颗键从对话框（输入框那颗分支芯片）里拿掉'
            : '把「' + spec.name + ' ' + glyph + '」这颗键放进对话框 —— 它会以一颗小键的形式长在输入框分支名的左边'
              + '（只记在这个浏览器里，换浏览器各管各的）',
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            toggleDialogNetKey(spec.key)
          },
        }, has ? '从对话框移出' : '放入对话框')
      }

      /* ── ↑ 右键里的「自动补救方式 ›」子菜单（项目级永久配置）──

         值与配置页「项目配置 → 推送被拒时的自动补救」是同一个键（syncRemedy，
         一仓一份存进插件配置 dsh-git-idea.json，见 78-actions.js 的 setRepoRemedy /
         repoRemedyOf）：点一下就生效并永久保存，不需要确认框（可逆）。父项把当前值
         写在标签里（「自动补救方式：合并拉取 ›」），免得再点进去才知道现在是哪种。

         **「这个仓库」= 面板此刻真正在看的那个仓库**，用的就是上面那次渲染里已有
         的 effectiveRepo（appliedRepo 优先，空着就回落 Host 解析出的 work.repo；
         仓库块的选中行、历史 / 变更 / 推送全都用这一份）—— 不是 appliedRepo 自己。
         新会话里读者还没点过任何仓库行，appliedRepo 是空串，可面板明明就在看
         work.repo 那个仓库：拿空串当守卫，这一项整条是灰的、点不开，读者的「点一下
         就生效」就变成「先找到并点一下仓库行」（3082 上真跑出来的现场）。 */
      const remedyChoice = repoRemedyChoiceOf(effectiveRepo)
      const remedyNow = repoRemedyOf(effectiveRepo)
      const remedySubLabel = '自动补救方式：' + (remedyChoice.length > 0
        ? remedyLabelOf(remedyChoice)
        : '跟随全局（' + remedyLabelOf(remedyNow) + '）')
      const saveRemedyMode = function (mode) {
        const wrote = setRepoRemedy(effectiveRepo, mode)
        if (wrote.length > 0) {
          setOkNote('这个仓库的自动补救方式：' + remedyLabelOf(wrote))
          return
        }
        setOkNote('这个仓库的自动补救方式：跟随全局设置（现在是' + remedyLabelOf(repoRemedyOf(effectiveRepo)) + '）')
      }
      const remedyMenuItem = function (mode, label, title) {
        const on = remedyChoice === mode
        return h('button', {
          key: 'remedy:' + (mode.length === 0 ? 'global' : mode), type: 'button',
          className: 'dsh-git-menu-item',
          title: title,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            saveRemedyMode(mode)
          },
        }, (on ? '✓ ' : '') + label)
      }
      const ctxPushItems = ctxMenu === null || ctxMenu.kind !== 'push' ? [] : [
        h('button', {
          key: 'direct', type: 'button', className: 'dsh-git-menu-item',
          title: 'git push：只推一次，失败不自动补救 —— 这是左键从前的行为，留着当退路',
          disabled: pushSyncGuard,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            runSync('push', function () { return runOp('git/push', null, 'push') })
          },
        }, '只推送（失败不补救）'),
        h('button', {
          key: 'force', type: 'button', className: 'dsh-git-menu-item',
          title: 'git push --force-with-lease：覆盖远端，但远端在本地不知情时又被人推过就拒绝 —— 比裸 --force 诚实',
          disabled: pushSyncGuard,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            runSync('push', function () { return runOp('git/push', { force: true }, 'push') })
          },
        }, '强制推送'),
        h('button', {
          key: 'list', type: 'button', className: 'dsh-git-menu-item',
          title: currentName.length === 0
            ? '游离 HEAD 没有分支名，列不出待推送的提交'
            : '先弹确认框列出要推的提交，点「推送」才真推',
          disabled: currentName.length === 0 || pushSyncGuard,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            runSync('push', function () {
              /* repo 必须带上生效仓库：留空会让确认框的推送回落到会话工作区 ——
                 工作区嵌套仓库时（外层 dsh 仓库无远端），refspec 天书就是这么来的
                 （读分支用的是嵌套真仓库、推送却跑去了外层）。 */
              return openPushConfirm(currentName, appliedRepo, null, '')
            })
          },
        }, '显示待推送列表'),
        /* 自动补救方式：三种，当前值带勾（✓）。「跟随全局设置」= 把这个仓库的这一格
           从配置里删掉，答案是插件配置里的 pullRebase（与 ↓ 走的是同一份）。 */
        h(MenuSub, {
          key: 'remedy', label: remedySubLabel,
          title: '推送被远端拒绝（远端有你没有的提交）时自动用哪种方式拉取 —— 按仓库记，永久保存；'
            + '缺这一格时跟随全局「远程同步」组的 pullRebase',
          disabled: effectiveRepo.length === 0,
        }, [
          remedyMenuItem('merge', '合并拉取（git pull）',
            'git pull --no-rebase：拉取并合入当前分支 —— 会造一个合并提交，历史保留分叉；'
            + '选了这一档就真的跑合并（宿主用 --no-rebase 把 git 2.27 起「分叉要明说怎么合」的'
            + '歧义定死，全局「pull 用 rebase」开着也一样）'),
          remedyMenuItem('rebase', '变基拉取（git pull --rebase）',
            'git pull --rebase：把本地提交重放到远端之后，历史一条直线；冲突时留下 rebase 半成品（面板的继续 / 中止横幅接手）'),
          remedyMenuItem('', '跟随全局设置（现在是' + remedyLabelOf(plugin.pullRebase === true ? 'rebase' : 'merge') + '）',
            '删掉这个仓库自己选的那一格 —— 由全局「远程同步」组的「pull 用 rebase」说了算'),
        ]),
        ctxDialogItem({ key: 'push', glyph: '⇅', name: '同步' }),
      ]
      /* ── 顶栏 ⇣ 的右键菜单内容（kind === 'fetch'）──

         浅克隆仓库缺的是「更早的提交」，补它有两件 git 自己的动作，都放进这个菜单
         而不是让读者去对话里敲命令（左键 fetch 仍是原来那条 `fetch --all`，一个
         字节不动）：

           · 取全量历史 —— `git fetch --all --unshallow`：把 .git/shallow 里的边界
             全部补齐，本地从此有完整历史（Host 那边 argv 才成形，见 80-rpc.js）。
           · 浅取近 200 条 —— `git fetch --all --depth=200`：深度改写成 200 条，
             比全量小得多，够看「最近这段发生了什么」。

         非浅克隆仓库：两项都置灰，title 说清原因（**为什么**置灰必须写在悬停里，
         而不是让人点一下再从 git 的 stub 里读「--unshallow on a complete repository
         does not make sense」）。选择置灰而不是「只在浅克隆时才画出来」，是因为
        一右键就换一张菜单会让人以为右键坏了；置灰的那一行顺便把「这个仓库本来就是
         完整的」这条信息交代了。

         运行态与左键同一套：runSync('fetch', …) 的转圈、再点保护、错误条全共用，
         所以菜单里的动作跑起来时，⇣ 自己就在转 —— 不会出现「菜单说在跑、按钮没反应」。
         动作进「命令」页（Host 的 cmdrec 记 argv 与退出码），成功/失败落在面板顶上
         那条 oknote / 错误条里（与其余同步动作同一个位置）。 */
      const fetchSyncGuard = !repoOk || syncRunningKey('fetch')
      const shallowKnown = repoShallowOf(appliedRepo)
      const shallowWhy = shallowKnown === true
        ? ''
        : shallowKnown === false
          ? '这个仓库是完整克隆（不是浅克隆），取全量历史没有意义 —— git 会以「--unshallow on a complete repository does not make sense」拒绝'
          : '还没读到这个仓库是不是浅克隆（等面板读完这次工作区）'
      const ctxFetchItems = ctxMenu === null || ctxMenu.kind !== 'fetch' ? [] : [
        h('button', {
          key: 'unshallow', type: 'button', className: 'dsh-git-menu-item',
          title: shallowKnown === true
            ? 'git fetch --all --unshallow：把浅克隆的边界补齐，取回全部历史（从此 git log 能看到更早的提交）'
            : shallowWhy,
          disabled: fetchSyncGuard || shallowKnown !== true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            /* 取全量之后「是不是浅克隆」这件事变了：让紧跟着的那次读走全树，答复里
               才带着新的 shallow（路径读不带这个字段），菜单不会停在旧答案上。历史
               深度都变了，顺带把工作区整棵重新量一遍也是对的。 */
            panelBox.needFull = true
            runSync('fetch', function () { return runOp('git/fetch', { unshallow: true }, 'fetch') })
          },
        }, '取全量历史'),
        h('button', {
          key: 'depth', type: 'button', className: 'dsh-git-menu-item',
          title: shallowKnown === true
            ? 'git fetch --all --depth=' + String(FETCH_SHALLOW_DEPTH) + '：把历史深度改成最近 '
              + String(FETCH_SHALLOW_DEPTH) + ' 条（比全量小得多，够看最近这段发生了什么）'
            : shallowWhy,
          disabled: fetchSyncGuard || shallowKnown !== true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            panelBox.needFull = true
            runSync('fetch', function () { return runOp('git/fetch', { depth: FETCH_SHALLOW_DEPTH }, 'fetch') })
          },
        }, '浅取近 ' + String(FETCH_SHALLOW_DEPTH) + ' 条'),
        ctxDialogItem({ key: 'fetch', glyph: '⇣', name: '取回' }),
      ]
      /* ── 顶栏 ↓ 的右键菜单内容（kind === 'pull'）──

         左键已经是最普通的 pull，右键把「换个拉法」的三件摆在光标处，运行态与左键
         同一条 runSync('pull', …)（↓ 自己转圈、再点保护、错误条全共用）：

           · 普通拉取 —— 与左键单击同一条路（runOp 的 git/pull 默认款，没有上游时
             照旧进上游选择层）。
           · 暂存后拉取再恢复 —— git/pull 带 stashFirst:true（Host 先 stash push -u
             收起改动、pull 完 stash pop 放回；pull 失败时改动留在 stash，错误条会把
             git stash list 的找回办法说出来；恢复撞冲突时 stash 条目保留）。走
             runOpApply 直发：没有上游时 Host 的人话错误上错误条，不进 runOp 的
             上游选择层 —— 那一层是「拉取」自己的兜底，不是这一款的。
           · 使用远端覆盖本地 —— git/pull 带 resetToRemote:true（Host 先 fetch 再
             reset --hard @{u}）。破坏性动作：当前分支独有的提交与未提交改动都会被
             丢弃（提交 reflog 还能找回，未提交改动找不回）—— title 里把「丢什么」
             说全，让人点之前就读到，而不是点完才从 git 的输出里猜。

         禁用条件与 ↓ 按钮自己对齐（repoOk / 正在拉）。 */
      const pullSyncGuard = !repoOk || syncRunningKey('pull')
      const ctxPullItems = ctxMenu === null || ctxMenu.kind !== 'pull' ? [] : [
        h('button', {
          key: 'plain', type: 'button', className: 'dsh-git-menu-item',
          title: 'git pull：拉取并合入当前分支（与左键单击同一条路）',
          disabled: pullSyncGuard,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            runSync('pull', function () { return runOp('git/pull', null, 'pull') })
          },
        }, '普通拉取'),
        h('button', {
          key: 'stash', type: 'button', className: 'dsh-git-menu-item',
          title: 'stash push -u → git pull → stash pop：先把改动（含未跟踪）收进 stash，拉完再放回。'
            + 'pull 失败时改动留在 stash（git stash list 可找回）；恢复撞冲突时 stash 条目保留',
          disabled: pullSyncGuard,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            runSync('pull', function () { return runOpApply('git/pull', { stashFirst: true }, 'pull') })
          },
        }, '暂存后拉取再恢复'),
        h('button', {
          key: 'override', type: 'button', className: 'dsh-git-menu-item',
          title: 'git fetch → git reset --hard @{u}：把当前分支硬重置到它的上游 —— 本地独有的提交与未提交改动都会被丢弃'
            + '（提交可从 reflog 找回，未提交改动找不回）。破坏性动作，想清楚再点',
          disabled: pullSyncGuard,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            runSync('pull', function () { return runOpApply('git/pull', { resetToRemote: true }, 'pull') })
          },
        }, '使用远端覆盖本地'),
        ctxDialogItem({ key: 'pull', glyph: '↓', name: '拉取' }),
      ]
      /* ── 顶栏 ↷ 的右键菜单内容（kind === 'rebase'）──

         这个菜单本单新开（原先 ↷ 没有 onContextMenu）：第一项与左键同一条路
         （runSync('rebase', …) → runOp('git/pull', {rebase:true})，「变基更新」
         本来就等于 pull --rebase），最后一项是「放入对话框」—— 四个网络键都有这一
         项，↷ 不该是唯一一个放不进去的。 */
      const rebaseSyncGuard = !repoOk || syncRunningKey('rebase')
      const ctxRebaseItems = ctxMenu === null || ctxMenu.kind !== 'rebase' ? [] : [
        h('button', {
          key: 'update', type: 'button', className: 'dsh-git-menu-item',
          title: 'git pull --rebase：先 fetch 再把当前分支的本地提交重放到上游之后（与左键单击同一条路）',
          disabled: rebaseSyncGuard,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            runSync('rebase', function () { return runOp('git/pull', { rebase: true }, 'pull') })
          },
        }, '变基更新（与左键同路）'),
        ctxDialogItem({ key: 'rebase', glyph: '↷', name: '变基' }),
      ]
      const ctxCommitItems = ctxMenu === null ? [] : ctxMenu.kind === 'commit' ? [
        h('button', {
          key: 'pick', type: 'button', className: 'dsh-git-menu-item', disabled: !canAct,
          title: '拣选：cherry-pick，把' + ctxSaid + '依次应用到当前分支（最旧的先落）',
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            runOp('git/sequence', {
              op: 'cherry-pick', action: 'start',
              /* 执行顺序最旧→最新：图序（新→旧）反过来交出去。 */
              targets: ctxMenuTargets.slice().reverse(),
              record: plugin.cherryPickRecord === true,
            })
          },
        }, '拣选' + (ctxMany === true ? '（' + String(ctxMenuTargets.length) + ' 条）' : '')),
        h('button', {
          key: 'revert', type: 'button', className: 'dsh-git-menu-item', disabled: !canAct,
          title: '还原：revert，为' + ctxSaid + '各生成一个反向提交来撤销（最旧的先落）',
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            runOp('git/sequence', {
              op: 'revert', action: 'start',
              targets: ctxMenuTargets.slice().reverse(),
            })
          },
        }, '还原' + (ctxMany === true ? '（' + String(ctxMenuTargets.length) + ' 条）' : '')),
        h('button', {
          key: 'tag', type: 'button', className: 'dsh-git-menu-item', disabled: !canAct,
          title: '标签：在这个提交上打标签',
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            setArmed('')
            setPrompt({ kind: 'tag', value: '' })
          },
        }, '打标签…'),
        h('button', {
          key: 'branch', type: 'button', className: 'dsh-git-menu-item', disabled: !canAct,
          title: '分支：从这个提交新建分支并切过去',
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            setArmed('')
            setPrompt({ kind: 'branch', value: '' })
          },
        }, '从这个提交新建分支…'),
        h('div', { key: 'sep-rewrite', className: 'dsh-git-menu-sep' }),
        h('button', {
          key: 'reword', type: 'button', className: 'dsh-git-menu-item',
          disabled: !canAct || ctxRewordWhy.length > 0,
          title: ctxRewordWhy.length > 0
            ? '编辑提交消息：' + ctxRewordWhy
            : '编辑提交消息：改写这个提交的完整消息（未推送的提交才安全 —— 改写会换掉它和它之后所有提交的 hash）',
          onClick: function (event) {
            stopEvent(event)
            openReword(ctxMenu.hash)
          },
        }, '编辑提交消息…'),
        h('button', {
          key: 'squash', type: 'button', className: 'dsh-git-menu-item',
          disabled: !canAct || ctxSelWhy.length > 0,
          title: ctxSelWhy.length > 0
            ? '合并提交：' + ctxSelWhy
            : '合并提交：把选中的 ' + String(selSpan.targets.length) + ' 条连续提交压成一条（改动合计，消息可编辑）',
          onClick: function (event) {
            stopEvent(event)
            openSelRewrite('squash', selSpan, ctxMenu.check != null && ctxMenu.check.ok === true ? text(ctxMenu.check.head) : '')
          },
        }, '合并提交…'),
        h('button', {
          key: 'drop', type: 'button', className: 'dsh-git-menu-item dsh-git-menu-danger',
          disabled: !canAct || ctxSelWhy.length > 0,
          title: ctxSelWhy.length > 0
            ? '批量删除提交：' + ctxSelWhy
            : '批量删除提交：把选中的 ' + String(selSpan.targets.length) + ' 条连续提交连同它们的改动一并丢弃（reflog 里还能找一段时间）',
          onClick: function (event) {
            stopEvent(event)
            openSelRewrite('drop', selSpan, ctxMenu.check != null && ctxMenu.check.ok === true ? text(ctxMenu.check.head) : '')
          },
        }, '批量删除提交…'),
        h('div', { key: 'sep-copy', className: 'dsh-git-menu-sep' }),
        h('button', {
          key: 'copyhash', type: 'button', className: 'dsh-git-menu-item',
          title: '把完整 hash 写进剪贴板',
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            copyTextToClipboard(ctxMenu.hash, function () {
              setOkNote('已复制完整 hash ' + hashShort(ctxMenu.hash))
            }, function () {
              setOkNote('无法写入剪贴板，请手动复制完整 hash：' + ctxMenu.hash)
            })
          },
        }, '复制 Hash'),
      /* 只认 kind === 'branch'：kind='push' 的菜单在 ctxPushItems 里，别让分支
         这串兜底把它的空 ctxMenu.name 拼进 title（那一串会先求值再被丢掉）。 */
      ] : ctxMenu.kind === 'branch' ? [
        /* ── 分支行右键菜单（PhpStorm 的分栏顺序：动作在上，元信息居中，破坏性在下）──

           本地（含 HEAD 组的行）：签出 → 新建分支… → 拉取 → 变基 → 推送 →
           合并到当前分支 → 合并到当前分支（--no-ff）→ 重命名分支… → 分隔线 →
           复制分支名称 → 修改跟踪分支… → 分隔线 → 删除分支。
           远程行：签出（检出为本地分支）→ 新建分支… → 更新这个远端 → 分隔线 →
           合并到当前分支 → 合并到当前分支（--no-ff）→ 变基 → 分隔线 → 复制分支名称 →
           分隔线 → 删除远端分支…。
           两套按行收放（`ctxMenu.remote === true ? null : …` 都是本地才有的项）：推送、
           拉取、重命名分支、修改跟踪分支是本地分支才有的概念（远端分支没有「跟踪谁 /
           重命名」）；更新这个远端与删除远端分支反过来只在远端行上有意义。
           「新建分支…」两行都有：本地行以该分支为起点，远端行以完整的 <远端>/<分支>
           为起点，Host 的 git switch -c <新名> <起点> 按 git 默认的
           branch.autoSetupMerge 会顺手建好跟踪。远程行的「签出」是 DWIM 的显式形
           （git/checkout 的 asNewLocal）：建同名本地分支并建立跟踪。签出的置灰认
           ctxMenu.head（这一行是不是它所在仓库的当前分支 —— 多选分组里生效仓库的
           currentName 认不得别的仓库的当前分支；远端行的 head 恒为 false，见
           openBranchMenu）。合并/变基发给 Host 的 target 是行上的完整名字 <远端>/<分支>
           —— git 自己就认得它，不另造一套写法。 */
        ctxMenu.remote === true
          ? h('button', {
              key: 'checkout', type: 'button', className: 'dsh-git-menu-item',
              title: 'git switch -c <本地名> --track ' + ctxMenu.name
                + ' —— 建同名本地分支（去掉远端前缀）并跟踪它',
              disabled: busy === true,
              onClick: function (event) {
                stopEvent(event)
                setCtxMenu(null)
                ctxCheckoutRemote(ctxMenu.name, ctxMenu.repo)
              },
            }, '签出（检出为本地分支）')
          : h('button', {
              key: 'checkout', type: 'button', className: 'dsh-git-menu-item',
              title: ctxMenu.head === true
                ? '已经在这个分支上'
                : 'git switch ' + ctxMenu.name + '：切到这个分支，工作区跟着变',
              disabled: ctxMenu.head === true || busy === true,
              onClick: function (event) {
                stopEvent(event)
                setCtxMenu(null)
                ctxCheckout(ctxMenu.name, ctxMenu.repo)
              },
            }, '签出'),
        /* 新建分支（两行的行都有）：本地行以该分支为起点；远端行以完整的
           <远端>/<分支> 为起点（prompt.at 钉着行上的全名），Host 的
           git switch -c <新名> <起点> 按 git 默认的 branch.autoSetupMerge 会顺手把
           跟踪建好 —— 标题里说出来，免得读者以为还得再点一次「修改跟踪分支…」。 */
        h('button', {
          key: 'newat', type: 'button', className: 'dsh-git-menu-item',
          title: ctxMenu.remote === true
            ? '以 ' + ctxMenu.name + ' 为起点新建分支并切过去（git switch -c <新分支> '
              + ctxMenu.name + '；按 git 默认的 branch.autoSetupMerge，从远程跟踪分支起的新分支会顺便跟踪它）'
            : '以 ' + ctxMenu.name + ' 为起点新建分支并切过去',
          disabled: busy === true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            setPrompt({ kind: 'branch-at', value: '', at: ctxMenu.name, repo: ctxMenu.repo })
          },
        }, '新建分支…'),
        /* 更新这个远端（远端行）：只 fetch 右键这一行的那个远端，不带 --all ——
           远端分组是有主语的（「远程 · origin」这一组），读者右键的就是那个主语；
           多个远端时逐个更新是读者的另一种手势（顶栏 ⇣ 那条）。prune 跟着配置走
           （Host 的 git/fetch 在 remote 变体里也认 fetchPrune，与默认款同一副规矩），
           所以标题把「可能加 --prune」说清，而不是写死一个 argv。 */
        ctxMenu.remote === true ? h('button', {
          key: 'fetchremote', type: 'button', className: 'dsh-git-menu-item',
          title: 'git fetch ' + ctxMenu.remoteName + '：只更新「远程 · ' + ctxMenu.remoteName
            + '」这一组（不带 --all，别的远端一个字节都不动；配置里「fetch 时删掉远端已经删了的远程分支」'
            + '开着时再加 --prune）',
          disabled: busy === true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            ctxFetchRemote(ctxMenu.remoteName, ctxMenu.repo)
          },
        }, '更新这个远端') : null,
        /* 远端行的动作组到此为止：「更新」是往远端要东西，下面「合并 / 变基」是把
           远端那份往当前分支上落 —— 两件事中间的这条线让读者先停一下（PhpStorm 的
           远端菜单也是这么分栏的）。本地行这一段没有这条线（它上面接着的是拉取/推送，
           同属同步组）。 */
        ctxMenu.remote === true ? h('div', { key: 'sepremote', className: 'dsh-git-menu-sep' }) : null,
        /* 拉取（本地行）：当前分支 = 跟自己的上游拉取并合并（普通 pull，与 ↓ 同义）；
            别的分支 = 把它快进(fast-forward)到它的上游 —— HEAD 不动、工作区不切，
            Host 走 `git fetch <上游>:<分支>`（不带 +，非快进 git 自己拒绝）。 */
        ctxMenu.remote === true ? null : h('button', {
          key: 'pull', type: 'button', className: 'dsh-git-menu-item',
          title: ctxMenu.head === true
            ? 'git pull：当前分支跟自己的上游拉取并合并'
            : 'git fetch <上游> ' + ctxMenu.name + '：把它快进(fast-forward)到上游'
              + ' —— 不切换工作区，HEAD 停在原地',
          disabled: busy === true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            if (ctxMenu.head === true) ctxRun('git/pull', {}, ctxMenu.repo, '拉取失败')
            else ctxRun('git/pull', { branch: ctxMenu.name }, ctxMenu.repo, '拉取失败')
          },
        }, '拉取'),
        /* 变基（本地行）：当前分支 = 更新即变基（git pull --rebase，与顶部 ↷ 同义）；
            别的分支 = git rebase <这个分支> —— 把当前分支的提交摘下来，重放到它
            之后（写提交，走 git/sequence，冲突横幅那排 继续/跳过/中止 直接可用）。 */
        ctxMenu.remote === true ? null : h('button', {
          key: 'rebase', type: 'button', className: 'dsh-git-menu-item',
          title: ctxMenu.head === true
            ? 'git pull --rebase：先 fetch 再把当前分支变基到上游（与顶部 ↷ 同义）'
            : 'git rebase ' + ctxMenu.name + '：把当前分支的提交摘下来，重放到这个分支之后',
          disabled: busy === true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            if (ctxMenu.head === true) ctxRun('git/pull', { rebase: true }, ctxMenu.repo, '变基更新失败')
            else ctxRun('git/sequence', { op: 'rebase', action: 'start', targets: [ctxMenu.name] }, ctxMenu.repo, '变基失败')
          },
        }, '变基'),
        /* 推送（本地行）：父项悬停展开右侧子菜单（MenuSub），三个变体 —— 直接
            推送 / 强制推送（都不弹框，ctxPushDirect 按上游或 origin/唯一远端挑好
            目标就发）；显示待推送列表（ctxPush 的老路：确认框照旧留着 -u / 设上游
            那套路数）。远端行没有这一项 —— 推送是本地分支才有的事。 */
        ctxMenu.remote === true ? null : h(MenuSub, {
          key: 'push', label: '推送', disabled: busy === true,
          title: '推送：悬停展开 —— 直接推送 / 强制推送 / 显示待推送列表',
        },
          h('button', {
            key: 'direct', type: 'button', className: 'dsh-git-menu-item',
            title: 'git push <远端> ' + ctxMenu.name + '：不弹确认框直接推 —— '
              + '远端取这个分支的上游（没有上游猜 origin 或仓库唯一远端）',
            disabled: busy === true,
            onClick: function (event) {
              stopEvent(event)
              setCtxMenu(null)
              ctxPushDirect(ctxMenu.name, ctxMenu.repo, false)
            },
          }, '直接推送'),
          h('button', {
            key: 'force', type: 'button', className: 'dsh-git-menu-item',
            title: 'git push --force-with-lease <远端> ' + ctxMenu.name + '：覆盖远端，'
              + '但远端在本地不知情时又被人推过就拒绝 —— 比裸 --force 诚实',
            disabled: busy === true,
            onClick: function (event) {
              stopEvent(event)
              setCtxMenu(null)
              ctxPushDirect(ctxMenu.name, ctxMenu.repo, true)
            },
          }, '强制推送'),
          h('button', {
            key: 'list', type: 'button', className: 'dsh-git-menu-item',
            title: '先弹确认框列出要推的提交（有上游按上游 -u 重申，没有上游挑远端 -u 绑定），点「推送」才真推',
            disabled: busy === true,
            onClick: function (event) {
              stopEvent(event)
              setCtxMenu(null)
              ctxPush(ctxMenu.name, ctxMenu.repo)
            },
          }, '显示待推送列表')),
        /* 合并到当前分支（两种行都有）：把右键的这个分支合入当前分支。快进与否由 git
            按默认规矩定；--no-ff 款总是造一条合并提交 —— 分叉在图上一眼看得出来
            处，代价是多一条提交，两个决定都摆出来让读者挑。已站在这个分支上时
            两款一起禁用 —— 合并自己是空操作，不是「成功」。远端行的目标就是行上的
            完整名字 <远端>/<分支>，git merge 本来就这么写；远端行 head 恒为 false
            （见 openBranchMenu），所以这里那一句「已经在这个分支上」不会误报。 */
        h('button', {
          key: 'merge', type: 'button', className: 'dsh-git-menu-item',
          title: ctxMenu.head === true
            ? '已经在这个分支上'
            : 'git merge ' + ctxMenu.name + '：把 ' + ctxMenu.name + ' 合入当前分支'
              + '（能快进就快进，否则造合并提交；冲突时横幅接管）',
          disabled: ctxMenu.head === true || busy === true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            ctxRun('git/sequence', { op: 'merge', action: 'start', targets: [ctxMenu.name] }, ctxMenu.repo, '合并失败')
          },
        }, '合并到当前分支'),
        h('button', {
          key: 'mergenoff', type: 'button', className: 'dsh-git-menu-item',
          title: ctxMenu.head === true
            ? '已经在这个分支上'
            : 'git merge --no-ff ' + ctxMenu.name + '：把 ' + ctxMenu.name + ' 合入当前分支，'
              + '生成合并提交（即使能快进也造一个 merge commit）',
          disabled: ctxMenu.head === true || busy === true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            ctxRun('git/sequence', { op: 'merge', action: 'start', noFf: true, targets: [ctxMenu.name] }, ctxMenu.repo, '合并失败')
          },
        }, '合并到当前分支（--no-ff）'),
        /* 变基（远端行）：与本地行的变基同语义 —— 把当前分支变基到远端这一条上
            （git rebase <远端>/<分支>，写提交，走 git/sequence，冲突横幅那排
            继续/跳过/中止 直接可用）。位置跟着远端那套分栏走（合并两款之后），
           本地行的变基仍在动作组里（上面那一项），两处各说各的位置、都用「变基」
           这个字 —— 读者认的是字，不是下标。 */
        ctxMenu.remote === true ? h('button', {
          key: 'rebaseremote', type: 'button', className: 'dsh-git-menu-item',
          title: 'git rebase ' + ctxMenu.name + '：把当前分支的提交摘下来，重放到这个远端分支之后'
            + '（冲突时横幅接管）',
          disabled: busy === true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            ctxRun('git/sequence', { op: 'rebase', action: 'start', targets: [ctxMenu.name] }, ctxMenu.repo, '变基失败')
          },
        }, '变基') : null,
        ctxMenu.remote === true ? null : h('button', {
          key: 'rename', type: 'button', className: 'dsh-git-menu-item',
          title: 'git branch -m ' + ctxMenu.name + ' <新名字>'
            + '（当前分支也能改名，git 会把 HEAD 一起改过去）',
          disabled: busy === true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            setPrompt({ kind: 'branch-rename', value: ctxMenu.name, name: ctxMenu.name, repo: ctxMenu.repo })
          },
        }, '重命名分支…'),
        h('div', { key: 'sep1', className: 'dsh-git-menu-sep' }),
        h('button', {
          key: 'copy', type: 'button', className: 'dsh-git-menu-item',
          title: '把 ' + ctxMenu.name + ' 写进剪贴板',
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            copyTextToClipboard(ctxMenu.name, function () {
              setOkNote('已复制分支名 ' + ctxMenu.name)
            }, function () {
              setOkNote('无法写入剪贴板，请手动复制分支名：' + ctxMenu.name)
            })
          },
        }, '复制分支名称'),
        /* 修改跟踪分支：只有本地分支（含 HEAD 组的行）有 —— 远程分支自己没有
           「跟踪谁」这件事。打开远端分支选择层，菜单先收起。 */
        ctxMenu.remote === true ? null : h('button', {
          key: 'upstream', type: 'button', className: 'dsh-git-menu-item',
          title: 'git branch --set-upstream-to=<远端>/<分支> ' + ctxMenu.name
            + '（当前分支不在检出状态也可以改）',
          disabled: busy === true,
          onClick: function (event) {
            stopEvent(event)
            setCtxMenu(null)
            setUpstreamPick({ name: ctxMenu.name, repo: ctxMenu.repo })
          },
        }, '修改跟踪分支…'),
        /* 删除前的分隔线：本地行（删除分支）与远端行（删除远端分支…）都要，
           所以不再按行收放 —— 两套菜单的末段都是「破坏性动作单独一栏」这个形状。 */
        h('div', { key: 'sep2', className: 'dsh-git-menu-sep' }),
        /* 删除远端分支（远端行）：两段式确认的第一段（第一次点只武装），键串是
           ctxRemoteDelKey（仓库 + 远端 + 分支，见 remoteDelKeyOf 上面的注释）。
           标题写清楚三件事：真的要执行的 argv、删的是**远端服务器**上的那条、
           别人基于它的跟踪会失效 —— 这一项与本地删除最容易被混起来，读者以为
           只是删掉本地那个 refs/remotes 记录的时候，实际删掉的是同事还在用的分支。 */
        ctxMenu.remote === true
          ? (ctxRemoteDelKey.length > 0 && ctxArm === ctxRemoteDelKey
              ? h('button', {
                  key: 'rdel', type: 'button', className: 'dsh-git-menu-item dsh-git-menu-danger',
                  title: 'git push ' + ctxMenu.remoteName + ' --delete ' + ctxMenu.remoteBranch
                    + ' —— 删掉远端服务器上的这条分支（删了就找不回；别人基于它的跟踪会失效）',
                  disabled: ctxBusy === true || busy === true,
                  onClick: function (event) { stopEvent(event); ctxBranchRemoveRemote(ctxMenu.remoteName, ctxMenu.remoteBranch) },
                }, '确认删除远端 ' + ctxMenu.remoteName + '/' + ctxMenu.remoteBranch)
              : h('button', {
                  key: 'rdel', type: 'button', className: 'dsh-git-menu-item',
                  title: 'git push ' + ctxMenu.remoteName + ' --delete ' + ctxMenu.remoteBranch
                    + '：删的是远端服务器上的那条分支，不是本地那份记录 —— 别人基于它的跟踪会失效，'
                    + '删了没有 reflog 可找回（再点一次确认）',
                  disabled: ctxBusy === true || busy === true,
                  onClick: function (event) { stopEvent(event); setCtxArm(ctxRemoteDelKey); setCtxForce('') },
                }, '删除远端分支…'))
          : ctxForce === ctxMenu.name
            ? h('button', {
                key: 'force', type: 'button',
                className: 'dsh-git-menu-item dsh-git-menu-danger',
                title: ctxArm === 'force:' + ctxMenu.name
                  ? 'git branch -D ' + ctxMenu.name + ' —— 没合并的提交会随分支丢弃'
                  : 'git branch -d 被拒：这些提交还没有合并到别处，只有 -D 能删',
                disabled: ctxBusy === true || busy === true,
                onClick: function (event) {
                  stopEvent(event)
                  if (ctxArm === 'force:' + ctxMenu.name) ctxBranchRemove(ctxMenu.name, true)
                  else setCtxArm('force:' + ctxMenu.name)
                },
              }, ctxArm === 'force:' + ctxMenu.name ? '确认强制删除 ' + ctxMenu.name : '强制删除（-D）')
            : ctxArm === ctxMenu.name
              ? h('button', {
                  key: 'del', type: 'button', className: 'dsh-git-menu-item dsh-git-menu-danger',
                  title: 'git branch -d ' + ctxMenu.name,
                  disabled: ctxBusy === true || busy === true,
                  onClick: function (event) { stopEvent(event); ctxBranchRemove(ctxMenu.name, false) },
                }, '确认删除 ' + ctxMenu.name)
              : h('button', {
                  key: 'del', type: 'button', className: 'dsh-git-menu-item',
                  title: ctxMenu.name === currentName
                    ? '当前所在的分支，git 不删除自己'
                    : 'git branch -d ' + ctxMenu.name + '（再点一次确认）',
                  disabled: ctxMenu.name === currentName || ctxBusy === true || busy === true,
                  onClick: function (event) { stopEvent(event); setCtxArm(ctxMenu.name); setCtxForce('') },
                }, '删除分支'),
      ] : []

      /* ── 文件右键菜单的内容（kind === 'file'）──

         菜单项由 61-filemenu.js 的 fileMenuItems 造，这里只递 acts：动作全部接到
         面板既有的通道（ctxRun / revertPicked / runOp / setDiffTarget / setTab），
         「打开源文件」用 55-diff.js 的 viewFileGuard 预检三道守卫 —— 按钮和菜单
         审的是同一套，答案不会分叉。两段式确认的武装在 ctxArm（键串带路径，见
         openFileMenu）。 */
      const ctxFileTarget = ctxMenu !== null && ctxMenu.kind === 'file' ? ctxMenu.target : null
      const ctxFileItems = ctxFileTarget === null ? [] : (function () {
        const repoNow = text(ctxFileTarget.repo).length > 0 ? text(ctxFileTarget.repo) : appliedRepo
        const list = Array.isArray(ctxFileTarget.paths) ? ctxFileTarget.paths : []
        const first = list.length > 0 ? list[0] : null
        const openGuard = first == null
          ? { ok: false, why: '这一行没有路径' }
          : viewFileGuard({ path: text(first.path) }, sessionId, repoNow)
        /* 显示历史记录的仓库核对：历史页只显示生效仓库的图 —— 多仓库分组里点了
           别的仓库的行，先把生效仓库切过去才有得看。 */
        const historyOk = text(ctxFileTarget.repo).length === 0 || text(ctxFileTarget.repo) === appliedRepo
        const cleanPaths = function () {
          const out = []
          for (let i = 0; i < list.length; i += 1) {
            const path = text(list[i].path).replace(/\/+$/, '')
            if (path.length > 0) out.push(path)
          }
          return out
        }
        return fileMenuItems(ctxFileTarget, {
          busy: busy === true,
          arm: ctxArm,
          setArm: setCtxArm,
          setCtxMenu: setCtxMenu,
          canOpenFile: openGuard.ok === true,
          openWhy: openGuard.why,
          historyOk: historyOk,
          historyWhy: '在左栏的仓库行上单击切到它',
          onCompareLocal: function (paths) {
            if (paths.length === 0 || text(ctxFileTarget.rev).length === 0) return
            setDiffTarget({
              kind: 'local',
              path: paths[0],
              from: '',
              ref: text(ctxFileTarget.rev),
              status: first != null && first.raw != null ? text(first.raw.status) : '',
            })
          },
          onOpenFile: function (paths) {
            if (paths.length === 0) return
            const again = viewFileGuard({ path: paths[0] }, sessionId, repoNow)
            if (again.ok !== true) { setError('打不开源文件：' + again.why); return }
            openDiffFile(sessionId, again.absolute)
          },
          onShowDiff: function (one) {
            const raw = one != null && one.raw != null ? one.raw : null
            if (ctxFileTarget.listKind === 'commit') {
              setDiffTarget({
                kind: 'commit',
                path: one != null ? text(one.path) : '',
                from: raw != null ? text(raw.from) : '',
                ref: detail != null ? text(detail.hash) : '',
                status: raw != null ? text(raw.status) : '',
              })
              return
            }
            if (ctxFileTarget.listKind === 'range') {
              setDiffTarget({
                kind: 'range',
                path: one != null ? text(one.path) : '',
                from: raw != null ? text(raw.from) : '',
                ref: selSpanKey,
                status: raw != null ? text(raw.status) : '',
              })
              return
            }
            /* worktree：既有 changeDiffTarget —— 目录行没有现成的 entry，按「目录
               pathspec 的未暂存聚合」拼一枚最小 entry（git diff -- 目录）。 */
            const entry = raw != null && (one == null || one.dir !== true)
              ? raw
              : { path: one != null ? text(one.path).replace(/\/+$/, '') : '',
                  staged: false, workCode: ' M', untracked: false, displayCode: '' }
            setDiffTarget(changeDiffTarget(entry, text(ctxFileTarget.repo)))
          },
          onCopyPatch: function (one) {
            /* 复制范围与「显示差异」同一条读法（55-diff.js diffRequests 的优先级）：
               commit = 该提交，range = base..head 合计；worktree 按行上状态挑模式
               —— 未跟踪 → --no-index，已暂存 → --cached，其余 → 未暂存（已暂存又
               改过的行取「已暂存」那一段，与差异视图第一段同一个口径）。目录折叠
               条菜单已置灰，这里不再拦。宿主一次只读（git/patch-text）—— 补丁文本
               不改仓库，不进 needFull 的重写表、不 bump；复制用 78-actions.js 的
               copyTextToClipboard，经 http 代理访问的非安全上下文自然落到隐藏
               textarea 兜底那条。失败两条腿各说各的：读失败（git 的原话）进错误条，
               写剪贴板被拒进提示条并给出手动复制的出路。 */
            if (one == null) return
            const raw = one.raw != null ? one.raw : null
            const payload = { sessionId: sessionId, path: text(one.path) }
            if (text(ctxFileTarget.repo).length > 0) payload.repo = text(ctxFileTarget.repo)
            if (ctxFileTarget.listKind === 'commit') {
              payload.mode = 'commit'
              payload.ref = detail != null ? text(detail.hash) : ''
              payload.from = raw != null ? text(raw.from) : ''
            } else if (ctxFileTarget.listKind === 'range') {
              payload.mode = 'range'
              payload.ref = text(selSpanKey)
              payload.from = raw != null ? text(raw.from) : ''
            } else {
              payload.mode = one.untracked === true ? 'untracked'
                : (one.staged === true ? 'staged' : 'worktree')
            }
            if ((payload.mode === 'commit' || payload.mode === 'range') && payload.ref.length === 0) {
              setError('复制完整差异失败：这一行所属的提交还没读到，稍后再试')
              return
            }
            rpc('git/patch-text', payload, '复制完整差异失败').then(function (reply) {
              const patchText = reply != null && typeof reply.text === 'string' ? reply.text : ''
              const kb = reply != null ? sizeKb(reply.bytes) : ''
              if (patchText.length === 0) {
                setError('复制完整差异失败：宿主没有返回补丁文本（' + (kb.length > 0 ? kb : '0 KB') + '）')
                return
              }
              copyTextToClipboard(patchText, function () {
                setOkNote('已复制完整差异 ' + (kb.length > 0 ? kb : '0 KB')
                  + (reply.binary === true ? '（二进制文件：git 没有文本补丁，只有说明头）' : '')
                  + '，可直接粘给 AI 解释这次修改')
              }, function () {
                setOkNote('无法写入剪贴板（补丁 ' + (kb.length > 0 ? kb : '0 KB')
                  + '）：浏览器拒绝了自动复制 —— 可以点开这个文件的差异视图手动选择复制，或改用 https:// 直连后重试')
              })
            }, function (failure) {
              setError(failureText(failure))
            })
          },
          onRevert: function (paths) {
            if (ctxFileTarget.listKind === 'worktree') {
              revertPicked(paths.map(function (path) { return { path: path } }), text(ctxFileTarget.repo))
              return
            }
            ctxRun('git/revert-paths', { ref: text(ctxFileTarget.rev), paths: paths }, text(ctxFileTarget.repo),
              '还原所选更改失败', function () {
                setOkNote('已撤销 ' + hashShort(ctxFileTarget.rev) + ' 对 ' + String(paths.length) + ' 项的改动：'
                  + (paths.length === 1 ? paths[0] : String(paths.length) + ' 条路径')
                  + '（反向补丁应用到工作区和索引）')
              })
          },
          onCherryPick: function () {
            /* 合并视图 = 整份 multiSel（图序新→旧，反转为旧→新交给 git）；单提交
               文件树 = 右键那一条。与提交行右键菜单的拣选是同一条 runOp 路。 */
            const targets = ctxFileTarget.listKind === 'range' && multiSel.length > 1
              ? multiSel.slice().reverse()
              : [text(ctxFileTarget.rev)]
            runOp('git/sequence', {
              op: 'cherry-pick', action: 'start',
              targets: targets,
              record: plugin.cherryPickRecord === true,
            })
          },
          onClean: function (paths) {
            ctxRun('git/clean-paths', { paths: paths }, text(ctxFileTarget.repo), '删除所选更改失败', function () {
              setOkNote('已删除 ' + String(paths.length) + ' 项未跟踪的'
                + (paths.length === 1 && first != null && first.dir === true ? '目录（git clean -fd）' : '路径（git clean -fd）'))
            })
          },
          /* ── 文件行第四组：添加到忽略 / 重命名 / 删除 ──
             仓库一律用 repoNow（这一行自己的仓库；单仓库视图就是生效仓库）——
             与 ctxRun 里 `base(repo)` 的空串回落不同：空串会把动作落到会话工作区，
             而嵌套仓库（外层壳 + 里面的仓库）正是这么落到外层去的。 */
          onIgnore: function (scope) {
            if (first == null || text(first.path).length === 0) return
            const path = text(first.path)
            /* 目录的两种凭据都要带：行上标的 dir，以及 git 折叠未跟踪目录时那条
               尾斜杠的路径 —— 宿主按它决定规则要不要补尾斜杠（缺了它，目录规则只
               忽略同名文件，里面的文件照样冒出来）。 */
            const dir = first.dir === true || /[\\/]$/.test(path)
            ctxRun('file/ignore', { path: path, scope: scope, dir: dir }, repoNow, '添加忽略失败', function (reply) {
              /* 被忽略的路径从变更树里消失了，它在这本勾选账上的记号必须一起撤掉
                 —— 留着的话，下次同名路径再变成未跟踪时会凭空带着一个旧勾。 */
              setCheckedAt(repoNow, [path], false)
              const file = reply != null ? text(reply.file) : ''
              const rule = reply != null ? text(reply.rule) : ''
              setOkNote(reply != null && reply.created === false
                ? '忽略规则已经在了：' + file + ' 里已有 ' + rule + '，没有重复写'
                : '已把 ' + rule + ' 写进 ' + file + ' —— 只影响之后新出现的未跟踪路径')
            })
          },
          onRenameFile: function (one) {
            if (one == null) return
            const path = text(one.path)
            if (path.length === 0) return
            const bare = path.replace(/[\\/]+$/, '')
            const cut = bare.lastIndexOf('/')
            setFileRename({
              repo: repoNow, path: path, bare: bare,
              name: cut < 0 ? bare : bare.slice(cut + 1),
              dir: one.dir === true || /[\\/]$/.test(path),
              untracked: one.untracked === true,
              /* 浮层贴着这次右键的位置弹：坐标在 openFileMenu 时记在 ctxMenu 上，
                 此刻菜单还没被 clickPlain 关掉（还是这一帧的 ctxMenu）。 */
              x: ctxMenu !== null && typeof ctxMenu.x === 'number' ? ctxMenu.x : 0,
              y: ctxMenu !== null && typeof ctxMenu.y === 'number' ? ctxMenu.y : 0,
            })
          },
          onRemove: function (one) {
            if (one == null) return
            const path = text(one.path)
            if (path.length === 0) return
            const dir = one.dir === true || /[\\/]$/.test(path)
            ctxRun('file/remove', { path: path, dir: dir }, repoNow, '删除失败', function (reply) {
              setCheckedAt(repoNow, [path], false)
              const kind = reply != null && reply.removed === 'dir' ? '目录（连同里面的文件）' : '文件'
              setOkNote('已删除' + kind + ' ' + path
                + (one.untracked === true ? '' : '（它是已跟踪的路径：git 会把这次删除显示成一条待提交的删除）'))
            })
          },
          onGetFromRev: function (paths) {
            ctxRun('git/get-from-rev', { ref: text(ctxFileTarget.rev), paths: paths }, text(ctxFileTarget.repo),
              '从修订中获取失败', function () {
                setOkNote('已从 ' + hashShort(ctxFileTarget.rev) + ' 取回 ' + String(paths.length) + ' 项'
                  + '（覆盖工作区并放进索引）')
              })
          },
          onShowHistory: function (paths) {
            if (paths.length === 0) return
            setPathDraft(paths[0])
            setPathFilter(paths[0])
            setTab('log')
          },
        })
      })()
      /* ── 行号右键菜单的内容（kind === 'gutter'）──

         61-filemenu.js 的 gutterMenuItems 造，这里只递当前值与翻转回调。开关都是
         视图级的：blame / 收起未更改片段在面板 state，外观四项在浏览器偏好
         （20-prefs.js 的 settings 层）—— 同一屏两段差异与左右两栏共享同一组。
         注解的可用性预检在这里做：未跟踪的文件（git 没见过它）与四种 diff 形状
         之外的视图置灰并说原因。 */
      const ctxGutterItems = ctxMenu !== null && ctxMenu.kind === 'gutter' ? gutterMenuItems({
        blameOk: diffTarget !== null && diffTarget.untracked !== true
          && (diffTarget.kind === 'file' || diffTarget.kind === 'commit'
            || diffTarget.kind === 'range' || diffTarget.kind === 'local'),
        blameWhy: diffTarget != null && diffTarget.untracked === true
          ? '未跟踪的文件 git 还没见过它，没有可注解的版本'
          : '当前视图没有可注解的文件版本',
      }, {
        blameOn: blameOn, fragOpen: fragOpen,
        showWs: prefs.diffShowWs === true, showNo: prefs.diffShowNo !== false,
        guides: prefs.diffIndentGuides === true, wrap: prefs.diffWrap === true,
        onBlame: function () { setBlameOn(blameOn !== true) },
        onFrag: function () { setFragOpen(fragOpen !== true) },
        onShowWs: function () { saveSettings(Object.assign({}, prefs, { diffShowWs: prefs.diffShowWs !== true })) },
        /* 行号默认开（20-prefs 的归一化读法是 raw.diffShowNo !== false），翻转值
           与默认 false 的三个开关正好相反：新值 = 当前是否为 false —— 原来写的
           !== false 是把当前值原样写回，偏好永远不变（gp87 钉的第三处死开关）。 */
        onShowNo: function () { saveSettings(Object.assign({}, prefs, { diffShowNo: prefs.diffShowNo === false })) },
        onGuides: function () { saveSettings(Object.assign({}, prefs, { diffIndentGuides: prefs.diffIndentGuides !== true })) },
        onWrap: function () { saveSettings(Object.assign({}, prefs, { diffWrap: prefs.diffWrap !== true })) },
      }) : []
      const ctxPos = ctxMenu === null ? { left: 0, top: 0 } : ctxMenuPos()
      /* 重命名浮层的位置：与右键菜单同一支换算（viewportFixed），坐标是打开菜单时
         记下的那一次光标位置 —— 读者在菜单里点的这一项，浮层就长在菜单原来的地方。 */
      const fileRenamePos = fileRename === null ? { left: 0, top: 0 } : viewportFixed(fileRename.x, fileRename.y)
      /* 选择层标题行里的「现在跟的是谁」：渲染期算一次，选择层开着时每帧都新鲜。 */
      const upPickNow = upstreamPick === null ? null : upstreamOfBranch(upstreamPick.name, upstreamPick.repo)

      return h('div', popProps,
        h('div', { key: 'gn', className: 'dsh-git-grip dsh-git-grip-n', title: '拖动调整高度', onPointerDown: startDrag('n') }),
        h('div', { key: 'gw', className: 'dsh-git-grip dsh-git-grip-w', title: '拖动调整宽度', onPointerDown: startDrag('w') }),
        h('div', { key: 'ge', className: 'dsh-git-grip dsh-git-grip-e', title: '拖动调整宽度', onPointerDown: startDrag('e') }),
        h('div', { key: 'gnw', className: 'dsh-git-grip dsh-git-grip-nw', title: '拖动调整宽高', onPointerDown: startDrag('nw') }),
        h('div', { key: 'gne', className: 'dsh-git-grip dsh-git-grip-ne', title: '拖动调整宽高', onPointerDown: startDrag('ne') }),
        header,
        banner,
        /* 成功条与 error 同一个提示位（一次只说一件事，下一次操作开始时一起清）。也
           pre-wrap：快捷命令的输出本来就是多行的。 */
        okNote.length > 0 ? h('div', { className: 'dsh-git-oknote', style: { padding: '4px 10px', whiteSpace: 'pre-wrap' } }, okNote) : null,
        /* pre-wrap：这条里出现换行的地方都是「那就是两条命令」，折成一行读起来是
           一句话里塞了两条命令。git 自己的多行原话也顺便能按原样读。 */
        error !== null ? h('div', { className: 'dsh-git-error', style: { padding: '4px 10px', whiteSpace: 'pre-wrap' } }, error) : null,
        body,
        /* 快捷命令的确认框与编辑器：面板内覆盖层（盖住正文、不盖掉面板本体），关掉即
           卸载 —— 它们自己的草稿不需要在关掉后还活着。 */
        qcConfirm !== null
          ? h('div', { key: 'qcc', className: 'dsh-git-qc-overlay' },
              h(QuickCommandConfirm, {
                key: 'c', def: qcConfirm, ctx: quickCtx,
                onExecute: runQuick,
                onClose: function () { setQcConfirm(null) },
              }))
          : null,
        qcEditor !== null
          ? h('div', { key: 'qce', className: 'dsh-git-qc-overlay' },
              h(QuickCommandsEditor, {
                key: qcEditor, initial: qcEditor,
                onClose: function () { setQcEditor(null) },
              }))
          : null,
        /* pull 的上游选择层（点 ↓ 时这个分支还没有 upstream、远端也没有同名分支）：
           同一个覆盖层形状，点外（点在底板上）与 Esc 都关；点行走 runOp 的
           setUpstream 路 —— 成功后 runOp 关层并写成功条，远端分支其实不在的失败
           （refs 过期）层照旧开着重挑。 */
        pullPick !== null
          ? h('div', {
              key: 'pullpick', className: 'dsh-git-qc-overlay',
              onClick: function (event) { if (event != null && event.target === event.currentTarget) setPullPick(null) },
            },
              h('div', { key: 'box', className: 'dsh-git-qc-box' },
                h('div', { key: 'h', className: 'dsh-git-qc-head' },
                  '「' + (currentName.length > 0 ? currentName : 'HEAD') + '」还没有上游 —— 选择要跟的远端分支（选中后绑定并拉取）'),
                h(RemotePickList, {
                  key: 'pick', sessionId: sessionId, repo: appliedRepo,
                  busy: busy === true,
                  onPick: function (match) { runOp('git/pull', { setUpstream: match }) },
                  onClose: function () { setPullPick(null) },
                })))
          : null,
        /* 「修改跟踪分支」的选择层：形状与 pull 的上游选择同款（点外/Esc 关，列表
           现读 git/refs、可搜索、点行即选中）。标题行下面一行说这个分支现在跟的是
           谁，右边是「取消跟踪」—— 读不到上游信息时不禁用，git 的原话会再挡一次。
           手输的兜底就是列表的搜索框：打字过滤、回车选高亮那一项，不用手拼完整
           远端名。 */
        upstreamPick !== null
          ? h('div', {
              key: 'upstreampick', className: 'dsh-git-qc-overlay',
              onClick: function (event) { if (event != null && event.target === event.currentTarget) setUpstreamPick(null) },
            },
              h('div', { key: 'box', className: 'dsh-git-qc-box' },
                h('div', { key: 'h', className: 'dsh-git-qc-head' },
                  '修改「' + upstreamPick.name + '」跟踪的远端分支 —— 点击列表中的一项设为它的上游'),
                h('div', { key: 'cur', className: 'dsh-git-qc-row' },
                  h('span', { key: 't', className: 'dsh-git-qc-hint' },
                    upPickNow === null ? '当前跟踪的上游：读取中…'
                      : (upPickNow.length > 0 ? '当前跟踪：' + upPickNow : '这个分支还没有跟踪任何上游')),
                  h('button', {
                    key: 'unset', type: 'button', className: 'dsh-git-btn',
                    title: 'git branch --unset-upstream ' + upstreamPick.name,
                    disabled: busy === true,
                    onClick: function () { ctxSetUpstream(upstreamPick.name, upstreamPick.repo, null) },
                  }, '取消跟踪')),
                h(RemotePickList, {
                  key: 'pick', sessionId: sessionId,
                  repo: text(upstreamPick.repo).length > 0 ? upstreamPick.repo : appliedRepo,
                  busy: busy === true,
                  pickTip: function (full) { return '把 ' + upstreamPick.name + ' 的上游设为 ' + full },
                  onPick: function (match) { ctxSetUpstream(upstreamPick.name, upstreamPick.repo, match) },
                  onClose: function () { setUpstreamPick(null) },
                })))
          : null,
        /* 远程签出遇本地同名分支的二选一层：与 pull 的上游选择同一块板子（qc-overlay
           盖住正文、不盖掉面板本体）。点外（点在底板上）由这里关，Esc 由框内的
           useOutsideDismiss 关；两个动作按钮发起即关层（setRemotePick 在 ctxRun 之前），
           失败时错误条在层底下直接可见，成功写成功条。 */
        remotePick !== null
          ? h('div', {
              key: 'remotepick', className: 'dsh-git-qc-overlay',
              onClick: function (event) { if (event != null && event.target === event.currentTarget) setRemotePick(null) },
            },
              h(RemoteExistsConfirm, {
                key: 'c', open: true, pick: remotePick, busy: busy === true,
                onLocal: function () { ctxCheckoutRemoteLocal(remotePick) },
                onReset: function () { ctxCheckoutRemoteReset(remotePick) },
                onClose: function () { setRemotePick(null) },
              }))
          : null,
        /* 推送确认弹窗（两段式推送的第一段）：同一块 qc-overlay 板子。点外（点在
            底板上）与 Esc 都关 —— 推送中两道都失效（onClose 里挡），推到一半没有
            「取消」可言；成功关框走 closePushConfirm，runSync 链在那一刻熄灯。 */
        pushConfirm !== null
          ? h('div', {
              key: 'pushconfirm', className: 'dsh-git-qc-overlay',
              onClick: function (event) {
                if (event != null && event.target === event.currentTarget && pushConfirm.running !== true) closePushConfirm()
              },
            },
              h(PushConfirmBox, {
                key: 'box', open: true, state: pushConfirm,
                box: pushBoxDom, boxRef: function (node) { pushBoxDom.node = node },
                guess: pushGuessRemote, guessNote: pushGuessNote,
                onPush: pushConfirmRun,
                onClose: function () {
                  if (pushConfirm.running === true) return
                  closePushConfirm()
                },
              }))
          : null,
        /* 「编辑提交消息…」的对话框（reword）与「合并提交… / 批量删除提交…」的确认框：
            同一块 qc-overlay 板子。点外与 Esc 都由框里自己的 useOutsideDismiss 关
            （reword 保存中两道都失效，框内挡）；确认/保存按钮发起即关（openReword /
            openSelRewrite 的对面那一头），失败错误条说在框内。 */
        rewordBox !== null
          ? h('div', { key: 'rewordbox', className: 'dsh-git-qc-overlay' },
              h(RewordMessageBox, {
                key: 'box', state: rewordBox,
                onMessage: function (value) {
                  setRewordBox(function (previous) { return Object.assign({}, previous, { message: value }) })
                },
                onSave: rewordSave,
                onClose: function () { setRewordBox(null) },
              }))
          : null,
        selRewrite !== null
          ? h('div', { key: 'selrewrite', className: 'dsh-git-qc-overlay' },
              h(SelRewriteBox, {
                key: 'box', state: selRewrite,
                onMessage: function (value) {
                  setSelRewrite(function (previous) { return Object.assign({}, previous, { message: value }) })
                },
                onConfirm: selRewriteRun,
                onClose: function () { setSelRewrite(null) },
              }))
          : null,
        /* 右键菜单：光标锚的浮层（position:fixed）。挂在面板根部 —— 与 ⚡ 的下拉
            不同它不属于任何一格，开关只随 ctxMenu。内容按种类三选一：提交行菜单
            （ctxCommitItems）、顶栏 ↑ 的推送菜单（ctxPushItems）与文件/目录行菜单
            （ctxFileItems，61-filemenu.js 造）。 */
        ctxMenu !== null
          ? h(ContextMenu, {
              key: 'ctx', open: true, x: ctxPos.left, y: ctxPos.top,
              onClose: function () { setCtxMenu(null) },
            }, ctxMenu.kind === 'file' ? ctxFileItems
              : ctxMenu.kind === 'push' ? ctxPushItems
                : ctxMenu.kind === 'fetch' ? ctxFetchItems
                  : ctxMenu.kind === 'pull' ? ctxPullItems
                    : ctxMenu.kind === 'rebase' ? ctxRebaseItems
                      : ctxMenu.kind === 'gutter' ? ctxGutterItems : ctxCommitItems)
          : null,
        /* 文件行「重命名…」的浮层：与右键菜单同一族（光标锚、position:fixed、挂在
           面板根部），坐标用 viewportFixed 换过 —— 面板根带 transform 时 fixed 的
           包含块变成面板根，两个浮层必须按同一套换算，否则一个对一个错。 */
        fileRename !== null
          ? h(FileRenameBox, {
              key: 'frename', state: fileRename,
              x: fileRenamePos.left, y: fileRenamePos.top,
              onClose: function () { setFileRename(null) },
              onConfirm: fileRenameRun,
            })
          : null)
    }

