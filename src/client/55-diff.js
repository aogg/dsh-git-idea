    /* ── one file's change, on screen ──

       The two lists that say a file changed — the changes tree, and the file list
       under a commit — used to end there: the row could be selected and nothing
       followed. This is what follows: the patch, asked for by path, opened in
       place of the list with a way back.

       The patch arrives as git printed it and is read line by line here rather
       than being handed to a diff library: the four things a reader needs — which
       side a line belongs to, the two line numbers, the hunk headings, and the
       `@@` counters that make the gutters right — are all in the text already. */

    const DIFF_ROW_H = 18

    /* A row of the changes tree, as the diff view needs to see it. Written here
       rather than in the panel because it is the diff's own vocabulary: which
       reads this row implies, and which of them has anything to say. One of the
       two sections is skipped outright when the row already knows it is empty,
       which is the difference between one child process and two. */
    function changeDiffTarget(file, repo) {
      return {
        kind: 'file',
        path: text(file.path),
        from: '',
        staged: file.staged === true,
        workCode: text(file.workCode),
        untracked: file.untracked === true,
        status: text(file.displayCode),
        /* 多仓库的变更分组里，这个文件属于它自己那个仓库；单仓库的调用方不传，
           空 = 生效仓库。 */
        repo: text(repo),
      }
    }

    /* What the Host is asked for, from what the row that opened this knows.

       A file in the changes tree can be in two states at once — staged, and
       changed again after that — and IDEA answers that with two sections rather
       than one merged patch, so both reads are asked for and each is shown under
       its own heading. A commit's file is one read; an untracked file has no
       HEAD side at all. */
    function diffRequests(target) {
      /* 选区视图（多选合并查看）的一只文件：base..head 整段。 */
      if (target.kind === 'range') return [{ key: 'range', label: '', mode: 'range', ref: target.ref }]
      if (target.kind === 'commit') return [{ key: 'commit', label: '', mode: 'commit', ref: target.ref }]
      /* 「与本地比较」（文件右键菜单，61-filemenu.js）：ref 是提交本身，读的是
         git diff <ref> -- 路径 —— 提交里的版本和工作区现在的差在哪。 */
      if (target.kind === 'local') return [{ key: 'local', label: '', mode: 'local', ref: target.ref }]
      if (target.untracked === true) return [{ key: 'untracked', label: '新文件', mode: 'untracked' }]
      const out = []
      if (target.staged === true) out.push({ key: 'staged', label: '已暂存', mode: 'staged' })
      if (text(target.workCode).length > 0) out.push({ key: 'worktree', label: '未暂存', mode: 'worktree' })
      if (out.length === 0) out.push({ key: 'worktree', label: '', mode: 'worktree' })
      return out
    }

    /* The identity of one request set, as a string: the effect below has to
       re-read when the file, the mode or the rename's other path changes, and an
       array rebuilt on every render would look like a change every time. The path
       is in it and not only in the mode list: two files of one commit are the
       same request shape, and a view that kept the first file's patch under the
       second file's name would be the worst kind of wrong — plausible. */
    function diffShape(requests, target) {
      const parts = [text(target.path), text(target.from), text(target.ref)]
      for (let i = 0; i < requests.length; i += 1) {
        parts.push(requests[i].key + ':' + requests[i].mode + ':' + text(requests[i].ref))
      }
      return parts.join('|')
    }

    /* `@@ -12,7 +12,9 @@ optional heading` — where the two gutters start counting. */
    function hunkHeader(line) {
      const found = /^@+ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @+/.exec(line)
      if (found === null) return null
      return { old: parseInt(found[1], 10), next: parseInt(found[2], 10) }
    }

    /* A patch as rows. Everything git prints is one of: a `diff --git`/`index`/
       `---`/`+++` header, a `@@` hunk heading, a context line, an added line, a
       removed line, or a "\ No newline at end of file" note.

       ── 两个坐标（按行暂存用）──

       每一条落在 hunk 里的行都带上 (hunk, line)：hunk 是 `@@` 的出现顺序（从 0
       起），line 是 hunk 内的行序号（含上下文行与说明行，`@@` 行自己不算、也不让
       计数前进）。宿主（68-detail.js 的 splitPatchHunks）用**同一条**规则给同一个
       补丁编号 —— 两边差一位，按行暂存就会把改动打到别的行上。hunk 之前的文件头
       记 -1（不可选）。 */
    function diffRows(patch) {
      const lines = text(patch).split('\n')
      const out = []
      let oldNo = 0
      let nextNo = 0
      let hunk = -1
      let lineNo = 0
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]
        if (i === lines.length - 1 && line.length === 0) break
        const head = line.charAt(0)
        if (head === '@') {
          const at = hunkHeader(line)
          if (at !== null) { oldNo = at.old; nextNo = at.next; hunk += 1; lineNo = 0 }
          out.push({ kind: 'hunk', text: line, hunk: hunk })
          continue
        }
        if (head === '+' && line.indexOf('+++') !== 0) {
          out.push({ kind: 'add', sign: '+', old: '', next: String(nextNo), text: line.slice(1), hunk: hunk, line: lineNo })
          nextNo += 1
          lineNo += 1
          continue
        }
        if (head === '-' && line.indexOf('---') !== 0) {
          out.push({ kind: 'del', sign: '-', old: String(oldNo), next: '', text: line.slice(1), hunk: hunk, line: lineNo })
          oldNo += 1
          lineNo += 1
          continue
        }
        if (head === ' ') {
          out.push({ kind: 'ctx', sign: ' ', old: String(oldNo), next: String(nextNo), text: line.slice(1), hunk: hunk, line: lineNo })
          oldNo += 1
          nextNo += 1
          lineNo += 1
          continue
        }
        out.push({ kind: head === '\\' ? 'note' : 'meta', sign: '', old: '', next: '', text: line, hunk: hunk, line: lineNo })
        /* 说明行也算 hunk 里的一行（宿主同样把它数进去），只有 hunk 之前的不算。 */
        if (hunk >= 0) lineNo += 1
      }
      return out
    }

    /* ── 词级（行内）差异 ──

       配上对的一行往往只差几个词：整行底色里再标出片段，改动一眼就在。token 切分
       保留空白连续段（/(\s+|\w+|.)/g：空白一段一个、单词一段一个、其余逐字符 ——
       对中文正好退化为逐字对比），两边求 LCS，不在公共子序列里的 token 就是各自
       要包起来的片段。

       护栏：任一侧超长（>1000 字符）或 token 超过上限就放弃、整行原样 —— 一个
       几千行的补丁配一个 O(n·m) 的 DP，不能让打开差异变卡；两道线都是给最坏情形
       的，常见的一行代码只有十几个 token。行尾的 \r 也按 token 参与：CRLF↔LF 的
       差别因此能被词级高亮标出来。 */
    const WORD_MAX_CHARS = 1000
    const WORD_MAX_TOKENS = 220
    const CR_GLYPH = '⏎'

    function wordTokens(line) {
      return line.match(/(\s+|\w+|.)/g) || []
    }

    /* 标记走到段落：相邻的同记号 token 合成一段，一段只花一个 <span>。 */
    function wordSegments(tokens, marks) {
      const out = []
      for (let i = 0; i < tokens.length; i += 1) {
        const miss = marks[i] === true
        const last = out.length > 0 ? out[out.length - 1] : null
        if (last !== null && last.m === miss) last.t += tokens[i]
        else out.push({ t: tokens[i], m: miss })
      }
      return out
    }

    /* 两边各返回 [{t, m}]（m = 不在公共子序列里，要上底色）；null = 放弃高亮。 */
    function wordDiff(leftText, rightText) {
      if (leftText === rightText) return null
      if (leftText.length > WORD_MAX_CHARS || rightText.length > WORD_MAX_CHARS) return null
      const a = wordTokens(leftText)
      const b = wordTokens(rightText)
      if (a.length > WORD_MAX_TOKENS || b.length > WORD_MAX_TOKENS) return null
      const n = a.length
      const m = b.length
      /* 表只有 (n+1)×(m+1) 格，一个 Int32Array 装下；从后往前填，dp[i][j] 是
         a[i..] 与 b[j..] 的公共子序列长。 */
      const width = m + 1
      const dp = new Int32Array((n + 1) * width)
      for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
          dp[i * width + j] = a[i] === b[j]
            ? dp[(i + 1) * width + j + 1] + 1
            : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1])
        }
      }
      const left = new Array(n)
      const right = new Array(m)
      let i = 0
      let j = 0
      while (i < n && j < m) {
        if (a[i] === b[j]) { i += 1; j += 1 }
        else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) { left[i] = true; i += 1 }
        else { right[j] = true; j += 1 }
      }
      while (i < n) { left[i] = true; i += 1 }
      while (j < m) { right[j] = true; j += 1 }
      return { left: wordSegments(a, left), right: wordSegments(b, right) }
    }

    /* ── 配对：diffRows 的统一行数组 → 左右对比的行数组 ──

       连续的 del 块与紧随的 add 块按下标配对（第 i 个 del 配第 i 个 add），多出的
       del 左半有内容右半留空，多出的 add 相反；ctx 行左右 1:1；hunk / meta / note
       横跨两列整行显示。夹在块中间的「\ No newline at end of file」不拆散配对
       （它正是 EOF 的差异：先成对，再整行补在块尾）。词级差异在这里一次算好，
       PatchBody 的渲染循环里不再碰它 —— 虚拟窗口滑到哪就画哪，算却只算一遍。 */
    function pairRows(raw, showCr) {
      const out = []
      let i = 0
      while (i < raw.length) {
        const row = raw[i]
        if (row.kind === 'del' || row.kind === 'add') {
          const dels = []
          const adds = []
          const notes = []
          while (i < raw.length && (raw[i].kind === 'del' || raw[i].kind === 'add' || raw[i].kind === 'note')) {
            if (raw[i].kind === 'del') dels.push(raw[i])
            else if (raw[i].kind === 'add') adds.push(raw[i])
            else notes.push(raw[i])
            i += 1
          }
          const paired = Math.min(dels.length, adds.length)
          for (let k = 0; k < paired; k += 1) out.push(pairRow(dels[k], adds[k], showCr))
          for (let k = paired; k < dels.length; k += 1) out.push(halfRow('del', dels[k], showCr))
          for (let k = paired; k < adds.length; k += 1) out.push(halfRow('add', adds[k], showCr))
          for (let k = 0; k < notes.length; k += 1) out.push({ kind: 'note', full: true, text: notes[k].text })
          continue
        }
        if (row.kind === 'ctx') {
          const shown = crText(row.text, showCr)
          out.push({
            kind: 'ctx', cls: ' dsh-git-dl-ctx',
            left: { no: row.old, sign: ' ', text: shown, miss: null, hunk: row.hunk, line: row.line },
            right: { no: row.next, sign: ' ', text: shown, miss: null, hunk: row.hunk, line: row.line },
          })
        } else {
          out.push({ kind: row.kind, full: true, text: row.text, hunk: row.hunk })
        }
        i += 1
      }
      return out
    }

    /* 行尾的 \r：勾上就留着（渲染时画成 ⏎，且参与词级对比）；没勾就剥掉。
       white-space:pre 下裸 \r 会被浏览器当换行、撑破 18px 的行高，所以无论勾不勾
       它都不能以文本的形式进 DOM —— 不勾时剥掉，勾上时由 crChildren 画成字形。 */
    function crText(line, showCr) {
      return showCr === true ? line : line.replace(/\r$/, '')
    }

    function pairRow(del, add, showCr) {
      const leftText = crText(del.text, showCr)
      const rightText = crText(add.text, showCr)
      const words = wordDiff(leftText, rightText)
      return {
        /* 配对行同时是一删一加：行类把两个都挂上（底色在半列上，行类只管身份）。 */
        kind: 'pair', cls: ' dsh-git-dl-del dsh-git-dl-add',
        left: { no: del.old, sign: '-', text: leftText, miss: words === null ? null : words.left, hunk: del.hunk, line: del.line },
        right: { no: add.next, sign: '+', text: rightText, miss: words === null ? null : words.right, hunk: add.hunk, line: add.line },
      }
    }

    /* 多出的那半：有内容的一侧整行底色，另一侧留空（没有行号、没有记号）。 */
    function halfRow(kind, row, showCr) {
      const cell = {
        no: kind === 'del' ? row.old : row.next, sign: row.sign,
        text: crText(row.text, showCr), miss: null, hunk: row.hunk, line: row.line,
      }
      const empty = { no: '', sign: '', text: '', miss: null, hunk: row.hunk, line: row.line }
      return kind === 'del'
        ? { kind: 'del', cls: ' dsh-git-dl-del', left: cell, right: empty }
        : { kind: 'add', cls: ' dsh-git-dl-add', left: empty, right: cell }
    }

    /* ── 文件级的 meta 行 ──

       `diff --git`、`index …`、`--- a/…`、`+++ b/…`、模式/改名/相似度这几类行只描述
       「这一段是哪个文件的什么改动」，本身不是内容。单文件差异的头部已经写了路径，但
       那里它们还算补丁的一部分（读者可能想看 index 行）；聚合页（55b-diffall.js）的
       组头已经把路径、状态、增删数全给了，这一组再画五行 meta 就是纯噪音 —— 窄宽下
       一个组一共六行、五行是它。所以聚合页用 props.hideFileMeta 把这几类行整行跳过，
       单文件差异一个字节不动。

       「Binary files … differ」故意**不在**这张名单里：它不是描述，是那段差异的全部
       内容（二进制文件除了这一句没有别的可看）。 */
    const FILE_META_PREFIX = [
      'diff --git ', 'index ', '--- ', '+++ ', 'new file mode ', 'deleted file mode ',
      'old mode ', 'new mode ', 'similarity index ', 'dissimilarity index ',
      'rename from ', 'rename to ', 'copy from ', 'copy to ',
    ]

    function fileMetaRow(row) {
      if (row == null || row.kind !== 'meta') return false
      for (let i = 0; i < FILE_META_PREFIX.length; i += 1) {
        if (row.text.indexOf(FILE_META_PREFIX[i]) === 0) return true
      }
      return false
    }

    /* ── 一「处改动」的坐标（按行暂存的选择单位）──

       配对行是同一次改动的一删一加：两只框会变成两次点击才可以选中一处改动，所以
       一处改动只有一只框，坐标是两半的 (hunk, 行)。单独的一删或一加各算一处。
       上下文行、说明行没有框（它们不是改动）。 */
    function rowPick(row) {
      if (row.kind === 'pair') {
        return { h: row.left.hunk, lines: [row.left.line, row.right.line] }
      }
      if (row.kind === 'del') return { h: row.left.hunk, lines: [row.left.line] }
      if (row.kind === 'add') return { h: row.right.hunk, lines: [row.right.line] }
      return null
    }

    /* 选择的账键：坐标本身拼进去 —— 同一个 hunk 里的两处改动各有各的键，换补丁时
       旧键自然对不上（选择本身在 DiffView 里按 shape/sig 清空）。 */
    function pickId(one) {
      return String(one.h) + ':' + one.lines.join('-')
    }

    /* 一格的底色归属跟着记号走：+ 绿、- 红、空格上下文、空串是留空的半列。 */
    function halfMark(cell) {
      if (cell.sign === '+') return ' dsh-git-dhalf-add'
      if (cell.sign === '-') return ' dsh-git-dhalf-del'
      if (cell.sign === ' ') return ' dsh-git-dhalf-ctx'
      return ' dsh-git-dhalf-empty'
    }

    /* ── 一格正文的显示层加工（行号右键菜单的两个外观开关，80-panel.js 递进来）──

       cellChildren 是原 crChildren 的扩展：词级 miss 段落与回车符字形照旧，往上
       叠两件纯显示层的事 ——
       · 空白可视化（view.ws）：空格画中点、制表符画箭头。字形用 ::after 覆盖在
         原字符上（span.dsh-git-wsp 原文仍在 DOM 里），复制到的还是原字符 —— 只
         改显示，不改补丁数据。
       · 缩进参考线（view.guides）：把**第一段开头**的前导空白剥出来按缩进单位
         （4 个空格 / 一个制表符）切段，每段左缘画一条竖线（第 0 列不画）。前导
         空白优先给参考线 —— 段内的线就是缩进本身，两开关不打架；段中后继的空白
         仍归 view.ws 管。正文与两个开关全部无关：关掉任何一个，字符原样回来。 */
    function guideSpans(key, run) {
      const out = []
      let chunk = ''
      let first = true
      const flush = function (withLine) {
        if (chunk.length === 0) return
        out.push(h('span', { key: key + String(out.length), className: 'dsh-git-dguide' + (withLine ? ' dsh-git-dguide-line' : '') }, chunk))
        chunk = ''
      }
      for (let i = 0; i < run.length; i += 1) {
        const ch = run.charAt(i)
        if (ch === '\t') {
          flush(first !== true)
          out.push(h('span', { key: key + String(out.length), className: 'dsh-git-dguide' + (first ? '' : ' dsh-git-dguide-line') }, ch))
          first = false
          continue
        }
        chunk += ch
        if (chunk.length === 4) { flush(first !== true); first = false }
      }
      flush(first !== true)
      return out
    }

    function textChildren(key, text, miss, ws) {
      if (ws !== true) return [miss === true ? h('span', { key: key, className: 'dsh-git-dmiss' }, text) : text]
      const out = []
      const parts = text.split(/([ \t]+)/)
      for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i]
        if (part.length === 0) continue
        if (i % 2 === 1) {
          for (let c = 0; c < part.length; c += 1) {
            const ch = part.charAt(c)
            out.push(h('span', {
              key: key + 'w' + i + '-' + String(c),
              className: 'dsh-git-wsp dsh-git-wsp-' + (ch === '\t' ? 'tab' : 'sp') + (miss === true ? ' dsh-git-dmiss' : ''),
            }, ch))
          }
          continue
        }
        out.push(miss === true ? h('span', { key: key + 't' + i, className: 'dsh-git-dmiss' }, part) : part)
      }
      return out
    }

    function cellChildren(cell, view, keyPrefix) {
      const out = []
      const segs = cell.miss !== null ? cell.miss : [{ t: cell.text, m: false }]
      const queue = segs.slice()
      if (view.guides === true && queue.length > 0) {
        const head = /^([ \t]+)/.exec(queue[0].t)
        if (head !== null) {
          const rest = queue[0].t.slice(head[1].length)
          queue[0] = { t: rest, m: queue[0].m }
          const guides = guideSpans(keyPrefix + 'g', head[1])
          for (let g = 0; g < guides.length; g += 1) out.push(guides[g])
        }
      }
      for (let s = 0; s < queue.length; s += 1) {
        const seg = queue[s]
        const parts = seg.t.split('\r')
        for (let p = 0; p < parts.length; p += 1) {
          if (p > 0) {
            out.push(h('span', { key: keyPrefix + 'cr' + s + '-' + p, className: 'dsh-git-dcr' + (seg.m === true ? ' dsh-git-dmiss' : '') }, CR_GLYPH))
          }
          if (parts[p].length === 0) continue
          const children = textChildren(keyPrefix + 'x' + s + '-' + p, parts[p], seg.m, view.ws)
          for (let c = 0; c < children.length; c += 1) out.push(children[c])
        }
      }
      return out
    }

    /* blame 注解的一格：短 hash（边界提交带 ^ 前缀）+ 作者 + 短日期。窄条挂在
       右半行号旁边（注解按右栏那棵树的版本问），没有注解的行留空条占位 —— 宽度
       由 CSS 钉住，行与行之间文字起点才不会跳。 */
    function blameCell(blameMap, no, keyPrefix) {
      const one = no !== '' && no !== undefined && blameMap != null ? blameMap[String(no)] : undefined
      if (one === undefined) return h('span', { key: keyPrefix + 'bl', className: 'dsh-git-dblame' }, '')
      const at = parseDate(one.date)
      const when = at !== null ? relativeDate(one.date) : text(one.date)
      return h('span', {
        key: keyPrefix + 'bl', className: 'dsh-git-dblame' + (one.boundary === true ? ' dsh-git-dblame-b' : ''),
        title: (one.boundary === true ? '边界提交（更早的历史这次没有取回来）：' : '')
          + text(one.short) + ' ' + text(one.author) + ' ' + when
          + ' —— 右键行号可关闭注解',
      }, text(one.short) + ' ' + text(one.author) + ' ' + when)
    }

    /* One section's body. A patch can be thousands of lines and the pane shows
       twenty-odd of them, so it is windowed exactly like the history list: same
       arithmetic, same spacers, and "everything" while no height can be
       measured. The rows it paints are the paired ones: the pairing and the
       word-level marks are computed once per (patch, 回车符开关) in the memo —
       toggling the checkbox repaints what is already in hand and never re-asks
       git.

       行号右键菜单的三件事也在这里落地（开关都从面板递进来）：
       · 左半栏的行号画在半列末尾（分隔线内侧）—— 两个行号隔着分隔线并排；
       · 行号/记号格挂 onContextMenu（面板的行号菜单）， blame 窄条挂在右半行号旁；
       · 「收起未更改的片段」：连续上下文行超过阈值的段落折成一条「⋯ 展开未更改
         的 N 行」（再点收起）。折叠只是把已配好的行视觉上收起来 —— 行号是配对时
         逐行算好的，折与不折都不重算。默认收起（IDEA 同款）；普通 -U3 的读里
         没有超阈值的段落，画面与从前一字不差，展开读（大上下文）落地后条才出现。 */
    const FOLD_MIN = 10

    /* ── 两栏等宽：宽度账 ──

       并排差异的列宽以前交给 table-layout:auto 按内容分：一侧没有内容（整个文件
       只有 + 行、只有 - 行，或这一段 hunk 只落在一边）时那一列没有内容可争，就
       塌到只剩行号沟，另一列撑满 —— 整块内容被拽向空白那边。

       现在的口径只有一句话：**两栏永远等宽，宽度由整段补丁里两侧内容较宽的那一
       侧定**。表是 table-layout:fixed + colgroup 两格各 50%（PatchBody 里那只
       colgroup），所以「一边空」和「两边一样宽」在列宽上没有任何区别；一栏要装
       得下的是「左半最宽的行」与「右半最宽的行」两者中更宽的那个。

       单位是「等宽字体里的字符格数」，与 CSS 的 ch 同一个口径：
         · CJK / 全角算 2 格（等宽字体下全角字形正好两格宽），其余 1 格；
         · 制表符跳到下一个 8 格制表位（pre 下浏览器的 tab-size 默认也是 8）；
         · 行号沟、记号列、正文右内边距、行选择框、blame 窄条是定宽的，按 CSS 里
           的像素值加在同一栏上（DIFF_*_PX，与 46-css.js 里的宽度一一对应）。
       不折行档：一栏宽 = 定宽像素 + 字符格数×1ch，表格总宽取两倍（容器更宽时由
       .dsh-git-diffwrap 的 min-width:100% 兜到视口宽，两列仍各半）；折行档不看
       这个数 —— 两列各 50%、长词在栏内折。 */
    const DIFF_TAB_COLS = 8
    /* 行号沟：.dsh-git-dno 的 44px + 左右内边距（2+8，两条覆盖加起来一样宽）。 */
    const DIFF_GUTTER_PX = 54
    const DIFF_SIGN_PX = 12
    /* .dsh-git-dtext 的 padding-right。 */
    const DIFF_TEXTPAD_PX = 10
    /* 行选择框 .dsh-git-dpick（配对行的两半算一处，框只画在左半）。 */
    const DIFF_PICK_PX = 14
    /* blame 窄条 .dsh-git-dblame 的 158px + margin-left:8px。 */
    const DIFF_BLAME_PX = 166

    /* 全角/宽字形：CJK 各段、谚文、全角 ASCII 与全角符号、emoji、CJK 扩展 B 起。 */
    function wideCode(code) {
      return (code >= 0x1100 && code <= 0x115f)
        || (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f)
        || (code >= 0xac00 && code <= 0xd7a3)
        || (code >= 0xf900 && code <= 0xfaff)
        || (code >= 0xfe30 && code <= 0xfe6f)
        || (code >= 0xff00 && code <= 0xff60)
        || (code >= 0xffe0 && code <= 0xffe6)
        || (code >= 0x1f300 && code <= 0x1f64f)
        || (code >= 0x1f900 && code <= 0x1f9ff)
        || (code >= 0x20000 && code <= 0x3fffd)
    }

    /* 一段文本在等宽字体里占几格（口径见上面那段注释）。 */
    function textCols(value) {
      const source = typeof value === 'string' ? value : ''
      let cols = 0
      for (let i = 0; i < source.length; i += 1) {
        const code = source.codePointAt(i)
        if (code > 0xffff) i += 1
        if (code === 9) cols = (Math.floor(cols / DIFF_TAB_COLS) + 1) * DIFF_TAB_COLS
        else cols += wideCode(code) ? 2 : 1
      }
      return cols
    }

    /* 一整段补丁渲染成两栏后，**每一栏**至少要多宽：{ chars: 字符格数, px: 定宽像素 }。
       左右两半各算各的，最后取较大者 —— 一栏要同时装得下「左半最宽的行」和「右半
       最宽的行」；一边空着时它的那一侧就是 0，宽度由有内容的那侧定，空的那栏跟着
       它同宽（不再塌）。两 pane 各 50%，所以两个 pane 的 wrap 都写这同一个数：两栏
       的横向滚动范围因此严格一致，同步 scrollLeft 才完整（差一截的话，滚到头会一边
       先停、另一边被拽回来）。

       options: pick（行选择框在左半）、blame（注解窄条在右半）、no（显示行号，
       隐藏行号时行号沟不存在）、span（整行行横穿两栏 = 表格档，宽度折半计入）。 */
    function patchWidths(model, options) {
      const opts = options == null ? {} : options
      const rows = Array.isArray(model) ? model : []
      let leftChars = 0
      let rightChars = 0
      let fullChars = 0
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i]
        if (row == null) continue
        if (row.full === true) {
          const cols = textCols(row.text)
          if (cols > fullChars) fullChars = cols
          continue
        }
        if (row.left != null) {
          const cols = textCols(row.left.text)
          if (cols > leftChars) leftChars = cols
        }
        if (row.right != null) {
          const cols = textCols(row.right.text)
          if (cols > rightChars) rightChars = cols
        }
      }
      /* 行号沟、记号列、正文右内边距两半都有；选择框只在左半、blame 只在右半 ——
         两栏等宽，所以每一栏按「多出来的那两样里更占地方的那样」算。 */
      const base = (opts.no === false ? 0 : DIFF_GUTTER_PX) + DIFF_SIGN_PX + DIFF_TEXTPAD_PX
      let px = base
      if (opts.pick === true) px = base + DIFF_PICK_PX
      if (opts.blame === true && base + DIFF_BLAME_PX > px) px = base + DIFF_BLAME_PX
      let chars = leftChars > rightChars ? leftChars : rightChars
      /* 整行行（hunk / meta / note / 折叠条）。两 pane 档它只画在**左 pane**（右 pane
         只留同高的底，见 PatchBody 里的注释），所以一栏要装得下它**整条** —— 折半那一
         栏会把 meta 行的路径切掉一半。表格档（折行 / 全部差异页）它横穿两栏，折半就
         够（opts.span）。 */
      if (opts.span === true) {
        const half = Math.ceil(fullChars / 2)
        if (half > chars) chars = half
      } else if (fullChars > chars) chars = fullChars
      return { chars: chars, px: px }
    }

    /* ── 两栏各自滚动，另一边同步跟上 ──

       不折行档是两个 pane（各 50%），每边都是自己的滚动容器：横向各一条滚动条、纵向
       也各一条。谁滚了就把 scrollTop / scrollLeft 搬到另一边 —— 值相等时不再写，被写
       的那一边因此不会再往回写，事件链自然止住（59-merge.js 的 mergeSyncPanes 是同
       一个读法，那边是三栏）。纵向也同步：两 pane 的行高与 pad 完全一样，同步之后
       同一行天然落在同一水平线上。 */
    function syncDiffPanes(source, target) {
      if (source == null || target == null) return
      if (target.scrollTop !== source.scrollTop) target.scrollTop = source.scrollTop
      if (target.scrollLeft !== source.scrollLeft) target.scrollLeft = source.scrollLeft
    }

    function PatchBody(props) {
      const showCr = props.showCr === true
      const collapse = props.collapse === true
      const wrap = props.wrap === true
      /* 行选择模式（props.pick）：只画框、只报点击，选中集合与补丁重建都在
         DiffView 那边 —— 两个分节各自一份选择，串味从这一层起就不可能。 */
      const pick = props.pick === true
      const picked = props.picked != null ? props.picked : {}
      const view = { showCr: showCr, ws: props.ws === true, no: props.no !== false, guides: props.guides === true }
      /* hideFileMeta：聚合页用（见 FILE_META_PREFIX 那段注释）。过滤在配对之前做，
         行模型与行号都不受影响 —— 那几行本来就不带编号。 */
      const hideFileMeta = props.hideFileMeta === true
      /* flat：「一页看全部差异」（55b-diffall.js）的补丁。那一页没有固定高度的滚动
         容器 —— 整页（.dsh-git-dallbody）就是视口，每个补丁按内容长高。两 pane 的
         两套滚动条是「贴视口底部的独立滚动」这一层的读法：没有视口就没有它，而且
         内容等于高度时横向滚动条又会撑出十几像素的竖向溢出（滚动条的经典回授），
         所以那一档仍走表格：一张表、整块一个滚动容器，与这一轮改动前逐字节一样。 */
      const flat = props.flat === true
      const paired = useMemo(function () {
        const rows = pairRows(diffRows(props.patch), showCr)
        if (hideFileMeta !== true) return rows
        const out = []
        for (let i = 0; i < rows.length; i += 1) if (fileMetaRow(rows[i]) !== true) out.push(rows[i])
        return out
      }, [props.patch, showCr, hideFileMeta])
      /* 每个 hunk 里可选的那几处改动，按出现顺序收好：hunk 头的框要一次选中/取消
         整段，它得知道这一段里有哪些东西可选（点击时把整张清单递给 DiffView）。 */
      const unitsByHunk = useMemo(function () {
        const map = {}
        if (pick !== true) return map
        for (let i = 0; i < paired.length; i += 1) {
          const one = rowPick(paired[i])
          if (one === null) continue
          if (map[one.h] === undefined) map[one.h] = []
          map[one.h].push({ id: pickId(one), h: one.h, lines: one.lines })
        }
        return map
      }, [paired, pick])
      const [expandedRuns, setExpandedRuns] = React.useState({})
      /* 换补丁或全局收放时，逐段展开的记录作废 —— 与 IDEA 的「收起」同一条语义。 */
      React.useEffect(function () { setExpandedRuns({}) }, [props.patch, collapse])

      const model = useMemo(function () {
        if (collapse !== true) return paired
        const out = []
        let run = null
        const flush = function () {
          if (run === null) return
          if (run.rows.length > FOLD_MIN) {
            /* 折叠条的文案在这里定一次：渲染与宽度账读的是同一份（patchWidths 算
               row.text 的格数）—— 文案里那个 N 变了，两处一起变。 */
            out.push({
              kind: 'foldbar', full: true, count: run.rows.length,
              open: expandedRuns[run.start] === true, at: run.start,
              text: expandedRuns[run.start] === true
                ? '⌃ 收起未更改的 ' + String(run.rows.length) + ' 行'
                : '⋯ 展开未更改的 ' + String(run.rows.length) + ' 行',
            })
            if (expandedRuns[run.start] === true) {
              for (let k = 0; k < run.rows.length; k += 1) out.push(run.rows[k])
            }
          } else {
            for (let k = 0; k < run.rows.length; k += 1) out.push(run.rows[k])
          }
          run = null
        }
        for (let i = 0; i < paired.length; i += 1) {
          const row = paired[i]
          if (row.kind === 'ctx') {
            if (run === null) run = { start: i, rows: [] }
            run.rows.push(row)
            continue
          }
          flush()
          out.push(row)
        }
        flush()
        return out
      }, [paired, collapse, expandedRuns])

      const blameMap = useMemo(function () {
        const map = {}
        const lines = props.blame != null && Array.isArray(props.blame.lines) ? props.blame.lines : []
        for (let i = 0; i < lines.length; i += 1) {
          const one = lines[i]
          if (one != null && typeof one.no === 'number' && map[String(one.no)] === undefined) map[String(one.no)] = one
        }
        return map
      }, [props.blame])

      /* 两栏等宽的账（口径见 patchWidths 上面那段注释）：只由内容定，与「哪边有
         内容」无关 —— 一侧空着时空的半列也跟着有内容那侧同宽。折行档不用它。 */
      const widths = useMemo(function () {
        return patchWidths(model, {
          pick: pick, blame: props.blame != null, no: view.no === true,
          /* 表格档（折行 / 全部差异页）的整行行横穿两栏，宽度折半计入。 */
          span: wrap === true || flat === true,
        })
      }, [model, pick, props.blame != null, view.no, wrap, flat])

      /* 自动换行时行高不定（19px 的整数倍假设破产），虚拟窗口整体让位：全量渲染。
         补丁本身有展示上限（6000 行 / 400KB），全量的 DOM 是封顶的。 */
      const winRaw = useVirtualWindow('diff:' + props.id, wrap === true ? 0 : model.length, DIFF_ROW_H)
      const win = wrap === true ? { first: 0, last: model.length } : winRaw

      /* ── 两 pane 的节点（只有不折行档有）──
         ref 回调必须是稳定身份（12-window.js 的 attach 同一个理由）：每趟渲染换一个
         函数，React 会先把旧节点 detach 再 attach 新节点，中间那次量高就白做了。
         虚拟窗口挂在右 pane（scrollNodes 只装一个节点），两 pane 的几何由结构保证
         一致（同一个 wrap 宽、同一批行高、pad 也一样），量哪一边都是同一份答案。 */
      const [paneBox] = React.useState(function () { return { old: null, next: null } })
      const attachOld = useCallback(function (node) { paneBox.old = node }, [])
      const attachNext = useCallback(function (node) { paneBox.next = node; win.attach(node) }, [win.attach])
      /* 谁滚了谁当源：同步另一 pane，再复量一次窗口（复量读的是右 pane 的
         scrollTop —— 那一步的同步已经把它写成同一个值了）。 */
      const scrollPane = function (side) {
        return function () {
          if (side === 'old') syncDiffPanes(paneBox.old, paneBox.next)
          else syncDiffPanes(paneBox.next, paneBox.old)
          win.measure()
        }
      }

      /* ── 一行两半的内容 ──
         折行档（一张表的两列）与不折行档（两个 pane）共用这一份 —— 两种档只是外壳
         不同（td 还是 div、一张表还是两个滚动容器），行里的东西一样。左半：选择框、
         记号、正文、行号；右半：行号、blame 窄条、记号、正文。行号与记号格都挂行号
         菜单：隐藏行号后右键记号还在。 */
      const halfKids = function (row, side, prefix, rowBox) {
        const cell = side === 'old' ? row.left : row.right
        const out = []
        if (side === 'old') {
          /* 行数固定的选择框槽位（上下文行留空槽）：有框和没框的行，文字起点对齐。 */
          out.push(pick !== true ? null : h('span', { key: 'pk', className: 'dsh-git-dpick' }, rowBox))
          out.push(h('span', { key: 'sg', className: 'dsh-git-dsign', onContextMenu: props.onGutterMenu }, cell.sign))
          out.push(h('span', { key: 'tx', className: 'dsh-git-dtext' }, cellChildren(cell, view, prefix)))
          out.push(view.no === true
            ? h('span', { key: 'no', className: 'dsh-git-dno', onContextMenu: props.onGutterMenu }, cell.no)
            : null)
          return out
        }
        out.push(view.no === true
          ? h('span', { key: 'no', className: 'dsh-git-dno', onContextMenu: props.onGutterMenu }, cell.no)
          : null)
        out.push(props.blame != null ? blameCell(blameMap, cell.no, prefix) : null)
        out.push(h('span', { key: 'sg', className: 'dsh-git-dsign', onContextMenu: props.onGutterMenu }, cell.sign))
        out.push(h('span', { key: 'tx', className: 'dsh-git-dtext' }, cellChildren(cell, view, prefix)))
        return out
      }

      /* 未更改片段的折叠条（一整行一只按钮）。 */
      const foldButton = function (row) {
        return h('button', {
          key: 'fb', type: 'button', className: 'dsh-git-dfold',
          title: row.open === true
            ? '收起这 ' + String(row.count) + ' 行未更改的内容（再点展开条恢复）'
            : '展开这 ' + String(row.count) + ' 行未更改的内容',
          onClick: function () {
            setExpandedRuns(function (previous) {
              const next = Object.assign({}, previous)
              if (next[row.at] === true) delete next[row.at]
              else next[row.at] = true
              return next
            })
          },
        }, row.text)
      }

      /* ── 窗口内的行，连同它们那两只框 ──
         行选择（每一处改动一只框）与整段选择（hunk 头一只框）先收好：折行的表格档
         把它们铺进两列 td，不折行档把左右两半分别铺进两个 pane —— 两种外壳读同一
         份清单。 */
      const items = []
      for (let i = win.first; i < win.last; i += 1) {
        const row = model[i]
        let rowBox = null
        let hunkBox = null
        if (row.full === true) {
          /* hunk 头的框：一段一次选中/取消，长补丁里不用逐行点。 */
          const hunkUnits = pick === true && row.kind === 'hunk' && row.hunk !== undefined && unitsByHunk[row.hunk] !== undefined
            ? unitsByHunk[row.hunk] : null
          if (hunkUnits !== null && hunkUnits.length > 0) {
            let chosen = 0
            for (let k = 0; k < hunkUnits.length; k += 1) if (picked[hunkUnits[k].id] !== undefined) chosen += 1
            const state = chosen === 0 ? 'none' : (chosen === hunkUnits.length ? 'all' : 'some')
            hunkBox = stageBox('hp' + i, state,
              state === 'all'
                ? '取消选中这一段（' + String(hunkUnits.length) + ' 处改动）'
                : '选中这一段（' + String(hunkUnits.length) + ' 处改动）',
              function () { props.onPickHunk(row.hunk, hunkUnits, state !== 'all') })
          }
        } else if (pick === true) {
          /* 一处改动一只框（配对行的两半算一处），坐标在 rowPick 里。 */
          const one = rowPick(row)
          if (one !== null) {
            const on = picked[pickId(one)] !== undefined
            rowBox = stageBox('pp' + i, on ? 'all' : 'none',
              on ? '取消选中这一处改动' : '选中这一处改动（' + String(one.lines.length) + ' 行）',
              function () { props.onPick(one.h, one.lines, on !== true, pickId(one)) })
          }
        }
        items.push({ i: i, row: row, rowBox: rowBox, hunkBox: hunkBox })
      }

      const padTop = win.first * DIFF_ROW_H
      const padBottom = (model.length - win.last) * DIFF_ROW_H
      const panePad = function (key, height) {
        return height > 0 ? h('div', { key: key, style: { height: height + 'px' } }) : null
      }

      /* ── 表格档：一张表（table + colgroup 两格各 50%）──
         两 pane 的分法要求「两栏的行一样高」，所以两种情形退回一张表：
          · 折行档（wrap）：行高由内容定（长词在栏内折），左右两栏的行会这边高那边矮；
          · 全部差异页（flat）：没有固定高度的视口，两套滚动条无处安放（见上面 flat）。
         整行仍横跨两列（真 colspan=2 的 td）、两列各 50% 靠 colgroup 钉死，整块一个
         滚动容器；折行档的 wrap 容器退回 100% 宽（容器不限宽就折不起来），全部差异页
         的 wrap 容器按两栏那笔宽度账铺开（超宽时组内横向滚动）。这一档的横向滚动条
         只在内容真比容器宽时才出现，不需要两栏各一条 —— 单边的横向滚动是「单文件
         差异（不折行）」那一档的读法。 */
      if (wrap === true || flat === true) {
        const shown = []
        for (let k = 0; k < items.length; k += 1) {
          const it = items[k]
          const i = it.i
          const row = it.row
          if (row.full === true) {
            if (row.kind === 'foldbar') {
              /* 折叠条也横跨两列（一格 colspan=2 的 td）：按钮占满整行。 */
              shown.push(h('tr', { key: 'r' + i, className: 'dsh-git-dline dsh-git-dl-fold' },
                h('td', { key: 'f', colSpan: 2, className: 'dsh-git-dfull' }, foldButton(row))))
              continue
            }
            /* hunk / meta / note：一格横跨两列整行。 */
            shown.push(h('tr', { key: 'r' + i, className: 'dsh-git-dline dsh-git-dl-' + row.kind },
              h('td', { key: 'f', colSpan: 2, className: 'dsh-git-dfull' },
                it.hunkBox === null ? null : h('span', { key: 'pk', className: 'dsh-git-dpick' }, it.hunkBox),
                row.text)))
            continue
          }
          shown.push(h('tr', { key: 'r' + i, className: 'dsh-git-dline' + row.cls },
            h('td', { key: 'o', className: 'dsh-git-dhalf dsh-git-dhalf-old' + halfMark(row.left) },
              halfKids(row, 'old', 'l' + i, it.rowBox)),
            h('td', { key: 'n', className: 'dsh-git-dhalf dsh-git-dhalf-new' + halfMark(row.right) },
              halfKids(row, 'new', 'r' + i, it.rowBox))))
        }
        /* 折行档不要这笔宽度（100% + 两列各半 + 栏内折行，见 .dsh-git-diffwrap-wrap）；
           全部差异页要（两栏 = 定宽 + 最宽那侧的字符格数，整块取两倍，超宽时组内横向
           滚动），虚拟窗口在那一页量出来就是「全部」，两端垫块因此是 0。 */
        const tableStyle = wrap === true
          ? undefined
          : {
              minHeight: (model.length * DIFF_ROW_H) + 'px',
              width: 'calc(' + String(widths.chars * 2) + 'ch + ' + String(widths.px * 2) + 'px)',
            }
        return h('div', {
          className: 'dsh-git-diff dsh-git-diff-wrap',
          /* 折行档让位给全量渲染（win 已经是全部），不挂 ref/onScroll；全部差异页照旧
             挂在根上 —— 那一页量出来的都是「全部」，挂不挂行为一样，但滚动事件与旧
             行为一个字节都不差。 */
          ref: wrap === true ? undefined : win.attach,
          onScroll: wrap === true ? undefined : win.measure,
        },
          h('div', { className: 'dsh-git-diffwrap' + (wrap === true ? ' dsh-git-diffwrap-wrap' : ''), style: tableStyle },
            panePad('pad-top', padTop),
            h('table', { key: 'table', className: 'dsh-git-dtable' + (wrap === true ? ' dsh-git-dtable-wrap' : '') },
              h('colgroup', { key: 'cols' },
                h('col', { key: 'left', style: { width: '50%' } }),
                h('col', { key: 'right', style: { width: '50%' } })),
              h('tbody', { key: 'rows' }, shown)),
            panePad('pad-bottom', padBottom)))
      }

      /* ── 不折行档：两个 pane，各 50%、各自滚动 ──
         左 pane 只画左半（选择框、记号、正文、行号），右 pane 只画右半（行号、blame、
         记号、正文）；行高都钉在 18px（DIFF_ROW_H），pad-top / pad-bottom 两边一样，
         所以同步 scrollTop 之后同一行天然落在同一水平线上。

         结构行（hunk / meta / note / 折叠条）两 pane 各画一行、高一样：**文字（与可点
         的折叠按钮、hunk 的整段选择框）只在左 pane**，右 pane 是同一个底色的空行 ——
         整行的带子因此横贯两栏，而同一句话不会在两栏各出现一次。行选择框也只有一份
         （在左 pane），不重复入口。

         两个 wrap 的内容宽都写 patchWidths 的同一个数（一栏装得下最宽的那一行），
         再被 CSS 的 min-width:100% 兜到「不比 pane 窄」—— 两栏的横向滚动范围因此一致，
         同步出来的位置才处处对得齐；一边整段是空的也一样（宽度由两侧较宽者定）。 */
      const paneStyle = {
        minHeight: (model.length * DIFF_ROW_H) + 'px',
        width: 'calc(' + String(widths.chars) + 'ch + ' + String(widths.px) + 'px)',
      }
      const paneRowOf = function (it, side) {
        const i = it.i
        const row = it.row
        if (row.full === true) {
          const cls = 'dsh-git-drow dsh-git-dline dsh-git-dfull dsh-git-dl-' + row.kind
          if (side === 'new') {
            /* 右 pane 的同高占位：底色的带子连过去，文字不重复。 */
            return h('div', { key: 'r' + i, className: cls })
          }
          if (row.kind === 'foldbar') {
            return h('div', { key: 'r' + i, className: 'dsh-git-drow dsh-git-dline dsh-git-dfull dsh-git-dl-fold' },
              foldButton(row))
          }
          return h('div', { key: 'r' + i, className: cls },
            it.hunkBox === null ? null : h('span', { key: 'pk', className: 'dsh-git-dpick' }, it.hunkBox),
            row.text)
        }
        const cell = side === 'old' ? row.left : row.right
        return h('div', {
          key: 'r' + i,
          /* 行自己就是那一半：类名沿用 dhalf/-old/-new（底色、行号沟的对齐方向、词级
             高亮都是按这三个类挂的），display 由 CSS 在 pane 档里改成 block。 */
          className: 'dsh-git-drow dsh-git-dline dsh-git-dhalf dsh-git-dhalf-' + side + halfMark(cell) + row.cls,
        }, halfKids(row, side, (side === 'old' ? 'l' : 'r') + i, it.rowBox))
      }
      const oldRows = []
      const nextRows = []
      for (let k = 0; k < items.length; k += 1) {
        oldRows.push(paneRowOf(items[k], 'old'))
        nextRows.push(paneRowOf(items[k], 'new'))
      }
      const paneOf = function (side, rows) {
        const isOld = side === 'old'
        return h('div', {
          key: side,
          className: 'dsh-git-dpane dsh-git-dpane-' + side,
          ref: isOld ? attachOld : attachNext,
          onScroll: scrollPane(side),
        },
          h('div', { key: 'wrap', className: 'dsh-git-dpane-wrap', style: paneStyle },
            panePad('pad-top', padTop),
            rows,
            panePad('pad-bottom', padBottom)))
      }
      return h('div', { className: 'dsh-git-diff dsh-git-diff-panes' },
        paneOf('old', oldRows),
        /* 两栏之间一条 1px 分隔线（自己一格，不吃两 pane 的宽度：两个 pane 各
           flex:1 1 0，严格等宽）。 */
        h('div', { key: 'split', className: 'dsh-git-dsplit' }),
        paneOf('new', nextRows))
    }

    /* The two icon buttons this view needs, in the panel's own vocabulary: the
       same classes as the toolbar's icon tools (so they are the same hit area and
       the same hover), the mirror of the chevron the branch rows use for "go
       there", and the glyph the panel's own refresh already draws. */
    function diffIconButton(key, glyph, title, onClick, options) {
      const opts = options == null ? {} : options
      const classes = ['dsh-git-tool', 'dsh-git-tool-ico']
      /* 显隐开关要看得见自己现在的状态：和面板头部工具条同一个「按亮」的读法。 */
      if (opts.on === true) classes.push('dsh-git-tool-on')
      return h('button', {
        key: key, type: 'button', className: classes.join(' '),
        disabled: opts.disabled === true, title: title, onClick: onClick,
      }, glyph)
    }

    function DiffSection(props) {
      const row = props.row
      const reply = row.reply
      let body
      if (row.failure !== undefined) {
        body = h('div', { className: 'dsh-git-pane dsh-git-error' }, row.failure)
      } else if (reply == null || reply.ok !== true) {
        const said = reply != null ? text(reply.stderr) : ''
        body = h('div', { className: 'dsh-git-pane dsh-git-error' }, said.length > 0 ? said : '无法读取差异')
      } else if (reply.binary === true) {
        body = h('div', { className: 'dsh-git-pane dsh-git-dim' }, '二进制文件，没有可显示的差异')
      } else if (reply.empty === true) {
        body = h('div', { className: 'dsh-git-pane dsh-git-dim' }, '没有差异')
      } else {
        body = h(PatchBody, {
          id: row.req.key, patch: reply.text, showCr: props.showCr,
          ws: props.ws, no: props.no, guides: props.guides, wrap: props.wrap,
          blame: props.blame, collapse: props.collapse, onGutterMenu: props.onGutterMenu,
          pick: props.pick === true, picked: props.picked, onPick: props.onPick, onPickHunk: props.onPickHunk,
          hideFileMeta: props.hideFileMeta === true,
        })
      }
      return h('div', { key: 'sec-' + row.req.key, className: 'dsh-git-diffsec-wrap' },
        props.labeled === true && row.req.label.length > 0
          ? h('div', { key: 'h', className: 'dsh-git-diffsec' },
              row.req.label,
              reply != null && reply.ok === true
                ? h('span', { key: 'c', className: 'dsh-git-diffcount' }, diffCounts(reply))
                : null)
          : null,
        body)
    }

    /* 一份补丁（几个分节合起来）的指纹：行选择账靠它判断「还是不是同一份补丁」。
       FNV-1a 逐字符滚一遍，只用来判等，不承载任何语义；一次读算一次，与渲染次数
       无关（结果存进 state，不是每趟渲染重算）。 */
    function patchStampOf(rows) {
      const parts = []
      for (let i = 0; i < rows.length; i += 1) {
        const one = rows[i]
        const reply = one != null ? one.reply : null
        if (reply == null || reply.ok !== true) { parts.push(text(one != null ? one.req.key : '') + '=-'); continue }
        const source = text(reply.text)
        let hash = 2166136261
        for (let j = 0; j < source.length; j += 1) {
          hash ^= source.charCodeAt(j)
          hash = (hash * 16777619) >>> 0
        }
        parts.push(text(one.req.key) + '=' + String(hash) + ':' + String(reply.added) + ':' + String(reply.removed))
      }
      return parts.join('|')
    }

    function diffCounts(reply) {
      return [
        h('span', { key: 'a', className: 'dsh-git-diffadd' }, '+' + String(reply.added)),
        ' ',
        h('span', { key: 'd', className: 'dsh-git-diffdel' }, '−' + String(reply.removed)),
      ]
    }

    /* ── the diff's right rail: the list this patch came from ──

       补丁回答的是一个文件，而点开它的那个列表（一次提交的文件、变更页的改动）
       几乎从来不止一个文件 —— 退回去再点下一个是两步，右列把它并成一步。两路
       都走 CommitDetail 同一棵树（同一套 buildTree/flattenTree、同一个
       '@files' 前缀：在详情里折起来的目录，右列里仍然折着）；变更那一路的叶子
       行尾仍带上 暂存/未跟踪 的标记（状态字母复用 statusClass/statusLabel，和
       变更页是同一个读法），git 折叠的未跟踪目录不进树。 */

    function DiffFileRail(props) {
      const rail = props.rail
      const current = text(props.current)
      /* 目录行自己的选中：右列是导航列表，面板那格 selectedKey 管的是被这块屏
         替换掉的两块列表，不该被这里的单击挪走。 */
      const [dirKey, setDirKey] = React.useState(null)
      /* 当前文件那一行的节点：换文件时把它滚进视野。block:'nearest' —— 已经在
         屏上就一个像素都不动，读者不会被突然的滚动带走。 */
      const [rowBox] = React.useState(function () { return { node: null } })
      React.useEffect(function () {
        if (rowBox.node != null && typeof rowBox.node.scrollIntoView === 'function') {
          rowBox.node.scrollIntoView({ block: 'nearest' })
        }
      }, [current])

      /* 目录行复用 treeDirRow（44-treerow.js）那份唯一的构造，两边长得一样；
         折叠沿用面板的 collapsed 表 —— 键名与 CommitDetail 的树相同。 */
      /* 右键挂点：rail 上带 listKind / rev（面板在构造 rail 时写好 —— 提交那一路
         rev 是 detail.hash，选区那一路是 selSpan.head），别在这里再发读。面板没接
         onFileContext 时行上不挂右键，行为与从前一字不差。 */
      const dirHandle = { selectedKey: dirKey, onSelect: setDirKey, onToggle: props.onToggle }
      if (typeof props.onFileContext === 'function') {
        dirHandle.onContext = function (node, event) {
          props.onFileContext(fileMenuTarget(rail.listKind, rail.rev, rail.repo, node.path, { dir: true }), event)
        }
      }
      /* 叶子行的右键：同一份 target 拼法，带上这一行已知的标记（暂存/未跟踪/改名
         来源），菜单的启用矩阵全从这些标记读。 */
      const rowContext = typeof props.onFileContext === 'function'
        ? function (path, extra) {
            return function (event) {
              props.onFileContext(fileMenuTarget(rail.listKind, rail.rev, rail.repo, path, extra), event)
            }
          }
        : null
      let title = ''
      const rows = []
      if (rail.kind === 'commit') {
        const entries = []
        for (let i = 0; i < rail.files.length; i += 1) {
          const path = text(rail.files[i].path)
          if (path.length === 0) continue
          entries.push({ segments: path.split('/'), data: rail.files[i] })
        }
        title = String(rail.files.length) + ' 个文件'
        const tree = buildTree(entries)
        /* 末位 false：文件树不压扁，每个目录段独立一行（见 42-tree.js flattenTree）。 */
        const flat = flattenTree(tree, 0, '@files', props.collapsed, [], '@files', false)
        for (let i = 0; i < flat.length; i += 1) {
          const node = flat[i]
          if (node.kind === 'dir') {
            rows.push(treeDirRow(node, dirHandle, String(node.count) + ' 个文件'))
            continue
          }
          const file = node.data || {}
          const mine = text(file.path) === current
          rows.push(h('div', {
            className: 'dsh-git-trow' + (mine ? ' dsh-git-trow-sel' : ''),
            key: node.id,
            style: { paddingLeft: (6 + node.depth * 12) + 'px' },
            title: text(file.path) + '（点开看差异）',
            ref: mine === true ? function (node) { rowBox.node = node } : undefined,
            onClick: function () { if (typeof props.onOpenFile === 'function') props.onOpenFile(file) },
            onContextMenu: rowContext === null ? undefined : rowContext(text(file.path),
              { untracked: false, staged: false, conflict: false, from: text(file.from), raw: file }),
          },
            h('span', { className: 'dsh-git-tw' }),
            h('span', { className: 'dsh-git-st' + statusClass(file.status) }, statusLabel(file.status)),
            h('span', { className: 'dsh-git-tname' }, node.name)))
        }
      } else {
        /* 变更那一路：和提交那一路走同一棵树（同一套 buildTree/flattenTree、
           同一个 '@files' 前缀），只有叶子行不同 —— 行尾仍带 暂存/未跟踪/未暂存
           的标记，目录已经画在树上了，行内不再铺目录压暗。git 折叠成一条的未
           跟踪目录（路径以 / 结尾）不是文件，点它也没有差异，不进树。 */
        title = '变更文件'
        const entries = []
        const sorted = rail.changes.slice()
        sorted.sort(function (a, b) { return a.path < b.path ? -1 : (a.path > b.path ? 1 : 0) })
        for (let i = 0; i < sorted.length; i += 1) {
          const entry = sorted[i]
          const path = text(entry.path)
          if (path.length === 0 || path.slice(-1) === '/') continue
          entries.push({ segments: path.split('/'), data: entry })
        }
        const tree = buildTree(entries)
        /* 末位 false：文件树不压扁，每个目录段独立一行（见 42-tree.js flattenTree）。 */
        const flat = flattenTree(tree, 0, '@files', props.collapsed, [], '@files', false)
        for (let i = 0; i < flat.length; i += 1) {
          const node = flat[i]
          if (node.kind === 'dir') {
            rows.push(treeDirRow(node, dirHandle, String(node.count) + ' 个文件'))
            continue
          }
          const entry = node.data || {}
          const path = text(entry.path)
          const mine = path === current
          const mark = entry.staged === true ? '已暂存' : (entry.untracked === true ? '未跟踪' : '未暂存')
          rows.push(h('div', {
            className: 'dsh-git-trow' + (mine ? ' dsh-git-trow-sel' : ''),
            key: node.id,
            style: { paddingLeft: (6 + node.depth * 12) + 'px' },
            title: path + '（点开看差异）',
            ref: mine === true ? function (node) { rowBox.node = node } : undefined,
            onClick: function () { if (typeof props.onOpenFile === 'function') props.onOpenFile(entry) },
            onContextMenu: rowContext === null ? undefined : rowContext(path,
              { untracked: entry.untracked === true, staged: entry.staged === true,
                conflict: entry.conflict === true, from: '', raw: entry }),
          },
            h('span', { className: 'dsh-git-tw' }),
            h('span', { className: 'dsh-git-st' + statusClass(entry.displayCode) }, statusLabel(entry.displayCode)),
            h('span', { className: 'dsh-git-tname' }, node.name),
            h('span', {
              key: 'm', className: 'dsh-git-diffrail-mark',
              title: entry.staged === true ? '已暂存（改动在索引里）'
                : (entry.untracked === true ? '未跟踪（git 还没见过这个路径）' : '未暂存（改动在工作区）'),
            }, mark)))
        }
      }

      return h('div', { className: 'dsh-git-diffrail' },
        h('div', { key: 'h', className: 'dsh-git-diffrail-head' }, title),
        h('div', { key: 'l', className: 'dsh-git-diffrail-list' }, rows))
    }

    /* ── 「查看文件」：把这一个文件交给 DSH 官方的右侧文件页 ──

       补丁回答的是「改成了什么样」，有时读者要的是整个文件。DSH 官方的右侧文件页
       （sidebar-right 包提供的 controller，ctx.reflect 里的 'sidebarRight'）本来就是
       干这个的 —— 接它的 openResource 即可，这里不再自己画一个阅读器，也不传行号：
       打开的就是工作区里的当前内容。地址的拼法照官方 sidebar-files 的
       sessionFileAddress 逐字对齐：反斜杠归一为 /、去掉前导 ./，sessionId 与路径
       按 / 分段 encodeURIComponent 并把 %3A 还原为 ':'（盘符的冒号保持字面，官方
       的注释就是这么写的）—— 拼法差一个字符 Host 就会当成另一个资源。

       按钮画不画有三道守卫，任何一道不过就不画，而不是画一个点了必败的按钮：
       官方服务不在（bridge 版没有 pkg 层；老版 dsh —— engines 声明 >=0.1.5-rc.1
       那个年代也还没有这个口子）；会话工作区未知（24-repos.js 的 workspaceOf，
       扫描没落地就答不出「这个文件在不在里面」）；绝对路径越出工作区（官方 Host
       拒绝读工作区外的路径，点开只会是一个错误页）。多仓库的分组里 diff 属于
       target.repo 那个仓库，所以路径的根由调用方按 diffRepo/effectiveRepo 传进来
       （repoRoot），不能拿「屏上生效仓库」凑数。 */

    /* 官方口径的地址段编码：encodeURIComponent 之后把 %3A 还原成 ':'。 */
    function encodeFileSegment(segment) {
      return encodeURIComponent(segment).replace(/%3A/gi, ':')
    }

    /* dsh-resource://file/session/<sessionId>/<路径>。官方实现先归一路径再分段
       编码，这里同样把两步写在一起，省得调用点各自归一。 */
    function diffFileAddress(sessionId, path) {
      const normalized = text(path).replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
      return 'dsh-resource://file/session/' + encodeFileSegment(text(sessionId)) + '/'
        + normalized.split('/').map(encodeFileSegment).join('/')
    }

    /* 点击的全部动作。openResource 是官方服务自己的路，它抛什么都不是这个面板
       的错 —— 只把原话送进控制台，界面一个字节不动。 */
    function openDiffFile(sessionId, path) {
      try {
        ctx.get('sidebarRight').openResource(diffFileAddress(sessionId, path))
      } catch (failure) {
        console.error('dsh-git-idea:', failure)
      }
    }

    /* 三道守卫，一次说清。过了返回 {ok:true, absolute}（绝对路径，调用方原样用它
       —— 守卫审过的地址和真正打开的地址必须是同一个）；不过返回 {ok:false, why}，
       why 是一句人话，右键菜单的置灰 title 直接引用它（viewFileButton 那边不过就
       不画按钮，用不上 why，但一条守卫只该有一份答案）。 */
    function viewFileGuard(target, sessionId, repoRoot) {
      const side = ctx.get('sidebarRight')
      if (side == null || typeof side.openResource !== 'function') {
        return { ok: false, why: '这个 DSH 版本没有右侧文件页（sidebarRight 服务不在）' }
      }
      const root = workspaceOf(sessionId).replace(/\\/g, '/').replace(/\/+$/, '')
      const repo = text(repoRoot).replace(/\\/g, '/').replace(/\/+$/, '')
      if (root.length === 0) return { ok: false, why: '会话工作区还没读出来，说不出这个文件在不在里面' }
      if (repo.length === 0) return { ok: false, why: '还不知道这个仓库的根路径' }
      const absolute = (repo + '/' + text(target.path)).replace(/\\/g, '/')
      if (absolute !== root && absolute.indexOf(root + '/') !== 0) {
        return { ok: false, why: '仓库在会话工作区之外，官方文件页拒绝打开工作区外的路径' }
      }
      return { ok: true, absolute: absolute }
    }

    /* 三道守卫全过才返回按钮，否则 null。 */
    function viewFileButton(target, sessionId, repoRoot) {
      const guarded = viewFileGuard(target, sessionId, repoRoot)
      if (guarded.ok !== true) return null
      return h('button', {
        key: 'viewfile', type: 'button', className: 'dsh-git-btn',
        title: '在右侧文件页打开完整文件（工作区当前内容；提交那一路打开的也是工作区里的这一版）',
        onClick: function () { openDiffFile(sessionId, guarded.absolute) },
      }, '查看文件')
    }

    function DiffView(props) {
      const target = props.target
      /* 回车符开关是这个浏览器自己的显示偏好（20-prefs.js 的 settings 层）。在
         这里读一次、往下传到 PatchBody：勾选只把已拿到的补丁换个画法（配对与词级
         差异在同一个 useMemo 里重算），一个 git/diff 都不会重发。行号菜单那组外观
         开关（空格可视化 / 行号 / 缩进参考线 / 自动换行）同层同读法。 */
      const settings = useGitSettings()
      const showCr = settings.diffShowCr === true
      const requests = diffRequests(target)
      const shape = diffShape(requests, target)
      const [rows, setRows] = React.useState(null)
      /* 右列默认在：要看的是「这一批修改」，藏起来才是少数场合 —— 头部那个按钮
         一下把它收掉，补丁区拿回整宽。 */
      const [railOpen, setRailOpen] = React.useState(true)
      /* ── 「收起未更改的片段」的大上下文读 ──

         默认收起（fragOpen=false）走的是普通 -U3 读，画面与从前一字不差，不发额外
         的读。读者第一次展开（fragOpen=true）时置 bigEver，这里照同一批请求按
         -U 大上下文 + 免字符截断再读一次；读到的整补丁从此留在手里 —— 收放只换
         画法（折叠条的出现/消失、逐段展开），一个字节都不重读。换文件（shape 变）
         按同一形状重读大上下文的那批。行数上限宿主照旧封着（6000 行），超限按
         「差异过长」警告，不给截过的账冒充完整折叠。 */
      const foldContext = 100000
      const [big, setBig] = React.useState(null)
      const [bigEver, setBigEver] = React.useState(false)
      React.useEffect(function () {
        if (props.fragOpen === true && bigEver !== true) setBigEver(true)
      }, [props.fragOpen, bigEver])
      React.useEffect(function () {
        if (bigEver !== true) return undefined
        let alive = true
        const jobs = []
        const list = diffRequests(target)
        for (let i = 0; i < list.length; i += 1) {
          const req = list[i]
          const payload = { sessionId: props.sessionId, mode: req.mode, path: target.path, context: foldContext, full: true }
          if (props.repo.length > 0) payload.repo = props.repo
          if (text(target.from).length > 0) payload.from = target.from
          if (req.ref !== undefined) payload.ref = req.ref
          jobs.push(callHost('git/diff', payload).then(function (reply) {
            return { req: req, reply: reply }
          }, function (failure) {
            return { req: req, failure: failureText(failure) }
          }))
        }
        Promise.all(jobs).then(function (answered) {
          if (alive) setBig({ shape: shape, rows: answered })
        })
        return function () { alive = false }
      }, [shape, props.repo, props.sessionId, props.sig, bigEver])

      React.useEffect(function () {
        let alive = true
        setRows(null)
        const jobs = []
        const list = diffRequests(target)
        for (let i = 0; i < list.length; i += 1) {
          const req = list[i]
          const payload = { sessionId: props.sessionId, mode: req.mode, path: target.path }
          if (props.repo.length > 0) payload.repo = props.repo
          if (text(target.from).length > 0) payload.from = target.from
          if (req.ref !== undefined) payload.ref = req.ref
          jobs.push(callHost('git/diff', payload).then(function (reply) {
            return { req: req, reply: reply }
          }, function (failure) {
            return { req: req, failure: failureText(failure) }
          }))
        }
        Promise.all(jobs).then(function (answered) {
          if (alive !== true) return
          setRows(answered)
          /* 这一份补丁的指纹：行选择账的坐标只对「这一份」成立，读数换了就要清账。
             用正文的指纹而不是 sig：面板重读（⟳ 落地后再加一次 diffAt）常常读回
             同一份补丁，那时把读者刚勾好的行清掉没有道理 —— 坐标没变，旧账是对的。 */
          setPickStamp(patchStampOf(answered))
        })
        return function () { alive = false }
        /* `sig` is the row's own state as the last workspace read reported it:
           staging a file, or letting it be staged, changes it, and the patch
           behind this view has to follow that. An edit nobody told the panel
           about does not move it — that is what the refresh button is for. */
      }, [shape, props.repo, props.sessionId, props.sig])

      /* ── 按行暂存的选择账 ──

         账按分节各记一份（两个分节各自一个按钮，同一屏两段差异时不会串味），键是
         分节键（staged / worktree），值是「处改动」的表：pickId → {h, lines}。
         坐标属于某一份具体的补丁：换文件（shape）、补丁正文真的变了（pickStamp）、
         或者屏幕上的补丁从普通那份换成大上下文那份（pickView，见下面），都要清空
         —— 旧坐标在新补丁里可能指向另一处 ± 行，宁可让读者重选，也不拿旧账去打
         新补丁。只按 sig 清是不行的：整树重读常常读回同一个补丁，那一下会把读者
         刚勾的行抹掉。 */
      const [picks, setPicks] = React.useState({})
      const [applyingLines, setApplyingLines] = React.useState(false)
      const [pickStamp, setPickStamp] = React.useState('')
      /* 按行暂存失败时的那一句：错误条是面板级的（下一次操作开始时清），补丁区这
         一条跟着这一屏走 —— 读者盯着行的时候，原话就在手边（文档要求两处都有）。 */
      const [pickProblem, setPickProblem] = React.useState('')

      const loaded = rows !== null ? rows : []
      /* 大上下文读数就手时，各分节的补丁换用它（同一批请求、同一形状）—— 收放与
         逐段展开只换画法。某个分节的大读失败（截断/异常）就退回普通那份，分节各自
         独立判断；普通读还没落地时先等它（大读通常更慢，这个先后几乎不会反）。 */
      const bigReady = rows !== null && big !== null && big.shape === shape
      const sectionRows = loaded.map(function (one, i) {
        if (bigReady !== true) return one
        const bigRow = big.rows[i]
        if (bigRow == null || bigRow.reply == null || bigRow.reply.ok !== true) return one
        return bigRow
      })
      /* 「现在屏上是哪一份补丁」的第二个维度：普通 -U3 那份，还是大上下文那份。
         大上下文一落地，hunk 的边界与编号都变了（-U3 的若干段被并成一段），同一串
         (hunk, 行) 在新补丁里可能正好是另一处 ± 行 —— 发单时 pickContext 递的是
           100000，宿主只校验「这个坐标是不是 ± 行」，于是会把读者没勾的那处改动
         暂存 / 撤出。换补丁就清账（两者内容碰巧一样时坐标也一样，但这里宁可多清）。 */
      const pickView = bigReady !== true
        ? 'small'
        : 'big|' + sectionRows.map(function (one, i) { return sectionRows[i] === loaded[i] ? 's' : 'b' }).join('')
      React.useEffect(function () { setPicks({}); setPickProblem('') }, [shape, pickStamp, pickView])
      let added = 0
      let removed = 0
      let truncated = false
      let binary = false
      let empty = false
      for (let i = 0; i < sectionRows.length; i += 1) {
        const reply = sectionRows[i].reply
        if (reply == null || reply.ok !== true) continue
        added += reply.added
        removed += reply.removed
        if (reply.truncated === true) truncated = true
        if (reply.binary === true) binary = true
        if (reply.empty === true) empty = true
      }

      /* A file git has never seen is exactly the one a reader most wants to put
         in the index from here, so the untracked case gets the button too. */
      const staged = target.kind !== 'commit' && typeof props.onStage === 'function'
        ? h('button', {
            key: 'stage', type: 'button', className: 'dsh-git-btn',
            disabled: props.busy === true,
            /* 未跟踪文件没有按行这一档（见上面 pickHead 的注释）：话在这儿说清楚，
              而不是画一只点了必败的「按行暂存」。 */
            title: target.untracked === true
              ? '新文件只能整体暂存：git 的 diff 里没有它的按行片段'
              : (target.staged === true ? '从索引里撤下这个文件' : '把这个文件的改动放进索引'),
            onClick: function () { props.onStage(target.staged !== true) },
          }, target.staged === true ? '取消暂存' : '暂存')
        : null

      /* 「查看文件」跟着「暂存」走文字按钮那一排，⟳/☰ 之前 —— 三道守卫任何一道
         不过就是 null，头部比过去短一块，别的地方一字不动。 */
      const viewFile = viewFileButton(target, props.sessionId, props.repoRoot)

      /* ── 按行暂存：入口、选择与发单 ──

         只在变更页点开的单文件差异里出现（kind === 'file'），未跟踪文件不出现 ——
         git 的 diff 里没有新文件那一段（`--no-index` 那一读是另一条路），按行挑
         无从谈起；头部「暂存」按钮的 title 在那种情况下补一句「新文件只能整体暂存」。

         模式开关记在 settings（diffLinePick）：它是「怎么看这个补丁」的偏好，与
         回车符、空格可视化同一层；一次翻转让后面每个文件都按这个模式打开，不用
         逐文件再点一次。

         选择账在 DiffView（PatchBody 只画框、只报点击）：一处改动的坐标是 (hunk,
         行) —— 与宿主重读补丁时的编号同一套。发单时按 hunk 归并、行号去重排序，
         宿主拿到的是「哪一段的哪几行」。 */
      /* 不能按行的形状各自说一句（不是把框一灰了事）。差异视图本来就到不了冲突
         文件（它们走三方合并界面），客户端手里能可靠认出的只有二进制这一种：没有
         行可挑。整文件新增/删除、重命名、差异大到读不全这几种的拒绝在宿主那一侧做
         —— 它们要靠补丁头部或宿主自己那一读判断，客户端拿不到同一份证据；差异被
         展示上限截断时框照旧画得出来，选中的坐标在宿主完整重读的那份里仍然成立，
         只有宿主自己也读不全（8MB 以上）才在发单那一刻拒掉、把原因带回来。 */
      let pickBlocked = ''
      if (target.kind === 'file' && target.untracked !== true && binary === true) {
        pickBlocked = '二进制文件没有行可挑：只能整文件暂存'
      }
      const pickable = target.kind === 'file' && target.untracked !== true
        && typeof props.onLineStageApplied === 'function' && pickBlocked.length === 0
      const linePick = pickable === true && settings.diffLinePick === true
      const picksOf = function (key) {
        return picks[key] !== undefined ? picks[key] : {}
      }
      const setPicksOf = function (key, next) {
        setPicks(function (previous) {
          const copy = Object.assign({}, previous)
          copy[key] = next
          return copy
        })
      }
      const makePick = function (key) {
        return function (h, lines, on, id) {
          const next = Object.assign({}, picksOf(key))
          if (on === true) next[id] = { h: h, lines: lines }
          else delete next[id]
          setPicksOf(key, next)
        }
      }
      const makePickHunk = function (key) {
        return function (h, units, on) {
          const next = Object.assign({}, picksOf(key))
          for (let i = 0; i < units.length; i += 1) {
            if (on === true) next[units[i].id] = { h: units[i].h, lines: units[i].lines }
            else delete next[units[i].id]
          }
          setPicksOf(key, next)
        }
      }
      /* 显示的是哪一份补丁，发单时就用同一个 context 让宿主重读 —— hunk 编号跟着
         context 走，送错一个数就定位不到同一段。大上下文读没就手的分节用 -U3。 */
      const pickContext = function (index) {
        const usedBig = bigReady === true && loaded[index] !== undefined && sectionRows[index] !== loaded[index]
        return usedBig === true ? foldContext : 3
      }
      const applyPicked = function (key, context) {
        if (applyingLines === true || props.busy === true) return
        const chosen = picksOf(key)
        const ids = Object.keys(chosen)
        if (ids.length === 0) return
        const byHunk = {}
        for (let i = 0; i < ids.length; i += 1) {
          const one = chosen[ids[i]]
          if (byHunk[one.h] === undefined) byHunk[one.h] = {}
          for (let j = 0; j < one.lines.length; j += 1) byHunk[one.h][one.lines[j]] = true
        }
        const hunkKeys = Object.keys(byHunk)
        hunkKeys.sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10) })
        const hunks = []
        for (let i = 0; i < hunkKeys.length; i += 1) {
          const at = parseInt(hunkKeys[i], 10)
          const lineKeys = Object.keys(byHunk[at])
          lineKeys.sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10) })
          const lines = []
          for (let j = 0; j < lineKeys.length; j += 1) lines.push(parseInt(lineKeys[j], 10))
          hunks.push({ h: at, lines: lines })
        }
        const mode = key === 'staged' ? 'staged' : 'worktree'
        const payload = { sessionId: props.sessionId, mode: mode, path: target.path, hunks: hunks, context: context }
        if (props.repo.length > 0) payload.repo = props.repo
        if (text(target.from).length > 0) payload.from = target.from
        setApplyingLines(true)
        setPickProblem('')
        /* 走 rpc 而不是 callHost：失败那句要走既有的 commandDetail 口径 ——
           「这台机器上没有 git」「文件沙箱不允许写这个仓库」这两条与仓库无关的原因
           必须说清，而不是把 bash 的 "command not found" 原样甩给读者；其余失败
           才原样转述 git 自己的话。 */
        rpc('git/stage-lines', payload, '按行暂存没有做成').then(function (reply) {
          setApplyingLines(false)
          /* empty = 选中的都不构成改动（全在上下文里）：git 一个字节没动，说清楚，
             别让一条「已暂存 0 处」的提示骗人。 */
          if (reply != null && reply.empty === true) {
            const emptySaid = '选中的行没有构成任何改动（都是上下文行），索引一个字节没动'
            setPickProblem(emptySaid)
            props.onLineStageFailed(emptySaid)
            return
          }
          setPicks({})
          props.onLineStageApplied(reply, mode, ids.length, hunks.length)
        }, function (failure) {
          setApplyingLines(false)
          const said = failureText(failure)
          setPickProblem(said)
          props.onLineStageFailed(said)
        })
      }
      const pickHead = []
      let pickTotal = 0
      for (let i = 0; i < requests.length; i += 1) {
        const key = requests[i].key
        const chosen = picksOf(key)
        let count = 0
        const ids = Object.keys(chosen)
        for (let j = 0; j < ids.length; j += 1) count += 1
        if (key === 'staged' || key === 'worktree') pickTotal += count
      }
      if (pickBlocked.length > 0) {
        /* 一句自己的话，不是一只点了必败的框（长句靠省略号收尾，全文在 title 里）。 */
        pickHead.push(h('span', { key: 'pickwhy', className: 'dsh-git-diffwhy', title: pickBlocked }, pickBlocked))
      }
      if (pickable === true) {
        /* 开关只回答「进不进行选择模式」，文案因此是中性的「按行」：文件同时有已暂存
           与未暂存两段时，两个方向都能用，写成「按行暂存 / 按行取消暂存」会骗人（另一
           段的方向被藏掉）。方向由两段各自的「暂存所选 / 取消暂存所选」按钮回答，
           悬停里把两个方向都说清。 */
        const pickTitle = linePick === true
          ? '退出行选择模式（已选的行不会因此被暂存，只是把框收起来）'
          : '进入行选择模式：未暂存那一段勾的是「放进索引」，已暂存那一段勾的是「从索引撤回」'
        const pickToggle = h('span', {
          key: 'linepick', className: 'dsh-git-diffpick',
          title: pickTitle,
          onClick: function () { saveSettings(Object.assign({}, settings, { diffLinePick: linePick !== true })) },
        },
          stageBox('linepickbox', linePick === true ? 'all' : 'none', pickTitle,
            function () { saveSettings(Object.assign({}, settings, { diffLinePick: linePick !== true })) }),
          '按行')
        if (linePick !== true) {
          pickHead.push(pickToggle)
        } else {
          /* ── 行选择这一簇 ──
             开关、计数、两个方向按钮收进同一个容器：簇内紧凑（gap 4px）、簇外一条
             1px 分隔线把它和文件级的「暂存 / 取消暂存」分开 —— 不然「取消暂存所选」
             与文件级「取消暂存」并排，读者分不清哪个对哪一层。窄宽时这一簇是**一个**
             flex 项，会整体换到第二行，路径不会被它挤掉（头部 flex-wrap 见 46-css）。 */
          const cluster = [pickToggle]
          cluster.push(h('span', { key: 'picked', className: 'dsh-git-diffpickcount', title: '这一屏两段差异里已经勾上的行数（配对行按一处改动算）' },
            '已选 ' + String(pickTotal) + ' 行'))
          for (let i = 0; i < requests.length; i += 1) {
            const key = requests[i].key
            if (key !== 'staged' && key !== 'worktree') continue
            const count = Object.keys(picksOf(key)).length
            const stagedOne = key === 'staged'
            const context = pickContext(i)
            cluster.push(h('button', {
              key: 'apply-' + key, type: 'button', className: 'dsh-git-btn',
              disabled: count === 0 || applyingLines === true || props.busy === true,
              title: count === 0
                ? '先勾上面要处理的改动（行首的框，或整段的框）'
                : (stagedOne
                  ? '把勾上的 ' + String(count) + ' 处改动从索引里撤出（工作区的文件不变）'
                  : '把勾上的 ' + String(count) + ' 处改动放进索引'),
              onClick: function () { applyPicked(key, context) },
            }, stagedOne ? '取消暂存所选' : '暂存所选'))
          }
          pickHead.push(h('span', { key: 'pickbar', className: 'dsh-git-diffpickbar' }, cluster))
        }
      }


      /* ── 头部的勾选框：变更列表那一只，跟到差异视图里来 ──

         变更树的每一行都有勾选框（勾 = 选中，见 54-changes.js SEL_TITLE 那段 ——
         纯前端状态，点框不发任何 git 命令），单击行打开差异之后那只框就看不见了
         —— 而读补丁的时候恰恰经常要顺手决定「这个文件算不算这次批量操作的目标」。
         头部画的就是列表那一只：stageBox 同一份构造（54-changes.js，模块层那一个
         定义，两处调用），class、字形与点击手势一字不差；语义也是列表的语义 ——
         勾/取消读写的是勾选账本（80-panel.js 的 checked，按仓库分格），「添加」
         按钮与提交按钮的自动 add 都对着勾选项做事。这条路径在不在索引里由头部
         右侧那个「暂存/取消暂存」文字按钮回答，框不再回答这件事。

         两道守卫任何一道不过就返回 null 不画（viewFileButton 的同一条规矩）：
         提交详情那一路（kind === 'commit'）读的是某一次提交的补丁，勾选对它
         无从谈起，框不画；宿主没接 onToggleCheck 时画一只点不动的框比不画更糟。
         点一下就是 props.onToggleCheck()，80-panel.js 把它接成勾选账本的一笔翻转
         —— 与列表同一本账，在变更树里勾过、到这里还是勾着的。头部右侧那个
         「暂存/取消暂存」文字按钮原样保留：它的历史比框长，守护它的
         断言（gp42 第 16 节的头部排序）也在，没有理由在这次改动里动它。 */
      const stageToggle = target.kind !== 'file' || typeof props.onToggleCheck !== 'function'
        ? null
        : stageBox('stagebox', props.checked === true ? 'all' : 'none',
          props.checked === true ? '取消选中' : '选中（只是标记，不动索引；用「添加」批量暂存，或直接提交）',
          function () { props.onToggleCheck() })

      const head = h('div', { key: 'head', className: 'dsh-git-diffhead' },
        diffIconButton('back', h(Icon, { name: 'back', size: 14 }), '返回文件列表', props.onBack),
        /* 框在路径之前 —— 和列表行同一个读法：先框，再状态，再名字（54-changes.js
           的 fileRow 把框放在行首就是为这一眼）。 */
        stageToggle,
        h('span', { key: 'p', className: 'dsh-git-diffpath', title: target.path }, target.path),
        target.status !== undefined
          ? h('span', { key: 'st', className: 'dsh-git-st' + statusClass(target.status) }, statusLabel(target.status))
          : null,
        rows === null
          ? h('span', { key: 'c', className: 'dsh-git-diffcount' }, '读取中…')
          : h('span', { key: 'c', className: 'dsh-git-diffcount' }, diffCounts({ added: added, removed: removed })),
        /* 按行暂存的开关、已选计数与「暂存所选 / 取消暂存所选」按钮：都只在行选择
           模式打开后出现，模式关着时头部与从前一字不差（gp42 的头部排序断言守着
           后面的「暂存」「查看文件」「⟳」那一段）。 */
        pickHead,
        staged,
        viewFile,
        diffIconButton('again', '⟳', '重新读取这个文件的差异', props.onRefresh),
        /* ── 回车符开关 ──

           勾选框就是变更树那只（stageBox，同一份构造：class、字形、点击不惊动行），
           文案跟在框后面，点框或点文案都翻。勾上后行尾的 \r 画成暗色 ⏎ 并参与词级
           高亮 —— 「内容相同、只有行尾 CRLF↔LF 差别」的一对行，有 \r 的那一侧的 ⏎
           会被标出来；不勾时行尾 \r 一律剥掉（裸 \r 在 white-space:pre 下是换行，
           撑破行高）。状态存进 settings 层（diffShowCr），刷新后还在。放在 ⟳ 之后、
           ☰ 之前，跟视图开关聚在一起；提交那一路同样有用，所以不受暂存框那两道守卫
           管。 */
        h('span', {
          key: 'cr', className: 'dsh-git-diffcr',
          title: '显示行尾的回车符（CR，\\r）：行尾画成 ⏎ 并参与词级高亮；状态记在这个浏览器里',
          onClick: function () { saveSettings(Object.assign({}, settings, { diffShowCr: showCr !== true })) },
        },
          stageBox('crbox', showCr === true ? 'all' : 'none',
            showCr === true ? '隐藏回车符' : '显示回车符（\\r）',
            function () { saveSettings(Object.assign({}, settings, { diffShowCr: showCr !== true })) }),
          '回车符'),
        /* 有来源列表可列时才给这个开关：没有列表的 diff（详情已不在、快照没到），
           按下去也没有东西会响应。 */
        props.rail != null
          ? diffIconButton('rail', '☰', '文件列表', function () { setRailOpen(railOpen !== true) }, { on: railOpen === true })
          : null)

      const warn = []
      if (truncated) warn.push('差异过长，只显示了开头一部分')
      if (binary) warn.push('二进制文件')
      if (warn.length === 0 && empty === true && loaded.length > 0) warn.push('没有差异')

      let body
      if (rows === null) body = h('div', { key: 'wait', className: 'dsh-git-pane dsh-git-dim' }, '正在读取差异…')
      else {
        const labeled = rows.length > 1
        const sections = []
        for (let i = 0; i < rows.length; i += 1) {
          const reqKey = rows[i].req.key
          sections.push(h(DiffSection, {
            key: 's' + i, row: sectionRows[i], labeled: labeled, showCr: showCr,
            ws: settings.diffShowWs === true, no: settings.diffShowNo !== false,
            guides: settings.diffIndentGuides === true, wrap: settings.diffWrap === true,
            blame: props.blame, collapse: props.fragOpen !== true, onGutterMenu: props.onGutterMenu,
            /* 行选择模式按分节各开一个账：PatchBody 只在这时画框。 */
            pick: linePick === true,
            picked: picksOf(reqKey),
            onPick: makePick(reqKey),
            onPickHunk: makePickHunk(reqKey),
          }))
        }
        body = h('div', { key: 'body', className: 'dsh-git-diffbody' }, sections)
      }

      return h('div', { className: 'dsh-git-diffview' },
        head,
        warn.length > 0 ? h('div', { key: 'warn', className: 'dsh-git-diffwarn' }, warn.join(' · ')) : null,
        pickProblem.length > 0 && linePick === true
          ? h('div', { key: 'pickerr', className: 'dsh-git-diffwarn' }, pickProblem)
          : null,
        /* 补丁区拿剩余宽度（flex:1），右列固定 240px 贴在右边；右列收起时这一层
           只剩补丁，布局回到原来的样子。 */
        h('div', { key: 'split', className: 'dsh-git-diffsplit' },
          body,
          railOpen === true && props.rail != null
            ? h(DiffFileRail, {
                key: 'rail',
                rail: props.rail,
                current: target.path,
                onOpenFile: props.onOpenFile,
                collapsed: props.collapsed,
                onToggle: props.onToggle,
                onFileContext: props.onFileContext,
              })
            : null))
    }
