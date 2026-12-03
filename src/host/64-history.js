/* ─────────────── the panel's own read, and the graph ─────────────── */

/* ── `git status --porcelain=v2`, and the words for its two letters ──

   The panel's full read is the only caller: the cheap identity read that the
   chip uses asks three questions and never looks at the working tree.
   `STATUS_LABELS` has one reader — `parseStatusV2` puts those words into each
   entry's `label` — so it travels with the parser rather than on its own.
 */
const STATUS_LABELS = {
  M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied',
  T: 'typechange', U: 'unmerged', '.': 'unchanged',
}

function statusLabel(code) {
  return STATUS_LABELS[code] === undefined ? code : STATUS_LABELS[code]
}

function parseStatusV2(stdout) {
  const parsed = {
    branch: null, detached: false, upstream: null, ahead: 0, behind: 0,
    staged: [], unstaged: [], untracked: [], unmerged: [],
  }
  const lines = stdout.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.length === 0) continue
    if (line.charAt(0) === '#') {
      const head = line.slice(2)
      const space = head.indexOf(' ')
      const key = space < 0 ? head : head.slice(0, space)
      const rest = space < 0 ? '' : head.slice(space + 1)
      if (key === 'branch.head') {
        if (rest === '(detached)') parsed.detached = true
        else parsed.branch = rest
      } else if (key === 'branch.upstream') {
        parsed.upstream = rest
      } else if (key === 'branch.ab') {
        const parts = rest.split(' ')
        if (parts.length === 2) {
          parsed.ahead = parseInt(parts[0].slice(1), 10) || 0
          parsed.behind = parseInt(parts[1].slice(1), 10) || 0
        }
      }
      continue
    }
    const marker = line.charAt(0)
    if (marker === '?') { parsed.untracked.push(line.slice(2)); continue }
    if (marker === '!') continue
    if (marker === '1' || marker === '2' || marker === 'u') {
      const fields = line.split(' ')
      const xy = fields[1] === undefined ? '..' : fields[1]
      let path = ''
      if (marker === '1') path = fields.slice(8).join(' ')
      else if (marker === '2') path = fields.slice(9).join(' ').split('\t')[0]
      else path = fields.slice(10).join(' ')
      const entry = { path: path, code: xy, label: statusLabel(xy.charAt(0)) + '/' + statusLabel(xy.charAt(1)) }
      if (marker === 'u') { parsed.unmerged.push(entry); continue }
      if (xy.charAt(0) !== '.') parsed.staged.push(entry)
      if (xy.charAt(1) !== '.') parsed.unstaged.push(entry)
    }
  }
  return parsed
}

function missingPanel(target, reason) {
  return {
    ok: false, repo: target, error: 'not-a-repository', reason: reason,
    stderr: '', exitCode: null, staged: [], unstaged: [], untracked: [], unmerged: [],
  }
}

/* ── 身份读：先试进程内直读（58-gitdata.js），说不清才起那条 shell ──

   这一步要的字段（branch / detached / upstream / ahead / behind / sequencer）直读都能
   给，但 ahead/behind 要 rev-list、上游短名有歧义时要用 git 自己的缩写算法 —— 那些
   情况 gitDataPanelIdentity 会返回 null（它的判据写在 58-gitdata.js 里：只回答与命令
   行逐字段相同的那几种状态），于是下面的老路一个字节都不变。答上来时省掉整条
   panelIdentityCommand（一个沙箱 shell + 里面两三个 git）。 */
