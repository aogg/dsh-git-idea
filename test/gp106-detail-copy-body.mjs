/* ═══ gp106：提交详情右栏的两个复制键 ═══

   用户要的是两件小事，套件按四层把它们钉住：

   1. **纯函数**（52-detail.js 的 absoluteRepoPath / absolutePathLines /
      fullCommitMessage / treeFilePaths，源码级拆出来单测）：仓库根 + git 相对路径
      = 绝对路径，按仓库自己的分隔符接（POSIX 的 /、Windows 的 \ 或 /），末尾斜杠
      不会拼出双分隔符，盘根 'D:\' 与 POSIX 根 '/' 不会再补一个；仓库根为空时退化成
      相对路径（不拼假绝对路径）；行清单按传入顺序、去重、空路径跳过；提交信息 =
      标题 + 空行 + 正文、末尾空行去掉；整棵树的文件清单按文件树展示顺序（同级目录
      按名字排、目录段先于同级文件）、目录条目（'name/'）不进来。
   2. **结构**（面板世界渲染出来的 fiber 树）：「N 个文件」那一行变成「标题 + 复制
      键」的 flex 行；提交信息上方多一行「提交信息 + 复制键」，按钮在正文之上、不压
      字；两颗按钮的 title 各自说清复制的是什么。
   3. **行为**：点文件树的复制键，剪贴板拿到的是**仓库根 + 文件树全部文件**（一行
      一个，顺序与屏上一致）；点提交信息那颗，拿到的是 fullMessage（与 .dsh-git-msg
      框里的文本逐字相同）；成功后按钮旁说「已复制」；写剪贴板被拒时那句话给的是
      下一步（手动选中复制），且没有被拒的残文本进剪贴板；把目录折叠起来不影响复制
      的内容（折叠只是画法）；没有改动文件 / 没有提交信息时两颗按钮都置灰，点了不写
      剪贴板。
   4. **仓库根从哪来**：源码级断言面板把生效仓库当 repoPath 传进 CommitDetail 与
      RangeDetail（合并视图同款，顺带做），以及仓库根为空时 title 说的是「相对路径」。

   料是一份顺序被刻意打乱的文件清单（zz/top.txt、src/a.js、src/b.js、aaa.txt）：文件
   树展示顺序是 src/a.js、src/b.js、zz/top.txt、aaa.txt，与 detail.files 的顺序不同，
   复制内容的顺序因此是真的被断言过，不是碰巧一样。 */

const ROOT106 = new URL('../../', import.meta.url).pathname

/* ── 1. 纯函数：源码级拆出来求值（与 gp59 / gp86 同一套做法） ──

   52-detail.js 是一片「声明了一堆函数、被包进 client 大函数里」的源码：整片用
   new Function 求值，只把纯函数 return 出来。它们的函数体只用到 text，别的（h /
   React / copyTextToClipboard）都是别的函数体里的事，不会在这条路上被调用。 */
const detailSrc106 = fs.readFileSync(ROOT106 + 'src/client/52-detail.js', 'utf8')
const copyApi106 = new Function('text', detailSrc106 + '\nreturn {'
  + ' absoluteRepoPath: absoluteRepoPath, absolutePathLines: absolutePathLines,'
  + ' fullCommitMessage: fullCommitMessage, treeFilePaths: treeFilePaths }')(
  function (value) { return typeof value === 'string' ? value : '' })
const joinPath106 = copyApi106.absoluteRepoPath
const pathLines106 = copyApi106.absolutePathLines
const message106 = copyApi106.fullCommitMessage
const treePaths106 = copyApi106.treeFilePaths

console.log('')
console.log('== absoluteRepoPath：仓库根 + git 相对路径 ══')
ok('POSIX 仓库拼成绝对路径（/code/www/x + src/a.js）',
  joinPath106('/code/www/x', 'src/a.js') === '/code/www/x/src/a.js')
ok('POSIX 仓库末尾有斜杠也不会拼出双斜杠',
  joinPath106('/code/www/x/', 'src/a.js') === '/code/www/x/src/a.js')
ok('POSIX 仓库末尾多个斜杠一并去掉（不留空段）',
  joinPath106('/code/www/x///', 'src/a.js') === '/code/www/x/src/a.js')
ok('POSIX 根 / 不再补一个分隔符（不是 //a.js）',
  joinPath106('/', 'a.js') === '/a.js')
