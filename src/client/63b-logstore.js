    /* ── 历史页提交列表（git/graph 答复）的 localStorage 首帧垫底账 ──

       63-storedlists.js 那三层（分支树 / worktree / 仓库清单）垫住的是左栏，中间的
       提交列表一直没垫：内存里的 graph 每次刷新都从 null 开始，进历史页 / 切回历史页
       / 刷新页面时首帧只能是「正在读取提交历史…」，要等 git/graph 回来才有内容；而
       宿主 60-reads.js 的 cached() 只是进程内 Promise 账，DSH 重启或页面刷新后照样
       冷读一次 git log（实测本仓库 200 条带 %b 的答复约 210KB、git log 约 40ms，
       真机上还要加 shell 起进程 / 沙箱 / ssh 往返的代价）。所以照 62-branchstate.js
       与 63-storedlists.js 的同一套先例，给这条答复垫一层盘账。

       ── 存储布局（v2：索引键 + 每格一个条目键）──
       上一版把整张表塞进**一个**键（dsh.git-idea.log-graph），于是每有一格变化都要把
       最多八格（实测全表 1.63M）重新序列化一遍再 setItem：整表 stringify 3.4ms + 写入
       若干毫秒，而真正变了的只有一格。现在拆成两半：

         索引键 dsh.git-idea.log-graph.v2 —— 有序数组（队尾最新，LRU），每行只放小字段
           { id, repo, sig, page, bytes, at }，最多 LOG_GRAPH_MAX_ENTRIES 行（约 1KB）。
           任何写操作只重写它 —— 它小到重写的代价可以忽略，而且它自己就是「哪几格在
           盘上」的唯一真账。
         条目键 dsh.git-idea.log-graph.v2.<id> —— 那一格的
           { repo, sig, page, data, bytes, at }，data 是 git/graph 的 ok 答复规范化后
           的本体（只留渲染真正读的字段）。

       所以一次「一格变化」的写盘是：序列化这一格 + setItem 这一格 + 重写索引 —— 不再
       出现整表序列化；挂载读入也只读索引，不解析任何一格（首帧真正要画的那一格才在
       get 里读一次，读完进内存缓存，同一格第二次读不再碰存储）。

       每格字段：
         · repo —— 仓库绝对路径（宿主答复里的 repo，即 logged.cwd），一格一仓，多仓
           互不串味；
         · sig  —— 查询签名，覆盖 ref / allRefs / search / regex / caseSensitive /
           author / since / until / path（口径见 logGraphTag）。与宿主 64-history.js
           的 graphTag 比，字段集刻意**少了 maxCount 一段**（理由见下面「为什么
           maxCount 不进签名主体」）—— 后来人别把这当成笔误去「对齐」，对齐就会毁掉
           page 的语义；
         · page —— 这份答复是「向 git 要了多少条」（宿主答复的 maxCount），不是数组
           长度：加载更多只改它，见下面 maxCount 那一段；
         · data —— git/graph 的 ok 答复规范化后的本体；
         · bytes —— 这一格序列化后的长度（写入时量一次，读入时缺了就地补），字节预算
           按它求和，免得每次答复都为算预算把条目读出来重新序列化一遍；
         · at   —— 写入时刻（不设 TTL，只作记录）；
         · id   —— 只出现在索引行里：logGraphKey(repo, sig) 的 FNV-1a 32 位短哈希
           （八位十六进制），条目键按它拼。碰撞概率约 2^-32；碰撞 / 手改时条目里存的
           repo/sig 与索引行对不上，就当这一格没有 —— 宁可不垫，绝不画错。

       ── 四条铁律（与 62 / 63 一字不差）──
       1. 首帧只画、不拦读：内存账没有这个仓库的答复时先把盘上那份 setGraph 画出来，
          git/graph 每次照发、不省读、不加轮询与定时器，答复一到整份覆盖。
       2. 纯读：get 只服务「画」，绝不把盘账写回任何内存账 —— 写回去就等于让某次读
          被跳过。
       3. 失效：答复 ok:false（仓库没了 / git 出错）删该仓该签名那一格（索引行 + 条目
          键）并落盘；运输层失败（请求本身抛错）不删，让下次刷新还有垫底。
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
         · 全表按索引里各行 bytes 求和，超过 3M（LOG_GRAPH_TOTAL_BYTES）就按队首淘汰
           到预算内；
         · 淘汰一格 = 删索引行 + 删对应条目键（一个不留），否则条目键会变成孤儿、白占
           配额直到下一次 load 的回收；
         · localStorage 不存在 / 抛异常一律静默只留内存 —— 与持久化层出现之前一字不差。
       长度按 JSON 串的字符数算（浏览器配额也按字符数计），阈值留了余量。

       ── 一致性：索引是唯一真账 ──
       · load 时枚举 localStorage 里以 LOG_GRAPH_ENTRY_PREFIX 开头的键，凡是不在索引
         里的条目键一律删掉（孤儿回收）；
       · 索引行指向的条目键不存在 / 清洗失败 / repo·sig 对不上，就当这一格没有，并从
         内存账里去掉（读路径不写盘，下一次 put / drop 会把索引写回）；
       · 索引整份 JSON 坏掉 / 不是数组：整层当无缓存，并把这一前缀下的键清干净（连同
         索引键）；
       · 旧版本整表键 dsh.git-idea.log-graph（没有 .v2 后缀）首次 load 直接删掉回收
         配额，不做内容迁移 —— 首帧垫底账允许冷一次。
       · 枚举键要用 Storage 的 length + key(i)；测试里的假 store 可能没有这两个方法，
         没有就跳过孤儿回收（不能崩）。

       ── 写入失败 ──
       条目 setItem 抛异常（配额满）→ 这一格从索引撤掉、不落进索引，静默继续；索引
       setItem 抛异常 → 静默（内存账照常可用，下一次写再试）。10-state.js 的
       writeStored 吞异常但拿不到「成没成」，这里要按结果决定索引行去留，所以自己
       try/catch（注释与日志见 logGraphWrite / logGraphRemove）：异常**绝不允许**冒到
       git/graph 的 .then 里（那会被 catch 成红色横幅）。

       ── 读入清洗 ──
       localStorage 是谁都能写的一块地：条目必须是「repo 非空、sig 是字符串、page 是
       正数、data 是 ok:true 且 commits/rows 逐项合法的答复」，行数与 commits 数必须
       相等（GraphCanvas 按 commits 的下标取 rows[i].edges，差的整条丢）。索引行同样
       清洗（id 八位十六进制、repo 非空、sig 字符串、page 正数、bytes 正数）。畸形条目
       整条丢弃，绝不让它进渲染管线。put 也走同一个清洗：盘上永远只有一种形状，内容去
       重的逐字比较才有意义。 */

    /* 键名与容量（口径见上）。阈值按 JSON 字符数：单条 1.5M、全表 3M。 */
    const LOG_GRAPH_INDEX_KEY = 'dsh.git-idea.log-graph.v2'
    const LOG_GRAPH_ENTRY_PREFIX = LOG_GRAPH_INDEX_KEY + '.'
    const LOG_GRAPH_LEGACY_KEY = 'dsh.git-idea.log-graph'
    const LOG_GRAPH_MAX_ENTRIES = 8
    const LOG_GRAPH_MAX_PER_REPO = 2
    const LOG_GRAPH_MAX_ENTRY_BYTES = 1500000
    const LOG_GRAPH_TOTAL_BYTES = 3000000
    const LOG_GRAPH_ID_PATTERN = /^[0-9a-f]{8}$/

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

    /* 一格账的逻辑键：仓库路径 + 签名。两者都不含 \u0000，拼接可逆（诊断时按它切）。
       它只是哈希的输入，**不再当 localStorage 的键**（那正是 v1 的毛病：整表一个键）。 */
    function logGraphKey(repo, sig) {
      return repo + '\u0000' + sig
    }

    /* 稳定短 id：FNV-1a 32 位（xor 后乘 2^24+0x193，用 Math.imul 保 32 位）转八位
       十六进制。字符按 UTF-16 码元取 —— 仓库路径是 ASCII、签名里也几乎只有 ASCII，
       这样跨浏览器稳定，不依赖 TextEncoder 之类。碰撞时靠「条目里的 repo/sig 必须与
       索引行一致」兜底（见 sanitizeLogGraphEntry 与 entryOf）。 */
    function logGraphId(repo, sig) {
      const input = logGraphKey(repo, sig)
      let hash = 0x811c9dc5
      for (let i = 0; i < input.length; i += 1) {
        hash ^= input.charCodeAt(i)
        hash = Math.imul(hash, 0x01000193) >>> 0
      }
      return ('0000000' + hash.toString(16)).slice(-8)
    }

    function logGraphEntryKey(id) {
      return LOG_GRAPH_ENTRY_PREFIX + id
    }

    /* ── localStorage 的读 / 写 / 删 / 枚举 ──
       为什么不用 10-state.js 的 readStoredJSON / writeStored：那一对把「写没写成」
       吞掉了，而这里必须按结果决定「这一格要不要进索引」（配额满时不能留一条指向
       空气的索引行）。语义保持一致：store 拿不到就静默降级，异常不冒出这一层。
       try/catch 里的 diagLog 是 05-telemetry.js 的客户端账本：写失败（多半是配额）
       与读解析失败都留一条，出问题时能看出是哪一类、哪个键（不带内容）。 */
    function logGraphStore() {
      return localStore(null)
    }

    function logGraphReadRaw(key) {
      const store = logGraphStore()
      if (store == null) return null
      try {
        return store.getItem(key)
      } catch (error) {
        diagLog('logstore-read-fail', {
          reason: 'localStorage.getItem',
          detail: key,
          message: failureText(error),
        })
        return null
      }
    }

    function logGraphReadJSON(key) {
      const raw = logGraphReadRaw(key)
      if (raw == null) return null
      try {
        return JSON.parse(raw)
      } catch (error) {
        diagLog('logstore-parse-fail', {
          reason: 'localStorage entry JSON',
          detail: key,
          message: failureText(error),
        })
        return null
      }
    }

    /* true = 真的写进去了；false = 没有 store 或写失败（配额满 / 被拒）。调用方据此
       决定索引行去留，异常绝不上抛。 */
    function logGraphWrite(key, value) {
      const store = logGraphStore()
      if (store == null) return false
      try {
        store.setItem(key, value)
        return true
      } catch (error) {
        diagLog('logstore-write-fail', {
          reason: 'localStorage.setItem',
          detail: key,
          message: failureText(error),
        })
        return false
      }
    }

    function logGraphRemove(key) {
      const store = logGraphStore()
      if (store == null) return false
      try {
        if (typeof store.removeItem !== 'function') return false
        store.removeItem(key)
        return true
      } catch (error) {
        diagLog('logstore-remove-fail', {
          reason: 'localStorage.removeItem',
          detail: key,
          message: failureText(error),
        })
        return false
      }
    }

    /* 枚举以 LOG_GRAPH_ENTRY_PREFIX 开头的键（孤儿回收用）。Storage 只有 length 与
       key(i)；假 store / 某些受限环境可能两样都没有 —— 返回 null 表示「这一层不
       支持枚举」，回收跳过，绝不因此崩。 */
    function logGraphEntryKeys() {
      const store = logGraphStore()
      if (store == null) return null
      try {
        if (typeof store.key !== 'function') return null
        const total = store.length
        if (typeof total !== 'number' || !isFinite(total) || total <= 0) {
          return total === 0 ? [] : null
        }
        const keys = []
        for (let i = 0; i < total; i += 1) {
          const key = store.key(i)
          if (typeof key !== 'string') continue
          if (key.indexOf(LOG_GRAPH_ENTRY_PREFIX) !== 0) continue
          keys.push(key)
        }
        return keys
      } catch (error) {
        diagLog('logstore-enumerate-fail', {
          reason: 'localStorage length/key',
          message: failureText(error),
        })
        return null
      }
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

    /* ── 读入清洗：一格条目 ── */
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
         这唯一一次付这笔钱，之后字节预算按这个数求和，不再把整表读出来序列化。 */
      entry.bytes = typeof raw.bytes === 'number' && isFinite(raw.bytes) && raw.bytes > 0
        ? Math.floor(raw.bytes)
        : JSON.stringify(entry).length
      return entry
    }

    /* ── 读入清洗：索引的一行 ──
       索引是「哪几格在盘上」的唯一真账，畸形行整行丢（不认 id 就永远读不到那格，留着
       只会挡住真正的行）。at 畸形只记 0，不整行丢。 */
    function sanitizeLogGraphIndexRow(raw) {
      if (raw == null || typeof raw !== 'object') return null
      if (typeof raw.id !== 'string' || LOG_GRAPH_ID_PATTERN.test(raw.id) !== true) return null
      const repo = text(raw.repo)
      if (repo.length === 0) return null
      if (typeof raw.sig !== 'string') return null
      if (typeof raw.page !== 'number' || !isFinite(raw.page) || raw.page <= 0) return null
      if (typeof raw.bytes !== 'number' || !isFinite(raw.bytes) || raw.bytes <= 0) return null
      return {
        id: raw.id,
        repo: repo,
        sig: raw.sig,
        page: Math.floor(raw.page),
        bytes: Math.floor(raw.bytes),
        at: typeof raw.at === 'number' && isFinite(raw.at) ? raw.at : 0,
      }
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

    /* ── 淘汰：每仓 2 格、全局 8 格、全表 3M（按索引里的 bytes 求和）──
       队首最旧；刚写的那格（keepId）永不被淘汰。返回被淘汰的行，调用方负责删条目键与
       内存缓存 —— 规则只在写这一处，别在 put 里另写一份。 */
    function logGraphTrim(list, repo, keepId) {
      const gone = []
      let repoCount = 0
      for (let i = 0; i < list.length; i += 1) if (list[i].repo === repo) repoCount += 1
      for (let i = 0; i < list.length && repoCount > LOG_GRAPH_MAX_PER_REPO; i += 1) {
        if (list[i].id === keepId) continue
        if (list[i].repo !== repo) continue
        gone.push(list.splice(i, 1)[0])
        i -= 1
        repoCount -= 1
      }
      while (list.length > LOG_GRAPH_MAX_ENTRIES) {
        const at = list.length > 1 && list[0].id === keepId ? 1 : 0
        gone.push(list.splice(at, 1)[0])
      }
      let total = 0
      for (let i = 0; i < list.length; i += 1) total += list[i].bytes
      while (total > LOG_GRAPH_TOTAL_BYTES && list.length > 1) {
        let at = -1
        for (let i = 0; i < list.length; i += 1) {
          if (list[i].id !== keepId) { at = i; break }
        }
        if (at < 0) break
        total -= list[at].bytes
        gone.push(list.splice(at, 1)[0])
      }
      return gone
    }

    /* ── 这一层：懒加载一次、纯读、读写各带清洗与 LRU ──
       内存里两份：rows（索引，队尾最新）与 cache（id → 已按需读入清洗的整格）。两者
       一起随 load 初始化；cache 只缓存「真的被 get / 去重比较读过」的格，从不提前
       解析任何条目 —— 挂载因此只读索引。 */
    const logGraphStored = (function () {
      let rows = null
      let cache = null

      /* 懒加载一次：只读索引（不解析任何条目），顺带做旧键回收、孤儿回收与「索引坏了
         就整层清空」。rows 一旦定下来就以内存这份为准；store 拿不到（还没人交 doc、
         或 localStorage 被私隐模式拒了）回 null，调用方各自回落到「没有垫底」——下一
         次再试（不缓存这个空结果）。 */
      function readIndex() {
        if (rows !== null) return rows
        if (localStore(null) == null) return null
        /* 旧版整表键（没有 .v2 后缀那个）：直接删掉回收配额，不做内容迁移 —— 首帧
           垫底账允许冷一次（下一份真答复立刻重新长出来）。 */
        if (logGraphReadRaw(LOG_GRAPH_LEGACY_KEY) != null) logGraphRemove(LOG_GRAPH_LEGACY_KEY)
        const parsed = logGraphIndexRead()
        const clean = []
        if (parsed !== null) {
          const seen = {}
          for (let i = 0; i < parsed.length; i += 1) {
            const row = sanitizeLogGraphIndexRow(parsed[i])
            if (row === null) continue
            /* 同一个 id 出现两次（手写 / 旧版本）：留更近的那行，前面那份的条目键由
               下面的孤儿回收收走。 */
            if (seen[row.id] === true) {
              for (let j = clean.length - 1; j >= 0; j -= 1) {
                if (clean[j].id === row.id) clean.splice(j, 1)
              }
            }
            seen[row.id] = true
            clean.push(row)
          }
          /* 索引超编：只留最新的 MAX 行，多出来的条目键一并删掉（一个不留）。 */
          while (clean.length > LOG_GRAPH_MAX_ENTRIES) {
            logGraphRemove(logGraphEntryKey(clean.shift().id))
          }
        } else {
          /* 索引整份 JSON 坏掉 / 不是数组：整层当无缓存，前缀下的键连同索引键清干净
             （枚举不了的假 store 就只删索引键 —— 不能因此不 load）。 */
          logGraphPurgeEntries(null)
          logGraphRemove(LOG_GRAPH_INDEX_KEY)
        }
        if (parsed !== null) {
          const keep = {}
          for (let i = 0; i < clean.length; i += 1) keep[clean[i].id] = true
          /* 索引是唯一真账：前缀下不在索引里的条目键都是孤儿（旧版本淘汰没删干净的、
             手写的），删掉回收配额。 */
          logGraphPurgeEntries(keep)
        }
        rows = clean
        cache = {}
        return rows
      }

      /* 这一格：内存缓存里没有就读那一个条目键、清洗、缓存。返回 null 表示「索引说在、
         盘上却没有 / 清洗不过 / 哈希碰撞」—— 三种都当这一格没有。 */
      function entryOf(row) {
        if (cache !== null && cache[row.id] !== undefined) return cache[row.id]
        const entry = sanitizeLogGraphEntry(logGraphReadJSON(logGraphEntryKey(row.id)))
        if (entry === null) return null
        /* 碰撞 / 手改的兜底：条目里存的仓库与签名必须与索引行一致，否则宁可不垫 ——
           绝不把 A 仓库的提交画到 B 仓库下。 */
        if (entry.repo !== row.repo || entry.sig !== row.sig) return null
        if (cache !== null) cache[row.id] = entry
        return entry
      }

      /* 交给 doc 并当场把索引读进来（loadStoredLists 同一排，见 80-panel.js 的挂载
         effect）：随后的首帧垫底读就能命中，而这一步只付「读索引」的钱。 */
      function load(doc) {
        localStore(doc)
        readIndex()
      }

      /* 纯读：只服务「画」，不写内存、不写盘、不拦读。盘上 page 比这次要的少就当没
         垫（可能缺后段提交），够才按 id 去读那一个条目键。 */
      function get(repo, sig, maxCount) {
        if (repo == null || typeof repo !== 'string' || repo.length === 0) return null
        if (typeof sig !== 'string') return null
        if (typeof maxCount !== 'number' || !isFinite(maxCount) || maxCount <= 0) return null
        const list = readIndex()
        if (list === null) return null
        const id = logGraphId(repo, sig)
        let at = -1
        for (let i = 0; i < list.length; i += 1) if (list[i].id === id) { at = i; break }
        if (at < 0) return null
        const row = list[at]
        /* 哈希碰撞 / 手改：索引行记的不是这一格就绕开（不删那行，它可能属于别的仓）。 */
        if (row.repo !== repo || row.sig !== sig) return null
        if (!(row.page >= Math.floor(maxCount))) return null
        const entry = entryOf(row)
        if (entry === null) {
          /* 索引行指向的条目键不存在 / 清洗失败：这一格从内存账里去掉。读路径不写盘
             —— 下一次 put / drop 会把索引写回。 */
          list.splice(at, 1)
          if (cache !== null) delete cache[row.id]
          return null
        }
        return sliceLogGraphData(entry.data, maxCount)
      }

      /* 写入（每次 ok:true 答复）：先清洗，与盘上现账逐字一致就不写（连 LRU 位置都
         不动，索引也不碰）；盘上那份 page 更大就留着（它包含这次这份，多一页的读者还
         会用到它）。然后只序列化这一格、写这一格，再按 LRU（每仓 2 格 / 全局 8 格）与
         字节预算（单格 1.5M / 全表 3M）重写索引 —— 整表序列化这件事不再发生。 */
      function put(repo, sig, asked, reply) {
        if (repo == null || typeof repo !== 'string' || repo.length === 0) return
        if (typeof sig !== 'string') return
        const data = sanitizeLogGraphData(reply)
        if (data === null) return
        /* 答复仓库与格子仓库必须同源：不同源写进去也只会在读入时被清洗掉，白占配额。 */
        if (data.repo !== repo) return
        const list = readIndex()
        if (list === null) return
        const wanted = typeof asked === 'number' && isFinite(asked) && asked > 0 ? Math.floor(asked) : data.maxCount
        const page = data.maxCount > 0 ? data.maxCount : wanted
        if (!(page > 0)) return
        const id = logGraphId(repo, sig)
        let at = -1
        for (let i = 0; i < list.length; i += 1) if (list[i].id === id) { at = i; break }
        const existing = at >= 0 ? list[at] : null
        if (existing !== null) {
          /* 哈希碰撞 / 手改：这个 id 被别的一格占着 —— 不抢别人的格（宁可不写）。 */
          if (existing.repo !== repo || existing.sig !== sig) return
          if (existing.page > page) return
          if (existing.page === page) {
            const old = entryOf(existing)
            if (old !== null && sameStoredJSON(old.data, data)) return
          }
        }
        const entry = { repo: repo, sig: sig, page: page, data: data, at: Date.now() }
        /* 这一格只序列化一次：先量出「不含 bytes 字段」的长度当字节账（预算对 5M 全域
           留了余量，差这十几个字符无意义 —— 与旧版同一口径），再把 bytes 拼回 JSON 尾
           端，省掉第二遍整份遍历。 */
        const bare = JSON.stringify(entry)
        const bytes = bare.length
        entry.bytes = bytes
        if (bytes > LOG_GRAPH_MAX_ENTRY_BYTES) return
        const body = bare.charAt(bare.length - 1) === '}'
          ? bare.slice(0, bare.length - 1) + ',"bytes":' + String(bytes) + '}'
          : JSON.stringify(entry)
        if (logGraphWrite(logGraphEntryKey(id), body) !== true) {
          /* 条目写失败（配额满 / 被拒）：这一格从索引撤掉、不落进索引，静默继续。旧
             条目也一并删掉（索引不再指向它，留着只是孤儿白占配额）。索引写回失败也
             无妨 —— 内存账照常用，下一次写再试。 */
          if (existing !== null) {
            list.splice(at, 1)
            logGraphRemove(logGraphEntryKey(id))
            if (cache !== null) delete cache[id]
            logGraphIndexWrite(list)
          }
          return
        }
        if (existing !== null) list.splice(at, 1)
        list.push({ id: id, repo: repo, sig: sig, page: page, bytes: bytes, at: entry.at })
        if (cache !== null) cache[id] = entry
        const gone = logGraphTrim(list, repo, id)
        for (let i = 0; i < gone.length; i += 1) {
          logGraphRemove(logGraphEntryKey(gone[i].id))
          if (cache !== null) delete cache[gone[i].id]
        }
        logGraphIndexWrite(list)
      }

      /* 失效（答复 ok:false）：该仓该签名（不分 page）的索引行与条目键全删并落盘；
         没有这一格就不白写一次盘。 */
      function drop(repo, sig) {
        if (repo == null || typeof repo !== 'string' || repo.length === 0) return
        if (typeof sig !== 'string') return
        const list = readIndex()
        if (list === null) return
        let removed = false
        for (let i = list.length - 1; i >= 0; i -= 1) {
          const row = list[i]
          if (row.repo !== repo || row.sig !== sig) continue
          logGraphRemove(logGraphEntryKey(row.id))
          if (cache !== null) delete cache[row.id]
          list.splice(i, 1)
          removed = true
        }
        if (removed) logGraphIndexWrite(list)
      }

      return { load: load, get: get, put: put, drop: drop }
    })()

    /* ── 索引的读与写 ──
       读：返回数组 = 干净可用的索引形状（未清洗，清洗在 readIndex）；null = 索引整份
       坏掉 / 不是数组（整层当无缓存）。写：永远写「全部行」（空表就写 []），任何写
       操作只重写它 —— 这是「写只写变化」的另一半。 */
    function logGraphIndexRead() {
      const raw = logGraphReadRaw(LOG_GRAPH_INDEX_KEY)
      if (raw == null) return []
      try {
        const parsed = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed : null
      } catch (error) {
        diagLog('logstore-parse-fail', {
          reason: 'localStorage index JSON',
          detail: LOG_GRAPH_INDEX_KEY,
          message: failureText(error),
        })
        return null
      }
    }

    function logGraphIndexWrite(list) {
      logGraphWrite(LOG_GRAPH_INDEX_KEY, JSON.stringify(list))
    }

    /* 删条目键：keep 为 null 时全删（索引坏掉的整层清空），否则只删不在 keep 里的
       （孤儿回收）。索引行是唯一真账，这条规则就是它的执行者。 */
    function logGraphPurgeEntries(keep) {
      const keys = logGraphEntryKeys()
      if (keys === null) return
      for (let i = 0; i < keys.length; i += 1) {
        if (keep === null) {
          logGraphRemove(keys[i])
          continue
        }
        const id = keys[i].slice(LOG_GRAPH_ENTRY_PREFIX.length)
        if (keep[id] !== true) logGraphRemove(keys[i])
      }
    }
