    /* ── 「命令」页的 localStorage 首帧垫底账（63b-logstore.js 的同一套先例）──

       「命令」页的数据源是宿主 77-cmdrec.js 的记录，答复是 git/command-log；内存里的
       cmdLog 每次刷新页面都从 null 开始，首帧只能画「正在读取命令记录…」，要等两件事
       都回来才有行：仓库清单（工作区路径）和命令记录。所以照 63-storedlists / 63b 的
       同一套先例，给「这个工作区上次那份记录快照」垫一层盘账：

         · 键是**工作区路径**（不是会话 id）：同一个工作区换个会话打开，照样命中；
         · 进命令页 / 切回该页 / 刷新页面时，先把盘上那份快照画出来（行不空），
           git/command-log 照发 —— 不拦读、不省读、不加轮询、不加定时器；
         · 答复一到，整份覆盖（内存合并仍按行身份去重，见 57-cmdlog.js 的
           cmdlogMergeRows）。

       ── 存储布局（索引键 + 每格一个条目键，与 63b 同形）──
         索引键 dsh.git-idea.cmdlog.v1 —— 有序数组（队尾最新，LRU），每行只放小字段
           { id, workspace, rows, bytes, at }，最多 8 行。
         条目键 dsh.git-idea.cmdlog.v1.<id> —— 那一格的
           { workspace, rows, clipped, at, bytes }，rows 是页面真正要画的那些行。

       ── 容量 ──
         · 一次快照最多 500 行（CMDLOG_STORE_MAX_ROWS，与宿主默认 limit 同数）；
         · 单格序列化后最多 600000 字符（CMDLOG_STORE_MAX_ENTRY_BYTES），超了就不写；
         · 全表按索引里的 bytes 求和最多 2000000 字符（CMDLOG_STORE_TOTAL_BYTES），
           超了按队首淘汰到预算内；
         · 全局最多 8 个工作区（CMDLOG_STORE_MAX_ENTRIES），LRU：先删再插队尾；
         · 长度按 JSON 串的字符数算（浏览器配额也按字符数计），阈值留了余量。

       ── 不缓存「运行中」的行 ──
         exitCode 为 null 的行在页面上画成「…」；盘账只承担首帧，把「运行中」存下来
         会让刷新后一直转圈 —— 所以落盘前**直接丢掉**这些行（返回答复时它们还在内存
         里照常画，下一次真答复/推送会带来最终退出码）。与此同时，clipped（宿主的
         「只显示最近 N 条」提示）原样存下来，首帧与真答复的提示一致。

       ── 一致性 / 失效 ──
         · 读入逐项清洗：id 非空串、time 是有限数、command 是字符串、exitCode 是
           数字（null 的行本来就不存）、kind 是 read/change（其它值按 change）、
           durationMs 是非负数或 null；畸形行整条丢，畸形索引行整行丢；
         · 索引是唯一真账：前缀下不在索引里的条目键是孤儿，load 时删掉；
         · 答复 ok:false（读不了记录）删该工作区的格；运输层失败不删；
         · localStorage 拿不到 / 写失败：静默只留内存，不崩、不改界面。

       ── 写入失败 ──
         条目 setItem 抛异常（配额满）→ 这一格从索引撤掉、不落进索引；索引 setItem
         抛异常 → 静默（内存账照常可用）。异常绝不上抛到 git/command-log 的 .then 里
         （那会被 catch 成红色横幅）。 */

    const CMDLOG_STORE_INDEX_KEY = 'dsh.git-idea.cmdlog.v1'
    const CMDLOG_STORE_ENTRY_PREFIX = CMDLOG_STORE_INDEX_KEY + '.'
    /* 极小的「会话 → 工作区」指针：只用来在仓库清单答复回来之前找到该工作区那一格。
       记录数据始终按工作区路径存（不是按会话），这条指针只回答「这个会话现在在哪个
       工作区」，换会话读同一格照样命中。没有它的话，刷新后第一次进命令页时工作区
       路径还没解析出来，盘账根本查不到 —— 首帧垫底也就失效了。 */
    const CMDLOG_STORE_HINT_KEY = 'dsh.git-idea.cmdlog-workspace.v1'
    const CMDLOG_STORE_HINT_MAX = 50
    const CMDLOG_STORE_MAX_ENTRIES = 8
    const CMDLOG_STORE_MAX_ENTRY_BYTES = 600000
    const CMDLOG_STORE_TOTAL_BYTES = 2000000
    const CMDLOG_STORE_MAX_ROWS = 500
    const CMDLOG_STORE_ID_PATTERN = /^[0-9a-f]{8}$/
    const CMDLOG_STORE_COMMAND_MAX = 2000
    const CMDLOG_STORE_DESC_MAX = 120

    /* 工作区路径的比较/分格口径与宿主 77-cmdrec.js 的 cmdrecTrimSlash 一致：尾部
       斜杠不作数（/x/y/ 与 /x/y 是同一个工作区）。空路径不缓存也不命中。 */
    function cmdlogStoreWorkspace(workspace) {
      const raw = text(workspace)
      if (raw.length === 0) return ''
      return raw.length > 1 ? raw.replace(/\/+$/, '') : raw
    }

    /* 稳定短 id：FNV-1a 32 位转八位十六进制（与 63b 的 logGraphId 同一算法）。碰撞时
       靠「条目里的 workspace 必须与索引行一致」兜底，宁可当这一格没有。 */
    function cmdlogStoreId(workspace) {
      let hash = 0x811c9dc5
      for (let i = 0; i < workspace.length; i += 1) {
        hash ^= workspace.charCodeAt(i)
        hash = Math.imul(hash, 0x01000193) >>> 0
      }
      return ('0000000' + hash.toString(16)).slice(-8)
    }

    function cmdlogStoreEntryKey(id) {
      return CMDLOG_STORE_ENTRY_PREFIX + id
    }

    function cmdlogStore() {
      return localStore(null)
    }

    function cmdlogStoreReadRaw(key) {
      const store = cmdlogStore()
      if (store == null) return null
      try {
        return store.getItem(key)
      } catch (error) {
        diagLog('cmdlogstore-read-fail', {
          reason: 'localStorage.getItem',
          detail: key,
          message: failureText(error),
        })
        return null
      }
    }

    function cmdlogStoreReadJSON(key) {
      const raw = cmdlogStoreReadRaw(key)
      if (raw == null) return null
      try {
        return JSON.parse(raw)
      } catch (error) {
        diagLog('cmdlogstore-parse-fail', {
          reason: 'localStorage entry JSON',
          detail: key,
          message: failureText(error),
        })
        return null
      }
    }

    /* true = 真的写进去了；false = 没有 store 或写失败。调用方据此决定索引行去留。 */
    function cmdlogStoreWrite(key, value) {
      const store = cmdlogStore()
      if (store == null) return false
      try {
        store.setItem(key, value)
        return true
      } catch (error) {
        diagLog('cmdlogstore-write-fail', {
          reason: 'localStorage.setItem',
          detail: key,
          message: failureText(error),
        })
        return false
      }
    }

    function cmdlogStoreRemove(key) {
      const store = cmdlogStore()
      if (store == null) return false
      try {
        if (typeof store.removeItem !== 'function') return false
        store.removeItem(key)
        return true
      } catch (error) {
        diagLog('cmdlogstore-remove-fail', {
          reason: 'localStorage.removeItem',
          detail: key,
          message: failureText(error),
        })
        return false
      }
    }

    /* 枚举条目键（孤儿回收用）。Storage 只有 length + key(i)；假 store 没有这两样时
       返回 null —— 回收跳过，绝不能为此崩。 */
    function cmdlogStoreEntryKeys() {
      const store = cmdlogStore()
      if (store == null) return null
      try {
        if (typeof store.key !== 'function') return null
        const total = store.length
        if (typeof total !== 'number' || !isFinite(total) || total <= 0) return total === 0 ? [] : null
        const keys = []
        for (let i = 0; i < total; i += 1) {
          const key = store.key(i)
          if (typeof key !== 'string') continue
          if (key.indexOf(CMDLOG_STORE_ENTRY_PREFIX) !== 0) continue
          keys.push(key)
        }
        return keys
      } catch (error) {
        diagLog('cmdlogstore-enumerate-fail', {
          reason: 'localStorage length/key',
          message: failureText(error),
        })
        return null
      }
    }

    /* ── 「会话 → 工作区」指针 ──
       懒加载一次；读入只收「会话非空、工作区非空」的格子，按普通对象的键序做 LRU
       （队尾最新），最多 50 条。数据格本身仍按工作区存，指针丢了只是首帧垫底晚一步
       （等仓库清单答复），不会画错：工作区路径最终以宿主答复为准。 */
    let cmdlogHints = null

    function cmdlogHintsRead() {
      if (cmdlogHints !== null) return cmdlogHints
      if (localStore(null) == null) return null
      const parsed = cmdlogStoreReadJSON(CMDLOG_STORE_HINT_KEY)
      const clean = {}
      if (parsed != null && typeof parsed === 'object' && Array.isArray(parsed) !== true) {
        const keys = Object.keys(parsed)
        for (let i = 0; i < keys.length; i += 1) {
          const sessionId = keys[i]
          if (sessionId.length === 0 || sessionId === '__proto__' || sessionId === 'constructor' || sessionId === 'prototype') continue
          const one = parsed[sessionId]
          if (one == null || typeof one !== 'object') continue
          const workspace = cmdlogStoreWorkspace(one.workspace)
          if (workspace.length === 0) continue
          clean[sessionId] = { workspace: workspace, at: typeof one.at === 'number' && isFinite(one.at) ? one.at : 0 }
        }
      }
      const keys = Object.keys(clean)
      for (let i = 0; i < keys.length - CMDLOG_STORE_HINT_MAX; i += 1) delete clean[keys[i]]
      cmdlogHints = clean
      return cmdlogHints
    }

    function cmdlogHintGet(sessionId) {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return ''
      const hints = cmdlogHintsRead()
      if (hints === null) return ''
      const one = hints[sessionId]
      return one == null ? '' : one.workspace
    }

    function cmdlogHintPut(sessionId, workspace) {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return
      const key = cmdlogStoreWorkspace(workspace)
      if (key.length === 0) return
      const hints = cmdlogHintsRead()
      if (hints === null) return
      const existing = hints[sessionId]
      if (existing != null && existing.workspace === key) return
      delete hints[sessionId]
      hints[sessionId] = { workspace: key, at: Date.now() }
      const keys = Object.keys(hints)
      for (let i = 0; i < keys.length - CMDLOG_STORE_HINT_MAX; i += 1) delete hints[keys[i]]
      cmdlogStoreWrite(CMDLOG_STORE_HINT_KEY, JSON.stringify(hints))
    }

    /* ── 读入清洗：一条记录行 ──
       exitCode 必须是数字：null 的「运行中」行不落盘（见文件头），读入时也整条丢。
       kind 只认 'read'，其余（含旧盘账没有这一格）按 'change'。 */
    function sanitizeCmdlogStoredRow(raw) {
      if (raw == null || typeof raw !== 'object') return null
      const id = text(raw.id)
      if (id.length === 0) return null
      const commandRaw = text(raw.command)
      if (commandRaw.length === 0) return null
      if (typeof raw.time !== 'number' || !isFinite(raw.time) || raw.time <= 0) return null
      if (typeof raw.exitCode !== 'number' || !isFinite(raw.exitCode)) return null
      const duration = typeof raw.durationMs === 'number' && isFinite(raw.durationMs) && raw.durationMs >= 0
        ? raw.durationMs
        : null
      return {
        id: id,
        time: raw.time,
        command: commandRaw.length > CMDLOG_STORE_COMMAND_MAX ? commandRaw.slice(0, CMDLOG_STORE_COMMAND_MAX) : commandRaw,
        description: text(raw.description).slice(0, CMDLOG_STORE_DESC_MAX),
        cwd: text(raw.cwd),
        exitCode: raw.exitCode,
        durationMs: duration,
        kind: raw.kind === 'read' ? 'read' : 'change',
        source: 'panel',
      }
    }

    function sanitizeCmdlogStoredRows(raw) {
      if (!Array.isArray(raw)) return []
      const out = []
      for (let i = 0; i < raw.length && out.length < CMDLOG_STORE_MAX_ROWS; i += 1) {
        const one = sanitizeCmdlogStoredRow(raw[i])
        if (one !== null) out.push(one)
      }
      return out
    }

    /* ── 读入清洗：一格条目 ── */
    function sanitizeCmdlogStoreEntry(raw) {
      if (raw == null || typeof raw !== 'object') return null
      const workspace = cmdlogStoreWorkspace(raw.workspace)
      if (workspace.length === 0) return null
      if (!Array.isArray(raw.rows)) return null
      const rows = sanitizeCmdlogStoredRows(raw.rows)
      const entry = {
        workspace: workspace,
        rows: rows,
        clipped: raw.clipped === true,
        at: typeof raw.at === 'number' && isFinite(raw.at) ? raw.at : 0,
      }
      entry.bytes = typeof raw.bytes === 'number' && isFinite(raw.bytes) && raw.bytes > 0
        ? Math.floor(raw.bytes)
        : JSON.stringify({ workspace: entry.workspace, rows: entry.rows, clipped: entry.clipped, at: entry.at }).length
      return entry
    }

    /* ── 读入清洗：索引的一行 ── */
    function sanitizeCmdlogStoreIndexRow(raw) {
      if (raw == null || typeof raw !== 'object') return null
      if (typeof raw.id !== 'string' || CMDLOG_STORE_ID_PATTERN.test(raw.id) !== true) return null
      const workspace = cmdlogStoreWorkspace(raw.workspace)
      if (workspace.length === 0) return null
      if (typeof raw.rows !== 'number' || !isFinite(raw.rows) || raw.rows < 0) return null
      if (typeof raw.bytes !== 'number' || !isFinite(raw.bytes) || raw.bytes <= 0) return null
      return {
        id: raw.id,
        workspace: workspace,
        rows: Math.floor(raw.rows),
        bytes: Math.floor(raw.bytes),
        at: typeof raw.at === 'number' && isFinite(raw.at) ? raw.at : 0,
      }
    }

    /* ── 淘汰：全局 8 格、全表 2M（按索引里的 bytes 求和）── */
    function cmdlogStoreTrim(list, keepId) {
      const gone = []
      while (list.length > CMDLOG_STORE_MAX_ENTRIES) {
        const at = list.length > 1 && list[0].id === keepId ? 1 : 0
        gone.push(list.splice(at, 1)[0])
      }
      let total = 0
      for (let i = 0; i < list.length; i += 1) total += list[i].bytes
      while (total > CMDLOG_STORE_TOTAL_BYTES && list.length > 1) {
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

    /* ── 这一层：懒加载一次、纯读、读写各带清洗与 LRU ── */
    const cmdlogStoreLayer = (function () {
      let rows = null
      let cache = null

      function readIndex() {
        if (rows !== null) return rows
        if (localStore(null) == null) return null
        const parsed = (function () {
          const raw = cmdlogStoreReadRaw(CMDLOG_STORE_INDEX_KEY)
          if (raw == null) return []
          try {
            const value = JSON.parse(raw)
            return Array.isArray(value) ? value : null
          } catch (error) {
            diagLog('cmdlogstore-parse-fail', {
              reason: 'localStorage index JSON',
              detail: CMDLOG_STORE_INDEX_KEY,
              message: failureText(error),
            })
            return null
          }
        })()
        const clean = []
        if (parsed !== null) {
          for (let i = 0; i < parsed.length; i += 1) {
            const row = sanitizeCmdlogStoreIndexRow(parsed[i])
            if (row === null) continue
            /* 同一 id / 同一工作区出现两次（手改 / 旧版本）：留更近的那行。 */
            const previous = clean.length > 0
              ? clean.findIndex(function (one) { return one.id === row.id || one.workspace === row.workspace })
              : -1
            if (previous >= 0) {
              cmdlogStoreRemove(cmdlogStoreEntryKey(clean[previous].id))
              clean.splice(previous, 1)
            }
            clean.push(row)
          }
          while (clean.length > CMDLOG_STORE_MAX_ENTRIES) {
            cmdlogStoreRemove(cmdlogStoreEntryKey(clean.shift().id))
          }
        } else {
          cmdlogStorePurgeEntries(null)
          cmdlogStoreRemove(CMDLOG_STORE_INDEX_KEY)
        }
        if (parsed !== null) {
          const keep = {}
          for (let i = 0; i < clean.length; i += 1) keep[clean[i].id] = true
          cmdlogStorePurgeEntries(keep)
        }
        rows = clean
        cache = {}
        return rows
      }

      function entryOf(row) {
        if (cache !== null && cache[row.id] !== undefined) return cache[row.id]
        const entry = sanitizeCmdlogStoreEntry(cmdlogStoreReadJSON(cmdlogStoreEntryKey(row.id)))
        if (entry === null) return null
        if (entry.workspace !== row.workspace) return null
        if (cache !== null) cache[row.id] = entry
        return entry
      }

      function load(doc) {
        localStore(doc)
        readIndex()
        /* 指针与索引同一次交接（挂载 effect 一行就够）：首帧垫底读不需要第二次
           碰 localStorage。 */
        cmdlogHintsRead()
      }

      /* 纯读：只服务「画」。返回 { rows, clipped } 或 null；不写内存账、不写盘。 */
      function get(workspace) {
        const key = cmdlogStoreWorkspace(workspace)
        if (key.length === 0) return null
        const list = readIndex()
        if (list === null) return null
        const id = cmdlogStoreId(key)
        let at = -1
        for (let i = 0; i < list.length; i += 1) if (list[i].id === id) { at = i; break }
        if (at < 0) return null
        const row = list[at]
        /* 哈希碰撞 / 手改：索引行记的不是这一格就绕开（不删那行，它可能属于别的工作区）。 */
        if (row.workspace !== key) return null
        const entry = entryOf(row)
        if (entry === null) {
          list.splice(at, 1)
          if (cache !== null) delete cache[row.id]
          return null
        }
        return { rows: entry.rows.slice(), clipped: entry.clipped }
      }

      /* 写入：先清洗（运行中的行在这里被丢掉），与盘上现账一致就不写（连 LRU 位置都不
         动）；只序列化这一格、写这一格，再按 LRU 与字节预算重写索引。 */
      function put(workspace, rawRows, meta) {
        const key = cmdlogStoreWorkspace(workspace)
        if (key.length === 0) return
        const list = readIndex()
        if (list === null) return
        const rowsClean = sanitizeCmdlogStoredRows(rawRows)
        const clipped = meta != null && meta.clipped === true
        const id = cmdlogStoreId(key)
        let at = -1
        for (let i = 0; i < list.length; i += 1) if (list[i].id === id) { at = i; break }
        const existing = at >= 0 ? list[at] : null
        if (existing !== null) {
          /* 哈希碰撞 / 手改：这个 id 被别的工作区占着 —— 不抢别人的格。 */
          if (existing.workspace !== key) return
          const old = entryOf(existing)
          if (old !== null && old.clipped === clipped
            && JSON.stringify(old.rows) === JSON.stringify(rowsClean)) return
        }
        const entry = { workspace: key, rows: rowsClean, clipped: clipped, at: Date.now() }
        const bare = JSON.stringify({ workspace: entry.workspace, rows: entry.rows, clipped: entry.clipped, at: entry.at })
        const bytes = bare.length
        if (bytes > CMDLOG_STORE_MAX_ENTRY_BYTES) return
        entry.bytes = bytes
        const body = JSON.stringify({
          workspace: entry.workspace,
          rows: entry.rows,
          clipped: entry.clipped,
          at: entry.at,
          bytes: entry.bytes,
        })
        if (cmdlogStoreWrite(cmdlogStoreEntryKey(id), body) !== true) {
          if (existing !== null) {
            list.splice(at, 1)
            cmdlogStoreRemove(cmdlogStoreEntryKey(id))
            if (cache !== null) delete cache[id]
            cmdlogStoreIndexWrite(list)
          }
          return
        }
        if (existing !== null) list.splice(at, 1)
        list.push({ id: id, workspace: key, rows: rowsClean.length, bytes: bytes, at: entry.at })
        if (cache !== null) cache[id] = entry
        const gone = cmdlogStoreTrim(list, id)
        for (let i = 0; i < gone.length; i += 1) {
          cmdlogStoreRemove(cmdlogStoreEntryKey(gone[i].id))
          if (cache !== null) delete cache[gone[i].id]
        }
        cmdlogStoreIndexWrite(list)
      }

      /* 失效（git/command-log 的 ok:false）：删该工作区的索引行与条目键并落盘；没有
         这一格就不白写一次盘。 */
      function drop(workspace) {
        const key = cmdlogStoreWorkspace(workspace)
        if (key.length === 0) return
        const list = readIndex()
        if (list === null) return
        let removed = false
        for (let i = list.length - 1; i >= 0; i -= 1) {
          const row = list[i]
          if (row.workspace !== key) continue
          cmdlogStoreRemove(cmdlogStoreEntryKey(row.id))
          if (cache !== null) delete cache[row.id]
          list.splice(i, 1)
          removed = true
        }
        if (removed) cmdlogStoreIndexWrite(list)
      }

      return { load: load, get: get, put: put, drop: drop }
    })()

    function cmdlogStoreIndexWrite(list) {
      cmdlogStoreWrite(CMDLOG_STORE_INDEX_KEY, JSON.stringify(list))
    }

    /* 删条目键：keep 为 null 时全删（索引坏掉的整层清空），否则只删不在 keep 里的
       （孤儿回收）。索引行是唯一真账，这条规则就是它的执行者。 */
    function cmdlogStorePurgeEntries(keep) {
      const keys = cmdlogStoreEntryKeys()
      if (keys === null) return
      for (let i = 0; i < keys.length; i += 1) {
        if (keep === null) {
          cmdlogStoreRemove(keys[i])
          continue
        }
        const id = keys[i].slice(CMDLOG_STORE_ENTRY_PREFIX.length)
        if (keep[id] !== true) cmdlogStoreRemove(keys[i])
      }
    }