async function readPanelIdentity(input, target) {
  const fast = await gitDataPanelIdentity(target, argsAt(input, target))
  if (fast !== null) return fast
  const probe = await probeShell(input, panelIdentityCommand(target))
  const lines = probe.stdout.split('\n')
  const kind = lines.length > 0 ? lines[0] : ''
  if (kind === 'K:file') return missingPanel(target, 'file')
  if (kind !== 'K:dir') return missingPanel(target, 'missing')

  let exitCode = null
  let sequencer = null
  let branch = null
  let upstream = null
  let track = ''
  let noGit = false
  let unsafeOwner = false
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (line === PANEL_NO_GIT) { noGit = true; continue }
    if (line === PANEL_UNSAFE_OWNER) { unsafeOwner = true; continue }
    if (line.indexOf('RC:') === 0) { exitCode = parseInt(line.slice(3), 10); continue }
    if (line.indexOf('S:') === 0) { if (sequencer === null) sequencer = line.slice(2); continue }
    if (line.indexOf('B:') === 0) { branch = line.slice(2); continue }
    /* The upstream and its standing arrive in one line, separated by the same
       \u001f the rest of the Host uses: one for-each-ref answers both. */
    if (line.indexOf('U:') === 0) {
      const fields = line.slice(2).split('\u001f')
      upstream = field(fields, 0)
      track = field(fields, 1)
    }
  }
  /* Before the exit code, which the script never reached: "this machine has no
     git" is not a repository that failed to read, and the reader can act on it. */
  if (noGit) return missingPanel(target, 'no-git')
  /* Before the exit code too, for the same shape of reason: the exit code only
     says the read failed, the marker says why — git refuses this repository's
     owner, the panel already attempted the global safe.directory write and the
     retry, and the reader gets a state of their own with the command that fixes
     it, not "not a repository" (see `safeDirectoryShell`). */
  if (unsafeOwner) return missingPanel(target, 'unsafe-owner')
  if (exitCode !== 0) {
    const failed = missingPanel(target, 'not-a-repo')
    failed.exitCode = exitCode
    failed.stderr = ''
    return failed
  }
  const counts = trackCounts(track)
  return {
    ok: true, repo: target, branch: branch, detached: branch === null,
    upstream: upstream !== null && upstream.length > 0 ? upstream : null,
    ahead: counts.ahead, behind: counts.behind,
    sequencer: sequencer,
    staged: [], unstaged: [], untracked: [], unmerged: [],
    /* Says outright that the working tree was not read, so nothing downstream
       can mistake "no changes" for "not asked". */
    partial: true,
  }
}