ok('Windows 反斜杠仓库用反斜杠接（D:\\code\\x + src/a.js）',
  joinPath106('D:\\code\\x', 'src/a.js') === 'D:\\code\\x\\src/a.js')
ok('Windows 正斜杠仓库用正斜杠接（D:/code/x）',
  joinPath106('D:/code/x', 'src/a.js') === 'D:/code/x/src/a.js')
ok('Windows 仓库末尾反斜杠不会拼出双反斜杠',
  joinPath106('D:\\code\\x\\', 'src/a.js') === 'D:\\code\\x\\src/a.js')
ok('Windows 盘根 D:\\ 不再补一个分隔符（不是 D:\\\\a.js）',
  joinPath106('D:\\', 'a.js') === 'D:\\a.js')
ok('文件路径本身一个字节都不动（分隔符原样、不改大小写）',
  joinPath106('D:\\Code\\X', 'src\\a.JS') === 'D:\\Code\\X\\src\\a.JS')
ok('仓库根为空：退化成相对路径（不拼假绝对路径）',
  joinPath106('', 'src/a.js') === 'src/a.js')
ok('仓库根与文件路径都为空：空串', joinPath106('', '') === '')
ok('文件路径为空：空串（不留下一条只剩仓库根的假路径）',
  joinPath106('/code/x', '') === '')

console.log('')
console.log('== absolutePathLines：顺序 / 去重 / 空项 ══')
ok('顺序就是传进来的顺序（调用方给的是文件树展示顺序）',
  pathLines106('/r', ['zz/top.txt', 'src/a.js', 'src/b.js', 'aaa.txt']).join('|')
    === '/r/zz/top.txt|/r/src/a.js|/r/src/b.js|/r/aaa.txt')
ok('同一条路径只出现一次（保首个位置）',
  pathLines106('/r', ['x.js', 'y.js', 'x.js']).join('|') === '/r/x.js|/r/y.js')
ok('空路径 / null / 缺项跳过，不留空行',
  pathLines106('/r', ['', 'a.js', null, undefined, 'b.js']).join('|') === '/r/a.js|/r/b.js')
ok('仓库根为空：整份清单都是相对路径',
  pathLines106('', ['src/a.js', 'b.js']).join('\n') === 'src/a.js\nb.js')
ok('清单为空：空数组（复制文本是空串，按钮自然置灰）',
  pathLines106('/r', []).length === 0 && pathLines106('/r', null).length === 0)

console.log('')
console.log('== fullCommitMessage：与 .dsh-git-msg 框里显示的文本一致 ══')
ok('只有标题：复制文本就是标题',
  message106({ subject: 'feat: x', body: '' }) === 'feat: x')
ok('标题 + 正文：中间一个空行',
  message106({ subject: 'feat: x', body: '第一行\n第二行' }) === 'feat: x\n\n第一行\n第二行')
ok('正文末尾的空行去掉（复制出来不带尾巴）',
  message106({ subject: 's', body: 'b\n\n\n' }) === 's\n\nb')
ok('标题末尾带空行时也去掉（不出现连续空行）',
  message106({ subject: 's\n\n', body: '' }) === 's')
ok('detail 为 null：空串（不崩）', message106(null) === '')
ok('subject / body 缺字段当空串（不拼出 "undefined"）',
  message106({}) === '' && message106({ subject: 'only' }) === 'only')

console.log('')
console.log('== treeFilePaths：文件树展示顺序，折叠与目录条目不参与 ══')
{
  /* 一棵手搭的树：同级目录 zz 先插入、src 后插入（展示时按名字排成 src 在前），
     src 里两个文件按 git 给的顺序（b.js 先、a.js 后），根上还有一个文件与一条
     目录条目（'dir/'，git 把未跟踪目录折叠成一条）。 */
  const treeNode = {
    children: {
      zz: { children: {}, leaves: [{ data: { path: 'zz/top.txt' } }] },
      src: { children: {}, leaves: [{ data: { path: 'src/b.js' } }, { data: { path: 'src/a.js' } }] },
    },
    leaves: [{ data: { path: 'root.txt' } }, { data: { path: 'dir/' }, dir: true }],
  }
  ok('目录段先于同级文件、同级目录按名字排（src/a.js src/b.js zz/top.txt root.txt）',
    treePaths106(treeNode).join('|') === 'src/b.js|src/a.js|zz/top.txt|root.txt')
  ok('目录条目（data.dir，形如 dir/）不是文件，不进清单',
    treePaths106(treeNode).indexOf('dir/') < 0)
  ok('空树：空数组', treePaths106({ children: {}, leaves: [] }).length === 0)
}

