/* ─────────────── one commit, one file, one directory, and the one mutation ─────────────── */

async function readCommitDetail(input) {
  const hash = input != null && isStr(input.hash) ? input.hash.trim() : ''
  if (hash.length === 0) return { ok: false, error: 'hash is required' }
  const args = argsFor(input)
  const meta = await git(args, ['-c', 'core.quotePath=false', 'show', '-s',
    '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%b', hash], null, {})
  if (meta.exitCode !== 0) return { ok: false, error: 'commit-not-found', stderr: meta.stderr, noGit: gitMissing(meta) }
  const fields = meta.stdout.split('\u001f')

  const files = []
  const named = await git(args, ['-c', 'core.quotePath=false', 'show', '--name-status', '-z', '-M', '--first-parent', '--format=', hash], null, { maxBytes: 800000 })
  if (named.exitCode === 0) {
    const parts = named.stdout.split('\u0000')
    let index = 0
    while (index < parts.length) {
      const status = parts[index]
      if (status === undefined || status.length === 0) { index += 1; continue }
      const head = status.charAt(0)
      if (head === 'R' || head === 'C') {
        const from = field(parts, index + 1)
        const to = field(parts, index + 2)
        files.push({ status: status, path: to, from: from })
        index += 3
      } else {
        const path = field(parts, index + 1)
        files.push({ status: status, path: path, from: null })
        index += 2
      }
    }
  }

  const branches = []
  const contains = await git(args, ['-c', 'core.quotePath=false', 'branch', '-a', '--contains', hash, '--format=%(refname:short)'], null, {})
  if (contains.exitCode === 0) {
    const rows = contains.stdout.split('\n')
    for (let i = 0; i < rows.length; i += 1) if (rows[i].length > 0) branches.push(rows[i])
  }

  /* 指在这个提交上的标签（一行一个）。快捷命令的 {tags} 变量用它；读不动（比如一个
     还没有引用的空仓库）就是空数组，不说成失败。加字段，别动上面的既有字段。 */
  const tags = []
  const tagged = await git(args, ['tag', '--points-at', hash], null, {})
  if (tagged.exitCode === 0) {
    const rows = tagged.stdout.split('\n')
    for (let i = 0; i < rows.length; i += 1) if (rows[i].length > 0) tags.push(rows[i])
  }

  return {
    ok: true,
    hash: fields[0] === undefined ? hash : fields[0],
    short: field(fields, 1),
    author: field(fields, 2),
    email: field(fields, 3),
    date: field(fields, 4),
    subject: field(fields, 5),
    body: field(fields, 6).replace(/\s+$/, ''),
    files: files,
    branches: branches,
    tags: tags,
  }
}

/* A commit is immutable, so its detail is held until the repository is mutated
   (which cannot rewrite an existing hash, so this only frees memory). */
async function commitDetailSnapshot(input) {
  const base = input != null && isStr(input.base) ? input.base.trim() : ''
  const head = input != null && isStr(input.head) ? input.head.trim() : ''
  /* 选区视图（客户端多选合并查看）的 {base, head} 形态：一段连续提交的合计改动。
     提交不可改写，一段区间同样不可改写 —— 缓存寿命与单提交那份同一个理由。 */
  if (base.length > 0 && head.length > 0) {
    const repo = repoFrom(input, null)
    if (repo === undefined) return await commitRangeDetail(input, base, head)
    return await cached(repo, 'detail-range|' + base + '..' + head, function () { return commitRangeDetail(input, base, head) })
  }
  const hash = input != null && isStr(input.hash) ? input.hash.trim() : ''
  if (hash.length === 0) return { ok: false, error: 'hash is required' }
  const repo = repoFrom(input, null)
  if (repo === undefined) return await readCommitDetail(input)
  return await cached(repo, 'detail|' + hash, function () { return readCommitDetail(input) })
}

/* ── 一段连续提交的合计改动（选区视图的数据） ──
 *
 * {base, head} → `git diff --raw -M -z --no-commit-id <base> <head>`：文件清单是
 * base..head 的合计（base 本身不算在内 —— 客户端传的 base 是最旧选中项的父提交）。
 * -z 的分段与单提交详情那套同款：每条记录先「:模式 模式 sha sha 状态」一段，路径
 * 跟在后面；R/C（改名/复制）带两段路径，旧路径进 from，差异视图点开时才用得上。
 * 状态字母原样带回去，客户端的 statusClass/statusLabel 认的就是同一套。 */
const RANGE_FILES_MAX = 4000
const COMMIT_RANGE_SHA = /^[0-9a-f]{7,40}$/i

async function commitRangeDetail(input, base, head) {
  if (COMMIT_RANGE_SHA.test(base) !== true || COMMIT_RANGE_SHA.test(head) !== true) {
    return { ok: false, error: 'bad-value', stderr: 'base 与 head 都要是 7–40 位十六进制的提交 hash' }
  }
  const args = argsFor(input)
  const raw = await git(args, ['-c', 'core.quotePath=false', 'diff', '--raw', '-M', '-z', '--no-commit-id', base, head], null, { maxBytes: 800000 })
  if (raw.exitCode !== 0) {
    return { ok: false, error: 'range-failed', base: base, head: head, stderr: raw.stderr, noGit: gitMissing(raw) }
  }
  const parts = raw.stdout.split('\u0000')
  const files = []
  let index = 0
  while (index < parts.length && files.length < RANGE_FILES_MAX) {
    const meta = parts[index]
    if (meta === undefined || meta.charAt(0) !== ':') { index += 1; continue }
    /* 状态是冒号那一段的最后一个空白分隔词（R100 / C075 这类相似度分数跟着字母）。 */
    const status = meta.slice(meta.lastIndexOf(' ') + 1)
    if (status.length === 0) { index += 1; continue }
    if (status.charAt(0) === 'R' || status.charAt(0) === 'C') {
      files.push({ status: status, path: field(parts, index + 2), from: field(parts, index + 1) })
      index += 3
    } else {
      files.push({ status: status, path: field(parts, index + 1), from: null })
      index += 2
    }
  }
  return {
    ok: true, base: base, head: head, files: files,
    truncated: raw.truncated === true || files.length >= RANGE_FILES_MAX,
  }
}

/* ── one file's change ──

   The panel could say *which* files changed and nothing else. The changes tree
   and the file list under a commit both ended on a dead row: there was no read
   that returned a patch, so a file could be reported as modified and never shown
   as modified. This is that read.

   Four modes, because that is what the two lists can be looking at: the index
   against HEAD (`staged`), the working tree against the index (`worktree`), one
   commit (`commit`, with the old path of a rename travelling along — with only
   the new path as a pathspec git reports the file as newly added instead), and a
   file git has never seen (`untracked`, the one case with no HEAD side at all,
   which needs `--no-index`).

   Nothing is cached. The text is live, and the reader looking at it is the one
   who just edited the file. `--no-color` because there is no terminal to read
   colour, `--no-ext-diff` because a configured diff driver is not a viewer, and
   `core.quotePath=false` so a non-ASCII path arrives as itself.

   `--no-optional-locks` is the same rule every read here follows, and here it is
   load-bearing rather than decorative: measured on this box after `touch f` made
   the cached stat stale, a plain `git diff` rewrote `.git/index` in 2 of 20 runs
   while the flagged one did 0 of 20 (`git status` writes 20 of 20) — a read that
   may refresh the index may also take the lock, occasionally being exactly the
   case that hurts. */
const DIFF_MODES = ['worktree', 'staged', 'commit', 'untracked', 'range', 'local']
const DIFF_LINES_MAX = 6000
const DIFF_CHARS_MAX = 400000
const DIFF_SHA = /^[0-9a-f]{7,40}$/i
/* range 模式的 ref 是「base..head」整段（选区视图点开一个文件时的读法）。 */
const DIFF_RANGE = /^[0-9a-f]{7,40}\.\.[0-9a-f]{7,40}$/i

function diffArgv(mode, paths, ref, context) {
  /* -U 大上下文（行号右键「收起未更改的片段」的展开读）：不带时用 git 默认的
     -U3，argv 与从前逐字节一致 —— 现有调用方（git/diff、git/patch-text）一个
     字都不带这个参数，行为不变。 */
  const wide = typeof context === 'number' && isFinite(context) && context >= 0 && Math.floor(context) === context
    ? ['-U' + String(Math.floor(context))] : []
  const common = ['--no-optional-locks', '-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff'].concat(wide)
  if (mode === 'commit') {
    /* `-m --first-parent` is what makes a merge commit readable: without it git
       prints the combined diff, which for a clean merge is empty — the file list
       would name a change and the patch would say there is none. */
    return ['--no-optional-locks', '-c', 'core.quotePath=false', 'show', '--no-color', '--no-ext-diff',
      '--format=', '--patch', '-m', '--first-parent'].concat(wide, [ref, '--'], paths)
  }
  /* range：两棵树之间的一只文件（`git diff <base> <head> -- <path>`），选区视图
     「这一段提交合计改了它什么」的答案。 */
  if (mode === 'range') return common.concat([ref, '--']).concat(paths)
  /* local：「与本地比较」（文件右键菜单，61-filemenu.js）—— `git diff <提交> --
     <路径>`，提交里的版本和工作区现在的差在哪。ref 与 commit/range 同一道
     DIFF_SHA 校验（见 readFileDiff）。 */
  if (mode === 'local') return common.concat([ref, '--']).concat(paths)
  if (mode === 'untracked') return common.concat(['--no-index', '--', '/dev/null', paths[0]])
  if (mode === 'staged') return common.concat(['--cached', '--']).concat(paths)
  return common.concat(['--']).concat(paths)
}

