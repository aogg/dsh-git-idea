/* ── 忽略规则行与改名名字校验：宿主写盘与客户端菜单共用的同一份实现 ──

   为什么这一个片段要拼进两个产物（build.mjs 的 TARGETS 里 dist/host.js 与
   dist/client.js 都列它）：

     · 宿主必须自己把规则行算出来再落盘 —— 不能信客户端递上来的字符串（那等于
       让浏览器决定往哪个文件的哪一行写什么）。
     · 客户端的菜单 title 又必须一字不差地说出「写进哪个文件、规则原文是什么」
       （本项目的规矩：悬停里说清这件事）；title 是渲染期同步算的，没有时机去问
       宿主。
     · 两处各写一份实现，第一次改规则（多转义一个字符、补一个尾斜杠）就会分叉：
       title 承诺的规则和真正落盘的不是同一条，而且没人会发现。

   所以规则只有这一份，两个产物各拼一次。里面只放纯函数 —— 不碰 React、不碰
   node（片段所在的函数体在桥版里没有那些 import），单元测试可以整段取出来单独跑。

   规则表（gitignore(5) 的语义，逐条对应下面 ignoreRuleLine 的每一行）：
     1. 目标路径相对 **那条 .gitignore 所在目录** 计算，统一用正斜杠；
     2. 以 / 开头锚定 —— 否则同名文件在更深的目录里会被同一个模式一起误伤；
     3. 目录补尾斜杠（行上的 dir: true，或路径本身以 / 结尾）；
     4. glob 元字符（* ? [ ]）与反斜杠各前置一个反斜杠；
     5. 整行以 # 或 ! 开头时整行再前置反斜杠（锚定之后这条不会触发，但规则本身
        写着它 —— 未锚定的调用方复用这个函数时也得对）；
     6. 行尾空格各前置一个反斜杠（gitignore 会把行尾的空白吃掉，不转义就等于
        规则和文件名都少了一截）。 */

/* 路径所在的目录：仓库内相对、正斜杠、不带尾斜杠；文件就在仓库根时答 ''。
   忽略规则里「在当前目录添加」的「这个目录」、重命名的「只改这一层」，都从这里落。 */
function ignoreDirOf(relPath) {
  const slashed = String(relPath == null ? '' : relPath).replace(/\\/g, '/').replace(/\/+$/, '')
  const cut = slashed.lastIndexOf('/')
  return cut < 0 ? '' : slashed.slice(0, cut)
}

/* gitignore 模式里的元字符：各前置一个反斜杠。单遍扫，反斜杠自己也在表里 ——
   先转义它、再转义别人，否则「转义反斜杠」那一下补出来的反斜杠会被第二遍再转
   一次（\\ 变成 \\\\）。 */
function ignoreEscapePattern(value) {
  const text = String(value == null ? '' : value)
  let out = ''
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i)
    if (ch === '\\' || ch === '*' || ch === '?' || ch === '[' || ch === ']') out += '\\'
    out += ch
  }
  return out
}

/* 目标相对「忽略文件所在目录」的那一段：不在那个目录之下（调用方给错了目录）
   就退回整条路径 —— 少写一段前缀总比写一条指错地方的规则好。 */
function ignoreRelativePart(targetRel, scopeDirRel) {
  const target = String(targetRel == null ? '' : targetRel).replace(/\\/g, '/').replace(/\/+$/, '')
  const scopeDir = String(scopeDirRel == null ? '' : scopeDirRel)
    .replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  if (scopeDir.length === 0) return target
  if (target === scopeDir) return target
  if (target.indexOf(scopeDir + '/') === 0) return target.slice(scopeDir.length + 1)
  return target
}

/* 规则行的算法本体。参数：
     targetRel   — 目标在仓库里的相对路径（正斜杠；结尾带不带 / 都行）
     scopeDirRel — 目标忽略文件（.gitignore）所在目录在仓库里的相对路径，仓库根 = ''
     isDir       — 这一行是目录（目录补尾斜杠，git 才按「整片忽略」处理）
   返回带锚定与转义的整行原文，例如 '/src/a/b.txt'、'/a/'。 */
