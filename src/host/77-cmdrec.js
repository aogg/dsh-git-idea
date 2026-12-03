/* ─────────────── 面板自己的命令记录器 ───────────────
 *
 * 「命令」页就是这一片记下来的东西：这个 git 面板自己跑过的 git 命令。两条来源：
 *
 * · 变更类（改仓库的那些：暂存、提交、切换、推送……）由调用点用 cmdrecBegin /
 *   cmdrecFinish 或 cmdrecGit 包着记 —— 只有调用点知道这句命令在干什么，所以中文
 *   描述（desc）与「一次操作一行」的口径都由它给。
 * · 读类（log / status / diff / show / for-each-ref / worktree list / rev-list /
 *   shortlog / blame……）统一在中央执行层（10-shell.js 的 shellGit，git / gitC /
 *   gitNet 三个包装都过它）挂钩。读没有调用点描述可借，按子命令起名（下面那张
 *   cmdrecReadDesc 表），调用点也可以用 options.label 覆盖。
 *
 * 「不重复记」的判据只有一条：**当前是否在某个变更作用域里**。cmdrecBegin 会打开
 * 作用域（cmdrecFinish 关掉），中央层发现已经开着就不记 —— 这一次已经由外层按
 * 「一次操作一行」记过了，带着它更准确的中文 desc 与起止耗时；再记一条读就变成
 * 同一条命令两行。作用域按异步执行的生命周期用 try/finally 关（68-detail 的
 * panelMutate、78-actions 的 quickRun、cmdrecGit 三处），命令中途抛错也不会把
 * 后面的读全吞掉。
 *
 * 内存与持久化都读写分离：
 *
 * · 内存是两环（变更 2000 / 读 2000）。合成一个环的话，读会把变更挤掉 —— watcher
 *   一忙，整页就只剩读记录，而读者最想回看的恰好是变更。两环各自淘汰，互不侵占。
 * · 文件也是两份 JSONL：变更沿用 dsh-git-idea.commands.jsonl（旧文件就是它，旧行
 *   没有 kind 字段，读入按变更算 —— 向后兼容），读另开
 *   dsh-git-idea.commands-read.jsonl。体积上限各自沿用 600KB 截回 400KB，读文件
 *   再大也挤不掉变更文件。读侧把两份文件尾部与两环合成一份，按 time 降序去重。
 *
 * 其余刻意的取舍（与上一版一致）：
 *
 * · 持久化经 invoke（shell）而不是文件服务 —— 与 70-config.js 的配置文件同一个
 *   理由：这份文件住在部署的配置目录（任何工作区之外），按工作区发策略的文件服务
 *   写不进去。追加失败只记日志，内存照常工作 —— 持久化本来就是尽力而为。
 * · 退出码不重写原行，追加一条 {cmdrec:'exit', id, exitCode} 更新行 —— 追加是这条
 *   通道唯一的写法（并发安全、不用读改写），读侧（cmdrecParseTail）把同 id 的更新
 *   合回起点行。
 * · 落盘不在 git 执行的路上 —— 记一条只是进内存队列，一个 shell 也不多起。行由
 *   两个免费时机冲出去：下一次读命令记录（cmdrecPanelRows）顺手冲一次，或 10 秒
 *   没有新记录的定时器到点。宿主常驻时最多晚 10 秒，等不等到都不影响内存这份
 *   事实源。
 * · 不记非 git 的东西：gh 命令、文件重命名 / 删除、插件配置写入都不经过这里；
 *   74-identity 的 `git config <键> <值>`（改配置）由中央层按形状跳过（见
 *   cmdrecConfigWrites），配置读取照常是读记录。 */

/* 每一类自己的环形上限与一页的 limit 封顶（76-cmdlog.js 的 CMDLOG_LIMIT_MAX）
   同一个数：一页最多也就看这么多，再多是给合并去重留的余量，不是给屏幕的。 */