/* The two numbers IDEA puts in the corner of a file row. `---`/`+++` are the
   file headers rather than a removed and an added line. */
function patchCounts(patch) {
  let added = 0
  let removed = 0
  const lines = patch.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const head = lines[i].charAt(0)
    if (head === '+') { if (lines[i].indexOf('+++') !== 0) added += 1; continue }
    if (head === '-') { if (lines[i].indexOf('---') !== 0) removed += 1; continue }
  }
  return { added: added, removed: removed }
}

/* A patch that is not text is not shown as text. A new binary file is printed by
   git as its own bytes when the file happens to contain no NUL — measured here —
   and a byte string with a NUL in it cannot survive being handed to a renderer
   at all, so both are reported as "binary" with no body. */
function patchLooksBinary(patch) {
  if (patch.indexOf('\u0000') >= 0) return true
  if (/^Binary files /m.test(patch)) return true
  if (/^GIT binary patch/m.test(patch)) return true
  return patchHasControlBytes(patch)
}

/* git decides "binary" from the first 8000 bytes, so a NUL-free blob is printed
   as if it were text: measured here, 400 random bytes came back as one 524-byte
   line of noise. Text does not carry C0 control characters, and a handful is
   enough to tell. */
function patchHasControlBytes(patch) {
  let seen = 0
  for (let i = 0; i < patch.length; i += 1) {
    const code = patch.charCodeAt(i)
    if (code === 9 || code === 10 || code === 13) continue
    if (code < 32 || code === 127) {
      seen += 1
      if (seen > 8) return true
    }
  }
  return false
}

async function readFileDiff(input) {
  const mode = input != null && isStr(input.mode) ? input.mode.trim() : ''
  if (DIFF_MODES.indexOf(mode) < 0) {
    return { ok: false, error: 'unknown-mode', exitCode: null, stderr: 'mode must be one of ' + DIFF_MODES.join(', ') }
  }
  const path = input != null && isStr(input.path) ? input.path : ''
  const bad = repoRelativePath(path)
  if (bad.length > 0) return { ok: false, error: 'invalid-path', exitCode: null, stderr: bad }

  const from = input != null && isStr(input.from) ? input.from : ''
  const ref = input != null && isStr(input.ref) ? input.ref.trim() : ''
  if (mode === 'commit' && !DIFF_SHA.test(ref)) {
    return { ok: false, error: 'invalid-ref', exitCode: null, stderr: 'a commit hash is required' }
  }
  if (mode === 'range' && !DIFF_RANGE.test(ref)) {
    return { ok: false, error: 'invalid-ref', exitCode: null, stderr: 'ref must be base..head（两段十六进制提交 hash）' }
  }
  /* local 的 ref 就是那一个提交（「与本地比较」里比的是它）。 */
  if (mode === 'local' && !DIFF_SHA.test(ref)) {
    return { ok: false, error: 'invalid-ref', exitCode: null, stderr: 'a commit hash is required' }
  }
  const paths = from.length > 0 && from !== path ? [from, path] : [path]

  /* -U 大上下文（客户端「收起未更改的片段」的展开读，55-diff.js）：只认 0..100000
     的整数，不带这个参数就是从前的默认上下文 —— 行号右键的折叠读还带 full=true：
     免掉 DIFF_CHARS_MAX（长行的补丁不被字符数截断），但 DIFF_LINES_MAX 照旧 ——
     行数封顶同时封住客户端换行档全量渲染的 DOM 规模，两道各管各的。超限的 truncated
     标记原话带回，客户端按「差异过长」警告，不把截过的账当成完整折叠。 */
  const context = input != null && typeof input.context === 'number' && isFinite(input.context)
    && input.context >= 0 && input.context <= 100000 && Math.floor(input.context) === input.context
    ? Math.floor(input.context) : undefined
  const full = input != null && input.full === true

  const result = await git(argsFor(input), diffArgv(mode, paths, ref, context), null, { maxBytes: 1200000 })
  /* `git diff --no-index` says "these differ" with exit code 1 and a perfectly
     good patch on stdout; every other mode says it with exit code 0. */
  const produced = result.exitCode === 0 || (mode === 'untracked' && result.exitCode === 1 && result.stdout.length > 0)
  if (!produced) {
    return { ok: false, error: 'diff-failed', exitCode: result.exitCode, stderr: result.stderr, noGit: gitMissing(result), mode: mode, path: path }
  }

  const binary = patchLooksBinary(result.stdout)
  const counts = binary ? { added: 0, removed: 0 } : patchCounts(result.stdout)
  let patch = binary ? '' : result.stdout
  let truncated = result.truncated === true
  const lines = patch.split('\n')
  if (lines.length > DIFF_LINES_MAX) {
    patch = lines.slice(0, DIFF_LINES_MAX).join('\n')
    truncated = true
  }
  if (full !== true && patch.length > DIFF_CHARS_MAX) {
    patch = patch.slice(0, DIFF_CHARS_MAX)
    truncated = true
  }
  return {
    ok: true, mode: mode, path: path, from: from, ref: ref,
    text: patch, added: counts.added, removed: counts.removed,
    binary: binary, truncated: truncated, empty: patch.length === 0,
    exitCode: result.exitCode,
  }
}

/* ── the full patch text behind one row（文件右键菜单「复制完整差异」的数据）──

   readFileDiff 的同一条 diffArgv 生成器，回答的是另一句话：「把这个路径的完整
   补丁文本给我，我拿去粘给大模型解释这次修改的意义」。与展示用的那条读相比，
   两处刻意不同：

   · 不套展示用的两道截断（DIFF_LINES_MAX / DIFF_CHARS_MAX）——「完整」是这条
     命令的硬要求，半份补丁粘给 AI 不是解释这次修改，是误导。读取上限放宽到
     16MB（PATCH_TEXT_MAX_BYTES，与 blame 同一档）；transport
     仍然截断时整件事不发生（ok:false，error:'patch-too-large'）—— revert-paths
     对半份补丁的同一条规矩：apply 不得半份，复制也不得半份。
   · 答复多带一份面向 AI 的头部（header）与拼好的全文（text = header + patch）：
     commit / range 路带仓库根、提交 hash、作者、日期、提交标题与正文；worktree
     路带仓库根与状态（已暂存 --cached / 未暂存 / 未跟踪 --no-index）。头部是
     普通文本行（unified diff 的正文从 `diff --git` 才开始，git apply 本来就忽略
     前面的杂行），粘进对话框不需要任何附加说明就能自解释。

   与 git/diff 同一条理由：不进读缓存 —— 这是读者正盯着的那份改动，读到旧的反而
   误事。它仍是插件执行的一条读命令，由中央执行层（10-shell.js）记进「命令」页，
   kind:'read'、desc 按子命令（看差异）。 */
const PATCH_MODES = ['commit', 'range', 'staged', 'worktree', 'untracked']
const PATCH_TEXT_MAX_BYTES = 16777216
/* 提交正文进头部的封顶：一条几万字的提交信息不该把整份复制文本撑爆。按字符截
   （头部是给人读的说明，不是要回apply的数据），截断时把话说在明处。 */
const PATCH_BODY_MAX_CHARS = 20000

/* UTF-8 字节数（答复带 bytes，客户端的成功提示按它说 KB）。Buffer 是 node 全局；
   桩环境没有时退回字符数 —— 只用于一行提示，中文字符串在那里会低估一半，无害。 */
function patchTextBytes(value) {
  if (typeof Buffer !== 'undefined' && Buffer != null && typeof Buffer.byteLength === 'function') {
    try { return Buffer.byteLength(value, 'utf8') } catch (error) { /* 退回字符数 */ }
  }
  return value.length
}

/* 一条提交的头部元数据（readCommitDetail 同一条 show -s --format 读法，只挑头部
   要用的那几格）。读不动（hash 已被改写等）不算整件事失败：头部少这几行，补丁
   照样完整 —— 头部是加餐，事实源是补丁本身。 */
async function patchCommitMeta(args, ref) {
  const meta = await git(args, ['-c', 'core.quotePath=false', 'show', '-s',
    '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%b', ref], null, {})
  if (meta.exitCode !== 0) return null
  const fields = meta.stdout.split('\u001f')
  return {
    hash: fields[0] === undefined ? ref : fields[0],
    short: field(fields, 1),
    author: field(fields, 2),
    email: field(fields, 3),
    date: field(fields, 4),
    subject: field(fields, 5),
    body: field(fields, 6).replace(/\s+$/, ''),
  }
}

/* 头部的行清单。仓库根单独问一次 rev-parse --show-toplevel：多仓库分组的 repo
   参数与其它菜单动作同一条语义（argsFor 路由），但展示在头部的应该是 git 自己
   认的根（会话 cwd 与生效仓库不一定一回事）；问不出来退回请求里的仓库路径。 */