function ignoreRuleLine(targetRel, scopeDirRel, isDir) {
  const relative = ignoreRelativePart(targetRel, scopeDirRel)
  let line = ignoreEscapePattern(relative)
  if (isDir === true) line += '/'
  /* 行尾空格要等尾斜杠补完再处理：只有真的落在行尾的空白才会被 gitignore 吃掉。 */
  line = line.replace(/( +)$/, function (spaces) { return spaces.replace(/ /g, '\\ ') })
  /* 锚定：整行以 / 开头 = 相对这个忽略文件所在的目录，不再向更深层匹配。 */
  line = '/' + line
  /* 规则写着「行首以 # 或 ! 开头时整行前置反斜杠」；锚定之后这一支不会成立，
     留着是因为规则本身是一条语义（复用本函数但不锚定的调用方仍要对）。 */
  if (line.charAt(0) === '#' || line.charAt(0) === '!') line = '\\' + line
  return line
}

/* 忽略文件的仓库内相对路径（菜单 title 里说的「写到哪个文件」）：
     'root'    → 仓库根的 .gitignore
     'current' → 这一行所在目录的 .gitignore
     'exclude' → 这个仓库 git 目录下的 info/exclude（常规拼法；worktree / submodule
                 的真实位置只有 git rev-parse --git-path info/exclude 知道，宿主答复
                 里会给绝对路径） */
function ignoreFileRelFor(targetRel, scope) {
  if (scope === 'root') return '.gitignore'
  if (scope === 'exclude') return '.git/info/exclude'
  const dir = ignoreDirOf(targetRel)
  return (dir.length > 0 ? dir + '/' : '') + '.gitignore'
}

/* 文件里是不是已经有这一行：逐行去掉首尾空白后比。规则行前后的空白在 gitignore
   里没有意义（行尾空白还会被吃掉），所以「已经在了」按这个口径判 —— 不然同一
   条规则会因为多一个空格被重复写第二遍。 */
function ignoreRuleExists(existingText, rule) {
  const wanted = String(rule == null ? '' : rule).trim()
  if (wanted.length === 0) return false
  const lines = String(existingText == null ? '' : existingText).split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim() === wanted) return true
  }
  return false
}

/* 追加计划：返回「要追加的那段字节」。已经在了返回空串（一个字都不写）；
   否则返回规则行 + 换行，而原文件末尾没有换行时**先补一个换行**再写 —— 直接拼
   上去的规则会和最后一行连成一条，两个规则一起失效，而且从文件内容里一眼看不
   出来（这是本需求最容易写错的一步）。 */
function ignoreAppendText(existingText, rule) {
  const existing = String(existingText == null ? '' : existingText)
  if (ignoreRuleExists(existing, rule)) return ''
  const needsNewline = existing.length > 0 && existing.charAt(existing.length - 1) !== '\n'
  return (needsNewline ? '\n' : '') + String(rule) + '\n'
}

/* 只改名、不移动：新名字是一个「名字」，不是路径 —— / 与 \ 会被文件系统当成分隔
   符（等于偷偷跨目录移动），. 与 .. 指目录自己，首尾空白在 Windows 上会被悄悄
   吃掉（改完发现名字不是自己敲的那个）。客户端浮层与宿主守卫共用这一份判断，
   所以浮层里拦下的和宿主拒绝的是同一批名字。返回 '' 表示合法，否则是一句人话。 */
function renameNameProblem(rawName) {
  const name = String(rawName == null ? '' : rawName)
  if (name.length === 0) return '新名字是空的 —— 填一个再确定'
  if (name !== name.trim()) return '新名字的首尾不能是空白 —— 文件系统会把它悄悄吃掉，改完就不是你敲的那个名字了'
  if (name.indexOf('/') >= 0 || name.indexOf('\\') >= 0) return '新名字里不能有 / 或 \\ —— 这一项只改这一层目录下的名字，不跨目录移动'
  if (name === '.' || name === '..') return '「.」和「..」指的是目录本身，不能当名字'
  if (name.indexOf('\u0000') >= 0) return '新名字里不能有 NUL 字符'
  return ''
}