/* ── 2 ~ 3. 面板世界：真面板、真文件树、真提交信息框 ── */

console.log('')
console.log('== 面板世界：历史详情右栏的两颗复制键 ==')

/* 写剪贴板的桩：78-actions.js 的 copyTextToClipboard 先问 navigator.clipboard，
   被拒才落隐藏 textarea（node 世界没有 document，兜底自然走到 onFailed）。 */
const clipboardWrites106 = []
let clipboardMode106 = 'ok'
Object.defineProperty(globalThis, 'navigator', {
  value: {
    userAgent: 'gp106-test',
    clipboard: {
      writeText: (value) => {
        if (clipboardMode106 === 'reject') return Promise.reject(new Error('denied by test'))
        clipboardWrites106.push(value)
        return Promise.resolve()
      },
    },
  },
  configurable: true,
})

/* 图：四条一条链（parents 逐级相连），合并视图要的「连续」才成立 —— 选区的最旧
   一条得有第一父提交，base..head 才读得出来（与 gp86 的罐头同形）。 */
graphCommits = [
  { hash: 'aaa111', subject: 'tip commit', author: 'mays', date: '2026-09-16', committedAt: nowSec - 60, refs: ['HEAD -> main'], parents: ['bbb222'] },
  { hash: 'bbb222', subject: 'second commit', author: 'mays', date: '2026-09-15', committedAt: nowSec - 3600, refs: [], parents: ['ccc333'] },
  { hash: 'ccc333', subject: 'third commit', author: 'jiangzx', date: '2026-09-14', committedAt: nowSec - 7200, refs: [], parents: ['ddd444'] },
  { hash: 'ddd444', subject: 'root commit', author: 'jiangzx', date: '2026-09-13', committedAt: nowSec - 10800, refs: [], parents: [] },
]

/* 料：顺序刻意打乱（zz 在最前、aaa.txt 在最后），文件树展示顺序因此与
   detail.files 的顺序不同 —— 复制内容的顺序是被真断言过的。 */
const FILES106 = [
  { status: 'M', path: 'zz/top.txt', from: '' },
  { status: 'A', path: 'src/a.js', from: '' },
  { status: 'D', path: 'src/b.js', from: '' },
  { status: 'M', path: 'aaa.txt', from: '' },
]
const BODY106 = '正文第一行\n正文第二行'
const SUBJECT106 = 'feat: 详情复制'
const RANGE_FILES106 = [
  { status: 'M', path: 'rng/b.txt', from: '' },
  { status: 'M', path: 'rng/a.txt', from: '' },
]
const detailReply106 = function (args) {
  const hash = args != null ? args.hash : ''
  /* bbb222 是「空提交」：没有改动文件、也没有提交信息（两颗按钮都该置灰的那份）。 */
  if (hash === 'bbb222') {
    return {
      ok: true, repo: '/tmp/ws', hash: 'bbb222', subject: '', body: '',
      author: 'mays', email: 'mays@example.com', date: '2026-09-15T10:00:00',
      files: [], branches: [],
    }
  }
  return {
    ok: true, repo: '/tmp/ws', hash: hash, subject: SUBJECT106, body: BODY106,
    author: 'mays', email: 'mays@example.com', date: '2026-09-16T10:00:00',
    files: FILES106, branches: ['main'],
  }
}
const baseCall106 = host.call
host.call = function (method, args) {
  if (method === 'git/commit-detail') {
    if (args != null && args.base != null) {
      return Promise.resolve({
        ok: true, repo: '/tmp/ws', hash: args.head, subject: 'range head', body: '',
        author: 'mays', email: 'mays@example.com', date: '2026-09-16T10:00:00',
        files: RANGE_FILES106, branches: ['main'],
      })
    }
    return Promise.resolve(detailReply106(args))
  }
  return baseCall106(method, args)
}

