/* ─────────────── 文件系统三件：添加到忽略 / 重命名 / 删除 ───────────────
 *
 * 客户端 61-filemenu.js 的文件行右键菜单递上来的三条动作。它们与「删除所选更改
 * （git clean -fd）」「还原所选更改」那批**不是一类**：那批是 git 命令（进「命令」
 * 页、走 panelMutate），这三件只动文件系统与 .gitignore —— 不做 git 操作，所以不
 * 经 panelMutate、不进「命令」页（77-cmdrec.js），只做一件必需的事：让这个仓库的
 * 读缓存失效（invalidateRepo），否则变更树读的还是旧账，被删/被忽略的路径会赖在
 * 屏上直到下一次别的原因触发重读。
 *
 * 两条实现路径，由两件事**一起**判（fileOpImplOf）：这个仓库在不在本机
 * （11-remote.js 的 remotePartsOf，判的是 repo 原始字符串 root.remote），以及本机
 * 有没有 node 的 fs/promises。两条缺一不可 —— 只判后者是不够的：真包那半
 * （src/pkg/host-pre.js）在文件头 import 了 `fsp`，「本机有 fsp」在真包里永远成立，
 * 拿它当「用本机 fs」的唯一判据时，ssh:// 远程工作区会被拿**远端机器上的绝对路径**
 * 去动本机的文件系统（ignore 会静默在本机建出一串 /home/user/repo/... 目录再往里写，
 * rename / remove 会把远端好好的文件答成「已经不在了」）。
 *
 *   · 本地 + 有 fsp：node 的 fs/promises。真包那半在文件头 import 了 `fsp`，片段直接用。
 *   · 远程工作区（ssh://）：一律靠远端 shell 动手，走 invoke() 跑 POSIX 命令
 *     （mv -- / rm -rf -- / mkdir -p / printf >>）。invoke 会按 workdir 选 transport
 *     （POSIX 透传 / Windows 主机的 Git Bash 通道，11-remote.js），所以命令文本一律
 *     写 POSIX 方言 —— cmd 方言的主机也是先起它自己的 bash 再读这段脚本。
 *   · 本地 + 没有 fsp：动态桥那半（dist/host.js）的拼接体里没有这个 import ——
 *     用 typeof 探一下（对未声明的标识符只有 typeof 不抛错），探不到就退回 POSIX
 *     命令那条路，而不是让一条 RPC 在桥版里直接 ReferenceError。
 *
 * 三个 RPC 都在动磁盘之前把守卫走完（guardRepoPath），任何一条不过都返回结构化失败
 * （ok:false + 中文 stderr，面板的 failureText 读的就是它），磁盘一个字节不动。 */

/* 一或三条 RPC 的入参里 repo 从哪来：客户端带（多仓库分组里落回这一行自己的仓库），
   否则回落到会话工作区（repoFrom 的老规矩）。返回的 absolute 是「这个仓库根在它所在
   那台机器上的绝对路径」：本地就是 repo 本身；ssh:// 把 alias 那段拼法换成远端路径
   （与 11-remote.js 的 remoteCmdPath 同一条规则 —— Windows 盘符前面那个斜杠要摘掉，
   MSYS bash 认 D:/code 而不认 /D:/code）。 */
function fileOpTrimSlash(value) {
  const slashed = String(value == null ? '' : value).replace(/\\/g, '/')
  return slashed.length > 1 ? slashed.replace(/\/+$/, '') : slashed
}

function fileOpRootOf(input) {
  const raw = repoFrom(input)
  if (!isStr(raw) || raw.trim().length === 0) {
    return {
      ok: false, error: 'no-repository',
      stderr: '不知道这是哪个仓库（这一行没带仓库路径，会话工作区也还没解析出来）—— 没有做任何改动',
    }
  }
  const repo = raw.trim()
  const remote = remotePartsOf(repo)
  const absolute = remote === undefined
    ? fileOpTrimSlash(repo)
    : fileOpTrimSlash(fileOpRemoteAbsolute(remote.remotePath))
  return { ok: true, repo: repo, remote: remote, absolute: absolute }
}

/* ssh:// 拼法里的 remotePath 对 Windows 盘符路径带一个前导斜杠（ssh://win/D:/code →
   /D:/code），远端 bash 认的是 D:/code。POSIX 远端本来就是 /tmp/x，一个字节不动。 */