const CMDREC_MAX = 2000
const CMDREC_COMMAND_MAX = 2000
const CMDREC_DESC_MAX = 120
/* 持久化文件的体积管理：每份超过约 600KB 就截回最近 400KB（tail 保尾，旧命令
   让位）；平时不查体积 —— 每累计写了约 256KB 才问一次，省得每条记录多付一个进程。 */
const CMDREC_FILE_MAX_BYTES = 614400
const CMDREC_FILE_KEEP_BYTES = 409600
const CMDREC_TRIM_CHECK_BYTES = 262144
/* 读侧一次每份文件最多带多少行：去重靠它和内存对齐，也给 limit 的合并留出余量。 */
const CMDREC_TAIL_LINES = 2000
/* 变更文件沿用旧名字（旧版本只有它，里面的行没有 kind，按变更读入）；读文件另开
   一份，两个文件各自截断、互不牵连。 */
const CMDREC_CHANGES_FILE = 'dsh-git-idea.commands.jsonl'
const CMDREC_READS_FILE = 'dsh-git-idea.commands-read.jsonl'

/* 两个环：kind 只决定进哪一个。 */
const cmdrecRings = { change: [], read: [] }
let cmdrecSeq = 0
/* 待写队列按目的文件分开，但共用一枚定时器：一次冲刷把两边一次发完（一个进程）。 */
const cmdrecPending = { change: [], read: [] }
let cmdrecFlushTimer = null
let cmdrecWritten = { change: 0, read: 0 }
let cmdrecFileCache
let cmdrecDirTried = false
/* 变更作用域的深度（不是布尔：嵌套时内层结束后外层仍在）。只有变更记录会动它。 */
let cmdrecScopeDepth = 0

/* 待写队列与它的单例定时器：10 秒没有新记录就把攒下的行一次冲出去。unref 让宿主
   进程退出时不为它等待 —— 记录的持久化不值得拖住任何人。 */
const CMDREC_FLUSH_MS = 10000

function cmdrecQueue(line, kind) {
  const target = kind === 'read' ? cmdrecPending.read : cmdrecPending.change
  target.push(line)
  if (cmdrecFlushTimer !== null) return
  cmdrecFlushTimer = setTimeout(function () { cmdrecFlushTimer = null; cmdrecFlush() }, CMDREC_FLUSH_MS)
  if (typeof cmdrecFlushTimer.unref === 'function') cmdrecFlushTimer.unref()
}

/* liveHub 由真包的 pkg 前奏提供；bridge 版（build.mjs 的 dist/host.js）没有 pkg 层，这里
   靠 typeof 守卫安静地退化成无推送 —— 面板记录本身两种构建都在。 */
function liveSend(payload) {
  if (typeof liveHub === 'undefined' || liveHub == null) return
  liveHub.send(payload)
}

/* 记录文件与插件配置文件（70-config.js 的 configPath）同目录：记录跟着部署走，
   而不是跟着某个工作区。 */
async function cmdrecFiles() {
  if (cmdrecFileCache !== undefined) return cmdrecFileCache
  const path = await configPath()
  if (path === null) {
    cmdrecFileCache = null
    return cmdrecFileCache
  }
  const dir = path.slice(0, path.lastIndexOf('/'))
  cmdrecFileCache = {
    dir: dir,
    change: dir + '/' + CMDREC_CHANGES_FILE,
    read: dir + '/' + CMDREC_READS_FILE,
  }
  return cmdrecFileCache
}

/* 比较目录时尾部斜杠不作数：/x/y 与 /x/y/ 是同一个目录（记录里的 cwd 与工作区
   路径来自两个地方，尾巴上差一个斜杠是常事）。 */
function cmdrecTrimSlash(path) {
  return path.length > 1 ? path.replace(/\/+$/, '') : path
}