function patchHeaderOf(meta, scope, repoRoot, mode, ref, path, from) {
  const lines = []
  lines.push('Git 补丁（unified diff，完整未截断）')
  lines.push('仓库: ' + repoRoot)
  lines.push('路径: ' + (from.length > 0 ? from + ' → ' + path : path))
  if (mode === 'commit') {
    lines.push('范围: 这个提交对上面路径的完整改动（git show <提交> -- 路径）')
    if (meta != null) {
      lines.push('提交: ' + (meta.short.length > 0 ? meta.short + '（' + meta.hash + '）' : meta.hash))
      if (meta.author.length > 0) lines.push('作者: ' + meta.author + (meta.email.length > 0 ? ' <' + meta.email + '>' : ''))
      if (meta.date.length > 0) lines.push('日期: ' + meta.date)
      if (meta.subject.length > 0) lines.push('提交标题: ' + meta.subject)
      if (meta.body.length > 0) {
        const body = meta.body.length > PATCH_BODY_MAX_CHARS
          ? meta.body.slice(0, PATCH_BODY_MAX_CHARS) + '…（提交正文过长，此处截断）'
          : meta.body
        lines.push('提交正文:')
        const rows = body.split('\n')
        for (let i = 0; i < rows.length; i += 1) lines.push('  ' + rows[i])
      }
    }
  } else if (mode === 'range') {
    /* ref 是 base..head：补丁是一段连续提交的合计，头部给的是 head（最新一条）
       的元数据，并把「合计」这件事说明白 —— 不说清楚，AI 会把整段当成一条提交。 */
    lines.push('范围: 一段连续提交（' + ref + '）对上面路径的合计改动（git diff <base> <head> -- 路径）')
    if (meta != null) {
      lines.push('选区最新提交: ' + (meta.short.length > 0 ? meta.short + '（' + meta.hash + '）' : meta.hash))
      if (meta.author.length > 0) lines.push('作者: ' + meta.author + (meta.email.length > 0 ? ' <' + meta.email + '>' : ''))
      if (meta.date.length > 0) lines.push('日期: ' + meta.date)
      if (meta.subject.length > 0) lines.push('提交标题: ' + meta.subject)
      if (meta.body.length > 0) {
        const body = meta.body.length > PATCH_BODY_MAX_CHARS
          ? meta.body.slice(0, PATCH_BODY_MAX_CHARS) + '…（提交正文过长，此处截断）'
          : meta.body
        lines.push('提交正文:')
        const rows = body.split('\n')
        for (let i = 0; i < rows.length; i += 1) lines.push('  ' + rows[i])
      }
    }
  } else {
    lines.push('范围: 工作区里上面路径的改动补丁（'
      + (mode === 'staged' ? 'git diff --cached：已暂存的改动，相对 HEAD'
        : (mode === 'untracked' ? 'git diff --no-index：未跟踪的新文件，与空文件对比'
          : 'git diff：未暂存的改动，相对索引')) + '）')
  }
  if (scope.length > 0) lines.push('说明: ' + scope)
  lines.push('补丁正文如下:')
  return lines.join('\n') + '\n'
}

async function readPatchText(input) {
  const mode = input != null && isStr(input.mode) ? input.mode.trim() : ''
  if (PATCH_MODES.indexOf(mode) < 0) {
    return { ok: false, error: 'unknown-mode', exitCode: null, stderr: 'mode must be one of ' + PATCH_MODES.join(', ') }
  }
  const path = input != null && isStr(input.path) ? input.path : ''
  const bad = repoRelativePath(path)
  if (bad.length > 0) return { ok: false, error: 'invalid-path', exitCode: null, stderr: bad }

  const from = input != null && isStr(input.from) ? input.from : ''
  const ref = input != null && isStr(input.ref) ? input.ref.trim() : ''
  /* ref 校验与 readFileDiff 同一道 DIFF_SHA / DIFF_RANGE：这里只认「图上那一个
     提交」（或它的 base..head），ref 名与带 ^ 的表达式一律拒。 */
  if (mode === 'commit' && !DIFF_SHA.test(ref)) {
    return { ok: false, error: 'invalid-ref', exitCode: null, stderr: 'a commit hash is required' }
  }
  if (mode === 'range' && !DIFF_RANGE.test(ref)) {
    return { ok: false, error: 'invalid-ref', exitCode: null, stderr: 'ref must be base..head（两段十六进制提交 hash）' }
  }
  const paths = from.length > 0 && from !== path ? [from, path] : [path]

  const args = argsFor(input)
  /* 仓库根与提交元数据：两个便宜的读，各自失败都只降级头部、不拦补丁。 */
  const root = await git(args, ['rev-parse', '--show-toplevel'], null, {})
  const repoRoot = root.exitCode === 0 ? root.stdout.replace(/\s+$/, '') : String(repoFrom(input) || '')
  let meta = null
  if (mode === 'commit' || mode === 'range') {
    meta = await patchCommitMeta(args, mode === 'range' ? ref.slice(ref.indexOf('..') + 2) : ref)
  }

  const result = await git(args, diffArgv(mode, paths, ref), null, { maxBytes: PATCH_TEXT_MAX_BYTES })
  /* `git diff --no-index` says "these differ" with exit code 1 and a perfectly
     good patch on stdout; every other mode says it with exit code 0 —— 与
     readFileDiff 同一条判读。 */
  const produced = result.exitCode === 0 || (mode === 'untracked' && result.exitCode === 1 && result.stdout.length > 0)
  if (!produced) {
    return { ok: false, error: 'diff-failed', exitCode: result.exitCode, stderr: result.stderr, noGit: gitMissing(result), mode: mode, path: path }
  }
  if (result.truncated === true) {
    return {
      ok: false, error: 'patch-too-large', mode: mode, path: path, exitCode: result.exitCode,
      stderr: '这个路径的补丁太大（超过 ' + String(PATCH_TEXT_MAX_BYTES) + ' 字节），读取被截断 —— '
        + '「完整」是这条命令的硬要求，半份补丁不复制；请改用更具体的路径逐个复制。',
    }
  }

  const binary = patchLooksBinary(result.stdout)
  const counts = binary ? { added: 0, removed: 0 } : patchCounts(result.stdout)
  const patch = binary ? '' : result.stdout
  /* 空补丁与二进制都不算失败，但头部要把话说完：复制出去的文本得自解释，
     不能让读的人（或 AI）对着一段空气猜。 */
  let scope = ''
  if (binary === true) scope = '这个路径是二进制文件，git 不输出文本补丁，下面只有说明头。'
  else if (patch.replace(/\s+$/, '').length === 0) scope = 'git 没有输出任何差异：这个路径现在没有这个范围的改动（可能刚被还原/提交掉）。'
  const header = patchHeaderOf(meta, scope, repoRoot, mode, ref, path, from)
  const fullText = header + patch
  return {
    ok: true, mode: mode, path: path, from: from, ref: ref, repo: repoRoot,
    header: header, patch: patch, text: fullText, bytes: patchTextBytes(fullText),
    added: counts.added, removed: counts.removed,
    binary: binary, empty: patch.length === 0, exitCode: result.exitCode,
  }
}

/* ── git blame --porcelain（行号右键「使用 Git 退溯注解」的数据，55-diff.js）──

   按右栏那棵树的版本问：worktree（含 local「与本地比较」的右栏）= 工作区文件，
   commit = 该提交的 blob（`git blame <hash> -- <路径>`），range = base..head 的
   head（ref 尾段）。porcelain 逐行带「这行最后是谁在哪个提交改的」，比任何自造
   输出都可靠；解析要点两条：boundary 提交（历史被浅克隆/改写截断处的标记，头行
   的 sha 可能带 ^ 前缀，元数据区另有 boundary 行，两处都认）；filename 复用段
   （同一个提交的第二批行不再重复元数据，只有头行 —— 按 sha 复用第一次的答案）。

   只读、不进读缓存 —— 与 git/diff 同一条理由：这是读者正盯着的那份文件，读到
   旧的反而误事。读记录照常进「命令」页（中央层记，kind:'read'、desc「逐行追溯」）。 */
const BLAME_MAX_BYTES = 16777216
const BLAME_HEAD = /^(\^?)([0-9a-f]{40}) (\d+) (\d+)(?: (\d+))?$/
const BLAME_META = /^(author|author-mail|author-time|author-tz|committer|committer-mail|committer-time|committer-tz|summary|boundary|previous|filename)(?: (.*))?$/