function fileOpRemoteAbsolute(remotePath) {
  const slashed = String(remotePath == null ? '' : remotePath).replace(/\\/g, '/')
  if (/^\/[A-Za-z]:\//.test(slashed)) return slashed.slice(1)
  return slashed
}

/* 绝对路径的字符级归一（合并重复斜杠、把 .. 走上去）—— 片段里没有 node:path，
   而这里要处理的只是「git rev-parse --git-path 给的是相对路径」那一种拼接结果，
   字符级足够且不依赖运行平台。 */
function fileOpCollapse(value) {
  const slashed = String(value == null ? '' : value).replace(/\\/g, '/')
  const drive = /^([A-Za-z]:)(\/|$)/.exec(slashed)
  const prefix = drive === null ? '' : drive[1]
  const rest = drive === null ? slashed : slashed.slice(prefix.length)
  const absolute = prefix.length > 0 || rest.charAt(0) === '/'
  const out = []
  const parts = rest.split('/')
  for (let i = 0; i < parts.length; i += 1) {
    const segment = parts[i]
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop()
      else if (absolute !== true) out.push('..')
      continue
    }
    out.push(segment)
  }
  const head = prefix.length > 0 ? prefix + '/' : (absolute === true ? '/' : '')
  return head + out.join('/')
}

function fileOpDirOf(absolute) {
  const slashed = String(absolute == null ? '' : absolute).replace(/\\/g, '/')
  const cut = slashed.lastIndexOf('/')
  return cut <= 0 ? '' : slashed.slice(0, cut)
}

function fileOpJoin(rootAbsolute, relative) {
  return fileOpTrimSlash(rootAbsolute) + '/' + String(relative == null ? '' : relative).replace(/^\/+/, '')
}

/* 绝对路径 → 相对仓库根的写法（答复与 title 里说的「哪个文件」都用这一种）；
   不在仓库里（理论上不该有）就原样给绝对路径，不做假装。 */
function fileOpRelativeTo(rootAbsolute, absolute) {
  const root = fileOpTrimSlash(rootAbsolute)
  const target = fileOpTrimSlash(absolute)
  if (target === root) return ''
  if (target.indexOf(root + '/') === 0) return target.slice(root.length + 1)
  return target
}

/* ── 路径守卫：一个相对仓库根的路径，不许出仓库、不许碰 .git ──

   为什么必须在这里归一，而不是「信客户端 + 交给 shell 的引号」：客户端递上来的是
   用户右键那一行，但 RPC 对浏览器是公开的，而这三件动作是**直接动磁盘**的（删除、
   改名、往文件里追加）—— 一条 `path: '../../etc/passwd'` 或者 `path: '.git/config'`
   就是一次真实的破坏。所以先按段归一，再逐条核：出仓库的、仓库根本身的、任何一级
   叫 .git 的，一律拒绝。返回的 rel 是归一化之后的写法，后续所有拼接都用它 ——
   守卫审过的路径和真正动手的路径必须是同一个字符串。 */
function guardRepoPath(rawPath) {
  if (!isStr(rawPath) || rawPath.length === 0) {
    return { ok: false, why: '这一行没有路径 —— 没有做任何改动' }
  }
  const slashed = rawPath.replace(/\\/g, '/')
  if (slashed.indexOf('\u0000') >= 0) return { ok: false, why: '路径里有 NUL 字符 —— 没有做任何改动' }
  if (slashed.charAt(0) === '/') return { ok: false, why: '路径必须是仓库内的相对路径（这是绝对路径）—— 没有做任何改动' }
  if (slashed.length > 1 && slashed.charAt(1) === ':') {
    return { ok: false, why: '路径必须是仓库内的相对路径（这是带盘符的绝对路径）—— 没有做任何改动' }
  }
  const parts = slashed.split('/')
  const out = []
  for (let i = 0; i < parts.length; i += 1) {
    const segment = parts[i]
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (out.length === 0) return { ok: false, why: '路径用 .. 往上走出了仓库根 —— 没有做任何改动' }
      out.pop()
      continue
    }
    /* 大小写都拒：Windows 上 .GIT 就是同一个目录，守卫不能只在 Linux 上好使。 */
    if (segment.toLowerCase() === '.git') {
      return { ok: false, why: '路径落在 .git 里面 —— 版本库自己的目录不归这些动作管，没有做任何改动' }
    }
    out.push(segment)
  }
  if (out.length === 0) {
    return { ok: false, why: '这一行就是仓库根自己 —— 这个动作只对仓库里的路径有意义，没有做任何改动' }
  }
  return { ok: true, rel: out.join('/') }
}