/* 冲刷：把两份队列里攒下的行一次追加完（一条 printf、一次进程），然后照旧问一次
   体积。读侧（cmdrecPanelRows）进来先冲，文件与内存不脱节；这里的任何故障都只记
   日志 —— 读命令记录不该被一条写失败的记录绊倒，内存照常工作。 */
async function cmdrecFlush() {
  if (cmdrecPending.change.length === 0 && cmdrecPending.read.length === 0) return
  if (cmdrecFlushTimer !== null) {
    clearTimeout(cmdrecFlushTimer)
    cmdrecFlushTimer = null
  }
  const batches = { change: cmdrecPending.change, read: cmdrecPending.read }
  cmdrecPending.change = []
  cmdrecPending.read = []
  try {
    await cmdrecAppendLines(batches)
  } catch (error) {
    console.error('dsh-git-idea: 面板命令记录写盘失败（内存记录不受影响）', String(error))
  }
}

/* 追加若干行 JSONL（两份文件合成一条命令：一次 mkdir、两次 printf）。配置目录
   大概率已经在（配置文件就住在那里）；第一次写顺手 mkdir -p 一回，之后不再付这个
   进程。某一边没有行就一个字节都不碰那一边。 */
async function cmdrecAppendLines(batches) {
  const files = await cmdrecFiles()
  if (files === null) return
  const changeText = batches.change.join('')
  const readText = batches.read.join('')
  if (changeText.length === 0 && readText.length === 0) return
  const first = cmdrecDirTried !== true
  cmdrecDirTried = true
  let script = first === true ? 'mkdir -p ' + shq(files.dir) + ' && ' : ''
  if (changeText.length > 0) script += 'printf %s ' + shq(changeText) + ' >> ' + shq(files.change) + '\n'
  if (readText.length > 0) script += 'printf %s ' + shq(readText) + ' >> ' + shq(files.read) + '\n'
  const wrote = await invoke(script, {}, null, { timeoutMs: 10000 })
  if (wrote.exitCode !== 0) {
    console.error('dsh-git-idea: 面板命令记录写不进 ' + files.dir + '（内存记录不受影响）', wrote.stderr.slice(0, 200))
    return
  }
  if (changeText.length > 0) {
    cmdrecWritten.change += changeText.length
    if (cmdrecWritten.change >= CMDREC_TRIM_CHECK_BYTES) {
      cmdrecWritten.change = 0
      await cmdrecTrimFile(files.change, {})
    }
  }
  if (readText.length > 0) {
    cmdrecWritten.read += readText.length
    if (cmdrecWritten.read >= CMDREC_TRIM_CHECK_BYTES) {
      cmdrecWritten.read = 0
      await cmdrecTrimFile(files.read, {})
    }
  }
}

/* 体积检查：`cat | wc -c` 而不是 `wc -c <` —— 文件不在时前者安静地给 0，后者往外蹦
   一句错。超限就 tail 保尾，mv 原子替换；截不动（只读目录）只记日志，继续追加。
   两份文件各查各的：读文件再大也只截它自己，变更文件不受牵连。 */
async function cmdrecTrimFile(file, args) {
  const trimmed = await invoke(
    's=$(cat ' + shq(file) + ' 2>/dev/null | wc -c); if [ "$s" -gt ' + String(CMDREC_FILE_MAX_BYTES) + ' ]; then '
      + 'tail -c ' + String(CMDREC_FILE_KEEP_BYTES) + ' ' + shq(file) + ' > ' + shq(file + '.t')
      + ' && mv ' + shq(file + '.t') + ' ' + shq(file) + '; fi\n',
    args, null, { timeoutMs: 10000 })
  if (trimmed.exitCode !== 0) {
    console.error('dsh-git-idea: 面板命令记录截断失败（继续追加）', trimmed.stderr.slice(0, 200))
  }
}

