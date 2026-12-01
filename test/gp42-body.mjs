/* ═══ gp42：一个文件的差异 ═══
   面板能说「哪个文件改了」很久了：变更树、提交下的文件列表都是这样。但两处的行
   都到那里为止 —— 没有一次读取返回过 patch，所以一个文件可以被报告成「改了」，却
   永远看不到「改成什么样」。这个套件盯的就是补上的那一块：

   1. 两个列表里的文件行点开就是差异；返回键回到列表
   2. 一个文件同时有已暂存和未暂存两段时，两次读取分别落在两个小节里
   3. 行号来自 @@ 的计数，删除行只出现在旧文件一侧
   4. 未跟踪的二进制文件不当作文本显示；只有一次读取
   5. 提交下的文件读的是那次提交（重命名的旧路径一起带上）
   6. 勾选框在固定的一列；git 折叠掉的未跟踪目录也有行；点框=选中（零 rpc）
   7. 点一下勾选框：只写勾选账本，零 rpc；迟到的整树读翻不掉勾，读照常落地
   8. 树行的手势：单击只选中，双击或点三角才展开
   9. 展开未跟踪目录的那一瞬间：读还没回来时列表是 undefined，不能崩
   10. 两个分组（默认变更列表 / 新增的文件）和两个视图（树 / 扁平）
   11. 一组一个框＝全选/全不选这一组的勾选账（▣=部分勾），零 rpc
   12. 未跟踪条目的两种形状（字符串 / 对象）—— 经组工具条「添加」的确认读覆盖
   13. 勾一下只动账本：零 rpc、不变暗、不挪窝；提交跟着勾选走（git/commit 带 paths）
   14. 提交的文件列表里也有目录行，而且和引用树是同一份构造
   17b. 左右对比的行模型：多行块配对、空半、整行 colSpan=2、词级高亮与护栏、回车符开关 */

const L = function () {
  let out = ''
  for (let i = 0; i < arguments.length; i += 1) out += arguments[i] + '\n'
  return out
}

/* git 自己就是这么印的：`---`/`+++` 是文件头，不是被删掉/加上的行。 */
const PATCH_WORKTREE = L(
  'diff --git a/src/app.js b/src/app.js',
  'index 1111111..2222222 100644',
  '--- a/src/app.js',
  '+++ b/src/app.js',
  '@@ -3,3 +3,4 @@ const x = 1',
  ' line three',
  '-old line',
  '+new line',
  '+extra',
  ' tail')

const PATCH_STAGED = L(
  'diff --git a/src/app.js b/src/app.js',
  'index 0000000..1111111 100644',
  '--- a/src/app.js',
  '+++ b/src/app.js',
  '@@ -0,0 +1 @@',
  '+staged line')

const PATCH_COMMIT = L(
  'diff --git a/old.txt b/new.txt',
  'similarity index 83%',
  'rename from old.txt',
  'rename to new.txt',
  '--- a/old.txt',
  '+++ b/new.txt',
  '@@ -1,2 +1,3 @@',
  ' keep',
  '+added in commit')

const diffCalls = []
const untrackedCalls = []
const baseCall = host.call
host.call = function (method, args) {
  if (method === 'git/panel') {
    calls.push({ method: method, args: args })
    const reply = {
      ok: true, repo: '/tmp/ws', branch: 'main', detached: false,
      upstream: 'origin/main', ahead: 0, behind: 0, sequencer: null,
    }
    if (args != null && args.quick === true) return Promise.resolve(reply)
    return Promise.resolve(Object.assign(reply, {
      staged: [{ path: 'src/app.js', code: 'M' }],
      unstaged: [{ path: 'src/app.js', code: 'M' }, { path: 'notes.md', code: 'M' }],
      untracked: ['tmp.bin', 'newdir/'],
      unmerged: [],
    }))
  }
  if (method === 'git/commit-detail') {
    return Promise.resolve({
      ok: true, repo: '/tmp/ws', hash: (args && args.hash) || 'aaa111', subject: 'detail subject', body: '',
      author: 'mays', email: 'mays@example.com', date: '2026-09-16T10:00:00',
      files: [{ status: 'R100', path: 'new.txt', from: 'old.txt' }], branches: ['main'],
    })
  }
  if (method === 'git/untracked') {
    untrackedCalls.push(args)
    return Promise.resolve({ ok: true, dir: args.dir, files: ['newdir/a.txt', 'newdir/deep/b.txt'], truncated: false })
  }
  if (method === 'git/diff') {
    diffCalls.push(args)
    const mode = args != null ? args.mode : ''
    if (mode === 'staged') {
      return Promise.resolve({ ok: true, mode: mode, path: args.path, text: PATCH_STAGED, added: 1, removed: 0, binary: false, truncated: false, empty: false })
    }
    if (mode === 'worktree') {
      return Promise.resolve({ ok: true, mode: mode, path: args.path, text: PATCH_WORKTREE, added: 2, removed: 1, binary: false, truncated: false, empty: false })
    }
    if (mode === 'untracked') {
      return Promise.resolve({ ok: true, mode: mode, path: args.path, text: '', added: 0, removed: 0, binary: true, truncated: false, empty: true })
    }
    if (mode === 'commit') {
      return Promise.resolve({ ok: true, mode: mode, path: args.path, text: PATCH_COMMIT, added: 1, removed: 0, binary: false, truncated: false, empty: false })
    }
    return Promise.resolve({ ok: false, error: 'unknown-mode', stderr: 'nope' })
  }
  return baseCall(method, args)
}

const changeRow = function (tree, label) {
  return byClass(tree, 'dsh-git-trow').find(function (r) { return textOf(r).indexOf(label) >= 0 })
}
const toolByTitle = function (tree, title) {
  return collect(tree).filter(function (n) { return n.type === 'button' && n.props.title === title })[0]
}
const modes = function () { return diffCalls.map(function (c) { return c.mode + '@' + c.path }) }

/* ── 1. 变更页：计数、点开、返回 ── */

let tree = await openPanel()
const changesTab = buttons(tree).find(function (b) { return textOf(b).indexOf('变更') >= 0 })
ok('变更页签上带着未提交文件数（否则它只是个没有内容暗示的页签）', textOf(changesTab) === '变更4')
changesTab.props.onClick()
await wait(10)
tree = await settle()

const appRow = changeRow(tree, 'app.js')
ok('变更列表里有 src/app.js 这一行', appRow !== undefined)
ok('文件行的提示写着可以点开', appRow !== undefined && String(appRow.props.title).indexOf('点开看差异') >= 0)

appRow.props.onClick()
await wait(10)
tree = await settle()

console.log('')
console.log('== 变更页里的一个文件 ==')
ok('一次问了两段：已暂存 + 未暂存（这个文件两段都有）',
  modes().join(' , ') === 'staged@src/app.js , worktree@src/app.js')
/* 面板没「应用」过别的路径时，请求里只有会话：仓库由 Host 从那一次会话的工作目录
   解出来，和面板其它读一样 —— 带上一个猜的路径才是错的。 */
ok('两次都带上了会话（仓库由 Host 从会话解出）',
  diffCalls.every(function (c) { return c.sessionId === 's-1' && c.repo === undefined }))
ok('表头写着路径', textOf(byClass(tree, 'dsh-git-diffpath')[0]) === 'src/app.js')
ok('表头合计 +3 −1（两段相加）', textOf(byClass(tree, 'dsh-git-diffcount')[0]).replace(/\s/g, '') === '+3−1')
const sections = byClass(tree, 'dsh-git-diffsec').map(function (n) { return textOf(n) })
ok('两段各有一个小节标题', sections.length === 2 && sections[0].indexOf('已暂存') === 0 && sections[1].indexOf('未暂存') === 0)
ok('小节标题里也带各自的数', sections[0].indexOf('+1') > 0 && sections[1].indexOf('+2') > 0)

/* @@ -3,3 +3,4 @@：上下文行占 3/3，删除行占旧 4，两个新增行占新 4、5，
   最后一行上下文占旧 5/新 6。左右对比（side-by-side）之后行是成对的：连续的 del
   块与紧随的 add 块按下标配对，「new line」和它替换掉的「old line」同占一行 ——
   左右各一个半列（dsh-git-dhalf-old/-new，各带自己的行号沟/记号/正文），行类把
   dsh-git-dl-del 与 dsh-git-dl-add 一起挂上，底色在半列上（halfMark 跟记号走）。 */
const addRows = byClass(tree, 'dsh-git-dl-add')
const delRows = byClass(tree, 'dsh-git-dl-del')
const halfOf = function (row, side) {
  if (row === undefined) return undefined
  const want = side === 'old' ? 'dsh-git-dhalf-old' : 'dsh-git-dhalf-new'
  const here = byClass(row, want)[0]
  if (here !== undefined) return here
  /* 不折行档是两 pane：一行只装自己那一半，另一半在**同 key 的另一 pane 行**里
     （55-diff.js 的 PatchBody 两个 pane 用同一个 key）。 */
  const twin = byClass(tree, 'dsh-git-dline').find(function (one) { return one !== row && one.key === row.key })
  return twin === undefined ? undefined : byClass(twin, want)[0]
}
const gutterOf = function (half) {
  const no = byClass(half, 'dsh-git-dno')[0]
  return no === undefined ? undefined : textOf(no)
}
const signOf = function (half) {
  const sg = byClass(half, 'dsh-git-dsign')[0]
  return sg === undefined ? undefined : textOf(sg)
}
const halfTextOf = function (half) {
  const tx = byClass(half, 'dsh-git-dtext')[0]
  return tx === undefined ? undefined : textOf(tx)
}
const newPair = addRows.find(function (r) { return textOf(r).indexOf('new line') >= 0 })
const oldHalf = newPair === undefined ? undefined : halfOf(newPair, 'old')
const newHalf = newPair === undefined ? undefined : halfOf(newPair, 'new')
ok('配对行同时挂 del/add 两类（两个行类清单里是同一行，左右各一个半列）',
  newPair !== undefined && addRows.indexOf(newPair) >= 0 && delRows.indexOf(newPair) >= 0
  && oldHalf !== undefined && newHalf !== undefined)
ok('新增行的行号落在新文件一侧（右半的沟是新号 4，记号 +，正文是加上的那行）',
  gutterOf(newHalf) === '4' && signOf(newHalf) === '+' && halfTextOf(newHalf) === 'new line')
ok('配对的删除行在旧文件一侧：同一行左半的沟是配上的旧号 4，记号 −，正文是删掉的那行',
  gutterOf(oldHalf) === '4' && signOf(oldHalf) === '-' && halfTextOf(oldHalf) === 'old line')
ok('删除行只出现在旧文件一侧（右半的正文里没有删掉的内容）',
  halfTextOf(newHalf) !== undefined && halfTextOf(newHalf).indexOf('old line') < 0)
const extraRow = addRows.find(function (r) { return textOf(r).indexOf('extra') >= 0 })
const extraOld = extraRow === undefined ? undefined : halfOf(extraRow, 'old')
const extraNew = extraRow === undefined ? undefined : halfOf(extraRow, 'new')
ok('紧接着的下一个新增行是 5（行号在右半的沟里，记号 +）',
  gutterOf(extraNew) === '5' && signOf(extraNew) === '+' && halfTextOf(extraNew) === 'extra')
ok('多出那半的对面留空：没有行号、没有记号、没有正文（dhalf-empty）',
  extraOld !== undefined && gutterOf(extraOld) === '' && signOf(extraOld) === '' && halfTextOf(extraOld) === ''
  && String(extraOld.props.className).indexOf('dsh-git-dhalf-empty') >= 0)
ok('文件头不计进增删数（+++/--- 是头，不是行）', addRows.every(function (r) { return textOf(r).indexOf('+++') < 0 }))
/* 两个 hunk，两 pane 各画一行（右 pane 是同高的底）—— 一共四行。 */
ok('@@ 那一行单独成一类（两 pane 各一行）', byClass(tree, 'dsh-git-dl-hunk').length === 4)

/* 这个文件两段都有：差异页上的按钮说的是「取消暂存」，因为索引里已经有它了。 */
const stageBtn = buttons(tree).find(function (b) { return textOf(b) === '取消暂存' })
ok('差异页上能直接暂存这个文件', stageBtn !== undefined)
const beforeStageCalls = diffCalls.length
stageBtn.props.onClick()
await wait(10)
tree = await settle()
/* 这个文件已经在索引里了，所以按钮是「取消暂存」：点它就撤下来。 */
ok('差异页上的按钮撤下索引里的那个文件',
  calls.some(function (c) { return c.method === 'git/unstage' && c.args.paths[0] === 'src/app.js' }))
ok('暂存之后补一次工作区读', calls.filter(function (c) { return c.method === 'git/panel' && c.args.quick !== true }).length >= 2)

const back = toolByTitle(tree, '返回文件列表')
ok('返回键在', back !== undefined)
back.props.onClick()
await wait(10)
tree = await settle()
ok('返回后又是文件列表', changeRow(tree, 'app.js') !== undefined && byClass(tree, 'dsh-git-diffview').length === 0)
ok('返回没有再发读取', diffCalls.length === beforeStageCalls)

/* ── 1b. 工具条 ⟳ 与打开的差异 ──
   面板上有两只刷新键：差异头部的 ⟳（「重新读取这个文件的差异」）和工具条的 ⟳
   （「重新读取仓库（忽略缓存）」）。过去前者只换补丁，后者只换树下的账 —— 整树读
   落地后变更列表是新账，可屏上开着的那块补丁原样停在刷新前（diffSig 不动就不重读），
   选区合并查看开出来的差异连右列与来路一起没了：读者看到的就是「点仓库时差异是
   新的，⟳ 之后差异就没了」。现在 ⟳ 落地的那一拍把 diffAt +1：视图不关、补丁按
   新账重读 —— 与差异头部那只 ⟳ 同一个语义。 */

console.log('')
console.log('== 工具条 ⟳ 与打开的差异 ==')
/* 先重新点开 src/app.js 的差异（上面第 1 节末尾已经回到了列表）。这里的迷你 React
   按「路径#组件名#key」复用 fiber：关掉再点开同一个文件的差异，hooks 与 effect 依赖
   原样存活 —— 重新挂载不发读取、补丁还是上一回的，这只影响测试替身，不影响断言：
   下面真正较真的是 ⟳ 那一拍有没有把这份（旧的）补丁按新账重读。 */
changeRow(tree, 'app.js').props.onClick()
await wait(10)
tree = await settle()
ok('差异重新点开（视图回到屏上）', byClass(tree, 'dsh-git-diffview').length === 1)

const panelRefreshMark = diffCalls.length
toolByTitle(tree, '重新读取仓库（忽略缓存）').props.onClick()
await wait(10)
tree = await settle()
ok('⟳ 之后差异视图还开着，路径没变（刷新不把读者正在看的差异合上）',
  byClass(tree, 'dsh-git-diffview').length === 1
  && textOf(byClass(tree, 'dsh-git-diffpath')[0]) === 'src/app.js')
ok('⟳ 落地的那一拍把打开的差异重读了一遍（仍是已暂存 + 未暂存两段，与差异头部 ⟳ 同语义）',
  diffCalls.length === panelRefreshMark + 2
  && diffCalls[diffCalls.length - 2].mode === 'staged' && diffCalls[diffCalls.length - 1].mode === 'worktree'
  && diffCalls[diffCalls.length - 1].path === 'src/app.js')
ok('重读后的补丁还画在屏上（表头合计 +3 −1）',
  textOf(byClass(tree, 'dsh-git-diffcount')[0]).replace(/\s/g, '') === '+3−1')

toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
const listRefreshMark = diffCalls.length
toolByTitle(tree, '重新读取仓库（忽略缓存）').props.onClick()
await wait(10)
tree = await settle()
ok('屏上是列表时 ⟳ 不凭空开出差异，也不多发差异读取',
  byClass(tree, 'dsh-git-diffview').length === 0 && diffCalls.length === listRefreshMark)
ok('⟳ 之后列表照常在（整树读照常落地）', changeRow(tree, 'app.js') !== undefined)

/* ── 4. 未跟踪的二进制：只读一次，不当作文本 ── */