async function readPanel(input, target, paths) {
  const asked = paths == null ? [] : paths
  const probe = await probeShell(input, panelCommand(target, asked))
  const lines = probe.stdout.split('\n')
  const kind = lines.length > 0 ? lines[0] : ''
  if (kind === 'K:file') return missingPanel(target, 'file')
  if (kind !== 'K:dir') return missingPanel(target, 'missing')

  let exitCode = null
  let sequencer = null
  let noGit = false
  let unsafeOwner = false
  let needsIdentity = false
  /* true / false / null（没读到）。null 与 false 是两件事，见下面 reply.shallow 那一段。 */
  let shallowAnswer = null
  const body = []
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (line === PANEL_NO_GIT) { noGit = true; continue }
    if (line === PANEL_UNSAFE_OWNER) { unsafeOwner = true; continue }
    if (line === PANEL_NO_IDENT) { needsIdentity = true; continue }
    /* 浅克隆那一问（62-panel.js 的 PANEL_SHALLOW_PREFIX）：它和这次读在**同一条**
       shell 里跑，所以答复从这里拆出来，不能让这一行落进 status 正文
       （parseStatusV2 会把不认识的行原样吞掉，但那不是依赖它的理由）。 */
    if (line.indexOf(PANEL_SHALLOW_PREFIX) === 0) {
      const said = line.slice(PANEL_SHALLOW_PREFIX.length).trim().toLowerCase()
      if (said === 'true') shallowAnswer = true
      else if (said === 'false') shallowAnswer = false
      continue
    }
    if (line.indexOf('RC:') === 0) { exitCode = parseInt(line.slice(3), 10); continue }
    if (line.indexOf('S:') === 0) { if (sequencer === null) sequencer = line.slice(2); continue }
    body.push(line)
  }
  const output = body.join('\n')

  if (noGit) return missingPanel(target, 'no-git')
  /* Before the exit-code branch below, and for the same reason `noGit` comes
     first: the marker says the read failed because git refuses the repository's
     owner — after the panel's own global safe.directory write and the one retry
     already happened — and that is a different page for the reader than either
     "not a repository" or a git error (see `safeDirectoryShell`). */
  if (unsafeOwner) return missingPanel(target, 'unsafe-owner')
  if (exitCode !== 0) {
    const outsideRepo = output.indexOf('not a git repository') >= 0
    const failed = missingPanel(target, outsideRepo ? 'not-a-repo' : 'git-error')
    failed.exitCode = exitCode
    failed.stderr = outsideRepo ? '' : output
    return failed
  }

  const parsed = parseStatusV2(output)
  const untracked = []
  for (let i = 0; i < parsed.untracked.length; i += 1) untracked.push({ path: parsed.untracked[i], code: '??' })
  const reply = {
    ok: true, repo: target, branch: parsed.detached ? null : parsed.branch, detached: parsed.detached,
    upstream: parsed.upstream, ahead: parsed.ahead, behind: parsed.behind,
    sequencer: sequencer,
    staged: parsed.staged, unstaged: parsed.unstaged, untracked: untracked, unmerged: parsed.unmerged,
    /* Always a boolean, never left out and never `undefined`: the bridge validates
       every field of a reply for "can this become lossless JSON", and a key whose
       value is `undefined` rejects the *whole* reply — the client would get an
       error instead of a snapshot. (Found live, not in a suite: the suites call
       these handlers directly, with no validation in between.) */
    needsIdentity: needsIdentity === true,
  }
  /* ── 这是不是一个浅克隆（shallow）──

     顶栏 ⇣ 的右键菜单里有「取全量历史」（git fetch --unshallow）和「浅取近 N 条」
     （git fetch --depth=N）：完整克隆上跑 --unshallow，git 自己就以「--unshallow
     on a complete repository does not make sense」收场，所以那两项该不该置灰，
     客户端必须先知道这件事。

     它由 panelCommand 的同一条脚本答（62-panel.js 的 PANEL_SHALLOW_PREFIX，
     `$gd` 守卫内），**不是这里另起一次 spawn** —— 整树读一次只起一个 shell 是这
     套读的既有形状，gp34a / gp84 都把它写成了断言；为一个布尔值多开一条通道，
     等于让每次轮询多付一次（远端就是一次往返）。

     读不出来（老 git、非仓库、命令失败）时**不写这个键**：读不出来和「不是浅克隆」
     是两件事，把不知道说成 false 会让菜单把两项置灰在一个其实该能点的仓库上。
     客户端见到 undefined 就保持旧值。 */
  if (shallowAnswer !== null) reply.shallow = shallowAnswer
  /* A pathspec answer is about those paths and nothing else. It says so, and it
     names them, so the client can fold it into the snapshot it already has
     instead of mistaking it for the whole working tree. The whole-tree answer
     carries neither key — the same convention the identity read uses. */
  if (asked.length > 0) {
    reply.partial = true
    reply.paths = asked
  }
  return reply
}

async function panelSnapshot(input) {
  const target = repoFrom(input, null)
  if (target === undefined) return missingPanel(null, 'no-path')
  /* Two tags, never one: a cheap answer cached under the full read's name would
     hand an empty working tree to the changes tab. */
  if (input != null && input.quick === true) {
    return await cached(target, 'panel-ident', function () { return readPanelIdentity(input, target) })
  }
  const paths = readPaths(input)
  if (paths.length > 0) {
    /* A partial answer is cached under the question it answered: same paths, same
       tag. Any mutation drops it with the rest of this repository's entries. */
    return await cached(target, 'panel|' + paths.join('\u0001'), function () { return readPanel(input, target, paths) })
  }
  return await cached(target, 'panel', function () { return readPanel(input, target, []) })
}