/* 命令开始：进对应的环、广播、起点行进待写队列（此刻就定稿 —— exitCode 为 null 的
   「运行中」行，不随 entry 之后被 cmdrecFinish 改写）。kind 只认 'read'，其余全是
   'change'（旧调用点不传，行为与从前一致）。 */
function cmdrecBegin(input, desc, command, cwd, kind) {
  const type = kind === 'read' ? 'read' : 'change'
  cmdrecSeq += 1
  const entry = {
    id: 'p' + String(Date.now()) + '-' + String(cmdrecSeq) + '-' + Math.random().toString(36).slice(2, 6),
    time: Date.now(),
    command: isStr(command) ? (command.length > CMDREC_COMMAND_MAX ? command.slice(0, CMDREC_COMMAND_MAX) : command) : '',
    description: isStr(desc) && desc.length > 0 ? (desc.length > CMDREC_DESC_MAX ? desc.slice(0, CMDREC_DESC_MAX) : desc) : '面板操作',
    cwd: isStr(cwd) && cwd.length > 0 ? cwd : '',
    exitCode: null,
    source: 'panel',
    sessionId: input != null && isStr(input.sessionId) ? input.sessionId : '',
    kind: type,
  }
  const ring = type === 'read' ? cmdrecRings.read : cmdrecRings.change
  ring.push(entry)
  if (ring.length > CMDREC_MAX) ring.splice(0, ring.length - CMDREC_MAX)
  /* 变更作用域从这里开始，到 cmdrecFinish 结束。读记录不动它 —— 它只是记录，
     不会让嵌套的变更命令被误判成「已在作用域里」。 */
  if (type === 'change') cmdrecScopeDepth += 1
  liveSend(JSON.stringify({ kind: 'cmdlog-start', entry: entry }))
  cmdrecQueue(JSON.stringify(entry), type)
  return entry
}

/* 命令结束：补退出码与耗时、广播、退出码更新行进待写队列（同 id 合回起点行由
 * 读侧做）。耗时是这里的第四个事实（起止都在手上，Date.now() 一减就有）：live
 * 推送带 ms（客户端在命令页就地画耗时，老客户端不认这个字段也不碍事）；内存里
 * 的 entry 同步补上（本会话的答复直接带着它）；文件里的更新行也带 ms（读侧
 * cmdrecParseTail 合回起点行，换会话/重启后翻旧账照样有）。 */
function cmdrecFinish(entry, exitCode) {
  if (entry == null) return
  entry.exitCode = typeof exitCode === 'number' ? exitCode : null
  entry.durationMs = Math.max(0, Date.now() - entry.time)
  if (entry.kind !== 'read') cmdrecScopeDepth = Math.max(0, cmdrecScopeDepth - 1)
  liveSend(JSON.stringify({ kind: 'cmdlog-exit', id: entry.id, exitCode: entry.exitCode, ms: entry.durationMs }))
  cmdrecQueue(JSON.stringify({ cmdrec: 'exit', id: entry.id, exitCode: entry.exitCode, ms: entry.durationMs }),
    entry.kind === 'read' ? 'read' : 'change')
}

/* switchBranch（66-refs.js）这类不经 panelMutate 的变更入口：把它们手里那次 git 调用
   原样包上记录 —— 跑什么、结果是什么都由调用方说了算，这里只管开始/结束两笔。
   中途抛错也要关作用域（否则后面所有读都会被误判成「已在变更里」而记不上）。 */
async function cmdrecGit(input, desc, argv, run) {
  const entry = cmdrecBegin(input, desc, gitExe + ' ' + argv.join(' '), repoFrom(input, null))
  let result
  try {
    result = await run()
  } catch (error) {
    cmdrecFinish(entry, null)
    throw error
  }
  cmdrecFinish(entry, result != null ? result.exitCode : null)
  return result
}

