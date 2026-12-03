    /* ── 「快捷命令（⚡）」：下拉、执行确认框、编辑器 ──

        提交操作（拣选/还原/标签/分支）住进了提交行的右键菜单，分支管理（复制/新建/
        删除）住进了分支行的右键菜单 —— 提交历史的工具条上只剩这一个开菜单的按钮
        （按钮本体在 80-panel.js 的 toolbar 里）。快捷命令的编辑器是同一个组件的两处
        使用：历史页 ⚡ 菜单里的覆盖层，和配置页「全局配置」里的管理组（79-globalconfig.js）
        —— 片段共享作用域，直接引用，不需要再开一条通道。

        按钮的类名刻意不用 dsh-git-tool：样式照着它画（见 46-css.js），但那个类是
        「作用于选中提交的工具」（拣选/还原/标签/分支——它们现在住在提交行的右键
        菜单里，同步组 ⟳⇣↓↑ 还在用）、测试套件也按个数认它 —— 这个按钮是「打开一个
        菜单」，不是「对选中项做事」，名字分开对两边都诚实。 */

    /* ── 变量代值 ──

       模板里只有认识的变量才代值：awk 的 '{print}'、shell 的 ${X} 之类不认识的花括号
       原样留在命令里 —— 一条把读者命令改写过的「快捷」命令比报错危险得多。 */
    const QUICK_VARS = [
      { key: 'branch', label: '{branch}', desc: '当前分支名' },
      { key: 'upstream', label: '{upstream}', desc: '当前分支的上游（如 origin/main）' },
      { key: 'hash', label: '{hash}', desc: '选中的提交 hash' },
      { key: 'hashes', label: '{hashes}', desc: '多选提交的 hash（空格分隔；没有多选时就是选中的那一条）' },
      { key: 'subject', label: '{subject}', desc: '选中提交的标题' },
      { key: 'author', label: '{author}', desc: '选中提交的作者' },
      { key: 'email', label: '{email}', desc: '选中提交的作者邮箱' },
      { key: 'date', label: '{date}', desc: '选中提交的时间' },
      { key: 'tags', label: '{tags}', desc: '选中提交上的标签（逗号分隔）' },
    ]
    const QUICK_INPUT_LABEL = '{input:提示语|默认值}'
    const QUICK_INPUT_DESC = '执行时弹出的输入：确认框里按提示语给框、预填默认值（“|默认值”可省略）'

    /* 代不了值时确认框里那句「为什么」——按变量说人话，而不是报变量名了事。 */
    const QUICK_MISSING_WHY = {
      branch: '这个会话还没读到分支名', upstream: '当前分支没有上游（或还没读到）',
      hash: '先在历史里点选一个提交', hashes: '先在历史里点选提交（Ctrl+点击可以多选）',
      subject: '先在历史里点选一个提交', author: '先在历史里点选一个提交',
      email: '先在历史里点选一个提交', date: '先在历史里点选一个提交', tags: '先在历史里点选一个提交',
    }

    function quickMissingWhy(key) {
      const said = QUICK_MISSING_WHY[key]
      return said !== undefined ? said : '缺少这个变量的上下文'
    }

    /* {input:提示语|默认值} → {hint, fallback}。提示语为空的写法不认识（省略号级噪音）。 */
    function parseQuickToken(token) {
      for (let i = 0; i < QUICK_VARS.length; i += 1) {
        if (QUICK_VARS[i].key === token) return { kind: 'var', key: token }
      }
      if (token.indexOf('input:') === 0) {
        const rest = token.slice(6)
        const bar = rest.indexOf('|')
        const hint = bar >= 0 ? rest.slice(0, bar) : rest
        const fallback = bar >= 0 ? rest.slice(bar + 1) : ''
        if (hint.trim().length === 0) return null
        return { kind: 'input', hint: hint.trim(), fallback: fallback }
      }
      return null
    }

    /* 模板里所有 {input:…}，按出现次序 —— 确认框里输入框的顺序就是它。 */
    function quickInputsOf(template) {
      const out = []
      let at = 0
      while (at < template.length) {
        const open = template.indexOf('{', at)
        if (open < 0) break
        const close = template.indexOf('}', open + 1)
        if (close < 0) break
        const parsed = parseQuickToken(template.slice(open + 1, close))
        if (parsed != null && parsed.kind === 'input') out.push({ hint: parsed.hint, fallback: parsed.fallback })
        at = close + 1
      }
      return out
    }

    /* 代值。values 是 {input:…} 的已填值（按出现次序）；null 表示用默认值 —— 菜单里那行
       预览与 title 都是按默认值算的。代不了的变量留在原地并记进 missing：预览里看得见
       是哪个变量没着落，确认框据此禁掉「执行」并说明缺什么。 */
    function resolveQuickCommand(template, ctx, values) {
      const out = []
      const missing = []
      let inputAt = 0
      let at = 0
      while (at < template.length) {
        const open = template.indexOf('{', at)
        if (open < 0) { out.push(template.slice(at)); break }
        out.push(template.slice(at, open))
        const close = template.indexOf('}', open + 1)
        if (close < 0) { out.push(template.slice(open)); break }
        const token = template.slice(open + 1, close)
        const parsed = parseQuickToken(token)
        if (parsed == null) {
          /* 不认识的花括号：awk、${X}、JSON…… 原样保留。 */
          out.push('{' + token + '}')
        } else if (parsed.kind === 'input') {
          const filled = values != null && values[inputAt] != null && values[inputAt].length > 0
            ? values[inputAt] : parsed.fallback
          out.push(filled)
          inputAt += 1
        } else if (ctx != null && typeof ctx[parsed.key] === 'string' && ctx[parsed.key].length > 0) {
          out.push(ctx[parsed.key])
        } else {
          if (missing.indexOf(parsed.key) < 0) missing.push(parsed.key)
          out.push('{' + parsed.key + '}')
        }
        at = close + 1
      }
      return { command: out.join(''), missing: missing }
    }

    /* 菜单里那行灰色预览：代值后的命令压成一行、截断 —— 它只负责「认得出这条是哪条」，
       完整的命令在确认框里逐字展示。 */
    function quickPreviewOf(template, ctx) {
      const resolved = resolveQuickCommand(template, ctx, null)
      const oneLine = resolved.command.replace(/\s+/g, ' ').trim()
      return oneLine.length > 64 ? oneLine.slice(0, 63) + '…' : oneLine
    }

    /* 新快捷命令的稳定 id：名称+时间戳（同一毫秒里连按两次保存也各有各的序号）。 */
    let quickCommandSeq = 0
    function quickCommandId(name) {
      quickCommandSeq += 1
      return name.trim().slice(0, 40) + '-' + String(Date.now()) + '-' + String(quickCommandSeq)
    }

    /* ── 写剪贴板 ──

       navigator.clipboard 优先（要 https 或 localhost 的安全上下文）；不满足或被拒
       时退化到「隐藏 textarea + execCommand('copy')」的老路。两条路都不通（非安全
       上下文、iframe 不许、浏览器太老）时回调 onFailed —— 调用方把分支名原话亮进
       提示条，人还能手动选一下复制。 */
    function copyByExecCommand(value, onCopied, onFailed) {
      try {
        const doc = typeof document === 'undefined' ? null : document
        if (doc == null || typeof doc.createElement !== 'function' || typeof doc.execCommand !== 'function' || doc.body == null) {
          onFailed()
          return
        }
        const area = doc.createElement('textarea')
        area.value = value
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.left = '-9999px'
        doc.body.appendChild(area)
        area.select()
        const done = doc.execCommand('copy') === true
        doc.body.removeChild(area)
        if (done === true) onCopied()
        else onFailed()
      } catch (error) { onFailed() }
    }
    function copyTextToClipboard(value, onCopied, onFailed) {
      const nav = typeof navigator === 'undefined' ? null : navigator
      if (nav != null && nav.clipboard != null && typeof nav.clipboard.writeText === 'function') {
        nav.clipboard.writeText(value).then(onCopied, function () { copyByExecCommand(value, onCopied, onFailed) })
        return
      }
      copyByExecCommand(value, onCopied, onFailed)
    }

    /* ── 下拉的开合：点外面 / Esc 关掉 ──

       面板在 panelNode 的 document 上收捕获阶段的 pointerdown 与 Escape。boxes 是视为
       「里面」的节点盒（菜单自己 + 触发按钮）：按钮必须算里面，否则点它会先被这里关掉、
       随后的 click 又把它打开，菜单就永远关不上了。effect 只随 open / consume 重挂，
       所以 onClose 里只允许调用稳定的 setState。

       options.consume（目前只给仓库树右键菜单开）：点在外面而关掉的那一下点击，整段
       手势都吃掉 —— pointerdown 就地 stopPropagation，同一手势随后的 mouseup / click
       也在 document 捕获阶段拦下。为什么必须有：pointerdown 一关，菜单当场卸载，那一下
       click 的落点就变成菜单底下那一行仓库；仓库行单击 = 切生效仓库 + 整树重读
       （applyRepo + loadWork + readChanges），慢盘上 8~10 秒，观感正是「菜单没了、
       面板卡住」。其它共用方（面板开合、分支卡、重命名框）**不吃**：它们要的就是
       点哪算哪，吃掉点击会让点外面的那一下变得没反应。

       关掉的回调经一只盒子取最新的一份（live.onClose）：effect 只在 open 变化时重挂，
       直接闭包住 onClose 会一直用第一次挂载时那一份，读到过期的 state。 */
    function useOutsideDismiss(open, onClose, boxes, options) {
      const consume = options != null && options.consume === true
      /* hooks 里的可写盒子，与各组件里的 [box] 同一套做法（迷你 React 没有 useRef）。 */
      const [live] = React.useState(function () { return { onClose: onClose, boxes: boxes } })
      live.onClose = onClose
      live.boxes = boxes
      React.useEffect(function () {
        if (open !== true) return undefined
        const doc = panelNode != null ? panelNode.ownerDocument : null
        if (doc == null || typeof doc.addEventListener !== 'function') return undefined
        const inside = function (target) {
          const boxesNow = live.boxes
          if (target == null || typeof target.nodeType !== 'number') return false
          for (let i = 0; i < boxesNow.length; i += 1) {
            const node = boxesNow[i] != null ? boxesNow[i].node : null
            if (node != null && typeof node.contains === 'function' && node.contains(target)) return true
          }
          return false
        }
        const close = function () { live.onClose() }
        /* 这一下手势的尾巴：同一手势还会派发 mouseup / click，而那时菜单已经卸掉。
           只吃这一段的 mouseup 与 click（click 一到、或下一段 pointerdown、或 1s 过了
           就自摘），且**不**挂在 effect 的清理里 —— 关闭会立刻把 open 拨成 false、
           effect 随即清理，把拦截器一起摘掉的正是最需要它的那一刻。 */
        const eatTail = function () {
          let timer = null
          const stop = function (event) {
            if (event == null) { unbind(); return }
            /* 又按下去了 = 上一段手势已经结束（它的 click 不会再来）：自摘，别吃下一段。 */
            if (event.type === 'pointerdown') { unbind(); return }
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
            if (event.type === 'click' && typeof event.preventDefault === 'function') event.preventDefault()
            if (event.type === 'click') unbind()
          }
          function unbind() {
            doc.removeEventListener('mouseup', stop, true)
            doc.removeEventListener('click', stop, true)
            doc.removeEventListener('pointerdown', stop, true)
            if (timer !== null && typeof clearTimeout === 'function') { clearTimeout(timer); timer = null }
          }
          doc.addEventListener('mouseup', stop, true)
          doc.addEventListener('click', stop, true)
          doc.addEventListener('pointerdown', stop, true)
          if (typeof setTimeout === 'function') timer = setTimeout(unbind, 1000)
        }
        const onDown = function (event) {
          if (inside(event.target) === true) return
          /* 只吃主键（左键）：右键那一下没有 click 可言，吃掉它反而可能压掉随后的
             contextmenu —— 右键另一行的正常路径是「旧菜单关掉、新菜单开出来」。 */
          if (consume === true && (event.button === undefined || event.button === 0)) {
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
            eatTail()
          }
          close()
        }
        const onKey = function (event) {
          /* Esc 只关，不吃：它不是一次点击，没有穿透可言。 */
          if (event.key === 'Escape') close()
        }
        doc.addEventListener('pointerdown', onDown, true)
        doc.addEventListener('keydown', onKey, true)
        return function () {
          doc.removeEventListener('pointerdown', onDown, true)
          doc.removeEventListener('keydown', onKey, true)
        }
      }, [open, consume])
    }

    /* ── ⚡ 菜单：快捷命令列表 + 新建/管理 ── */
    function QuickCommandsMenu(props) {
      const [box] = React.useState(function () { return { node: null } })
      useOutsideDismiss(props.open, props.onClose, [box, props.trigger])
      if (props.open !== true) return null
      const items = []
      if (props.commands.length === 0) {
        items.push(h('div', { key: 'none', className: 'dsh-git-menu-dim dsh-git-menu-pad' },
          '还没有快捷命令。第一条可以是：git log --oneline -20 {branch}'))
      } else {
        for (let i = 0; i < props.commands.length; i += 1) {
          const one = props.commands[i]
          items.push(h('button', {
            key: 'c:' + one.id, type: 'button', className: 'dsh-git-menu-item dsh-git-menu-cmd',
            /* title 给完整的代值结果（预览那行是截断的），确认框里还有逐字的一份。 */
            title: resolveQuickCommand(text(one.command), props.ctx, null).command,
            onClick: function (event) { stopEvent(event); props.onPick(one) },
          },
            h('span', { key: 'n', className: 'dsh-git-menu-name' }, text(one.name)),
            h('span', { key: 'p', className: 'dsh-git-menu-dim' }, quickPreviewOf(text(one.command), props.ctx))))
        }
      }
      return h('div', { className: 'dsh-git-menu', ref: function (node) { box.node = node } },
        items,
        h('div', { key: 's', className: 'dsh-git-menu-sep' }),
        h('button', {
          key: 'new', type: 'button', className: 'dsh-git-menu-item',
          title: '新建一条命令模板（变量按当前分支和选中的提交代值）',
          onClick: function (event) { stopEvent(event); props.onCreate() },
        }, '新建快捷命令…'),
        h('button', {
          key: 'edit', type: 'button', className: 'dsh-git-menu-item',
          title: '列出全部快捷命令，编辑或删除',
          onClick: function (event) { stopEvent(event); props.onManage() },
        }, '管理快捷命令…'))
    }

    /* ── 统一执行确认框：无论有没有输入变量 ──

       完整解析后的命令逐字展示（等宽、pre-wrap、不截断）；有 {input:…} 就在上面按提示语
       逐个给输入框（预填默认值，输入变化实时重算预览）；变量代不了值时红字说明缺什么、
       「执行」禁用。Enter 执行、Esc 取消。 */
    function QuickCommandConfirm(props) {
      const def = props.def
      const inputs = quickInputsOf(text(def.command))
      const [values, setValues] = React.useState(function () {
        const seed = []
        for (let i = 0; i < inputs.length; i += 1) seed.push(inputs[i].fallback)
        return seed
      })
      const resolved = resolveQuickCommand(text(def.command), props.ctx, values)
      const blocked = resolved.missing.length > 0
      const run = function () {
        if (blocked === true) return
        props.onExecute(resolved.command)
      }
      const onKey = function (event) {
        if (event.key === 'Enter') { event.preventDefault(); run() }
        if (event.key === 'Escape') { event.preventDefault(); props.onClose() }
      }
      const change = function (at, value) {
        setValues(function (previous) {
          const next = previous.slice()
          next[at] = value
          return next
        })
      }
      return h('div', { className: 'dsh-git-qc-box', onKeyDown: onKey },
        h('div', { key: 'h', className: 'dsh-git-qc-head' }, '执行快捷命令：' + text(def.name)),
        inputs.map(function (one, at) {
          return h('label', { key: 'i' + at, className: 'dsh-git-qc-inrow' },
            h('span', { key: 'l', className: 'dsh-git-qc-inhint' }, one.hint),
            h('input', {
              key: 'v', className: 'dsh-git-input', autoFocus: at === 0,
              value: values[at] === undefined ? '' : values[at],
              onChange: function (event) { change(at, event.target.value) },
              onKeyDown: onKey,
            }))
        }),
        h('div', { key: 'p', className: 'dsh-git-qc-pre', title: '变量代值后的整条命令' }, resolved.command),
        blocked === true
          ? h('div', { key: 'm', className: 'dsh-git-error' },
              '还代不了值：' + resolved.missing.map(function (key) { return '{' + key + '}' }).join('、')
              + ' —— ' + quickMissingWhy(resolved.missing[0]))
          : null,
        h('div', { key: 'a', className: 'dsh-git-qc-actions' },
          h('button', {
            key: 'ok', type: 'button', className: 'dsh-git-btn dsh-git-primary',
            disabled: blocked === true, onClick: function (event) { stopEvent(event); run() },
            /* 没有 {input:…} 输入框时聚焦这里：Enter 要有人接着才按得动（键从焦点冒泡
               到 onKeyDown，Esc 的关闭同理）。 */
            autoFocus: inputs.length === 0,
          }, '执行'),
          h('button', {
            key: 'no', type: 'button', className: 'dsh-git-btn',
            onClick: function (event) { stopEvent(event); props.onClose() },
          }, '取消')))
    }

    /* ── 快捷命令编辑器：列表态 + 编辑态 ──

       历史页 ⚡ 菜单（覆盖层）与配置页「全局配置」（管理组）共用。配置读写走
       usePluginConfig / savePluginConfig —— 那一层已经有 400ms 去抖和 Host 的归一化，
       这里不另开炉灶。上限 50 条：超出的那次新增不保存，并把原因说在编辑器里
       （归一化里的截断只是兜底）。 */
    function QuickCommandsEditor(props) {
      const plugin = usePluginConfig()
      const commands = plugin != null && Array.isArray(plugin.quickCommands) ? plugin.quickCommands : []
      const [mode, setMode] = React.useState(props.initial === 'edit' ? 'edit' : 'list')
      const [draft, setDraft] = React.useState({ id: null, name: '', command: '' })
      const [problem, setProblem] = React.useState('')
      const [armDel, setArmDel] = React.useState('')
      const [areaBox] = React.useState(function () { return { node: null } })

      const startNew = function () {
        setDraft({ id: null, name: '', command: '' })
        setProblem('')
        setArmDel('')
        setMode('edit')
      }
      const startEdit = function (one) {
        setDraft({ id: one.id, name: text(one.name), command: text(one.command) })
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
        const name = draft.name.trim()
        const command = draft.command
        if (name.length === 0 || command.trim().length === 0) { setProblem('名称和命令模板都要填'); return }
        if (command.length > QUICK_TEMPLATE_MAX) {
          setProblem('命令模板太长（' + String(command.length) + ' / ' + String(QUICK_TEMPLATE_MAX) + ' 字符）')
          return
        }
        const list = commands.slice()
        let at = -1
        for (let i = 0; i < list.length; i += 1) if (list[i].id === draft.id) { at = i; break }
        if (at < 0) {
          if (list.length >= QUICK_COMMANDS_MAX) {
            setProblem('最多 ' + String(QUICK_COMMANDS_MAX) + ' 条 —— 先删掉几条再新增，这条没有保存')
            return
          }
          list.push({ id: quickCommandId(name), name: name, command: command })
        } else {
          list[at] = { id: draft.id, name: name, command: command }
        }
        savePluginConfig(Object.assign({}, plugin, { quickCommands: list }))
        setProblem('')
        setMode('list')
      }

      /* 删除也走两段式：第一次点把按钮换成「确认删除」，配置只在第二次点时写。 */
      const drop = function (one) {
        if (armDel !== one.id) { setArmDel(one.id); return }
        const next = []
        for (let i = 0; i < commands.length; i += 1) if (commands[i].id !== one.id) next.push(commands[i])
        savePluginConfig(Object.assign({}, plugin, { quickCommands: next }))
        setArmDel('')
      }

      /* 变量 chip：插进光标处；拿不到光标（还没聚焦过）就追加到末尾。 */
      const insertToken = function (label) {
        const node = areaBox.node
        if (node == null || typeof node.selectionStart !== 'number') {
          setDraft(function (previous) {
            return { id: previous.id, name: previous.name, command: previous.command + label }
          })
          return
        }
        const at = node.selectionStart
        const end = node.selectionEnd
        const command = draft.command.slice(0, at) + label + draft.command.slice(end)
        setDraft({ id: draft.id, name: draft.name, command: command })
        /* 光标挪到刚插的变量后面，连续插两个变量不用手动挪；没有这个 API 的环境跳过
           （值本身已经写进去了）。 */
        if (typeof node.setSelectionRange === 'function') node.setSelectionRange(at + label.length, at + label.length)
      }

      if (mode === 'edit') {
        const chips = []
        for (let i = 0; i < QUICK_VARS.length; i += 1) {
          const one = QUICK_VARS[i]
          chips.push(h('button', {
            key: 'v' + i, type: 'button', className: 'dsh-git-qc-chip', title: one.desc,
            onClick: function (event) { stopEvent(event); insertToken(one.label) },
          }, one.label))
        }
        chips.push(h('button', {
          key: 'vin', type: 'button', className: 'dsh-git-qc-chip', title: QUICK_INPUT_DESC,
          onClick: function (event) { stopEvent(event); insertToken(QUICK_INPUT_LABEL) },
        }, QUICK_INPUT_LABEL))
        const varRows = []
        for (let i = 0; i < QUICK_VARS.length; i += 1) {
          varRows.push(h('div', { key: 't' + i, className: 'dsh-git-qc-varrow' },
            h('span', { key: 'l', className: 'dsh-git-qc-varname' }, QUICK_VARS[i].label),
            h('span', { key: 'd', className: 'dsh-git-menu-dim' }, QUICK_VARS[i].desc)))
        }
        varRows.push(h('div', { key: 'tin', className: 'dsh-git-qc-varrow' },
          h('span', { key: 'l', className: 'dsh-git-qc-varname' }, QUICK_INPUT_LABEL),
          h('span', { key: 'd', className: 'dsh-git-menu-dim' }, QUICK_INPUT_DESC)))
        return h('div', { className: 'dsh-git-qc-box' },
          h('div', { key: 'h', className: 'dsh-git-qc-head' }, draft.id == null ? '新建快捷命令' : '编辑快捷命令'),
          h('label', { key: 'n', className: 'dsh-git-qc-field' },
            h('span', { key: 'k', className: 'dsh-git-qc-k' }, '名称'),
            clearable('ni', h('input', {
              className: 'dsh-git-input', placeholder: '显示在 ⚡ 菜单里的名字', autoFocus: true,
              value: draft.name,
              onChange: function (event) {
                setDraft({ id: draft.id, name: event.target.value, command: draft.command })
              },
            }), draft.name.length > 0, function () {
              setDraft({ id: draft.id, name: '', command: draft.command })
            })),
          h('label', { key: 'c', className: 'dsh-git-qc-field' },
            h('span', { key: 'k', className: 'dsh-git-qc-k' }, '命令模板'),
            clearable('ci', h('textarea', {
              className: 'dsh-git-input', rows: 4,
              placeholder: '例：git log --oneline -20 {branch}\n或：git push --force-with-lease {upstream}',
              value: draft.command,
              ref: function (node) { areaBox.node = node },
              onChange: function (event) {
                setDraft({ id: draft.id, name: draft.name, command: event.target.value })
              },
            }), draft.command.length > 0, function () {
              setDraft({ id: draft.id, name: draft.name, command: '' })
            }, 'dsh-git-clearable-area')),
          h('div', { key: 'p', className: 'dsh-git-qc-hint' }, '点一个变量插到光标处：'),
          h('div', { key: 'ch', className: 'dsh-git-qc-chips' }, chips),
          h('div', { key: 'vt', className: 'dsh-git-qc-vars' }, varRows),
          problem.length > 0 ? h('div', { key: 'er', className: 'dsh-git-error' }, problem) : null,
          h('div', { key: 'a', className: 'dsh-git-qc-actions' },
            h('button', { key: 'ok', type: 'button', className: 'dsh-git-btn dsh-git-primary', onClick: save }, '保存'),
            h('button', { key: 'no', type: 'button', className: 'dsh-git-btn', onClick: backToList }, '取消')))
      }

      const rows = []
      if (commands.length === 0) {
        rows.push(h('div', { key: 'none', className: 'dsh-git-menu-dim dsh-git-qc-empty' },
          '还没有快捷命令。建一条试试，变量按当前分支和选中的提交代值：',
          h('br'), 'git log --oneline -20 {branch}',
          h('br'), 'git push --force-with-lease {upstream}'))
      } else {
        for (let i = 0; i < commands.length; i += 1) {
          const one = commands[i]
          rows.push(h('div', { key: one.id, className: 'dsh-git-qc-row' },
            h('span', { key: 'n', className: 'dsh-git-qc-name', title: text(one.name) }, text(one.name)),
            h('span', { key: 'c', className: 'dsh-git-qc-cmd', title: text(one.command) }, text(one.command)),
            h('button', {
              key: 'e', type: 'button', className: 'dsh-git-btn', title: '编辑这条快捷命令',
              onClick: function (event) { stopEvent(event); startEdit(one) },
            }, '编辑'),
            h('button', {
              key: 'd', type: 'button',
              className: 'dsh-git-btn' + (armDel === one.id ? ' dsh-git-danger' : ''),
              title: armDel === one.id ? '再点一次确认删除' : '删除这条快捷命令',
              onClick: function (event) { stopEvent(event); drop(one) },
            }, armDel === one.id ? '确认删除' : '删除')))
        }
      }
      return h('div', { className: 'dsh-git-qc-box' },
        h('div', { key: 'h', className: 'dsh-git-qc-head' },
          '快捷命令' + (commands.length > 0
            ? '（' + String(commands.length) + '/' + String(QUICK_COMMANDS_MAX) + '）' : ''),
          props.onClose != null ? h('button', {
            key: 'x', type: 'button', className: 'dsh-git-qc-x', title: '关闭编辑器',
            onClick: function (event) { stopEvent(event); props.onClose() },
          }, '×') : null),
        rows,
        h('div', { key: 'a', className: 'dsh-git-qc-actions' },
          h('button', { key: 'new', type: 'button', className: 'dsh-git-btn', onClick: startNew }, '新增'),
          h('span', { key: 'n', className: 'dsh-git-menu-dim' }, '保存在插件配置里，这个菜单和「配置 → 全局配置」共用同一份')))
    }

    /* ── 仓库级同步动作（⇣ ↓ ↑）：面板顶栏与 chip 分支卡共用的唯一一份 ──

       同一件事曾经有两份实现：面板顶栏那套（80-panel.js 的 runSync + runOp）和
       输入框 chip 悬停卡片那套（70-branchpicker.js 的 act + pullAction）。两份各写
       一遍的结果不是「差不多」，是**不一样**：

         · 运行中标记各记各的 —— 面板里按下 ↓、卡片里再按 ⇣，两条 git 网络命令
           同时开跑（一个在 fetch、一个在 pull，抢同一个 ref 锁）；
         · 串行链只有面板有 —— 卡片连点两下 ⇣ 也不排队；
         · 推送撞上「还没有上游」时，只有面板会自动补一次 set-upstream 并抬横幅，
           卡片只把 git 的原话甩在卡上；
         · pull 的上游规则本该一条（没有 upstream 且远端有同名 → 绑定后拉），
           卡片里是另一段几乎一样的代码，改一处忘一处。

       这里把「一个同步动作是什么」写成一份：谁在跑（running）、怎么排队（chain）、
       请求长什么样（request）、push 撞上没上游怎么补（pushRetryPlanOf）、pull 该
       裸拉还是先绑上游（pullPlanOf）。UI 只管「往哪张脸上写消息」—— 面板写顶部
       的 oknote / 错误条，卡片写卡上那行 note，动作本身一份就够。

       ★ 两个 surfaces 的 setState 是各自的，所以这里只放**事实**（谁在跑）与
         **决策**（纯函数），不放任何 React 状态。 */
    /* 受这份状态管的动作键。面板顶栏的同步组（⇣↓↷↑）与卡片那排按钮都按这一份判断
       「这一格是同步动作吗」—— 卡片里原先写着 `id === 'fetch' || 'pull' || 'push'`
       第二份清单，加一个动作就得记得改两处。 */
    const SYNC_ACTION_KEYS = ['fetch', 'pull', 'push', 'rebase']
    const syncActionRunning = {}
    const syncActionSignal = createSignal(function () {
      /* 每次通知都回一个新对象（调用方按引用比较）：只删键的场合，回同一个对象
         会让 React 的 useSyncExternalStore 家族以为没变。 */
      return Object.assign({}, syncActionRunning)
    })
    /* 订阅「哪个同步动作在跑」的 hook：面板与卡片都调它，于是任一处的点击都会让
       另一处跟着变灰/转圈 —— 这正是「可用性判断一致」的那一半。 */
    const useSyncActionRunning = syncActionSignal.use

    function syncActionIsRunning(key) {
      return syncActionRunning[key] === true
    }

    function markSyncAction(key, on) {
      if (on === true) {
        if (syncActionRunning[key] === true) return
        syncActionRunning[key] = true
      } else {
        if (syncActionRunning[key] !== true) return
        delete syncActionRunning[key]
      }
      syncActionSignal.notify()
    }

    /* 一条链，两个入口共用：卡片发出的 pull 与面板发出的 fetch 排同一队。链本身
       不携带 reject（一次失败的 fetch 不许毒死后面排着的 pull），与面板原来那条
       panelBox.syncs 是完全同一套语义。 */
    let syncActionChain = Promise.resolve()

    /* 发起一个同步动作。返回这次动作的 promise（UI 可以不管它）；同一个 key 正在
       跑时返回 null —— 再点一次就是一次点击，不是第二条命令。 */
    function runSyncAction(key, go) {
      if (syncActionIsRunning(key) === true) return null
      markSyncAction(key, true)
      const next = syncActionChain.then(go, go)
      syncActionChain = next.then(
        function () { markSyncAction(key, false) },
        function () { markSyncAction(key, false) })
      return next
    }

    /* ── push 撞上「还没有上游」时的唯一一份决策 ──

       git 的原话（"The current branch X has no upstream branch" / "no upstream
       configured"）出现在失败文本里就是这件事。三种走法，两个入口共用：
         · 已经带过 setUpstream 了 → 不再自动补推（问过的那一次就是最后一次），
           只立「需要上游」的横幅；
         · 设置里「自动设上游」关着 → 同上；
         · 开着、且猜得出该绑谁（guessPushRemote：origin 优先 → 唯一远端 → 都不
           满足就不猜）→ 带 setUpstream 补推一次。
       猜不出来时不补推：多远端而无 origin 的仓库里，瞎猜会把上游绑到读者没挑过的
       远端（ctxPush 同一条规矩）。 */
    function pushRetryPlanOf(spec) {
      const input = spec == null ? {} : spec
      const message = text(input.message)
      const noUpstream = message.toLowerCase().indexOf('upstream') >= 0
      if (noUpstream !== true) return { retry: false, needsUpstream: false, payload: null, why: '' }
      const already = input.alreadySetUpstream === true
      if (already === true) {
        return { retry: false, needsUpstream: true, payload: null, why: '刚刚就是在设上游，不再自动重试' }
      }
      if (input.pushSetUpstream !== true) {
        return { retry: false, needsUpstream: true, payload: null, why: '设置里没开「自动设上游」' }
      }
      const remote = guessPushRemote(input.refs)
      const branch = text(input.currentName)
      if (remote.length === 0) {
        return { retry: false, needsUpstream: true, payload: null, why: '仓库有多个远端且没有 origin —— 猜不出该绑哪个' }
      }
      if (branch.length === 0) {
        return { retry: false, needsUpstream: true, payload: null, why: '当前没有分支名（游离 HEAD）' }
      }
      return { retry: true, needsUpstream: false, payload: { setUpstream: true, remote: remote, branch: branch }, why: '' }
    }

    /* ── pull 的「先绑上游还是直接拉」唯一一份决策 ──

       规则（与 80-panel.js 原先的 decidePull 一字不差，只是搬到这里让卡片也能用）：
         · 已经指定了 setUpstream（选择层挑完那条）→ 照发的就是它，不再判断；
         · 上游已知且非空 → 直接 pull；
         · 上游未知（面板首帧 / work 没读出来）→ 直接 pull，别在旧数据上猜；
         · refs 还没读到 → 先去读一次（read-refs），读完再进来判断；
         · 游离 HEAD（refs.current 空）或分支还没出生 → 直接 pull，git 自己会拒绝；
         · refs 里有同名远端分支 → 带上 setUpstream 一次跑完（绑 + 拉）；
         · 没有同名 → pick：让各自的 UI 打开远端分支选择（面板是覆盖层，卡片是卡片
           里就地换成列表）—— 那是两种界面形状，不是一个动作的两种实现。 */
    function pullPlanOf(spec) {
      const input = spec == null ? {} : spec
      const payload = input.payload == null ? null : input.payload
      if (payload != null && payload.setUpstream != null) return { kind: 'apply', payload: payload }
      if (input.hasUpstream === true) return { kind: 'apply', payload: payload }
      if (input.workKnown !== true) return { kind: 'apply', payload: payload }
      const refs = input.refs
      if (refs == null || refs.ok !== true) return { kind: 'read-refs', payload: payload }
      const current = Array.isArray(refs.current) && refs.current.length > 0 ? text(refs.current[0]) : ''
      if (current.length === 0) return { kind: 'apply', payload: payload }
      const local = Array.isArray(refs.local) ? refs.local : []
      let born = false
      for (let i = 0; i < local.length; i += 1) {
        if (text(local[i].data) === current) { born = true; break }
      }
      if (born !== true) return { kind: 'apply', payload: payload }
      const match = upstreamMatchInRefs(refs, current)
      if (match != null) {
        return { kind: 'apply', payload: Object.assign({}, payload == null ? {} : payload, { setUpstream: match }), match: match }
      }
      return { kind: 'pick', currentName: current, payload: payload }
    }

    /* ── 推送失败之后能不能自愈：一份判定，面板 / 弹窗卡片 / 对话框芯片共用 ──

       输入只有三样：git 的报错文本、项目级补救方式（'merge' | 'rebase'）、
       这一次是不是已经补救过了。输出四种：'retry-pull' / 'setup-upstream' /
       'none' / 'already-remedied'。判定只认**报错里 git 自己说的话**，不认退出码
       （git 的非快进拒绝也是非零退出，和其他失败混在一起）。

       判定次序（与 PRD 第 7 节的骨架一致，另按第 3、12 节的「钩子/认证/权限/网络
       一律不重试」补了一道前置）：
         ① 已经补救过 → 不再补救（防循环，推 → 拉 → 推就到头）；
         ② 没有上游 → setup-upstream，交给既有的 pushRetryPlanOf（不在这里重写
            「猜哪个远端」）；
         ③ 「远端有你没有的提交」的强信号 → retry-pull，带上补救方式；
         ④ 认证 / 权限 / 钩子 / 网络 → none。这一道必须在 ⑤ 之前：git 对**每一种**
            推送失败都会补一句 "error: failed to push some refs to …"，拿它当依据的
            话，一个 pre-receive 钩子拒收也会被当成「拉一下就能过」，白跑一趟拉取；
         ⑤ 弱信号（只有 "failed to push some refs"，没有上面的强信号）→ 仍按
            retry-pull 处理：它是骨架里列出的判定依据，单独出现时多半就是被拒。 */
    function remedyPlanOf(spec) {
      const said = text(spec != null ? spec.message : '').toLowerCase()
      if (spec != null && spec.alreadyRemedied === true) return { kind: 'already-remedied' }
      /* 没有上游：交给既有 pushRetryPlanOf，不在这里重写「猜哪个远端」。 */
      if (said.indexOf('upstream') >= 0 && (said.indexOf('no upstream') >= 0
        || said.indexOf('has no upstream') >= 0 || said.indexOf('set-upstream') >= 0)) {
        return { kind: 'setup-upstream' }
      }
      /* 非快进 / 被拒 / 远端更新：这几种都是「远端有你没有的提交」，拉一次就有机会推上去。 */
      const rejected = said.indexOf('non-fast-forward') >= 0 || said.indexOf('fetch first') >= 0
        || said.indexOf('[rejected]') >= 0 || said.indexOf('updates were rejected') >= 0
        || said.indexOf('remote contains work') >= 0
      if (rejected === true) {
        return { kind: 'retry-pull', mode: spec != null && spec.mode === 'rebase' ? 'rebase' : 'merge' }
      }
      /* 不可自愈的那几类：git 的原话各有一种说法，任何一种出现都说明「再拉一次也
         过不去」—— 认证（Authentication failed / could not read from remote）、
         权限（Permission denied / permission to … denied / access denied）、钩子
         （pre-receive hook declined / hook declined）、网络（Could not resolve
         host / Connection timed out / Connection refused / Network is unreachable /
         unable to access / RPC failed）。 */
      const fatal = ['authentication failed', 'could not read from remote', 'permission denied',
        'permission to', 'access denied', 'not have permission', 'hook declined',
        'could not resolve host', 'connection timed out', 'connection refused',
        'network is unreachable', 'unable to access', 'rpc failed', 'remote end hung up']
      for (let i = 0; i < fatal.length; i += 1) {
        if (said.indexOf(fatal[i]) >= 0) return { kind: 'none' }
      }
      /* 弱信号：git 给每次推送失败都补的那一句。走到这里说明上面两类都没命中，
         它就是骨架里列出的那一格依据。 */
      if (said.indexOf('failed to push some refs') >= 0) {
        return { kind: 'retry-pull', mode: spec != null && spec.mode === 'rebase' ? 'rebase' : 'merge' }
      }
      return { kind: 'none' }
    }

    /* ── 补救成功/失败各说哪一句（三处共用，不现场编文案）──

       补救成功：把「远端有你没有的提交」这件事与用了哪种拉取都说出来 —— 读者按的
       是一颗「推送」键，结果却跑了一条拉取，这句话就是那条命令的交代。 */
    function syncRemedyDoneNote(mode) {
      const pulled = mode === 'rebase' ? '变基拉取（git pull --rebase）' : '合并拉取（git pull）'
      return '推送被远端拒绝（远端有你没有的提交），已' + pulled + '后重新推送成功'
    }

    /* 不可自愈的那一句：git 的原话照旧，后面注明这次一次自动动作都没做。
       没有原话 = 这次根本没拿到 git 的输出（RPC 断了、浏览器到宿主那段 Failed to
       fetch，git 压根没被拉起），兜底句后面补一句把这件事说破 —— 读者才分得清
       「git 拒绝了我」和「命令没发出去」。拿到原话时次序不变：原话永远排第一。 */
    function syncRemedyNoneNote(message) {
      const said = text(message).replace(/\s+$/, '')
      if (said.length === 0) {
        return '推送失败（没有做任何自动补救）'
          + ' —— 没拿到 git 的输出：这次请求本身就没到宿主'
      }
      return said + '（没有做任何自动补救）'
    }

    /* 拉取那一步没成：拉取的原话照旧，注明这次没有再次推送。 */
    function syncRemedyPullFailNote(message) {
      const said = text(message).replace(/\s+$/, '')
      return (said.length > 0 ? said : '拉取失败') + '（这次没有再次推送）'
    }

    /* ── 项目级补救方式（一仓一份，存在插件配置 syncRemedy 里）──

       repoRemedyOf 是**此刻生效**的那一种：这个仓库选过就按它，没选过跟随全局
       pullRebase。面板的 ↑、右键子菜单的勾、配置页那三选一说的都是这一份 ——
       两处读写同一个键，配置页勾完右键里立刻就是同一个答案。 */
    function repoRemedyOf(repo) {
      const key = text(repo)
      const map = pluginConfig.syncRemedy != null && typeof pluginConfig.syncRemedy === 'object'
        && !Array.isArray(pluginConfig.syncRemedy) ? pluginConfig.syncRemedy : {}
      const stored = key.length > 0 ? map[key] : undefined
      if (stored === 'merge' || stored === 'rebase') return stored
      return pluginConfig.pullRebase === true ? 'rebase' : 'merge'
    }

    /* 这个仓库**自己选的**那一种：'' = 没选过（跟随全局）。配置页那三个单选与右键
       子菜单的勾靠它区分「选了合并」与「跟随全局（现在恰好是合并）」。 */
    function repoRemedyChoiceOf(repo) {
      const key = text(repo)
      if (key.length === 0) return ''
      const map = pluginConfig.syncRemedy != null && typeof pluginConfig.syncRemedy === 'object'
        && !Array.isArray(pluginConfig.syncRemedy) ? pluginConfig.syncRemedy : {}
      const stored = map[key]
      return stored === 'merge' || stored === 'rebase' ? stored : ''
    }

    /* 改一个仓库的补救方式：'merge' / 'rebase' 写进 syncRemedy[repo]；'' （跟随全局）
       = 把这个键删掉（配置里没有这一格 = 跟随全局，与 drafts 的清空同一条落法）。
       整份配置一次保存走 savePluginConfig（400ms 防抖、写 dsh-git-idea.json），
       与配置页其余项同一条路；返回写进去的那一格，调用点据此说成功条。 */
    function setRepoRemedy(repo, mode) {
      const key = text(repo)
      if (key.length === 0) return ''
      const next = Object.assign({}, pluginConfig.syncRemedy != null && typeof pluginConfig.syncRemedy === 'object'
        && !Array.isArray(pluginConfig.syncRemedy) ? pluginConfig.syncRemedy : {})
      const clean = mode === 'merge' || mode === 'rebase' ? mode : ''
      if (clean.length === 0) delete next[key]
      else next[key] = clean
      savePluginConfig(Object.assign({}, pluginConfig, { syncRemedy: next }))
      return clean
    }

    /* 补救方式的人话名（成功条、右键菜单子项、配置页那三选一共用一份）。 */
    function remedyLabelOf(mode) {
      return mode === 'rebase' ? '变基拉取' : '合并拉取'
    }

    /* 补救里那一步拉取的请求体（面板 ↑ / 弹窗卡片 ↑ / 对话框芯片 ⇅ 三处共用一份）：
       **仓库自己选的那一档**译成宿主认得的实参 ——
         · 'merge'  → { merge: true }    宿主一律 ['pull', '--no-rebase']（合并档自己把
                                       git 2.27 起「分叉要明说怎么合」的歧义定死；裸 pull
                                       在分叉分支上会被 git 以 128 拒绝），全局 pullRebase
                                       开着也不许把读者明说的合并改写成变基（80-rpc.js 的 git/pull）；
         · 'rebase' → { rebase: true }   与顶栏 ↷ 同一个实参；
         · ''（跟随全局）→ null          一个字节都不带，让宿主的 pullRebase 说了算 ——
                                       行为与从前完全一致。
       注意这里读的是 repoRemedyChoiceOf（**自己选的**）而不是 repoRemedyOf（此刻生效
       的）：后者把「跟随全局恰好是合并」也报成 merge，照它发 merge:true 就等于替读者
       把全局那一档钉死了 —— 全局以后一改，这一档却再也跟不上。 */
    function remedyPullPayloadOf(repo) {
      const choice = repoRemedyChoiceOf(repo)
      if (choice === 'merge') return { merge: true }
      if (choice === 'rebase') return { rebase: true }
      return null
    }