async function readBlame(input) {
  const mode = input != null && isStr(input.mode) ? input.mode.trim() : ''
  if (mode !== 'worktree' && mode !== 'commit' && mode !== 'range') {
    return { ok: false, error: 'unknown-mode', exitCode: null, stderr: 'mode must be one of worktree, commit, range' }
  }
  const path = input != null && isStr(input.path) ? input.path : ''
  const bad = repoRelativePath(path)
  if (bad.length > 0) return { ok: false, error: 'invalid-path', exitCode: null, stderr: bad }
  const ref = input != null && isStr(input.ref) ? input.ref.trim() : ''
  /* ref 校验与 diff 读同一道：commit 只认单个 hash，range 只认 base..head
     （blame 的是 head 尾段那个提交的版本）。 */
  if (mode === 'commit' && !DIFF_SHA.test(ref)) {
    return { ok: false, error: 'invalid-ref', exitCode: null, stderr: 'a commit hash is required' }
  }
  if (mode === 'range' && !DIFF_RANGE.test(ref)) {
    return { ok: false, error: 'invalid-ref', exitCode: null, stderr: 'ref must be base..head（两段十六进制提交 hash）' }
  }
  const rev = mode === 'worktree' ? null : (mode === 'range' ? ref.slice(ref.indexOf('..') + 2) : ref)
  const argv = ['--no-optional-locks', '-c', 'core.quotePath=false', 'blame', '--porcelain']
  if (rev !== null) argv.push(rev)
  argv.push('--', path)
  const result = await git(argsFor(input), argv, null, { maxBytes: BLAME_MAX_BYTES })
  if (result.exitCode !== 0) {
    return { ok: false, error: 'blame-failed', exitCode: result.exitCode, stderr: result.stderr, noGit: gitMissing(result), mode: mode, path: path }
  }
  if (result.truncated === true) {
    return {
      ok: false, error: 'blame-too-large', mode: mode, path: path, exitCode: result.exitCode,
      stderr: '这个文件的 blame 太大（超过 ' + String(BLAME_MAX_BYTES) + ' 字节），读取被截断 —— 半份注解会指错行，整件事没有开始。',
    }
  }

  const commits = {}
  const lines = []
  let current = null
  let pending = 0
  const rows = result.stdout.split('\n')
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]
    if (row.length === 0) continue
    if (row.charAt(0) === '\t') { if (pending > 0) pending -= 1; continue }
    const head = BLAME_HEAD.exec(row)
    if (head !== null) {
      const sha = head[2]
      let info = commits[sha]
      if (info === undefined) {
        info = { short: sha.slice(0, 7), author: '', date: '', boundary: head[1] === '^', seen: false }
        commits[sha] = info
      }
      current = { info: info, fresh: info.seen !== true, count: head[5] !== undefined ? parseInt(head[5], 10) : 0 }
      info.seen = true
      pending = current.count
      /* 入列只记 sha：author/author-time/boundary 元数据都在头行**之后**才到，
         此刻 info 还是初始空值 —— 这里若把 author/date/boundary 拷进条目，进列的
         就是永远空白的值拷贝（gp87 钉过的第一处），boundary 提交的 ^ 前缀同样会
         漏（第二处：元数据 boundary 行落在该提交首现行之后）。最终值在下面的
         回填一遍里统一取。 */
      lines.push({ no: parseInt(head[4], 10), sha: sha })
      continue
    }
    if (current === null) continue
    const meta = BLAME_META.exec(row)
    if (meta === null) continue
    const key = meta[1]
    const value = meta[2] !== undefined ? meta[2] : ''
    if (key === 'boundary') { current.info.boundary = true; continue }
    /* 复用段（fresh=false）不带元数据；带了（改名重出 filename）也不覆盖第一份。 */
    if (current.fresh !== true) continue
    if (key === 'author') current.info.author = value
    else if (key === 'author-time') current.info.date = value
  }
  /* ── 元数据回填（gp87 钉的两处 bug 的修复本体）──

     解析循环结束后，按 commits 表把每个行条目的 author / date / boundary / short
     统一回填成该提交的**最终值** —— 首现段与复用段（fresh=false，从头就没带过
     元数据）自此一致；^ 前缀在回填时再拼（头行自带 ^ 与元数据 boundary 行两种
     来源都被 info.boundary 覆盖），压暗与短 hash 的判断读到的就是回填后的字段。
     内部记账用的 sha 字段回填完即拆，不出宿主。 */
  for (let i = 0; i < lines.length; i += 1) {
    const one = lines[i]
    const info = commits[one.sha]
    delete one.sha
    if (info === undefined) continue
    one.author = info.author
    one.date = info.date
    one.boundary = info.boundary === true
    one.short = (one.boundary === true ? '^' : '') + info.short
  }
  /* 行号升序是 porcelain 的天然顺序，不再排序；同号（不可能，防御）以首见为准。 */
  return { ok: true, mode: mode, path: path, ref: ref, lines: lines }
}

/* ── what is inside an untracked directory ──

   git reports an untracked directory as one entry ending in "/" and says nothing
   about what is in it, which is exactly why the panel could not show those files:
   it had nothing to show. Ticking the row needs no answer (`git add -- dir`
   takes the whole thing); opening it is a second, deliberate act, and that is the
   right moment to pay — `-uall` on a repository with one large untracked tree is
   the cost git's own collapsing exists to avoid.

   `ls-files --others --exclude-standard` lists the files `git add <dir>` would
   take, honours .gitignore the same way, and is a read: `--no-optional-locks`,
   no index write. Not cached — the directory is the thing most likely to be
   changing while the reader looks at it. */
const UNTRACKED_FILES_MAX = 2000

async function readUntrackedTree(input) {
  const raw = input != null && isStr(input.dir) ? input.dir : ''
  const dir = raw.replace(/\/+$/, '')
  const bad = repoRelativePath(dir)
  if (bad.length > 0) return { ok: false, error: 'invalid-path', stderr: bad }
  const result = await git(argsFor(input), ['--no-optional-locks', '-c', 'core.quotePath=false',
    'ls-files', '--others', '--exclude-standard', '-z', '--', dir], null, { maxBytes: 800000 })
  if (result.exitCode !== 0) {
    return { ok: false, error: 'ls-files-failed', exitCode: result.exitCode, stderr: result.stderr, noGit: gitMissing(result), dir: dir }
  }
  const files = []
  const parts = result.stdout.split('\u0000')
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i].length > 0 && files.length < UNTRACKED_FILES_MAX) files.push(parts[i])
  }
  return {
    ok: true, dir: dir, files: files,
    truncated: result.truncated === true || parts.length > UNTRACKED_FILES_MAX + 1,
  }
}

/* ── 按行暂存（git/stage-lines）──

   一个文件里既有要提交的修复、也有调试日志时，整文件暂存要么多提交、要么少提交。
   客户端（55-diff.js 的 DiffView）把补丁画成行，读者勾哪几行，这里就把那几行重新
   拼成一份补丁，只打索引。

   寻址不信客户端手里那份补丁的字节：hunk 序号按 `@@` 出现顺序从 0 起、hunk 内行
   序号（含上下文行，`@@` 行不算）从 0 起 —— 这两个数字只在「同一份补丁」里成立。
   所以这里按同一个 mode 自己再读一次（diffArgv 那条读；客户端把显示时用的
   context 一起递进来，默认就是 git 的 -U3），坐标对不上就整件事不发生：差异变了
   之后按旧坐标硬打，改的是别的行，一个字节都不许动。

   重建规则（两个方向都是「留下选中的改动，其余尽量还原成上下文」）：
     worktree（未暂存 → 索引，正向 apply）：选中的 + 保留，未选中的 + 整行丢；
       选中的 - 保留，未选中的 - 改写成上下文行。没选的新增因此不进索引，没选的
       删除也不会从索引里消失。
     staged（索引 → 未暂存，反向 apply -R）：选中的 + 保留，未选中的 + 改写成
       上下文行；选中的 - 保留，未选中的 - 整行丢。反向打上去正好把选中的改动
       撤出索引，没选的留在索引里。
   一段里一个改动都没留下就整段丢掉；全部丢掉时**不执行 git**，直接答 empty ——
   假装成功改过索引，比明说「没做事」坏得多。

   `@@` 头按实际留下的行重算（0 行的两种边界也照 git 自己的印刷规矩），同时带
   --recount 让 git 再数一遍：两边都对，正文顺序才立得住。 */

const STAGE_LINES_MODES = ['worktree', 'staged']
/* 读补丁的上限：按行处理的补丁要能整份装进手里（半份补丁按坐标打上去就是改坏），
   超过就不做 —— 一个几 MB 的补丁也不该在面板里逐行勾。 */
const STAGE_LINES_READ_MAX = 8388608
const STAGE_LINES_HUNKS_MAX = 20000
const STAGE_LINES_COORDS_MAX = 50000
const HUNK_HEAD_LINE = /^@+ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @+(.*)$/

/* 一条单文件补丁切成「hunk 之前的文件头」+「若干 hunk」。hunk 里逐行原样收着（含
   `\ No newline` 说明行），行序号就是它在 hunk.lines 里的下标 —— 客户端按同一套
   规则标行，两边差一位就会打错行。 */
function splitPatchHunks(patch) {
  const source = isStr(patch) ? patch : ''
  const lines = source.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const preamble = []
  const hunks = []
  let current = null
  let stray = ''
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const at = HUNK_HEAD_LINE.exec(line)
    if (at !== null) {
      current = {
        header: line, tail: at[5],
        oldStart: parseInt(at[1], 10), newStart: parseInt(at[3], 10),
        lines: [],
      }
      hunks.push(current)
      continue
    }
    if (current === null) { preamble.push(line); continue }
    /* hunk 之后再出现文件头 = 这份读不止一个文件；按行定位的前提没了。 */
    if (line.indexOf('diff --git ') === 0 && stray.length === 0) stray = line
    current.lines.push(line)
  }
  return { preamble: preamble, hunks: hunks, stray: stray }
}

/* 文件头里那几行「整件事实」先读出来：是不是整文件新增 / 删除 / 改名。 */
function stageFileShape(preamble) {
  let newFile = false
  let deleted = false
  let rename = false
  for (let i = 0; i < preamble.length; i += 1) {
    const line = preamble[i]
    if (line.indexOf('new file mode ') === 0) { newFile = true; continue }
    if (line.indexOf('deleted file mode ') === 0) { deleted = true; continue }
    if (line.indexOf('rename from ') === 0 || line.indexOf('rename to ') === 0) { rename = true; continue }
    if (line.indexOf('copy from ') === 0 || line.indexOf('copy to ') === 0) { rename = true; continue }
  }
  return { newFile: newFile, deleted: deleted, rename: rename }
}

/* 整侧勾满：整文件删除（worktree 方向）或整文件新增（staged 方向）把那一侧的所有
   行都选上时，补丁必须保留它本来的「删除文件 / 新增文件」形态。

   为什么不能走「部分选择」那条改写：把 `deleted file mode` 去掉、`+++ /dev/null`
   改成本路径，再把所有 `-` 行都删掉，git 得到的结果是一个**空 blob**（状态 M）——
   不是删除；反向那一路（新文件全选、从索引撤出）同理留一个空文件（A），退不回
   未跟踪。exit 0、stderr 空，读者以为成了，提交出去却是一个空文件，原来的删除 /
   新增事实整个丢掉。所以整侧勾满时原样用真头，等于「整文件暂存 / 取消暂存」。 */