/* ── 中央执行层用的读记录 ──
 *
 * 10-shell.js 的 shellGit（git / gitC / gitNet 三个包装的共同实现）在每条命令真正
 * 执行前调 cmdrecRecordRead：
 *   · 已经在一个变更作用域里 → 返回 null，外层那次记录就是这条命令的唯一一行；
 *   · 否则按子命令起个中文名，记一条 kind:'read'。
 * 这里只碰内存队列，一个 shell 都不起 —— 记命令不许给命令本身收过路费。
 */

/* git 全局选项里会「吃掉一个值」的那几个，找子命令时要跳过去。`--git-dir=x`
   这种等号形状本身就是一段，不用单独跳值。 */
function cmdrecSubcommand(argv) {
  let i = 0
  while (i < argv.length) {
    const one = argv[i]
    if (one === '-c' || one === '-C' || one === '--git-dir' || one === '--work-tree'
      || one === '--exec-path' || one === '--namespace' || one === '--config-env') {
      i += 2
      continue
    }
    if (one.charAt(0) === '-') {
      i += 1
      continue
    }
    return one
  }
  return ''
}

/* `git config` 的写形态（74-identity.js 改 user.name 之类）不进这一页：它是设置
   动作，不是仓库内容；读形态（--get / --list / 一个键名）照常按「读配置」记。
   判定只看子命令之后的选项与位置参数，够覆盖插件自己发的形状。 */
function cmdrecConfigWrites(argv) {
  let after = false
  let positional = 0
  for (let i = 0; i < argv.length; i += 1) {
    const one = argv[i]
    if (after !== true) {
      if (one === 'config') after = true
      continue
    }
    if (one === '--get' || one === '--get-all' || one === '--get-regexp' || one === '--get-urlmatch'
      || one === '--list' || one === '-l') return false
    if (one === '--unset' || one === '--unset-all' || one === '--add' || one === '--replace-all'
      || one === '--rename-section' || one === '--remove-section' || one === '--edit' || one === '-e') return true
    if (one === '--file' || one === '-f' || one === '--blob' || one === '--type'
      || one === '--default' || one === '--comment') {
      i += 1
      continue
    }
    if (one.charAt(0) === '-') continue
    positional += 1
  }
  return positional >= 2
}

/* 读命令的中文名：中央层不知道调用点的意图，按子命令给一个能读的名字；调用点
   可以用 options.label 覆盖。未知子命令回退成命令名本身 —— 宁可用英文单词，也不
   编一个可能错的解释。 */
function cmdrecReadDesc(argv) {
  const sub = cmdrecSubcommand(argv)
  if (sub === 'worktree') {
    for (let i = 0; i < argv.length; i += 1) if (argv[i] === 'list') return '列工作区'
    return '读工作区'
  }
  if (sub === 'remote') return '读远端'
  if (sub === 'tag') return '读标签'
  if (sub === 'branch') return '读分支'
  const table = {
    log: '看提交历史',
    status: '看工作区状态',
    diff: '看差异',
    show: '看提交内容',
    'for-each-ref': '读分支树',
    'rev-list': '数领先落后',
    shortlog: '列作者',
    blame: '逐行追溯',
    'rev-parse': '解析引用',
    'ls-files': '列文件',
    'cat-file': '读对象',
    'show-ref': '核对引用',
    'symbolic-ref': '读 HEAD',
    'merge-base': '找共同祖先',
    'name-rev': '反查引用',
    var: '读身份',
    config: '读配置',
    'ls-remote': '列远端引用',
    describe: '描述引用',
    grep: '搜内容',
    'check-ignore': '查忽略',
    'check-attr': '查属性',
    'count-objects': '数对象',
    fsck: '检查仓库',
    'verify-pack': '校验包',
    'pack-refs': '整理引用',
    'merge-tree': '预演合并',
  }
  return table[sub] !== undefined ? table[sub] : sub
}

/* 中央层入口：返回一条「运行中」的读记录，或 null（不该记）。记与不记的全部判据
   都在这里，10-shell.js 只负责在命令前后调用 cmdrecFinish。 */
