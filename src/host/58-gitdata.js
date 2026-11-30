/* ─────────────── 读少量 git 元数据：进程内直读（可换实现的抽象层） ───────────────

   设计目标（用户 2026-11 的要求）：把「读少量 git 元数据」从「每次起一个 git 子进程」
   换成「宿主进程内直接读」，并做成**可替换的抽象层** —— 以后换实现（isomorphic-git /
   nodegit / gix / 自写解析）时，调用方（80-rpc.js 的 git/watch、79-live-watch.js 的
   整轮轮询、66-refs.js 的 readRefs、64-history.js 的身份读）一行都不用改。

   接口只返回**纯数据**，绝不泄漏任何 git 库的类型：

     gitDataSignature(target, args)   → string | null
        与 62-panel.js 的 watchCommand(target, false, []) 输出**逐字节一致**的签名；
        null = 本实现不支持这个仓库（调用方回退命令行，行为不变）。
     gitDataRefs(target, args)        → { current, local, remote } | null
        current: string[]（短名）；local: [{full, name, upstream, ahead, behind, at}]；
        remote: [{name, refs:[{segments, data}]}]（含配置里声明、还没 fetch 的远端）。
     gitDataHead(target, args)        → { branch, oid, detached } | null
        branch: string|null（游离 HEAD 为 null；还没提交的分支也给名字）；oid: 完整 sha 或 null。
     gitDataConfig(target, key, args) → string | null
        只读**这个仓库本地** .git/config 的键（如 'branch.main.remote'）。全局配置不在
        这里：全局那份要 git 自己的合并与 include 语义，读不全会把错答案说成答案。
     gitDataPanelIdentity(target, args) → 身份读答复 | null
        64-history.js 的 readPanelIdentity 的直读版（见那个函数上的说明）。

   args 是可选的第二个参数（沙箱用的 { repo, sessionId }）—— 规格里的单参调用照样成立。

   ── 三层实现，每层都能回退 ──
   1. 注入的 pkgGit（src/pkg/host-pre.js 里 require('isomorphic-git') 后注入，只暴露
      currentBranch / resolveRef / listBranches / getConfig 四个读小文件的方法）。
      实测（另一个子代理）：readCommit/readBlob/log/statusMatrix 会把整个 pack 读进
      内存做全量 SHA-1 校验 —— 276MB 的 pack 上单次 readBlob 400ms（读 65 字节也一样）。
      所以这里**只用**这四个读引用/配置的小文件 API，也不开共享 cache。
   2. 纯 fs 实现（签名不需要任何包：stat .git/index、读 HEAD、读 refs/ + packed-refs）。
      包不在时全靠这一层 —— 本文件的能力都能只用 fs 做完，包只让个别读法少写几行。
   3. 现有命令行实现（62-panel.js / 10-shell.js 原样保留）。任何一层说不清就返回 null，
      调用方走第 3 层。

   ── 为什么每一处都留回退 ──
   直读绕过了会话沙箱（沙箱围的是子进程，围不住 Host 自己的 readFile）。所以：
   · 沙箱门控：只读会话、以及仓库不在 workspace-write 的可写根内，一律返回 null 走
     命令行 —— 让这条路永远是命令行那条路的子集，不多开一扇门。
   · 属主门控：仓库目录或它的 .git 属于别的用户时，git 自己会因 dubious ownership 拒读
     （gp48 那条 safe.directory 自愈路径）；直读不许替 git 把这道门打开 —— 属主不符同样
     返回 null 走命令行，让识别与自愈照旧发生（见 gitDataGate 里的两处 stat）。
   · 熔断：直读抛错记一次 console.error，本进程内该仓库 5 分钟不再尝试。
   · 远端 ssh:// 一律走命令行：本地进程读不到远端文件系统（11-remote.js 的边界）。
   · 绝不写 .git/index（和所有读操作同一条规矩：只 stat、只 readFile）。
   · bridge 版（dist/host.js 是 new Function 的函数体）没有 import，fsp 不存在 ——
     typeof 守卫在这里就是判定本身，整层安静旁路。 */

/* 熔断时长：一次异常之后，本进程内这个仓库 5 分钟走命令行。 */
const GITDATA_BREAKER_MS = 5 * 60 * 1000
/* 「这台机器上有 git 吗」的缓存时长：只服务身份读的前置判定，不做正确性依赖。 */
const GITDATA_GIT_PROBE_MS = 30 * 1000
/* 不是仓库时 watchCommand 的输出（实测：`.git` 缺失 / `.git` 是空目录 / `.git` 是坏
   gitdir 文件三种情况下 `$(...)` 全空、`R:` 后面是一个空格）。逐字节照抄，见 test/gp102。 */
const GITDATA_EMPTY_SIGNATURE = 'F:\nH:\nI:\nR: \nP:\n'
/* 一个 ref 文件里合法的两种内容：完整对象名（sha1 40 / sha256 64）或一条符号引用。 */
const GITDATA_OID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const GITDATA_SYMREF_RE = /^ref: (.+)$/
/* 只有这两棵子树进签名（= for-each-ref 的两个前缀参数）。 */
const GITDATA_REF_PREFIXES = ['refs/heads', 'refs/remotes']
/* X_OK：POSIX 上是 1，Node 的 fs.constants.X_OK 也是 1。写常量是为了不依赖
   fs/promises 对 constants 的导出形状（各版本略有差异）。 */
const GITDATA_X_OK = 1

/* 直读的熔断表：仓库绝对路径 → 到期时间戳。 */
const gitDataBreakers = new Map()
/* 「git 在不在 PATH 上」的上一次答案（身份读前的廉价前置判定）：时刻、结论，以及那次
   探的是哪一份 PATH —— PATH 变了（部署换了环境、测试换了 PATH）就当场重探，不拿旧答案
   说这台机器的事。 */
let gitDataGitProbeAt = 0
let gitDataGitProbeOk = false
let gitDataGitProbePath = null