let tree106 = await openPanel()
const crow106 = function () { return byClass(tree106, 'dsh-git-crow') }
const buttonText106 = function (label) { return buttons(tree106).find(function (b) { return textOf(b) === label }) }
/* 两颗按钮各有各的「已复制」，同屏可能同时亮着（各 1.8 秒）—— 断言按作用域找，
   不去数全屏那几颗。 */
const noteOf106 = function (scopeClass) {
  const scope = byClass(tree106, scopeClass)[0]
  return scope === undefined ? [] : byClass(scope, 'dsh-git-copynote')
}

crow106()[0].props.onClick()
await wait(20)
tree106 = await settle('pop')

{
  const head = byClass(tree106, 'dsh-git-group-head')
  ok('「N 个文件」那一行是 flex 行：标题 + 复制键在同一个标题行里',
    head.length === 1
    && byClass(head[0], 'dsh-git-group-title').length === 1
    && byClass(head[0], 'dsh-git-copywrap').length === 1)
  ok('标题文字一个字没变（N 个文件）', textOf(byClass(tree106, 'dsh-git-group-title')[0]) === '4 个文件')
}

const pathBtn106 = buttonText106('复制路径')
ok('文件树标题行右边有「复制路径」按钮', pathBtn106 !== undefined)
ok('它的 title 说清复制的是 4 个改动文件的绝对路径、一行一个',
  String(pathBtn106.props.title) === '复制 4 个改动文件的绝对路径（一行一个）')
ok('有改动文件时按钮可用（不置灰）', pathBtn106.props.disabled !== true)

{
  const msgBox = byClass(tree106, 'dsh-git-msg')
  ok('提交信息框的文本 = 标题 + 空行 + 正文（与 fullCommitMessage 一致）',
    msgBox.length === 1 && textOf(msgBox[0]) === SUBJECT106 + '\n\n' + BODY106)
  const msgHead = byClass(tree106, 'dsh-git-msghead')
  ok('提交信息上方有独立一行「提交信息 + 复制键」（按钮不压在正文上）',
    msgHead.length === 1
    && textOf(byClass(msgHead[0], 'dsh-git-group-title')[0]) === '提交信息'
    && byClass(msgHead[0], 'dsh-git-copywrap').length === 1)
  /* 抬头与正文是兄弟：按钮在正文元素之外，压不到字上。 */
  ok('复制键在正文框之外（.dsh-git-msghead 与 .dsh-git-msg 是兄弟）',
    byClass(msgHead[0], 'dsh-git-msg').length === 0
    && byClass(msgBox[0], 'dsh-git-copywrap').length === 0)
}
const msgBtn106 = buttonText106('复制信息')
ok('提交信息框上有「复制信息」按钮', msgBtn106 !== undefined)
ok('它的 title 说清复制的是提交信息（标题正文）',
  String(msgBtn106.props.title).indexOf('复制提交信息') === 0)

console.log('')
console.log('== 点复制：剪贴板里进的是什么 ══')

clipboardWrites106.length = 0
pathBtn106.props.onClick({ stopPropagation() {} })
await wait(20)
tree106 = await settle('pop')
ok('复制路径：仓库根 /tmp/ws + 文件树全部 4 个文件，一行一个',
  clipboardWrites106.length === 1
  && clipboardWrites106[0] === ['/tmp/ws/src/a.js', '/tmp/ws/src/b.js', '/tmp/ws/zz/top.txt', '/tmp/ws/aaa.txt'].join('\n'))
ok('顺序是文件树的展示顺序（不是 detail.files 的顺序：zz 在最后、src/a 在 src/b 之前）',
  clipboardWrites106.length === 1
  && clipboardWrites106[0].split('\n')[0] === '/tmp/ws/src/a.js'
  && clipboardWrites106[0].split('\n')[3] === '/tmp/ws/aaa.txt')
{
  const notes = noteOf106('dsh-git-group-head')
  ok('复制成功后按钮旁说「已复制」',
    notes.length === 1 && textOf(notes[0]) === '已复制'
    && String(notes[0].props.className).indexOf('dsh-git-copynote-fail') < 0)
}

clipboardWrites106.length = 0
buttonText106('复制信息').props.onClick({ stopPropagation() {} })
await wait(20)
tree106 = await settle('pop')
ok('复制信息：剪贴板里就是 fullMessage（标题 + 空行 + 正文，末尾无空行）',
  clipboardWrites106.length === 1
  && clipboardWrites106[0] === SUBJECT106 + '\n\n' + BODY106)