function cmdrecRecordRead(input, argv, exec, options) {
  const opts = options == null ? {} : options
  if (opts.record === false) return null
  if (cmdrecScopeDepth > 0) return null
  const sub = cmdrecSubcommand(argv)
  if (sub.length === 0) return null
  if (sub === 'config' && cmdrecConfigWrites(argv) === true) return null
  const label = isStr(opts.label) && opts.label.trim().length > 0
    ? opts.label.trim()
    : cmdrecReadDesc(argv)
  return cmdrecBegin(input, label, gitExe + ' ' + argv.join(' '), workdirFor(input, exec), 'read')
}

/* ── 读侧：内存两环 + 两份文件尾部合成一份 ── */

/* 持久化文件的尾部 + 内存缓冲。同一 id 两边都有时以内存为准（它带着本会话最新的
   退出码），文件只补内存里没有的旧记录。两份文件各带自己的总行数标记，任一份被
   尾部截过都算 clipped。 */
async function cmdrecPanelRows() {
  const rows = []
  for (let i = 0; i < cmdrecRings.change.length; i += 1) rows.push(Object.assign({}, cmdrecRings.change[i]))
  for (let i = 0; i < cmdrecRings.read.length; i += 1) rows.push(Object.assign({}, cmdrecRings.read[i]))
  const files = await cmdrecFiles()
  if (files === null) return { rows: rows, clipped: false }
  /* 读之前先把待写队列冲出去：文件尽快跟上内存，尾部这份也读到最新的行。冲刷失败
     不拦读 —— 它自己的失败已经记过日志了。 */
  await cmdrecFlush()
  /* 两份文件一份脚本读完：每份先给 `C:` / `D:` 头（带文件总行数），再 tail 尾部
     2000 行。头部之间插一个空行，免得 change 尾部最后一行没有换行符时把 `D:` 标记
     粘到同一行上；解析侧本来就跳过空行。尾部截过没截过（clipped）由总行数与
     2000 对比得出，与 72-gitbin.js 面板脚本的 marker 约定同款。 */
  const probe = await invoke(
    'printf \'C:%s\\n\' "$(cat ' + shq(files.change) + ' 2>/dev/null | wc -l)"\n'
      + 'tail -n ' + String(CMDREC_TAIL_LINES) + ' ' + shq(files.change) + ' 2>/dev/null\n'
      + 'printf \'\\nD:%s\\n\' "$(cat ' + shq(files.read) + ' 2>/dev/null | wc -l)"\n'
      + 'tail -n ' + String(CMDREC_TAIL_LINES) + ' ' + shq(files.read) + ' 2>/dev/null\n',
    {}, null, { timeoutMs: 10000 })
  if (probe.exitCode !== 0 || probe.stdout.length === 0) return { rows: rows, clipped: false }
  const tail = cmdrecParseTail(probe.stdout)
  const seen = {}
  for (let i = 0; i < rows.length; i += 1) seen[rows[i].id] = true
  for (let i = 0; i < tail.rows.length; i += 1) {
    if (seen[tail.rows[i].id] !== true) rows.push(tail.rows[i])
  }
  return { rows: rows, clipped: tail.clipped }
}

/* 尾部文本 → 记录行。宽容解析：半行、坏 JSON 一律跳过（追加写入断在半路是这条通道
   的常态，不是错误）；退出码更新行合回同 id 的起点行，合成最终态。
 *
 * kind 的向后兼容：旧文件里的行没有这个字段，按变更算；读文件里的行正常都带着
 * kind:'read'。万一某行缺字段，就按它所在的段（C 段 / D 段）补 —— 两个来源都不丢。 */