/* ── 宿主进程里能不能直接读文件 ──

   只有包版前奏（src/pkg/host-pre.js）import 了 fs/promises；bridge 版的函数体里没有
   任何 import，`fsp` 这个名字根本不存在。typeof 守卫是这里唯一的判定 —— 与
   79-live-watch.js 的 liveHub 同一个模式。 */
function gitDataFs() {
  return typeof fsp === 'undefined' || fsp == null ? null : fsp
}

/* 注入的包（可选）。文件头那段说了为什么只认这四个方法。 */
function gitDataPkg() {
  if (typeof pkgGit === 'undefined' || pkgGit == null) return null
  if (typeof pkgGit.resolveRef !== 'function') return null
  return pkgGit
}

/* ── 开关（同步读已生效的配置） ──

   70-config.js 的 configCache 是「已经归一化并 apply 过」的那一份，而且 onRpc 的包装层
   在每个 handler 之前都先 await 过一次 readConfigFile()（80-rpc.js），所以这里读到的
   就是这次请求用的配置。还没读出来（进程刚起）按默认 auto —— 默认值本身等于老行为加
   一层兜底，读不到配置不该把直读关掉。 */
function gitDataModeOf() {
  const config = typeof configCache === 'undefined' ? null : configCache
  const raw = config != null && isStr(config.gitDataMode) ? config.gitDataMode : 'auto'
  return raw === 'cli' || raw === 'js' ? raw : 'auto'
}

/* ── 纯字符串的路径工具 ──

   不用 node:path：bridge 版没有 import，包版的 path 借给函数体只是一份偶然的便利，而
   这一层要的只有三件（拼、去尾斜杠、塌掉 . 与 ..）。绝对路径一律 POSIX 拼法：Windows
   盘符路径不在这一层开（那仍是第 3 层命令行的事，行为与今天一致）。 */
function gitDataIsAbs(target) {
  return isStr(target) && target.length > 1 && target.charAt(0) === '/'
}

function gitDataTrimSlashes(value) {
  let out = String(value)
  while (out.length > 1 && out.charAt(out.length - 1) === '/') out = out.slice(0, -1)
  return out
}

function gitDataJoin(dir, name) {
  const left = gitDataTrimSlashes(dir)
  if (left.length === 0) return String(name)
  return left === '/' ? '/' + name : left + '/' + name
}

/* `.` / `..` / 空段的规范化：commondir 文件里写的是 `../..` 这种相对拼法，得按 gitdir 解开。 */
function gitDataNormalize(value) {
  const source = String(value)
  const absolute = source.charAt(0) === '/'
  const parts = source.split('/')
  const stack = []
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    if (part.length === 0 || part === '.') continue
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop()
      else if (absolute !== true) stack.push('..')
      continue
    }
    stack.push(part)
  }
  const joined = stack.join('/')
  if (absolute) return '/' + joined
  return joined.length === 0 ? '.' : joined
}

function gitDataResolve(dir, value) {
  if (String(value).charAt(0) === '/') return gitDataNormalize(value)
  return gitDataNormalize(gitDataJoin(dir, value))
}

/* target 是否落在 root 里面（前缀比较 + 路径边界）。root 不是绝对路径就当不成立。 */
function gitDataInside(target, root) {
  if (!gitDataIsAbs(root)) return false
  const base = gitDataTrimSlashes(root)
  const path = gitDataTrimSlashes(target)
  if (path === base) return true
  return path.indexOf(base === '/' ? '/' : base + '/') === 0
}

/* ── 沙箱门控：直读不许比命令行那扇门更宽 ──

   复用 10-shell.js 的 sandboxFor()：会话的 mode 与 cwd 就是读者的命令会跑在什么底下。
   · danger-full-access  → 直读（没有围栏可绕）
   · read-only           → 命令行（只读会话一律走命令那条路）
   · workspace-write     → 只有落在可写根（workspaceRoot 或 /tmp）里的仓库才直读，
                           其余回命令行（路径不在允许根内）
   没有 sandboxPolicy 服务的部署（bridge 单测、极简 profile）里，命令本身也不受任何
   围栏约束，直读没有多绕一道，照常可用。 */
async function gitDataSandboxAllows(target, args) {
  const policy = ctx.get('sandboxPolicy')
  if (policy === undefined) return true
  let resolved = sandboxFor(args, null)
  if (resolved == null) {
    /* 没有会话（整轮签名轮询）时命令跑在**部署默认**策略下，直读按同一份判定。 */
    try {
      resolved = policy.resolve({})
    } catch (error) {
      console.error('dsh-git-idea: [gitdata][sandbox-unresolved] repo=' + String(target) + ' (仓库) —— 解析不到沙箱策略，回退命令行', String(error))
      return false
    }
  }
  if (resolved == null || !isStr(resolved.mode)) return false
  if (resolved.mode === 'danger-full-access') return true
  if (resolved.mode === 'read-only') return false
  if (resolved.mode !== 'workspace-write') return false
  const root = isStr(resolved.workspaceRoot) ? resolved.workspaceRoot : ''
  return gitDataInside(target, root) || gitDataInside(target, '/tmp')
}

/* ── 熔断 ── */
function gitDataBroken(repo) {
  const until = gitDataBreakers.get(repo)
  if (until === undefined) return false
  if (until > Date.now()) return true
  gitDataBreakers.delete(repo)
  return false
}

function gitDataTrip(repo, feature, error) {
  gitDataBreakers.set(repo, Date.now() + GITDATA_BREAKER_MS)
  console.error(
    'dsh-git-idea: [gitdata][fell-back] feature=' + String(feature) + ' (功能名)'
    + ' repo=' + String(repo) + ' (仓库路径)'
    + ' reason=' + String(error != null && error.message !== undefined ? error.message : error) + ' (异常)'
    + ' until=' + new Date(Date.now() + GITDATA_BREAKER_MS).toISOString() + ' (熔断到期)'
    + ' —— 本进程内 5 分钟改走命令行')
}

/* ── 每一层共用的门 ──

   返回 fsp（可以直接读）或 null（该走命令行）。feature 只用于日志与熔断定位。 */