function stageWholeSide(mode, shape, hunks, chosen) {
  let any = false
  if (mode === 'worktree' && shape.deleted === true) {
    for (let h = 0; h < hunks.length; h += 1) {
      for (let i = 0; i < hunks[h].lines.length; i += 1) {
        if (hunks[h].lines[i].charAt(0) !== '-') continue
        any = true
        if (chosen[h] === undefined || chosen[h][i] !== true) return false
      }
    }
    return any
  }
  if (mode === 'staged' && shape.newFile === true) {
    for (let h = 0; h < hunks.length; h += 1) {
      for (let i = 0; i < hunks[h].lines.length; i += 1) {
        if (hunks[h].lines[i].charAt(0) !== '+') continue
        any = true
        if (chosen[h] === undefined || chosen[h][i] !== true) return false
      }
    }
    return any
  }
  return false
}

/* 文件头的改法。

   普通文件：原样（`diff --git` 行可能带 git 的 C 风格引号，重写反而容易写错；
   `index <旧>..<新>` 行不带头 --index/--3way 时只是注释，apply 不看）。

   整文件新增 / 整文件删除这两种特殊形状：补丁的生成方向已经统一成「old = 索引、
   new = 结果」（见 rebuildStagePatch 的注释），所以两端都从索引这一侧写：
     · 局部选择：两端都写本路径（`--- a/path` / `+++ b/path`）—— 结果是一个改过的
       文件，不是「删掉 / 新建」；
     · 整侧勾满（whole）：真删除的头（`deleted file mode …` + `+++ /dev/null`）——
       从索引里整个删掉这个文件。worktree 方向（工作区里整文件被删）与 staged 方向
       （新文件整份在索引里、全选撤出）要的是同一件事：索引里没有这个文件。不这么
       写，全选会 apply 出一个空 blob（状态 M）或一个空文件（A）—— 读者以为成了，
       提交出去却是一个空文件，原来的删除 / 新增事实整个丢掉。

   重命名/复制按行拆开没有意义（拆出来的半截图谁都不认识），直接拒绝；
   `mode === 'staged'` 时索引里已经被整个删掉的路径也拒 —— 反向没有可下手的索引
   文件，这不是坏输入，是这条路做不到的事。 */
function stagePreamble(mode, preamble, path, shape, whole) {
  if (shape.rename === true) {
    return {
      ok: false,
      why: '这个改动是重命名或复制：按行拆开等于把「换个名字」切成半截图，请整体暂存或取消暂存',
    }
  }
  if (mode === 'staged' && shape.deleted === true) {
    return {
      ok: false,
      why: '这个文件在索引里已经被整个删除了：按行取消暂存没有可下手的索引文件，请整体取消暂存',
    }
  }
  if (mode === 'worktree' && shape.newFile === true) {
    return { ok: false, why: '这个文件在索引里还没有内容：新文件只能整体暂存' }
  }
  const special = shape.newFile === true || shape.deleted === true
  if (special !== true) return { ok: true, lines: preamble.slice() }
  /* 文件模式（100644 / 100755）从原头里取：真删除那一路要它。 */
  let fileMode = '100644'
  const head = []
  for (let i = 0; i < preamble.length; i += 1) {
    const line = preamble[i]
    if (line.indexOf('diff --git ') === 0) { head.push(line); continue }
    if (line.indexOf('new file mode ') === 0) { fileMode = line.slice('new file mode '.length).trim() || fileMode; continue }
    if (line.indexOf('deleted file mode ') === 0) { fileMode = line.slice('deleted file mode '.length).trim() || fileMode; continue }
    /* 其余（index / --- / +++ …）由下面按生成方向重写，原样留着只会自相矛盾。 */
  }
  const out = head.length > 0 ? head.slice() : ['diff --git a/' + path + ' b/' + path]
  if (whole === true) out.push('deleted file mode ' + fileMode)
  out.push('--- a/' + path)
  out.push(whole === true ? '+++ /dev/null' : '+++ b/' + path)
  return { ok: true, lines: out }
}

/* 按选中的行重建补丁。chosen[h] 是该 hunk 里被选中的行下标表（键是字符串下标）。

   ── 生成方向：两个 mode 都生成「old = 索引、new = 结果」那一份，然后**正向** apply ──

   worktree（暂存）：old = 索引，new = 工作区 —— 就是 git diff 那一份。
   staged（取消暂存）：old = 索引，new = 撤掉所选改动之后的索引（大致回到 HEAD）：
   把 `+`/`-` 对调，等于把「HEAD → 索引」翻成「索引 → HEAD」。

   为什么不生成正向补丁再 `git apply -R`：反向 apply 时 git 拿补丁的**老侧起点**在
   目标文件里搜片段（实测：`-19,7 +27,7` 打在索引第 19 行、`-27,7 +19,7` 打在第 27
   行 —— 位置由 oldpos 决定，newpos 不参与）。正向补丁的老侧内容是 HEAD 那一版，而
   我们要打的目标是索引：位置与内容分属两份文件，重算时会差出几行，遇上重复上下文
   就整段打错地方（实测 exit 0、stderr 空，未勾的行被撤掉、勾中的没动）。方向翻过
   来以后，老侧位置、老侧内容、目标文件三者是同一份（索引），补丁本身就是自洽的
   unified diff，git 的偏移搜索也只在真的挪过位置时才起作用。 */
function rebuildStagePatch(mode, preamble, hunks, chosen) {
  const reverse = mode === 'staged'
  const out = []
  for (let i = 0; i < preamble.length; i += 1) out.push(preamble[i])
  /* 所有 hunk 的正文行（不含 `@@` 头），按生成顺序拼在一起：说明行与它后面那些行
     的「谁还在文件里」最终由这一份统一判（见文件末尾的 noteBodiesValid）。 */
  const emitted = []
  const applied = []
  let delta = 0
  let added = 0
  let removed = 0
  let lines = 0
  for (let h = 0; h < hunks.length; h += 1) {
    const hunk = hunks[h]
    const picks = chosen[h] !== undefined ? chosen[h] : {}
    const body = []
    let oldCount = 0
    let newCount = 0
    let kept = 0
    /* 上一条内容行的去向：'kept'（原样留下）、'rewritten'（未选中的 +/- 改写成语境
       行）、'dropped'（整行丢掉）、''（还没有）。`\ No newline` 说明行怎么处理全看
       它 —— 见下面那一段。 */
    let lastState = ''
    for (let i = 0; i < hunk.lines.length; i += 1) {
      const line = hunk.lines[i]
      const sign = line.charAt(0)
      /* ── `\ No newline at end of file` ──
         它说的是「紧挨着的那一行在某一侧没有换行符」：跟在一侧的行后面就指那一侧，
         跟在上下文行后面指两侧。所以：
         · 前面那行被丢掉 → 说明行一起丢（留着它指向不存在的行）；
         · 其余先照收，整份补丁拼完再统一验（noteBodiesValid）：「哪一侧到文件末尾
           了」必须与后面出现的行自洽。被改写成上下文行的那一行尤其危险 —— 它的含义
           从「一侧」变成「两侧」，后面的行会被 git 粘到这一行尾巴上（实测索引
           x\na\nb（b 无换行）变成 x\nbc\n，exit 0、无 stderr）。对不上就整件拒掉，
           一个字节都不动。 */
      if (sign === '\\') {
        /* 前面那行被丢掉 → 说明行一起丢（留着它指向不存在的行）。否则先收下，
           整份补丁拼完再统一验：它说的「某一侧到文件末尾了」必须与后面出现的行
           自洽（见文件末尾的 noteBodiesValid）。 */
        if (lastState === 'dropped') continue
        body.push(line)
        emitted.push(line)
        continue
      }
      if (sign === '+' || sign === '-') {
        const selected = picks[i] === true
        /* 生成方向上的记号：反向时对调 —— 索引里有、HEAD 里没有的行（原 `+`）在
           「索引 → HEAD」那份里是**删除**，反之为新增。 */
        const asDelete = reverse === true ? sign === '+' : sign === '-'
        if (selected === true) {
          const made = (asDelete === true ? '-' : '+') + line.slice(1)
          body.push(made)
          emitted.push(made)
          if (asDelete === true) { oldCount += 1; removed += 1 } else { newCount += 1; added += 1 }
          kept += 1
          lastState = 'kept'
          continue
        }
        /* 未选中：这一行要留在目标文件（索引）里就改写成上下文行，否则整行丢掉。
           正向：未选中的删除留在索引（改写），未选中的新增不进索引（丢）。
           反向：未选中的新增留在索引（改写），未选中的删除不进索引（丢）。 */
        const stays = reverse === true ? sign === '+' : sign === '-'
        if (stays === true) {
          const made = ' ' + line.slice(1)
          body.push(made)
          emitted.push(made)
          oldCount += 1
          newCount += 1
          lastState = 'rewritten'
        } else {
          lastState = 'dropped'
        }
        continue
      }
      /* 上下文行原样；hunk 里的空行（不该有）也照原样收下，不让一段补丁在中间断掉。 */
      body.push(line); emitted.push(line); oldCount += 1; newCount += 1; lastState = 'kept'
    }
    if (kept === 0) continue
    /* ── 头部的两个起点 ──
       老侧起点是这一段在**索引**里的起点：正向就是原头部的 oldStart（老侧一个字节
       没改）；反向时老侧是索引，原头部的 newStart 才是它在索引里的位置（原补丁的
       new 侧就是索引）。新侧起点 = 老侧 0 基起点 + 前面各段在这份补丁里的累计增删
       差，0 行的一端按 git 自己的印刷规矩各偏一位。 */
    const oldStartOut = reverse === true ? hunk.newStart : hunk.oldStart
    const a0 = oldCount > 0 ? oldStartOut - 1 : oldStartOut
    const b0 = a0 + delta
    const newStart = newCount > 0 ? b0 + 1 : b0
    out.push('@@ -' + String(oldStartOut) + (oldCount === 1 ? '' : ',' + String(oldCount))
      + ' +' + String(newStart) + (newCount === 1 ? '' : ',' + String(newCount)) + ' @@' + hunk.tail)
    for (let i = 0; i < body.length; i += 1) out.push(body[i])
    delta += newCount - oldCount
    lines += kept
    applied.push({ h: h, kept: kept })
  }
  /* 说明行与后面的行对不上时整件不做（见下面 noteBodiesValid 的解释）。 */
  if (noteBodiesValid(emitted) !== true) return { reject: 'no-newline' }
  return { text: out.join('\n') + '\n', applied: applied, counts: { added: added, removed: removed }, lines: lines }
}