const binCalls = diffCalls.length
changeRow(tree, 'tmp.bin').props.onClick()
await wait(10)
tree = await settle()
console.log('')
console.log('== 未跟踪的二进制 ==')
ok('只问一次（未跟踪没有 HEAD 那一侧）', diffCalls.length - binCalls === 1 && diffCalls[diffCalls.length - 1].mode === 'untracked')
ok('不当作文本渲染', byClass(tree, 'dsh-git-dline').length === 0)
ok('说清楚了是二进制', textOf(tree).indexOf('二进制') >= 0)
/* 一个 git 还没见过的文件，正是最想从这儿放进索引的那种。 */
const addBtn = buttons(tree).find(function (b) { return textOf(b) === '暂存' })
ok('新增的文件在差异页上能直接暂存', addBtn !== undefined)
if (addBtn !== undefined) {
  addBtn.props.onClick()
  await wait(10)
  tree = await settle()
}
ok('走的是 git/stage', calls.some(function (c) { return c.method === 'git/stage' && c.args.paths[0] === 'tmp.bin' }))

/* ── 5. 提交下的文件：读那一次提交，重命名的旧路径一起带上 ── */

const commitCalls = diffCalls.length
toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
buttons(tree).find(function (b) { return textOf(b).indexOf('历史') >= 0 }).props.onClick()
await wait(10)
tree = await settle()

const commitRow = byClass(tree, 'dsh-git-crow')[0]
ok('历史页有提交行', commitRow !== undefined)
commitRow.props.onClick()
await wait(10)
tree = await settle()
const commitFile = changeRow(tree, 'new.txt')
ok('提交详情里列出了文件', commitFile !== undefined)
commitFile.props.onClick()
await wait(10)
tree = await settle()

console.log('')
console.log('== 提交里的一个文件 ==')
const last = diffCalls[diffCalls.length - 1]
ok('读的是 commit 模式，ref 是这次提交', diffCalls.length - commitCalls === 1 && last.mode === 'commit' && last.ref === 'aaa111')
ok('重命名的旧路径跟着一起给 git（只给新路径的话它会报成新增）', last.from === 'old.txt')
ok('重命名那几行也显示出来', textOf(tree).indexOf('rename from old.txt') >= 0)
ok('表头还是 +1 −0', textOf(byClass(tree, 'dsh-git-diffcount')[0]).replace(/\s/g, '') === '+1−0')
ok('提交里的文件不给暂存按钮', buttons(tree).every(function (b) { return textOf(b) !== '暂存' && textOf(b) !== '取消暂存' }))

/* 刷新键：同一个文件重新读一次，请求原样 */
const beforeRefresh = diffCalls.length
toolByTitle(tree, '重新读取这个文件的差异').props.onClick()
await wait(10)
await settle()
ok('刷新键重新读一次同一个文件', diffCalls.length - beforeRefresh === 1 && diffCalls[diffCalls.length - 1].path === 'new.txt')

/* ── 一条源码规矩 ──
   差异的「身份」必须把路径算进去。同一个提交里的两个文件，请求的形状（模式、ref）
   完全一样：少了路径，视图会把上一个文件的 patch 留在新文件的名字下面 —— 那是
   最坏的一种错，因为它看起来是对的。现在从列表进差异必然先卸载再挂载，所以这条
   还是预防性的；将来要是把列表和差异摆在一起，它就是承重的。 */
const sourceText = fs.readFileSync(process.env.GP_SRC || new URL('../client.js', import.meta.url).pathname, 'utf8')
const shapeSource = sourceText.slice(sourceText.indexOf('function diffShape'), sourceText.indexOf('function hunkHeader'))
console.log('')
console.log('== 源码规矩 ==')
ok('差异的身份里带着路径与重命名的旧路径',
  shapeSource.indexOf('text(target.path)') >= 0 && shapeSource.indexOf('text(target.from)') >= 0)
ok('那两行确实进了依赖表（shape 在 useEffect 的依赖里）',
  sourceText.indexOf('[shape, props.repo, props.sessionId, props.sig]') >= 0)

/* ── 6. 勾选框那一列，和被折叠的未跟踪目录 ──
   截图量出来的两件事：每个目录层级把勾选框往右推一格（深度 5 的时候框已经在
   60px 处），所以一列框永远对不齐；而 git 折叠掉的未跟踪目录（路径以 / 结尾）
   在树里根本没有行 —— 变更页签说 12 个，树里只数得出 10 个，那两个目录里的文件
   既看不见也暂存不了。 */

console.log('')
console.log('== 勾选框那一列 ==')
/* 上一节停在历史页的提交差异里：先退出来，再回到变更页 */
toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
buttons(tree).find(function (b) { return textOf(b).indexOf('变更') >= 0 }).props.onClick()
await wait(10)
tree = await settle()

/* 分组标题（默认变更列表 / 新增的文件）是树里的一行，也是这一组的**框**所在：
   框在最左边那一列，和文件行的框列对齐（IDEA 的变更列表节点也带框），点它是整组
   进/出索引；框之外的单击仍然只选中，双击或点三角才折叠。 */
const groupRows = byClass(tree, 'dsh-git-cgroup')
const listRows = byClass(tree, 'dsh-git-trow').filter(function (r) {
  const cls = String(r.props.className)
  return cls.indexOf('dsh-git-trow-head') < 0 && cls.indexOf('dsh-git-cgroup') < 0
})
ok('每一行的第一个孩子都是勾选框（框在最左边一列）',
  listRows.length >= 4 && listRows.every(function (r) {
    const kids = r.props.children || []
    return kids.length > 0 && String(kids[0].props.className).indexOf('dsh-git-cbox') >= 0
  }))
ok('分组标题自己也带一个框，而且在同一列（第一个孩子）',
  groupRows.length === 2 && groupRows.every(function (r) {
    const kids = r.props.children || []
    return kids.length > 1 && String(kids[0].props.className).indexOf('dsh-git-cbox') >= 0
      && String(kids[1].props.className).indexOf('dsh-git-tw') >= 0
  }))
ok('行自己不再带缩进（缩进是行内的空块，所以框不会被推着走）',
  listRows.every(function (r) { return r.props.style === undefined || r.props.style.paddingLeft === undefined }))
const padOf = function (row) {
  const pad = byClass(row, 'dsh-git-tind')[0]
  return pad === undefined ? null : pad.props.style.width
}
ok('顶层行的缩进块宽度是 0', padOf(changeRow(tree, 'notes.md')) === '0px')
ok('下一层是 12px（缩进仍然逐层加宽，只是不再动勾选框）',
  padOf(changeRow(tree, 'app.js')) === '12px')

console.log('')
console.log('== 被折叠的未跟踪目录 ==')
const dirRow = changeRow(tree, 'newdir/')
ok('git 折叠掉的目录照样有一行（以前它被整行丢掉）', dirRow !== undefined)
ok('这一行说得出自己是目录', byClass(dirRow, 'dsh-git-tdir').length === 1)
ok('它也有展开的三角', byClass(dirRow, 'dsh-git-tw').length === 1)
ok('它的缩进块和同层文件一样是 0', padOf(dirRow) === '0px')

byClass(dirRow, 'dsh-git-tw')[0].props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
ok('展开时才去读一次目录里的文件', untrackedCalls.length === 1 && untrackedCalls[0].dir === 'newdir/')
ok('读的是这个会话的那次请求', untrackedCalls[0].sessionId === 's-1')

const insideRow = changeRow(tree, 'a.txt')
ok('目录里的文件成为子行', insideRow !== undefined)
ok('子行按名字显示（相对目录的路径）', textOf(insideRow).indexOf('newdir') < 0)
ok('子行缩进一层', padOf(insideRow) === '12px')
ok('子行也是勾选框在最左', String((insideRow.props.children || [])[0].props.className).indexOf('dsh-git-cbox') >= 0)

const beforeChildDiff = diffCalls.length
insideRow.props.onClick()
await wait(10)
tree = await settle()
const childAsk = diffCalls[diffCalls.length - 1]
ok('点开目录里的文件就是它的差异', diffCalls.length - beforeChildDiff === 1
  && childAsk.mode === 'untracked' && childAsk.path === 'newdir/a.txt')

toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
/* 未跟踪目录里的列表在树视图里照变更树自己的规矩折叠成层级：deep 是一条自己的
   目录行（三角、计数、框，和 src 那样的目录行长一个样），b.txt 只是它底下的文件
   行 —— 路径层级不再压暗缀在每个文件名右边（那件事只属于扁平视图）。 */
const insideDeep = changeRow(tree, 'deep')
ok('多层的中间目录长成自己的目录行（三角 + 计数），不再是每行右边的压暗缀尾',
  insideDeep !== undefined && byClass(insideDeep, 'dsh-git-tw').length === 1
  && byClass(insideDeep, 'dsh-git-tdim').length === 1
  && textOf(byClass(insideDeep, 'dsh-git-tname')[0]) === 'deep')
const deepRow = changeRow(tree, 'b.txt')
const deepName = deepRow === undefined ? undefined : byClass(deepRow, 'dsh-git-tname')[0]
ok('文件行只留文件名，层级住在上一级的目录行里（树视图不再有第二格目录）',
  deepName !== undefined && textOf(deepName) === 'b.txt'
  && deepRow !== undefined && byClass(deepRow, 'dsh-git-tpath').length === 0)
ok('深层文件缩进两层（缩进讲的就是层级）', deepRow !== undefined && padOf(deepRow) === '24px')
/* 目录行有自己的折叠手势：折掉的是它底下的文件，别层不动。 */
if (typeof insideDeep.props.onDoubleClick === 'function') insideDeep.props.onDoubleClick()
await wait(10)
tree = await settle()
ok('中间目录行自己能折叠：底下的文件收起来，同层文件不受影响',
  changeRow(tree, 'b.txt') === undefined && changeRow(tree, 'a.txt') !== undefined)
byClass(changeRow(tree, 'deep'), 'dsh-git-tw')[0].props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
ok('再展开：底下的文件行回来', changeRow(tree, 'b.txt') !== undefined)
/* 勾选=选中（勾选add 那次改造起）：点框只写勾选账本（80-panel 的 checked），一条
   rpc 都不发；真把勾选变成索引改动的是组工具条的「添加」、右键菜单与提交按钮的
   自动 add。这里钉两件事：零 rpc，以及框的字形立刻跟着账本走。目录整勾时，里面
   已展开的叶子是「被目录盖住」的亮。 */
const deepBox = byClass(changeRow(tree, 'b.txt'), 'dsh-git-cbox')[0]
const beforeChildStage = calls.length
if (deepBox !== undefined) deepBox.props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
ok('子行的勾选框点一下只是选中：一条 rpc 都没发（不再顺手 git add）',
  calls.length === beforeChildStage)
ok('子行的框就地亮了（☑），路径记进勾选账本',
  changeRow(tree, 'b.txt') !== undefined
  && textOf(byClass(changeRow(tree, 'b.txt'), 'dsh-git-cbox')[0]) === '☑')

const beforeDirStage = calls.length
const dirAgain = changeRow(tree, 'newdir/')
const dirBox = dirAgain === undefined ? undefined : byClass(dirAgain, 'dsh-git-cbox')[0]
if (dirBox !== undefined) dirBox.props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
ok('目录那一行的框点一下同样是零 rpc：整目录的选中记的是目录键（一个 pathspec 就能 add）',
  calls.length === beforeDirStage)
ok('目录框亮了（☑），里面已展开的叶子是「被目录盖住」的亮（a.txt 也是 ☑）',
  changeRow(tree, 'newdir/') !== undefined
  && textOf(byClass(changeRow(tree, 'newdir/'), 'dsh-git-cbox')[0]) === '☑'
  && changeRow(tree, 'a.txt') !== undefined
  && textOf(byClass(changeRow(tree, 'a.txt'), 'dsh-git-cbox')[0]) === '☑')
ok('组工具条的「已勾选」按组的条目数算（目录条目算一项：已勾选 1 项）',
  textOf(tree).indexOf('已勾选 1 项') >= 0)

/* ── 7. 点一下勾选框：只写勾选账本，一条 rpc 都不发 ──

   勾选框曾经直接是暂存开关（乐观补丁 + 按路径确认读 + 排队那一整套都是为它买的）。
   勾选add 那次改造起，勾=选中：点击只改 80-panel 的勾选账本（按仓库分格、按路径
   保留），git 一概不惊动。这一节钉四件事：点了立刻亮、零 rpc、「已暂存」计数不动
   （索引没被碰），以及迟到的整树读既翻不掉账上的勾、也照常把自己带来的新行画上去
   —— 勾选不再需要「旧读不许翻盘」的机制伺候。 */

console.log('')
console.log('== 点一下勾选框 ==')

const savedCall = host.call
const glyphOf = function (row) {
  const box = row === undefined ? undefined : byClass(row, 'dsh-git-cbox')[0]
  return box === undefined ? null : textOf(box)
}
const stagedLine = function (tree) {
  const line = collect(tree).filter(function (n) { return String(textOf(n)).indexOf('已暂存 ') >= 0 })[0]
  return line === undefined ? '' : textOf(line)
}
const clickBox = async function (label) {
  const row = changeRow(tree, label)
  byClass(row, 'dsh-git-cbox')[0].props.onClick({ stopPropagation: function () {} })
  await wait(10)
  return await settle()
}

/* 7a. 点框 = 选中：立刻亮，零 rpc */
const beforeTick = changeRow(tree, 'notes.md')
ok('点之前 notes.md 是没选中的空框（索引里它也没暂存）', glyphOf(beforeTick) === '☐' && stagedLine(tree).indexOf('已暂存 1 ') >= 0)
const tickCalls = calls.length
tree = await clickBox('notes.md')
ok('点了立刻亮（☑）：不用等任何 git 回话', glyphOf(changeRow(tree, 'notes.md')) === '☑')
ok('零 rpc：git/stage 与任何读取都没发（勾选账本是纯前端状态）', calls.length === tickCalls)
ok('「已暂存 N」不动（索引没被碰，还是 1）', stagedLine(tree).indexOf('已暂存 1 ') >= 0)
ok('勾选进了默认变更列表那组的账：工具条说「已勾选 1 项」', textOf(tree).indexOf('已勾选 1 项') >= 0)

/* 7b. 一次正在飞的整树读：勾照样立刻画上，读回来也翻不掉账上的勾 */
let releaseFull = null
host.call = function (method, args) {
  if (method === 'git/panel' && args != null && args.quick !== true) {
    calls.push({ method: method, args: args })
    return new Promise(function (resolve) { releaseFull = resolve })
  }
  return savedCall(method, args)
}
toolByTitle(tree, '重新读取仓库（忽略缓存）').props.onClick()
await wait(10)
tree = await settle()
ok('刷新键发出的是一次整树读，它还没回来', releaseFull !== null)
tree = await clickBox('tmp.bin')
ok('整树读没回来时点框：照样立刻亮（勾选不排队、不等读）', glyphOf(changeRow(tree, 'tmp.bin')) === '☑')
if (releaseFull !== null) {
  /* 这份回答描述的是点击之前的旧工作区：notes.md 在里面是未暂存的。它照常落地 ——
     读管树，勾选账按路径活着，两件事不再互相牵制。 */
  releaseFull({
    ok: true, repo: '/tmp/ws', branch: 'main', detached: false, upstream: '', ahead: 0, behind: 0, sequencer: null,
    staged: [], unstaged: [{ path: 'notes.md', code: 'M' }, { path: 'stale.txt', code: 'M' }], untracked: [], unmerged: [],
  })
}
host.call = savedCall
tree = await settle()
ok('迟到的旧读照常落地：它带来的新行画出来（勾选不再要求丢弃整树读）',
  changeRow(tree, 'stale.txt') !== undefined)
ok('勾选账按路径活着：notes.md 的勾没有被旧读抹掉（「点一下又丢失」不会再犯）',
  glyphOf(changeRow(tree, 'notes.md')) === '☑')
ok('旧读里已经不在的路径自然过滤：tmp.bin 的行没了，也不崩',
  changeRow(tree, 'tmp.bin') === undefined)

/* 7c. 再点一下：取消选中，同样零 rpc */
const untickCalls = calls.length
tree = await clickBox('notes.md')
ok('再点一下取消选中：框就地翻空', glyphOf(changeRow(tree, 'notes.md')) === '☐')
ok('取消选中同样零 rpc', calls.length === untickCalls)