/* ── the commit-record format, written once ──

   Both reads below — the message search and the hash-prefix read — hand the
   answer to the same parser, so they have to print the same shape. Field order
   (0–8): hash short name email date subject refs parents body; `%b` is last so
   the 0–7 indexes 66-refs.js already reuses do not move. */
const LOG_RECORD_FORMAT = '--pretty=format:%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%D%x1f%P%x1f%b%x1e'

/* ── 搜索框也认提交 ID 前缀 ──

   `--grep` 只翻提交信息（subject 与 body），提交 ID 一个字节都不看 —— 读者把
   历史页看到的短 hash（`c89bb9d`）或完整的 40 位贴进搜索框，得到的是空列表。
   所以当搜索词本身长得像一个 hash 前缀时，消息匹配之外再按对象名匹配一次：

     · 4 位起才当 hash：`--disambiguate` 在多数仓库里对 1–3 位会命中一大片对象，
       而这么短的词更像是在搜版本号 / 缩写；
     · `.*` 正则模式不参与（读者明确在写正则，不该把一个纯 hex 的 pattern 当成
       两个意思）；`Cc` 不参与（十六进制大小写等价）；
     · 只有真的像 hex 才多跑那几条 git 命令，普通消息搜索一个字节都不变。 */
const HASH_SEARCH_RE = /^[0-9a-f]{4,40}$/i
const OBJECT_ID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i

function hashSearchOf(search, regex) {
  if (regex === true || search.length < 4) return ''
  return HASH_SEARCH_RE.test(search) ? search.toLowerCase() : ''
}

/* ── 按 hash 前缀读提交记录 ──

   四条约束都来自「它必须和消息搜索是同一份历史」：范围可达到（`--all` 时任一
   ref 可达，否则必须是那个 ref 的祖先）、author/since/until/path 同一套过滤、
   同一种记录格式。任何一步失败都回空数组 —— 消息匹配已经在调用方手里，不能因为
   多出来的这条 hash 通道把整次读取打挂。 */