async function gitDataGate(feature, repo, args) {
  if (!isStr(repo) || !gitDataIsAbs(repo)) return null
  const fs = gitDataFs()
  if (fs === null) return null
  if (gitDataModeOf() === 'cli') return null
  /* ssh:// 工作区一律命令行：本地进程看不到远端的 .git（11-remote.js 的边界）。 */
  if (remotePartsOf(repo) !== undefined) return null
  if (gitDataBroken(repo)) return null
  if ((await gitDataSandboxAllows(repo, args)) !== true) return null
  /* 属主门（dubious ownership）：命令行在那扇门后面会被 git 拒读并走 gp48 的自愈，直读
     必须先站在同一道门前面。代价是两次 stat（target 与 target/.git，worktree 时后者是
     普通文件，stat 它的 uid 就够，不读它）—— 与签名那一路的读法同量级。 */
  if ((await gitDataOwnerSafe(fs, repo)) !== true) return null
  return fs
}

/* 直读调用包一层：异常只在这里落地（记一次 + 熔断 5 分钟）。正常路径一个 try 都不加。
   门也在这层 try 里面：属主那一步要 stat 两条路径，路径本身坏掉（ENAMETOOLONG 之类）与
   读 .git 抛错是同一类事 —— 一次 [gitdata][fell-back] + 本进程内 5 分钟走命令行，语义与
   改造前一致（改造前门里只有不会抛的判定，异常全落在下面的 run 上）。 */
async function gitDataRun(feature, repo, args, run) {
  try {
    const fs = await gitDataGate(feature, repo, args)
    if (fs === null) return null
    return await run(fs)
  } catch (error) {
    gitDataTrip(repo, feature, error)
    return null
  }
}

/* ── fs 小工具 ──

   ENOENT 是「没有那个文件」这个答案本身，不是错误。EACCES / EPERM / ENOTDIR / EISDIR
   同理归成「读不到」：它们说的是这条直读不成立，由调用方回退命令行 —— 那正是
   「读不动就看命令行怎么说」的意思。 */
function gitDataFsMissing(error) {
  if (error == null) return false
  const code = error.code
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR' || code === 'EACCES' || code === 'EPERM'
}

async function gitDataReadText(fs, file) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if (gitDataFsMissing(error)) return null
    throw error
  }
}

/* `st()` 的直读版：`stat -c '%Y:%s'` 是「mtime 秒:字节数」。用 bigint 统计量，免得
   mtimeMs 的浮点在纳秒边界上四舍五入到下一秒（那会让签名自己抖）。 */
async function gitDataStatLine(fs, file) {
  const stats = await gitDataStatBig(fs, file)
  if (stats === null) return ''
  return String(stats.mtimeNs / 1000000000n) + ':' + String(stats.size)
}

async function gitDataStatBig(fs, file) {
  try {
    return await fs.stat(file, { bigint: true })
  } catch (error) {
    if (gitDataFsMissing(error)) return null
    throw error
  }
}

/* ── .git 在哪：目录、gitdir 文件（worktree / 子模块），还是不存在 ──

   三种答案：
   · { kind:'none' }                     target/.git 不存在 → 命令行那边同样是空签名
   · { kind:'dir', dir, common }          dir 是 gitdir 绝对路径；common 是共享目录
                                         （worktree 的 commondir，没有就是 dir）
   · { kind:'unsupported', why }         有 .git 但这条直读说不清（半坏、读不动）→ 命令行 */
async function gitDataLocate(fs, target) {
  const dotGit = gitDataJoin(target, '.git')
  const stats = await gitDataStatBig(fs, dotGit)
  if (stats === null) return { kind: 'none' }
  let dir = null
  if (stats.isDirectory() === true) {
    dir = gitDataJoin(target, '.git')
  } else if (stats.isFile() === true) {
    /* worktree / 子模块：`.git` 是一行 `gitdir: <路径>`（相对拼法按工作目录解开）。 */
    const link = await gitDataReadText(fs, dotGit)
    if (link === null) return { kind: 'unsupported', why: 'dotgit-unreadable' }
    const match = /^gitdir: (.+)$/.exec(link.split('\n')[0])
    if (match === null) return { kind: 'unsupported', why: 'dotgit-link' }
    dir = gitDataResolve(target, match[1].trim())
  } else {
    return { kind: 'unsupported', why: 'dotgit-kind' }
  }
  /* `git rev-parse --absolute-git-dir` 对「没有 HEAD / objects / refs 的目录」是失败的，
     那时 `$gd` 是空、签名是空签名。这条不自己判，交给命令行 —— 半坏的 .git 属于
     「命令行能说清、直读说不清」的那一类。 */
  if ((await gitDataReadText(fs, gitDataJoin(dir, 'HEAD'))) === null) return { kind: 'unsupported', why: 'head-missing' }
  /* worktree 的 refs / objects / packed-refs 在 commondir 指的那份共享目录里。 */
  const commonFile = await gitDataReadText(fs, gitDataJoin(dir, 'commondir'))
  let common = dir
  if (commonFile !== null) {
    const line = commonFile.split('\n')[0].trim()
    if (line.length === 0) return { kind: 'unsupported', why: 'commondir-empty' }
    common = gitDataResolve(dir, line)
  }
  const objects = await gitDataStatBig(fs, gitDataJoin(common, 'objects'))
  const refs = await gitDataStatBig(fs, gitDataJoin(common, 'refs'))
  if (objects === null || objects.isDirectory() !== true) return { kind: 'unsupported', why: 'objects-missing' }
  if (refs === null || refs.isDirectory() !== true) return { kind: 'unsupported', why: 'refs-missing' }
  /* reftable（git 2.45+ 的 refStorage=reftable）把引用放在 reftable/ 里，packed-refs 与
     refs/ 都不是真相 —— 这一层没有它的解析器，直接回命令行。 */
  const reftableA = await gitDataStatBig(fs, gitDataJoin(dir, 'reftable'))
  const reftableB = common === dir ? null : await gitDataStatBig(fs, gitDataJoin(common, 'reftable'))
  if (reftableA !== null || reftableB !== null) return { kind: 'unsupported', why: 'reftable' }
  return { kind: 'dir', dir: dir, common: common }
}