/* 7b 的旧读把它自己那份工作区换上了屏；刷新一次把本套件固定的工作区请回来 ——
   顺带再钉一遍：tmp.bin 的勾是 7b 里点的，跨一次整树读还在（账本按路径保留）。 */
toolByTitle(tree, '重新读取仓库（忽略缓存）').props.onClick()
await wait(10)
tree = await settle()
ok('刷新回固定工作区：tmp.bin 的行回来了，7b 点的勾还亮着',
  glyphOf(changeRow(tree, 'tmp.bin')) === '☑' && changeRow(tree, 'src') !== undefined)
await settle()

/* ── 8. 树行的手势：单击只选中，双击或点三角才展开 ──

   这是 IDEA 的项目树手势，也是读者点名要的那一条：行的第一次点击只是把这一行选中，
   树的形状一点不动；展开/折叠要么双击整行，要么点它左边那个三角。

   对它较真的是未跟踪目录：展开它要读一次目录内容（一次读取），而单击不该顺手把它
   带走 —— 单击就展开的话，想「只选中这一行」的人每次都要多一次目录读。这一节把
   手势逐条钉住，顺带钉住唯一不在这条规矩上的那种行：文件行仍然是单击就看差异，
   那是 IDEA 提交窗口自己的手势（竖着排的列表旁边就是差异，选中即预览）。 */

console.log('')
console.log('== 单击只选中，双击或三角才展开 ==')

const selectedRows = function (t) {
  return byClass(t, 'dsh-git-trow').filter(function (r) {
    return String(r.props.className).split(' ').indexOf('dsh-git-trow-sel') >= 0
  })
}
const isSelected = function (t, label) {
  const row = changeRow(t, label)
  return row !== undefined && String(row.props.className).split(' ').indexOf('dsh-git-trow-sel') >= 0
}
/* 未跟踪目录的展开是一次 git/untracked；这一节数的就是它 */
const dirReads = function () { return untrackedCalls.length }

/* 8a. 已跟踪的目录行：单击只是选中 */
const srcRow = changeRow(tree, 'src')
ok('目录行有它自己的三角（展开是这一个控件的事）',
  srcRow !== undefined && byClass(srcRow, 'dsh-git-tw').length === 1)
const beforeDirClick = calls.length
srcRow.props.onClick()
await wait(10)
tree = await settle()
ok('单击目录行：子行还在（树没有动）', changeRow(tree, 'app.js') !== undefined)
ok('单击目录行：没有发出任何读取', calls.length === beforeDirClick)
ok('单击目录行：这一行变成选中', isSelected(tree, 'src') && selectedRows(tree).length === 1)

/* 8b. 双击同一个目录行：这才收起来 */
/* 手势要是退回「单击就展开」，这一节该报一排 ✗ 而不是抛栈：抛出去会把后面
   所有段落一起带走。 */
const srcAgain = changeRow(tree, 'src')
if (typeof srcAgain.props.onDoubleClick === 'function') srcAgain.props.onDoubleClick()
await wait(10)
tree = await settle()
ok('双击目录行：子行收起来了', changeRow(tree, 'app.js') === undefined)
ok('双击也只是折叠，没有触发别的读取', calls.length === beforeDirClick)
ok('双击之后选中的还是这一行', isSelected(tree, 'src'))

/* 8c. 三角：展开它，并且不把选中改到别的行上去 */
let twistyStopped = false
byClass(changeRow(tree, 'src'), 'dsh-git-tw')[0].props.onClick({ stopPropagation: function () { twistyStopped = true } })
await wait(10)
tree = await settle()
ok('点三角会拦住冒泡（所以它顺手改不了选中）', twistyStopped)
ok('点三角：子行回来了', changeRow(tree, 'app.js') !== undefined)
ok('点三角：选中的还是原来那一行', isSelected(tree, 'src') && selectedRows(tree).length === 1)

/* 8d. 未跟踪目录：先收起来（它是第 6 节展开的） */
const newdirRow = function (t) { return changeRow(t, 'newdir/') }
ok('未跟踪目录行还在（子行也还在）', newdirRow(tree) !== undefined && changeRow(tree, 'a.txt') !== undefined)
const beforeCollapse = dirReads()
byClass(newdirRow(tree), 'dsh-git-tw')[0].props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
ok('收起未跟踪目录：不读任何东西（列表只是藏起来）', dirReads() === beforeCollapse)
ok('收起之后子行不见了', changeRow(tree, 'a.txt') === undefined)

/* 8e. 折叠着的未跟踪目录上单击：只选中 */
const beforeSingle = calls.length
newdirRow(tree).props.onClick()
await wait(10)
tree = await settle()
ok('单击未跟踪目录：只选中，没有去读目录里的文件',
  isSelected(tree, 'newdir/') && dirReads() === beforeCollapse && calls.length === beforeSingle)
ok('单击未跟踪目录：树还是折着的', changeRow(tree, 'a.txt') === undefined)

/* 8f. 双击（真实的双击会先来两次单击，再来 onDoubleClick）：只读一次 */
const beforeDouble = dirReads()
const doubleRow = newdirRow(tree)
doubleRow.props.onClick()
doubleRow.props.onClick()
if (typeof doubleRow.props.onDoubleClick === 'function') doubleRow.props.onDoubleClick()
await wait(10)
tree = await settle()
ok('双击未跟踪目录：这才读一次目录内容', dirReads() - beforeDouble === 1)
ok('双击未跟踪目录：文件列出来了', changeRow(tree, 'a.txt') !== undefined && changeRow(tree, 'b.txt') !== undefined)

/* 8g. 再展开一次会重新读：暂存/提交之后那份列表就是会变的东西 */
byClass(newdirRow(tree), 'dsh-git-tw')[0].props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
const beforeReopen = dirReads()
byClass(newdirRow(tree), 'dsh-git-tw')[0].props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
ok('再展开一次重新读一次（不拿上一次的旧列表凑数）', dirReads() - beforeReopen === 1)

/* 8h. 唯一不在这条规矩上的行：文件行的单击就是「看差异」 */
const beforeFileClick = diffCalls.length
changeRow(tree, 'notes.md').props.onClick()
await wait(10)
tree = await settle()
ok('文件行仍是「单击就看差异」（提交窗口里选中即预览的那个手势）',
  diffCalls.length - beforeFileClick === 1 && diffCalls[diffCalls.length - 1].path === 'notes.md')
toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
ok('返回后还是那棵树，目录的展开状态也还在',
  changeRow(tree, 'app.js') !== undefined && changeRow(tree, 'a.txt') !== undefined)

/* ── 9. 展开未跟踪目录的那一瞬间：读还在飞的时候，列表是 undefined ──

   真实的面板在这里崩过一次，整块面板因此从 slot 上掉下来：

     Cannot read properties of undefined (reading 'length')
     at ChangesPane

   原因是一秒钟的窗口：单击展开 → `untrackedFiles[dir]` 立刻被清掉（好让行说
   「正在读取…」）→ 读回来之前它是 **undefined**。代码先把「正在读取…」画上
   去，然后**照旧**去跑 `for (k < list.length)` —— 那就是 undefined.length。

   为什么以前没发现：测试里的 mock 是立刻回答的，`await wait(10)` 之后列表早就
   在了，这一帧从来没被渲染过。**mock 越快，越看不见这条缝。** 所以这一节把
   `git/untracked` 扣住不回答，专门渲染那一帧。 */

console.log('')
console.log('== 展开未跟踪目录，读还没回来 ==')

const beforeHeld = host.call
let releaseHeld = null
host.call = function (method, args) {
  if (method === 'git/untracked') {
    untrackedCalls.push(args)
    return new Promise(function (resolve) { releaseHeld = resolve })
  }
  return beforeHeld(method, args)
}
/* 先收起来，才能再展开一次（展开的那一下就是这一节的被测对象） */
byClass(newdirRow(tree), 'dsh-git-tw')[0].props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
byClass(newdirRow(tree), 'dsh-git-tw')[0].props.onClick({ stopPropagation: function () {} })
await wait(10)
let paneCrash = null
try {
  tree = await settle()
} catch (error) {
  paneCrash = error
}
ok('读还在飞的时候渲染这一棵树不会抛异常'
  + (paneCrash === null ? '' : '：' + String(paneCrash && paneCrash.message)),
  paneCrash === null)
ok('这一帧里那一行说的是「正在读取…」',
  paneCrash === null && tree !== null && textOf(tree).indexOf('正在读取') >= 0)
if (releaseHeld !== null) {
  releaseHeld({ ok: true, dir: 'newdir/', files: ['newdir/a.txt', 'newdir/deep/b.txt'], truncated: false })
}
host.call = beforeHeld
let afterCrash = null
try {
  tree = await settle()
} catch (error) {
  afterCrash = error
}
ok('读回来之后文件行照常出现（那一帧只是中间态，不是终点）',
  afterCrash === null && changeRow(tree, 'a.txt') !== undefined && changeRow(tree, 'b.txt') !== undefined)

/* ── 10. 两个分组，两个视图 ──

   IDEA 的提交窗不是一个「git 看到的东西」的大列表：它有一个变更列表（git 管着的
   改动），下面另起一个 **Unversioned Files** 节点（git 还没见过的路径）。以前这个
   面板把两者混在一棵树里 —— 未跟踪的目录就夹在被跟踪的目录中间，唯一能分辨的办法
   是去读每一行的状态字母。

   另一条轴是 IDEA 的另一个开关：按目录折叠的树，还是每个文件一行的扁平列表。同一批
   行、同样的框、同样的手势，差别只在标签和缩进（扁平视图按路径排序）。

   这一节还钉住两件后来改掉的事：扁平行里**文件名排在目录前面**（`.../impl/` 那样的
   长路径先出现的话，行尾裁掉的正好是文件名），以及那个开关**住在面板头部**、只在变更
   页出现 —— 它以前在列表上方单独占一行，两个词花掉列表一整行的高度。 */

console.log('')
console.log('== 两组：默认变更列表 / 新增的文件 ==')

const groupTitleRow = function (t, label) {
  return byClass(t, 'dsh-git-cgroup').filter(function (r) { return textOf(r).indexOf(label) >= 0 })[0]
}
/* 每个文件行属于哪一组：按行序走，遇到分组标题就换组 */
const membersOf = function (t, label) {
  const rows = byClass(t, 'dsh-git-trow')
  const out = []
  let current = ''
  for (let i = 0; i < rows.length; i += 1) {
    if (String(rows[i].props.className).indexOf('dsh-git-cgroup') >= 0) { current = textOf(rows[i]); continue }
    if (current.indexOf(label) >= 0) out.push(textOf(rows[i]))
  }
  return out
}
const trackedDirRow = function (t) {
  return byClass(t, 'dsh-git-trow').filter(function (r) {
    return textOf(r).indexOf('个文件') >= 0 && String(r.props.className).indexOf('dsh-git-cgroup') < 0
  })[0]
}

const groupTitles = byClass(tree, 'dsh-git-cgroup').map(function (r) { return textOf(r) })
ok('两个分组都在，各带自己的条数（变更列表 2 个文件 / 未跟踪 1 个文件 + 1 个目录）',
  groupTitles.length === 2
  && groupTitles[0].indexOf('默认变更列表') >= 0 && groupTitles[0].indexOf('2 个文件') >= 0
  && groupTitles[1].indexOf('新增的文件') >= 0 && groupTitles[1].indexOf('1 个文件 + 1 个目录') >= 0)
ok('变更列表排在新增的文件前面（IDEA 的顺序）', groupTitles.length === 2
  && groupTitles[0].indexOf('默认变更列表') >= 0 && groupTitles[1].indexOf('新增的文件') >= 0)

const inTracked = membersOf(tree, '默认变更列表')
const inUnversioned = membersOf(tree, '新增的文件')
ok('未跟踪的目录和新增的文件都落在未跟踪这一组',
  inUnversioned.some(function (x) { return x.indexOf('newdir/') >= 0 })
  && inUnversioned.some(function (x) { return x.indexOf('tmp.bin') >= 0 }))
ok('被跟踪的文件一个都不在未跟踪组里（以前它们混在一棵树里）',
  inUnversioned.every(function (x) { return x.indexOf('app.js') < 0 && x.indexOf('notes.md') < 0 }))
ok('目录树在变更列表这一组里', inTracked.some(function (x) { return x.indexOf('src') >= 0 })
  && inTracked.some(function (x) { return x.indexOf('app.js') >= 0 }))
ok('未跟踪目录里列出来的文件也算未跟踪组的（它们跟着自己的目录）',
  inUnversioned.some(function (x) { return x.indexOf('a.txt') >= 0 }))

console.log('')
console.log('== 两个视图：树 / 扁平 ==')
const viewBtn = function (t, label) {
  return buttons(t).filter(function (b) {
    return textOf(b) === label && String(b.props.className).indexOf('dsh-git-cview') >= 0
  })[0]
}
/* 这一节剩下的断言都要点控件：分组或开关要是退回去了，这里该报 ✗ 而不是抛栈 ——
   抛出去会把这一节剩下的断言一起带走，回归信号就只剩一个栈。 */
const press = function (node, name, extra) {
  if (node !== undefined && typeof node.props[name] === 'function') node.props[name](extra)
}
ok('工具条上有两个视图按钮', viewBtn(tree, '树') !== undefined && viewBtn(tree, '扁平') !== undefined)
ok('默认是树视图（src/ 带条数的那一行在）',
  trackedDirRow(tree) !== undefined && textOf(trackedDirRow(tree)).indexOf('src') >= 0)
/* 开关不住在列表上方那一行里了：它在面板头部的最右端，和页签、同步按钮、分支同一行。 */
const topBar = byClass(tree, 'dsh-git-top')[0]
const topKids = topBar === undefined ? [] : topBar.props.children
const topLast = topKids.length === 0 ? undefined : topKids[topKids.length - 1]
/* 「全部差异」从视图胶囊里搬出来之后，头部最右端是包着「胶囊 + 那一枚独立按钮」的
   容器（dsh-git-viewbar）：这一条原本钉的就是「视图开关住在头部最右端」，现在把
   最右端这一格连同它里面的胶囊一起钉（放宽的是外层那一层，不是位置本身）。 */
ok('视图开关住在面板头部（最右端），不再自己占一行',
  byClass(tree, 'dsh-git-cbar').length === 0
  && topBar !== undefined && textOf(topBar).indexOf('扁平') >= 0
  && topLast !== undefined && String(topLast.props.className).indexOf('dsh-git-viewbar') >= 0
  && byClass(topLast, 'dsh-git-cviews').length === 1
  && byClass(tree, 'dsh-git-clist').length === 1
  && textOf(byClass(tree, 'dsh-git-clist')[0]).indexOf('扁平') < 0)
/* 布局是 CSS 的事，量不到（这一套没有真的排版引擎）：钉住那两条规则本身 ——
   一行把这一组推到最右端，另一行让目录压暗、和名字隔开 8px。 */
const panelCss = fs.readFileSync(process.env.GP_SRC || new URL('../client.js', import.meta.url).pathname, 'utf8')
ok('样式把开关推到头部那一行的最右端（margin-left:auto）',
  /\.dsh-git-viewbar\{[^}]*margin-left:auto/.test(panelCss))
ok('扁平的目录格是压暗的小字、和名字隔开（.dsh-git-tpath 的二级色 + margin-left）',
  /\.dsh-git-tpath\{[^}]*color:var\(--dsw-alias-label-secondary\)/.test(panelCss)
  && /\.dsh-git-tpath\{[^}]*margin-left:8px/.test(panelCss))

press(viewBtn(tree, '扁平'), 'onClick')
await wait(10)
tree = await settle()
const flatTexts = byClass(tree, 'dsh-git-trow').map(function (r) { return textOf(r) })
const flatRow = function (t, name) {
  return byClass(t, 'dsh-git-trow').filter(function (r) { return textOf(r).indexOf(name) >= 0 })[0]
}
ok('扁平视图：目录行没有了（每个文件一行）', trackedDirRow(tree) === undefined)
/* 一行的文本是「名字 + 目录」拼起来的（中间那 8px 是 CSS 的 margin，不在文本里），
   所以「一个文件一行」要看的是这两部分在同一行上。 */