async function hashCommitRecords(args, prefix, ref, allRefs, filters) {
  /* 没有对象以这个前缀开头时 `--disambiguate` 退出码 0、输出为空：查不到不是错误。 */
  const found = await git(args, ['rev-parse', '--disambiguate=' + prefix], null, {})
  if (found.exitCode !== 0) return []
  const lines = found.stdout.split('\n')
  const objects = []
  for (let i = 0; i < lines.length; i += 1) {
    const one = lines[i].trim()
    if (one.length > 0 && OBJECT_ID_RE.test(one)) objects.push(one.toLowerCase())
  }
  if (objects.length === 0) return []
  /* 4 位前缀同样会撞上 blob / tree，`git log` 不该看到它们。一次
     `cat-file --batch-check` 回答整张候选表（stdin 里一行一个对象名）。 */
  const typed = await git(args, ['cat-file', '--batch-check'], null, { stdin: objects.join('\n') + '\n' })
  if (typed.exitCode !== 0) return []
  const typedRows = typed.stdout.split('\n')
  const candidates = []
  for (let i = 0; i < typedRows.length; i += 1) {
    const parts = typedRows[i].trim().split(' ')
    if (parts.length >= 2 && parts[1] === 'commit' && OBJECT_ID_RE.test(parts[0])) {
      candidates.push(parts[0].toLowerCase())
    }
  }
  if (candidates.length === 0) return []

  /* ── 只留当前历史范围里可达的那个 ──
     `rev-list <cand> --not <scope>` 为空 ⇔ cand 的祖先全在 scope 里 ⇔ cand 是
     scope 的祖先（cand 自己也在自己的祖先里）。悬空提交、别的分支上的提交因此
     都不会出现在「当前分支」的历史里；`--all` 时只要被任意 ref 可达就算。 */
  const reachable = []
  for (let i = 0; i < candidates.length; i += 1) {
    const walked = ['rev-list', candidates[i], '--not']
    if (allRefs) walked.push('--all')
    else walked.push(ref)
    const reach = await git(args, walked, null, {})
    if (reach.exitCode !== 0) continue
    if (reach.stdout.trim().length === 0) reachable.push(candidates[i])
  }
  if (reachable.length === 0) return []

  /* ── author / since / until / path 也得自己套 ──
     `git log --no-walk` 只负责「把这些提交列出来」：pathspec 不参与选提交，日期
     上下限同样不参与（实测 `git log --no-walk --since=<比它新> <hash>` 照样列出来）。
     于是把每个候选当成一次只含它自己的走查：`rev-list -1 <cand> --not <cand>^@`
     里除了 cand 没有别的提交，author / 日期 / path 的过滤就是 `git log <ref> -- <path>`
     那一套（含 merge 的 TREESAME 规则）；输出等于 cand 才算通过。没有筛选参数时
     这一趟整个省掉。 */
  const hasFilter =
    filters.author.length > 0 || filters.since.length > 0
    || filters.until.length > 0 || filters.path.length > 0
  let matching = reachable
  if (hasFilter) {
    matching = []
    for (let i = 0; i < reachable.length; i += 1) {
      const passArgv = ['rev-list', '-1']
      if (filters.author.length > 0) passArgv.push('--author=' + filters.author)
      if (filters.since.length > 0) passArgv.push('--since=' + filters.since)
      if (filters.until.length > 0) passArgv.push('--until=' + filters.until)
      passArgv.push(reachable[i])
      passArgv.push('--not')
      /* 根提交展开为空，git 接受末尾这个光秃秃的 `--not`（行为同「没有要排除的」）。 */
      passArgv.push(reachable[i] + '^@')
      if (filters.path.length > 0) {
        passArgv.push('--')
        passArgv.push(filters.path)
      }
      const pass = await git(args, passArgv, null, {})
      if (pass.exitCode !== 0) continue
      if (pass.stdout.trim().toLowerCase() === reachable[i]) matching.push(reachable[i])
    }
  }
  if (matching.length === 0) return []

  /* 记录本身：同一份格式、同一个 --date-order。筛选条件已经在上一步过掉了。 */
  const readArgv = ['-c', 'core.quotePath=false', 'log', '--no-walk', '--date-order', LOG_RECORD_FORMAT]
  for (let i = 0; i < matching.length; i += 1) readArgv.push(matching[i])
  const read = await git(args, readArgv, null, {})
  if (read.exitCode !== 0) return []
  return parseCommitRecords(read.stdout)
}