/* `\ No newline at end of file` 后面能不能有别的行？

   说明行的意思是「紧挨着它上面那一行在某一侧是文件末尾、且没有换行符」。据此：
     · 上面那行是 `-`：老侧到 EOF 了 → 后面只能有 `+` 行（新侧的事），不能再有
       空格上下文行或 `-` 行；
     · 上面那行是 `+`：新侧到 EOF 了 → 后面只能有 `-` 行；
     · 上面那行是空格（上下文，或未选中被改写成上下文的那一行）：**两侧**都到头了
       → 后面不能再有任何行。
   只要有一行违反，git 就会把后面的行粘到这一行的尾巴上（实测索引 `x\na\nb`（b 无
   换行）变成 `x\nbc\n`，exit 0、无 stderr）。这种形状是一个「按行挑」表达不出来的
   选择 —— 宁可整件拒掉、一个字节不动，也不交一份会改坏内容的补丁。 */
function noteBodiesValid(body) {
  for (let i = 0; i < body.length; i += 1) {
    if (body[i].charAt(0) !== '\\') continue
    if (i === 0) return false
    const prev = body[i - 1].charAt(0)
    for (let k = i + 1; k < body.length; k += 1) {
      const sign = body[k].charAt(0)
      if (prev === ' ') return false
      if (prev === '-' && sign !== '+') return false
      if (prev === '+' && sign !== '-') return false
    }
  }
  return true
}

async function stageLinesRun(input) {
  const badInput = function (why) {
    return { ok: false, error: 'invalid-input', stderr: why }
  }
  const mode = input != null && isStr(input.mode) ? input.mode.trim() : ''
  if (STAGE_LINES_MODES.indexOf(mode) < 0) {
    return badInput('mode 只能是 worktree（把所选改动放进索引）或 staged（把所选改动撤出索引）')
  }
  const path = input != null && isStr(input.path) ? input.path : ''
  const badPath = repoRelativePath(path)
  if (badPath.length > 0) return badInput(badPath)
  const from = input != null && isStr(input.from) ? input.from : ''
  if (from.length > 0 && repoRelativePath(from).length > 0) return badInput('改名的旧路径也必须是仓库内的相对路径')

  const asked = input != null ? input.hunks : null
  if (!Array.isArray(asked) || asked.length === 0 || asked.length > STAGE_LINES_HUNKS_MAX) {
    return badInput('hunks 必须是非空数组：[{ h: hunk 序号, lines: [行序号…] }]')
  }
  const want = {}
  let coords = 0
  for (let i = 0; i < asked.length; i += 1) {
    const one = asked[i]
    if (one == null || typeof one.h !== 'number' || !isFinite(one.h) || Math.floor(one.h) !== one.h || one.h < 0) {
      return badInput('hunk 序号必须是非负整数')
    }
    if (!Array.isArray(one.lines) || one.lines.length === 0) return badInput('每个 hunk 至少要给一个行序号')
    if (want[one.h] === undefined) want[one.h] = {}
    for (let j = 0; j < one.lines.length; j += 1) {
      const line = one.lines[j]
      if (typeof line !== 'number' || !isFinite(line) || Math.floor(line) !== line || line < 0) {
        return badInput('行序号必须是非负整数')
      }
      want[one.h][line] = true
      coords += 1
      if (coords > STAGE_LINES_COORDS_MAX) return badInput('一次选的行太多了（上限 ' + String(STAGE_LINES_COORDS_MAX) + ' 行）')
    }
  }

  /* 与 git/diff 同一条 context 校验：客户端显示的是哪一份补丁，这里就用同一个
     context 重读，两边的 hunk 编号才对得上。不带时按 git 的 -U3。 */
  const context = input != null && typeof input.context === 'number' && isFinite(input.context)
    && input.context >= 0 && input.context <= 100000 && Math.floor(input.context) === input.context
    ? Math.floor(input.context) : 3

  const args = argsFor(input)
  const paths = from.length > 0 && from !== path ? [from, path] : [path]
  const read = await git(args, diffArgv(mode, paths, '', context), null, { maxBytes: STAGE_LINES_READ_MAX })
  if (read.exitCode !== 0) {
    return {
      ok: false, error: 'diff-failed', mode: mode, path: path, exitCode: read.exitCode,
      stderr: read.stderr, noGit: gitMissing(read),
    }
  }
  if (read.truncated === true) {
    return {
      ok: false, error: 'patch-too-large', mode: mode, path: path,
      stderr: '这个文件的差异太大，读取被截断了 —— 按行处理不做半份（半份补丁按坐标打上去会改错行）',
    }
  }
  if (read.stdout.replace(/\s+$/, '').length === 0) {
    return {
      ok: false, error: 'no-diff', mode: mode, path: path,
      stderr: mode === 'worktree'
        ? '这个路径在 git diff 里没有可分的改动（新文件请整体暂存；已暂存的改动到「已暂存」分节里取消）'
        : '这个路径的索引里没有可撤出的改动',
    }
  }
  const parsed = splitPatchHunks(read.stdout)
  if (parsed.stray.length > 0) return badInput('这次读出来的补丁不止一个文件，按行定位不成立')
  if (parsed.hunks.length === 0) {
    return {
      ok: false, error: 'no-diff', mode: mode, path: path,
      stderr: '这次读出来的补丁没有任何 hunk（可能只有模式变化），没有可按行处理的内容',
    }
  }

  /* ── 坐标对得上才动手 ──
     越界的 hunk / 行、或者指向上下文行（不是 + / -）的坐标，一律 stale-diff：客户端
     拿的是旧补丁时正是这个形状，硬打就是改错行。 */
  const chosen = {}
  const stale = function () {
    return { ok: false, error: 'stale-diff', mode: mode, path: path, stderr: '差异已经变了，重新读取一次再选' }
  }
  const hunkKeys = Object.keys(want)
  for (let i = 0; i < hunkKeys.length; i += 1) {
    const h = parseInt(hunkKeys[i], 10)
    if (h >= parsed.hunks.length) return stale()
    const hunk = parsed.hunks[h]
    const picks = {}
    const lineKeys = Object.keys(want[hunkKeys[i]])
    for (let j = 0; j < lineKeys.length; j += 1) {
      const at = parseInt(lineKeys[j], 10)
      if (at >= hunk.lines.length) return stale()
      const sign = hunk.lines[at].charAt(0)
      if (sign !== '+' && sign !== '-') return stale()
      picks[at] = true
    }
    chosen[h] = picks
  }

  const shape = stageFileShape(parsed.preamble)
  /* 整侧勾满：保留补丁本来的「删除文件 / 新增文件」形态，等于整文件暂存 / 取消暂存。
     不这么做，全选会 apply 出一个空 blob（M）或空文件（A）—— 读者以为成了，提交出去
     却是一个空文件（见 stageWholeSide 的注释）。 */
  const whole = stageWholeSide(mode, shape, parsed.hunks, chosen)
  const preamble = stagePreamble(mode, parsed.preamble, path, shape, whole)
  if (preamble.ok !== true) return { ok: false, error: 'invalid-input', mode: mode, path: path, stderr: preamble.why }
  const built = rebuildStagePatch(mode, preamble.lines, parsed.hunks, chosen)
  if (built.reject === 'no-newline') {
    return {
      ok: false, error: 'no-newline', mode: mode, path: path,
      stderr: '这个文件的最后一行没有换行符，按行拆开会把两行粘在一起 —— 请整体暂存 / 取消暂存这个文件',
    }
  }
  if (built.applied.length === 0) {
    return {
      ok: true, empty: true, mode: mode, path: path, applied: [],
      counts: { added: 0, removed: 0 }, hunks: 0, lines: 0,
    }
  }

  /* `--no-optional-locks` 是全局参数，位置在子命令之前（与 diffArgv 同一条老规矩）；
     补丁走 stdin，几十万字节的文本塞不进 argv，命令页的展示串也不该是它。
     两个 mode 都是**正向** apply：取消暂存的那一份补丁是按反向方向生成的
     （old = 索引，new = HEAD），所以没有 --reverse（见 rebuildStagePatch 的注释）。 */
  const argv = ['--no-optional-locks', 'apply', '--cached', '--recount', '--whitespace=nowarn']
  const desc = mode === 'worktree' ? '按行暂存' : '按行取消暂存'
  const result = await cmdrecGit(input, desc, argv, function () {
    return git(args, argv, null, { stdin: built.text })
  })
  /* 与 git/stage 那条路同一条：无条件失效（apply 失败时索引一般一个字节没动，但
     便宜的一问不值得为它留一份可能过时的账）。 */
  invalidateRepo(repoFrom(input, null) !== undefined ? repoFrom(input, null) : result.cwd)
  if (result.exitCode !== 0) {
    return {
      ok: false, error: 'apply-failed', mode: mode, path: path, exitCode: result.exitCode,
      stdout: result.stdout, stderr: result.stderr, command: result.command,
      noGit: gitMissing(result), sandboxDenied: result.sandboxDenied === true,
      applied: built.applied,
    }
  }
  return {
    ok: true, empty: false, mode: mode, path: path, repo: result.cwd,
    applied: built.applied, counts: built.counts, hunks: built.applied.length, lines: built.lines,
    command: result.command, exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr,
  }
}

