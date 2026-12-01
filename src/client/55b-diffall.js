    /* ── 一页看全部差异（DiffAllView）──

       变更页点开的单文件差异回答的是「这一个文件改了什么」；一次重构或者一个 agent
       跑了半小时之后，读者要先问的是「这一批到底动了多少东西」。逐个文件点开再退回
       去，几十个文件就是几十次往返 —— 这一页把它们一次摊平：一个文件一组、可折叠、
       默认只画差异行（-U0），整页一个滚动条。

       数据来自宿主的两次读（git/diff-all）：整批补丁本来就是一条 `git diff` 的输出，
       按 `diff --git` 切段就是每文件一份 —— 一个文件起一个 git 进程在几十个文件时
       就是几十次 fork，那才是这个功能能不能用的分界。客户端发**两次**读：索引里的
       （已暂存）与工作区的（未暂存），按路径并成一组、组内仍是两段（段标题与单文件
       差异逐字一致）—— 合成一段会把其中一段藏掉，那一段恰恰可能是读者要找的。

       页面自己有总量上限（DIFF_ALL_PAGE_LINES / BYTES）：每组的补丁在页内没有高度
       约束（PatchBody 的虚拟窗口需要一个真的滚动容器才按行开窗），所以这里就是全量
       DOM —— 不封顶的话一页几万行会把面板拖死。超预算的文件一个不少：组头、状态码、
       增删数照画，只是不带正文并在组内标「没展开」，页尾按真实数说一句；宿主自己也
       封了顶，两边各管各的（它管传输，这里管渲染）。

       组头路径点一下 = 钻进这个文件的单文件差异（80-panel.js 的 setDiffTarget 那条
       路），差异头部的返回回到这里的组列表 —— 与变更页↔差异的钻下同一个形状。钻进
       去这一页就卸载了，所以「哪些组折着、滚到哪了」记在面板递进来的 box 上
       （折叠与滚动是这一次速览的临时状态，不做浏览器持久化）；「上下文行」是显示
       偏好，记在 settings 那一层（diffAllContext）。 */

    const DIFF_ALL_PAGE_LINES = 6000
    const DIFF_ALL_PAGE_BYTES = 2097152

    function DiffAllView(props) {
      const settings = useGitSettings()
      const showCr = settings.diffShowCr === true
      /* 面板没递 box 时自己造一个（单独渲染时不会因此丢状态）。 */
      const [ownBox] = React.useState(function () { return { folded: {}, scrollTop: 0 } })
      const box = props.box != null ? props.box : ownBox
      /* 「上下文行」默认不勾 = 只看差异行（按 -U0 读）：点开这一页要的是「改了哪些
         行」，三行上下文在几十个文件摊开时就是几倍的行数。勾上改按 -U3 重读 ——
         两种读都走宿主 diffArgv 的同一条 -U 参数，不另发明命令。 */
      const withContext = settings.diffAllContext === true
      const [at, setAt] = React.useState(0)
      /* box.folded 是普通对象（面板的 useState 盒里的那一份）：改它不触发渲染，
         所以每改一次顺手推一下 tick —— 状态留在盒里，重画由这一下负责。 */
      const [tick, setTick] = React.useState(0)
      const [read, setRead] = React.useState(null)
      const [bodyBox] = React.useState(function () { return { node: null } })
      const context = withContext === true ? 3 : 0
      const key = text(props.repo) + '|' + String(context) + '|' + String(at)
      const attachBody = useCallback(function (node) { bodyBox.node = node }, [])
      /* 钻进单文件差异时这一页卸载：滚动位置在卸载前记回盒里，回来读完再放回去
         （读完才放 —— 内容还没画出来时 scrollTop 会被夹成 0）。 */
      React.useEffect(function () {
        return function () {
          if (bodyBox.node != null && typeof bodyBox.node.scrollTop === 'number') box.scrollTop = bodyBox.node.scrollTop
        }
      }, [])
      React.useEffect(function () {
        if (read === null) return
        if (bodyBox.node != null && typeof box.scrollTop === 'number' && box.scrollTop > 0) {
          bodyBox.node.scrollTop = box.scrollTop
        }
      }, [read])
      React.useEffect(function () {
        let alive = true
        setRead(null)
        const jobs = []
        const modes = ['staged', 'worktree']
        for (let i = 0; i < modes.length; i += 1) {
          const payload = { sessionId: props.sessionId, mode: modes[i], context: context }
          if (text(props.repo).length > 0) payload.repo = props.repo
          jobs.push(callHost('git/diff-all', payload).then(function (reply) {
            return { mode: modes[i], reply: reply }
          }, function (failure) {
            return { mode: modes[i], failure: failureText(failure) }
          }))
        }
        Promise.all(jobs).then(function (answered) {
          if (alive) setRead({ key: key, rows: answered })
        })
        return function () { alive = false }
        /* `sig` 是面板那一侧的读数账：⟳、暂存、按行暂存落地都会让它变，这一页跟着
           重读；没人动过的东西不重读。折叠与滚动在 box 里，重读不吃掉它们。 */
      }, [key, props.sessionId, props.repo, props.sig])

      const loaded = read !== null && read.key === key ? read.rows : []
      /* 按路径并组：同一路径的已暂存 / 未暂存各自一段。 */
      const merged = {}
      const order = []
      let problem = ''
      let untrackedSkipped = 0
      let conflicts = 0
      /* 传输层把整批读截断过：最后那一段被整段丢掉，后面的文件根本没到手。与
         「某个文件太长没展开」是两件事，页尾要说清这一页不是全部。 */
      let readTruncated = false
      let added = 0
      let removed = 0
      for (let i = 0; i < loaded.length; i += 1) {
        const row = loaded[i]
        if (row.failure !== undefined) {
          if (problem.length === 0) problem = row.failure
          continue
        }
        const reply = row.reply
        if (reply == null || reply.ok !== true) {
          if (problem.length === 0) {
            problem = reply != null && text(reply.stderr).length > 0 ? text(reply.stderr) : '无法读取差异'
          }
          continue
        }
        untrackedSkipped += typeof reply.untrackedSkipped === 'number' ? reply.untrackedSkipped : 0
        /* 两读都会报冲突数（worktree 从 `diff --cc` 段数、staged 从 `* Unmerged path`
           行数，说的是同一批）：取大的那份，不叠加。 */
        if (typeof reply.conflicts === 'number' && reply.conflicts > conflicts) conflicts = reply.conflicts
        if (reply.readTruncated === true) readTruncated = true
        const files = Array.isArray(reply.files) ? reply.files : []
        for (let j = 0; j < files.length; j += 1) {
          const one = files[j]
          if (one == null) continue
          const path = text(one.path)
          if (path.length === 0) continue
          let entry = merged[path]
          if (entry === undefined) {
            entry = { path: path, from: '', status: '', sections: [], added: 0, removed: 0 }
            merged[path] = entry
            order.push(path)
          }
          if (entry.from.length === 0 && text(one.from).length > 0) entry.from = text(one.from)
          /* 状态字母取已暂存那一段的（那一侧说的是「相对 HEAD 的性质」：A / R / D
             都在那一侧最准；只有未暂存那一段时就是它自己的）。 */
          if (entry.status.length === 0 || row.mode === 'staged') {
            if (text(one.status).length > 0) entry.status = text(one.status)
          }
          const add = typeof one.added === 'number' ? one.added : 0
          const cut = typeof one.removed === 'number' ? one.removed : 0
          entry.sections.push({
            mode: row.mode, patch: text(one.patch), added: add, removed: cut,
            binary: one.binary === true, empty: one.empty === true, truncated: one.truncated === true,
            untracked: one.untracked === true,
          })
          entry.added += add
          entry.removed += cut
          added += add
          removed += cut
        }
      }
      const groups = order.map(function (path) { return merged[path] })
      groups.sort(function (a, b) { return a.path < b.path ? -1 : (a.path > b.path ? 1 : 0) })
      for (let i = 0; i < groups.length; i += 1) {
        groups[i].sections.sort(function (a, b) {
          if (a.mode === b.mode) return 0
          return a.mode === 'staged' ? -1 : 1
        })
      }

      /* 页面预算：逐组逐段往下发，装不下的段不带正文（组头与增删数照画）。
         overBudget 数的是「本来有正文、被这一页的上限挡掉」的文件；tooBig 数的是宿主
         那边自己就太长/读不完的（它已经如实标了 truncated，这里不替它圆场）。 */
      let linesLeft = DIFF_ALL_PAGE_LINES
      let bytesLeft = DIFF_ALL_PAGE_BYTES
      let overBudget = 0
      let tooBig = 0
      const model = []
      for (let i = 0; i < groups.length; i += 1) {
        const group = groups[i]
        const parts = []
        for (let j = 0; j < group.sections.length; j += 1) {
          const one = group.sections[j]
          const lineCount = one.patch.length === 0 ? 0 : one.patch.split('\n').length
          const fits = one.patch.length > 0 && one.binary !== true && lineCount <= linesLeft && one.patch.length <= bytesLeft
          if (fits === true) {
            linesLeft -= lineCount
            bytesLeft -= one.patch.length
          }
          if (one.truncated === true) tooBig += 1
          if (fits !== true && one.binary !== true && one.truncated !== true && one.patch.length > 0) {
            overBudget += 1
          }
          parts.push({ one: one, render: fits === true })
        }
        model.push({ group: group, parts: parts })
      }

      const head = h('div', { key: 'head', className: 'dsh-git-diffhead' },
        diffIconButton('back', h(Icon, { name: 'back', size: 14 }), '返回变更列表', props.onBack),
        /* 标题里点名文件的个数（不是段数）。 */
        h('span', {
          key: 'p', className: 'dsh-git-diffpath',
          title: '把这一批改动全摊在一页里看：按文件分组、只看差异行（组头点一下折叠，路径点一下单独看）',
        }, '全部差异（' + String(groups.length) + ' 个文件）'),
        text(props.scopeNote).length > 0
          ? h('span', { key: 'scope', className: 'dsh-git-dasec', title: text(props.scopeNote) }, text(props.scopeNote))
          : null,
        read === null
          ? h('span', { key: 'c', className: 'dsh-git-diffcount' }, '读取中…')
          : h('span', { key: 'c', className: 'dsh-git-diffcount' }, diffCounts({ added: added, removed: removed })),
        h('span', {
          key: 'ctx', className: 'dsh-git-diffcr',
          title: withContext === true
            ? '当前带 3 行上下文（按 -U3 读）；取消勾选只看差异行（-U0），行数少一半以上'
            : '只看差异行（按 -U0 读）；勾上带 3 行上下文，改动的位置更好认',
          onClick: function () {
            saveSettings(Object.assign({}, settings, { diffAllContext: withContext !== true }))
          },
        },
          stageBox('dallctx', withContext === true ? 'all' : 'none',
            withContext === true ? '只看差异行' : '带 3 行上下文',
            function () { saveSettings(Object.assign({}, settings, { diffAllContext: withContext !== true })) }),
          '上下文行'),
        diffIconButton('again', '⟳', '重新读取全部差异（折叠着的也重读）', function () { setAt(at + 1) }))

      const bodyList = []
      if (read === null) {
        bodyList.push(h('div', { key: 'wait', className: 'dsh-git-pane dsh-git-dim' }, '正在读取全部差异…'))
      } else if (problem.length > 0 && model.length === 0) {
        /* 两读都没成：整页只剩这句原话（不画一堆空组假装有内容）。只有一路失败时
           另一路摊出来的组照常画，失败那句落在页尾。 */
        bodyList.push(h('div', { key: 'err', className: 'dsh-git-pane dsh-git-error' }, problem))
      } else if (model.length === 0) {
        bodyList.push(h('div', { key: 'none', className: 'dsh-git-pane dsh-git-dim' }, '没有差异'))
      } else {
        for (let i = 0; i < model.length; i += 1) {
          const group = model[i].group
          const open = box.folded[group.path] !== true
          const untracked = group.sections.length === 1 && group.sections[0].untracked === true
          const firstStaged = group.sections.length === 1 && group.sections[0].mode === 'staged'
          const kids = []
          /* 两段才画段标题（单段时组头已经说清是哪一个文件，多一行只是噪音）—— 与
             单文件差异的 DiffSection 同一个形状、同一句文案。 */
          for (let j = 0; j < model[i].parts.length; j += 1) {
            const part = model[i].parts[j]
            const one = part.one
            if (group.sections.length > 1) {
              kids.push(h('div', { key: 'sec' + j, className: 'dsh-git-diffsec' },
                one.mode === 'staged' ? '已暂存' : (one.untracked === true ? '新文件' : '未暂存'),
                h('span', { key: 'c', className: 'dsh-git-diffcount' }, diffCounts(one))))
            }
            /* 只有文件级的改动（改名 / 权限变化 / 相似度）：hunk 之外的行在聚合页被
               全部跳过（PatchBody 的 hideFileMeta），这一组就只剩组头了 —— 给一句
               「为什么没有内容」，比一张空表好读。 */
            const hasHunk = /^@@ /m.test(one.patch)
            let note = ''
            if (one.binary === true) note = '二进制文件，不展开'
            else if (one.truncated === true) note = '这个文件的差异太长，整页里没有展开 —— 点路径单独看'
            else if (part.render !== true && one.patch.length > 0) note = '这一页的总量到上限了，这一段没展开 —— 点路径单独看'
            else if (one.patch.length === 0) note = '没有差异'
            else if (hasHunk !== true) note = '只有文件级的改动（改名 / 权限变化），没有逐行差异'
            if (note.length > 0) {
              kids.push(h('div', { key: 'note' + j, className: 'dsh-git-danote' }, note))
              continue
            }
            kids.push(h(PatchBody, {
              key: 'patch' + j, id: 'da:' + group.path + ':' + one.mode, patch: one.patch, showCr: showCr,
              ws: settings.diffShowWs === true, no: settings.diffShowNo !== false,
              guides: settings.diffIndentGuides === true, wrap: settings.diffWrap === true,
              /* 这一页的补丁没有固定高度的滚动容器（整页就是视口）：两 pane 那套
                 「贴视口底部的两套滚动条」在这里无从谈起，所以这一档仍走表格
                 （见 55-diff.js PatchBody 里 flat 那段）。 */
              flat: true,
              /* 这一页不用「收起未更改的片段」：它本来就是只看差异行的读法。 */
              collapse: false,
              /* 组头已经有路径与状态：文件级的 meta 行（diff --git / index / --- / +++ /
                 模式、改名）不再画一遍 —— 一屏几十组时它们能占掉半个屏（见 55-diff.js
                 的 FILE_META_PREFIX）。`@@` 与 `\ No newline` 照旧。 */
              hideFileMeta: true,
            }))
          }
          bodyList.push(h('div', { key: 'g' + i, className: 'dsh-git-dagroup' },
            h('div', {
              key: 'h', className: 'dsh-git-dah',
              title: open === true ? '收起这一组' : '展开这一组',
              onClick: function () {
                if (box.folded[group.path] === true) delete box.folded[group.path]
                else box.folded[group.path] = true
                /* 函数式推：连点两下时两下都要算数（读 tick 闭包会把中间那一下吞掉）。 */
                setTick(function (previous) { return previous + 1 })
              },
              onContextMenu: typeof props.onFileContext === 'function'
                ? function (event) {
                    props.onFileContext({
                      path: group.path, from: group.from, staged: firstStaged, untracked: untracked,
                    }, event)
                  }
                : undefined,
            },
              h('span', { key: 'c', className: 'dsh-git-dacaret' }, open === true ? '▾' : '▸'),
              h('span', {
                key: 'p', className: 'dsh-git-dapath',
                title: group.path + '（点开这个文件的单独差异）',
                onClick: function (event) {
                  event.stopPropagation()
                  props.onOpenFile({
                    path: group.path, from: group.from, staged: firstStaged, untracked: untracked,
                  })
                },
              }, group.path),
              /* 未跟踪的组标一句「新文件」：与单文件差异那句段标题同一个词。 */
              untracked === true
                ? h('span', { key: 'ut', className: 'dsh-git-dasec', title: 'git 还没见过这个路径（未跟踪的新文件）' }, '新文件')
                : null,
              group.status.length > 0
                ? h('span', { key: 'st', className: 'dsh-git-st' + statusClass(group.status) }, statusLabel(group.status))
                : null,
              h('span', { key: 'n', className: 'dsh-git-diffcount' }, diffCounts(group))),
            open !== true ? null : kids))
        }
      }

      const foot = []
      if (problem.length > 0) foot.push(problem)
      if (readTruncated === true) {
        foot.push('差异太大，这次没有读完 —— 上面列的是前 ' + String(groups.length)
          + ' 个文件，后面的没列出来（点 ⟳ 重试，或按文件单独看）')
      }
      if (overBudget > 0) {
        foot.push(String(overBudget) + ' 个文件没展开正文（这个视图一次最多 '
          + String(DIFF_ALL_PAGE_LINES) + ' 行 / ' + String(Math.round(DIFF_ALL_PAGE_BYTES / 1048576)) + 'MB）')
      }
      if (tooBig > 0) foot.push('还有 ' + String(tooBig) + ' 个文件的差异太长，整页里没有展开')
      if (conflicts > 0) foot.push('另有 ' + String(conflicts) + ' 个冲突文件没在这里展开 —— 点开走三方合并界面')
      if (untrackedSkipped > 0) foot.push('还有 ' + String(untrackedSkipped) + ' 个未跟踪文件没列出（一次最多 20 个）')

        /* 整页一个滚动容器：组头 sticky 在它里面还看得见是哪一段。每组的补丁是
         PatchBody 的 flat 档（一张表、组内一个横向滚动容器），竖向都交给这一页。 */
      return h('div', { className: 'dsh-git-diffview dsh-git-dallview' },
        head,
        h('div', {
          key: 'body', className: 'dsh-git-dallbody', ref: attachBody,
          onScroll: function () {
            if (bodyBox.node != null && typeof bodyBox.node.scrollTop === 'number') box.scrollTop = bodyBox.node.scrollTop
          },
        }, bodyList),
        foot.length > 0 ? h('div', { key: 'foot', className: 'dsh-git-dafoot' }, foot.join('；')) : null)
    }