async function readGraph(input, repo) {
  const args = argsFor(input)
  const requested = input != null && typeof input.maxCount === 'number' && input.maxCount > 0 ? Math.floor(input.maxCount) : 200
  const maxCount = requested > 20000 ? 20000 : requested

  const head = await git(args, ['-c', 'core.quotePath=false', 'symbolic-ref', '--quiet', '--short', 'HEAD'], null, {})
  const currentBranch = head.exitCode === 0 ? head.stdout.trim() : null
  const allRefs = input != null && input.allRefs === true
  const asked = input != null && isStr(input.ref) && input.ref.trim().length > 0 ? input.ref.trim() : null
  const ref = asked !== null ? asked : (currentBranch !== null && currentBranch.length > 0 ? currentBranch : 'HEAD')

  const search = input != null && isStr(input.search) ? input.search.trim() : ''
  const author = input != null && isStr(input.author) ? input.author.trim() : ''
  const since = input != null && isStr(input.since) ? input.since.trim() : ''
  const until = input != null && isStr(input.until) ? input.until.trim() : ''
  const path = input != null && isStr(input.path) ? input.path.trim() : ''

  /* The two switches the log's search box carries, both off by default so the
     plain search is unchanged: `regex` hands the text to extended regexp
     instead of matching it literally, and `caseSensitive` drops git's `-i`. */
  const regex = input != null && input.regex === true
  const caseSensitive = input != null && input.caseSensitive === true

  /* One commit more than asked for: the extra row is not returned, it is how
     "there is more history" is answered without a second read. */
  /* 字段序（0–8）：hash short 作者名/邮箱/日期 subject refs parents body ——
     %b 追加为最后一个字段，0–7 的下标一个不动（66-refs.js 的推送预览复用同一个
     解析器，多出的字段它用不到，也不受影响）。body 是显示数据不是筛选参数：
     客户端「行：」选择器切行数时直接用它重画，零重读 —— 所以它无条件随图返回，
     不加开关。%b 里的换行就是行本身；尾换行由解析器剥（50-graph.js，与
     79d-expose.js 对 %b 的既有处理同一款），body 中再出现 \x1f 至多截短 body
     自己 —— 79d 把 %b 放在中间字段都接受这个风险，这里放在末位只会更保守。 */
  const argv = ['-c', 'core.quotePath=false', 'log', '--max-count=' + String(maxCount + 1), '--date-order',
    LOG_RECORD_FORMAT]
  if ((search.length > 0 && regex !== true) || author.length > 0) argv.push('--fixed-strings')
  if (search.length > 0) {
    argv.push('--grep=' + search)
    if (regex === true) argv.push('--extended-regexp')
    if (caseSensitive !== true) argv.push('-i')
  }
  if (author.length > 0) argv.push('--author=' + author)
  if (since.length > 0) argv.push('--since=' + since)
  if (until.length > 0) argv.push('--until=' + until)
  if (allRefs) argv.push('--all')
  else argv.push(ref)
  if (path.length > 0) { argv.push('--'); argv.push(path) }

  const logged = await git(args, argv, null, {})
  if (logged.exitCode !== 0) {
    /* ── 一个提交都还没有的仓库 ──
       `git log <branch>` 在这里必然失败（那个 ref 还不存在），但那不是「读不动这个
       仓库」：它是这个仓库的第一个状态，历史就是空的。判据是两句 git 自己的问话，
       都不认措辞：`rev-parse --git-dir` 能答上来 = 这确实是个仓库（在仓库外它退出
       128），而 `--verify HEAD` 答不上来 = HEAD 还没指向任何提交。

       注意别拿 `repoHere` 来判：它返回的是一段 shell 文本（给脚本拼命令用的），在
       JS 里永远为真 —— 第一版就是这么写的，负对照立刻把它抓出来了。 */
    const verifyHead = await git(args, ['rev-parse', '-q', '--verify', 'HEAD'], null, {})
    if (verifyHead.exitCode !== 0) {
      const gitDir = await git(args, ['rev-parse', '--git-dir'], null, {})
      if (gitDir.exitCode === 0) {
        return {
          ok: true, repo: logged.cwd, currentBranch: currentBranch, ref: ref, allRefs: allRefs,
          unborn: true, hasMore: false, maxCount: maxCount, commits: [], rows: [], lanes: 1,
        }
      }
    }
    return { ok: false, repo: repo === undefined ? null : repo, error: 'not-a-repository', stderr: logged.stderr, noGit: gitMissing(logged), currentBranch: currentBranch, ref: ref, commits: [], rows: [], lanes: 1 }
  }
  const parsed = parseCommitRecords(logged.stdout)
  /* ── 消息匹配之外，再按提交 ID 前缀匹配一次 ──
     搜索词像 hash 时（4–40 位十六进制、且没开 `.*`），把 hash 命中的提交并进
     消息命中的那批：按完整 hash 去重，再按作者时间（记录里的 `aI`）倒序重排 ——
     两批各自是顺序好的，合起来只有这一个顺序是两方都认的。maxCount 与 hasMore
     在合并之后才算，否则 hash 命中的那几条会被消息那批的页边界挤掉。 */
  const hashPrefix = hashSearchOf(search, regex)
  let matched = parsed
  if (hashPrefix.length > 0) {
    let byHash = []
    try {
      byHash = await hashCommitRecords(args, hashPrefix, ref, allRefs, {
        author: author, since: since, until: until, path: path,
      })
    } catch (error) {
      /* 多出来的这条通道失败，不等于这次读取失败：消息匹配照旧是答案。 */
      console.error('dsh-git-idea: hash search failed; showing message matches only', String(error))
      byHash = []
    }
    if (byHash.length > 0) {
      const seen = {}
      const merged = []
      for (let i = 0; i < parsed.length; i += 1) {
        seen[parsed[i].hash] = true
        merged.push(parsed[i])
      }
      for (let i = 0; i < byHash.length; i += 1) {
        if (seen[byHash[i].hash] === true) continue
        seen[byHash[i].hash] = true
        merged.push(byHash[i])
      }
      merged.sort(function (a, b) {
        const left = Date.parse(a.date)
        const right = Date.parse(b.date)
        const lt = isNaN(left) ? 0 : left
        const rt = isNaN(right) ? 0 : right
        if (lt !== rt) return rt - lt
        /* 同一秒的提交（脚本里连着造的那几条）也要有确定次序，否则同一份输入
           两次读取的图可能不一样。 */
        return a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0
      })
      matched = merged
    }
  }
  const hasMore = matched.length > maxCount
  const commits = hasMore ? matched.slice(0, maxCount) : matched
  /* ── a filtered list is laid out on the history it was filtered out of ──

     Anything that *hides* commits — the search box, an author, a date range, a
     path — leaves the plain layout with parents it cannot see, and the lanes it
     books for them are never claimed (see layoutVisible). So the plain
     hash+parents history is read for the span those matches cover: everything
     above the oldest match, plus the oldest itself (its parents came with the
     filtered read). `--not <oldest>` is exactly that span, and it is what keeps
     this read proportional to the answer instead of to the repository.

     The scope is the same as the filtered read's — `--all` or the one ref — and
     deliberately carries none of the hiding flags: this is the history, not the
     answer. `DAG_MAX` bounds the walk for a search that matches rarely; past it
     an edge simply leaves the page, which is what the unfiltered graph does at
     the end of a page too. */
  const hiding = search.length > 0 || author.length > 0 || since.length > 0 || until.length > 0 || path.length > 0
  let layout = layoutGraph(commits, 14)
  if (hiding && commits.length > 0) {
    const oldest = commits[commits.length - 1].hash
    const dagArgv = ['-c', 'core.quotePath=false', 'log', '--date-order', '--max-count=' + String(DAG_MAX),
      '--pretty=format:%H %P']
    if (allRefs) dagArgv.push('--all')
    else dagArgv.push(ref)
    dagArgv.push('--not')
    dagArgv.push(oldest)
    const dagged = await git(args, dagArgv, null, {})
    if (dagged.exitCode === 0) {
      const full = parseDag(dagged.stdout)
      const last = commits[commits.length - 1]
      full.push({ hash: last.hash, parents: last.parents })
      layout = layoutVisible(full, commits, 14)
    }
  }
  return {
    ok: true, repo: logged.cwd, currentBranch: currentBranch, ref: ref, allRefs: allRefs,
    commits: commits, rows: layout.rows, lanes: layout.lanes, hasMore: hasMore, maxCount: maxCount,
  }
}

function graphTag(input) {
  const part = function (value) { return value != null && isStr(value) ? value : '' }
  return 'graph|' + [
    input != null && input.allRefs === true ? '1' : '0',
    part(input != null ? input.ref : null),
    part(input != null ? input.search : null),
    input != null && input.regex === true ? 're' : '',
    input != null && input.caseSensitive === true ? 'cs' : '',
    part(input != null ? input.author : null),
    part(input != null ? input.since : null),
    part(input != null ? input.until : null),
    part(input != null ? input.path : null),
    input != null && typeof input.maxCount === 'number' ? String(input.maxCount) : '',
  ].join('\u0001')
}

async function graphSnapshot(input) {
  const repo = repoFrom(input, null)
  if (repo === undefined) return await readGraph(input, undefined)
  return await cached(repo, graphTag(input), function () { return readGraph(input, repo) })
}