/* ── 引用名合法性（与 git 的判定同向，宁可回退也不多说一个名字） ──
   合法的分支名可以带 UTF-8，所以只拦 git 自己一定拒绝的那些形状。 */
function gitDataRefNameOk(name) {
  if (name.length === 0) return false
  if (name.indexOf('..') >= 0 || name.indexOf('@{') >= 0) return false
  const last = name.charAt(name.length - 1)
  if (last === '.' || last === '/') return false
  if (/[\u0000-\u0020\u007f~^:?*[\\]/.test(name)) return false
  const parts = name.split('/')
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    if (part.length === 0) return false
    if (part.charAt(0) === '.') return false
  }
  return true
}

/* ── 引用表：for-each-ref refs/heads refs/remotes 的直读版 ──

   返回 { refs: Map, rows: [{name, oid}] } 或 null。rows 只含两棵前缀下的引用，按 refname
   的**字节序**（= git 的 strcmp 序；JS 的字符串比较是 UTF-16 code unit 序，碰到星平面
   字符会分叉，所以过一遍 utf8）。
   · packed-refs 打底、loose 覆盖（git 的同一套优先级）
   · 符号引用（refs/remotes/origin/HEAD 这类）解析到目标的对象名；目标不存在就整条跳过
     （实测：git for-each-ref 对「指向不存在引用的符号引用」是跳过且 rc=0）
   · *.lock 跳过（git 的 ref 迭代不认它们）；内容既不是 sha 也不是 `ref: ` 的文件、
     以及名字不合法的文件 —— 一律回命令行（这一层不猜） */
async function gitDataRefTable(fs, located) {
  const refs = new Map()
  const packed = await gitDataReadText(fs, gitDataJoin(located.common, 'packed-refs'))
  if (packed !== null) {
    const lines = packed.split('\n')
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (line.length === 0 || line.charAt(0) === '#') continue
      /* `^<sha>` 是 annotated tag 的剥离行，for-each-ref 的 %(objectname) 不用它。 */
      if (line.charAt(0) === '^') continue
      const cut = line.indexOf(' ')
      if (cut <= 0) return null
      const oid = line.slice(0, cut)
      const name = line.slice(cut + 1).trim()
      if (!GITDATA_OID_RE.test(oid)) return null
      if (!gitDataRefNameOk(name)) return null
      refs.set(name, oid)
    }
  }
  for (let p = 0; p < GITDATA_REF_PREFIXES.length; p += 1) {
    const walked = await gitDataWalkRefDir(fs, located.common, GITDATA_REF_PREFIXES[p], refs)
    if (walked !== true) return null
  }
  /* 符号引用解析（packed 里也可能有 `ref: `，罕见但 git 认）。顺带按字节序排好。 */
  const names = Array.from(refs.keys()).sort(gitDataCompareRefName)
  const resolved = new Map()
  for (let i = 0; i < names.length; i += 1) {
    const oid = await gitDataResolveRefName(fs, located, refs, names[i], 0)
    if (oid !== null) resolved.set(names[i], oid)
  }
  const rows = []
  for (let i = 0; i < names.length; i += 1) {
    const name = names[i]
    const oid = resolved.get(name)
    if (oid === undefined) continue
    for (let p = 0; p < GITDATA_REF_PREFIXES.length; p += 1) {
      if (name.indexOf(GITDATA_REF_PREFIXES[p] + '/') === 0) {
        rows.push({ name: name, oid: oid })
        break
      }
    }
  }
  return { refs: resolved, rows: rows }
}

function gitDataCompareRefName(left, right) {
  if (left === right) return 0
  return Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'))
}

/* 递归走一棵 refs 子树，把 `<prefix>/<rel>` 与内容塞进 refs 表。
   返回 true = 读全了；false = 这一层说不清（回命令行）。 */
async function gitDataWalkRefDir(fs, common, prefix, refs) {
  const stack = [{ dir: gitDataJoin(common, prefix), rel: '' }]
  while (stack.length > 0) {
    const job = stack.pop()
    let entries = null
    try {
      entries = await fs.readdir(job.dir, { withFileTypes: true })
    } catch (error) {
      /* 这棵子树不存在（没有本地分支 / 没有远端引用）不是错误。 */
      if (gitDataFsMissing(error)) continue
      throw error
    }
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]
      const name = entry.name
      /* git 的 ref 迭代不认 *.lock（那是别人正在写的锁）。 */
      if (name.slice(-5) === '.lock') continue
      const rel = job.rel.length === 0 ? name : job.rel + '/' + name
      if (entry.isDirectory() === true) {
        stack.push({ dir: gitDataJoin(job.dir, name), rel: rel })
        continue
      }
      if (entry.isFile() !== true && entry.isSymbolicLink() !== true) return false
      const full = prefix + '/' + rel
      if (!gitDataRefNameOk(full)) return false
      const content = await gitDataReadText(fs, gitDataJoin(job.dir, name))
      if (content === null) return false
      const text = content.split('\n')[0].trim()
      if (text.length === 0) return false
      if (GITDATA_OID_RE.test(text)) {
        refs.set(full, text)
        continue
      }
      /* 符号引用：记下来，交给下面统一解析（目标可能还没读到）。 */
      const sym = GITDATA_SYMREF_RE.exec(text)
      if (sym === null) return false
      refs.set(full, { symref: sym[1].trim() })
    }
  }
  return true
}