/* ── 用哪条实现：远程? / 本地有没有 fs/promises? ──

   两个问题一起判，返回 'local'（动本进程的 fs/promises）或 'shell'（invoke 跑远端
   POSIX 命令）。判据是两个，一个都不能少：

     · remote 是 root.remote —— remotePartsOf(repo 原始字符串) 的结论，undefined 表
       示本地。**必须看 repo 原始字符串**：root.absolute 在远程时是那台远端机器上的
       绝对路径（/home/user/repo），拿去问「在不在本机」永远答「像本机路径」，把缺陷
       又请回来。
     · hasFsp 是「拼接体里有没有 node 的 fs/promises」。真包那半有（host-pre.js 的
       import），动态桥那半没有。

   三种组合：本地 + 有 fsp → local；远程（有没有 fsp 都一样）→ shell；本地 + 没有
   fsp（桥版）→ shell。只有第一种动本机 fs，这是本函数存在的全部意义。 */
function fileOpImplOf(remote, hasFsp) {
  if (remote !== undefined && remote !== null) return 'shell'
  return hasFsp === true ? 'local' : 'shell'
}

/* 本进程的拼接体里有没有 node 的 fs/promises：真包那半有（文件头 import），动态桥
   那半没有 —— 对未声明的标识符只有 typeof 不抛错，所以这一探在两种构建里都安全。
   它只回答「本机有没有这个能力」，用不用它由 fileOpImplOf 与远程那条判据一起决定。 */
function fileOpHasFsp() {
  return typeof fsp !== 'undefined'
}

function fileOpDetail(error) {
  return error != null && error.message !== undefined ? String(error.message) : String(error)
}

function fileOpFail(error, stderr) {
  return { ok: false, error: error, stderr: stderr }
}

/* 读一个文本文件（忽略文件都很小，整份读进来算「已经在了没有」）。返回
   {ok, exists, text}：不存在不算失败 —— 那就是「要新建」。
   impl 是 fileOpImplOf 的结论：'local' 走 fsp，'shell' 走远端 POSIX 命令。
   远程那条用 if -f 先问存在性，避免把「文件不存在」误判成读失败；Marker 走两行
   而不是靠 stdout 长度 —— 空文件（存在但零字节）和不存在必须分得开。 */
async function fileOpReadText(impl, absolute, args) {
  if (impl === 'local') {
    const local = fsp
    try {
      const text = await local.readFile(absolute, 'utf8')
      return { ok: true, exists: true, text: text }
    } catch (error) {
      if (error != null && error.code === 'ENOENT') return { ok: true, exists: false, text: '' }
      return fileOpFail('read-failed', '读 ' + absolute + ' 失败：' + fileOpDetail(error) + ' —— 没有做任何改动')
    }
  }
  const read = await invoke(
    'if [ -f ' + shq(absolute) + " ]; then printf 'FILE\\n'; cat -- " + shq(absolute) + "; else printf 'NONE\\n'; fi",
    args, null, { timeoutMs: 30000 })
  if (read.exitCode !== 0) {
    const said = read.stderr.trim()
    return fileOpFail('read-failed', '读 ' + absolute + ' 失败：' + (said.length > 0 ? said : '远端退出码 ' + String(read.exitCode)) + ' —— 没有做任何改动')
  }
  const marker = read.stdout.slice(0, 5)
  if (marker !== 'FILE\n') return { ok: true, exists: false, text: '' }
  return { ok: true, exists: true, text: read.stdout.slice(5) }
}

/* 追加写（appendText 由 ignoreAppendText 算好，已经带好了该补的换行）。
   父目录不存在就建 —— 「在某个目录里添加忽略」遇到一个还没有 .gitignore 的目录是
   常态。远程那条一次进程里做完两步（mkdir && printf >>），不来回跑两趟。 */
async function fileOpAppendText(impl, absolute, appendText, args) {
  if (impl === 'local') {
    const local = fsp
    const dir = fileOpDirOf(absolute)
    try {
      if (dir.length > 0) await local.mkdir(dir, { recursive: true })
      await local.appendFile(absolute, appendText, 'utf8')
      return { ok: true }
    } catch (error) {
      return fileOpFail('write-failed', '写 ' + absolute + ' 失败：' + fileOpDetail(error) + ' —— 忽略规则没有写进去')
    }
  }
  const dir = fileOpDirOf(absolute)
  const script = (dir.length > 0 ? 'mkdir -p -- ' + shq(dir) + ' && ' : '')
    + 'printf %s ' + shq(appendText) + ' >> ' + shq(absolute)
  const wrote = await invoke(script, args, null, { timeoutMs: 60000 })
  if (wrote.exitCode !== 0) {
    const said = wrote.stderr.trim()
    return fileOpFail('write-failed', '写 ' + absolute + ' 失败：' + (said.length > 0 ? said : '远端退出码 ' + String(wrote.exitCode)) + ' —— 忽略规则没有写进去')
  }
  return { ok: true }
}