/* ── 一页看全部差异（git/diff-all）──

   「把这一批改动全摊在一页里，按文件分组、只看差异行」需要的是**一次**读：整批
   补丁本来就是一个 `git diff` 的输出，按 `diff --git` 切段就是每文件一份。按文件
   各起一个 git 进程在几十个文件时是几十次 fork —— 那才是这个功能能不能用的分界。

   四种读各一次（worktree / staged / commit / range / local，diffArgv 同一条生成
   器，不带 pathspec）；未跟踪的文件 git 的 diff 根本不列，所以 worktree 这一路额外
   用 `ls-files --others` 列出来，逐个 `--no-index` 读 —— 只这一处是一只文件一个
   进程，并且封了顶（DIFF_ALL_UNTRACKED_MAX），超出的如实说「还有 N 个没列出」。

   总量封顶（行数 + 字节数）是给浏览器那边的：一页几千行 DOM 是能扫的量级，几万行
   会把面板卡住。超预算的文件照样在清单里（路径、增删数、状态都在），只是不带正文
   并标 truncated —— 客户端明说「没展开」，读者点一下就能单独看。读到一半被传输层
   截断时，最后那一段可能是半份补丁，整段丢掉：半份补丁配完整增删数比少一个文件
   更误导。 */

const DIFF_ALL_MODES = ['worktree', 'staged', 'commit', 'range', 'local']
const DIFF_ALL_READ_MAX = 4194304
const DIFF_ALL_LINES_MAX = 6000
const DIFF_ALL_BYTES_MAX = 2097152
const DIFF_ALL_UNTRACKED_MAX = 20
const DIFF_ALL_UNTRACKED_READ_MAX = 1048576

/* 把整批补丁按文件切开。补丁正文的每一行都带一个前导记号（空格/+/-/\），所以正文
   行不可能以 `diff --git ` 开头 —— 这个切法是安全的。

   冲突路径不在 `diff --git` 这一段里：未解决冲突的工作区差异是 `diff --cc <路径>`
   的**合并对比**（两个父版本三列，`@@@` 块头），它既不是能逐行读的补丁，路径也不在
   `+++ b/` 那一行按同一套切。这类段整段标 conflict 交回去数个数，客户端只在页尾说
   「另有 N 个冲突文件没在这里展开」—— 混进普通段会把一段补丁和一段合并对比搅在
   一起，两个都读不对。 */
function splitDiffSegments(patch) {
  const source = isStr(patch) ? patch : ''
  const lines = source.split('\n')
  const out = []
  let current = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.indexOf('diff --git ') === 0 || line.indexOf('diff --cc ') === 0
      || line.indexOf('diff --combined ') === 0) {
      const conflict = line.indexOf('diff --git ') !== 0
      current = { lines: [line], conflict: conflict }
      out.push(current)
      continue
    }
    if (current !== null) current.lines.push(line)
  }
  /* 末尾的空串是 split 的产物，不是补丁的一部分（正文里的空行一定带前导记号）。 */
  for (let i = 0; i < out.length; i += 1) {
    while (out[i].lines.length > 0 && out[i].lines[out[i].lines.length - 1].length === 0) out[i].lines.pop()
  }
  return out
}

function stripDiffPrefix(value) {
  if (value.length > 1 && (value.charAt(0) === 'a' || value.charAt(0) === 'b') && value.charAt(1) === '/') {
    return value.slice(2)
  }
  return value
}

/* git 的 C 风格引号：`core.quotePath=false` 只放过非 ASCII，路径里带 `"`、反斜杠、
   控制字符时它仍然会把整个路径包进双引号并转义。按 git 自己的规则（quote.c 的
   unquote_c_style）解回来 —— 不解的话这一段会被当成「没有路径」整段丢掉，文件就从
   聚合页里静默消失。 */
function unquoteGitPath(value) {
  if (value.length < 2 || value.charAt(0) !== '"') return value
  let out = ''
  for (let i = 1; i < value.length; i += 1) {
    const ch = value.charAt(i)
    if (ch === '"') return out
    if (ch !== '\\') { out += ch; continue }
    i += 1
    if (i >= value.length) return out
    const esc = value.charAt(i)
    if (esc === 'n') out += '\n'
    else if (esc === 't') out += '\t'
    else if (esc === 'r') out += '\r'
    else if (esc === 'b') out += '\b'
    else if (esc === 'f') out += '\f'
    else if (esc === 'v') out += '\v'
    else if (esc === 'a') out += '\u0007'
    else if (esc === '0' || esc === '1' || esc === '2' || esc === '3'
      || esc === '4' || esc === '5' || esc === '6' || esc === '7') {
      /* 八进制：一到三位（git 打印的是三位） */
      let oct = esc
      while (oct.length < 3 && i + 1 < value.length
        && value.charAt(i + 1) >= '0' && value.charAt(i + 1) <= '7') {
        i += 1
        oct += value.charAt(i)
      }
      out += String.fromCharCode(parseInt(oct, 8))
    } else {
      /* `"` `\\` 以及 git 认不出的转义：取字面字符 */
      out += esc
    }
  }
  return out
}

/* 从 `diff --git a/<pA> b/<pB>` 里读下一个路径记号（可能带引号）。返回 {text, next}。 */
function readPathToken(rest, from) {
  let i = from
  while (i < rest.length && rest.charAt(i) === ' ') i += 1
  if (i >= rest.length) return null
  if (rest.charAt(i) === '"') {
    const start = i
    i += 1
    while (i < rest.length) {
      const ch = rest.charAt(i)
      if (ch === '\\') { i += 2; continue }
      i += 1
      if (ch === '"') break
    }
    return { text: rest.slice(start, i), next: i }
  }
  const start = i
  while (i < rest.length && rest.charAt(i) !== ' ') i += 1
  return { text: rest.slice(start, i), next: i }
}

/* `diff --git a/<path> b/<path>` 里的路径。二进制的补丁**没有** `---`/`+++` 两行
   （git 只印一行 `Binary files … differ`），路径只能从这一行取 —— 正常文件的
   `+++` 仍然优先，这条路只在两行都缺席时兜底。名字里带空格、引号、控制字符时
   git 会给整个路径加引号（a/ 与 b/ 前缀都在引号里面），所以按记号读、再解引号。 */
function diffGitPath(line) {
  const rest = line.slice('diff --git '.length)
  const a = readPathToken(rest, 0)
  if (a === null) return ''
  const b = readPathToken(rest, a.next)
  if (b === null) return ''
  const right = stripDiffPrefix(unquoteGitPath(b.text))
  if (right.length > 0) return right
  return stripDiffPrefix(unquoteGitPath(a.text))
}

/* 一段补丁的路径、来源路径与状态字母。路径优先 `+++ b/<path>`（删除的那一路它
   是 /dev/null，取 `--- a/<path>`）；改名认 rename/copy from|to —— 与
   readCommitDetail 的 name-status 状态字母同一套（客户端 statusClass/statusLabel
   认的就是它们）。 */
function diffSegmentInfo(segment) {
  let plus = ''
  let minus = ''
  let head = ''
  let renameFrom = ''
  let renameTo = ''
  let status = 'M'
  for (let i = 0; i < segment.length; i += 1) {
    const line = segment[i]
    if (line.indexOf('diff --git ') === 0) {
      const value = diffGitPath(line)
      if (value.length > 0) head = value
      continue
    }
    if (line.indexOf('+++ ') === 0) {
      const value = line.slice(4)
      if (value !== '/dev/null') plus = stripDiffPrefix(unquoteGitPath(value))
      continue
    }
    if (line.indexOf('--- ') === 0) {
      const value = line.slice(4)
      if (value !== '/dev/null') minus = stripDiffPrefix(unquoteGitPath(value))
      continue
    }
    if (line.indexOf('rename from ') === 0) { renameFrom = unquoteGitPath(line.slice(12)); status = 'R'; continue }
    if (line.indexOf('copy from ') === 0) { renameFrom = unquoteGitPath(line.slice(10)); status = 'C'; continue }
    if (line.indexOf('rename to ') === 0) { renameTo = unquoteGitPath(line.slice(10)); status = 'R'; continue }
    if (line.indexOf('copy to ') === 0) { renameTo = unquoteGitPath(line.slice(8)); status = 'C'; continue }
    if (line.indexOf('new file mode ') === 0) { status = 'A'; continue }
    if (line.indexOf('deleted file mode ') === 0) { status = 'D'; continue }
  }
  const path = renameTo.length > 0 ? renameTo : (plus.length > 0 ? plus : (minus.length > 0 ? minus : head))
  return {
    path: path,
    from: renameTo.length > 0 ? renameFrom : '',
    status: status,
  }
}

