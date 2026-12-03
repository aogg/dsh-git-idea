    /* ── 「选择目录」弹窗（仓库树标题行右键在用）──

       仓库树折叠标题行右键的「添加仓库…」与「添加排除目录…」都要先挑一个目录。
       本组件就是那个挑选器：当前路径 + 「返回上级」+ 一层子目录清单 + 「选择此目录」。

       交互照 dsh-ssh-workspace 插件的「选择本地目录」那一套（它是同类问题的既有答案，
       照抄不是为了省事，是为了两个插件里挑目录的手感一致）：
         · 点一行子目录 = 进入它（不关闭、不确认）；
         · 「返回上级」在根目录置灰（`parent === null` 由 Host 算，不在这里切字符串 ——
           Windows 远端会话的 `D:/…` 切出来不是路径）；
         · 三种占位态各说各的：加载中… / 空目录 / 无法加载目录：<原因>；
         · 底部「取消」与「选择此目录」；Esc 与点外面都关（不穿透），Enter 确认。

       关闭不穿透（useOutsideDismiss 的 consume）：这是**贴着右键光标**弹出的浮层，
       点外面那一下若穿透下去，落点常常是底下那一行仓库 —— 仓库行单击 = 切生效仓库 +
       整树重读（慢盘 8~10 秒）。与仓库树右键菜单同一套理由、同一个开关。

       坐标：position:fixed 的视口坐标，但面板根在宽度记忆过时带着 transform —— 那
       时候 fixed 后代的包含块变成面板根，坐标要换成「相对面板」的那一套。换算借
       25-worktree.js 的 wtMenuPos（80-panel.js 的 ctxMenuPos 同一套换法），再按视口
       尺寸钳一把（弹窗比菜单大得多，右下角打开时不做这一步会有一半在屏幕外）。量不到
       视口（测试环境）就不钳：坐标照旧，别为探针抛错。

       为什么默认路径是「生效仓库 → 会话工作区」：这一栏管的是这个项目的仓库清单，
       打开就该落在项目里。生效仓库通常就是工作区本身（或工作区里那个主仓库），
       于是第一屏看到的就是项目的直接子目录 —— 要添加的嵌套仓库、要排除的依赖目录
       都在那里，而不是读者的家目录。ssh:// 会话里这两条都是 ssh:// 拼法，Host 那边
       认（git/fs-dirs 的说明写了「本机」= 这条会话的命令跑在哪台机器上）。 */

    /* 弹窗位置：贴光标 + 钳进视口。尺寸与 46-css.js 的 .dsh-git-dirpick 一致（380×
       大约 420 的高度上限）；钳的边距 8px 与 ContextMenu 的视口钳法同一档。 */
    function dirPickerPos(x, y) {
      const base = wtMenuPos(x, y)
      const view = typeof window !== 'undefined' && window != null ? window : null
      const maxW = view != null && typeof view.innerWidth === 'number' && view.innerWidth > 0 ? view.innerWidth : 0
      const maxH = view != null && typeof view.innerHeight === 'number' && view.innerHeight > 0 ? view.innerHeight : 0
      let left = base.left
      let top = base.top
      if (maxW > 0 && left + 380 > maxW - 8) left = maxW - 380 - 8
      if (maxH > 0 && top + 420 > maxH - 8) top = maxH - 420 - 8
      if (left < 8) left = 8
      if (top < 8) top = 8
      return { left: left, top: top }
    }

    /* ── 路径拆段（顶栏面包屑）──

       把 git/fs-dirs 回的 path（存储拼法）拆成「从最外层到当前层」的累积段，每段
       带自己的 path —— 点第 k 段就是 load(第 k 段的 path)，也就是跳到那一层：

         POSIX    /a/b           → / · a · b
         Windows  D:/a/b         → D:/ · a · b
         ssh      ssh://alias/a/b → ssh://alias · a · b

       ssh 的主机段算最外层的一层，它的 path 是 `ssh://alias/`（Host 的 remotePartsOf
       只认带斜杠的拼法，少这一条就列不出目录）；没有后续路径时只有主机这一段。
       Windows 远端的拼法是 `ssh://alias/D:/a`，主机段之下多一层盘符段 —— 盘符不是
       `ssh://alias/` 那一层（一个是远端 POSIX 根，一个是远端盘符根）。

       末尾斜杠归一化（/a/b/ 与 /a/b 同一串；D:/ 自己不算多余斜杠）；反斜杠按斜杠
       认（存储拼法一般都是 /，这里只是不让 Windows 手写路径整条点不动）。不折
       `..` / `.`（Host 回的 path 是扫描脚本产出的规范拼法；手改配置塞进来的异常串
       在这里只画字面段，不猜语义），也不特别认 UNC。空串、非绝对路径答空数组 ——
       调用方据此退回原来那条整串文本，不画一串点不动的假段。 */
    function dirCrumbAbsolute(absolute) {
      const value = String(absolute == null ? '' : absolute).replace(/\\/g, '/')
      const drive = /^([A-Za-z]:)\//.exec(value)
      if (drive !== null) {
        const base = drive[1] + '/'
        const out = [{ label: base, path: base }]
        const parts = value.slice(drive[1].length).replace(/^\/+/, '').split('/')
        let at = base
        for (let i = 0; i < parts.length; i += 1) {
          const part = parts[i]
          if (part.length === 0) continue
          at = at.charAt(at.length - 1) === '/' ? at + part : at + '/' + part
          out.push({ label: part, path: at })
        }
        return out
      }
      if (value.charAt(0) !== '/') return []
      const parts = value.split('/')
      const out = [{ label: '/', path: '/' }]
      let at = ''
      for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i]
        if (part.length === 0) continue
        at += '/' + part
        out.push({ label: part, path: at })
      }
      return out
    }

    function dirCrumbSegments(path) {
      const raw = String(path == null ? '' : path).trim().replace(/\\/g, '/')
      if (raw.length === 0) return []
      const ssh = /^ssh:\/\/([^/]+)(\/.*)?$/.exec(raw)
      if (ssh === null) return dirCrumbAbsolute(raw)
      const alias = ssh[1]
      const host = { label: 'ssh://' + alias, path: 'ssh://' + alias + '/' }
      const remote = ssh[2] === undefined ? '/' : ssh[2]
      if (remote.replace(/\/+$/, '').length === 0) return [host]
      /* Windows 远端：存储拼法 ssh://alias/D:/a，盘符段挂在主机段下面。 */
      if (/^\/[A-Za-z]:\//.test(remote)) {
        const inner = dirCrumbAbsolute(remote.slice(1))
        const out = [host]
        for (let i = 0; i < inner.length; i += 1) {
          out.push({ label: inner[i].label, path: 'ssh://' + alias + '/' + inner[i].path })
        }
        return out
      }
      const inner = dirCrumbAbsolute(remote)
      const out = [host]
      for (let i = 0; i < inner.length; i += 1) {
        /* 远端 POSIX 根与主机段是同一层，别画两遍。 */
        if (inner[i].path === '/') continue
        out.push({ label: inner[i].label, path: 'ssh://' + alias + inner[i].path })
      }
      return out
    }

    /* props:
         sessionId  会话 id（git/fs-dirs 要它来解析工作区与沙箱策略）
         start      打开时先列的目录（生效仓库 → 会话工作区，见上面的说明）
         purpose    用途小字（「添加仓库」/「添加排除目录」各说一句）
         busy       调用方正在执行上一个动作 → 「选择此目录」一并禁用
         onPick(path) 点了「选择此目录」（调用方负责关掉本浮层）
         onClose()  Esc / 点外面 / 「取消」
       x / y 是那次右键（或点击）的光标坐标，已由调用方换算好视口坐标。 */
    function DirPicker(props) {
      const [box] = React.useState(function () { return { node: null } })
      const sessionId = text(props.sessionId)
      const [path, setPath] = React.useState(text(props.start))
      const [parent, setParent] = React.useState(null)
      const [entries, setEntries] = React.useState([])
      const [loading, setLoading] = React.useState(true)
      const [said, setSaid] = React.useState('')
      /* 在飞请求的序号：连点几个目录时，回来的旧答复不许盖掉新的那一份（读答复是
         异步的，用户点得比它快是常态）。盒子而非 useRef —— 迷你 React 没有 useRef，
         与各组件里的 [box] 同一套做法。 */
      const [seqBox] = React.useState(function () { return { n: 0 } })
      /* 面包屑容器：路径一变就横向滚到最右（当前层总在最后一格）。量不到 DOM
         （测试环境的 ref 不派发）就什么都不做。 */
      const [crumbBox] = React.useState(function () { return { node: null } })

      useOutsideDismiss(true, function () { props.onClose() }, [box], { consume: true })

      const load = function (target) {
        seqBox.n += 1
        const mine = seqBox.n
        setLoading(true)
        setSaid('')
        const request = { sessionId: sessionId }
        if (target != null && String(target).length > 0) request.path = String(target)
        callHost('git/fs-dirs', request).then(function (reply) {
          if (mine !== seqBox.n) return
          if (reply == null || reply.ok !== true) {
            /* Host 的 error 已经是中文句子（不存在 / 不是目录 / 没权限），原文照抄在
               「无法加载目录：」后面 —— 折第二遍话只会把准确的原因折没。 */
            setLoading(false)
            setSaid(text(reply != null && reply.error != null ? reply.error : '') || '这个目录读不出来')
            return
          }
          const list = []
          const rows = Array.isArray(reply.entries) ? reply.entries : []
          for (let i = 0; i < rows.length; i += 1) {
            const one = rows[i]
            if (one == null) continue
            const name = text(one.name)
            const at = text(one.path)
            if (name.length === 0 || at.length === 0) continue
            list.push({ name: name, path: at })
          }
          setPath(text(reply.path))
          setParent(reply.parent === null || reply.parent === undefined ? null : text(reply.parent))
          setEntries(list)
          setLoading(false)
        }, function (failure) {
          if (mine !== seqBox.n) return
          setLoading(false)
          /* 运输层失败（Host 根本没答复）没有中文原因可抄，这里把要列的那个路径点出来
             —— 光一句「Host 没答复」读者不知道是哪一格出的问题。 */
          setSaid('读 ' + (String(target == null ? '' : target) || '当前目录') + ' 失败：' + failureText(failure))
        })
      }

      /* 打开即列一层。deps 空数组 = 只在挂载时跑一次（重新打开是一次新挂载，见
         RepoSwitcher 里那个 null ↔ 对象的开合）。 */
      React.useEffect(function () { load(String(props.start)) }, [])

      /* 换了一层就把面包屑滚到最右：段一多，最左边几段先占满横向可视区，而「你在
         哪」是最后一格。scrollWidth 只有真 DOM 有，量不到就算了。 */
      React.useEffect(function () {
        const node = crumbBox.node
        if (node == null) return
        if (typeof node.scrollWidth !== 'number' || typeof node.scrollLeft !== 'number') return
        if (node.scrollWidth > 0) node.scrollLeft = node.scrollWidth
      }, [path])

      const confirm = function () {
        if (props.busy === true || loading === true || said.length > 0) return
        if (path.length === 0) return
        props.onPick(path)
      }

      const listRows = []
      if (loading === true) {
        listRows.push(h('div', { key: 'loading', className: 'dsh-git-dirpick-empty' }, '加载中…'))
      } else if (said.length > 0) {
        listRows.push(h('div', { key: 'err', className: 'dsh-git-dirpick-err' }, '无法加载目录：' + said))
      } else if (entries.length === 0) {
        listRows.push(h('div', { key: 'empty', className: 'dsh-git-dirpick-empty' }, '空目录'))
      } else {
        for (let i = 0; i < entries.length; i += 1) {
          const one = entries[i]
          listRows.push(h('button', {
            key: 'e:' + one.path,
            type: 'button',
            className: 'dsh-git-dirpick-entry',
            title: one.path + '\n点一下进入这个目录',
            disabled: loading === true,
            onClick: function () { load(one.path) },
          },
            h('span', { key: 'i', className: 'dsh-git-dirpick-entry-ico' }, h(Icon, { name: 'folder', size: 11 })),
            h('span', { key: 'n', className: 'dsh-git-dirpick-entry-name' }, one.name)))
        }
      }

      /* 顶栏面包屑：一段一个按钮，点哪段跳哪段；当前层是「你现在在哪」，置灰不可点。
         拆不出段（空路径 / 不认识的拼法）就退回原来那一整串不可点的文本 —— 直接作为
         顶栏的子节点，不再套一层带边框的容器（否则旧样式外面多出一道双层边框）。 */
      const crumbRows = []
      const crumbs = dirCrumbSegments(path)
      if (crumbs.length > 0) {
        for (let i = 0; i < crumbs.length; i += 1) {
          const one = crumbs[i]
          const here = i === crumbs.length - 1
          if (i > 0) {
            crumbRows.push(h('span', {
              key: 's:' + String(i), className: 'dsh-git-dirpick-sep', 'aria-hidden': 'true',
            }, '›'))
          }
          crumbRows.push(h('button', {
            key: 'c:' + one.path,
            type: 'button',
            className: here ? 'dsh-git-dirpick-crumb dsh-git-dirpick-crumb-on' : 'dsh-git-dirpick-crumb',
            title: here ? '当前目录：' + one.path : '跳到这一层：' + one.path,
            'aria-current': here ? 'true' : undefined,
            /* 加载中也置灰：防止连点把在飞请求叠起来（与「返回上级」「子目录行」同一档）。
               当前层的外观由 -on 类决定，不靠 disabled 的样式 —— 加载时所有段都 disabled，
               只靠 disabled 上色的话那一刻会分不清「你在哪」。 */
            disabled: here || loading === true,
            onClick: function () { if (here === true) return; load(one.path) },
          }, one.label))
        }
      }
      const pathNode = crumbs.length === 0
        ? h('span', {
          key: 'p', className: 'dsh-git-dirpick-path', title: path,
        }, path.length > 0 ? path : '…')
        : h('div', {
          key: 'p', className: 'dsh-git-dirpick-crumbs',
          title: path,
          ref: function (node) { crumbBox.node = node },
        }, crumbRows)

      const pos = dirPickerPos(props.x, props.y)
      return h('div', {
        className: 'dsh-git-dirpick',
        ref: function (node) { box.node = node },
        style: { left: String(pos.left) + 'px', top: String(pos.top) + 'px' },
      },
        h('div', { key: 'head', className: 'dsh-git-dirpick-head' }, '选择目录'),
        props.purpose != null && text(props.purpose).length > 0
          ? h('div', { key: 'why', className: 'dsh-git-dirpick-purpose' }, text(props.purpose))
          : null,
        h('div', { key: 'bar', className: 'dsh-git-dirpick-bar' },
          h('button', {
            key: 'up', type: 'button', className: 'dsh-git-btn dsh-git-dirpick-up',
            /* 根目录（Host 答 parent:null）置灰：没有上一级可去。 */
            title: parent === null ? '已经是最上一级了' : '返回上级目录：' + parent,
            disabled: parent === null || loading === true,
            onClick: function () { if (parent !== null) load(parent) },
          }, '返回上级'),
          pathNode),
        h('div', { key: 'list', className: 'dsh-git-dirpick-list' }, listRows),
        h('div', { key: 'actions', className: 'dsh-git-dirpick-actions' },
          h('button', {
            key: 'no', type: 'button', className: 'dsh-git-btn',
            title: '关掉这个浮层，什么都不做（Esc 同一件事）',
            onClick: function () { props.onClose() },
          }, '取消'),
          h('button', {
            key: 'ok', type: 'button', className: 'dsh-git-btn dsh-git-primary dsh-git-dirpick-pick',
            /* 聚焦在这一颗上：Enter 因此落在它身上（下面的 onKeyDown 与浏览器对
               button 的原生回车各算一次，两条都通到 confirm）。 */
            autoFocus: true,
            title: path.length > 0 ? '选择这个目录：' + path : '选择当前目录',
            disabled: props.busy === true || loading === true || said.length > 0 || path.length === 0,
            onClick: confirm,
            onKeyDown: function (event) {
              if (event == null || event.key !== 'Enter') return
              if (typeof event.preventDefault === 'function') event.preventDefault()
              confirm()
            },
          }, '选择此目录')))
    }