/* 把一个 ref 名解成对象名：字符串就是对象名；{symref} 顺着链解（depth 是环守卫）。 */
async function gitDataResolveRefName(fs, located, refs, name, depth) {
  if (depth > 8) return null
  const value = refs.get(name)
  if (value !== undefined) {
    if (isStr(value)) return value
    return await gitDataResolveRefName(fs, located, refs, value.symref, depth + 1)
  }
  /* 不在表里：可能是 refs/ 之外的目标（符号引用指向 refs/tags/… 之类），读文件再试。 */
  const loose = await gitDataReadText(fs, gitDataJoin(located.common, name))
  if (loose !== null) {
    const text = loose.split('\n')[0].trim()
    if (GITDATA_OID_RE.test(text)) return text
    const sym = GITDATA_SYMREF_RE.exec(text)
    if (sym !== null) return await gitDataResolveRefName(fs, located, refs, sym[1].trim(), depth + 1)
  }
  /* 指向不存在的引用 → for-each-ref 跳过这一条（实测 rc=0，不打印）。 */
  return null
}

/* HEAD 里的对象名：HEAD 是游离 sha 就是它；是符号引用就顺着 refs 表解（HEAD 文件在
   gitdir 里，worktree 与主仓库不是同一份，所以不能在 commondir 上找）。 */
async function gitDataHeadOid(fs, located, refs, headText) {
  const first = headText.split('\n')[0].trim()
  if (GITDATA_OID_RE.test(first)) return first
  const sym = GITDATA_SYMREF_RE.exec(first)
  if (sym === null) return null
  return await gitDataResolveRefName(fs, located, refs, sym[1].trim(), 0)
}

/* ── 签名：与 watchCommand(target, false, []) 的输出逐字节一致 ──

   命令行那边是五行：
     F:<for-each-ref refs/heads refs/remotes，每个 ref 一行 `名字:对象名`>
     H:<rev-parse -q --verify HEAD>
     I:<st "$gd/index">            → `mtime秒:字节数`，没有就是空
     R:<HEAD 文件内容> <st "$gd/HEAD">
     P:<st "$gd/packed-refs">      → worktree 的 gitdir 里通常没有这个文件
   `$(...)` 吃掉结尾换行、`printf '%s\n'` 再补一个：多行只出现在 F: 那一格，所以拼法是
   `'F:' + 行.join('\n') + '\n'` + 后面四行。 */
async function gitDataSignatureRead(fs, target) {
  const located = await gitDataLocate(fs, target)
  if (located.kind === 'none') return GITDATA_EMPTY_SIGNATURE
  if (located.kind !== 'dir') return null
  const table = await gitDataRefTable(fs, located)
  if (table === null) return null
  const headText = await gitDataReadText(fs, gitDataJoin(located.dir, 'HEAD'))
  if (headText === null) return null
  const headOid = await gitDataHeadOid(fs, located, table.refs, headText)
  /* `$(cat …)` 只吃结尾的换行（不吃别的空白），照抄。 */
  const headContent = headText.replace(/\n+$/, '')
  let refsText = ''
  for (let i = 0; i < table.rows.length; i += 1) {
    refsText += (i === 0 ? '' : '\n') + table.rows[i].name + ':' + table.rows[i].oid
  }
  const indexLine = await gitDataStatLine(fs, gitDataJoin(located.dir, 'index'))
  const headLine = await gitDataStatLine(fs, gitDataJoin(located.dir, 'HEAD'))
  const packedLine = await gitDataStatLine(fs, gitDataJoin(located.dir, 'packed-refs'))
  return 'F:' + refsText + '\n'
    + 'H:' + (headOid === null ? '' : headOid) + '\n'
    + 'I:' + indexLine + '\n'
    + 'R:' + headContent + ' ' + headLine + '\n'
    + 'P:' + packedLine + '\n'
}

/* ── 公开接口：签名 ──

   `deep === true`（带 status 的整树读）**永远**走命令行：那是工作区扫描，不是元数据，
   这一层不碰。调用方负责这条判断（80-rpc.js / 79-live-watch.js 都只对 deep=false 试）。 */
async function gitDataSignature(target, args) {
  return await gitDataRun('signature', target, args, function (fs) {
    return gitDataSignatureRead(fs, target)
  })
}

/* ── 公开接口：HEAD / 当前分支 ──

   branch 是 HEAD 里那条 `ref: refs/heads/<名字>` 的名字（还没提交的分支照样有名字，
   与 62-panel.js 的 branchIdentityShell 同一条读法）；游离 HEAD 时 branch 为 null、
   detached 为 true。oid 优先问注入的包（resolveRef('HEAD')，只读小文件），没有包就自己
   读 HEAD + refs/ —— 两条路都不碰对象库。 */
async function gitDataHeadRead(fs, target) {
  const located = await gitDataLocate(fs, target)
  if (located.kind !== 'dir') return null
  const headText = await gitDataReadText(fs, gitDataJoin(located.dir, 'HEAD'))
  if (headText === null) return null
  const first = headText.split('\n')[0].trim()
  const sym = GITDATA_SYMREF_RE.exec(first)
  let branch = null
  let oid = null
  if (sym === null) {
    if (!GITDATA_OID_RE.test(first)) return null
    oid = first
  } else {
    if (first.indexOf('ref: refs/heads/') === 0) branch = first.slice('ref: refs/heads/'.length)
    const pkg = gitDataPkg()
    if (pkg !== null && branch !== null) oid = await gitDataPkgResolveRef(pkg, fs, target, first)
    if (oid === null) {
      const table = await gitDataRefTable(fs, located)
      if (table === null) return null
      oid = await gitDataResolveRefName(fs, located, table.refs, sym[1].trim(), 0)
    }
  }
  return { branch: branch, oid: oid, detached: branch === null && oid !== null }
}

/* 包里的 resolveRef：包自己抛错（未出生的分支、未知引用）是正常答案（null），不是异常。 */
async function gitDataPkgResolveRef(pkg, fs, target, ref) {
  try {
    const oid = await pkg.resolveRef({ fs: fs, dir: target, ref: ref })
    return isStr(oid) && oid.length > 0 ? oid : null
  } catch (error) {
    /* isomorphic-git 用抛错表达 ResolveRefError / NotFoundError —— 那正是「这个引用还
       没有对象」这个答案。其它错误也归 null：调用方还有一条完整的命令行路。 */
    return null
  }
}