/* 路径探针：{ok, exists, kind: 'file'|'dir'}。删除要按类型选 unlink / 递归 rm，
   改名要知道动的是文件还是目录（答复里说「已重命名为…」时用得上）。 */
async function fileOpProbe(impl, absolute, args) {
  if (impl === 'local') {
    const local = fsp
    try {
      const stats = await local.lstat(absolute)
      return { ok: true, exists: true, kind: stats.isDirectory() === true ? 'dir' : 'file' }
    } catch (error) {
      if (error != null && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return { ok: true, exists: false, kind: '' }
      return fileOpFail('stat-failed', '看不了 ' + absolute + '：' + fileOpDetail(error) + ' —— 没有做任何改动')
    }
  }
  const probe = await invoke(
    'if [ -d ' + shq(absolute) + " ]; then printf 'dir'; elif [ -e " + shq(absolute) + " ]; then printf 'file'; else printf 'none'; fi",
    args, null, { timeoutMs: 30000 })
  if (probe.exitCode !== 0) {
    const said = probe.stderr.trim()
    return fileOpFail('stat-failed', '看不了 ' + absolute + '：' + (said.length > 0 ? said : '远端退出码 ' + String(probe.exitCode)) + ' —— 没有做任何改动')
  }
  const kind = probe.stdout.trim()
  if (kind === 'dir') return { ok: true, exists: true, kind: 'dir' }
  if (kind === 'file') return { ok: true, exists: true, kind: 'file' }
  return { ok: true, exists: false, kind: '' }
}

async function fileOpRename(impl, fromAbsolute, toAbsolute, args) {
  if (impl === 'local') {
    const local = fsp
    try {
      await local.rename(fromAbsolute, toAbsolute)
      return { ok: true }
    } catch (error) {
      return fileOpFail('rename-failed', '改名失败：' + fileOpDetail(error) + ' —— 没有做任何改动')
    }
  }
  /* `mv --`：路径已过守卫（仓库内相对 + 归一），-- 只是让以 - 开头的名字也安全。 */
  const moved = await invoke('mv -- ' + shq(fromAbsolute) + ' ' + shq(toAbsolute), args, null, { timeoutMs: 60000 })
  if (moved.exitCode !== 0) {
    const said = moved.stderr.trim()
    return fileOpFail('rename-failed', '改名失败：' + (said.length > 0 ? said : '远端退出码 ' + String(moved.exitCode)) + ' —— 没有做任何改动')
  }
  return { ok: true }
}

async function fileOpRemove(impl, absolute, kind, args) {
  if (impl === 'local') {
    const local = fsp
    try {
      if (kind === 'dir') await local.rm(absolute, { recursive: true, force: false })
      else await local.unlink(absolute)
      return { ok: true }
    } catch (error) {
      return fileOpFail('remove-failed', '删除失败：' + fileOpDetail(error) + ' —— 有些东西可能已经删掉了')
    }
  }
  /* `rm -rf --`：目录连同里面的文件一起，与菜单上说的话一致（客户端已经两段式确认
     过 —— 这里照办再多问一次没有意义，那个读者是同一个人）。 */
  const removed = await invoke('rm -rf -- ' + shq(absolute), args, null, { timeoutMs: 60000 })
  if (removed.exitCode !== 0) {
    const said = removed.stderr.trim()
    return fileOpFail('remove-failed', '删除失败：' + (said.length > 0 ? said : '远端退出码 ' + String(removed.exitCode)) + ' —— 有些东西可能已经删掉了')
  }
  return { ok: true }
}

/* ── file/ignore：往三条忽略落点之一追加一行规则 ──

   三条落点（scope）：
     current — 这一行所在目录的 .gitignore，规则相对那个目录；
     root    — 仓库根的 .gitignore，规则相对仓库根；
     exclude — 这个仓库 git 目录下的 info/exclude（只对本机这份仓库生效、不进
               版本库）。真实位置问 git rev-parse --git-path info/exclude ——
               worktree / submodule 的 .git 不是仓库根下那个目录，自己拼 .git/info
               会拼到错的地方；答复是相对路径时按仓库根拼成绝对路径。

   exclude 与 root 的规则写法完全一样：info/exclude 里的模式也是相对**工作树根**
   解释的（gitignore(5)），所以两条都用根目录口径算。 */
const FILEOP_IGNORE_SCOPES = ['current', 'root', 'exclude']

async function ignorePathRun(input) {
  const guard = guardRepoPath(input != null ? input.path : null)
  if (guard.ok !== true) return fileOpFail('invalid-path', guard.why)
  const scope = input != null && isStr(input.scope) ? input.scope : ''
  if (FILEOP_IGNORE_SCOPES.indexOf(scope) < 0) {
    return fileOpFail('bad-value', '不认识的忽略落点（' + scope + '）—— 只能是 current / root / exclude，没有做任何改动')
  }
  const root = fileOpRootOf(input)
  if (root.ok !== true) return root
  const args = argsFor(input)
  /* 用哪条实现：这个仓库在不在本机（root.remote）× 本机有没有 fsp —— 定一次，
     下面几个实现函数照它分派，不再各自去探 fsp。 */
  const impl = fileOpImplOf(root.remote, fileOpHasFsp())
  /* 目录的两种凭据：行上标了 dir: true，或路径本身以 / 结尾（git 把未跟踪目录折叠成
     一条带尾斜杠的记录）。两者都要认，否则目录会写成不带尾斜杠的规则 ——
     那样只忽略同名文件，里面的文件照样冒出来。 */
  const rawPath = input != null && isStr(input.path) ? input.path : ''
  const isDir = (input != null && input.dir === true) || /[\/\\]$/.test(rawPath)
  const scopeDir = scope === 'current' ? ignoreDirOf(guard.rel) : ''
  const rule = ignoreRuleLine(guard.rel, scopeDir, isDir)

  /* 忽略文件的绝对路径：两条 .gitignore 按仓库根拼，exclude 问 git。 */
  let absolute = ''
  let fileRel = ''
  if (scope === 'exclude') {
    const asked = await gitC(args, ['rev-parse', '--git-path', 'info/exclude'], null, {})
    const said = asked.stdout.trim()
    if (asked.exitCode !== 0 || said.length === 0) {
      const why = asked.stderr.trim()
      return {
        ok: false, error: 'git-path-failed', noGit: gitMissing(asked), repo: root.repo,
        stderr: '问不出这个仓库的 info/exclude 在哪：'
          + (why.length > 0 ? why : 'git rev-parse --git-path info/exclude 没有给出路径')
          + ' —— 没有做任何改动',
      }
    }
    const looksAbsolute = said.charAt(0) === '/' || /^[A-Za-z]:[\/\\]/.test(said) || said.charAt(0) === '\\'
    absolute = fileOpCollapse(looksAbsolute === true ? said : fileOpJoin(root.absolute, said))
    fileRel = fileOpRelativeTo(root.absolute, absolute)
  } else {
    fileRel = ignoreFileRelFor(guard.rel, scope)
    absolute = fileOpJoin(root.absolute, fileRel)
  }

  const existing = await fileOpReadText(impl, absolute, args)
  if (existing.ok !== true) return existing
  const appendText = ignoreAppendText(existing.text, rule)
  /* created 说的是「这条规则是这次新写进去的」：同一行已经在文件里（去首尾空白比较）
     时一个字都不写、答 created:false —— 客户端按它决定提示条说「已写入」还是「已经
     在了」。fileCreated 另说「这个忽略文件是这次新建的」（第一次在某个目录里添加
     忽略时它在，两件事都会是真的）。 */
  const reply = {
    ok: true, repo: root.repo, path: guard.rel, dir: isDir, scope: scope,
    file: fileRel, fileAbsolute: absolute, rule: rule,
    created: appendText.length > 0,
    fileCreated: existing.exists !== true,
  }
  if (appendText.length === 0) return reply
  const wrote = await fileOpAppendText(impl, absolute, appendText, args)
  if (wrote.ok !== true) return wrote
  /* 被忽略的未跟踪路径会从变更树里消失，缓存里那份 status 立刻过期。 */
  invalidateRepo(root.repo)
  return reply
}

/* ── file/rename：只改这一层目录下的名字（纯文件系统改名，不走 git） ──

   语义边界写在名字里：目标 = 同一层的目录 + 新名字，所以不可能跨目录移动；新名字
   过 renameNameProblem（与客户端浮层同一份判断）。已存在的目标一律拒绝 —— rename(2)
   在 POSIX 上会静默覆盖同名文件，那是一次不可撤销的数据丢失，不能用「git 会显示
   删除 + 未跟踪」来掩饰。

   已跟踪的文件被改名后 git 会显示成「删除 + 新的未跟踪」——这是预期（菜单 title 与
   成功提示里都说了），这里不试图用 git mv 掩盖：git mv 只对已跟踪的路径有效，而这一
   项对未跟踪的文件、对整个目录都要同样好使。 */
async function renamePathRun(input) {
  const guard = guardRepoPath(input != null ? input.path : null)
  if (guard.ok !== true) return fileOpFail('invalid-path', guard.why)
  const name = input != null && isStr(input.name) ? input.name : ''
  const nameWhy = renameNameProblem(name)
  if (nameWhy.length > 0) return fileOpFail('bad-value', nameWhy + ' —— 没有做任何改动')
  /* 名字叫 .git 与「路径落在 .git 里」是同一件事的两种写法：在某一层造出一个 .git
     就等于在那里凭空长出一个版本库根，git 从此把这一片当嵌套仓库看 —— 守卫认的是
     「不许碰 .git」，目标名字也得一样严。 */
  if (name.toLowerCase() === '.git') {
    return fileOpFail('bad-value', '新名字不能是 .git —— 那会在这一层长出一个版本库的根，没有做任何改动')
  }
  const root = fileOpRootOf(input)
  if (root.ok !== true) return root
  const args = argsFor(input)
  /* 同 file/ignore：这个仓库在不在本机 × 本机有没有 fsp，定一次往下传。 */
  const impl = fileOpImplOf(root.remote, fileOpHasFsp())
  const dir = ignoreDirOf(guard.rel)
  const toRel = dir.length > 0 ? dir + '/' + name : name
  if (toRel === guard.rel) return fileOpFail('same-name', '新名字和现在一样，没有要改的东西')
  const fromAbsolute = fileOpJoin(root.absolute, guard.rel)
  const toAbsolute = fileOpJoin(root.absolute, toRel)

  const source = await fileOpProbe(impl, fromAbsolute, args)
  if (source.ok !== true) return source
  if (source.exists !== true) {
    return fileOpFail('missing', guard.rel + ' 已经不在了（可能刚被别的操作动过）—— 没有做任何改动')
  }
  const target = await fileOpProbe(impl, toAbsolute, args)
  if (target.ok !== true) return target
  if (target.exists === true) {
    return fileOpFail('target-exists', toRel + ' 已经存在 —— 这一项只改名、不覆盖，没有做任何改动')
  }
  const moved = await fileOpRename(impl, fromAbsolute, toAbsolute, args)
  if (moved.ok !== true) return moved
  invalidateRepo(root.repo)
  return {
    ok: true, repo: root.repo,
    from: guard.rel, to: toRel, name: name,
    dir: source.kind === 'dir',
    absolute: toAbsolute,
  }
}

/* ── file/remove：直接删掉（文件 unlink / 目录连同里面递归删） ──

   与「删除所选更改（git clean -fd）」的分工写在菜单 title 里：那一项只动未跟踪的
   路径、走 git；这一项是纯文件系统删除，已跟踪的也删（删完 git 会显示成删除）。 */
async function removePathRun(input) {
  const guard = guardRepoPath(input != null ? input.path : null)
  if (guard.ok !== true) return fileOpFail('invalid-path', guard.why)
  const root = fileOpRootOf(input)
  if (root.ok !== true) return root
  const args = argsFor(input)
  /* 同 file/ignore：这个仓库在不在本机 × 本机有没有 fsp，定一次往下传。 */
  const impl = fileOpImplOf(root.remote, fileOpHasFsp())
  const absolute = fileOpJoin(root.absolute, guard.rel)
  const probe = await fileOpProbe(impl, absolute, args)
  if (probe.ok !== true) return probe
  if (probe.exists !== true) {
    return fileOpFail('missing', guard.rel + ' 已经不在了（可能刚被别的操作删掉）—— 没有做任何改动')
  }
  const removed = await fileOpRemove(impl, absolute, probe.kind, args)
  if (removed.ok !== true) return removed
  invalidateRepo(root.repo)
  return { ok: true, repo: root.repo, path: guard.rel, removed: probe.kind, absolute: absolute }
}