const flatHas = function (name, dir) {
  return flatTexts.some(function (x) { return x.indexOf(name) >= 0 && x.indexOf(dir) >= 0 })
}
ok('扁平视图：每个文件还是一行，名字和它的目录在同一行里',
  flatHas('app.js', 'src/') && flatTexts.some(function (x) { return x.indexOf('notes.md') >= 0 }))
/* 名字必须排在目录前面：一条 120 字的路径先出现的话，行尾裁掉的正好是文件名。 */
const flatApp = flatRow(tree, 'app.js')
ok('扁平视图：文件名排在目录前面（名字在行的开头那一格）',
  flatApp !== undefined && byClass(flatApp, 'dsh-git-tname').length === 1
  && textOf(byClass(flatApp, 'dsh-git-tname')[0]).indexOf('app.js') === 0)
ok('扁平视图：目录单独一格、压暗（.dsh-git-tpath），不再是名字那一格的一部分',
  flatApp !== undefined && byClass(flatApp, 'dsh-git-tpath').length === 1
  && textOf(byClass(flatApp, 'dsh-git-tpath')[0]) === 'src/')
ok('扁平视图：按路径排序（notes.md 排在 src/app.js 前面）',
  flatTexts.findIndex(function (x) { return x.indexOf('notes.md') >= 0 })
  < flatTexts.findIndex(function (x) { return x.indexOf('app.js') >= 0 }))
ok('扁平视图：未跟踪目录行还在，展开的列表也是一行一个名字',
  changeRow(tree, 'newdir/') !== undefined && flatHas('a.txt', 'newdir/'))
ok('扁平视图里分组照样是两组', byClass(tree, 'dsh-git-cgroup').length === 2)

const stored = JSON.parse(store['dsh.git-idea.settings'] || '{}')
ok('视图选择被记住了（写进这个浏览器的偏好）', stored.changesView === 'flat')

/* 重新挂载一遍：偏好是「记住」，不是「这一次会话里凑巧还在」 */
fibers.clear()
tree = await openPanel()
buttons(tree).find(function (b) { return textOf(b).indexOf('变更') >= 0 }).props.onClick()
await wait(10)
tree = await settle()
ok('重开面板仍然是扁平视图（偏好真的生效）',
  trackedDirRow(tree) === undefined
  && byClass(tree, 'dsh-git-trow').some(function (r) {
    const t = textOf(r)
    return t.indexOf('app.js') >= 0 && t.indexOf('src/') >= 0
  }))

press(viewBtn(tree, '树'), 'onClick')
await wait(10)
tree = await settle()
ok('切回树视图：目录行回来了', trackedDirRow(tree) !== undefined)
/* 树视图不重复目录：层级本身就是那条路径。 */
const treeApp = changeRow(tree, 'app.js')
ok('树视图的行里没有第二个目录格',
  treeApp !== undefined && byClass(treeApp, 'dsh-git-tpath').length === 0)
ok('偏好跟着改回 tree', JSON.parse(store['dsh.git-idea.settings']).changesView === 'tree')

console.log('')
console.log('== 分组标题守同一条手势 ==')
const unvTitle = groupTitleRow(tree, '新增的文件')
ok('分组标题给了「双击」提示', unvTitle !== undefined && String(unvTitle.props.title).indexOf('双击') > 0)
press(unvTitle, 'onClick')
await wait(10)
tree = await settle()
ok('单击分组标题：只选中，组里的行都还在',
  changeRow(tree, 'tmp.bin') !== undefined
  && groupTitleRow(tree, '新增的文件') !== undefined
  && String(groupTitleRow(tree, '新增的文件').props.className).indexOf('dsh-git-trow-sel') >= 0)
press(groupTitleRow(tree, '新增的文件'), 'onDoubleClick')
await wait(10)
tree = await settle()
ok('双击分组标题：这一组折起来（行不见了，标题还在）',
  changeRow(tree, 'tmp.bin') === undefined && groupTitleRow(tree, '新增的文件') !== undefined)
ok('另一组不受影响（变更列表还在）', changeRow(tree, 'app.js') !== undefined)

/* 开关只出现在它管得着的那一页：历史页上它什么也切不了，就不该在那里。 */
console.log('')
console.log('== 视图开关只在变更页出现 ==')
const tabBtn = function (t, label) {
  return buttons(t).filter(function (b) {
    return textOf(b).indexOf(label) >= 0 && String(b.props.className).indexOf('dsh-git-tab') >= 0
  })[0]
}
press(tabBtn(tree, '历史'), 'onClick')
await wait(10)
tree = await settle()
ok('历史页没有这个开关', viewBtn(tree, '扁平') === undefined && viewBtn(tree, '树') === undefined)
press(tabBtn(tree, '变更'), 'onClick')
await wait(10)
tree = await settle()
ok('回到变更页它又在了', viewBtn(tree, '扁平') !== undefined && viewBtn(tree, '树') !== undefined)

/* ── 11. 一组一个框，和「这些数字数的是什么」──

   读者指出的两件事：每个变更列表该有自己的全选框，以及右边那句统计看起来和勾选框对不上。

   第一件是 IDEA 的行为：它的变更列表节点本来就带框。框放在文件行那一列框的最左边一格，
   点它整组进索引、再点整组出来（半选的时候点 = 全选）。

   第二件是真错：git 把未跟踪的目录折叠成一条以 / 结尾的条目，那**一个框**代表底下多少个
   文件是展开之前不知道的。把它算成「1 个文件」就对不上了 —— 十个框里有三个是目录，句子
   却写「共 10 个文件」；而那三个目录一旦勾上，又会被说成「已暂存 3 个文件」。现在文件与
   目录分开数，暂存的比例数的是**项**（框的个数），拆解写在分组标题和提示里。

   这一段从一次干净的重新挂载开始：前面每一节都在改这棵树。 */
console.log('')
console.log('== 一组一个框 ==')
fibers.clear()
tree = await openPanel()
press(tabBtn(tree, '变更'), 'onClick')
await wait(10)
tree = await settle()

const groupRow = function (t, label) {
  return byClass(t, 'dsh-git-cgroup').filter(function (r) { return textOf(r).indexOf(label) >= 0 })[0]
}
const groupBox = function (t, label) {
  const row = groupRow(t, label)
  return row === undefined ? undefined : byClass(row, 'dsh-git-cbox')[0]
}
const stageLineOf = function (t) {
  const line = collect(t).filter(function (n) { return String(textOf(n)).indexOf('已暂存 /') >= 0 || String(textOf(n)).indexOf('已暂存 ') === 0 })[0]
  return line === undefined ? '' : textOf(line)
}
/* 组头的框＝全选/全不选这一组的勾选账（勾=选中，见第 6/7 节）：点它零 rpc，组里
   有勾有不勾画 ▣。真把整组送进索引的是组工具条的「添加」（gp45/gp91 钉）。 */
ok('两组的框都空着：勾选账本是干净的（框不再反映索引——变更列表组里明明有已暂存的）',
  groupBox(tree, '默认变更列表') !== undefined && textOf(groupBox(tree, '默认变更列表')) === '☐'
  && groupBox(tree, '新增的文件') !== undefined && textOf(groupBox(tree, '新增的文件')) === '☐')
ok('条数把文件和目录分开数（不再把折叠的目录算成 1 个文件）',
  textOf(groupRow(tree, '新增的文件')).indexOf('1 个文件 + 1 个目录') >= 0
  && textOf(groupRow(tree, '默认变更列表')).indexOf('2 个文件') >= 0
  && textOf(groupRow(tree, '新增的文件')).indexOf('个目录') >= 0)
ok('右边那句数的是框（项），不再是「个文件」（这句跟勾选账无关，照旧）',
  stageLineOf(tree).indexOf('已暂存 1 / 共 4 项') >= 0)

const groupCallsBefore = calls.length
press(groupBox(tree, '默认变更列表'), 'onClick', { stopPropagation: function () {} })
await wait(10)
tree = await settle()
ok('点变更列表的组头框：整组全选（零 rpc，notes.md 与 src/app.js 都进账）',
  calls.length === groupCallsBefore
  && groupBox(tree, '默认变更列表') !== undefined && textOf(groupBox(tree, '默认变更列表')) === '☑'
  && glyphOf(changeRow(tree, 'notes.md')) === '☑' && glyphOf(changeRow(tree, 'app.js')) === '☑')
ok('点框不算选中这一行（框自己 stopPropagation）',
  String(groupRow(tree, '默认变更列表').props.className).indexOf('dsh-git-trow-sel') < 0)

/* 全选之后，同一个框是「全不选」 */
press(groupBox(tree, '默认变更列表'), 'onClick', { stopPropagation: function () {} })
await wait(10)
tree = await settle()
ok('全选的组再点一次：整组全不选（还是零 rpc，账全撤了）',
  calls.length === groupCallsBefore
  && groupBox(tree, '默认变更列表') !== undefined && textOf(groupBox(tree, '默认变更列表')) === '☐'
  && glyphOf(changeRow(tree, 'notes.md')) === '☐')

/* 半选：只勾组里的一个文件，组头画 ▣，另一组不受影响 */
byClass(changeRow(tree, 'notes.md'), 'dsh-git-cbox')[0].props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
ok('组里一个文件勾着：组头是半选 ▣（▣=部分勾），组里另一行还是空框',
  groupBox(tree, '默认变更列表') !== undefined && textOf(groupBox(tree, '默认变更列表')) === '▣'
  && glyphOf(changeRow(tree, 'app.js')) === '☐')
ok('另一组的框不受牵连（勾选账按组分格）',
  groupBox(tree, '新增的文件') !== undefined && textOf(groupBox(tree, '新增的文件')) === '☐')
ok('工具条跟着勾选走：这一组说「已勾选 1 项」，另一组说「已勾选 0 项」',
  (function () {
    const bars = byClass(tree, 'dsh-git-ctools')
    return bars.length === 2 && textOf(bars[0]).indexOf('已勾选 1 项') >= 0
      && textOf(bars[1]).indexOf('已勾选 0 项') >= 0
  })())

/* ── 12. 未跟踪的条目：字符串形状也要认 ──

   git 的未跟踪列表在这一半有两种形状：Host 现在返回对象 `{path, code}`，但裸字符串一直
   也是合法的（这个套件自己的 mock 用的就是字符串）。`mergeChanges` 两种都认，另外两个读
   这些列表的地方不认 —— 它们直接读 `entry.path`，在字符串上是 `undefined`，于是**按路径
   的读永远盖不掉一条字符串条目**：勾上一个未跟踪目录、它的文件已经进了索引，那条折叠的
   目录行还留在「新增的文件」里（量到过：十个框说「共 6 个文件」，一边是暂存好的文件、
   一边是同名的目录），而 `pathsOfInterest` 在一棵「全是未跟踪」的树上会回答「没有要问的
   路径」，把省时间的那次按路径读变回整棵树的 `git status`。

   这一节用一个和 Host 一样回答的 mock（`partial: true` + `paths` + 只关于这些路径的列表）
   来钉它：暂存一个未跟踪目录之后，那条目录行必须消失。 */
console.log('')
console.log('== 未跟踪条目：两种形状 ==')
fibers.clear()
tree = await openPanel()
press(tabBtn(tree, '变更'), 'onClick')
await wait(10)
tree = await settle()

ok('前提：未跟踪目录在新增那一组里',
  membersOf(tree, '新增的文件').some(function (x) { return x.indexOf('newdir/') >= 0 })
  && membersOf(tree, '新增的文件').some(function (x) { return x.indexOf('tmp.bin') >= 0 }))

const shapeSaved = host.call
host.call = function (method, args) {
  if (method === 'git/panel' && args != null && args.quick !== true && Array.isArray(args.paths)) {
    calls.push({ method: method, args: args })
    const staged = []
    const untracked = []
    for (let i = 0; i < args.paths.length; i += 1) {
      const p = args.paths[i]
      if (p === 'newdir/') {
        staged.push({ path: 'newdir/a.txt', code: 'A.' }, { path: 'newdir/deep/b.txt', code: 'A.' })
      } else {
        untracked.push({ path: p, code: '??' })
      }
    }
    return Promise.resolve({
      ok: true, partial: true, paths: args.paths, repo: '/tmp/ws', branch: 'main', detached: false,
      upstream: '', ahead: 0, behind: 0, sequencer: null,
      staged: staged, unstaged: [], untracked: untracked, unmerged: [],
    })
  }
  return shapeSaved(method, args)
}
const shapeDir = changeRow(tree, 'newdir/')
/* 勾选只把目录记进选中账（零 rpc）；把勾选变成索引改动的是组工具条的「添加」。
   走它正好把这一节要钉的读路径也踩到：确认读按路径问（mock 只答被问的）。 */
if (shapeDir !== undefined) byClass(shapeDir, 'dsh-git-cbox')[0].props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
const shapeTools = byClass(tree, 'dsh-git-ctools').filter(function (t) { return textOf(t).indexOf('已勾选 1 项') >= 0 })[0]
const shapeAdd = shapeTools === undefined ? undefined : buttons(shapeTools).filter(function (b) { return textOf(b) === '添加' })[0]
ok('（前情）勾选目录之后，新增那组工具条的「添加」可用了',
  shapeAdd !== undefined && shapeAdd.props.disabled !== true)
if (shapeAdd !== undefined) shapeAdd.props.onClick()
await wait(30)
tree = await settle()
host.call = shapeSaved

ok('暂存未跟踪目录：里面的文件出现在**同一组**里（索引里的 A… 也算新文件）',
  membersOf(tree, '新增的文件').some(function (x) { return x.indexOf('a.txt') >= 0 })
  && membersOf(tree, '默认变更列表').every(function (x) { return x.indexOf('a.txt') < 0 }))
ok('而那条折叠的目录行不在这一组里了（按路径的读盖得掉字符串条目）',
  membersOf(tree, '新增的文件').every(function (x) { return x.indexOf('newdir/') < 0 }))
ok('同一次读没动别的路径（tmp.bin 还在未跟踪里）',
  membersOf(tree, '新增的文件').some(function (x) { return x.indexOf('tmp.bin') >= 0 }))

/* 三处读未跟踪列表的地方必须走同一个读法。按路径的读（`mergePanelStatus`）和
   「要问哪些路径」（`pathsOfInterest`）都要认字符串形状 —— 少了前者，条目永远盖不掉；
   少了后者，一棵全是未跟踪路径的树会让这条捷径回答「没有要问的」，把省时间的按路径读
   变回整棵树的 `git status`。 */