function cmdrecParseTail(stdout) {
  const lines = stdout.split('\n')
  let totalChange = -1
  let totalRead = -1
  let segment = 'change'
  const starts = []
  const exits = {}
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.length === 0) continue
    if (line.indexOf('C:') === 0) {
      const asked = parseInt(line.slice(2), 10)
      if (isNaN(asked) === false) totalChange = asked
      segment = 'change'
      continue
    }
    if (line.indexOf('D:') === 0) {
      const asked = parseInt(line.slice(2), 10)
      if (isNaN(asked) === false) totalRead = asked
      segment = 'read'
      continue
    }
    let raw = null
    try {
      raw = JSON.parse(line)
    } catch (error) {
      raw = null
    }
    if (raw == null || typeof raw !== 'object') continue
    if (raw.cmdrec === 'exit' && isStr(raw.id)) {
      exits[raw.id] = {
        exitCode: typeof raw.exitCode === 'number' ? raw.exitCode : null,
        /* 老记录（加上耗时列之前写的）没有 ms：null 就是「不知道」，UI 画 —。 */
        ms: typeof raw.ms === 'number' ? raw.ms : null,
      }
      continue
    }
    if (isStr(raw.id) === false) continue
    starts.push({
      id: raw.id,
      time: typeof raw.time === 'number' ? raw.time : (Date.parse(raw.time) || 0),
      command: isStr(raw.command) ? raw.command : '',
      description: isStr(raw.description) ? raw.description : '',
      cwd: isStr(raw.cwd) ? raw.cwd : '',
      exitCode: typeof raw.exitCode === 'number' ? raw.exitCode : null,
      durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : null,
      source: 'panel',
      sessionId: isStr(raw.sessionId) ? raw.sessionId : '',
      kind: raw.kind === 'read' ? 'read' : (raw.kind === 'change' ? 'change' : segment),
    })
  }
  for (let i = 0; i < starts.length; i += 1) {
    if (Object.prototype.hasOwnProperty.call(exits, starts[i].id)) {
      starts[i].exitCode = exits[starts[i].id].exitCode
      if (exits[starts[i].id].ms !== null) starts[i].durationMs = exits[starts[i].id].ms
    }
  }
  return { rows: starts, clipped: totalChange > CMDREC_TAIL_LINES || totalRead > CMDREC_TAIL_LINES }
}

/* 命令页按工作区看，面板行却可能落在多仓库清单里的任何一个仓库上：本会话发的一律
    算（sessionId 对得上），别的工作区面板发的只按目录归位 —— 两个都套不上才丢。 */
function cmdrecScopeRows(rows, sessionId, workspace) {
  const out = []
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]
    if (isStr(sessionId) && sessionId.length > 0 && row.sessionId === sessionId) {
      out.push(row)
      continue
    }
    const at = isStr(row.cwd) ? row.cwd.trim() : ''
    /* 目录量不出来的行不悄悄吞：宁可多显示一条，不无故少一条。 */
    if (at.length === 0 || cmdrecTrimSlash(at) === cmdrecTrimSlash(workspace)) out.push(row)
  }
  return out
}

/* 若干份列表 → 一份：按 time 降序，有 id 的按 id 去重（内存与文件尾部各一份是常态，
   留的是新的那条 —— 它带着最新的退出码）。没有 id 的行照单全收：那种行不该存在，
   真混进来时宁可多画一条，也不要凭一把猜的 key 吞掉别人。 */
function cmdrecMerge(lists) {
  const all = []
  for (let i = 0; i < lists.length; i += 1) {
    const list = lists[i]
    if (Array.isArray(list) === false) continue
    for (let j = 0; j < list.length; j += 1) all.push(list[j])
  }
  all.sort(function (a, b) { return (parseFloat(b.time) || 0) - (parseFloat(a.time) || 0) })
  const seen = {}
  const out = []
  for (let i = 0; i < all.length; i += 1) {
    const one = all[i]
    if (one != null && isStr(one.id)) {
      if (seen[one.id] === true) continue
      seen[one.id] = true
    }
    out.push(one)
  }
  return out
}