async function gitDataHead(target, args) {
  return await gitDataRun('head', target, args, function (fs) {
    return gitDataHeadRead(fs, target)
  })
}

/* ── 公开接口：仓库本地配置的一个键 ──

   只解析 `[section]` / `[section "subsection"]` 两段式；老式 `[section.sub]`、include、
   续行、引号与转义一律返回 null（这一层不猜 git 的合并语义）。subsection 是**大小写
   敏感**的（分支名就是它），section 与键名不敏感 —— 插入与查询走同一份拼法。 */
function gitDataConfigSectionKey(section, subsection, name) {
  const head = String(section).toLowerCase()
  const tail = String(name).toLowerCase()
  if (subsection === null || subsection === undefined || subsection.length === 0) return head + '.' + tail
  return head + '.' + subsection + '.' + tail
}

/* 把一个请求键（如 'branch.main.remote'）拆成 section / subsection / name。按第一个点
   与最后一个点切，中间的都算 subsection（分支名里可以有 '.'）。 */
function gitDataConfigLookupKey(key) {
  const text = String(key)
  const first = text.indexOf('.')
  if (first < 0) return text.toLowerCase()
  const last = text.lastIndexOf('.')
  if (first === last) return gitDataConfigSectionKey(text.slice(0, first), null, text.slice(first + 1))
  return gitDataConfigSectionKey(text.slice(0, first), text.slice(first + 1, last), text.slice(last + 1))
}

