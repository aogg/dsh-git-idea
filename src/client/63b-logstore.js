    /* ── 历史页提交列表（git/graph 答复）的 localStorage 首帧垫底账 ──

       63-storedlists.js 那三层（分支树 / worktree / 仓库清单）垫住的是左栏，中间的
       提交列表一直没垫：内存里的 graph 每次刷新都从 null 开始，进历史页 / 切回历史页
       / 刷新页面时首帧只能是「正在读取提交历史…」，要等 git/graph 回来才有内容；而
       宿主 60-reads.js 的 cached() 只是进程内 Promise 账，DSH 重启或页面刷新后照样
       冷读一次 git log（实测本仓库 200 条带 %b 的答复约 210KB、git log 约 40ms，
       真机上还要加 shell 起进程 / 沙箱 / ssh 往返的代价）。所以照 62-branchstate.js
       与 63-storedlists.js 的同一套先例，给这条答复垫一层盘账。

       存储形状：{ [repo + '\u0000' + sig]: { repo, sig, page, data, bytes, at } }
         · repo —— 仓库绝对路径（宿主答复里的 repo，即 logged.cwd），一格一仓，多仓
           互不串味；
         · sig  —— 查询签名，覆盖 ref / allRefs / search / regex / caseSensitive /
           author / since / until / path（口径见 logGraphTag）。与宿主 64-history.js
           的 graphTag 比，字段集刻意**少了 maxCount 一段**（理由见下面「为什么
           maxCount 不进签名主体」）—— 后来人别把这当成笔误去「对齐」，对齐就会毁掉
           page 的语义；
         · page —— 这份答复是「向 git 要了多少条」（宿主答复的 maxCount），不是数组
           长度：加载更多只改它，见下面 maxCount 那一段；
         · data —— git/graph 的 ok 答复规范化后的本体（只留渲染真正读的字段）；
         · bytes —— 这一格序列化后的长度（写入时量一次，读入时缺了就地补），字节预算
           按它求和，免得每次答复都为算预算把整表重新序列化一遍；
         · at   —— 写入时刻（不设 TTL，只作记录）。

       四条铁律（与 62 / 63 一字不差）：
       1. 首帧只画、不拦读：内存账没有这个仓库的答复时先把盘上那份 setGraph 画出来，
          git/graph 每次照发、不省读、不加轮询与定时器，答复一到整份覆盖。
       2. 纯读：get 只服务「画」，绝不把盘账写回任何内存账 —— 写回去就等于让某次读
          被跳过。
       3. 失效：答复 ok:false（仓库没了 / git 出错）删该仓该签名那一格并落盘；运输层
          失败（请求本身抛错）不删，让下次刷新还有垫底。
       4. 不替读者选：盘账只喂 setGraph 与列表首帧，selected / 选中行 / 提交详情一律
          不凭缓存决定 —— 等真答复里还有 pickedCommit 才保留选中并读详情。

       ── 为什么 maxCount 不进签名主体 ──
       签名进的是「问什么历史」，「一次要多少条」只是同一个问题的分页长度。加进签名
       的话：读者点一次「加载更多」（200→400）就换一格键，之前 200 条那份当场作废，
       刷新后一条都垫不上；反过来 400→200（刷新后 maxCount 回到 PAGE_COMMITS）也不
       命中。所以 page 单独记：get 只在「盘上那份 page ≥ 这次要的 maxCount」时命中
       （盘上要得比这次少，就可能缺后段提交，宁可当没垫 —— 与「不拿旧账冒充新账」
       同一条），命中后按 maxCount 把 commits / rows 截到前 N 条，hasMore 按
       「盘上还有更多 或 被截掉了」给。截断与宿主自己的分页边界同一形态：被截掉的后
       段就是分页外面，边线照样从页尾出去。

       ── 容量与配额 ──
       一条答复可能很大（含 %b 正文），localStorage 全域约 5MB：
         · 每仓最多 2 个签名（LOG_GRAPH_MAX_PER_REPO），全局最多 8 格
           （LOG_GRAPH_MAX_ENTRIES），LRU：先删再插队尾，淘汰从队首开始；
         · 单格序列化长度超过 1.5M（LOG_GRAPH_MAX_ENTRY_BYTES）就不写盘；
         · 全表序列化长度超过 3M（LOG_GRAPH_TOTAL_BYTES）就按队首淘汰到预算内；
         · 写盘走 writeStoredJSON（10-state.js），localStorage 不存在 / 抛异常一律
           静默只留内存 —— 与持久化层出现之前一字不差。
       长度按 JSON 串的字符数算（浏览器配额也按字符数计），阈值留了余量。

       ── 读入清洗 ──
       localStorage 是谁都能写的一块地：条目必须是「repo 非空、sig 是字符串、page 是
       正数、data 是 ok:true 且 commits/rows 逐项合法的答复」，行数与 commits 数必须
       相等（GraphCanvas 按 commits 的下标取 rows[i].edges，差的整条丢）。畸形条目整条
       丢弃，绝不让它进渲染管线。put 也走同一个清洗：盘上永远只有一种形状，内容去重
       的逐字比较才有意义。 */

    /* 键名与容量（口径见上）。阈值按 JSON 字符数：单条 1.5M、全表 3M。 */
    const LOG_GRAPH_KEY = 'dsh.git-idea.log-graph'
    const LOG_GRAPH_MAX_ENTRIES = 8
    const LOG_GRAPH_MAX_PER_REPO = 2
    const LOG_GRAPH_MAX_ENTRY_BYTES = 1500000
    const LOG_GRAPH_TOTAL_BYTES = 3000000

    /* 查询签名：只描述「问的是哪一段历史」，不含时间戳。
       字段集与宿主 64-history.js 的 graphTag **前九段逐项同序**，但**刻意不写
       maxCount 那一段**：分页长度记在格子的 page 上（见文件头「为什么 maxCount 不
       进签名主体」）。这一处差异是有意的，后来人别「对齐」掉。 */
    function logGraphTag(request) {
      const input = request == null ? {} : request
      const part = function (value) { return typeof value === 'string' ? value : '' }
      return 'graph|' + [
        input.allRefs === true ? '1' : '0',
        part(input.ref),
        part(input.search),
        input.regex === true ? 're' : '',
        input.caseSensitive === true ? 'cs' : '',
        part(input.author),
        part(input.since),
        part(input.until),
        part(input.path),
      ].join('\u0001')
    }

    /* 一格账的键：仓库路径 + 签名。两者都不含 \u0000，拼接可逆（诊断时按它切）。 */
    function logGraphKey(repo, sig) {
      return repo + '\u0000' + sig
    }

    /* ── 读入清洗：一条提交 ──
       hash 必须非空（列表的 key 与图的查表都靠它），parents 必须是字符串数组
       （宿主 layoutGraph 读的就是它，畸形会画出错线）。其余展示字段缺了算空串 ——
       留 short / email 两格是为了「垫底那一帧」与「真答复那一帧」渲染结果一字不差。 */
    function sanitizeLogGraphCommit(raw) {
      if (raw == null || typeof raw !== 'object') return null
      const hash = text(raw.hash)
      if (hash.length === 0) return null
      if (!Array.isArray(raw.parents)) return null
      const parents = []
      for (let i = 0; i < raw.parents.length; i += 1) {
        const parent = raw.parents[i]
        if (typeof parent !== 'string' || parent.length === 0) return null
        parents.push(parent)
      }
      return {
        hash: hash,
        short: text(raw.short),
        author: text(raw.author),
        email: text(raw.email),
        date: text(raw.date),
        subject: text(raw.subject),
        refs: text(raw.refs),
        parents: parents,
        body: text(raw.body),
      }
    }

    /* ── 读入清洗：图的一行（lane + 出边）──
       50-log.js 的 GraphCanvas 逐行读 rows[i].lane、rows[i].edges[k].hash/.lane/
       .dashed：lane 不是非负有限数、edges 不是数组、任一出边缺 hash 或 lane 的，
       整条账丢弃 —— 宁可不垫，也不拿一条会画崩的账喂渲染。 */
    function sanitizeLogGraphRow(raw) {
      if (raw == null || typeof raw !== 'object') return null
      if (typeof raw.lane !== 'number' || !isFinite(raw.lane) || raw.lane < 0) return null
      if (!Array.isArray(raw.edges)) return null
      const lane = Math.floor(raw.lane)
      const edges = []
      for (let i = 0; i < raw.edges.length; i += 1) {
        const edge = raw.edges[i]
        if (edge == null || typeof edge !== 'object') return null
        const hash = text(edge.hash)
        if (hash.length === 0) return null
        if (typeof edge.lane !== 'number' || !isFinite(edge.lane) || edge.lane < 0) return null
        const out = { hash: hash, lane: Math.floor(edge.lane) }
        /* dashed 只在为真时留键：两个宿主布局函数里只有一个会写它，畸形账里的
           任何真值都按「虚线」算（与渲染侧 edge.dashed === true 同一口径）。 */
        if (edge.dashed === true) out.dashed = true
        edges.push(out)
      }
      return { lane: lane, edges: edges }
    }

    /* ── 读入清洗：整份 git/graph 答复 ──
       只收 ok:true、repo 非空、commits 与 rows 等长且逐项合法的；字段投影到渲染真
       正读的那几个（49 行 CommitList / GraphCanvas 的清单）：commits、rows、lanes、
       hasMore、unborn、repo、currentBranch、ref、allRefs、maxCount。unborn（还没
       第一个提交的仓库）必须留着 —— 丢了会把「空历史」说成「没有匹配的提交」。 */
    function sanitizeLogGraphData(raw) {
      if (raw == null || typeof raw !== 'object' || raw.ok !== true) return null
      if (!Array.isArray(raw.commits) || !Array.isArray(raw.rows)) return null
      if (raw.rows.length !== raw.commits.length) return null
      const repo = text(raw.repo)
      if (repo.length === 0) return null
      const commits = []
      for (let i = 0; i < raw.commits.length; i += 1) {
        const commit = sanitizeLogGraphCommit(raw.commits[i])
        if (commit === null) return null
        commits.push(commit)
      }
      const rows = []
      for (let i = 0; i < raw.rows.length; i += 1) {
        const row = sanitizeLogGraphRow(raw.rows[i])
        if (row === null) return null
        rows.push(row)
      }
      if (typeof raw.lanes !== 'number' || !isFinite(raw.lanes) || raw.lanes <= 0) return null
      const data = {
        ok: true,
        repo: repo,
        currentBranch: typeof raw.currentBranch === 'string' ? raw.currentBranch : null,
        ref: text(raw.ref),
        allRefs: raw.allRefs === true,
        commits: commits,
        rows: rows,
        lanes: Math.floor(raw.lanes),
        hasMore: raw.hasMore === true,
        maxCount: typeof raw.maxCount === 'number' && isFinite(raw.maxCount) && raw.maxCount > 0
          ? Math.floor(raw.maxCount)
          : commits.length,
      }
      if (commits.length === 0 && raw.unborn === true) data.unborn = true
      return data
    }

    /* ── 读入清洗：一格盘账 ── */
    function sanitizeLogGraphEntry(raw) {
      if (raw == null || typeof raw !== 'object') return null
      const repo = text(raw.repo)
      if (repo.length === 0) return null
      if (typeof raw.sig !== 'string') return null
      if (typeof raw.page !== 'number' || !isFinite(raw.page) || raw.page <= 0) return null
      const data = sanitizeLogGraphData(raw.data)
      if (data === null) return null
      /* 答复里的仓库必须与这一格记的仓库一致：手改 / 旧版本写下的账可能把 A 仓库的
         提交塞进 B 仓库的格子里 —— 那种账画出来就是「换仓不画错」的反例，整条丢。
         （panel 写入时两者同源：replyRepo = 答复的 repo，sanitize 也沿用同一个值。） */
      if (data.repo !== repo) return null
      const entry = {
        repo: repo,
        sig: raw.sig,
        page: Math.floor(raw.page),
        data: data,
        at: typeof raw.at === 'number' && isFinite(raw.at) ? raw.at : 0,
      }
      /* 字节账：盘上带就用（写入时量的），旧账 / 手写账没带就当场量一次 —— 只在读入
         这唯一一次付这笔钱，之后字节预算按这个数求和，不再整表序列化。 */
      entry.bytes = typeof raw.bytes === 'number' && isFinite(raw.bytes) && raw.bytes > 0
        ? Math.floor(raw.bytes)
        : JSON.stringify(entry).length
      return entry
    }

    /* ── 命中后的截断：盘上 page 更大时按这次要的 maxCount 取前 N 条 ──
       列表与图同行数（清洗已保证），两张一起截；hasMore 为真意味着「后面还有」，
       被截掉的那一段也算还有。 */
    function sliceLogGraphData(data, maxCount) {
      const asked = Math.floor(maxCount)
      const out = Object.assign({}, data)
      out.maxCount = asked
      if (data.commits.length <= asked) return out
      out.commits = data.commits.slice(0, asked)
      out.rows = data.rows.slice(0, asked)
      out.hasMore = true
      return out
    }

    /* ── 这一层：懒加载一次、纯读、读写各带清洗与 LRU ──
       与 createStoredListLayer 同一套骨架；这里没复用那个工厂，是因为多两件它没有
       的东西：一格一仓一签名的键（工厂只有 name 一个维度）、以及 page / 字节预算。 */
    const logGraphStored = (function () {
      let map = null
      /* 懒加载一次：第一次用到才碰 localStorage，之后以内存这份为准。store 拿不到
         （还没人交 doc、或 localStorage 被私隐模式拒了）回 null，调用方各自回落到
         「没有垫底」——下一次再试（不缓存这个空结果）。 */
      function readMap() {
        if (map !== null) return map
        if (localStore(null) == null) return null
        const parsed = readStoredJSON(LOG_GRAPH_KEY, null)
        const clean = {}
        if (parsed != null && typeof parsed === 'object') {
          const keys = Object.keys(parsed)
          for (let i = 0; i < keys.length; i += 1) {
            const entry = sanitizeLogGraphEntry(parsed[keys[i]])
            if (entry === null) continue
            clean[logGraphKey(entry.repo, entry.sig)] = entry
          }
        }
        map = clean
        return map
      }
      /* 交给 doc 并当场把账读进来（loadStoredLists 同一排，见 80-panel.js 的挂载
         effect）：随后的首帧垫底读就能命中。 */
      function load(doc) {
        localStore(doc)
        readMap()
      }
      /* 纯读：只服务「画」，不写内存、不写盘、不拦读。盘上 page 比这次要的少就当
         没垫（可能缺后段提交），够就按 maxCount 截断。 */
      function get(repo, sig, maxCount) {
        if (repo == null || typeof repo !== 'string' || repo.length === 0) return null
        if (typeof sig !== 'string') return null
        if (typeof maxCount !== 'number' || !isFinite(maxCount) || maxCount <= 0) return null
        const stored = readMap()
        if (stored === null) return null
        const hit = stored[logGraphKey(repo, sig)]
        if (hit == null || hit.data == null) return null
        if (!(hit.page >= Math.floor(maxCount))) return null
        return sliceLogGraphData(hit.data, maxCount)
      }
      /* 写入（每次 ok:true 答复）：先清洗，与盘上现账逐字一致就不写（连 LRU 位置都
         不动）；盘上那份 page 更大就留着（它包含这次这份，多一页的读者还会用到它）。
         然后 LRU（每仓 2 格 / 全局 8 格）、字节预算（单格 1.5M / 全表 3M），最后落盘。 */
      function put(repo, sig, asked, reply) {
        if (repo == null || typeof repo !== 'string' || repo.length === 0) return
        if (typeof sig !== 'string') return
        const data = sanitizeLogGraphData(reply)
        if (data === null) return
        const stored = readMap()
        if (stored === null) return
        const wanted = typeof asked === 'number' && isFinite(asked) && asked > 0 ? Math.floor(asked) : data.maxCount
        const page = data.maxCount > 0 ? data.maxCount : wanted
        if (!(page > 0)) return
        const key = logGraphKey(repo, sig)
        const existing = stored[key]
        if (existing != null) {
          if (existing.page > page) return
          if (existing.page === page && sameStoredJSON(existing.data, data)) return
        }
        const entry = { repo: repo, sig: sig, page: page, data: data, at: Date.now() }
        /* 单格预算：这一格只量这一次（bytes 自量时不含 bytes 这个键本身，差十几个
           字符；预算对 5M 全域留了 2M 余量，这点偏差无意义）。 */
        entry.bytes = JSON.stringify(entry).length
        if (entry.bytes > LOG_GRAPH_MAX_ENTRY_BYTES) return
        delete stored[key]
        stored[key] = entry
        /* 每仓上限：从队首删起，新写的那格在队尾，永远最后才轮到。
           全局上限同理。 */
        let keys = Object.keys(stored)
        let repoCount = 0
        for (let i = 0; i < keys.length; i += 1) if (stored[keys[i]].repo === repo) repoCount += 1
        for (let i = 0; i < keys.length && repoCount > LOG_GRAPH_MAX_PER_REPO; i += 1) {
          if (stored[keys[i]] === entry) continue
          if (stored[keys[i]].repo !== repo) continue
          delete stored[keys[i]]
          repoCount -= 1
        }
        keys = Object.keys(stored)
        while (keys.length > LOG_GRAPH_MAX_ENTRIES) {
          delete stored[keys[0]]
          keys = keys.slice(1)
        }
        /* 字节预算：各格的长度在写入时量过、读入时旧账补量过（entry.bytes），这里只做
           加法 —— 不再为算预算把整表序列化一遍（历史答复在 watch 自动重读时每来一份都
           要过这里）。从队首淘汰到预算内，新那格不算淘汰候选。 */
        let total = 0
        let remaining = keys.length
        for (let i = 0; i < keys.length; i += 1) {
          const hit = stored[keys[i]]
          if (!(hit.bytes > 0)) hit.bytes = JSON.stringify(hit).length
          total += hit.bytes
        }
        for (let i = 0; i < keys.length && total > LOG_GRAPH_TOTAL_BYTES && remaining > 1; i += 1) {
          if (stored[keys[i]] === entry) continue
          total -= stored[keys[i]].bytes
          delete stored[keys[i]]
          remaining -= 1
        }
        writeStoredJSON(LOG_GRAPH_KEY, stored)
      }
      /* 失效（答复 ok:false）：该仓该签名（不分 page）全删并落盘；没有这一格就不白
         写一次盘。 */
      function drop(repo, sig) {
        if (repo == null || typeof repo !== 'string' || repo.length === 0) return
        if (typeof sig !== 'string') return
        const stored = readMap()
        if (stored === null) return
        const keys = Object.keys(stored)
        let removed = false
        for (let i = 0; i < keys.length; i += 1) {
          const hit = stored[keys[i]]
          if (hit.repo !== repo || hit.sig !== sig) continue
          delete stored[keys[i]]
          removed = true
        }
        if (removed) writeStoredJSON(LOG_GRAPH_KEY, stored)
      }
      return { load: load, get: get, put: put, drop: drop }
    })()