/* 失败腿：浏览器拒绝写剪贴板时，按钮旁说的是下一步，且没有半截文本进剪贴板。 */
clipboardMode106 = 'reject'
clipboardWrites106.length = 0
buttonText106('复制信息').props.onClick({ stopPropagation() {} })
await wait(20)
tree106 = await settle('pop')
{
  const notes = noteOf106('dsh-git-msghead')
  ok('写剪贴板被拒：按钮旁给的是能用的下一步（手动选中复制）',
    notes.length === 1
    && String(notes[0].props.className).indexOf('dsh-git-copynote-fail') >= 0
    && textOf(notes[0]).indexOf('复制失败') === 0
    && textOf(notes[0]).indexOf('手动选中') >= 0)
  ok('被拒的这一次没有半截文本进剪贴板', clipboardWrites106.length === 0)
}
clipboardMode106 = 'ok'

console.log('')
console.log('== 折叠目录不影响复制的内容 ══')
{
  const dirRow = byClass(tree106, 'dsh-git-trow').find(function (r) {
    return String(r.props.title).indexOf('src（双击展开/折叠）') === 0
  })
  ok('文件树里 src 是目录行（可折叠）', dirRow !== undefined)
  dirRow.props.onDoubleClick()
  await wait(20)
  tree106 = await settle('pop')
  const rowNames = byClass(tree106, 'dsh-git-trow').map(function (r) { return textOf(r) })
  ok('src 折叠后它里面的两个文件行不在屏上了',
    rowNames.filter(function (one) { return one.indexOf('a.js') >= 0 }).length === 0
    && rowNames.filter(function (one) { return one.indexOf('b.js') >= 0 }).length === 0)
  clipboardWrites106.length = 0
  buttonText106('复制路径').props.onClick({ stopPropagation() {} })
  await wait(20)
  tree106 = await settle('pop')
  ok('折叠着的目录，里面的文件照样被复制（折叠只是画法）',
    clipboardWrites106.length === 1
    && clipboardWrites106[0] === ['/tmp/ws/src/a.js', '/tmp/ws/src/b.js', '/tmp/ws/zz/top.txt', '/tmp/ws/aaa.txt'].join('\n'))
  /* 展开回去，后面的用例看的是正常形态。 */
  const dirRow2 = byClass(tree106, 'dsh-git-trow').find(function (r) {
    return String(r.props.title).indexOf('src（双击展开/折叠）') === 0
  })
  dirRow2.props.onDoubleClick()
  await wait(20)
  tree106 = await settle('pop')
}

console.log('')
console.log('== 空状态：没有文件 / 没有提交信息时两颗按钮都置灰 ══')
crow106()[1].props.onClick()
await wait(20)
tree106 = await settle('pop')
{
  const noPath = buttonText106('复制路径')
  const noMsg = buttonText106('复制信息')
  ok('没有改动文件：复制路径置灰', noPath.props.disabled === true)
  ok('它的 title 说明为什么（没有改动文件）',
    String(noPath.props.title).indexOf('没有改动文件') >= 0)
  ok('没有提交信息：复制信息置灰', noMsg.props.disabled === true)
  ok('它的 title 说明为什么（没有提交信息）',
    String(noMsg.props.title).indexOf('没有提交信息') >= 0)
  clipboardWrites106.length = 0
  noPath.props.onClick({ stopPropagation() {} })
  noMsg.props.onClick({ stopPropagation() {} })
  await wait(10)
  ok('置灰的按钮点了不写剪贴板（也不会亮一句假的「已复制」）',
    clipboardWrites106.length === 0
    && noteOf106('dsh-git-group-head').length === 0
    && noteOf106('dsh-git-msghead').length === 0)
}

