    /* ── 一个工作区里的所有仓库：清单、选择态、切换器 ──

       「一个会话工作区 = 一个仓库」是这个面板原来的模型；这里的每一样东西都是为
       「一个工作区里可能嵌着好几个仓库」补的那一块：

         · 清单 —— Host 扫一遍工作区（git/repos），外加这个工作区手动登记过的仓库
           （git/repos-save，存在插件配置里，见 61-repos.js 的说明）；
         · 选择态 —— 左栏分支树和变更页各自记住「当前在看哪几个仓库」；配置页的项目档
           另有一格「本页在编辑哪个仓库」（单选，见 repoViewsOf）；
         · RepoSwitcher —— 两块侧栏共用的那列仓库行（配置页用它的受控单选变体）。

       扫描是**异步补**的：面板首帧先画它本来要画的东西，清单落地后多出一段。这里的
       状态全部住在模块层而不是 React state，理由和 10-state.js 的工作区读数相同 ——
       面板在换会话时整个重挂，而「这个工作区扫过没有」不该跟着重挂重来一遍。 */

    const repoLists = {}
    /* 扫描的去重键是会话而不是工作区：发起时客户端还不知道 Host 会把工作区解析成
       什么路径（那正是答复要带回来的），按工作区去重就得先猜路径。一个会话只问一次，
       两个会话共用同一工作区时多问的那一次，Host 那边也只是一条毫秒级的 find。 */
    const repoScanAsked = {}
    /* 答复带回来的权威路径：会话 → 工作区。面板渲染时用它找到自己那份清单。 */
    const repoSessions = {}
    let repoListVersion = 0
    const repoListSignal = createSignal(function () { return repoListVersion })
    const useRepoList = repoListSignal.use

    function repoListEmpty() {
      return { repos: [], manual: [], missing: [], links: [], dirs: [], dirRepos: {}, hidden: [], excluded: [], phase: 'idle', note: '' }
    }

    /* 「目录 → 子孙仓库」的清洗：答复/盘账里谁都能塞东西，只收「对象 → 字符串
       数组」的形状，其余当没有 —— 与 sanitizeRepoListStoredEntry 同一条宁少勿错。 */
    function repoDirReposOf(raw) {
      const out = {}
      if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return out
      const keys = Object.keys(raw)
      for (let i = 0; i < keys.length; i += 1) {
        const list = raw[keys[i]]
        if (Array.isArray(list) && list.length > 0) out[keys[i]] = list.map(text)
      }
      return out
    }

    function repoListFor(workspace) {
      const found = repoLists[workspace]
      return found === undefined ? repoListEmpty() : found
    }

    function workspaceOf(sessionId) {
      return sessionId == null ? '' : text(repoSessions[sessionId])
    }

    /* 这个会话该渲染哪份清单：优先答复带回来的工作区；扫描失败时答复里没有工作区，
       退回那条按会话记的失败占位，好让「扫描失败」这两个字有地方出现。 */
    function repoListForSession(sessionId) {
      const workspace = workspaceOf(sessionId)
      if (workspace.length > 0) return repoListFor(workspace)
      const fallback = repoLists['session:' + text(sessionId)]
      return fallback === undefined ? repoListEmpty() : fallback
    }

    function bumpRepoList() {
      repoListVersion += 1
      repoListSignal.notify()
    }

    /* 答复落进两处：这个会话的工作区路径，和那份按工作区记的清单。扫描失败不是
       错误横幅的事 —— 仓库清单是辅助信息，坏掉它不该坏掉面板（RepoSetup 那套 reason
       的完整句子留给了「仓库本身读不动」这种情况）。 */
    function adoptReposReply(sessionId, data) {
      let changed = false
      if (data != null && data.ok === true && text(data.workspace).length > 0) {
        const workspace = text(data.workspace)
        const fresh = {
          repos: Array.isArray(data.repos) ? data.repos.map(text) : [],
          manual: Array.isArray(data.manual) ? data.manual.map(text) : [],
          missing: Array.isArray(data.missing) ? data.missing.map(text) : [],
          /* links：.git 是文件的仓库根（worktree / 子模块）。Host 旧版没有这一格
             （答复缺字段），缺省空数组 —— 行上不画小标，一切照旧。 */
          links: Array.isArray(data.links) ? data.links.map(text) : [],
          /* dirs/dirRepos：登记的「含仓库目录」与「目录 → 子孙仓库」（v0.2.9）。
             Host 旧版没有这两格时缺省空 —— 分组函数拿到空 dirs 照旧平铺，一切照旧。 */
          dirs: Array.isArray(data.dirs) ? data.dirs.map(text) : [],
          dirRepos: repoDirReposOf(data.dirRepos),
          /* hidden：这个工作区被隐藏的仓库路径（v0.4.0 的隐藏账，Host 的
             readWorkspaceRepos 按它把上面几份清单过滤过了 —— 客户端**不自己过滤**，
             直接信答复：过滤多一份实现就多一处漂移）。它只服务两个地方：折叠标题行
             那枚「隐藏 M」与它的右键菜单「显示隐藏的仓库」。Host 旧版没有这一格时
             缺省空数组 —— 那一版本来也就没有隐藏功能，一切照旧。 */
          hidden: Array.isArray(data.hidden) ? data.hidden.map(text) : [],
          /* excluded：这个工作区被排除的目录（v0.5.0，Host 的 excludedDirsOf）。
             与 hidden 不同，它**不过滤任何清单** —— 排除是在扫描里生效的（扫不到的
             仓库自然不在上面几份里），客户端拿它只画标题行右键的「已排除的目录（N）›」
             与逐条取消排除。Host 旧版没有这一格时缺省空数组，一切照旧。 */
          excluded: Array.isArray(data.excluded) ? data.excluded.map(text) : [],
          phase: 'ready',
          note: data.truncated === true ? '仓库太多，只显示前 ' + String(Array.isArray(data.repos) ? data.repos.length : 0) + ' 个' : '',
        }
        /* 内容级去重（63-storedlists.js）：会话映射没换、工作区名下又已有一份
           ready 且清单逐字一致（内容原样的重新 adopt）就不重写内存账、不 bump
           重画、也不落盘 —— 映射换过（刷新后首次 adopt 把会话认到工作区名下）则
           照旧整套落账，渲染按新映射找清单。 */
        const previous = repoLists[workspace]
        const same = repoSessions[sessionId] === workspace
          && previous !== undefined
          && previous.phase === 'ready'
          && storedRepoListFieldsSame(previous, fresh)
        repoSessions[sessionId] = workspace
        if (same !== true) {
          repoLists[workspace] = fresh
          /* 盘账跟着落一份（63-storedlists.js，按会话一格；put 内部对盘上现账再做
             一次内容去重，一致就不写盘）。 */
          repoListsStored.put(text(sessionId), {
            repos: fresh.repos,
            manual: fresh.manual,
            missing: fresh.missing,
            links: fresh.links,
            dirs: fresh.dirs,
            dirRepos: fresh.dirRepos,
            hidden: fresh.hidden,
            excluded: fresh.excluded,
            note: fresh.note,
          })
          changed = true
        }
      } else if (sessionId != null) {
        /* 没扫出来（或 Host 还没有这个方法）：清单保持空白，但「扫过了」要记下，
           免得每次重渲染都再问一遍。生效仓库那一行由调用方补种，列表依然可用。 */
        repoLists['session:' + text(sessionId)] = Object.assign(repoListEmpty(), { phase: 'failed' })
        /* 扫描答复不是 ok：这份清单已经不可信，删掉该会话的盘账条目并落盘 ——
           仓库没了/读不动了，不许在下一次刷新还魂（chip 的分支名同一套失效规矩）。 */
        repoListsStored.drop(text(sessionId))
        changed = true
      }
      if (changed) bumpRepoList()
    }

    /* 面板打开时叫一次。异步、不阻塞首帧：这里只发起，回复通过
       signal 让正在渲染的面板重画。失败只落进 phase，不再抛给调用者。

       去重按**会话**记（repoScanAsked）：面板重开、切页签都不再扫 —— 「每个工作区
       只扫一次」在常见形态（一页一会话）下因此成立。刻意不做成跨会话合并的单飞：
       一页可以挂几个会话、各在各的工作区，搭同一趟往返会把 A 工作区的清单安到 B
       头上；而这条 find 本身是毫秒级的，各扫各的才是对的。 */
    function ensureWorkspaceRepos(sessionId) {
      if (sessionId == null || repoScanAsked[sessionId] === true) return
      repoScanAsked[sessionId] = true
      /* 首帧垫底（63-storedlists.js 的盘账）：这个会话盘上有上次的清单，就先把
         'session:'+id 的占位种成 ready + 那份清单 —— 扫描答复回来之前左栏就有得
         画，不再闪「正在扫描」。扫描照发（去重键仍是会话），答复一到照旧 adopt
         整个盖掉；盘账只管「首帧不空」，绝不拦读、绝不省读。 */
      const storedList = repoListsStored.get(text(sessionId))
      repoLists['session:' + text(sessionId)] = storedList != null
        ? Object.assign(repoListEmpty(), storedList, { phase: 'ready' })
        : Object.assign(repoListEmpty(), { phase: 'scanning' })
      bumpRepoList()
      callHost('git/repos', { sessionId: sessionId }).then(function (data) {
        adoptReposReply(sessionId, data)
      }).catch(function (failure) {
        /* 运输层断了（Host 重启中 callHost 自己会重试）才会走到这：记成失败，面板
           那一栏说「扫描失败」，而不是永远「正在扫描」。盘账不删 —— 没有答复说清
           单错了，Host 回来后下一次刷新垫底还有得上（chip 的分支名同一套规矩）。 */
        console.error('dsh-git-idea: workspace repo scan failed', failureText(failure))
        repoLists['session:' + text(sessionId)] = Object.assign(repoListEmpty(), { phase: 'failed' })
        bumpRepoList()
      })
    }

    /* 手动登记/移除。答复带着合并后的整份清单，adopt 一次就换新；失败经 rpc()
       折成 Error 抛回，调用方（切换器的输入行）把那句话摆在输入框旁边。 */
    function saveManualRepo(sessionId, payload) {
      const request = { sessionId: sessionId }
      if (payload != null) Object.assign(request, payload)
      return rpc('git/repos-save', request, '保存失败').then(function (data) {
        adoptReposReply(sessionId, data)
        return data
      })
    }

    /* 重新扫一遍（v0.4.0，折叠标题行右键的「重新扫描仓库」）：把这一层的去重账
       清掉再走一遍 ensureWorkspaceRepos —— 与面板 ⟳ 同一语义（重跑 git/repos），
       只是这条不碰 git 的整仓读缓存（那边是「重新读仓库」，这边是「重新看有哪些
       仓库」）。清去重账是这一步的全部意义：不去掉它，ensureWorkspaceRepos 会因为
       「这个会话扫过了」直接返回，读者点了半天屏幕一动不动。
       已经被扫描盖掉的占位（'session:'+id）这里不再重种：真正在画的是按工作区记的
       那份清单，重种反而会让「正在扫描」跳一下。 */
    function rescanWorkspaceRepos(sessionId) {
      if (sessionId == null) return
      delete repoScanAsked[sessionId]
      ensureWorkspaceRepos(sessionId)
    }

    /* 61-repos.js 的错误码翻成读者能照着做的话。 */
    function repoSaveProblem(failure, path) {
      const reply = failure != null && failure.reply != null ? failure.reply : null
      const code = reply != null ? text(reply.error) : ''
      if (code === 'missing') return '这个目录不存在：' + path
      if (code === 'not-a-repository') return '这个目录不是 git 仓库（里面没有 .git），没法加进列表'
      /* v0.5.0 的排除目录两个码：不是目录（是个文件）、等于工作区根（排除它等于什么都
         扫不出来）、探不动（远端通道 / 权限）。Host 的答复里 stderr 已经是完整的中文
         句子，能拿到就直接用它 —— 那是离现场最近的一句话。 */
      if (code === 'not-a-directory') return text(reply.stderr).length > 0 ? text(reply.stderr) : '这是一个文件，不是目录 —— 只能排除目录'
      if (code === 'workspace-root') return text(reply.stderr).length > 0 ? text(reply.stderr) : '这是会话工作区本身，不能把它排除掉'
      if (code === 'probe-failed') return text(reply.stderr).length > 0 ? text(reply.stderr) : '看不了这个路径 —— 没有写进配置'
      if (code === 'absolute path required') return '要填绝对路径（以 / 开头）'
      if (code === 'no-path') return '这个会话的工作区还没确定，先在面板的仓库说明页里填一个目录'
      if (reply != null && reply.sandboxDenied === true) {
        return '文件沙箱不允许写插件配置，手动仓库暂时存不下来'
      }
      return failureText(failure)
    }

    /* ── 动作回执的「跨重挂」交接账（v0.4.0）──

       块内 note 平常就该住在组件 state 里（跟着这一块来去），但有一种情形它会跟着
       旧的那份 fiber 一起死掉：隐藏 / **真实删除**掉的正好是当前生效仓库时，面板会
       把生效仓库回落到别的仓库并重读读数 —— 那一串状态变化可能让仓库块在答复落地
       前后被重挂一次（真机上最常见的是面板顶上多出一行 oknote / 一句错误，兄弟位置
       整体位移，没有 key 的那一段就被 React 当成新子树），useState 随之清零，读者
       刚做的那一步于是「没有任何回执」—— 而那句回执恰恰是下一步的依据。

       所以 settle 时同时写一份交接：键是「会话 + 栏」（同一页两块侧栏各自的账），
       值就是那条 {ok, text}。新挂载时把它取走（**取过即删**：不留到下一个回合，
       也不会串到别的会话或别的用例上）。老组件没被重挂时它留在账上，下一次 settle
       覆写、点掉回执时清掉 —— 不会堆积。 */
    const repoNoteHandoff = {}

    function repoNoteKey(sessionId, pane) {
      return text(sessionId) + '\u0000' + text(pane)
    }

    /* 仓库行动作（隐藏 / 恢复 / 真实删除 / 取回 / 拉取 / 推送）失败时的那句话。
       与 repoSaveProblem 同一条折法：先认 Host 的 error 码（那是它主动给我们看的
       结构化原因），再看 stderr 第一行（git 与 rm 的原话在哪个 locale 都比「退出码
       128」有用），最后才落到 rpc() 抛上来的那一句（运输层失败：Host 根本没答复）。
       三种来源按这个顺序认，读者在不同失败路径上看到的就是同一类话。 */
    function repoActionProblem(failure, path) {
      const reply = failure != null && failure.reply != null ? failure.reply : null
      const at = text(path)
      if (reply != null) {
        const code = text(reply.error)
        if (code === 'absolute path required') {
          return '这条路径不是绝对路径（要以 / 开头）：' + (at.length > 0 ? at : '（空）') + ' —— 没有做任何改动'
        }
        /* v0.5.0 的排除目录两个码（Host 的 stderr 就是完整中文句子时优先用它 ——
           离现场最近的一句话）。 */
        if (code === 'not-a-directory' || code === 'workspace-root' || code === 'probe-failed') {
          return text(reply.stderr).length > 0 ? text(reply.stderr) : '这一步没成 —— 没有做任何改动'
        }
        if (code === 'no-path') {
          return '这个会话的工作区还没确定，先在面板的仓库说明页里填一个目录'
        }
        if (code === 'not-a-repository') {
          return '这不是一个仓库根（里面没有 .git）—— 只想让它从列表消失请用「隐藏」或「从列表移除」'
        }
        if (code === 'workspace-path') {
          return '这是会话工作区本身（或它的上级目录），不能从这里删 —— 要删的是工作区里面的某个仓库目录'
        }
        if (reply.noGit === true) {
          return '这台机器上找不到 git：这一步要调用 git。装上 git，或让它出现在 dsh 进程的 PATH 里，再试一次。'
        }
        if (reply.sandboxDenied === true) {
          return '文件沙箱不允许这一步（要动的目录多半在会话工作区的可写范围之外）：放宽沙箱策略再试，或手动处理'
        }
        const lines = String(reply.stderr == null ? '' : reply.stderr).split('\n')
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i].trim()
          if (line.length > 0) return line
        }
        if (code.length > 0) return code
      }
      const raw = failureText(failure)
      return raw.indexOf(HOST_NOT_READY) >= 0
        ? '这一步要在重启 DSH、加载新版宿主之后才生效 —— 现在运行的宿主进程还是旧版，它还不认识这条命令'
        : raw
    }

    /* ── 选择态：哪几仓库的分支/变更正在左栏一起看 ──

       两块侧栏（左栏分支树、变更页）**各自**记一份，不共享。理由：它们回答的是两个
       问题 —— 「分支都在哪」和「谁的工作区在变」—— 读者在变更页按着 Ctrl 挑三个仓库
       看改动时，没有理由让历史页的分支树跟着换一批；反过来，在分支树里多选看分支，
       也不该把变更页悄悄变成三个仓库的合并视图。多选只影响所在的那一栏，生效仓库
       （历史、chip、提交、推送用的那个）永远只跟单击走。

       按会话记而不是全局：一个页面可以同时挂着两个会话，两个工作区的选择互不相干。
       空数组 = 没有多选，那一栏回到「只看生效仓库」的现状。 */
    const repoViews = {}
    let repoViewVersion = 0
    const repoViewSignal = createSignal(function () { return repoViewVersion })
    const useRepoViews = repoViewSignal.use

    function repoViewsOf(sessionId) {
      const found = repoViews[sessionId]
      if (found !== undefined) return found
      /* config 这一格是配置页「本页在编辑哪个仓库」的：单选，但存的也是一维数组
         （setRepoSelection 的过滤与比较对它同样成立），所以不走第二套账。 */
      const fresh = { log: [], changes: [], config: [] }
      repoViews[sessionId] = fresh
      return fresh
    }

    function repoSelection(sessionId, pane) {
      return repoViewsOf(sessionId)[pane] === undefined ? [] : repoViewsOf(sessionId)[pane]
    }

    function setRepoSelection(sessionId, pane, repos) {
      const views = repoViewsOf(sessionId)
      const next = []
      for (let i = 0; i < repos.length; i += 1) {
        const path = text(repos[i])
        if (path.length > 0 && next.indexOf(path) < 0) next.push(path)
      }
      const same = next.length === views[pane].length && next.every(function (path, i) { return views[pane][i] === path })
      if (same) return
      views[pane] = next
      repoViewVersion += 1
      repoViewSignal.notify()
    }

    function toggleRepoSelection(sessionId, pane, path) {
      const current = repoSelection(sessionId, pane)
      const next = current.indexOf(path) >= 0
        ? current.filter(function (one) { return one !== path })
        : current.concat([path])
      setRepoSelection(sessionId, pane, next)
    }

    /* ── 切换器：两块侧栏共用的那列行 ──

       行不用 dsh-git-trow 那套类名：分支树/变更树的行有折叠、树选中和分组断言跟着
       那个类名走，仓库行是另一类控件（不折叠、不属于哪棵树），也不该被当成树行数
       进去。 */

    function repoBaseName(path) {
      const trimmed = text(path).replace(/\/+$/, '')
      const cut = trimmed.lastIndexOf('/')
      return cut < 0 ? trimmed : trimmed.slice(cut + 1)
    }

    /* ── 同名仓库的短名：同一份清单，同一份标签 ──

       一个工作区里嵌两个同目录名的仓库（/a/b/d 和 /a/b/c/d）时，裸 basename 分不清
       谁是谁。规则按读路径的习惯来：路径最浅的那个保住裸名（d），其余向上补父目录、
       补到刚好不重名为止（c/d）；补完仍撞（/x/y/d 对 /z/y/d，第一层都是 y/d）就继续
       加段，加到整条路径为止 —— 两个仓库的完整路径不会相同，所以总有一步能停下来。

       标签的依据是**这份清单**（reposShown 那份，见下）而不是某个渲染点自己看到的
       几行：切换器行、分支分组头、变更分组头都从同一次 memo 里取，一个仓库在面板里
       只有一个短名。memo 按清单内容记 —— 清单只在扫描落地、手动增删时才变，重渲染
       不该重算。 */
    const repoLabelMemo = { key: null, map: null }

    function repoPathParts(path) {
      const trimmed = text(path).replace(/\/+$/, '')
      const body = trimmed.indexOf('/') === 0 ? trimmed.slice(1) : trimmed
      return body.length === 0 ? [] : body.split('/')
    }

    function computeRepoLabels(shown) {
      const partsOf = []
      const baseCount = {}
      for (let i = 0; i < shown.length; i += 1) {
        const parts = repoPathParts(shown[i])
        partsOf.push(parts)
        const base = parts.length > 0 ? parts[parts.length - 1] : text(shown[i])
        baseCount[base] = (baseCount[base] === undefined ? 0 : baseCount[base]) + 1
      }
      const labels = {}
      const taken = {}
      /* 不冲突的先定裸名；冲突的按 basename 归堆，堆内再排 —— 裸名只有堆里最浅的
         那个能保住，其余都在堆内扩展，所以跨堆的扩展名（总以别的 basename 结尾）不
         可能互相撞上，贪心地一个个定就够了。 */
      const conflicted = {}
      for (let i = 0; i < shown.length; i += 1) {
        const parts = partsOf[i]
        const base = parts.length > 0 ? parts[parts.length - 1] : text(shown[i])
        if (baseCount[base] === 1) {
          labels[shown[i]] = base
          taken[base] = true
        } else if (conflicted[base] === undefined) {
          conflicted[base] = [i]
        } else {
          conflicted[base].push(i)
        }
      }
      const names = Object.keys(conflicted)
      for (let c = 0; c < names.length; c += 1) {
        const base = names[c]
        const members = conflicted[base].slice()
        /* 浅的在前（保裸名的是它）；一样深时按路径排 —— 结果因此是确定的，清单
           没变，两次算出的标签就不会变。 */
        members.sort(function (a, b) {
          const byDepth = partsOf[a].length - partsOf[b].length
          if (byDepth !== 0) return byDepth
          return shown[a] < shown[b] ? -1 : (shown[a] > shown[b] ? 1 : 0)
        })
        labels[shown[members[0]]] = base
        taken[base] = true
        for (let m = 1; m < members.length; m += 1) {
          const parts = partsOf[members[m]]
          /* 兜底是整条路径：每一层都试过了还撞，就没有再可加的段了。 */
          let label = parts.join('/')
          for (let k = 1; k < parts.length; k += 1) {
            const candidate = parts.slice(parts.length - 1 - k).join('/')
            if (taken[candidate] !== true) { label = candidate; break }
          }
          labels[shown[members[m]]] = label
          taken[label] = true
        }
      }
      return labels
    }

    function repoLabelMap(shown) {
      const key = shown.join('\u0000')
      if (repoLabelMemo.key === key && repoLabelMemo.map != null) return repoLabelMemo.map
      const map = computeRepoLabels(shown)
      repoLabelMemo.key = key
      repoLabelMemo.map = map
      return map
    }

    /* 不在清单里的路径（missing 那几行、扫描落地前留下的旧选择）退回裸 basename：
       标签的依据是清单，清单里没有它，就没有「和谁冲突」可解。 */
    function repoShortName(labels, path) {
      const found = labels[text(path)]
      return found === undefined ? repoBaseName(path) : found
    }

    /* 长路径的中间省略：/a/very/…/deep/dir（保留头尾，砍中间）。菜单与子菜单的宽度
       有上限（.dsh-git-menu / -fly 的 min/max-width），一条深层路径整条塞进去会把
       整张菜单撑到屏幕外；而首尾正是读者辨认「这是哪一棵子树」的部分。悬停的 title
       里永远给完整路径 —— 这句只是让人认出来，不是让人复制。 */
    function repoPathMidEllipsis(path, max) {
      const full = text(path)
      const cap = typeof max === 'number' && max > 8 ? max : 44
      if (full.length <= cap) return full
      const head = Math.ceil((cap - 1) / 2)
      const tail = cap - 1 - head
      return full.slice(0, head) + '…' + full.slice(full.length - tail)
    }

    /* 切换器要画的那几行（也是「全部」的语义边界）：扫描结果 + 生效仓库兜底。生效
       仓库要种进去，因为扫描还没回来（或失败）时列表也得有它 —— 它是唯一确定存在
       的仓库，「切回主仓库」恰恰是最常用的那一格。 */
    function reposShown(list, effective) {
      const out = list.repos.slice()
      if (effective.length > 0 && out.indexOf(effective) < 0) out.push(effective)
      return out
    }

    /* ── 分组：把清单里的每个仓库归到且只归到一组 ──

       归组按「离仓库最近的登记容器」判，三步：
         a) 路径等于某个登记目录或是它的子孙（前缀 = 目录 + '/'；多组命中取最长
            前缀 —— 嵌套登记时里层的赢）→ 那个目录的组；
         b) 否则在会话工作区下 → 「工作区」组；
         c) 否则（工作区外的手动登记）→ 「手动登记」组。
       组序：工作区 → 登记目录（按路径排序）→ 手动登记。空组只丢伪组：登记目录组
       一个仓库都没扫到（仓库被跳过名单挡掉、超出每目录 head 封顶等）也要留 ——
       paths 给空数组，组头照画、× 照在，登记项才不会变成「界面上看不见也删不掉」
       的幽灵。两个伪组的键带一个路径里不可能出现的 \u0000 前缀，永远不和登记目录
       （真实路径）撞名。

       平铺与否由调用方按「list.dirs.length > 0 || 组数 > 1」判：没登记任何目录、
       仓库也全在工作区下（最常见的形态）照旧一张组头都不画 —— 零视觉回归的那条
       线；登记过目录就一定走分组，组头是登记项唯一的可见落点。 */
    const GROUP_WS_KEY = '\u0000ws'
    const GROUP_MANUAL_KEY = '\u0000manual'

    /* 分组用的路径比较统一先去尾斜杠：登记目录是读者手填的，「/a/b/」和「/a/b」
       得是同一个前缀；根目录去完变空串，回到「/」。与 Host 的 repoKeyOf 同一口径。 */
    function repoGroupPath(path) {
      const trimmed = text(path).replace(/\/+$/, '')
      return trimmed.length > 0 ? trimmed : '/'
    }

    function repoGroupUnder(path, root) {
      if (root === '/') return true
      return path === root || path.indexOf(root + '/') === 0
    }

    function repoGroupsOf(workspace, list, shown) {
      const dirs = (Array.isArray(list.dirs) ? list.dirs : []).map(repoGroupPath)
      dirs.sort()
      const ws = repoGroupPath(workspace)
      const order = [GROUP_WS_KEY].concat(dirs).concat([GROUP_MANUAL_KEY])
      const buckets = {}
      for (let i = 0; i < order.length; i += 1) buckets[order[i]] = []
      for (let i = 0; i < shown.length; i += 1) {
        const path = repoGroupPath(shown[i])
        let best = ''
        let bestLen = -1
        for (let d = 0; d < dirs.length; d += 1) {
          if (repoGroupUnder(path, dirs[d]) && dirs[d].length > bestLen) { bestLen = dirs[d].length; best = dirs[d] }
        }
        if (bestLen >= 0) { buckets[best].push(shown[i]); continue }
        if (workspace.length > 0 && repoGroupUnder(path, ws)) { buckets[GROUP_WS_KEY].push(shown[i]); continue }
        buckets[GROUP_MANUAL_KEY].push(shown[i])
      }
      const out = []
      for (let i = 0; i < order.length; i += 1) {
        const key = order[i]
        const pseudo = key === GROUP_WS_KEY || key === GROUP_MANUAL_KEY
        /* 只丢伪组的空桶：伪组（工作区/手动登记）是分组的衍生物、不是登记项，空了
           没有可画的；登记目录组空了也留 —— 组头是登记项在界面上唯一的落点。 */
        if (pseudo && buckets[key].length === 0) continue
        out.push({
          key: key,
          /* 伪组（工作区/手动登记）dir 记 null：组头不按路径取名、也不带 ×。 */
          dir: pseudo ? null : key,
          paths: buckets[key],
        })
      }
      return out
    }

    /* props: sessionId、pane（'log'|'changes' 多选模式；'config' 受控单选）、
       list（repoListFor 的那份）、effective（当前生效仓库路径；种进行当第一行之后的行）、
       pick（受控单选才给：本页正在编辑的仓库路径。给了它，单击行 = 换编辑目标，
       不碰多选也不给「全部」；不给 = 两块侧栏的多选模式，行为与从前一字不差）、
       onSingle(path)、onAll()、onAdd(path)→Promise、onRemove(path)→Promise

       v0.4.0 起的**就地操作**（仓库行右键菜单 + 折叠标题行的恢复入口）全部由一个
       总开关决定：`props.onRepoHide` 给没给。没给 = 这个调用方（配置页的受控单选
       变体、面板说明页底下那份清单）整段新 UI 一个都不出现，渲染结果与 v0.3 逐字节
       相同 —— 与 WorktreeBox 的 canRemove / canAct 同一条先例。给全了才是完整菜单：
         onRepoHide(path)       隐藏（账本动作，持久化在插件配置的 hiddenRepos）
         onRepoUnhide(path)     恢复一条
         onRepoUnhideAll()      全部恢复
         onRepoDelete(path)     真实删除文件夹（不可恢复，本组件负责两段式武装）
         onRepoRescan()         重新扫描仓库（与面板 ⟳ 同一语义）
         onRepoOpenChanges(path)切变更页提交（不碰 git 索引）
         onRepoFetch(path) / onRepoPull(path) / onRepoPush(path)  网络三件
         onRepoCopyPath(path)   写剪贴板
         onRepoExclude(path)    添加排除目录（v0.5.0：排除该目录及其任意级子孙）
         onRepoUnexclude(path)  取消排除一条

       v0.5.0 的标题行两项（「添加仓库…」「添加排除目录…」）各自只认自己的回调：
       没给就不画那一项（配置页那两处调用方没给，一个手势都不多）。添加仓库复用
       既有的 onAdd（同一条 git/repos-save 的 add，同一套持久化，只是路径换成弹窗
       挑的）。

       `onRepoDelete` 没给时第 10 项（真实删除文件夹…）不画，其余照画 —— 与 PRD
       2.1 最后那一条对应。所有动作返回值统一成 {ok, text}（或 Promise 的它），
       本组件只负责把它摆进块内 note，不做第二次折话；失败（Promise rejected）用
       repoActionProblem 折成人话。 */
    function RepoSwitcher(props) {
      const sessionId = props.sessionId
      const pane = props.pane
      const list = props.list
      const effective = text(props.effective)
      /* 受控单选（配置页在用）：选择态不住 repoViews 的多选账里，由调用方把 pick
         传进来 —— 单击行只换本页的编辑目标，绝不改生效仓库。两块侧栏不传 pick，
         走原来的多选。 */
      const picking = props.pick !== undefined
      const picked = text(props.pick)
      const shown = reposShown(list, effective)
      /* 同名仓库的短名（上面的 memo）：这一栏画行用它，两处分组头（50-log.js、
         54-changes.js）按同一份清单取同一个 map —— 一个仓库在面板里只有一个短名。 */
      const labels = repoLabelMap(shown)
      const selection = picking
        ? (picked.length > 0 ? [picked] : [])
        : repoSelection(sessionId, pane).filter(function (path) {
          return shown.indexOf(path) >= 0 || list.missing.indexOf(path) >= 0
        })
      const allOn = selection.length >= shown.length && shown.length > 0
      const [adding, setAdding] = React.useState(false)
      const [draft, setDraft] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [problem, setProblem] = React.useState('')
      /* 折叠只收起这一块的行，不碰任何仓库选择，跟着组件挂载走（换会话面板重挂、
         折叠复位）就够了 —— 存模块层反而要在换工作区时多清一份。 */
      const [folded, setFolded] = React.useState(false)

      /* ── v0.4.0 的就地操作：状态与总开关（全部照 WorktreeBox v1.4 / v1.5 的先例）──
         canMenu = 调用方给了 onRepoHide 才有这一段（行右键菜单、折叠标题行右键菜单、
         分支切换器浮层、块内 note，给没给决定整个 v0.4.0 UI 出不出现）；
         menu：菜单的开合（null = 关着；{kind:'row'|'head', path, x, y}），浮层是
           80-panel.js 的 ContextMenu —— 光标锚定、点外/Esc 关闭白拿，不另造第二套；
           两个开关都拨开了（closeOnScroll:false / consumeClick:true，见 menuNode 那段
           与 80-panel.js 的 ContextMenu 说明）：这一栏的任何滚动都不许把菜单关掉，
           点外面关掉的那一下也不许穿透到底下那一行仓库（仓库行单击 = 切生效仓库 +
           整树重读，慢盘上 8~10 秒）；
         arm：两段式武装的键（只有 'delete:<完整路径>' 一种，带完整路径 = 两个仓库
           互相不命中；开新菜单、切生效仓库、菜单关掉都作废上一次的武装，与 80-panel.js
           的 ctxArm 同一条先例）；
         busy：动作在飞（菜单项一并禁用，挡住第二下）；
         note：块内辅助信息格 —— 动作的成败汇总（红字/绿字，点一下收起），与 worktree
           块的 note 同一格调：仓库块是辅助信息，它的失败不上面板顶部错误横幅；
         picker：分支切换器浮层的开合（null = 关着；{path, x, y}），里面就是面板那只
           分支切换器本体（BranchPicker，70-branchpicker.js）。 */
      const canMenu = typeof props.onRepoHide === 'function'
      const canDelete = canMenu && typeof props.onRepoDelete === 'function'
      const [menu, setMenu] = React.useState(null)
      const [arm, setArm] = React.useState('')
      /* note 的初值从交接账里取（见 repoNoteHandoff）：这一块刚被重挂时，上一条
         回执还在账上，取过来继续显示；取过即删。 */
      const noteKey = repoNoteKey(sessionId, pane)
      const [note, setNote] = React.useState(function () {
        const pending = repoNoteHandoff[noteKey]
        if (pending === undefined) return null
        delete repoNoteHandoff[noteKey]
        return pending
      })
      /* 写回执的唯一出口：组件 state 与交接账一起写 —— 重挂时才有得取。 */
      const showNote = function (next) {
        if (next === null) delete repoNoteHandoff[noteKey]
        else repoNoteHandoff[noteKey] = next
        setNote(next)
      }
      const [picker, setPicker] = React.useState(null)
      const [pickerBox] = React.useState(function () { return { node: null } })
      useOutsideDismiss(picker !== null, function () { setPicker(null) }, [pickerBox])
      /* 「选择目录」弹窗（v0.5.0，24b-dirpicker.js 的 DirPicker）：null = 关着，
         否则 {mode:'add'|'exclude', x, y}。开合跟着「这一次是加仓库还是要排除」走，
         两条路共用一个弹窗、只是确认之后发的动作不同（同一个挑选器，两个用途）。
         x/y 是点菜单项那一下的光标坐标 —— 弹窗贴它弹，与右键菜单同一套换算。 */
      const [dirPick, setDirPick] = React.useState(null)

      /* 仓库一换，上了膛的菜单项与开着的菜单、分支浮层一并放下 —— 与 80-panel.js
         applyRepo 清 ctxMenu 同一条规矩（武装是「对着那一行」的，换行之后不该还
         上着膛）。清单换了（隐藏/删除/恢复落地）同样放下：菜单里那一行可能已经
         不在了，留着只会让人点到一条幽灵。
         **note 不在这里清**：隐藏 / 删除掉的正好是生效仓库时，面板必然把生效仓库
         回落到别的仓库 —— 那一次回落会把「刚做了什么」的回执一起抹掉，而这句话
         恰恰是读者下一步的依据。note 只在下一次动作开始时（runRepoAction）与读者
         点一下它时消失。 */
      React.useEffect(function () {
        setArm(''); setMenu(null); setPicker(null); setDirPick(null)
      }, [effective])
      React.useEffect(function () {
        setMenu(null); setPicker(null); setDirPick(null)
      }, [
        list.repos.join('\u0000'),
        (Array.isArray(list.hidden) ? list.hidden : []).join('\u0000'),
        (Array.isArray(list.excluded) ? list.excluded : []).join('\u0000'),
      ])

      /* 菜单的坐标：ContextMenu 落 position:fixed 的视口坐标，但面板根节点在宽度
         记忆过时带着 translateX(-50%) 的 transform —— 带 transform 的祖先成了 fixed
         后代的包含块，那时坐标得换成「相对面板」的那一套，否则错位一个面板左上角。
         wtMenuPos 就是 25-worktree.js 里为这件事写的那一支（80-panel.js ctxMenuPos
         同一套换法），这里原样复用 —— 坐标换算是同一件事，抄第二份迟早漂移。 */
      const menuPos = menu === null ? { left: 0, top: 0 } : wtMenuPos(menu.x, menu.y)
      const pickerPos = picker === null ? { left: 0, top: 0 } : wtMenuPos(picker.x, picker.y)

      /* 开菜单（行 / 标题行两处入口）：拦掉浏览器自带菜单的规矩与提交行/分支行同一
         条（preventDefault + stopPropagation），先作废上一次的武装再开。右键不触发
         onClick，标题行的折叠 toggle 天然不受扰。 */
      const openMenu = function (kind, path, event) {
        if (canMenu !== true) return
        if (event != null) {
          event.preventDefault()
          event.stopPropagation()
        }
        setArm('')
        setMenu({
          kind: kind, path: path,
          x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
          y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
        })
      }

      /* 打开「选择目录」弹窗（标题行菜单那两项）。关菜单、清武装，再记下用途与
         光标坐标 —— 弹窗自己不知道这次是加仓库还是要排除，确认之后由 pickDir 分派。 */
      const openDirPicker = function (mode, event) {
        setMenu(null)
        setArm('')
        setDirPick({
          mode: mode,
          x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
          y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
        })
      }

      /* 弹窗确认：先关弹窗，再按用途发动作。两条都走 runRepoAction（块内 note 报账、
         失败不上面板顶部横幅），失败话术用 repoSaveProblem（它认得存盘那几条码）。 */
      const pickDir = function (path) {
        const mode = dirPick === null ? '' : dirPick.mode
        setDirPick(null)
        if (path == null || text(path).length === 0) return
        const at = text(path)
        if (mode === 'add') {
          if (typeof props.onAdd !== 'function') return
          runRepoAction(function () {
            /* props.onAdd 就是 saveManualRepo(sessionId, {add:path})（面板两处调用方
               都这么给）—— 答复里带着整份新清单，adoptReposReply 已经把它换成新的。 */
            return props.onAdd(at).then(function () {
              return {
                ok: true,
                text: '已添加仓库：' + at
                  + '\n它已经在清单里了（目录自己不是仓库时会作为「含仓库目录」登记，扫它下面的子孙仓库）',
              }
            })
          }, at, repoSaveProblem)
          return
        }
        if (mode === 'exclude') {
          if (typeof props.onRepoExclude !== 'function') return
          runRepoAction(function () {
            return props.onRepoExclude(at).then(function () {
              return {
                ok: true,
                text: '已排除目录：' + at
                  + '\n它和它下面任意层级的子孙都不再被扫描（大目录树上这也省掉了扫描的时间）；'
                  + '要撤销就在「已排除的目录」里点它',
              }
            })
          }, at, repoSaveProblem)
        }
      }

      /* 一个动作的统一执行口：关菜单、清武装、上 busy，成功与失败都折成 note。
         调用方只给一条 work 函数（返回 Promise<{ok,text}>）；reject（运输层失败、
         rpc 把 ok:false 抛上来）折成人话。返回值不是 Promise（有的调用方只是切页、
         不同步返回）时直接收工，不假装有一个答案。

         fold：失败时折成哪句话。缺省是 repoActionProblem（动作类：隐藏 / 删除 /
         推送…）；登记类动作（添加仓库、排除目录）传 repoSaveProblem —— 它认得
         Host 那几条存盘的码，话术也更贴「存不下来」这个语境。 */
      const runRepoAction = function (work, path, fold) {
        if (busy === true || canMenu !== true) return
        setMenu(null)
        setArm('')
        showNote(null)
        setBusy(true)
        const said = function (failure) {
          return (typeof fold === 'function' ? fold : repoActionProblem)(failure, path)
        }
        let promise = null
        try {
          promise = work()
        } catch (failure) {
          setBusy(false)
          showNote({ ok: false, text: said(failure) })
          return
        }
        if (promise == null || typeof promise.then !== 'function') { setBusy(false); return }
        promise.then(function (reply) {
          setBusy(false)
          showNote(reply != null && reply.text != null
            ? { ok: reply.ok === true, text: text(reply.text) }
            : { ok: false, text: '这一步没有得到答复，也没有做任何改动' })
        }, function (failure) {
          setBusy(false)
          showNote({ ok: false, text: said(failure) })
        })
      }

      /* 没有答复的中介动作（切页 / 扫描 / 复制路径里的写剪贴板）：关菜单、清武装。 */
      const fireAndForget = function (work) {
        if (busy === true || canMenu !== true) return
        setMenu(null)
        setArm('')
        if (typeof work === 'function') work()
      }

      /* 手动加：路径交给 Host 校验（存在且是仓库）并持久化；答复里带着整份新清单。
         失败的那句话摆在输入框下面 —— 这一行错误是关于这一次输入的，不该升到面板
         顶上的错误横幅。 */
      const submitAdd = function () {
        const path = draft.trim()
        if (path.length === 0 || busy) return
        setBusy(true)
        setProblem('')
        props.onAdd(path).then(function () {
          setBusy(false)
          setAdding(false)
          setDraft('')
        }, function (failure) {
          setBusy(false)
          setProblem(repoSaveProblem(failure, path))
        })
      }

      const removeOne = function (path) {
        if (busy) return
        setBusy(true)
        setProblem('')
        props.onRemove(path).then(function () {
          setBusy(false)
        }, function (failure) {
          setBusy(false)
          setProblem(repoSaveProblem(failure, path))
        })
      }

      const rows = []
      /* 标题行就是折叠开关，也是折叠后唯一剩下的一行。收起后中间那格记谁分模式：
         多选（log/changes）照旧记生效仓库（●，和行里同一个记号）—— 收起来了也知
         道面板在哪个仓库上；受控单选（配置页）记**本页编辑目标**（✎）—— 这一格在
         配置页的语义是「本页在编辑哪个」，写的是上面选中的仓库，不是生效仓库；目标
         还没读到（picked 还是空串）就不记。 */
      /* 收起时标题行要挂的那格「现在在哪」：见上面的说明 —— 记号分模式（● / ✎）。 */
      const foldNow = picking
        ? (folded && picked.length > 0
          ? h('span', { key: 'now', className: 'dsh-git-repo-now', title: picked + '\n本页正在编辑的仓库（提交身份、远端、换行符都改它；不改生效仓库）' },
            '✎ ' + repoShortName(labels, picked))
          : null)
        : (folded && effective.length > 0
          ? h('span', { key: 'now', className: 'dsh-git-repo-now', title: effective + '\n当前生效仓库' },
            '● ' + repoShortName(labels, effective))
          : null)
      /* ── 两副菜单的内容（v0.4.0）──
         行菜单：PRD 2.1 那十项，顺序与语义一条不改。禁用不是藏起来 —— 不可用的项
         照画、置灰，悬停把「为什么不可用」写成完整的句子；危险项从第一眼起就是
         红字（dsh-git-menu-danger），第一次点只把文字换成「确认删除整个文件夹 X」，
         第二次点才发请求（armed 两段式，与 worktree 的「清除这个 worktree」、
         80-panel.js 分支删除菜单的 ctxArm 同一条先例）。
         标题行菜单：PRD 2.2 那两件事（显示隐藏的仓库 › / 重新扫描仓库），折叠与
         展开两种状态都开 —— 收起时它正是唯一还在的一行。

         两个函数都是「按当前 state 现算」的：菜单浮层只在 menu 非 null 时挂，
         算的那一帧就是读者右键的那一帧。 */
      const rowMenuItems = function (path) {
        const at = text(path)
        const missing = list.missing.indexOf(at) >= 0
        const isEffective = at.length > 0 && at === effective
        const manual = list.manual.indexOf(at) >= 0
        const linked = list.links.indexOf(at) >= 0
        const busyNow = busy === true
        /* missing 行能做的事很少（它标记的目录已经不在磁盘上了）：依赖 git 的四个
           动作全部置灰，理由用同一句话 —— 每一处都写一遍只会写得不一样。 */
        const goneWhy = '这一行标记的是「已不存在」的目录（磁盘上已经没有它了）—— 这一项要在那个目录里执行，先把它恢复到盘上再来'
        const noHook = '这个调用方没有接上这一步的动作（面板的侧栏与变更页都接上了）'
        const items = []
        /* ① 设为生效仓库：与单击行是同一件事。已经是生效仓库时置灰（再点一次没有
           任何效果，置灰比「点了什么也没发生」诚实）。 */
        items.push(h('button', {
          key: 'cur', type: 'button', className: 'dsh-git-menu-item',
          title: isEffective
            ? '这一行已经是生效仓库了 —— 历史、chip、提交、推送都作用在它身上'
            : at + '\n把生效仓库切到这一行：历史、chip、提交、推送都跟着换（单击行是同一件事）',
          disabled: busyNow || isEffective,
          onClick: function (event) {
            stopEvent(event)
            fireAndForget(function () { props.onSingle(at) })
          },
        }, '设为生效仓库'))
        /* ② 去变更页提交…：切页 + 切生效仓库 + 清掉勾选账本里不带仓库前缀的那一层，
           git 的暂存（索引）一个字节不动 —— 与 worktree 块的同一项同一套话术。 */
        items.push(h('button', {
          key: 'changes', type: 'button', className: 'dsh-git-menu-item',
          title: missing
            ? goneWhy
            : at + '\n切到变更页，并把生效仓库切到这一行：接着就能勾文件、写信息、提交。'
              + '\n会清掉面板里攒的勾选（勾选账本按「不带仓库前缀」的裸键存，切仓库时不清就会串仓库）；'
              + 'git 的暂存（索引）一个字节不动',
          disabled: busyNow || missing || typeof props.onRepoOpenChanges !== 'function',
          onClick: function (event) {
            stopEvent(event)
            fireAndForget(function () {
              if (typeof props.onRepoOpenChanges === 'function') props.onRepoOpenChanges(at)
            })
          },
        }, '去变更页提交…'))
        /* ③ 切换分支…：在这个位置弹面板那只分支切换器本体（不是把分支铺进菜单 ——
           分支没有上限，而菜单只有 320px；搜索、本地/远端分组、当前位置标记、脏树
           两段都在切换器里，一条都不该在这里重写）。选中即 git checkout，请求带
           appliedRepo 让宿主把两侧读缓存一起作废。 */
        items.push(h('button', {
          key: 'switch', type: 'button', className: 'dsh-git-menu-item',
          title: missing
            ? goneWhy
            : at + '\n在这个仓库自己的目录里换分支：选中即 git checkout（只改这一行，别处不动）。'
              + '\n浮层里还能搜索、看本地/远端分组与当前位置；远端分支会建同名本地跟踪分支。'
              + (linked ? '\n这是链接工作区（.git 是文件）：切的是它指向的那个版本库共用的一份引用' : ''),
          disabled: busyNow || missing,
          onClick: function (event) {
            stopEvent(event)
            setArm('')
            setMenu(null)
            setPicker({
              path: at,
              x: event != null && typeof event.clientX === 'number' ? event.clientX : 0,
              y: event != null && typeof event.clientY === 'number' ? event.clientY : 0,
            })
          },
        }, '切换分支…'))
        /* ④⑤⑥ 网络三件：取回 / 拉取 / 推送。执行目录都是这一行（请求里 repo = 这一
           行），生效仓库默认一动不动。 */
        const netItems = [
          {
            key: 'fetch', label: '取回（fetch）',
            why: '从所有远端取回最新的引用（远端分支、tag），不动工作区和当前分支；执行目录 = ' + at,
            on: function () { return props.onRepoFetch(at) },
            hook: props.onRepoFetch,
          },
          {
            key: 'pull', label: '拉取（pull）',
            why: at + '\n把这一行站着的分支从它的上游拉下来并合入（没有上游时先按同名远端分支绑定再拉）；'
              + '有未提交改动时 git 会自己拒绝，原话会显示在下面',
            on: function () { return props.onRepoPull(at) },
            hook: props.onRepoPull,
          },
          {
            key: 'push', label: '推送…',
            why: at + '\n把这一行站着的分支推上去：先弹确认框列一遍要推的提交，点「推送」才真推；'
              + '没有可用远端时确认框里会说清原因（面板不给强制推送）',
            on: function () { return props.onRepoPush(at) },
            hook: props.onRepoPush,
          },
        ]
        for (let i = 0; i < netItems.length; i += 1) {
          const one = netItems[i]
          items.push(h('button', {
            key: one.key, type: 'button', className: 'dsh-git-menu-item',
            title: missing ? goneWhy : (typeof one.hook === 'function' ? one.why : noHook),
            disabled: busyNow || missing || typeof one.hook !== 'function',
            onClick: function (event) {
              stopEvent(event)
              runRepoAction(one.on, at)
            },
          }, one.label))
        }
        /* ⑦ 复制仓库路径：永远可用（写不进剪贴板时 note 里给手动复制的出路）。 */
        items.push(h('button', {
          key: 'copy', type: 'button', className: 'dsh-git-menu-item',
          title: typeof props.onRepoCopyPath === 'function'
            ? '把这一行的完整路径复制到剪贴板：' + at
            : noHook,
          disabled: busyNow || typeof props.onRepoCopyPath !== 'function',
          onClick: function (event) {
            stopEvent(event)
            runRepoAction(function () { return props.onRepoCopyPath(at) }, at)
          },
        }, '复制仓库路径'))
        items.push(h('div', { key: 'sep-own', className: 'dsh-git-menu-sep' }))
        /* ⑧ 隐藏这个仓库：账本动作（持久化进这个项目的插件配置），不动 repos /
           repoDirs，磁盘一个字节不动 —— missing 行也能隐藏（恢复时按路径回来，
           它落回「已不存在」那一行）。 */
        items.push(h('button', {
          key: 'hide', type: 'button', className: 'dsh-git-menu-item',
          title: at + '\n从仓库列表里收起这一行：所有用到这份清单的地方都不再列出它'
            + '（历史页、变更页「全部」计数、工作树页的仓库组、配置页的仓库组）。'
            + '\n只是账本动作：磁盘上的目录、.git 与手动登记一个字节不动，'
            + '在仓库列表折叠处的标题行上右键就能逐条恢复或全部恢复。',
          disabled: busyNow || typeof props.onRepoHide !== 'function',
          onClick: function (event) {
            stopEvent(event)
            runRepoAction(function () { return props.onRepoHide(at) }, at)
          },
        }, '隐藏这个仓库'))
        /* ⑨ 从列表移除：只有**手动登记的仓库**与 missing 行出现（扫描来的仓库不画
           这一项 —— 它下次扫描还会回来，改由「隐藏」承担）。等价行上那枚 ×。 */
        if (manual || missing) {
          items.push(h('button', {
            key: 'remove', type: 'button', className: 'dsh-git-menu-item',
            title: at + '\n从这个项目的仓库清单里移除这一条登记（磁盘上的目录与 .git 一个字节不动）。'
              + (missing ? '\n它已经不在磁盘上了，这一项只是把这条死路径从清单里清掉。' : '')
              + (missing ? '' : '\n下次扫描仍然会扫到它的话，它还会回来 —— 想让它一直不出现请用「隐藏」。'),
            disabled: busyNow || typeof props.onRemove !== 'function',
            onClick: function (event) {
              stopEvent(event)
              runRepoAction(function () {
                return props.onRemove(at).then(function () {
                  return { ok: true, text: '已从列表移除 ' + at + '（只是不再列出；磁盘上的目录与 .git 一个字节没动）' }
                })
              }, at)
            },
          }, '从列表移除'))
        }
        /* ⑩ 真实删除文件夹…：缺省不画（onRepoDelete 没给、或这一行是 missing ——
           目录本来就不在了，没有可删的东西；登记目录组头也不画，那是容器，移除走
           组头那枚 ×）。两段式武装：第一次点只换文字，不发任何请求。 */
        if (canDelete === true && missing !== true) {
          const armed = arm === 'delete:' + at
          const dangerWhy = '删掉的是磁盘上的整个文件夹，不是「从列表移除」；'
            + '.git、未跟踪文件、未提交改动、没推送的提交一起消失，找不回来'
          /* 悬停要把两件事说全：**这一步删的是什么**（磁盘上的整个文件夹，不是账本），
             以及**现在点下去会怎样**（第一次只变红字，第二次才真删）。链接工作区那一行
             额外警告主仓库里会留一条 worktree 登记（PRD 2.4 的那一条）。 */
          const dangerTitle = at + '\n' + dangerWhy
            + (linked
              ? '\n\n⚠ 这是链接工作区（.git 是文件）：删掉后主仓库里还留着一条 worktree 登记，'
                + '需要在主目录里 git worktree prune 才能清掉'
              : '')
            + (armed
              ? '\n\n再点一次就真的删了 —— 没有回收站，也没有撤销。'
              : '\n\n（第一次点只把这一项变成红字确认，不发任何请求；第二次点才真删。）')
          items.push(h('button', {
            key: 'delete', type: 'button',
            className: 'dsh-git-menu-item dsh-git-menu-danger',
            title: dangerTitle,
            disabled: busyNow,
            onClick: function (event) {
              stopEvent(event)
              if (armed !== true) { setArm('delete:' + at); return }
              runRepoAction(function () { return props.onRepoDelete(at) }, at)
            },
          }, armed
            ? '确认删除整个文件夹 ' + repoShortName(labels, at)
            : '真实删除文件夹…'))
        }
        /* 菜单底部一行压暗小字：执行目录的完整路径（同一个工作区里几个仓库的短名
           可能一样，动手前最后看到的是路径而不是短名）。 */
        items.push(h('div', { key: 'sep-say', className: 'dsh-git-menu-sep' }))
        items.push(h('div', {
          key: 'say', className: 'dsh-git-menu-dim dsh-git-menu-pad dsh-git-repo-path',
          title: '执行目录：' + at,
        }, '执行目录：' + at))
        return items
      }

      const headMenuItems = function () {
        const hiddenList = Array.isArray(list.hidden) ? list.hidden : []
        const count = hiddenList.length
        /* 排除账（v0.5.0）：Host 的 readWorkspaceRepos 答复里的 `excluded`。它只服务
           两处 —— 这一项「已排除的目录（N）」与逐条取消排除；清单本身不受它影响
           （排除在扫描里生效，扫不到的仓库根本不在这份清单里）。 */
        const excludedList = Array.isArray(list.excluded) ? list.excluded : []
        const excludedSubItems = function () {
          const out = []
          for (let i = 0; i < excludedList.length; i += 1) {
            const one = excludedList[i]
            out.push(h('button', {
              key: 'ex:' + one, type: 'button', className: 'dsh-git-menu-item',
              title: one + '\n取消这一条排除：下一次扫描会重新扫进这个目录（连同它下面任意层级的子孙）',
              disabled: busy === true,
              onClick: function (event) {
                stopEvent(event)
                runRepoAction(function () {
                  return props.onRepoUnexclude(one).then(function () {
                    return { ok: true, text: '已取消排除：' + one + '\n下一次扫描会重新扫进这个目录（以及它下面任意层级的子孙）' }
                  })
                }, one, repoSaveProblem)
              },
            }, repoPathMidEllipsis(one, 44)))
          }
          return out
        }
        const subs = []
        for (let i = 0; i < count; i += 1) {
          const one = hiddenList[i]
          subs.push(h('button', {
            key: 'h:' + one, type: 'button', className: 'dsh-git-menu-item',
            title: one + '\n恢复这一个仓库：它回到清单里原来的分组（手动登记的仍算手动登记）。'
              + '恢复是账本动作，不做磁盘探测 —— 盘上已经不在的路径照样恢复，'
              + '它落回「已不存在」那一行，可以再用「从列表移除」清掉。',
            disabled: busy === true,
            onClick: function (event) {
              stopEvent(event)
              runRepoAction(function () { return props.onRepoUnhide(one) }, one)
            },
          }, repoShortName(labels, one)))
        }
        if (count > 0) subs.push(h('div', { key: 'sep-all', className: 'dsh-git-menu-sep' }))
        subs.push(h('button', {
          key: 'unhide-all', type: 'button', className: 'dsh-git-menu-item',
          title: count === 0
            ? '这个工作区没有隐藏的仓库'
            : '把 ' + String(count) + ' 个隐藏的仓库一次全部恢复（账本动作：盘上已经不在的照样恢复，落回「已不存在」那一行）',
          disabled: busy === true || count === 0,
          onClick: function (event) {
            stopEvent(event)
            runRepoAction(function () { return props.onRepoUnhideAll() }, '')
          },
        }, '全部恢复（' + String(count) + ' 条）'))
        return [
          h(MenuSub, {
            key: 'unhide',
            label: '显示隐藏的仓库',
            title: count === 0
              ? '这个工作区没有隐藏的仓库'
              : '逐条恢复被隐藏的仓库（共 ' + String(count) + ' 条）：点哪一条就恢复哪一条，'
                + '它们回到清单里原来的分组',
            disabled: busy === true || count === 0 || typeof props.onRepoUnhide !== 'function'
              || typeof props.onRepoUnhideAll !== 'function',
          }, subs),
          h('div', { key: 'sep-scan', className: 'dsh-git-menu-sep' }),
          h('button', {
            key: 'rescan', type: 'button', className: 'dsh-git-menu-item',
            title: '重新扫一遍这个工作区里的仓库（与面板 ⟳ 同一语义）：新 clone / 新 init 进来的目录不必重开面板就会出现；'
              + '读的是磁盘现在有什么，不是缓存的旧账',
            disabled: busy === true || typeof props.onRepoRescan !== 'function',
            onClick: function (event) {
              stopEvent(event)
              fireAndForget(function () {
                if (typeof props.onRepoRescan === 'function') props.onRepoRescan()
              })
              showNote(null)
            },
          }, '重新扫描仓库'),
          /* ── v0.5.0：在「重新扫描仓库」下面接上两项，都要先用弹窗挑一个本机目录
             （24b-dirpicker.js 的 DirPicker；交互照 ssh 工作区插件的「选择本地目录」）。

             · 添加仓库… —— 挑中的目录走 props.onAdd（与左栏「＋ 添加目录」输入框
               同一条 git/repos-save 的 add，同一套持久化）：有 .git 就进仓库清单，
               没有 .git 但存在就进「含仓库目录」，扫它的子孙。输入框还在，弹窗只是
               把「路径要自己敲对」这件事变成「点」。没有 onAdd 的调用方不画。
             · 添加排除目录… —— 挑中的目录进 excludedDirs，语义 = 排除它**及其任意级
               子孙**（host 的 find 剪枝，见 61-repos.js 的 reposExcludePrune）。
               没有 onRepoExclude 的调用方不画。 */
          typeof props.onAdd === 'function'
            ? h('button', {
              key: 'pick-add', type: 'button', className: 'dsh-git-menu-item',
              title: '打开「选择目录」弹窗挑一个目录，加进这个项目的仓库清单：\n'
                + '有 .git 的算一个仓库；没有 .git 但存在的目录进「含仓库目录」，扫描它下面的子孙仓库\n'
                + '（与左栏「＋ 添加目录」同一份持久清单，只是路径用点的）',
              disabled: busy === true,
              onClick: function (event) { stopEvent(event); openDirPicker('add', event) },
            }, '添加仓库…')
            : null,
          typeof props.onRepoExclude === 'function'
            ? h('button', {
              key: 'pick-exclude', type: 'button', className: 'dsh-git-menu-item',
              title: '打开「选择目录」弹窗挑一个目录，把它从扫描范围里排除：\n'
                + '它以及它下面任意层级的子孙都不会再被扫到（大目录树上也不再往里走）\n'
                + '手动登记过的仓库不受影响；排除项可以在这个菜单底下的「已排除的目录」里逐条撤销',
              disabled: busy === true,
              onClick: function (event) { stopEvent(event); openDirPicker('exclude', event) },
            }, '添加排除目录…')
            : null,
          /* 已有的排除项：二级菜单逐条列，点哪条就取消哪条（没有排除项时整项不画 ——
             一张永远空着的子菜单比少一项更糟）。 */
          excludedList.length > 0
            ? h(MenuSub, {
              key: 'excluded',
              label: '已排除的目录（' + String(excludedList.length) + '）',
              title: '这个工作区排除在扫描之外的目录（共 ' + String(excludedList.length) + ' 条）：'
                + '它们连同下面任意层级的子孙都不会被扫到。\n点哪一条就取消哪一条的排除，下一次扫描重新扫进去',
              disabled: busy === true || typeof props.onRepoUnexclude !== 'function',
            }, excludedSubItems())
            : null,
          h('div', { key: 'sep-say', className: 'dsh-git-menu-sep' }),
          h('div', { key: 'say', className: 'dsh-git-menu-dim dsh-git-menu-pad' },
            '隐藏 = 从仓库列表里收起（持久化在这个项目的插件配置里，换浏览器、换机器都还在）；'
            + '排除 = 连扫描都不进那个目录（它和它的子孙都不会被扫到）。两项都是账本动作，不做磁盘探测。'),
        ]
      }

      /* 标题行同时也是**隐藏仓库的找回入口**（v0.4.0）：右键这一行开的是标题行菜单
         （「显示隐藏的仓库 ›」+「重新扫描仓库」），折叠与展开两种状态都开 —— 收起
         时它正是唯一还在的一行，读者要找的那批仓库就藏在这行后面。窗口开不开仍由
         canMenu 决定（配置页那两处不传回调 = 一个手势都不多）。
         有隐藏项时名字后面挂一枚压暗小字「隐藏 M」（M = 账上的条数，N=仓库 N 是
         **可见**仓库数 —— 隐藏的不算，这是 PRD 定的口径）；悬停说清怎么恢复。 */
      const hiddenNow = Array.isArray(list.hidden) ? list.hidden : []
      const headTitle = (folded ? '展开仓库列表' : '收起仓库列表（' + (picking ? '本页正在编辑的仓库' : '当前生效仓库') + '仍显示在标题行）')
        + (canMenu === true
          ? '\n右键这一行：显示隐藏的仓库 / 重新扫描仓库 / 添加仓库 / 添加排除目录'
            + (Array.isArray(list.excluded) && list.excluded.length > 0
              ? '（已排除 ' + String(list.excluded.length) + ' 个目录）'
              : '')
          : '')
      rows.push(h('div', {
        key: 'repo-head',
        className: 'dsh-git-repo-head',
        title: headTitle,
        onClick: function () { setFolded(!folded) },
        onContextMenu: canMenu === true
          ? function (event) { openMenu('head', '', event) }
          : undefined,
      },
        h('span', { key: 'c', className: 'dsh-git-repo-caret' + (folded ? ' dsh-git-repo-caret-off' : '') },
          h(Icon, { name: 'down', size: 10 })),
        h('span', { key: 'i', className: 'dsh-git-repo-head-ico' }, h(Icon, { name: 'repo', size: 12 })),
        h('span', { key: 't', className: 'dsh-git-repo-head-name' }, '仓库 ' + String(shown.length)),
        hiddenNow.length > 0
          ? h('span', {
            key: 'hid', className: 'dsh-git-repo-hid',
            title: '已隐藏 ' + String(hiddenNow.length) + ' 个仓库：右键这一行可以逐条恢复或全部恢复',
          }, '隐藏 ' + String(hiddenNow.length))
          : null,
        foldNow,
        list.phase === 'scanning' || list.phase === 'idle'
          ? h('span', { key: 's', className: 'dsh-git-repo-note' }, '正在扫描…')
          : (list.phase === 'failed'
            ? h('span', { key: 'f', className: 'dsh-git-repo-note' }, '扫描失败')
            : (list.note.length > 0 ? h('span', { key: 'n', className: 'dsh-git-repo-note', title: list.note }, '…') : null))))

      /* 菜单浮层与块内 note：先算出来，折叠态与展开态都要挂（收起来时也要能恢复
         隐藏项、也要看得到刚才那一步的成败）。

         两个开关只在这一处拨（v0.6.1 的「右键菜单一移就没」）：
         · closeOnScroll:false —— 别让滚动关掉它。ContextMenu 的滚动监听挂在 document
           捕获阶段，页面上任何一处滚动（对话流输出、DSH 侧栏、这一栏自己的列表）都会
           落到它身上，一律关掉就是「鼠标一移开那一行、或想把鼠标挪进菜单点字，菜单就
           没了」。仓库树菜单是就地操作，读者要的是「打开后稳在那儿」；滚动后它留在
           原处（光标锚的浮层只对那一刻的光标负责），要收起就点外面 / Esc / 点一项。
         · consumeClick:true —— 点外面关掉时把这一下点击吃掉。否则 pointerdown 一关、
           菜单卸载，这一下的 click 就落到底下那一行仓库上：切生效仓库 + 整树重读，
           慢盘 8~10 秒，观感是「菜单没了、面板卡住」。
         其它调用方（提交行 / 分支行 / 推送 / fetch / pull / rebase / 分支卡 / worktree）
         都不传这两个开关，行为与从前逐字节相同。 */
      const menuNode = menu === null ? null : h(ContextMenu, {
        key: 'repo-menu', open: true, x: menuPos.left, y: menuPos.top,
        closeOnScroll: false, consumeClick: true,
        onClose: function () { setMenu(null); setArm('') },
      }, menu.kind === 'row' ? rowMenuItems(menu.path) : headMenuItems())
      const pickerNode = picker === null ? null : h('div', {
        key: 'repo-picker',
        className: 'dsh-git-switch dsh-git-repo-picker',
        style: { left: String(pickerPos.left) + 'px', top: String(pickerPos.top) + 'px' },
        ref: function (node) { pickerBox.node = node },
      }, h(BranchPicker, {
        sessionId: sessionId,
        repo: picker.path,
        mode: 'panel',
        /* 生效仓库另外递给它做双侧缓存失效（BranchPicker 的 request 会带上
           appliedRepo）：动作在被右键那一行的目录里执行，而面板的 refs / status
           是按生效仓库缓存的 —— 两边一起作废，否则切完分支行上的小字还是旧账。 */
        appliedRepo: effective,
        /* 未提交改动数客户端对非生效仓库没有读数，递 0 —— 切换器天生是「先试，
           被 git 拒了再给『暂存改动并切到 X』」那两段，不前置读（与 worktree 行
           的「切换分支…」同一条）。 */
        dirty: 0,
        onDone: function () { setPicker(null) },
        onClose: function () { setPicker(null) },
      }))
      /* 「选择目录」弹窗（v0.5.0）：与菜单、分支切换器同为浮层，折叠态与展开态都要
         挂（标题行菜单在折叠态同样能开）。
         默认路径 = 生效仓库 → 会话工作区（理由见 24b-dirpicker.js 顶上那一段：这一栏
         管的是这个项目的仓库清单，打开就该落在项目里）。 */
      const dirPickNode = dirPick === null ? null : h(DirPicker, {
        key: 'repo-dirpick',
        sessionId: sessionId,
        start: effective.length > 0 ? effective : workspaceOf(sessionId),
        purpose: dirPick.mode === 'add'
          ? '添加仓库：挑一个目录加进这个项目的仓库清单'
          : '添加排除目录：挑一个目录，它连同下面任意层级的子孙都不再被扫描',
        busy: busy === true,
        x: dirPick.x,
        y: dirPick.y,
        onPick: pickDir,
        onClose: function () { setDirPick(null) },
      })
      const noteNode = note === null ? null : h('div', {
        key: 'repo-note',
        className: 'dsh-git-repo-msg ' + (note.ok === true ? 'dsh-git-repo-msg-ok' : 'dsh-git-repo-msg-bad'),
        title: note.ok === true ? '这一步完成了（点一下收起这句话）' : '这一步没成（点一下收起这句话）',
        onClick: function () { showNote(null) },
      }, note.text)

      if (folded) {
        /* 折叠态：清单行全收起，但标题行的右键（恢复隐藏项 / 重新扫描）与结果
           都要有地方待着 —— 菜单挂在浮层里（fixed 定位，挂哪都不占版面），note
           跟着块走。 */
        if (noteNode !== null) rows.push(noteNode)
        if (menuNode !== null) rows.push(menuNode)
        if (pickerNode !== null) rows.push(pickerNode)
        if (dirPickNode !== null) rows.push(dirPickNode)
        return h('div', { className: 'dsh-git-repo-box' }, rows)
      }

      /* 「全部」在列表最前面。单击和 Ctrl+单击都是全选语义（需求如此：多选时再点
         「全部」就是全选）；它永远不改生效仓库 —— 生效仓库只跟某个仓库行的单击走。
         受控单选没有「一起看」的形态（配置一次只写得了一个仓库），整行不给。 */
      if (!picking) rows.push(h('div', {
        key: 'repo-all',
        className: 'dsh-git-repo-row' + (allOn ? ' dsh-git-repo-sel' : ''),
        title: '一起显示列表里所有仓库' + (pane === 'log' ? '的分支' : '的变更')
          + '（Ctrl+单击仓库行可以只挑几个；不改变当前生效仓库）',
        onClick: function () { props.onAll() },
      },
        h('span', { key: 'm', className: 'dsh-git-repo-mark' }),
        /* 图标列空着占位：「全部」不是仓库，不配仓库图标，但名字要和下面仓库行的
           名字对齐成一列。 */
        h('span', { key: 'g', className: 'dsh-git-repo-glyph' }),
        h('span', { key: 'n', className: 'dsh-git-repo-name' }, '全部'),
        h('span', { key: 'c', className: 'dsh-git-repo-dim' }, String(shown.length))))

      /* 一行仓库的画法抽成一个局部函数：平铺与分组两条路径共用同一份行构造，
         行本身的行为（点选、Ctrl 多选、wt 小标、× 删除）与从前一字不差。 */
      const repoRowEl = function (path) {
        const isCur = path === effective
        const picked = selection.indexOf(path) >= 0
        const manual = list.manual.indexOf(path) >= 0
        /* .git 是文件的仓库（worktree / 子模块）：名字旁一枚暗色「wt」小标 —— 它
            不是独立仓库，配置它的提交身份/远端会改到链接那头的版本库，扫一眼分得清。
            missing 行（目录已不在）不加：那一行说的已经是另一件事。 */
        const linked = list.links.indexOf(path) >= 0
        return h('div', {
          key: 'repo:' + path,
          className: 'dsh-git-repo-row'
            + (isCur ? ' dsh-git-repo-cur' : '')
            + (picked ? ' dsh-git-repo-sel' : ''),
          title: path + (isCur ? '\n当前生效仓库：历史、提交、推送都作用在这里' : '')
            + (linked ? '\n.git 是链接文件（git worktree 或子模块）' : '')
            + (picking
              ? '\n单击 = 选中为本页正在编辑的仓库（提交身份、远端、换行符都改它；不改生效仓库）'
              : '\n单击 = 切换为生效仓库；Ctrl+单击 = 加入/移出多选')
            + (canMenu === true
              ? '\n右键 = 就地操作这一行（设为生效仓库 / 去变更页提交 / 切换分支 / 取回 / 拉取 / 推送 / 复制路径 / 隐藏 / 从列表移除 / 真实删除文件夹）'
              : ''),
          onClick: function (event) {
            if (picking) { props.onSingle(path); return }
            if (event != null && (event.ctrlKey === true || event.metaKey === true)) {
              toggleRepoSelection(sessionId, pane, path)
              return
            }
            props.onSingle(path)
          },
          /* v0.4.0：右键这一行 = 就地干活（换分支 / 取回 / 拉取 / 推送 / 去变更页
             提交 / 复制路径 / 隐藏 / 从列表移除 / 真实删除）。单击仍然只是「选」，
             两句话在行悬停里钉开来说。canMenu 没开时连这个手势都不挂（老调用方
             逐字节不变）。 */
          onContextMenu: canMenu === true
            ? function (event) { openMenu('row', path, event) }
            : undefined,
        },
          h('span', { key: 'm', className: 'dsh-git-repo-mark' }, isCur ? '●' : ''),
          h('span', { key: 'g', className: 'dsh-git-repo-glyph' }, h(Icon, { name: 'repo', size: 12 })),
          h('span', { key: 'n', className: 'dsh-git-repo-name' }, repoShortName(labels, path)),
          linked ? h('span', {
            key: 'wt', className: 'dsh-git-repo-wt',
            title: '.git 是链接文件（git worktree 或子模块）',
          }, 'wt') : null,
          manual ? h('button', {
            key: 'x', type: 'button', className: 'dsh-git-repo-x',
            title: '从列表移除（手动登记的仓库才能移除）',
            onClick: function (event) { stopEvent(event); removeOne(path) },
          }, '×') : null)
      }

      /* 组头行：压暗小字 + 文件夹图标 + 短名（title=完整路径）。登记目录的组头是
         持久登记项，带一枚 × 就地可移除 —— 走的还是 git/repos-save 的 remove，
         Host 会从两份清单里幂等地删；「工作区」「手动登记」只是分组的衍生物、不是
         登记项，组头不带 ×。 */
      const groupHeadEl = function (group) {
        const isDir = group.dir !== null
        const isWs = group.key === GROUP_WS_KEY
        return h('div', {
          key: 'ghead:' + group.key,
          className: 'dsh-git-repo-ghead',
          title: isDir ? group.dir
            : (isWs ? workspaceOf(sessionId) : '工作区之外手动登记的仓库'),
        },
          h('span', { key: 'm', className: 'dsh-git-repo-mark' }),
          h('span', { key: 'g', className: 'dsh-git-repo-glyph' }, h(Icon, { name: 'folder', size: 11 })),
          h('span', { key: 'n', className: 'dsh-git-repo-gname' },
            isDir ? repoBaseName(group.dir) : (isWs ? '工作区' : '手动登记')),
          isDir ? h('button', {
            key: 'x', type: 'button', className: 'dsh-git-repo-x',
            title: '移除这个登记目录（分组随之取消；手动登记过的仓库不受影响）',
            onClick: function (event) { stopEvent(event); removeOne(group.dir) },
          }, '×') : null)
      }

      /* 登记目录组一个仓库都没扫到时的占位行：压暗一句说明，不是仓库行 —— 没有
         onClick、没有 ×（移除登记走组头那枚），样式也不给手型与 hover
         （.dsh-git-repo-gempty）。没有它，「目录登记了但仓库没扫到」就只剩组头
         孤零零一行，读者分不清底下是空的还是漏画的。 */
      const groupEmptyEl = function (group) {
        return h('div', {
          key: 'gempty:' + group.key,
          className: 'dsh-git-repo-gempty',
          title: group.dir + '\n这个登记目录下没扫到 git 仓库（可能被扫描跳过名单挡掉，或超出数量上限）',
        },
          h('span', { key: 'm', className: 'dsh-git-repo-mark' }),
          h('span', { key: 'g', className: 'dsh-git-repo-glyph' }),
          h('span', { key: 'n', className: 'dsh-git-repo-name' }, '没扫到仓库'))
      }

      /* 平铺还是分组：登记过「含仓库目录」就走分组 —— 组头是登记项在界面上唯一的
         落点，一个仓库都没扫到时它也必须画得出来（空组组头底下跟一行压暗的占位，
         见 groupEmptyEl）；没登记目录时与从前同一条线：两组起才出现组头，≤1 组
         照旧平铺、一字不差（零视觉回归）。组内行的顺序仍是清单本身的顺序。 */
      const groups = repoGroupsOf(workspaceOf(sessionId), list, shown)
      if (list.dirs.length > 0 || groups.length > 1) {
        for (let g = 0; g < groups.length; g += 1) {
          rows.push(groupHeadEl(groups[g]))
          const paths = groups[g].paths
          if (paths.length === 0) { rows.push(groupEmptyEl(groups[g])); continue }
          for (let i = 0; i < paths.length; i += 1) rows.push(repoRowEl(paths[i]))
        }
      } else {
        for (let i = 0; i < shown.length; i += 1) rows.push(repoRowEl(shown[i]))
      }

      /* 手动登记过、目录已经不在（或不再是仓库）的路径：留一行、压暗、能移除 ——
       持久化的清单要容错，删掉的目录不能把面板弄崩，也不该无声消失。 */
      for (let i = 0; i < list.missing.length; i += 1) {
        const path = list.missing[i]
        rows.push(h('div', {
          key: 'gone:' + path,
          className: 'dsh-git-repo-row dsh-git-repo-gone',
          title: path + '\n这个目录已经不存在（或不再是 git 仓库）'
            + (canMenu === true
              ? '\n右键 = 复制路径 / 隐藏这一行 / 从列表移除（目录不在了，没有可删的文件夹）'
              : ''),
          /* missing 行的右键（v0.4.0）：只留「复制路径 / 隐藏 / 从列表移除」——
             依赖 git 与磁盘的四项照画但置灰（禁用不是藏起来），悬停说明原因。 */
          onContextMenu: canMenu === true
            ? function (event) { openMenu('row', path, event) }
            : undefined,
        },
          h('span', { key: 'm', className: 'dsh-git-repo-mark' }, ''),
          h('span', { key: 'g', className: 'dsh-git-repo-glyph' }, h(Icon, { name: 'repo', size: 12 })),
          h('span', { key: 'n', className: 'dsh-git-repo-name' }, repoShortName(labels, path)),
          h('span', { key: 'gone', className: 'dsh-git-repo-dim' }, '已不存在'),
          h('span', {
            key: 'x', className: 'dsh-git-repo-x', title: '从列表移除',
            onClick: function (event) { stopEvent(event); removeOne(path) },
          }, '×')))
      }

      rows.push(adding
        ? h('div', { key: 'repo-add-row', className: 'dsh-git-repo-addrow' },
            h('input', {
              key: 'i', className: 'dsh-git-repo-input', autoFocus: true,
              placeholder: '仓库或含仓库的目录，绝对路径',
              value: draft,
              onChange: function (event) { setDraft(event.target.value) },
              onKeyDown: function (event) {
                if (event.key === 'Enter') submitAdd()
                if (event.key === 'Escape') { setAdding(false); setDraft(''); setProblem('') }
              },
            }),
            h('button', {
              key: 'ok', type: 'button', className: 'dsh-git-btn dsh-git-repo-ok',
              disabled: busy || draft.trim().length === 0, onClick: submitAdd,
            }, busy ? '…' : '添加'))
        : h('div', {
            key: 'repo-add', className: 'dsh-git-repo-add', title: '把一个 git 仓库、或一个里面嵌着仓库的目录加进这个项目的列表（持久保存；目录自己不必是仓库）',
            onClick: function () { setAdding(true); setProblem('') },
          },
            h('span', { key: 'p', className: 'dsh-git-repo-mark' }, '＋'),
            h('span', { key: 'n', className: 'dsh-git-repo-name dsh-git-dim' }, '添加目录')))

      if (problem.length > 0) {
        rows.push(h('div', { key: 'repo-problem', className: 'dsh-git-repo-problem' }, problem))
      }
      /* 块内 note（v0.4.0）：动作的成败写在这里，点一下收起 —— 与 worktree 块的清除
         报账同一格调（仓库块是辅助信息，它的失败不上面板顶部错误横幅）。垫在动作
         行下面：清单是主角，这句话是脚注。 */
      if (noteNode !== null) rows.push(noteNode)
      /* 两副浮层垫最后（fixed 定位，挂哪都不占版面）：菜单与分支切换器。 */
      if (menuNode !== null) rows.push(menuNode)
      if (pickerNode !== null) rows.push(pickerNode)
      if (dirPickNode !== null) rows.push(dirPickNode)
      /* 整块收进一个容器（.dsh-git-repo-box，46-css.js）：仓库行和下面分支树的行
         原来是同一种平铺行，读者分不出「上面在切仓库、下面在看分支」。 */
      return h('div', { className: 'dsh-git-repo-box' }, rows)
    }
