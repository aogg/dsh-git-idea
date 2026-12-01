    /* ── 复制：提交详情里那两处（文件树一批路径 / 提交信息一段文本）──

       「文件树复制」要的是**仓库绝对路径**，一行一个。git 给的永远是仓库内的相对
       路径（分隔符 '/'），仓库根是另一份东西（面板当前在看的生效仓库，props.repoPath）。
       拼接只有一条规矩：按仓库路径自己的分隔符接，不猜平台 —— POSIX 的 /code/x 接成
       /code/x/a/b.js，Windows 的 D:\code\x 或 D:/code/x 接成 D:\code\x\a\b.js。文件
       路径本身一个字节都不动（不转分隔符、不改大小写、不做编码），因为那是 git 的原话。

       仓库路径为空（历史详情理论上一定有仓库，但别的调用方复用这个组件时不一定）时
       退化成相对路径：宁可少一半信息，也不要拼出一条假绝对路径 —— 按钮的 title 会把
       这件事说出来。 */
    function repoPathSeparator(repoPath) {
      return text(repoPath).indexOf('\\') >= 0 ? '\\' : '/'
    }

    /* 仓库根 + 一个 git 相对路径 = 绝对路径。只有分隔符的仓库根（POSIX 的 '/'）自己
       就是那一层，不再补一个，否则 '//a/b.js' 这种三条斜杠会跑到剪贴板里。 */
    function absoluteRepoPath(repoPath, filePath) {
      const file = text(filePath)
      if (file.length === 0) return ''
      const repo = text(repoPath)
      if (repo.length === 0) return file
      const sep = repoPathSeparator(repo)
      if (repo.replace(/[\\/]/g, '').length === 0) return repo.slice(-1) === sep ? repo + file : repo + sep + file
      return repo.replace(/[\\/]+$/, '') + sep + file
    }

    /* 复制文本的行清单：一个文件一行，顺序就是传进来的顺序（调用方给的是文件树的
       展示顺序），同一条路径只出现一次。空路径跳过（git 偶尔给空/缺字段的条目）。 */
    function absolutePathLines(repoPath, files) {
      const list = Array.isArray(files) ? files : []
      const seen = {}
      const out = []
      for (let i = 0; i < list.length; i += 1) {
        const one = text(list[i])
        if (one.length === 0 || seen[one] === true) continue
        seen[one] = true
        out.push(absoluteRepoPath(repoPath, one))
      }
      return out
    }

    /* 提交信息的复制文本 = 详情框里显示的那段（标题 + 空行 + 正文，末尾空行去掉）：
       屏幕上看到什么就复制什么，不再另算一份。 */
    function fullCommitMessage(detail) {
      if (detail == null) return ''
      const body = text(detail.body)
      return (text(detail.subject) + (body.length > 0 ? '\n\n' + body : '')).replace(/\n+$/, '')
    }

    /* 整棵文件树的文件路径，顺序就是**文件树的展示顺序**（同级目录按名字排、目录段
       先于同级的文件，同 flattenTree 的走法）—— 但完全不管折叠：要复制的是「这个
       文件树下的全部改动文件」，折起来只是画法，不该让复制的内容变少。目录条目
       （git 把未跟踪目录折叠成一条 `name/`，data.dir）不是文件，不进来。 */
    function treeFilePaths(node) {
      const out = []
      if (node == null || typeof node !== 'object') return out
      const children = node.children != null && typeof node.children === 'object' ? node.children : {}
      const keys = Object.keys(children).sort()
      for (let i = 0; i < keys.length; i += 1) {
        const sub = treeFilePaths(children[keys[i]])
        for (let k = 0; k < sub.length; k += 1) out.push(sub[k])
      }
      const leaves = Array.isArray(node.leaves) ? node.leaves : []
      for (let i = 0; i < leaves.length; i += 1) {
        const leaf = leaves[i]
        if (leaf == null || leaf.data == null || leaf.dir === true) continue
        const path = text(leaf.data.path)
        if (path.length > 0) out.push(path)
      }
      return out
    }

    /* ── 「复制」小件：两处共用同一个按钮 ──

       按钮只有一句话，反馈也只有一句话：复制成功在按钮右边说「已复制」，1.8 秒后自己
       收回去（切成另一条提交时也收回，上一份结果不再属于屏幕上任何东西）；失败走
       copyTextToClipboard 的 onFailed，那句话说的是下一步（浏览器不给写剪贴板时，
       人还能手动选中文本）。value 为空（没有文件 / 没有提交信息）时按钮禁用，title
       里说清为什么 —— 一个按下去什么都不会发生的按钮，比一个置灰的按钮更让人困惑。 */
    const COPY_NOTE_MS = 1800

    function CopyButton(props) {
      const [note, setNote] = React.useState(null)
      const [clock] = React.useState(function () { return { id: null } })
      const stopClock = function () {
        if (clock.id != null) { clearTimeout(clock.id); clock.id = null }
      }
      React.useEffect(function () { return stopClock }, [])
      const value = typeof props.value === 'string' ? props.value : ''
      const disabled = props.disabled === true || value.length === 0
      /* 复制对象换了（切提交、切选区）：上一条「已复制」不再说的是屏上这东西。 */
      React.useEffect(function () { stopClock(); setNote(null) }, [value])
      const flash = function (ok) {
        stopClock()
        const failText = text(props.failText)
        setNote({
          ok: ok === true,
          text: ok === true ? '已复制' : (failText.length > 0 ? failText : '复制失败：浏览器拒绝了剪贴板'),
        })
        clock.id = setTimeout(function () { clock.id = null; setNote(null) }, COPY_NOTE_MS)
      }
      const click = function (event) {
        if (event != null && typeof event.stopPropagation === 'function') event.stopPropagation()
        if (disabled === true) return
        copyTextToClipboard(value, function () { flash(true) }, function () { flash(false) })
      }
      return h('span', { className: 'dsh-git-copywrap' },
        h('button', {
          type: 'button',
          className: 'dsh-git-btn dsh-git-copybtn',
          disabled: disabled,
          title: disabled === true ? text(props.offTitle) : text(props.title),
          onClick: click,
        }, text(props.label)),
        note == null ? null : h('span', {
          className: 'dsh-git-copynote' + (note.ok === true ? '' : ' dsh-git-copynote-fail'),
        }, note.text))
    }

    function CommitDetail(props) {
      const detail = props.detail
      /* IDEA's empty right pane: the hint in the middle, and the state of the
         selection along the bottom. */
      if (detail == null) {
        return h('div', { className: 'dsh-git-detail dsh-git-detail-empty' },
          h('div', { key: 'w', className: 'dsh-git-dim' }, '选择一个提交'),
          h('div', { key: 'f', className: 'dsh-git-detail-foot dsh-git-dim' }, '未选择提交'))
      }
      if (detail.ok !== true) return h('div', { className: 'dsh-git-detail dsh-git-error' }, '无法读取提交详情')

      const entries = []
      for (let i = 0; i < detail.files.length; i += 1) {
        const path = text(detail.files[i].path)
        if (path.length === 0) continue
        entries.push({ segments: path.split('/'), data: detail.files[i] })
      }
      const tree = buildTree(entries)
      /* 末位 false：文件树不压扁，每个目录段独立一行（见 42-tree.js flattenTree）。 */
      const flat = flattenTree(tree, 0, '@files', props.collapsed, [], '@files', false)
      /* 右键挂点（61-filemenu.js 的菜单）：面板接了 onFileContext 才挂 —— 目录行经
         treeDirRow 的 props.onContext，叶子行直接带 onContextMenu。target 的 rev 是
         这条提交本身，仓库为空 = 生效仓库（详情栏只显示生效仓库的历史）。 */
      const ctxOf = typeof props.onFileContext === 'function'
        ? function (path, extra) {
            return function (event) {
              props.onFileContext(fileMenuTarget('commit', text(detail.hash), '', path, extra), event)
            }
          }
        : null
      const dirHandle = ctxOf === null ? props : Object.assign({}, props, {
        onContext: function (node, event) { ctxOf(node.path, { dir: true })(event) },
      })
      const fileRows = []
      for (let i = 0; i < flat.length; i += 1) {
        const node = flat[i]
        if (node.kind === 'dir') {
          fileRows.push(treeDirRow(node, dirHandle, String(node.count) + ' 个文件'))
        } else {
          const file = node.data || {}
          fileRows.push(h('div', {
            className: 'dsh-git-trow' + (props.selectedKey === node.id ? ' dsh-git-trow-sel' : ''),
            key: node.id,
            style: { paddingLeft: (6 + node.depth * 12) + 'px' },
            title: text(file.path) + '（点开看差异）',
            onClick: function () {
              props.onSelect(node.id)
              if (typeof props.onOpenDiff === 'function') props.onOpenDiff(file)
            },
            onContextMenu: ctxOf === null ? undefined : ctxOf(text(file.path),
              { untracked: false, staged: false, conflict: false, from: text(file.from), raw: file }),
          },
            h('span', { className: 'dsh-git-tw' }),
            h('span', { className: 'dsh-git-st' + statusClass(file.status) }, statusLabel(file.status)),
            h('span', { className: 'dsh-git-tname' }, node.name)))
        }
      }

      const inBranches = detail.branches.length > 0 ? detail.branches.join('、') : '（没有分支引用此提交）'
      const fullMessage = fullCommitMessage(detail)
      /* 复制的那份路径清单走整棵树（treeFilePaths）而不是 flat：折叠着的目录，它里面
         的文件不在 flat 里，可要复制的是「这个文件树下的全部改动文件」—— 折叠只是
         画法，不该改变复制的内容。顺序仍是文件树的展示顺序。 */
      const copyPaths = absolutePathLines(props.repoPath, treeFilePaths(tree))
      const repoPath = text(props.repoPath)

      return h('div', { className: 'dsh-git-detail' },
        /* 标题行：左边是既有的「N 个文件」（字号与边距一个字没动），右边挂复制键。 */
        h('div', { key: 'head', className: 'dsh-git-group-head' },
          h('span', { key: 't', className: 'dsh-git-group-title' }, String(detail.files.length) + ' 个文件'),
          h(CopyButton, {
            key: 'copy',
            value: copyPaths.join('\n'),
            label: '复制路径',
            disabled: copyPaths.length === 0,
            offTitle: '这个提交没有改动文件，没有可复制的路径',
            title: repoPath.length === 0
              ? '复制 ' + String(copyPaths.length) + ' 个改动文件的路径（一行一个；拿不到仓库根，这里给的是仓库内相对路径）'
              : '复制 ' + String(copyPaths.length) + ' 个改动文件的绝对路径（一行一个）',
            failText: '复制失败：浏览器拒绝了剪贴板（可展开文件树手动选中路径）',
          })),
        fileRows,
        h('div', { key: 'info', className: 'dsh-git-info' },
          h('div', { key: 'hash', className: 'dsh-git-hash' }, detail.hash),
          h('div', { key: 'who', className: 'dsh-git-dim' }, detail.author + ' <' + detail.email + '>'),
          h('div', { key: 'when', className: 'dsh-git-dim' }, detail.date.replace('T', ' ').slice(0, 16)),
          h('div', { key: 'branches', className: 'dsh-git-dim' }, '所在分支：' + inBranches),
          /* 提交信息块的抬头：「提交信息」+ 复制键。按钮在正文上方的独立一行，
             不压在文本上；窄窗时整行跟着换行，正文宽度不受影响。 */
          h('div', { key: 'msghead', className: 'dsh-git-msghead' },
            h('span', { key: 'l', className: 'dsh-git-group-title' }, '提交信息'),
            h(CopyButton, {
              key: 'copy',
              value: fullMessage,
              label: '复制信息',
              disabled: fullMessage.length === 0,
              offTitle: '这个提交没有提交信息，没有可复制的文本',
              title: '复制提交信息（标题正文，与下面框里的文本一致）',
              failText: '复制失败：浏览器拒绝了剪贴板（可手动选中提交信息复制）',
            })),
          h('div', { key: 'msg', className: 'dsh-git-msg' }, fullMessage)))
    }

    /* ── 选区视图：多选且连续时，详情栏的「n 条提交合并视图」 ──

       IDEA 的多选提交可以合并看改动：详情栏不再是单提交的信息，而是 base..head
       这段的合计文件清单（标题把「合并视图」说在明处）。文件树的行构造与单提交
       详情共用同一套 buildTree/flattenTree/状态字母；点文件走 onOpenDiff —— 面板
       把它接成 base..head 的差异，返回箭头回到这里（差异视图的既有习惯）。

       退出有两手：右上角「退出合并视图」（清掉多选），或 Ctrl+点击把行逐条移出
       —— 视图跟着 multiSel 走，多选没了它自然让位。 */
    function RangeDetail(props) {
      const span = props.span
      const reply = props.reply
      const files = reply != null && reply.ok === true && Array.isArray(reply.files) ? reply.files : null
      const rows = []
      /* 合并视图的文件树复制（与单提交详情同一套规矩：仓库根 + 全部改动文件，一行
         一个）。树建不起来（还没有答复）时是空清单，按钮自然置灰。 */
      let copyPaths = []
      if (files !== null) {
        const entries = []
        for (let i = 0; i < files.length; i += 1) {
          const path = text(files[i].path)
          if (path.length === 0) continue
          entries.push({ segments: path.split('/'), data: files[i] })
        }
        const tree = buildTree(entries)
        /* 末位 false：文件树不压扁，每个目录段独立一行（与单提交详情同一条规矩）。 */
        const flat = flattenTree(tree, 0, '@files', props.collapsed, [], '@files', false)
        copyPaths = absolutePathLines(props.repoPath, treeFilePaths(tree))
        /* 右键挂点：rev 是 selSpan.head（整段最新一条）—— 与本地比较 / 从修订中
           获取都取这一版；拣选由面板对整份 multiSel 做（旧的先落）。 */
        const ctxOf = typeof props.onFileContext === 'function'
          ? function (path, extra) {
              return function (event) {
                props.onFileContext(fileMenuTarget('range', text(span.head), '', path, extra), event)
              }
            }
          : null
        const dirHandle = ctxOf === null ? props : Object.assign({}, props, {
          onContext: function (node, event) { ctxOf(node.path, { dir: true })(event) },
        })
        for (let i = 0; i < flat.length; i += 1) {
          const node = flat[i]
          if (node.kind === 'dir') {
            rows.push(treeDirRow(node, dirHandle, String(node.count) + ' 个文件'))
            continue
          }
          const file = node.data || {}
          rows.push(h('div', {
            className: 'dsh-git-trow' + (props.selectedKey === node.id ? ' dsh-git-trow-sel' : ''),
            key: node.id,
            style: { paddingLeft: (6 + node.depth * 12) + 'px' },
            title: text(file.path) + '（点开看这段的合计差异）',
            onClick: function () {
              props.onSelect(node.id)
              if (typeof props.onOpenDiff === 'function') props.onOpenDiff(file)
            },
            onContextMenu: ctxOf === null ? undefined : ctxOf(text(file.path),
              { untracked: false, staged: false, conflict: false, from: text(file.from), raw: file }),
          },
            h('span', { className: 'dsh-git-tw' }),
            h('span', { className: 'dsh-git-st' + statusClass(file.status) }, statusLabel(file.status)),
            h('span', { className: 'dsh-git-tname' }, node.name)))
        }
      }
      return h('div', { className: 'dsh-git-detail' },
        h('div', { className: 'dsh-git-rangehead' },
          h('span', { className: 'dsh-git-rangetitle' }, String(span.targets.length) + ' 条提交合并视图'),
          h('span', { className: 'dsh-git-dim' }, text(props.rangeLabel)),
          h('button', {
            type: 'button', className: 'dsh-git-btn',
            title: '退出合并视图（清掉多选，回到单提交详情）',
            onClick: function () { if (typeof props.onExit === 'function') props.onExit() },
          }, '退出合并视图')),
        files !== null
          ? [h('div', { key: 't', className: 'dsh-git-group-head' },
              h('span', { key: 'l', className: 'dsh-git-group-title' }, String(files.length) + ' 个文件（合计）'),
              h(CopyButton, {
                key: 'copy',
                value: copyPaths.join('\n'),
                label: '复制路径',
                disabled: copyPaths.length === 0,
                offTitle: '这段提交没有改动文件，没有可复制的路径',
                title: text(props.repoPath).length === 0
                  ? '复制 ' + String(copyPaths.length) + ' 个改动文件的路径（一行一个；拿不到仓库根，这里给的是仓库内相对路径）'
                  : '复制 ' + String(copyPaths.length) + ' 个改动文件的绝对路径（一行一个）',
                failText: '复制失败：浏览器拒绝了剪贴板（可展开文件树手动选中路径）',
              })), rows]
          : h('div', { className: 'dsh-git-dim', style: { padding: '6px' } },
              reply != null && reply.ok !== true
                ? (text(reply.stderr).length > 0 ? text(reply.stderr) : '读不到这段提交的合计改动')
                : '正在读取这段提交的合计改动…'),
        h('div', { className: 'dsh-git-info' },
          h('div', { className: 'dsh-git-dim' }, '从 ' + text(props.baseShort) + ' 到 ' + text(props.headShort)
            + ' 的合计改动（不含 ' + text(props.baseShort) + ' 本身）')))
    }

    /* ── one path, two shapes ──

       git's untracked list reaches this half as objects (`{path, code}`) most of
       the time — that is what the Host builds — but a bare string is still a
       legal entry, and `mergeChanges` has always accepted both. The two helpers
       that walk those lists did not: they read `entry.path` straight off, which
       is `undefined` on a string, so a pathspec answer could never drop a string
       entry from the snapshot on screen. The row stayed there *beside* the staged
       file it had just become (measured: ticking an untracked directory left its
       collapsed row in 未跟踪的文件 while its files sat staged in the changelist,
       and the count said 6 files when the boxes said 5), and `pathsOfInterest`
       silently answered "nothing to ask about" for a tree of nothing but
       untracked paths, which turned the cheap pathspec read back into a whole-tree
       `git status`. One reader, so the shapes cannot drift apart again. */
    function entryPath(entry) {
      if (typeof entry === 'string') return entry
      return entry == null ? '' : text(entry.path)
    }

    /* ── the tick, before git has answered ──

       Staging one path is a tenth of a second of git (`git add`: 98–236ms on the
       reader's repository) followed by a whole `git status` before the box moved
       (7.4s there). Clicking a box and watching nothing happen for seven seconds
       is the same experience as clicking a box that does nothing. So the tree is
       repainted from the click itself, with the lists git is about to report, and
       the read that follows only confirms it — 0.5s, because it asks about these
       paths.

       It is a prediction, not a fiction: it is built from what the row already
       says (whether the path was staged, what its index and worktree codes were),
       and a failed command puts the previous snapshot back. */
    function stageLocally(status, files, staged) {
      if (status == null || status.ok !== true || files.length === 0) return null
      const list = function (value) { return Array.isArray(value) ? value.slice() : [] }
      const next = {
        ok: true, repo: status.repo, branch: status.branch, detached: status.detached,
        upstream: status.upstream, ahead: status.ahead, behind: status.behind,
        sequencer: status.sequencer,
        staged: list(status.staged), unstaged: list(status.unstaged),
        untracked: list(status.untracked), unmerged: list(status.unmerged),
      }
      const drop = function (entries, path) {
        for (let i = entries.length - 1; i >= 0; i -= 1) {
          const other = entryPath(entries[i])
          /* A directory git collapsed answers for everything under it too. */
          if (other === path || (path.slice(-1) === '/' && other.indexOf(path) === 0)) entries.splice(i, 1)
        }
      }
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i]
        const path = text(file.path)
        if (path.length === 0) continue
        drop(next.staged, path)
        drop(next.unstaged, path)
        drop(next.untracked, path)
        drop(next.unmerged, path)
        const indexCode = text(file.indexCode)
        const workCode = text(file.workCode)
        if (staged === true) {
          /* A path the index has never seen is an addition, whatever it looked
             like before; anything else keeps the index code it had. The addition
             is spelled the way the read behind this prediction will spell it —
             the porcelain pair `A.` — because the prediction and its confirmation
             disagreeing is itself a visible thing: `diffSig` moves on the index
             code, so a patch on screen is re-read for a difference that is not a
             difference. */
          const added = file.untracked === true || addedInIndex(indexCode)
          next.staged.push({ path: path, code: added ? 'A.' : (indexCode.length > 0 ? indexCode : 'M.') })
        } else if (addedInIndex(indexCode) || file.untracked === true) {
          /* Unstaging an addition does not make it modified: HEAD has no such
             path, so it goes back to being untracked. This branch takes the first
             letter of the index code — see addedInIndex: a bare `A` is not one of
             the shapes git prints, and the whole-string test that was here sent
             every untick of a new file into the changelist for a frame. */
          next.untracked.push({ path: path, code: '??' })
        } else {
          next.unstaged.push({ path: path, code: workCode.length > 0 ? workCode : (indexCode.length > 0 ? indexCode : 'M.') })
        }
      }
      return next
    }

    /* ── folding a pathspec answer into the snapshot on screen ──

       A partial read covers the paths it was asked about and nothing else, so it
       replaces exactly those entries and leaves the rest of the tree alone: the
       lists stay the whole working tree's, and the counts on the tab keep meaning
       what they meant. The paths it names are the ones it answered for — including
       paths under an asked directory, which is how a staged untracked directory
       turns into the file rows inside it. */
    function mergePanelStatus(current, partial) {
      if (partial == null || partial.ok !== true) return current
      if (partial.partial !== true) return partial
      if (current == null || current.ok !== true) return current
      const asked = Array.isArray(partial.paths) ? partial.paths : []
      if (asked.length === 0) return current
      const covered = function (path) {
        for (let i = 0; i < asked.length; i += 1) {
          const one = text(asked[i])
          if (one.length === 0) continue
          if (path === one) return true
          if (one.slice(-1) === '/' && path.indexOf(one) === 0) return true
          if (path.indexOf(one + '/') === 0) return true
        }
        return false
      }
      const keep = function (value) {
        const entries = Array.isArray(value) ? value : []
        const out = []
        for (let i = 0; i < entries.length; i += 1) if (!covered(entryPath(entries[i]))) out.push(entries[i])
        return out
      }
      const list = function (value) { return Array.isArray(value) ? value : [] }
      return {
        ok: true, repo: partial.repo, branch: partial.branch, detached: partial.detached,
        upstream: partial.upstream, ahead: partial.ahead, behind: partial.behind,
        sequencer: partial.sequencer,
        /* 和 branch、upstream 一样来自这一次读：身份缺不缺是机器上的事实，不随路径
           部分读而改变，但也不能因为一次合并就把它丢掉（丢掉的后果是提交区那个提示
           闪一下又没了）。 */
        needsIdentity: partial.needsIdentity === true,
        staged: keep(current.staged).concat(list(partial.staged)),
        unstaged: keep(current.unstaged).concat(list(partial.unstaged)),
        untracked: keep(current.untracked).concat(list(partial.untracked)),
        unmerged: keep(current.unmerged).concat(list(partial.unmerged)),
      }
    }

    /* ── what a cheap read of the working tree is about ──

       The paths this snapshot is showing, plus the directory each one lives in:
       a new file beside a changed one is then noticed by the same read. The
       repository root is deliberately not one of them — naming it would ask for
       the whole tree again, which is the cost this is here to avoid. */
    const PATHS_MAX = 200

    /* ── 父目录那一层有多贵 ──

       「改动文件旁边新出现的文件」确实要问它所在的目录才看得见，可是**目录条目
       （`.../`，git 把没跟踪的目录折叠成一条）本身就是自己的子树**：再带上它的上一层
       就是把旁边整棵大树扫一遍。读者那个仓库上量到的是：

         7 条原始路径（其中 3 条是折叠目录）        280ms
         12 条（每条再带上父目录）                6138ms   ← `holox-modules` 一条吃掉了全部
         9 条（目录条目不带父目录）                 295ms

       所以目录条目不带上父目录；文件的父目录留着（文件旁边新出现的文件还是由它看见）。
       另外量到一次路径读本身就很贵（`PATHS_READ_MAX_MS`，见 10-state.js）时，这个仓库
       整个收窄成只问那几条路径本身 —— 那种仓库上新文件就交给整棵树的时钟。 */
    function pathsOfInterest(status, repo) {
      if (status == null || status.ok !== true) return []
      const wide = repo === undefined || repo === null || repo.length === 0 ? true : treeWide(repo) === true
      const seen = {}
      const out = []
      const add = function (path) {
        if (path.length === 0 || seen[path] === true || out.length >= PATHS_MAX) return
        seen[path] = true
        out.push(path)
      }
      const lists = [status.staged, status.unstaged, status.untracked, status.unmerged]
      for (let i = 0; i < lists.length; i += 1) {
        const entries = Array.isArray(lists[i]) ? lists[i] : []
        for (let k = 0; k < entries.length; k += 1) {
          const path = entryPath(entries[k])
          if (path.length === 0) continue
          const collapsed = path.slice(-1) === '/'
          const bare = collapsed ? path.slice(0, -1) : path
          add(bare)
          if (collapsed === true || wide !== true) continue
          const cut = bare.lastIndexOf('/')
          if (cut > 0) add(bare.slice(0, cut))
        }
      }
      out.sort()
      return out
    }

    function mergeChanges(work) {
      const byPath = {}
      const order = []
      const put = function (path, patch) {
        if (path.length === 0) return null
        if (byPath[path] === undefined) {
          byPath[path] = { path: path, staged: false, indexCode: '', workCode: '', conflict: false }
          order.push(path)
        }
        Object.assign(byPath[path], patch)
        return byPath[path]
      }
      const list = function (value) { return Array.isArray(value) ? value : [] }
      /* 四条列表都走 `entryPath`：git 那边这三种形状都可能出现（对象最常，裸字符串也
         合法），读 `entry.path` 会把裸字符串那一条**整条丢掉** —— 列表里少一行，而
         「有几个改动」那个数字（mergeChanges 的长度）也跟着少一个。 */
      const staged = list(work.staged)
      for (let i = 0; i < staged.length; i += 1) put(entryPath(staged[i]), { staged: true, indexCode: text(staged[i].code) })
      const unstaged = list(work.unstaged)
      for (let i = 0; i < unstaged.length; i += 1) put(entryPath(unstaged[i]), { workCode: text(unstaged[i].code) })
      const untracked = list(work.untracked)
      for (let i = 0; i < untracked.length; i += 1) put(entryPath(untracked[i]), { workCode: '??', untracked: true })
      const unmerged = list(work.unmerged)
      for (let i = 0; i < unmerged.length; i += 1) put(entryPath(unmerged[i]), { workCode: text(unmerged[i].code), conflict: true })
      const out = []
      for (let i = 0; i < order.length; i += 1) {
        const entry = byPath[order[i]]
        entry.displayCode = entry.staged ? text(entry.indexCode) : text(entry.workCode)
        out.push(entry)
      }
      return out
    }