console.log('')
console.log('== 合并视图（RangeDetail）：同款复制键，顺带做 ══')
crow106()[0].props.onClick()
await wait(20)
tree106 = await settle('pop')
crow106()[2].props.onClick({ shiftKey: true, preventDefault() {} })
await wait(30)
tree106 = await settle('pop')
{
  const head = byClass(tree106, 'dsh-git-group-head')
  const rangeCopy = buttonText106('复制路径')
  ok('合并视图的文件树也有「复制路径」（标题行同款 flex 行）',
    byClass(tree106, 'dsh-git-rangetitle').length === 1 && head.length === 1 && rangeCopy !== undefined)
  ok('合并视图的 title 说清复制的是 2 个改动文件的绝对路径',
    String(rangeCopy.props.title) === '复制 2 个改动文件的绝对路径（一行一个）')
  clipboardWrites106.length = 0
  rangeCopy.props.onClick({ stopPropagation() {} })
  await wait(20)
  tree106 = await settle('pop')
  ok('合并视图复制的是 base..head 合计改动的全部文件（仓库根 + 相对路径，一行一个）',
    clipboardWrites106.length === 1
    && clipboardWrites106[0] === ['/tmp/ws/rng/b.txt', '/tmp/ws/rng/a.txt'].join('\n'))
}

console.log('')
console.log('== 仓库根从哪来：面板把生效仓库传进去 ══')
{
  const panelSrc106 = fs.readFileSync(ROOT106 + 'src/client/80-panel.js', 'utf8')
  const passed = (panelSrc106.match(/repoPath: effectiveRepo/g) || []).length
  ok('源码级：CommitDetail 与 RangeDetail 都收到 repoPath = 生效仓库（两处）', passed === 2)
  ok('源码级：仓库根为空时 title 说明复制的是仓库内相对路径（不拼假绝对路径）',
    detailSrc106.indexOf('拿不到仓库根') >= 0)
  ok('源码级：沿用 78-actions.js 的 copyTextToClipboard（不另写一套剪贴板）',
    detailSrc106.indexOf('copyTextToClipboard(value,') >= 0
    && detailSrc106.indexOf('navigator.clipboard') < 0)
}

console.log('')
console.log('== CSS：标题行与复制小件的长相 ══')
{
  const css106 = fs.readFileSync(ROOT106 + 'src/client/46-css.js', 'utf8')
  const ruleOf = function (name) {
    const hit = new RegExp('(?:^|\\n)\\.' + name + '\\{([^}]*)\\}').exec(css106)
    return hit === null ? '' : hit[1]
  }
  ok('标题行是 flex + 两头分开（标题吃剩余宽度、按钮在右边）',
    ruleOf('dsh-git-group-head').indexOf('display:flex') >= 0
    && ruleOf('dsh-git-group-head').indexOf('justify-content:space-between') >= 0
    && ruleOf('dsh-git-group-head').indexOf('gap:6px') >= 0)
  ok('组标题的字号 / 内边距没被这次改动动过（font-size:10px + padding:2px 0）',
    ruleOf('dsh-git-group-title').indexOf('font-size:10px') >= 0
    && ruleOf('dsh-git-group-title').indexOf('padding:2px 0') >= 0)
  ok('复制小件是 inline-flex、按钮 flex:none（反馈出现/消失时按钮不挪位）',
    ruleOf('dsh-git-copywrap').indexOf('display:inline-flex') >= 0
    && ruleOf('dsh-git-copybtn').indexOf('flex:none') >= 0)
  ok('失败那句话在窄窗里折行（不撑宽标题行、不溢出到边上）',
    ruleOf('dsh-git-copynote').indexOf('overflow-wrap:anywhere') >= 0
    && ruleOf('dsh-git-copynote').indexOf('white-space:normal') >= 0)
  ok('标题行自己也能换行（窄窗整颗复制键折到下一行，不压标题）',
    ruleOf('dsh-git-group-head').indexOf('flex-wrap:wrap') >= 0)
  ok('失败提示用错误色、成功提示用成功色（不是一句无色的字）',
    ruleOf('dsh-git-copynote').indexOf('state-success-primary') >= 0
    && ruleOf('dsh-git-copynote-fail').indexOf('state-error-primary') >= 0)
  ok('提交信息抬头独立一行、窄窗能换行（不压正文、不换行错位）',
    ruleOf('dsh-git-msghead').indexOf('display:flex') >= 0
    && ruleOf('dsh-git-msghead').indexOf('flex-wrap:wrap') >= 0
    && ruleOf('dsh-git-msghead').indexOf('justify-content:space-between') >= 0)
  ok('提交信息框本体没被这次改动动过（还是 pre-wrap + 最大高度 120px）',
    ruleOf('dsh-git-msg').indexOf('white-space:pre-wrap') >= 0
    && ruleOf('dsh-git-msg').indexOf('max-height:120px') >= 0)
}