async function readDiffAll(input) {
  const mode = input != null && isStr(input.mode) ? input.mode.trim() : ''
  if (DIFF_ALL_MODES.indexOf(mode) < 0) {
    return {
      ok: false, error: 'unknown-mode', exitCode: null,
      stderr: 'mode must be one of ' + DIFF_ALL_MODES.join(', '),
    }
  }
  const ref = input != null && isStr(input.ref) ? input.ref.trim() : ''
  if (mode === 'commit' && !DIFF_SHA.test(ref)) {
    return { ok: false, error: 'invalid-ref', exitCode: null, stderr: 'a commit hash is required' }
  }
  if (mode === 'range' && !DIFF_RANGE.test(ref)) {
    return { ok: false, error: 'invalid-ref', exitCode: null, stderr: 'ref must be base..head（两段十六进制提交 hash）' }
  }
  if (mode === 'local' && !DIFF_SHA.test(ref)) {
    return { ok: false, error: 'invalid-ref', exitCode: null, stderr: 'a commit hash is required' }
  }
  /* 与 readFileDiff 同一条 context 校验：客户端默认发 0（只看差异行），勾上上下文行
     发 3 —— 两种读都走 diffArgv 的 -U 参数，不另发明命令。 */
  const context = input != null && typeof input.context === 'number' && isFinite(input.context)
    && input.context >= 0 && input.context <= 100000 && Math.floor(input.context) === input.context
    ? Math.floor(input.context) : undefined

  const args = argsFor(input)
  const read = await git(args, diffArgv(mode, [], ref, context), null, { maxBytes: DIFF_ALL_READ_MAX })
  if (read.exitCode !== 0) {
    return {
      ok: false, error: 'diff-failed', mode: mode, ref: ref, exitCode: read.exitCode,
      stderr: read.stderr, noGit: gitMissing(read),
    }
  }
  let truncated = read.truncated === true
  /* 与「per-file 超预算」分开记：传输层把整批读截断时，最后那一段是半份补丁、整段
     被丢掉，后面的文件根本没列出来 —— 这不是某一只文件「太长没展开」，客户端要用
     另一句话说明「这一页看到的不是全部」。 */
  const readTruncated = truncated === true
  let segments = splitDiffSegments(read.stdout)
  if (truncated === true && segments.length > 0) segments = segments.slice(0, segments.length - 1)

  const files = []
  let conflicts = 0
  let linesLeft = DIFF_ALL_LINES_MAX
  let bytesLeft = DIFF_ALL_BYTES_MAX
  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i].conflict === true) { conflicts += 1; continue }
    const info = diffSegmentInfo(segments[i].lines)
    if (info.path.length === 0) { truncated = true; continue }
    const textPatch = segments[i].lines.join('\n') + '\n'
    const binary = patchLooksBinary(textPatch)
    const counts = binary ? { added: 0, removed: 0 } : patchCounts(textPatch)
    const lineCount = textPatch.split('\n').length
    const fits = binary !== true && lineCount <= linesLeft && textPatch.length <= bytesLeft
    if (fits === true) {
      linesLeft -= lineCount
      bytesLeft -= textPatch.length
    }
    files.push({
      path: info.path, from: info.from, status: info.status, untracked: false,
      patch: fits === true ? textPatch : '', added: counts.added, removed: counts.removed,
      binary: binary, empty: binary !== true && counts.added === 0 && counts.removed === 0,
      /* 二进制不是「截断」：它没有正文是它本来的样子。预算不够、或者这只文件太大
         才是 —— 客户端那句「没展开」只该对着后者说。 */
      truncated: binary !== true && fits !== true,
    })
  }

  /* ── 未跟踪的文件 ──
     `git diff` 不列它们（索引里没有，两边都空）。只有 worktree 这一路要补，逐个
     `--no-index` 读 —— 这一处是「一只文件一个进程」，所以封顶，多的数出来说清楚。 */
  /* 「已暂存」那一路里，未解决冲突只有一行 `* Unmerged path <路径>`（索引里没有
     stage 0，`--cached` 给不出补丁）；数出来，客户端与 worktree 那一路的数取大的
     那一份（说的是同一批冲突）。 */
  if (mode === 'staged') {
    const probe = read.stdout.split('\n')
    for (let i = 0; i < probe.length; i += 1) if (probe[i].indexOf('* Unmerged path ') === 0) conflicts += 1
  }

  let untrackedSkipped = 0
  if (mode === 'worktree') {
    const listed = await git(args, ['--no-optional-locks', '-c', 'core.quotePath=false',
      'ls-files', '--others', '--exclude-standard', '-z'], null, { maxBytes: 800000 })
    if (listed.exitCode === 0) {
      const parts = listed.stdout.split('\u0000')
      const names = []
      for (let i = 0; i < parts.length; i += 1) if (parts[i].length > 0) names.push(parts[i])
      untrackedSkipped = names.length > DIFF_ALL_UNTRACKED_MAX ? names.length - DIFF_ALL_UNTRACKED_MAX : 0
      const limit = Math.min(names.length, DIFF_ALL_UNTRACKED_MAX)
      for (let i = 0; i < limit; i += 1) {
        const path = names[i]
        if (repoRelativePath(path).length > 0) continue
        if (linesLeft <= 0 || bytesLeft <= 0) { untrackedSkipped += 1; continue }
        const one = await git(args, diffArgv('untracked', [path], '', context), null,
          { maxBytes: Math.min(DIFF_ALL_UNTRACKED_READ_MAX, Math.max(65536, bytesLeft)) })
        /* `--no-index` 用退出码 1 说「两边不一样」（与 readFileDiff 同一条判读）。 */
        const produced = one.exitCode === 0 || (one.exitCode === 1 && one.stdout.length > 0)
        if (produced !== true) { untrackedSkipped += 1; continue }
        const oneText = one.stdout
        const binary = patchLooksBinary(oneText)
        const counts = binary || one.truncated === true ? { added: 0, removed: 0 } : patchCounts(oneText)
        const lineCount = oneText.split('\n').length
        const fits = binary !== true && one.truncated !== true && lineCount <= linesLeft && oneText.length <= bytesLeft
        if (fits === true) {
          linesLeft -= lineCount
          bytesLeft -= oneText.length
        }
        files.push({
          path: path, from: '', status: 'A', untracked: true,
          patch: fits === true ? oneText : '', added: counts.added, removed: counts.removed,
          binary: binary, empty: binary !== true && counts.added === 0 && counts.removed === 0,
          truncated: binary !== true && fits !== true,
        })
      }
    }
  }

  /* 按路径排序：与变更页扁平视图同一个读法（git 自己的输出顺序是它碰巧答出来的
     顺序，不是谁选的）。 */
  files.sort(function (a, b) {
    if (a.path === b.path) return 0
    return a.path < b.path ? -1 : 1
  })
  for (let i = 0; i < files.length; i += 1) if (files[i].truncated === true) truncated = true
  return {
    ok: true, mode: mode, ref: ref, context: context === undefined ? 3 : context,
    files: files, totalFiles: files.length, truncated: truncated,
    untrackedSkipped: untrackedSkipped, conflicts: conflicts, readTruncated: readTruncated,
  }
}

async function panelMutate(input, argv, options) {
  const opts = options == null ? {} : options
  const requested = repoFrom(input, null)
  const runner = opts.net === true ? gitNet : git
  /* 面板的变更执行进「命令」页（77-cmdrec.js）：开始先记一笔（运行中），结束补退出码。
     展示串与 result.command 同一个式子 —— gitExe 在处理函数跑之前就定好了（见 80-rpc.js
     的 onRpc），先后一致。 */
  const record = cmdrecBegin(input, opts.desc, gitExe + ' ' + argv.join(' '), requested)
  let result
  try {
    result = await runner(argsFor(input), argv, null, opts.spawn == null ? {} : opts.spawn)
  } catch (error) {
    /* 关作用域：命令抛错（运输层失败）时也要结束这一行，否则后面所有读都会被
       当成「已在变更里」而不记录（见 77-cmdrec.js 的 cmdrecScopeDepth）。 */
    cmdrecFinish(record, null)
    throw error
  }
  cmdrecFinish(record, result.exitCode)
  /* Unconditionally, not only on success: a conflicting cherry-pick, merge or
     revert changes the index and the working tree and then exits non-zero, so
     gating on exitCode === 0 would leave the panel showing the pre-conflict
     state and hide the very banner that gets the user out of it. */
  invalidateRepo(requested !== undefined ? requested : result.cwd)
  /* ── 双侧失效：执行目录 + 生效仓库 ──
     worktree 行上的四个就地动作（切分支 / 撤销提交 / 去变更页提交 / 推送，
     25-worktree.js v1.5）都在**被右键的那个工作区目录**里执行，而面板显示的
     worktree 清单与 refs 是按**生效仓库**路径读缓存（60-reads.js 的缓存键是
     「仓库路径 + 标签」）—— 只失效执行目录那一格的话，切完分支行上的小字、
     推完 ↑ 徽章都还是旧账，读者会以为没生效并重复点。请求里带了 appliedRepo
     且与执行目录不同时一并作废；不带这个字段的既有调用方一个字节不变（它们
     执行目录就是生效仓库，上面那一句已经够了）。 */
  const applied = input != null && isStr(input.appliedRepo) ? input.appliedRepo.trim() : ''
  if (applied.length > 0 && applied !== requested && applied !== result.cwd) invalidateRepo(applied)
  return {
    ok: result.exitCode === 0, repo: result.cwd, stdout: result.stdout,
    stderr: result.stderr, exitCode: result.exitCode, command: result.command,
    /* Says outright that the file sandbox refused the write, so the reader is not
       left reading git's "Permission denied" as a problem with their repository. */
    sandboxDenied: result.sandboxDenied === true,
    /* And the other failure that is not about the repository: no git on this
       machine at all. Every mutating command and `git init` come through here. */
    noGit: gitMissing(result),
  }
}

function panelPaths(input) {
  return input != null && Array.isArray(input.paths) ? input.paths.filter(isStr) : []
}