function gitDataConfigParse(text) {
  if (text === null) return null
  const out = new Map()
  const lines = text.split('\n')
  let section = null
  let subsection = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].replace(/\r$/, '').trim()
    if (line.length === 0 || line.charAt(0) === '#' || line.charAt(0) === ';') continue
    if (line.charAt(0) === '[') {
      const quoted = /^\[\s*([^\]\s"]+)\s+"([^"]*)"\s*\]$/.exec(line)
      if (quoted !== null) {
        section = quoted[1]
        subsection = quoted[2]
        continue
      }
      const plain = /^\[\s*([^\]\s"]+)\s*\]$/.exec(line)
      if (plain === null) return null
      /* 老式的 `[section.sub]` 写法 git 也认，但它的引号/转义规则与这里不同 —— 交给命令行。 */
      if (plain[1].indexOf('.') >= 0) return null
      section = plain[1]
      subsection = null
      continue
    }
    if (section === null) return null
    const eq = line.indexOf('=')
    const name = (eq < 0 ? line : line.slice(0, eq)).trim()
    if (name.length === 0) return null
    if (eq < 0) {
      out.set(gitDataConfigSectionKey(section, subsection, name), 'true')
      continue
    }
    const value = line.slice(eq + 1).trim()
    /* 引号 / 反斜杠 / 行尾注释：值是这些形状时这一层不解释（命令行那份才对得上）。 */
    if (value.indexOf('"') >= 0 || value.indexOf('\\') >= 0) return null
    if (/[#;]/.test(value)) return null
    out.set(gitDataConfigSectionKey(section, subsection, name), value)
  }
  return out
}

/* 这个仓库的 .git/config 解析成一张 Map（键的拼法见 gitDataConfigSectionKey）。
   读不到 / 读不懂都是 null —— 调用方据此回退命令行。readRefs 与身份读要好几键，走的就是
   这一个（一次文件读），单键入口 gitDataConfig 是它的薄包装。 */
async function gitDataConfigMap(fs, target) {
  const located = await gitDataLocate(fs, target)
  if (located.kind !== 'dir') return null
  const text = await gitDataReadText(fs, gitDataJoin(located.common, 'config'))
  if (text === null) return null
  return gitDataConfigParse(text)
}

async function gitDataConfigRead(fs, target, key) {
  /* 有包时先问包（它的解析比这一层全 —— include 之类它认），问不到再自己读。 */
  const pkg = gitDataPkg()
  if (pkg !== null && typeof pkg.getConfig === 'function') {
    const asked = await gitDataPkgConfig(pkg, fs, target, key)
    if (asked !== null) return asked
  }
  const parsed = await gitDataConfigMap(fs, target)
  if (parsed === null) return null
  const value = parsed.get(gitDataConfigLookupKey(key))
  return value === undefined ? null : value
}

async function gitDataPkgConfig(pkg, fs, target, key) {
  try {
    const value = await pkg.getConfig({ fs: fs, dir: target, path: key })
    return isStr(value) ? value : null
  } catch (error) {
    /* 键不存在时 isomorphic-git 抛 NotFoundError —— 那正是 null 的意思。 */
    return null
  }
}

async function gitDataConfig(target, key, args) {
  if (!isStr(key) || key.length === 0) return null
  return await gitDataRun('config', target, args, function (fs) {
    return gitDataConfigRead(fs, target, key)
  })
}

/* ── 公开接口：引用表 ──

   local / remote 都是**纯数据**：名字、上游短名、以及三个「这一层不知道」的数字。
   at / ahead / behind 需要提交日期与 rev-list，直读不做（对象库在 pack 里 —— 见文件头
   的实测）：这里给 0，调用方用**一次** for-each-ref 补齐（66-refs.js）。而名字集合、
   当前分支、远端分组（含配置里声明却没 fetch 的远端）都不必再问 git。
   local 的 `full` 是完整引用名（refs/heads/x），调用方靠它把两边的行对齐。 */
async function gitDataRefsRead(fs, target) {
  const located = await gitDataLocate(fs, target)
  if (located.kind !== 'dir') return null
  const table = await gitDataRefTable(fs, located)
  if (table === null) return null
  const headText = await gitDataReadText(fs, gitDataJoin(located.dir, 'HEAD'))
  if (headText === null) return null
  const headLine = headText.split('\n')[0].trim()
  const current = headLine.indexOf('ref: refs/heads/') === 0 ? [headLine.slice('ref: refs/heads/'.length)] : []
  /* .git/config 读不懂（引号/转义/include 那一类）：CLI 那条路还会并 `git remote` 的
     名单，这一层少并就是与改造前不同 —— 整条让位。 */
  const config = await gitDataConfigMap(fs, target)
  if (config === null) return null
  const heads = []
  const remoteGroups = new Map()
  const remoteNames = []
  const names = Array.from(table.refs.keys())
  for (let i = 0; i < names.length; i += 1) {
    const name = names[i]
    if (name.indexOf('refs/heads/') === 0) {
      heads.push({ full: name, name: name.slice('refs/heads/'.length) })
      continue
    }
    if (name.indexOf('refs/remotes/') !== 0) continue
    const short = name.slice('refs/remotes/'.length)
    const slash = short.indexOf('/')
    const remoteName = slash < 0 ? short : short.slice(0, slash)
    const rest = slash < 0 ? short : short.slice(slash + 1)
    if (rest.length === 0 || rest === 'HEAD') continue
    if (!remoteGroups.has(remoteName)) {
      remoteGroups.set(remoteName, [])
      remoteNames.push(remoteName)
    }
    remoteGroups.get(remoteName).push({ segments: rest.split('/'), data: short })
  }
  /* 配置里声明、但一个引用都没 fetch 过的远端：refs 是空的，组照旧画出来（与
     readRefs 里那条 `git remote` 合并同一个口径）。 */
  const declared = gitDataConfiguredRemotes(config)
  for (let i = 0; i < declared.length; i += 1) {
    const name = declared[i]
    if (remoteGroups.has(name)) continue
    remoteGroups.set(name, [])
    remoteNames.push(name)
  }
  const local = []
  for (let i = 0; i < heads.length; i += 1) {
    local.push({
      full: heads[i].full,
      name: heads[i].name,
      upstream: gitDataUpstreamOf(config, heads[i].name),
      /* 这一层不知道的三个数字（0 = 未知，由调用方的一次 for-each-ref 补齐）。 */
      ahead: 0,
      behind: 0,
      at: 0,
    })
  }
  const remote = []
  for (let i = 0; i < remoteNames.length; i += 1) remote.push({ name: remoteNames[i], refs: remoteGroups.get(remoteNames[i]) })
  return { current: current, local: local, remote: remote }
}

/* `[remote "<名字>"]` 段里的键（url / fetch / pushurl …）已经是 `remote.<名字>.<键>`，
   取中间那一段就是要的名字 —— 这就是 `git remote` 那张名单的直读版。 */
function gitDataConfiguredRemotes(config) {
  const out = []
  config.forEach(function (_value, key) {
    if (key.indexOf('remote.') !== 0) return
    const rest = key.slice('remote.'.length)
    const cut = rest.lastIndexOf('.')
    if (cut <= 0) return
    const name = rest.slice(0, cut)
    if (name.length === 0 || out.indexOf(name) >= 0) return
    out.push(name)
  })
  /* 顺序与 `git remote` 对上（它按名字排）：readRefs 的 CLI 那条路把这份名单并到表尾，
     直读并的也必须是同一个先后，否则两边的「远程 · 名字」组序会不同。 */
  return out.sort(gitDataCompareRefName)
}

/* branch.<名字>.remote + .merge → 上游短名（与 %(upstream:short) 同形的 `<remote>/<分支>`）。
   没有上游 = ''；只有一半、remote 是 '.'（本地上游）、merge 不是 refs/heads/… 时不猜
   （null，调用方走命令行）。 */
function gitDataUpstreamOf(config, branch) {
  if (config === null) return null
  const remote = config.get(gitDataConfigLookupKey('branch.' + String(branch) + '.remote'))
  const merge = config.get(gitDataConfigLookupKey('branch.' + String(branch) + '.merge'))
  if (remote === undefined && merge === undefined) return ''
  if (remote === undefined || merge === undefined) return null
  if (remote.length === 0 || remote === '.') return null
  if (merge.indexOf('refs/heads/') !== 0) return null
  return remote + '/' + merge.slice('refs/heads/'.length)
}

async function gitDataRefs(target, args) {
  return await gitDataRun('refs', target, args, function (fs) {
    return gitDataRefsRead(fs, target)
  })
}

/* ── 公开接口：身份读（chip 的廉价读，64-history.js 的 readPanelIdentity）──

   这一步能省掉整条 panelIdentityCommand（一个 shell + 里面两三个 git），但它要的字段
   比 gitDataHead 多（上游、领先/落后、sequencer），所以只在**能给出与命令行完全相同
   的答案**时才应答，否则返回 null：
   · 游离 HEAD、没有上游、上游与本地同一个提交、上游已消失（[gone] → 0/0）—— 这四种
     答案与 for-each-ref 逐字段相同；
   · 上游领先或落后（两个 sha 不同）—— 算不出来，回命令行（一次 for-each-ref）。
   另外两道前置判定让这条路的前提就是「git 本来也会给出同样的答复」：
   · 仓库（或它的 .git）属于别的用户 → git 会拒绝读它（dubious ownership，见 gp48），
     这时 chip 也必须说同一句话，而不是替 git 把字符串读出来（这道门在 gitDataGate 里：
     签名 / 引用 / HEAD / 配置 / 身份每一条直读都从同一处过）；
   · 这台机器上根本没有 git（gp34a 的 no-git 状态）→ 回命令行，让那条路继续报 no-git。 */
async function gitDataPanelIdentity(target, args) {
  return await gitDataRun('identity', target, args, async function (fs) {
    /* HEAD / 分支名 / oid 走公开接口 gitDataHead：身份读与别处看到的必须是同一份答案，
       HEAD 那一段也只有一处实现（多一次 locate 的 stat，换的是不会漂的两份读法）。 */
    const head = await gitDataHead(target, args)
    if (head === null) return null
    return await gitDataPanelIdentityRead(fs, target, head)
  })
}

async function gitDataPanelIdentityRead(fs, target, head) {
  const located = await gitDataLocate(fs, target)
  if (located.kind !== 'dir') return null
  /* 属主（dubious ownership）不在这条读上单独判：gitDataRun 的公共门已经拦过一次，
     这里再 stat 一遍只是重复开销（两处口径必须是同一份实现，改的是那一处）。 */
  if ((await gitDataGitUsable(fs)) !== true) return null
  const branch = head.branch
  const table = await gitDataRefTable(fs, located)
  if (table === null) return null
  let upstream = null
  if (branch !== null) {
    /* 还没有提交的分支：for-each-ref 对它一个字都不说（没有上游，两个数是 0）。 */
    if (head.oid !== null) {
      const localOid = head.oid
      const config = await gitDataConfigMap(fs, target)
      if (config === null) return null
      const upstreamShort = gitDataUpstreamOf(config, branch)
      if (upstreamShort === null) return null
      if (upstreamShort.length > 0) {
        /* 短名歧义（同名本地分支也在）时 git 打的是 `remotes/origin/main` —— 那个算法
           这一层没有，直接回命令行。 */
        if ((await gitDataRefExists(fs, located, table, 'refs/heads/' + upstreamShort)) === true) return null
        const upstreamOid = await gitDataResolveRefName(fs, located, table.refs, 'refs/remotes/' + upstreamShort, 0)
        if (upstreamOid === null) {
          /* 上游已经被删掉（%(upstream:track) 是 [gone]）→ 上游名照给，两个数是 0。 */
          upstream = upstreamShort
        } else if (upstreamOid !== localOid) {
          /* 领先/落后要 rev-list，这一层不做。 */
          return null
        } else {
          upstream = upstreamShort
        }
      }
    }
  }
  return {
    ok: true, repo: target, branch: branch, detached: branch === null,
    upstream: upstream, ahead: 0, behind: 0,
    sequencer: await gitDataSequencerOf(fs, located.dir),
    staged: [], unstaged: [], untracked: [], unmerged: [],
    /* 与 readPanelIdentity 的答复同形：明说没读工作区。 */
    partial: true,
  }
}

/* 这个仓库里有没有这条引用：只用于上游短名的歧义判定（同名本地分支也在 → 交给命令行）。 */
async function gitDataRefExists(fs, located, table, name) {
  if (table.refs.has(name)) return true
  const stats = await gitDataStatBig(fs, gitDataJoin(located.common, name))
  return stats !== null
}

/* ── 属主门控（dubious ownership）的判定本体 ──

   口径：target 目录自己的 uid、以及 target/.git 的 uid（worktree / 子模块时 .git 是
   `gitdir:` 普通文件）都必须等于当前进程的 uid —— 与 git 拒读的那个条件一致，不读文件
   内容、不 spawn。任何一种"拿不到"都不拦：非 POSIX（没有 process.getuid）按现有口径
   放行；stat 不到（不是仓库、不存在的路径）留给 gitDataLocate 去说，签名照旧是空签名。 */
async function gitDataOwnerSafe(fs, target) {
  /* 非 POSIX：git 没有这条保护，直读也不该自己发明一道。 */
  if (typeof process === 'undefined' || typeof process.getuid !== 'function') return true
  let uid = null
  try {
    uid = process.getuid()
  } catch (error) {
    /* 探不到自己的 uid：判不了属主，就整条回命令行（与改造前的口径一致）。 */
    console.error('dsh-git-idea: [gitdata][owner-probe] 读不到当前进程的 uid（属主判定改走命令行）', String(error))
    return false
  }
  if (!isFinite(uid) || uid < 0) return true
  /* target 与 target/.git 两处；拿不到 uid 的那一处跳过（stat 不到不是"属主不同"）。 */
  const seen = [target, gitDataJoin(target, '.git')]
  for (let i = 0; i < seen.length; i += 1) {
    const stats = await gitDataStatBig(fs, seen[i])
    if (stats === null || stats.uid === undefined) continue
    if (Number(stats.uid) !== uid) return false
  }
  return true
}

/* 这台机器上跑得动 git 吗（不 spawn）：配置里那个命令词是绝对路径就查它可执行，否则在
   PATH 里找同名可执行文件。答案缓存 30 秒，过期就重探。 */
async function gitDataGitUsable(fs) {
  const now = Date.now()
  const pathVar = typeof process === 'undefined' || process.env == null ? '' : String(process.env.PATH == null ? '' : process.env.PATH)
  if (gitDataGitProbeAt > 0 && now - gitDataGitProbeAt < GITDATA_GIT_PROBE_MS
    && gitDataGitProbePath === pathVar) return gitDataGitProbeOk
  const word = typeof gitExe === 'undefined' || !isStr(gitExe) || gitExe.length === 0 ? 'git' : gitExe
  let ok = false
  if (word.indexOf('/') >= 0) {
    ok = await gitDataExecutable(fs, word)
  } else {
    const dirs = pathVar.split(':')
    for (let i = 0; i < dirs.length && ok !== true; i += 1) {
      if (dirs[i].length === 0) continue
      ok = await gitDataExecutable(fs, gitDataJoin(dirs[i], word))
    }
  }
  gitDataGitProbeAt = now
  gitDataGitProbeOk = ok
  gitDataGitProbePath = pathVar
  return ok
}

async function gitDataExecutable(fs, file) {
  try {
    await fs.access(file, GITDATA_X_OK)
    return true
  } catch (error) {
    if (gitDataFsMissing(error)) return false
    throw error
  }
}

/* 62-panel.js 的 sequencerShell 的直读版：五条路径按同一顺序，取第一个命中。 */
async function gitDataSequencerOf(fs, dir) {
  const heads = [
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
    ['REVERT_HEAD', 'revert'],
    ['MERGE_HEAD', 'merge'],
  ]
  for (let i = 0; i < heads.length; i += 1) {
    if ((await gitDataStatBig(fs, gitDataJoin(dir, heads[i][0]))) !== null) return heads[i][1]
  }
  if ((await gitDataStatBig(fs, gitDataJoin(dir, 'rebase-merge'))) !== null) return 'rebase'
  if ((await gitDataStatBig(fs, gitDataJoin(dir, 'rebase-apply'))) !== null) return 'rebase'
  return null
}