ok('按路径的读和「问哪些路径」都走 entryPath（一个读法，两种形状）',
  /function mergePanelStatus[\s\S]{0,1600}entryPath\(/.test(panelCss)
  && /function pathsOfInterest[\s\S]{0,1600}entryPath\(/.test(panelCss)
  && /function stageLocally[\s\S]{0,1600}entryPath\(/.test(panelCss))

/* ── 13. 勾一下只动账本：零 rpc、不变暗、不挪窝 ──

   勾选还是暂存开关的年代，这一节钉的是乐观补丁那条链（一次 git/stage + 一次按路径
   的确认读 + busy 全局面板 + 行挪窝/跳组）。勾选add 那次改造之后，勾=选中：点击只写
   勾选账本（纯前端状态），那套链对点框整个用不上了。老三样 guards 换成新三样：

   1. 零 rpc：点了不发 git/stage、不发确认读（真把勾选变成索引改动的只有组工具条的
      「添加」、右键菜单和提交按钮的自动 add）；
   2. 不变暗：面板级 busy 不为点框抬起 —— 头部工具与提交按钮的透明度、提交按钮的
      「处理中…」换字，都不该出现；
   3. 不挪窝：行的次序只由路径决定，勾上/取消勾选都不改行序、不改组。
   4. 提交跟着勾选走：勾选后点提交，git/commit 直接带着 paths（勾选中尚未暂存的）
      发出去，不 stageAll、也没有独立的 git/stage；提交成功把这次勾选清账。 */

console.log('')
console.log('== 勾一下只动账本 ==')

const rowsInGroup = function (t, label) {
  const rws = byClass(t, 'dsh-git-trow')
  const out = []
  let cur = ''
  for (let i = 0; i < rws.length; i += 1) {
    if (String(rws[i].props.className).indexOf('dsh-git-cgroup') >= 0) { cur = textOf(rws[i]); continue }
    if (cur.indexOf(label) >= 0) {
      /* 名字那一格，不是整行的文字：行里还有框、状态字母，次序要比的是
         「哪个文件在第几个」，那些都不是位置。 */
      const cell = byClass(rws[i], 'dsh-git-tname')[0]
      out.push(cell === undefined ? textOf(rws[i]) : textOf(cell))
    }
  }
  return out
}
const dimmedTools = function (t) {
  return byClass(t, 'dsh-git-tool').filter(function (b) { return b.props.disabled === true }).length
}
const primaryText = function (t) {
  const b = byClass(t, 'dsh-git-primary')[0]
  return b === undefined ? '' : textOf(b)
}
const sameOrder = function (a, b) {
  return a.length === b.length && a.every(function (x, i) { return x === b[i] })
}

/* 三个未跟踪条目（zztail 故意排在中间）：行序前提要 ≥3 条才数得出「挪窝」。 */
const tickState = {
  staged: [{ path: 'src/app.js', code: 'M.' }],
  unstaged: [{ path: 'src/app.js', code: 'M.' }, { path: 'notes.md', code: 'M.' }],
  untracked: [{ path: 'tmp.bin', code: '??' }, { path: 'zztail.bin', code: '??' }, { path: 'newdir/', code: '??' }],
}
const tickIdentity = {
  ok: true, repo: '/tmp/ws', branch: 'main', detached: false,
  upstream: 'origin/main', ahead: 0, behind: 0, sequencer: null,
}
const tickSaved = host.call
let commitAsk = null
host.call = function (method, args) {
  if (method === 'git/panel') {
    calls.push({ method: method, args: args })
    if (args != null && args.quick === true) return Promise.resolve(tickIdentity)
    return Promise.resolve(Object.assign({}, tickIdentity, {
      staged: tickState.staged.slice(), unstaged: tickState.unstaged.slice(),
      untracked: tickState.untracked.slice(), unmerged: [],
    }))
  }
  if (method === 'git/commit') {
    commitAsk = { method: method, args: args }
    return Promise.resolve({ ok: true, repo: '/tmp/ws', stdout: '', stderr: '', exitCode: 0 })
  }
  return tickSaved(method, args)
}
const tickElement = function () { return makeElement(popover, { sessionId: 's-1' }) }

fibers.clear()
tree = await openPanel()
press(tabBtn(tree, '变更'), 'onClick')
await wait(10)
tree = await settle()

ok('前提：两组都按路径排，和勾选状态无关（新增那一组是 newdir/ · tmp.bin · zztail.bin）',
  sameOrder(rowsInGroup(tree, '新增的文件'), ['newdir/', 'tmp.bin', 'zztail.bin'])
  && sameOrder(rowsInGroup(tree, '默认变更列表'), ['src', 'app.js', 'notes.md']))

const tickFrame = async function (label) {
  const row = changeRow(tree, label)
  const box = row === undefined ? undefined : byClass(row, 'dsh-git-cbox')[0]
  if (box === undefined) return null
  calls.length = 0
  box.props.onClick({ stopPropagation: function () {} })
  const frame1 = renderRoot(tickElement(), 'pop')
  await wait(20)
  tree = await settle()
  return { frame1: frame1, calls: calls.slice() }
}

/* ── 勾上 ── */
const orderBefore = rowsInGroup(tree, '新增的文件')
const on = await tickFrame('zztail.bin')
ok('勾上：零 rpc（一条 git/stage、一条确认读都没有）',
  on !== null && on.calls.length === 0)
ok('勾上：第一帧框就亮了（不用等任何回话）',
  on !== null && glyphOf(changeRow(on.frame1, 'zztail.bin')) === '☑')
ok('勾上：这一帧和落定帧里那一行的位置一模一样（行序只由路径决定）',
  on !== null && sameOrder(rowsInGroup(on.frame1, '新增的文件'), orderBefore)
  && sameOrder(rowsInGroup(tree, '新增的文件'), orderBefore))
ok('勾上：它还在新增的文件里（选中不挪组），默认变更列表里没有它',
  on !== null && rowsInGroup(tree, '新增的文件').indexOf('zztail.bin') >= 0
  && membersOf(tree, '默认变更列表').every(function (x) { return x.indexOf('zztail.bin') < 0 }))
ok('勾上：这一刻面板没有变暗 —— 头部没有工具被禁用',
  on !== null && dimmedTools(on.frame1) === 0)
ok('勾上：提交按钮换成「提交 勾选1 项」，没有变成「处理中…」',
  on !== null && primaryText(on.frame1) === '提交 勾选1 项'
  && primaryText(on.frame1).indexOf('处理中') < 0)

/* ── 取消勾选：不挪窝，也不跳组 ── */
const off = await tickFrame('zztail.bin')
ok('取消勾选：同样零 rpc',
  off !== null && off.calls.length === 0)
ok('取消勾选：框就地翻空，状态字母还是 ?（留在未跟踪组里）',
  off !== null && glyphOf(changeRow(off.frame1, 'zztail.bin')) === '☐'
  && textOf(byClass(changeRow(off.frame1, 'zztail.bin'), 'dsh-git-st')[0]) === '?'
  && membersOf(off.frame1, '默认变更列表').every(function (x) { return x.indexOf('zztail.bin') < 0 }))
ok('取消勾选：帧序不动，它留在原处',
  off !== null && sameOrder(rowsInGroup(off.frame1, '新增的文件'), orderBefore)
  && sameOrder(rowsInGroup(tree, '新增的文件'), orderBefore))
ok('取消勾选：面板同样没有变暗，按钮没换字',
  off !== null && dimmedTools(off.frame1) === 0 && primaryText(off.frame1).indexOf('处理中') < 0)

/* ── 提交跟着勾选走：勾选的未暂存路径随 git/commit 的 paths 一起提交 ── */
const commitFlow = await (async function () {
  const box = byClass(changeRow(tree, 'tmp.bin'), 'dsh-git-cbox')[0]
  calls.length = 0
  box.props.onClick({ stopPropagation: function () {} })
  await wait(5)
  const textarea = collect(tree).filter(function (n) { return n.type === 'textarea' })[0]
  if (textarea !== undefined) textarea.props.onChange({ target: { value: '把这次勾上提交掉' } })
  await wait(5)
  tree = await settle()
  const button = byClass(tree, 'dsh-git-primary')[0]
  const label = button === undefined ? '' : textOf(button)
  const title = button === undefined ? '' : String(button.props.title)
  if (button !== undefined && button.props.disabled !== true) button.props.onClick()
  await wait(10)
  tree = await settle()
  return { label: label, title: title, methods: calls.map(function (c) { return c.method }) }
})()
ok('勾选后提交按钮的话术带着勾选数（提交 勾选1 项），title 说先 add 再提交',
  commitFlow.label === '提交 勾选1 项' && commitFlow.title.indexOf('git add') >= 0
  && commitFlow.title.indexOf('再提交') >= 0)
ok('点提交直接发出 git/commit，paths 就是勾选的那条，不带 stageAll',
  commitAsk != null && commitAsk.args.message === '把这次勾上提交掉'
  && JSON.stringify(commitAsk.args.paths) === '["tmp.bin"]'
  && commitAsk.args.stageAll === undefined)
ok('没有独立的 git/stage（add 在 commit 里捎带，不发第二条 rpc）',
  commitFlow.methods.indexOf('git/stage') < 0)
ok('提交成功把这次勾选清账：框回到空，按钮话术回到索引现状',
  glyphOf(changeRow(tree, 'tmp.bin')) === '☐'
  && textOf(tree).indexOf('已勾选 0 项') >= 0
  && primaryText(tree).indexOf('提交 勾选') < 0 && primaryText(tree).indexOf('提交') === 0)

/* 同一个判据只能有一处：「这个路径是新增吗」。分组规则（isNewFile）和暂存乐观补丁的
   预测（stageLocally）必须问同一个问题，不然两种字母形状又会各认各的。 */
ok('「是不是新增」只有一个读法（isNewFile 和 stageLocally 都走 addedInIndex）',
  /function addedInIndex[\s\S]{0,200}slice\(0, 1\) === 'A'/.test(panelCss)
  && /function isNewFile[\s\S]{0,400}addedInIndex\(/.test(panelCss)
  && /function stageLocally[\s\S]{0,2000}addedInIndex\(/.test(panelCss))

host.call = tickSaved

/* ═══ 14. 提交下的文件列表：目录行 ═══
   提交的文件列表和左侧的树画的是同一种目录行（同一个 `treeDirRow`）。这一节把
   「同一种」钉住：以前没有任何一套件画过它 —— 每个套件给 `git/commit-detail` 的
   files 都是一层的，目录行只有树那边有断言，所以那一份复制品可以静静地偏离。 */
console.log('')
console.log('== 提交下的文件列表：目录行 ==')
const detailSaved = host.call
host.call = function (method, args) {
  if (method === 'git/commit-detail') {
    return Promise.resolve({
      ok: true, repo: '/tmp/ws', hash: (args && args.hash) || 'aaa111',
      subject: 'detail subject', body: '', author: 'mays', date: '2026-09-16T10:00:00',
      files: [
        { status: 'M', path: 'deep/inner/app.js', from: null },
        { status: 'A', path: 'deep/README.md', from: null },
        { status: 'M', path: 'notes.md', from: null },
      ],
      branches: ['main'],
    })
  }
  return detailSaved(method, args)
}
press(buttons(tree).find(function (b) { return textOf(b).indexOf('历史') >= 0 }), 'onClick')
await wait(10)
tree = await settle()
press(byClass(tree, 'dsh-git-crow')[0], 'onClick')
await wait(10)
tree = await settle()

const paneOf = function (t) { return byClass(t, 'dsh-git-detail')[0] }
const paneRows = function (t) { return byClass(paneOf(t), 'dsh-git-trow') }
/* 目录行带一个条数（`dsh-git-tdim`），文件行带状态字母 —— 这是两者的分界 */
const paneDir = function (t, name) {
  return paneRows(t).filter(function (r) {
    return byClass(r, 'dsh-git-tdim').length === 1 && textOf(r).indexOf(name) >= 0
  })[0]
}
const paneFile = function (t, name) {
  return paneRows(t).filter(function (r) {
    return byClass(r, 'dsh-git-tdim').length === 0 && textOf(r).indexOf(name) >= 0
  })[0]
}
const deepDir = paneDir(tree, 'deep')
ok('提交的文件列表里画出了目录行', deepDir !== undefined && paneDir(tree, 'inner') !== undefined)
ok('目录行的条数说得清是什么的条数',
  deepDir !== undefined && textOf(byClass(deepDir, 'dsh-git-tdim')[0]) === '2 个文件')
ok('缩进按层级来（deep 6px，inner 18px）',
  deepDir !== undefined && paneDir(tree, 'inner') !== undefined
  && String(deepDir.props.style.paddingLeft) === '6px'
  && String(paneDir(tree, 'inner').props.style.paddingLeft) === '18px')

press(deepDir, 'onClick')
await wait(10)
tree = await settle()
ok('单击目录行：只选中，不折叠（里面的行都还在）',
  paneDir(tree, 'deep') !== undefined
  && String(paneDir(tree, 'deep').props.className).indexOf('dsh-git-trow-sel') >= 0
  && paneDir(tree, 'inner') !== undefined && paneFile(tree, 'notes.md') !== undefined)

press(paneDir(tree, 'deep'), 'onDoubleClick')
await wait(10)
tree = await settle()
ok('双击目录行：这一层折起来（深处的行不见了，别的还在）',
  paneDir(tree, 'deep') !== undefined
  && paneDir(tree, 'inner') === undefined
  && paneFile(tree, 'notes.md') !== undefined)

press(paneDir(tree, 'deep'), 'onDoubleClick')
await wait(10)
tree = await settle()
ok('再双击展开：深处的行回来了', paneDir(tree, 'inner') !== undefined)

/* 一处构造，五个调用点。谁再把它抄回去一份，这里就会红；调用点数不是封死的
   数字 —— 每棵合法复用同一份构造的树都跟着数：分支树（50-log.js，传树自己的
   props，不接 onContext）、提交详情与选区合并视图（52-detail.js，接 onContext
   的行传各树自己的 handle）、差异右列的 commit / changes 两路（55-diff.js）。 */
ok('目录行只有一份构造，五个调用点（分支树、提交详情、合并视图、差异右列两路）',
  (panelCss.match(/function treeDirRow/g) || []).length === 1
  && (panelCss.match(/push\(treeDirRow\(node, \w+,/g) || []).length === 5)

const beforeDetailDiff = diffCalls.length
press(paneFile(tree, 'app.js'), 'onClick')
await wait(10)
tree = await settle()
ok('从提交的文件列表点开的是那次提交的差异',
  diffCalls.length - beforeDetailDiff === 1
  && diffCalls[diffCalls.length - 1].mode === 'commit'
  && diffCalls[diffCalls.length - 1].ref === 'aaa111'
  && diffCalls[diffCalls.length - 1].path === 'deep/inner/app.js')
host.call = detailSaved

/* ═══ 15. 提交身份：提交被拒的原因不在仓库里 ═══
   `git commit` 在没有作者身份时整个失败，而 git 为它印八行英文（"Author identity
   unknown"、"Run git config --global …"、最后一行才是拒绝本身）。判据在 Host 那
   边（`git var GIT_AUTHOR_IDENT` 的回答），这里管的是它到界面上有没有变成能照抄
   的命令 —— 以及在没这回事的仓库里，这几句话一个字都不许多出来。 */

const identSaved = host.call
let panelIdent = false
let commitReply = { ok: true, repo: '/tmp/ws', stdout: '', stderr: '', exitCode: 0 }
host.call = function (method, args) {
  if (method === 'git/commit') return Promise.resolve(commitReply)
  const answered = identSaved(method, args)
  if (method !== 'git/panel' || args == null || args.quick === true) return answered
  return answered.then(function (reply) {
    return panelIdent === true ? Object.assign({}, reply, { needsIdentity: true }) : reply
  })
}
/* 面板的整树读挂在 30 秒的时钟上（没有刷新键）：直接推一下那个时钟，和读者等它
   自己到点是同一条路。 */
const tickAll = function () {
  timers.filter(function (t) { return t.kind === 'interval' && t.dead !== true })
    .forEach(function (t) { t.cb() })
}
const identityHint = function (t) {
  return byClass(t, 'dsh-git-warn').filter(function (n) { return textOf(n).indexOf('提交身份') >= 0 })[0]
}
const errorStrip = function (t) {
  return collect(t).filter(function (n) { return n.props.className === 'dsh-git-error' })[0]
}
const sendCommit = async function (message) {
  const area = collect(tree).filter(function (n) { return n.type === 'textarea' })[0]
  if (area !== undefined) area.props.onChange({ target: { value: message } })
  await wait(5)
  tree = await settle()
  press(byClass(tree, 'dsh-git-primary')[0], 'onClick')
  await wait(10)
  return await settle()
}

press(buttons(tree).find(function (b) { return textOf(b).indexOf('变更') >= 0 }), 'onClick')
await wait(10)
tree = await settle()

panelIdent = true
tickAll()
await wait(10)
tree = await settle()
console.log('')
console.log('== 提交区先说清楚 ==')
ok('没有身份时，写提交信息之前提交区就说出来了（不是等被 git 拒一次）', identityHint(tree) !== undefined)
ok('那句话里是能照抄的两条命令，不是「请配置 git 身份」这种没有下一步的话',
  textOf(identityHint(tree) || {}).indexOf('git config --global user.name') > 0
  && textOf(identityHint(tree) || {}).indexOf('git config --global user.email') > 0)

commitReply = {
  /* `needsIdentity` 是 Host 的答复里带的那个判据（`git var GIT_AUTHOR_IDENT`
     的回答），界面这一侧只负责把它翻成能照抄的话。 */
  ok: false, exitCode: 128, needsIdentity: true, stdout: '',
  stderr: 'Author identity unknown\n\n*** Please tell me who you are.\n\nRun\n\n'
    + '  git config --global user.email "you@example.com"\n'
    + '  git config --global user.name "Your Name"\n\n'
    + 'to set your account\'s default identity.\n'
    + 'Omit --global to set the identity only in this repository.\n\n'
    + 'fatal: empty ident name (for <mayou@MAYS.localdomain>) not allowed\n',
}
tree = await sendCommit('试一次提交')
const strip = errorStrip(tree)
console.log('  错误条:', JSON.stringify(textOf(strip)))
ok('提交被拒时，错误条里就是那两条命令', strip !== undefined
  && textOf(strip).indexOf('git config --global user.name "你的名字"') > 0)
ok('git 自己的最后一行还在下面（身份缺失不一定是一次提交失败的唯一原因）',
  textOf(strip).indexOf('fatal: empty ident name (for <mayou@MAYS.localdomain>) not allowed') > 0)
ok('错误条按行显示（两条命令不能挤成一句话）',
  strip !== undefined && strip.props.style.whiteSpace === 'pre-wrap')

/* 负对照：别的失败不许被说成身份问题 —— 判据写松了（比如只看「提交失败了」和
   「git var 说没有身份」两件事）就会在这里红，而不是等读者被指去改一个没坏的东西。 */
commitReply = { ok: false, exitCode: 1, stdout: '', stderr: 'fatal: 别的什么地方坏了\n' }
tree = await sendCommit('再试一次')
ok('（对照）不是身份的失败，错误条里只有 git 自己那句话',
  textOf(errorStrip(tree)) === 'fatal: 别的什么地方坏了')

panelIdent = false
tickAll()
await wait(10)
tree = await settle()
ok('（对照）有身份的仓库里，提交区一个字都不多出来', identityHint(tree) === undefined)

host.call = identSaved

/* ═══ 16. 差异头部的「查看文件」：把这一个文件交给官方右侧文件页 ═══
   补丁回答「改成了什么样」，有时读者要的是整个文件 —— DSH 官方右侧的文件页
   （ctx.reflect 的 'sidebarRight' 服务）本来就是干这个的，头部按钮只负责把地址递
   过去。地址必须与官方 sessionFileAddress 逐字一致（反斜杠归一、去前导 ./，
   sessionId 与路径按 / 分段 encodeURIComponent、%3A 还原为 ':'），三道守卫（服务
   在、会话工作区已知、绝对路径在工作区内）任何一道不过就不画按钮；点击时
   openResource 抛什么都只进控制台，绝不能把面板点崩。 */

console.log('')
console.log('== 头部的「查看文件」==')

/* ctx.get 是套件与插件共用的那一格：sidebarRight 之外的名字照旧走原来的表，装与
   拆都换 sideService 这一个变量 —— 「服务不在」随时可以恢复。替身只记录收到的
   地址，别的什么都不做。 */
const baseCtxGet = ctx.get
const openedFiles = []
let sideService = null
ctx.get = function (name) {
  if (name === 'sidebarRight') return sideService
  return baseCtxGet(name)
}

/* 从变更页点开 src/app.js 的差异。此刻 ctx 认不得 sidebarRight，git/repos 也从没
   答出过工作区 —— 正是两道守卫一起缺席的样子。 */
const openAppDiff = async function () {
  press(buttons(tree).find(function (b) { return textOf(b).indexOf('变更') >= 0 }), 'onClick')
  await wait(10)
  tree = await settle()
  const row = changeRow(tree, 'app.js')
  row.props.onClick()
  await wait(10)
  tree = await settle()
}
await openAppDiff()
ok('官方服务不在（老版 dsh / bridge）：头部没有「查看文件」按钮',
  buttons(tree).every(function (b) { return textOf(b) !== '查看文件' }))

/* 会话工作区落地。真实的扫描（ensureWorkspaceRepos）在第一次开面板时就问过了，
   替身当时照基座的默认答了一份没有 workspace 的 ok —— repoScanAsked 已经把「s-1
   问过了」记死，重扫不会再发。改走同一扇会落 adoptReposReply 的门：变更页左栏
   仓库侧栏的「添加目录」，git/repos-save 的答复带着整份清单（含 workspace）——
   和读者手动登记仓库、答复落地是同一条路。 */
const viewSavedCall = host.call
host.call = function (method, args) {
  if (method === 'git/repos-save') {
    return Promise.resolve({ ok: true, workspace: '/tmp/ws', repos: ['/tmp/ws'], manual: ['/tmp/ws'], missing: [], truncated: false })
  }
  return viewSavedCall(method, args)
}
press(buttons(tree).find(function (b) { return textOf(b).indexOf('变更') >= 0 }), 'onClick')
await wait(10)
tree = await settle()
const addRepoRow = collect(tree).filter(function (n) { return n.props.className === 'dsh-git-repo-add' })[0]
ok('（前情）变更页左栏有「添加目录」那一行（工作区还没落地，扫描失败话也在）',
  addRepoRow !== undefined && textOf(tree).indexOf('扫描失败') >= 0)
addRepoRow.props.onClick()
await wait(10)
tree = await settle()
const repoInput = byClass(tree, 'dsh-git-repo-input')[0]
repoInput.props.onChange({ target: { value: '/tmp/ws' } })
await wait(10)
tree = await settle()
buttons(tree).find(function (b) { return textOf(b) === '添加' }).props.onClick()
await wait(20)
tree = await settle()
host.call = viewSavedCall
ok('登记落地：扫描失败的话被带 workspace 的清单换掉了（工作区从此已知）',
  textOf(tree).indexOf('扫描失败') < 0)

/* 服务在但不像话（openResource 不是函数）与「拿不到服务」同罪：按钮都不画。 */
sideService = { nope: true }
await openAppDiff()
ok('服务在但 openResource 不是函数：头部也没有「查看文件」按钮',
  buttons(tree).every(function (b) { return textOf(b) !== '查看文件' }))

/* 正式替身：记录地址的 openResource。 */
sideService = { openResource: function (address) { openedFiles.push(address) } }
await openAppDiff()
const fileBtn = buttons(tree).find(function (b) { return textOf(b) === '查看文件' })
ok('服务在、工作区已知：头部有「查看文件」按钮', fileBtn !== undefined)
ok('按钮是「暂存」同款的文字按钮（同一个 dsh-git-btn）',
  fileBtn !== undefined && fileBtn.props.className === 'dsh-git-btn')
ok('title 说出双重语义：完整文件、工作区当前内容（提交那一路打开的也是这一版）',
  fileBtn !== undefined && String(fileBtn.props.title).indexOf('完整文件') >= 0
  && String(fileBtn.props.title).indexOf('工作区当前内容') >= 0
  && String(fileBtn.props.title).indexOf('提交') >= 0)
const headNode = byClass(tree, 'dsh-git-diffhead')[0]
const headTexts = headNode.props.children.map(function (c) { return textOf(c) })
ok('按钮排在「暂存」之后、⟳ 之前（右上角那一排的既有顺序不动）',
  headTexts.indexOf('查看文件') > headTexts.indexOf('取消暂存')
  && headTexts.indexOf('查看文件') < headTexts.indexOf('⟳'))

const hostCallsBefore = calls.length
fileBtn.props.onClick()
await wait(10)
ok('点击把官方地址逐字符递给 openResource（绝对路径按 / 分段编码，sessionId 同一口径）',
  openedFiles.length === 1 && openedFiles[0] === 'dsh-resource://file/session/s-1//tmp/ws/src/app.js')
ok('打开是纯客户端的事，一个 host 调用都没发', calls.length === hostCallsBefore)

/* openResource 抛了：原话进控制台（带 dsh-git-idea: 前缀），界面一个字节不动。 */
const realError = console.error
const consoleErrors = []
console.error = function () { consoleErrors.push(Array.prototype.slice.call(arguments)) }
sideService = { openResource: function () { throw new Error('sidebar unavailable') } }
tree = await settle()
buttons(tree).find(function (b) { return textOf(b) === '查看文件' }).props.onClick()
await wait(10)
console.error = realError
sideService = { openResource: function (address) { openedFiles.push(address) } }
ok('openResource 抛错只进控制台，前缀是 dsh-git-idea:',
  consoleErrors.length === 1 && String(consoleErrors[0][0]).indexOf('dsh-git-idea:') === 0
  && String(consoleErrors[0][1]).indexOf('sidebar unavailable') >= 0)
tree = await settle()
ok('抛错之后差异界面照常在（头部、补丁、右列都没少）',
  byClass(tree, 'dsh-git-diffview').length === 1
  && byClass(tree, 'dsh-git-diffpath').length === 1
  && byClass(tree, 'dsh-git-diffrail').length === 1)

/* 提交那一路：同一个按钮、同一套地址 —— 打开的同样是工作区里的当前内容。 */
toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
buttons(tree).find(function (b) { return textOf(b).indexOf('历史') >= 0 }).props.onClick()
await wait(10)
tree = await settle()
byClass(tree, 'dsh-git-crow')[0].props.onClick()
await wait(10)
tree = await settle()
const commitFileRow = changeRow(tree, 'new.txt')
ok('提交详情里列出了 new.txt', commitFileRow !== undefined)
commitFileRow.props.onClick()
await wait(10)
tree = await settle()
const commitViewBtn = buttons(tree).find(function (b) { return textOf(b) === '查看文件' })
ok('提交那一路的头部也有「查看文件」（这一路没有暂存按钮，按钮跟在计数后面）',
  commitViewBtn !== undefined && commitViewBtn.props.className === 'dsh-git-btn')
const beforeCommitClick = openedFiles.length
commitViewBtn.props.onClick()
await wait(10)
ok('提交文件的地址同样逐字符正确（工作区根 + 提交里的路径）',
  openedFiles.length === beforeCommitClick + 1
  && openedFiles[openedFiles.length - 1] === 'dsh-resource://file/session/s-1//tmp/ws/new.txt')

/* 第三道守卫：绝对路径越出会话工作区（手动登记过工作区外的仓库、生效仓库切过去
   时会发生）。快读答一个工作区外的仓库，推一下变更页的时钟让 work.repo 换新 ——
   打开差异后按钮消失；仓库回到工作区内，同一个打开着的差异上按钮回来。守卫审的
   和点击打开的必须是同一个绝对路径，所以审不过就不画。 */
press(buttons(tree).find(function (b) { return textOf(b).indexOf('变更') >= 0 }), 'onClick')
await wait(10)
tree = await settle()
const outsideSaved = host.call
host.call = function (method, args) {
  if (method === 'git/panel' && args != null && args.quick === true) {
    return Promise.resolve({ ok: true, repo: '/opt/elsewhere', branch: 'main', detached: false, upstream: '', ahead: 0, behind: 0, sequencer: null })
  }
  return outsideSaved(method, args)
}
tickAll()
await wait(10)
tree = await settle()
await openAppDiff()
ok('绝对路径（生效仓库 + 文件路径）越出会话工作区：按钮不画（官方 Host 拒读工作区外的路径）',
  buttons(tree).every(function (b) { return textOf(b) !== '查看文件' }))
host.call = outsideSaved
tickAll()
await wait(10)
tree = await settle()
ok('仓库回到工作区内：还开着的这个差异上按钮回来了',
  buttons(tree).some(function (b) { return textOf(b) === '查看文件' }))

/* 源码规矩：编码那行必须与官方逐字相同，失败必须落在带前缀的 console.error。 */
const viewSource = sourceText.slice(sourceText.indexOf('function encodeFileSegment'), sourceText.indexOf('function DiffView'))
ok('地址段编码与官方一字不差（encodeURIComponent 之后把 %3A 还原为 \':\'）',
  viewSource.indexOf("encodeURIComponent(segment).replace(/%3A/gi, ':')") >= 0)
ok('三道守卫先于按钮：服务、工作区、越界检查都在 viewFileButton 里',
  viewSource.indexOf("typeof side.openResource !== 'function'") >= 0
  && viewSource.indexOf('workspaceOf(sessionId)') >= 0
  && viewSource.indexOf("absolute.indexOf(root + '/')") >= 0)

ctx.get = baseCtxGet
sideService = null

/* ═══ 17. 差异头部的勾选框：变更列表那一只，跟到差异视图里来 ═══
   变更树的每一行都有勾选框，单击行打开差异之后它就看不见了 —— 而读补丁的时候
   恰恰要顺手决定「这个文件算不算下次批量操作的目标」。头部画的是列表那一只：
   stageBox 同一份构造，class/字形/点击手势一字不差；语义也是列表的语义 —— 勾=选中
   （纯前端账本，点框零 rpc），账本住在面板层（80-panel 的 checked），开差异时
   ChangesPane 整个卸载它也不丢。提交那一路（kind === 'commit'）读的是某一次提交
   的补丁，勾选对它无从谈起，框不画；宿主没接 onToggleCheck 时也不画。 */

console.log('')
console.log('== 差异头部的勾选框 ==')

/* 上一节结束时 src/app.js 的差异还开着。头部框读的是勾选账本，不是索引 —— 本节
   自己的面板答复里 src/app.js 明明是已暂存的，框也照空画。 */
const boxSaved = host.call
host.call = function (method, args) {
  if (method === 'git/panel') {
    calls.push({ method: method, args: args })
    return Promise.resolve({
      ok: true, repo: '/tmp/ws', branch: 'main', detached: false, upstream: '', ahead: 0, behind: 0,
      sequencer: null,
      staged: [{ path: 'src/app.js', code: 'M' }],
      unstaged: [{ path: 'src/app.js', code: 'M' }, { path: 'notes.md', code: 'M' }],
      untracked: [], unmerged: [],
    })
  }
  return boxSaved(method, args)
}
tree = await settle()

const headBoxes = function (t) { return byClass(t, 'dsh-git-cbox') }
let boxNow = headBoxes(tree)[0]
ok('差异头部有勾选框，就是列表那一只（同一个 dsh-git-cbox）', boxNow !== undefined)
ok('框读的是勾选账，不是索引：app.js 明明已暂存，没勾过就是空框',
  boxNow !== undefined && String(boxNow.props.className).indexOf('dsh-git-cbox-on') < 0
  && textOf(boxNow) === '☐')
ok('悬停话术是选中语义（勾=选中，真暂存在「添加」和提交里）',
  boxNow !== undefined && boxNow.props.title === '选中（只是标记，不动索引；用「添加」批量暂存，或直接提交）')
const diffHeadNow = byClass(tree, 'dsh-git-diffhead')[0]
const headKidTexts = diffHeadNow === undefined ? [] : diffHeadNow.props.children.map(function (c) { return textOf(c) })
ok('框排在路径之前 —— 和列表行同一个读法：先框，再状态，再名字',
  headKidTexts.indexOf('☐') >= 0 && headKidTexts.indexOf('☐') < headKidTexts.indexOf('src/app.js'))

/* 点一下：只写勾选账本，零 rpc，框就地亮。 */
const headCallsBefore = calls.length
boxNow.props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
boxNow = headBoxes(tree)[0]
ok('点头部框：零 rpc（不发 git/stage、也不发读取）', calls.length === headCallsBefore)
ok('框就地亮了（☑），话术换成「取消选中」',
  boxNow !== undefined && String(boxNow.props.className).indexOf('dsh-git-cbox-on') >= 0
  && textOf(boxNow) === '☑' && boxNow.props.title === '取消选中')

/* 账本在面板层：开差异把 ChangesPane 整个卸载，勾选也不丢 —— 退回列表，行框还亮着。 */
toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
ok('回到列表：src/app.js 那一行的框还是勾着（头部与列表是同一本账）',
  glyphOf(changeRow(tree, 'app.js')) === '☑')
changeRow(tree, 'app.js').props.onClick()
await wait(10)
tree = await settle()
boxNow = headBoxes(tree)[0]
ok('重开差异：框还是勾着（列表里勾过、到这里还认账）',
  boxNow !== undefined && textOf(boxNow) === '☑')

/* 再点一下取消选中，退回列表行框跟着翻空。 */
boxNow.props.onClick({ stopPropagation: function () {} })
await wait(10)
tree = await settle()
toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
ok('差异里取消选中：列表那一行的框也翻空（写回的是同一本账）',
  glyphOf(changeRow(tree, 'app.js')) === '☐')

/* 提交那一路：读的是某一次提交的补丁，「勾选」对它无从谈起 —— 选中那只框不画。
   头部现在恒有「回车符」开关，那只框也是 dsh-git-cbox（包在 dsh-git-diffcr 里），
   所以识别口径按真实意图改成「头部不许有选中那只框，只许有回车符那只」：按 key
   （crbox / stagebox）与悬停话术认框，而不是数 dsh-git-cbox 的个数。
   （上一段结束时已经在列表上：取消选中那一步是退回列表确认的。） */
press(buttons(tree).find(function (b) { return textOf(b).indexOf('历史') >= 0 }), 'onClick')
await wait(10)
tree = await settle()
byClass(tree, 'dsh-git-crow')[0].props.onClick()
await wait(10)
tree = await settle()
changeRow(tree, 'new.txt').props.onClick()
await wait(10)
tree = await settle()
const commitHead = byClass(tree, 'dsh-git-diffhead')[0]
const commitCr = commitHead === undefined ? undefined : byClass(commitHead, 'dsh-git-diffcr')[0]
const commitBoxes = commitHead === undefined ? [] : byClass(commitHead, 'dsh-git-cbox')
ok('提交那一路（kind === \'commit\'）头部没有暂存勾选框（有框也只在回车符开关里）',
  commitHead !== undefined && commitCr !== undefined
  && commitBoxes.length === 1 && commitBoxes[0].key === 'crbox'
  && String(commitBoxes[0].props.title).indexOf('回车符') >= 0
  && commitBoxes.every(function (b) { return b.props.title !== '暂存' && b.props.title !== '取消暂存' }))
ok('提交那一路的回车符开关在：框与「回车符」文案同包在 dsh-git-diffcr 里，默认不勾',
  commitCr !== undefined && textOf(commitCr).indexOf('回车符') >= 0
  && byClass(commitCr, 'dsh-git-cbox').length === 1
  && String(commitBoxes[0].props.className).indexOf('dsh-git-cbox-on') < 0
  && textOf(commitBoxes[0]) === '☐')

/* 源码规矩：框只有一份构造、两处调用；两道守卫都在 55-diff.js 里 —— 少一道就
   会出现点了必败的框，或者提交那一路凭空多出一只框。 */
const boxSource = sourceText.slice(sourceText.indexOf('const stageBox = function'), sourceText.indexOf('function ChangesPane'))
/* 切片的终点是 diffhead 那一行（「头部的勾选框」注释在 function DiffView 定义之后，
   拿它当终点是一段倒着的 slice —— 空串，什么都断言不到；dsh-git-diffhead 的第一
   次出现在 CSS 里，也要从注释之后找起）。 */
const diffBoxFrom = sourceText.indexOf('── 头部的勾选框')
const diffBoxSource = sourceText.slice(diffBoxFrom, sourceText.indexOf('dsh-git-diffhead', diffBoxFrom))
ok('勾选框只有一份构造（stageBox 定义一次），列表与差异头部都是调用点',
  (sourceText.match(/const stageBox = function/g) || []).length === 1
  && boxSource.length > 0 && diffBoxSource.indexOf('stageBox(') >= 0)
ok('两道守卫都在：kind 不是 file 不画、宿主没接 onToggleCheck 不画',
  diffBoxSource.indexOf("target.kind !== 'file'") >= 0
  && diffBoxSource.indexOf("typeof props.onToggleCheck !== 'function'") >= 0)

host.call = boxSaved
tree = await settle()

/* ═══ 17b. 左右对比的行模型：多行块配对、空半、整行、词级高亮、回车符开关 ═══
   统一视图改成左右对比之后，「一行」不再是同一个种类：连续的 del 块与紧随的 add
   块按下标配对（第 i 个 del 配第 i 个 add），配上的是一行（行类挂 del+add）；多出的
   del 左半有内容、右半留空，多出的 add 相反；ctx 左右 1:1；hunk / meta / note 是整行
   （左 pane 一整行 dsh-git-dfull，右 pane 同高留底）。**不折行档是两个 pane**：每一
   行自己就是那一半（行上挂 dsh-git-dhalf-old / -new），同一逻辑行的两半在不同 pane
   里 key 相同 —— 所以 halfOf 会顺着 key 去另一 pane 找另一半。配上对的行还做
   词级（LCS）差异高亮：差异片段包 dsh-git-dmiss，超长就放弃；行尾的 \r 由头部的
   「回车符」开关管 —— 关了剥掉，开了画成 ⏎ 并参与词级对比（settings 层的
   diffShowCr，切换只重画、不重发 git/diff）。 */

console.log('')
console.log('== 左右对比：多行块的配对 ==')

const sideSaved = host.call
/* 护栏的料：两个 1200 字符的行（> WORD_MAX_CHARS 的 1000），一对就该放弃高亮。 */
const LONG_A = 'x'.repeat(1200)
const LONG_B = 'y'.repeat(1200)
const PATCH_SIDE = L(
  'diff --git a/side.js b/side.js',
  'index 1111111..2222222 100644',
  '--- a/side.js',
  '+++ b/side.js',
  '@@ -1,2 +1,2 @@',
  ' common head',
  '-drop one',
  '-drop two',
  '+keep one',
  '+keep two',
  '@@ -10,3 +10,4 @@ later',
  ' ctx tail',
  '-only old',
  '-only old two',
  '+only new',
  '+plus extra',
  '+plus extra two',
  '@@ -20,3 +20,2 @@ deep',
  ' ctx deep',
  '-solo old',
  '-solo old two',
  '+solo new')
const PATCH_WORDS = L(
  'diff --git a/words.txt b/words.txt',
  'index 1111111..2222222 100644',
  '--- a/words.txt',
  '+++ b/words.txt',
  '@@ -1,2 +1,2 @@',
  '-foo bar',
  '+foo baz',
  '@@ -5,2 +5,3 @@ mid',
  '-solo old',
  '+solo new',
  '+plain added whole',
  '@@ -9,2 +9,2 @@ end',
  '-' + LONG_A,
  '+' + LONG_B)
const PATCH_CR = L(
  'diff --git a/crfile.txt b/crfile.txt',
  'index 1111111..2222222 100644',
  '--- a/crfile.txt',
  '+++ b/crfile.txt',
  '@@ -1,3 +1,3 @@',
  ' cr context\r',
  '-same tail\r',
  '+same tail',
  '+cr added')
host.call = function (method, args) {
  if (method === 'git/panel') {
    calls.push({ method: method, args: args })
    return Promise.resolve({
      ok: true, repo: '/tmp/ws', branch: 'main', detached: false, upstream: '', ahead: 0, behind: 0,
      sequencer: null,
      staged: [], unstaged: [{ path: 'side.js', code: 'M' }, { path: 'words.txt', code: 'M' }, { path: 'crfile.txt', code: 'M' }],
      untracked: [], unmerged: [],
    })
  }
  if (method === 'git/diff') {
    diffCalls.push(args)
    if (args.path === 'side.js') {
      return Promise.resolve({ ok: true, mode: args.mode, path: args.path, text: PATCH_SIDE, added: 4, removed: 3, binary: false, truncated: false, empty: false })
    }
    if (args.path === 'words.txt') {
      return Promise.resolve({ ok: true, mode: args.mode, path: args.path, text: PATCH_WORDS, added: 3, removed: 2, binary: false, truncated: false, empty: false })
    }
    if (args.path === 'crfile.txt') {
      return Promise.resolve({ ok: true, mode: args.mode, path: args.path, text: PATCH_CR, added: 2, removed: 1, binary: false, truncated: false, empty: false })
    }
    return Promise.resolve({ ok: true, mode: args.mode, path: args.path, text: '', added: 0, removed: 0, binary: false, truncated: false, empty: true })
  }
  return sideSaved(method, args)
}

/* 上一节停在提交那一路的差异里：先退出来，再回变更页。 */
toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
press(buttons(tree).find(function (b) { return textOf(b).indexOf('变更') >= 0 }), 'onClick')
await wait(10)
tree = await settle()
changeRow(tree, 'side.js').props.onClick()
await wait(10)
tree = await settle()

/* 第 i 个 del 配第 i 个 add：两删两加的块配成两行 —— 第一行左半是第 1 个删、
   右半是第 1 个加，第二行是第 2 个对第 2 个，不许错位。 */
const pairOne = byClass(tree, 'dsh-git-dline').find(function (r) { return textOf(r).indexOf('drop one') >= 0 })
const pairTwo = byClass(tree, 'dsh-git-dline').find(function (r) { return textOf(r).indexOf('drop two') >= 0 })
ok('两删两加配成两行：第 1 个删配第 1 个加（左 drop one / 右 keep one，沟 2/2）',
  pairOne !== undefined && halfTextOf(halfOf(pairOne, 'old')) === 'drop one'
  && halfTextOf(halfOf(pairOne, 'new')) === 'keep one'
  && gutterOf(halfOf(pairOne, 'old')) === '2' && gutterOf(halfOf(pairOne, 'new')) === '2')
ok('第 2 个删配第 2 个加（左 drop two / 右 keep two，沟 3/3 —— 不都配第 1 个加）',
  pairTwo !== undefined && halfTextOf(halfOf(pairTwo, 'old')) === 'drop two'
  && halfTextOf(halfOf(pairTwo, 'new')) === 'keep two'
  && gutterOf(halfOf(pairTwo, 'old')) === '3' && gutterOf(halfOf(pairTwo, 'new')) === '3')

/* 配对按「整块」的序来（夹在中间的行不断块）：2 删 3 加的块 —— 前两对配上，
   第 3 个加多出来；2 删 1 加的块 —— 第 2 个删多出来。 */
const pairThree = byClass(tree, 'dsh-git-dline').find(function (r) { return textOf(r).indexOf('only old two') >= 0 })
ok('同块里第 2 个删配第 2 个加（only old two ↔ plus extra，沟 12/12）',
  pairThree !== undefined && halfTextOf(halfOf(pairThree, 'old')) === 'only old two'
  && halfTextOf(halfOf(pairThree, 'new')) === 'plus extra'
  && gutterOf(halfOf(pairThree, 'old')) === '12' && gutterOf(halfOf(pairThree, 'new')) === '12')
const loneAdd = byClass(tree, 'dsh-git-dl-add').find(function (r) { return textOf(r).indexOf('plus extra two') >= 0 })
ok('多出的 add 右半有行号、记号、正文（13 / + / plus extra two），行类不带 del',
  loneAdd !== undefined && gutterOf(halfOf(loneAdd, 'new')) === '13'
  && signOf(halfOf(loneAdd, 'new')) === '+' && halfTextOf(halfOf(loneAdd, 'new')) === 'plus extra two'
  && String(loneAdd.props.className).indexOf('dsh-git-dl-del') < 0)
ok('多出的 add 左半留空：没有行号、没有记号、没有正文（dhalf-empty）',
  loneAdd !== undefined && gutterOf(halfOf(loneAdd, 'old')) === '' && signOf(halfOf(loneAdd, 'old')) === ''
  && halfTextOf(halfOf(loneAdd, 'old')) === ''
  && String(halfOf(loneAdd, 'old').props.className).indexOf('dsh-git-dhalf-empty') >= 0)
const loneDel = byClass(tree, 'dsh-git-dl-del').find(function (r) { return textOf(r).indexOf('solo old two') >= 0 })
ok('多出的 del 左半有行号、记号、正文（22 / − / solo old two），行类不带 add',
  loneDel !== undefined && gutterOf(halfOf(loneDel, 'old')) === '22'
  && signOf(halfOf(loneDel, 'old')) === '-' && halfTextOf(halfOf(loneDel, 'old')) === 'solo old two'
  && String(loneDel.props.className).indexOf('dsh-git-dl-add') < 0)
ok('多出的 del 右半留空：没有行号、没有记号、没有正文（dhalf-empty）',
  loneDel !== undefined && gutterOf(halfOf(loneDel, 'new')) === '' && signOf(halfOf(loneDel, 'new')) === ''
  && halfTextOf(halfOf(loneDel, 'new')) === ''
  && String(halfOf(loneDel, 'new').props.className).indexOf('dsh-git-dhalf-empty') >= 0)

/* ctx：左右 1:1，行号各就各位，记号都是空格，半列底色跟着 ctx 走。 */
const ctxRow = byClass(tree, 'dsh-git-dl-ctx').find(function (r) { return textOf(r).indexOf('ctx tail') >= 0 })
ok('ctx 行左右 1:1：旧号 10 在左半、新号 10 在右半，记号都是空格，正文两边一样',
  ctxRow !== undefined && gutterOf(halfOf(ctxRow, 'old')) === '10' && gutterOf(halfOf(ctxRow, 'new')) === '10'
  && signOf(halfOf(ctxRow, 'old')) === ' ' && signOf(halfOf(ctxRow, 'new')) === ' '
  && halfTextOf(halfOf(ctxRow, 'old')) === 'ctx tail' && halfTextOf(halfOf(ctxRow, 'new')) === 'ctx tail')
ok('ctx 行两个半列的底色都是 dhalf-ctx',
  ctxRow !== undefined && String(halfOf(ctxRow, 'old').props.className).indexOf('dsh-git-dhalf-ctx') >= 0
  && String(halfOf(ctxRow, 'new').props.className).indexOf('dsh-git-dhalf-ctx') >= 0)

/* hunk / meta：整行 —— 行里只有一格 dsh-git-dfull、没有左右半列（折行档那是
   colSpan=2 的 td，不折行档是左 pane 一整行 div；两种档的行里都没有半列）。 */
const hunkRow = byClass(tree, 'dsh-git-dl-hunk')[0]
ok('hunk 行整行显示：一格 dsh-git-dfull，行里没有左右半列',
  hunkRow !== undefined && byClass(hunkRow, 'dsh-git-dfull').length === 1
  && byClass(hunkRow, 'dsh-git-dhalf').length === 0
  && textOf(byClass(hunkRow, 'dsh-git-dfull')[0]).indexOf('@@ -1,2 +1,2 @@') === 0)
const metaRow = byClass(tree, 'dsh-git-dl-meta')[0]
ok('meta 行（diff --git 头）同样整行一格',
  metaRow !== undefined && byClass(metaRow, 'dsh-git-dfull').length === 1
  && textOf(byClass(metaRow, 'dsh-git-dfull')[0]).indexOf('diff --git a/side.js') === 0)

console.log('')
console.log('== 词级（行内）差异 ==')

toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
changeRow(tree, 'words.txt').props.onClick()
await wait(10)
tree = await settle()

/* −foo bar / +foo baz：公共的「foo ba」是裸文本，差异尾巴各包一个 dmiss。 */
const wordPair = byClass(tree, 'dsh-git-dline').find(function (r) { return textOf(r).indexOf('foo bar') >= 0 })
const wordOldText = wordPair === undefined ? undefined : byClass(halfOf(wordPair, 'old'), 'dsh-git-dtext')[0]
const wordNewText = wordPair === undefined ? undefined : byClass(halfOf(wordPair, 'new'), 'dsh-git-dtext')[0]
ok('配上对的行做词级高亮：−foo bar / +foo baz 一共只有两个 dmiss 片段（左右各一）',
  wordPair !== undefined
  && byClass(halfOf(wordPair, 'old'), 'dsh-git-dmiss').length === 1
  && byClass(halfOf(wordPair, 'new'), 'dsh-git-dmiss').length === 1)
ok('公共部分不在 span 里：左半正文是裸文本「foo 」在前，dmiss 只包住 bar',
  wordOldText !== undefined && Array.isArray(wordOldText.props.children)
  && wordOldText.props.children[0] === 'foo '
  && String(wordOldText.props.children[1].props.className).indexOf('dsh-git-dmiss') >= 0
  && textOf(wordOldText.props.children[1]) === 'bar')
ok('右半同样：裸文本「foo 」在前，dmiss 只包住 baz',
  wordNewText !== undefined && Array.isArray(wordNewText.props.children)
  && wordNewText.props.children[0] === 'foo '
  && String(wordNewText.props.children[1].props.className).indexOf('dsh-git-dmiss') >= 0
  && textOf(wordNewText.props.children[1]) === 'baz')

/* 没配上对的行（halfRow）不做词级高亮。 */
const pureAdd = byClass(tree, 'dsh-git-dl-add').find(function (r) { return textOf(r).indexOf('plain added whole') >= 0 })
ok('没配上对的纯 add 行整行不高亮（一个 dmiss 都没有）',
  pureAdd !== undefined && byClass(halfOf(pureAdd, 'new'), 'dsh-git-dmiss').length === 0
  && halfTextOf(halfOf(pureAdd, 'new')) === 'plain added whole')

/* 护栏：任一侧超长（>1000 字符）就放弃，整行原样 —— 两个 1200 字符的行一对，
   一个 dmiss 都不该有，行也不能因此缺字。 */
const longPair = byClass(tree, 'dsh-git-dline').find(function (r) { return textOf(r).indexOf(LONG_A) >= 0 })
ok('超过 1000 字符的一对行放弃词级高亮（护栏生效），整行原样画出',
  longPair !== undefined
  && byClass(halfOf(longPair, 'old'), 'dsh-git-dmiss').length === 0
  && byClass(halfOf(longPair, 'new'), 'dsh-git-dmiss').length === 0
  && halfTextOf(halfOf(longPair, 'old')) === LONG_A && halfTextOf(halfOf(longPair, 'new')) === LONG_B)

console.log('')
console.log('== 回车符开关 ==')

toolByTitle(tree, '返回文件列表').props.onClick()
await wait(10)
tree = await settle()
const crStoreOf = function () {
  const raw = store['dsh.git-idea.settings']
  if (raw === undefined || raw === null) return null
  try { return JSON.parse(raw) } catch (failure) { return null }
}
ok('默认不勾：存储里要么还没有这项、要么经过 normalizeSettings 落成 false',
  crStoreOf() === null || crStoreOf().diffShowCr !== true)
changeRow(tree, 'crfile.txt').props.onClick()
await wait(10)
tree = await settle()
const crCallsBefore = diffCalls.length
ok('CRLF 补丁默认关：行尾 \\r 剥掉 —— 一个 ⏎ 字形（dsh-git-dcr）都不画',
  byClass(tree, 'dsh-git-dcr').length === 0)
ok('关着的时候裸 \\r 也不进 DOM 文本', textOf(tree).indexOf('\r') < 0)

/* 点头部的「回车符」开关（框与文案同一个 span）：只重画，不重发 git/diff。 */
press(byClass(tree, 'dsh-git-diffcr')[0], 'onClick')
await wait(10)
tree = await settle()
ok('勾上之后行尾画成 ⏎：ctx 行左右各一个 + 配对行有 \\r 的那半一个（共 3 个）',
  byClass(tree, 'dsh-git-dcr').length === 3)
ok('开了之后裸 \\r 照样不进 DOM 文本（字形是 ⏎，不是 \\r 字符）', textOf(tree).indexOf('\r') < 0)
ok('内容相同、只有行尾 \\r 差别的那对：有 \\r 一侧的 ⏎ 同时带 dmiss（参与词级对比），且只有它带',
  byClass(tree, 'dsh-git-dcr').filter(function (n) { return String(n.props.className).indexOf('dsh-git-dmiss') >= 0 }).length === 1)
const crBoxNow = byClass(byClass(tree, 'dsh-git-diffcr')[0], 'dsh-git-cbox')[0]
ok('开关自己的框亮了（dsh-git-cbox-on / ☑，与变更树同一套 class）',
  crBoxNow !== undefined && String(crBoxNow.props.className).indexOf('dsh-git-cbox-on') >= 0
  && textOf(crBoxNow) === '☑')
ok('切换只重画不重发：git/diff 一次都没多问', diffCalls.length === crCallsBefore)
/* watch 设置组已删除：normalizeSettings 不再产出 watch* 键，落盘 JSON 里没有它们
   （等价于旧断言里「watchEnabled/watchFastSec/watchSlowSec 默认值一并就位」）。 */
ok('设置写进了存储层且经过 normalizeSettings：diffShowCr 为 true，watch* 键不再存在',
  crStoreOf() !== null && crStoreOf().diffShowCr === true
  && crStoreOf().watchEnabled === undefined && crStoreOf().watchFastSec === undefined && crStoreOf().watchSlowSec === undefined)

/* 再点一下回到默认：⏎ 消失，diffShowCr 存回 false，git/diff 还是一次没多问。 */
press(byClass(tree, 'dsh-git-diffcr')[0], 'onClick')
await wait(10)
tree = await settle()
ok('再点一下回到关：⏎ 消失、diffShowCr 存回 false、git/diff 一次没多问',
  byClass(tree, 'dsh-git-dcr').length === 0 && textOf(tree).indexOf('\r') < 0
  && crStoreOf() !== null && crStoreOf().diffShowCr === false
  && diffCalls.length === crCallsBefore)

host.call = sideSaved
tree = await settle()

/* ═══ 18. 提交信息草稿：按仓库存进 Host，提交成功不再清空 ═══
   提交信息过去只活在浏览器的内存里，提交成功那一刻就被清空 —— 换个浏览器、换台
   机器，写到一半的那条信息就没了。现在它按生效仓库的根路径存进 Host 的插件配置
   （git/draft-read / git/draft-save，host 70-config.js 的 drafts）：打开面板（组件
   新挂、仓库头一次落定）读回来，切仓库只问不发填（**仅空框才填入**：框里已经有
   字，一次网络答复不许把它悄悄换掉），输入停手约一秒防抖保存，提交前立刻落一次，
   提交成功不再清空。这一节只在这一节里给 popover 传 active:true —— 草稿的读跟着
   「面板开着」走，别节的渲染不带它，一次都不该发。 */

console.log('')
console.log('== 提交信息草稿 ==')

/* 全新挂载：换浏览器/换页面就是这个形状 —— draftBox.repo 还是 null，第一次打开
   正是「仓库头一次落定」。draftMessages 按仓库给草稿；holdRead 把 holdRepo 那个
   仓库的读扣住（迟到的答复怎么处理，只有扣得住才看得见）。 */
fibers.clear()
const draftSaves = []
const draftReads = []
let draftMessages = { '/tmp/ws': '草稿：解析器的空指针修复', '/tmp/other': '另一个仓库写到一半的' }
let holdRead = null
let holdRepo = ''
let draftPanelRepo = '/tmp/ws'
const draftSaved = host.call
host.call = function (method, args) {
  if (method === 'git/draft-read') {
    calls.push({ method: method, args: args })
    draftReads.push(args.repo)
    if (holdRead !== null && args.repo === holdRepo) {
      return new Promise(function (resolve) { holdRead.push(resolve) })
    }
    return Promise.resolve({ ok: true, repo: args.repo, message: draftMessages[args.repo] || '' })
  }
  if (method === 'git/draft-save') {
    draftSaves.push(args)
    return Promise.resolve({ ok: true, repo: args.repo })
  }
  if (method === 'git/panel') {
    calls.push({ method: method, args: args })
    return Promise.resolve({
      ok: true, repo: draftPanelRepo, branch: 'main', detached: false, upstream: '', ahead: 0, behind: 0,
      sequencer: null,
      staged: [{ path: 'src/app.js', code: 'M' }],
      unstaged: [{ path: 'notes.md', code: 'M' }],
      untracked: [], unmerged: [],
    })
  }
  if (method === 'git/commit') return Promise.resolve({ ok: true, repo: draftPanelRepo, stdout: '', stderr: '', exitCode: 0 })
  return draftSaved(method, args)
}

/* 这一节的渲染都带着 active:true：读草稿的 effect 只在面板开着时才发。
   渲染的根 label 固定成 'draft'：harness 的 fiber 按「根 label + 组件名 + key」
   分账，换一个 label 就是换一整套新 fiber —— 页签、草稿账本整个归零，跨步骤的
   状态（切仓库、重开面板）就没法测了。label 参数只留给本节自己的日志。
   会话用全新的 s-18：appliedRepo 记在 sharedRepos 里按会话分格，s-1 已被前面
   各节的分支/仓库点击钉死成 '/tmp/ws'，切仓库（draftPanelRepo 换成别的）就再也
   进不了 effectiveRepo —— 新会话没有这份记忆，effectiveRepo 跟着 work.repo 走。 */
const popOn = function (label) { return renderUntilStable(makeElement(popover, { sessionId: 's-18', active: true }), 'draft') }
const settleOn = async function (label) {
  let t = null
  for (let i = 0; i < 4; i += 1) { t = await popOn(label); await wait(10) }
  return t
}
const draftArea = function (t) { return collect(t).filter(function (n) { return n.type === 'textarea' })[0] }
/* 真钟里一个 timeout 烧过一次就不再烧；推时钟的这一次也一样 —— 烧过即作废，不然
   早先那批定时器会在下一次推时钟时原地复活，把「只该响一次」的断言烧成两响。 */
const fireTimeouts = function () {
  timers.filter(function (t) { return t.kind === 'timeout' && t.dead !== true }).forEach(function (t) { t.dead = true; t.cb() })
}

let draftTree = await settleOn('draft-first')
ok('组件新挂后的第一次打开：按生效仓库问了一次草稿',
  draftReads.length === 1 && draftReads[0] === '/tmp/ws')
/* 提交信息的框长在变更页：切过去看草稿有没有填进来（读与填跟页签无关，但框
   只在这一页上有）。 */
press(buttons(draftTree).find(function (b) { return textOf(b).indexOf('变更') >= 0 }), 'onClick')
await wait(10)
draftTree = await settleOn('draft-changes-first')
ok('Host 里的草稿填进了输入框',
  draftArea(draftTree) !== undefined && draftArea(draftTree).props.value === '草稿：解析器的空指针修复')

/* 同一仓库，关掉再打开：藏着不发读、重开零成本的规矩对草稿同样成立 —— 框里这份
   就是最新的（每次输入都在往 Host 存），读回来反而是拿旧答案覆盖新输入。 */
const readsAfterFirst = draftReads.length
draftTree = await renderUntilStable(makeElement(popover, { sessionId: 's-18' }), 'draft')
await wait(10)
draftTree = await settleOn('draft-reopen')
ok('同一仓库关掉再打开：一次草稿读都不发', draftReads.length === readsAfterFirst)
ok('框里还是那份草稿（既没被重读的旧答案盖掉，也没有消失）',
  draftArea(draftTree).props.value === '草稿：解析器的空指针修复')

/* 防抖保存：输入没停手一个字都不存；停手之后按生效仓库存一次，带着会话。
   （先烧一遍时钟：前面各节的提交也走过 flushDraftSave，可能留下挂着但已无意义
   的防抖定时器，记的是别的节输入的东西 —— 烧掉、清账，从这一步起只看本节的。） */
fireTimeouts()
draftSaves.length = 0
draftArea(draftTree).props.onChange({ target: { value: '新的一条信息' } })
await wait(5)
draftTree = await settleOn('draft-typed')
ok('输入还没停手：草稿一个字都没存（防抖）', draftSaves.length === 0)
fireTimeouts()
await wait(5)
ok('停手之后：按生效仓库存了一次',
  draftSaves.length === 1 && draftSaves[0].repo === '/tmp/ws' && draftSaves[0].message === '新的一条信息')
ok('保存带着 sessionId（写 ~/.dsh 要这个会话的沙箱策略，不带会被部署默认策略拒）',
  typeof draftSaves[0].sessionId === 'string' && draftSaves[0].sessionId.length > 0)

/* 提交：先把挂着的防抖立刻落一次（不等停手），提交成功后信息不清空。
   （这一节从第一次打开就停在变更页，页签不用再切。） */
draftTree = await settleOn('draft-precommit')
draftArea(draftTree).props.onChange({ target: { value: '要提交的那条信息' } })
await wait(5)
draftTree = await settleOn('draft-typed2')
const savesBeforeCommit = draftSaves.length
press(byClass(draftTree, 'dsh-git-primary')[0], 'onClick')
await wait(10)
draftTree = await settleOn('draft-committed')
ok('提交前把挂着的草稿立刻落一次（提交用的就是这一条，不等防抖）',
  draftSaves.length === savesBeforeCommit + 1
  && draftSaves[draftSaves.length - 1].message === '要提交的那条信息')
ok('提交成功后信息还在输入框里（不再清空 —— 连续提交要沿用同一条）',
  draftArea(draftTree).props.value === '要提交的那条信息')

/* 切仓库：只问、不抢 —— 框里已经有字（上一仓库留下的那条）就一个字节不动。 */
draftPanelRepo = '/tmp/other'
tickAll()
await wait(10)
draftTree = await settleOn('draft-switched')
ok('切到另一个仓库：按新仓库问草稿', draftReads[draftReads.length - 1] === '/tmp/other')
ok('框里已经有字：新仓库的草稿不抢框（仅空框才填入）',
  draftArea(draftTree).props.value === '要提交的那条信息')

/* 这条规矩的另一半：清空之后再切仓库，空框才填得进来 —— 清空（× 同一条路）把
   「空」也记下了，切回 /tmp/ws 填进的就是这个仓库的草稿。 */
draftMessages['/tmp/ws'] = 'ws 的草稿'
draftArea(draftTree).props.onChange({ target: { value: '' } })
await wait(5)
draftTree = await settleOn('draft-cleared')
draftPanelRepo = '/tmp/ws'
tickAll()
await wait(10)
draftTree = await settleOn('draft-back')
ok('清空之后再切回 /tmp/ws：空框填进了这个仓库的草稿',
  draftReads[draftReads.length - 1] === '/tmp/ws'
  && draftArea(draftTree).props.value === 'ws 的草稿')

/* 迟到的草稿答复：问的是 /tmp/other，答复落地时仓库已经切走、框也空了 ——
   仓库那一道守卫先拦下它，空框也不该被别的仓库的草稿填上。 */
holdRead = []
holdRepo = '/tmp/other'
draftPanelRepo = '/tmp/other'
tickAll()
await wait(10)
draftTree = await settleOn('draft-held')
ok('切到 /tmp/other：读发了，但被扣住（框里还是 ws 的草稿）',
  draftReads[draftReads.length - 1] === '/tmp/other'
  && draftArea(draftTree).props.value === 'ws 的草稿')
draftPanelRepo = '/tmp/ws'
tickAll()
await wait(10)
draftTree = await settleOn('draft-away')
draftArea(draftTree).props.onChange({ target: { value: '' } })
await wait(5)
draftTree = await settleOn('draft-away-clear')
holdRead.forEach(function (resolve) { resolve({ ok: true, repo: '/tmp/other', message: '另一个仓库写到一半的' }) })
holdRead = null
holdRepo = ''
await wait(10)
draftTree = await settleOn('draft-late')
ok('迟到的答复落地：仓库已经不是它问的那一个，空框也没被它填上',
  draftArea(draftTree).props.value === '')

/* 保存失败：只进控制台（带前缀），错误条不为它亮 —— 提示位留给真正的错误。 */
const realDraftError = console.error
const draftErrors = []
console.error = function () { draftErrors.push(Array.prototype.slice.call(arguments)) }
const failSaved = host.call
host.call = function (method, args) {
  if (method === 'git/draft-save') return Promise.reject(new Error('disk full'))
  return failSaved(method, args)
}
draftArea(draftTree).props.onChange({ target: { value: '存不进去的一条' } })
await wait(5)
draftTree = await settleOn('draft-fail')
fireTimeouts()
await wait(10)
draftTree = await settleOn('draft-failed')
console.error = realDraftError
host.call = failSaved
ok('草稿保存失败只进控制台，前缀是 dsh-git-idea:',
  draftErrors.length === 1 && String(draftErrors[0][0]).indexOf('dsh-git-idea:') === 0
  && String(draftErrors[0][1]).indexOf('disk full') >= 0)
ok('错误条没有为草稿亮起来', byClass(draftTree, 'dsh-git-error').length === 0)

/* 源码规矩（客户端这一半）：提交成功不再清空信息 —— 整份 client.js 里不许再有
   setMessage('')（清空只走 changeMessage('')，那也是一条被记下的「空」）；读回来
   的草稿只填空框。Host 的 RPC 注册不在这份源码里，它归 gp34d（读的就是 host.js）。 */
ok('client.js 里不再有 setMessage(\'\'）—— 提交成功不清空是源码级的规矩',
  sourceText.indexOf("setMessage('')") < 0)
ok('草稿的填入守卫在客户端：读回来的只填空框（draftBox.value 的镜像判空）',
  sourceText.indexOf('draftBox.value.length > 0') >= 0)
ok('客户端整配置归一化原样搬运 drafts（repos 的同一条先例）',
  sourceText.indexOf('out.drafts = raw.drafts != null') >= 0)

host.call = draftSaved
draftTree = await settleOn('draft-restore')
