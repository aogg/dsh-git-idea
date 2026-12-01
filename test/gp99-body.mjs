/* ═══ gp99：一页看全部差异 + 按行暂存（客户端半） ═══

   两块新界面，同一份假 DOM 夹具（gp37-harness.part）里盯：

   A. 「全部差异」（55b-diffall.js 的 DiffAllView）
      · 变更页头部那枚按钮；点下去整页钻下、左上角箭头放回去；
      · 两读（已暂存 + 未暂存）合成按文件分组的一页，组头有路径/状态/增删数；
      · 默认 -U0（只看差异行），勾「上下文行」按 -U3 重读；
      · 组头折叠、路径钻进单文件差异、返回回到组列表；
      · 总量超上限时页尾明说「其余 N 个文件没展开」，未跟踪超出上限也如实说。

   B. 「按行暂存」（55-diff.js 的 DiffView 行选择模式）
      · 只在变更页点开的单文件差异里出现，未跟踪文件与提交详情都没有；
      · 框只出现在改动行与 `@@` 行；选中计数、按钮启用/禁用；
      · 「暂存所选」发出的 payload 是 {mode, path, hunks:[{h, lines}]}，坐标与补丁一致；
      · 成功后整树重读 + 差异重读 + 提示条说「已暂存 N 行（M 段）」；
      · 失败把宿主的原话送进面板错误条，索引一个字节不动（宿主那边 gp97 钉）。 */

const L = function () {
  let out = ''
  for (let i = 0; i < arguments.length; i += 1) out += arguments[i] + '\n'
  return out
}

/* 单文件差异：真 git 印出来的形状（`---`/`+++` 是文件头）。两份 hunk —— 大上下文
   读会把它们并成一段，hunk 编号因此不同（gp99 的「换补丁清账」那一节靠它）。 */
const PATCH_APP_WORK = L(
  'diff --git a/src/app.js b/src/app.js',
  'index 1111111..2222222 100644',
  '--- a/src/app.js',
  '+++ b/src/app.js',
  '@@ -1,3 +1,4 @@',
  ' const a = 1',
  '-const b = 2',
  '+const b = 22',
  '+const c = 3',
  ' const d = 4',
  '@@ -9,3 +10,3 @@',
  ' const e = 5',
  '-const f = 6',
  '+const f = 66',
  ' const g = 7')

/* 同一份改动的「大上下文」读（-U100000）：两段并成一段，行序号完全变了。 */
const PATCH_APP_WORK_BIG = L(
  'diff --git a/src/app.js b/src/app.js',
  'index 1111111..2222222 100644',
  '--- a/src/app.js',
  '+++ b/src/app.js',
  '@@ -1,11 +1,12 @@',
  ' const a = 1',
  '-const b = 2',
  '+const b = 22',
  '+const c = 3',
  ' const d = 4',
  ' const e = 5',
  '-const f = 6',
  '+const f = 66',
  ' const g = 7')

const PATCH_APP_STAGED = L(
  'diff --git a/src/app.js b/src/app.js',
  'index 0000000..1111111 100644',
  '--- a/src/app.js',
  '+++ b/src/app.js',
  '@@ -0,0 +1 @@',
  '+staged first line')

/* 全部差异的整批读：同一批路径在两个 mode 里各取一段。 */
const ALL_STAGED_APP = L(
  'diff --git a/src/app.js b/src/app.js',
  'index 0000000..1111111 100644',
  '--- a/src/app.js',
  '+++ b/src/app.js',
  '@@ -0,0 +1 @@',
  '+staged first line')

const ALL_WORK_APP = L(
  'diff --git a/src/app.js b/src/app.js',
  'index 1111111..2222222 100644',
  '--- a/src/app.js',
  '+++ b/src/app.js',
  '@@ -2 +2 @@',
  '-const b = 2',
  '+const b = 22')

const ALL_WORK_APP_CTX = L(
  'diff --git a/src/app.js b/src/app.js',
  'index 1111111..2222222 100644',
  '--- a/src/app.js',
  '+++ b/src/app.js',
  '@@ -1,3 +1,3 @@',
  ' const a = 1',
  '-const b = 2',
  '+const b = 22',
  ' const d = 4')

const ALL_WORK_NOTES = L(
  'diff --git a/notes.md b/notes.md',
  'index 3333333..4444444 100644',
  '--- a/notes.md',
  '+++ b/notes.md',
  '@@ -1 +1 @@',
  '-old note',
  '+new note')

const diffCalls = []
const diffAllCalls = []
const stageLineCalls = []
let diffAllTruncated = false
let diffAllExtra = 0
let diffAllTooBig = 0
let diffAllReadTruncated = false
let binaryPath = ''
let stageLinesReply = null
const baseCall = host.call
host.call = function (method, args) {
  if (method === 'git/panel') {
    calls.push({ method: method, args: args })
    const head = {
      ok: true, repo: '/tmp/ws', branch: 'main', detached: false,
      upstream: 'origin/main', ahead: 0, behind: 0, sequencer: null,
    }
    if (args != null && args.quick === true) return Promise.resolve(head)
    return Promise.resolve(Object.assign(head, {
      staged: [{ path: 'src/app.js', code: 'M' }],
      unstaged: [{ path: 'src/app.js', code: 'M' }, { path: 'notes.md', code: 'M' }],
      untracked: ['tmp.bin'],
      unmerged: [],
    }))
  }
  if (method === 'git/diff') {
    diffCalls.push(args)
    const mode = args != null ? args.mode : ''
    if (mode === 'staged') {
      return Promise.resolve({ ok: true, mode: mode, path: args.path, text: PATCH_APP_STAGED, added: 1, removed: 0, binary: false, truncated: false, empty: false })
    }
    if (mode === 'worktree') {
      if (args.path === binaryPath) {
        return Promise.resolve({ ok: true, mode: mode, path: args.path, text: '', added: 0, removed: 0, binary: true, truncated: false, empty: false })
      }
      if (args.context === 100000) {
        return Promise.resolve({ ok: true, mode: mode, path: args.path, text: PATCH_APP_WORK_BIG, added: 3, removed: 2, binary: false, truncated: false, empty: false })
      }
      return Promise.resolve({ ok: true, mode: mode, path: args.path, text: PATCH_APP_WORK, added: 3, removed: 2, binary: false, truncated: false, empty: false })
    }
    if (mode === 'untracked') {
      return Promise.resolve({ ok: true, mode: mode, path: args.path, text: '', added: 0, removed: 0, binary: true, truncated: false, empty: true })
    }
    if (mode === 'commit') {
      return Promise.resolve({ ok: true, mode: mode, path: args.path, text: L('diff --git a/new.txt b/new.txt', 'index 1111111..2222222 100644', '--- a/new.txt', '+++ b/new.txt', '@@ -1 +1 @@', '-old', '+new'), added: 1, removed: 1, binary: false, truncated: false, empty: false })
    }
    return Promise.resolve({ ok: false, error: 'unknown-mode', stderr: 'nope' })
  }
  if (method === 'git/commit-detail') {
    calls.push({ method: method, args: args })
    return Promise.resolve({
      ok: true, repo: '/tmp/ws', hash: (args && args.hash) || 'aaa111', subject: 'detail subject', body: '',
      author: 'mays', email: 'mays@example.com', date: '2026-09-16T10:00:00',
      files: [{ status: 'M', path: 'new.txt', from: '' }], branches: ['main'],
    })
  }
  if (method === 'git/diff-all') {
    diffAllCalls.push(args)
    const mode = args != null ? args.mode : ''
    const context = args != null ? args.context : 0
    const files = []
    if (mode === 'staged') {
      files.push({ path: 'src/app.js', from: '', status: 'M', untracked: false, patch: ALL_STAGED_APP, added: 1, removed: 0, binary: false, empty: false, truncated: false })
      /* 只改名的文件：补丁里只有文件级 meta 行、没有 hunk —— 聚合页应该只剩一句
         「只有文件级的改动」，而不是一张空表或者五行 diff --git。 */
      files.push({
        path: 'renamed.txt', from: 'old.txt', status: 'R', untracked: false,
        patch: L('diff --git a/old.txt b/renamed.txt', 'similarity index 100%', 'rename from old.txt', 'rename to renamed.txt'),
        added: 0, removed: 0, binary: false, empty: true, truncated: false,
      })
    } else {
      files.push({ path: 'src/app.js', from: '', status: 'M', untracked: false, patch: context === 3 ? ALL_WORK_APP_CTX : ALL_WORK_APP, added: 1, removed: 1, binary: false, empty: false, truncated: false })
      files.push({ path: 'notes.md', from: '', status: 'M', untracked: false, patch: ALL_WORK_NOTES, added: 1, removed: 1, binary: false, empty: false, truncated: false })
      files.push({ path: 'tmp.bin', from: '', status: 'A', untracked: true, patch: '', added: 0, removed: 0, binary: true, empty: false, truncated: false })
      for (let i = 0; i < diffAllExtra; i += 1) {
        const body = ['diff --git a/more' + String(i) + '.txt b/more' + String(i) + '.txt',
          '--- a/more' + String(i) + '.txt', '+++ b/more' + String(i) + '.txt', '@@ -1,4000 +1,4000 @@']
        for (let j = 0; j < 4000; j += 1) body.push('+line ' + String(j))
        files.push({ path: 'more' + String(i) + '.txt', from: '', status: 'M', untracked: false, patch: body.join('\n') + '\n', added: 4000, removed: 0, binary: false, empty: false, truncated: false })
      }
      for (let i = 0; i < diffAllTooBig; i += 1) {
        files.push({ path: 'huge' + String(i) + '.txt', from: '', status: 'M', untracked: false, patch: '', added: 900, removed: 900, binary: false, empty: false, truncated: true })
      }
    }
    return Promise.resolve({
      ok: true, mode: mode, context: context, files: files, totalFiles: files.length,
      truncated: diffAllTruncated, untrackedSkipped: 0, conflicts: 0,
      readTruncated: diffAllReadTruncated,
    })
  }
  if (method === 'git/stage-lines') {
    stageLineCalls.push(args)
    if (stageLinesReply != null) return Promise.resolve(stageLinesReply)
    return Promise.resolve({ ok: true, empty: false, mode: args.mode, path: args.path, applied: [{ h: 0, kept: 2 }], counts: { added: 1, removed: 1 }, hunks: 1, lines: 2, exitCode: 0 })
  }
  return baseCall(method, args)
}

/* 点一下：事件参数给一只假的（真浏览器总有；stageBox 与组头路径都会
   stopPropagation，喂 undefined 会在这里炸栈，把后面的断言一起带走）。 */
const FAKE_EVENT = { stopPropagation: function () {}, preventDefault: function () {} }
const press = function (node, name, extra) {
  if (node !== undefined && typeof node.props[name] === 'function') node.props[name](extra !== undefined ? extra : FAKE_EVENT)
}
const changeRow = function (tree, label) {
  return byClass(tree, 'dsh-git-trow').find(function (row) { return textOf(row).indexOf(label) >= 0 })
}
const buttonByText = function (tree, label) {
  return buttons(tree).find(function (btn) { return textOf(btn) === label })
}
/* 客户端拼接产物本身（CSS 规则级的断言用它，与 gp42 的 panelCss 同一个办法）。 */
const clientSource = fs.readFileSync(process.env.GP_SRC || new URL('../client.js', import.meta.url).pathname, 'utf8')
const callRows = function (method) {
  return calls.filter(function (one) { return one.method === method })
}
const diffsOf = function (mode) {
  return diffCalls.filter(function (one) { return one.mode === mode })
}
const lastPanelRead = function () { return callRows('git/panel').filter(function (one) { return one.args != null && one.args.quick !== true }).length }

let tree = await openPanel()
press(buttons(tree).find(function (btn) { return textOf(btn).indexOf('变更') >= 0 }), 'onClick')
await wait(10)
tree = await settle()
ok('变更页头部有「全部差异」按钮（与树/扁平同一排）',
  buttonByText(tree, '全部差异') !== undefined)
/* ── 它是「钻进另一页」，不是第三种布局：不能住在树/扁平那枚分段胶囊里 ── */
ok('它不在视图胶囊（dsh-git-cviews）里 —— 那是「同一列表的两种布局」的容器',
  (function () {
    const capsule = byClass(tree, 'dsh-git-cviews')[0]
    return capsule !== undefined && textOf(capsule).indexOf('全部差异') < 0
  })())
ok('它是胶囊右边一枚独立的按钮（同一个 dsh-git-viewbar 容器里、胶囊之后）',
  (function () {
    const bar = byClass(tree, 'dsh-git-viewbar')[0]
    if (bar === undefined) return false
    const kids = bar.props.children
    const capsuleAt = kids.findIndex(function (c) { return String(c.props.className).indexOf('dsh-git-cviews') >= 0 })
    const allAt = kids.findIndex(function (c) { return textOf(c) === '全部差异' })
    return capsuleAt >= 0 && allAt === capsuleAt + 1
  })())
ok('独立按钮带自己的样式类（cview-page：同字号、无胶囊底、有描边）',
  (function () {
    const btn = buttonByText(tree, '全部差异')
    return btn !== undefined
      && String(btn.props.className).indexOf('dsh-git-cview-page') >= 0
      && /\\n/.test(String(btn.props.className)) !== true
  })())
ok('CSS：这一组整体推到最右端（dsh-git-viewbar 的 margin-left:auto），按钮自带描边',
  /\.dsh-git-viewbar\{[^}]*margin-left:auto/.test(clientSource)
  && /\.dsh-git-cview-page\{[^}]*border:1px solid/.test(clientSource))
ok('title 说明它做什么（全摊一页、按文件分组、只看差异行）',
  (function () {
    const btn = buttonByText(tree, '全部差异')
    return btn !== undefined && String(btn.props.title).indexOf('按文件分组') >= 0
      && String(btn.props.title).indexOf('只看差异行') >= 0
  })())

/* ── A. 进入全部差异页 ── */
console.log('')
console.log('== A. 一页看全部差异 ==')
diffAllCalls.length = 0
press(buttonByText(tree, '全部差异'), 'onClick')
await wait(10)
tree = await settle()

ok('整页钻下：DiffAllView 占住正文（dsh-git-dallview）', byClass(tree, 'dsh-git-dallview').length === 1)
ok('变更树让位（dsh-git-clist 不在屏上）', byClass(tree, 'dsh-git-clist').length === 0)
ok('两读：已暂存 + 未暂存（同一批路径的两段各成一组）',
  diffAllCalls.some(function (one) { return one.mode === 'staged' }) === true
  && diffAllCalls.some(function (one) { return one.mode === 'worktree' }) === true)
ok('默认按 -U0 读（context:0）',
  diffAllCalls.length > 0 && diffAllCalls.every(function (one) { return one.context === 0 }))
const allPath = byClass(tree, 'dsh-git-diffpath')[0]
ok('标题是「全部差异（4 个文件）」（同一路径的两个分节算一个文件；改名那个单独一个）',
  allPath !== undefined && textOf(allPath) === '全部差异（4 个文件）')
const allGroups = byClass(tree, 'dsh-git-dagroup')
ok('四组：一个文件一组（notes.md / renamed.txt / src/app.js / tmp.bin，实际 ' + String(allGroups.length) + '）',
  allGroups.length === 4)
const groupTexts = allGroups.map(function (one) { return textOf(byClass(one, 'dsh-git-dah')[0]) })
ok('组头按路径排序',
  groupTexts[0].indexOf('notes.md') >= 0
  && groupTexts[1].indexOf('renamed.txt') >= 0
  && groupTexts[2].indexOf('src/app.js') >= 0
  && groupTexts[3].indexOf('tmp.bin') >= 0)
const appGroup = allGroups.filter(function (one) {
  return textOf(byClass(one, 'dsh-git-dah')[0]).indexOf('src/app.js') >= 0
})[0]
const binGroup = allGroups.filter(function (one) {
  return textOf(byClass(one, 'dsh-git-dah')[0]).indexOf('tmp.bin') >= 0
})[0]
ok('组头带状态字母与这个文件的 +N −M',
  groupTexts[2].indexOf('M') >= 0 && groupTexts[2].indexOf('+2') >= 0 && groupTexts[2].indexOf('−1') >= 0)
ok('头部合计是各组相加（+3 −2）',
  textOf(byClass(tree, 'dsh-git-diffcount')[0]).replace(/\s/g, '') === '+3−2')
const appSections = byClass(appGroup, 'dsh-git-diffsec').map(function (one) { return textOf(one) })
ok('一个文件同时有已暂存与未暂存时组内仍是两段，段标题与单文件视图一致（已暂存 / 未暂存）',
  appSections.length === 2 && appSections[0].indexOf('已暂存') === 0 && appSections[1].indexOf('未暂存') === 0)
ok('组内的两段各带自己的 +N −M',
  appSections[0].indexOf('+1') > 0 && appSections[1].indexOf('+1') > 0)
/* 一份补丁的根节点是 .dsh-git-diff（不折行档是两 pane、折行档是一张表，两种档
   根都是它）—— 这个代理比以前数 dsh-git-dtable 更稳：档位换了不影响计数。 */
ok('每组组内有补丁（dsh-git-diff 一共三份：notes 一段 + app.js 的两段；改名那组没有）',
  (function () {
    let count = 0
    for (let i = 0; i < allGroups.length; i += 1) count += byClass(allGroups[i], 'dsh-git-diff').length
    return count === 3
  })())
ok('二进制那一组只有一句话（组内没有补丁）',
  byClass(binGroup, 'dsh-git-diff').length === 0
  && textOf(binGroup).indexOf('二进制文件') >= 0)
ok('只改名的文件：一句「只有文件级的改动」，既不是五行 diff --git 也不是空表',
  (function () {
    const group = allGroups.filter(function (one) {
      return textOf(byClass(one, 'dsh-git-dah')[0]).indexOf('renamed.txt') >= 0
    })[0]
    return group !== undefined && byClass(group, 'dsh-git-diff').length === 0
      && textOf(group).indexOf('只有文件级的改动') >= 0
  })())
/* ── 聚合页只画差异内容：文件级 meta 行不画（组头已经给了路径与状态）── */
const metaPrefixes = ['diff --git ', 'index ', '--- a/', '+++ b/', 'new file mode ', 'similarity index ', 'rename from ']
ok('每一组正文都不再画 diff --git / index / --- / +++ 这几行（五行噪音没了）',
  allGroups.every(function (group) {
    const body = textOf(group)
    return metaPrefixes.every(function (prefix) { return body.indexOf(prefix) < 0 })
  }))
ok('@@ 定位行照旧在（不是把正文一起藏了）',
  appGroup !== undefined && textOf(appGroup).indexOf('@@') >= 0)
ok('组间分隔线用更清楚的一档（CSS：dsh-git-dagroup 的 border-bottom 用 border-l2）',
  /\.dsh-git-dagroup\{[^}]*border-bottom:1px solid var\(--dsw-alias-border-l2\)/.test(clientSource))
/* 这一页的补丁是 PatchBody 的 flat 档：没有固定高度的视口，两 pane 那套滚动条无处
   安放，所以仍是一张表 + 组内一个滚动容器（.dsh-git-diff-wrap，overflow:auto）。 */
ok('每组补丁仍各自滚动（组内有 dsh-git-diff 根，CSS 的 dsh-git-diff-wrap 是 overflow:auto）',
  appGroup !== undefined && byClass(appGroup, 'dsh-git-diff').length >= 1
  && byClass(appGroup, 'dsh-git-dpane').length === 0
  && /\.dsh-git-diff-wrap\{[^}]*overflow:auto/.test(clientSource))
ok('页面只有 dsh-git-dallbody 这一个纵向滚动容器',
  byClass(tree, 'dsh-git-dallbody').length === 1)

/* ── 上下文行开关：勾上按 -U3 重读 ── */
diffAllCalls.length = 0
const ctxBox = byClass(tree, 'dsh-git-diffcr')[0]
ok('头部有「上下文行」勾选框，默认不勾（只看差异行）',
  ctxBox !== undefined && textOf(ctxBox).indexOf('上下文行') >= 0
  && byClass(ctxBox, 'dsh-git-cbox-on').length === 0)
press(ctxBox, 'onClick')
await wait(10)
tree = await settle()
ok('勾上之后重新读了（context 变成 3）',
  diffAllCalls.length > 0 && diffAllCalls.every(function (one) { return one.context === 3 }))
ok('带上下文的正文里有以空格开头的上下文行',
  (function () {
    const rows = byClass(tree, 'dsh-git-dline').filter(function (row) {
      return String(row.props.className).indexOf('dsh-git-dl-ctx') >= 0
    })
    return rows.length > 0
  })())
ok('勾选状态看得见（框画成 ☑）',
  byClass(byClass(tree, 'dsh-git-diffcr')[0], 'dsh-git-cbox-on').length === 1)

/* ── 折叠 ── */
const beforeFold = byClass(tree, 'dsh-git-diff').length
press(byClass(byClass(tree, 'dsh-git-dagroup')[0], 'dsh-git-dah')[0], 'onClick')
await wait(10)
tree = await settle()
ok('点组头折叠：那一组的补丁不见了（其余照旧）',
  byClass(tree, 'dsh-git-diff').length === beforeFold - 1)
press(byClass(byClass(tree, 'dsh-git-dagroup')[0], 'dsh-git-dah')[0], 'onClick')
await wait(10)
tree = await settle()
ok('再点一下展开回来', byClass(tree, 'dsh-git-diff').length === beforeFold)

/* ── 组头路径 = 钻进这个文件的单文件差异 ── */
const diffCallsBefore = diffCalls.length
press(byClass(appGroup, 'dsh-git-dapath')[0], 'onClick')
await wait(10)
tree = await settle()
ok('点路径钻进单文件差异（DiffView 在、全部差异页让位）',
  byClass(tree, 'dsh-git-diffview').length === 1 && byClass(tree, 'dsh-git-dallview').length === 0)
ok('为这一个文件发了 git/diff', diffCalls.length > diffCallsBefore)
ok('差异头部写的是这个文件的路径', textOf(byClass(tree, 'dsh-git-diffpath')[0]) === 'src/app.js')
press(buttons(tree).filter(function (btn) { return String(btn.props.title) === '返回文件列表' })[0], 'onClick')
await wait(10)
tree = await settle()
ok('从单文件返回回到组列表（不是被弹回变更树）',
  byClass(tree, 'dsh-git-dallview').length === 1 && byClass(tree, 'dsh-git-clist').length === 0)

/* 返回时折叠与「上下文行」开关都保住 —— 缺一件，「一屏过一遍、看到有问题的钻进去
   再回来」这个闭环就得从头看。 */
press(byClass(byClass(tree, 'dsh-git-dagroup')[0], 'dsh-git-dah')[0], 'onClick')
await wait(10)
tree = await settle()
const foldedTables = byClass(tree, 'dsh-git-diff').length
press(byClass(appGroup, 'dsh-git-dapath')[0], 'onClick')
await wait(10)
tree = await settle()
press(buttons(tree).filter(function (btn) { return String(btn.props.title) === '返回文件列表' })[0], 'onClick')
await wait(10)
tree = await settle()
ok('钻进去再回来，折叠状态保住（notes.md 还折着）',
  byClass(tree, 'dsh-git-diff').length === foldedTables)
ok('钻进去再回来，「上下文行」仍是勾上的（读法没被重置）',
  byClass(byClass(tree, 'dsh-git-diffcr')[0], 'dsh-git-cbox-on').length === 1)

/* ── 页尾的如实说明 ── */
/* 两份 4000 行的补丁：第一份装得下，第二份越过 6000 行的页面上限 —— 页尾必须说
   「其余 N 个文件没展开」，而不是让读者以为这一页就是全部。 */
diffAllExtra = 2
press(buttons(tree).filter(function (btn) { return String(btn.props.title).indexOf('重新读取全部差异') === 0 })[0], 'onClick')
await wait(10)
tree = await settle()
const capped = byClass(tree, 'dsh-git-dafoot')
ok('有文件被总量上限挡掉时，页尾按真实数说「N 个文件没展开正文」（实际：' + textOf(capped[0]) + '）',
  capped.length === 1 && textOf(capped[0]).indexOf('1 个文件没展开正文') >= 0)
ok('被上限挡掉的那一组只剩组头（它的补丁不在屏上）',
  (function () {
    const one = byClass(tree, 'dsh-git-dagroup').filter(function (group) {
      return textOf(byClass(group, 'dsh-git-dah')[0]).indexOf('more1.txt') >= 0
    })[0]
    return one !== undefined && byClass(one, 'dsh-git-diff').length === 0
    && textOf(one).indexOf('没展开') >= 0
  })())
diffAllExtra = 0
/* 宿主自己标 truncated（太长、没给正文）的那一类：页尾同样要说。 */
diffAllTooBig = 1
press(buttons(tree).filter(function (btn) { return String(btn.props.title).indexOf('重新读取全部差异') === 0 })[0], 'onClick')
await wait(10)
tree = await settle()
ok('宿主标了 truncated 的文件，页尾也如实说「太长，没有展开」',
  textOf(byClass(tree, 'dsh-git-dafoot')[0]).indexOf('太长') >= 0)
diffAllTooBig = 0
/* 整批读被传输层截断（readTruncated）：页尾必须说「这次没有读完」，不能假装
   这一页就是全部（原则：宁可不全，不假装看全）。 */
diffAllReadTruncated = true
press(buttons(tree).filter(function (btn) { return String(btn.props.title).indexOf('重新读取全部差异') === 0 })[0], 'onClick')
await wait(10)
tree = await settle()
ok('整批读被截断时页尾另说一句「这次没有读完 —— 上面列的是前 N 个文件」',
  byClass(tree, 'dsh-git-dafoot').length === 1
  && textOf(byClass(tree, 'dsh-git-dafoot')[0]).indexOf('这次没有读完') >= 0)
diffAllReadTruncated = false

/* ── 返回变更树 ── */
press(buttons(tree).filter(function (btn) { return String(btn.props.title) === '返回变更列表' })[0], 'onClick')
await wait(10)
tree = await settle()
ok('左上角箭头把全部差异页放下、回到变更树',
  byClass(tree, 'dsh-git-dallview').length === 0 && byClass(tree, 'dsh-git-clist').length === 1)

/* ── B. 按行暂存 ── */
console.log('')
console.log('== B. 按行暂存 ==')
/* 先在这个文件那一行勾上（勾选 = 选中，提交按钮的自动 add 对着它做事）—— 按行
   暂存成功后它必须自己退出勾选，否则提交时整文件又被 add 进索引，白挑。 */
const appChangeRow = changeRow(tree, 'app.js')
press(byClass(appChangeRow, 'dsh-git-cbox')[0], 'onClick')
await wait(10)
tree = await settle()
ok('先在变更树里把这个文件勾上（这一节的前提）',
  byClass(changeRow(tree, 'app.js'), 'dsh-git-cbox-on').length === 1)
press(changeRow(tree, 'app.js'), 'onClick')
await wait(10)
tree = await settle()
ok('单文件差异头部有「按行」开关（中性文案：只回答进不进行选择模式）',
  (function () {
    const box = byClass(tree, 'dsh-git-diffpick')[0]
    return box !== undefined && textOf(box).indexOf('按行') >= 0
      && textOf(box).indexOf('暂存') < 0
  })())
ok('开关的悬停把两个方向都说清（未暂存＝进索引、已暂存＝从索引撤回）',
  (function () {
    const box = byClass(tree, 'dsh-git-diffpick')[0]
    return box !== undefined && String(box.props.title).indexOf('放进索引') >= 0
      && String(box.props.title).indexOf('从索引撤回') >= 0
  })())
ok('默认关着：补丁里没有行首的框（上下文行连空槽都不该有）',
  byClass(tree, 'dsh-git-dpick').length === 0)
ok('行选择模式关着时，hunk 行的文字仍以 @@ 开头（gp42 的判读不变）',
  textOf(byClass(byClass(tree, 'dsh-git-dl-hunk')[0], 'dsh-git-dfull')[0]).indexOf('@@') === 0)

stageLineCalls.length = 0
press(byClass(tree, 'dsh-git-diffpick')[0], 'onClick')
await wait(10)
tree = await settle()
ok('打开行选择模式：头部出现「已选 0 行」',
  textOf(tree).indexOf('已选 0 行') >= 0)
const applyButtons = buttons(tree).filter(function (btn) {
  return textOf(btn) === '暂存所选' || textOf(btn) === '取消暂存所选'
})
ok('出现「暂存所选 / 取消暂存所选」（这个文件两段都有，所以两只都在）',
  applyButtons.length === 2)
/* ── 行选择这一簇 ── */
const pickBar = byClass(tree, 'dsh-git-diffpickbar')[0]
ok('行选择这一簇是一个整体容器（开关 + 已选计数 + 两个方向按钮都在里面）',
  pickBar !== undefined
  && byClass(pickBar, 'dsh-git-diffpick').length === 1
  && byClass(pickBar, 'dsh-git-diffpickcount').length === 1
  && buttons(pickBar).length === 2)
ok('簇外有 1px 分隔线（CSS 里 dsh-git-diffpickbar 的 border-left）',
  /\.dsh-git-diffpickbar\{[^}]*border-left:1px solid/.test(clientSource)
  && /\.dsh-git-diffpickbar\{[^}]*gap:4px/.test(clientSource))
ok('文件级「暂存 / 取消暂存」在簇之后（两层分开，不并排混读）',
  (function () {
    const head0 = byClass(tree, 'dsh-git-diffhead')[0]
    const kids = head0 === undefined ? [] : head0.props.children
    const barAt = kids.findIndex(function (c) { return String(c.props.className).indexOf('dsh-git-diffpickbar') >= 0 })
    const stageAt = kids.findIndex(function (c) { return textOf(c) === '取消暂存' || textOf(c) === '暂存' })
    return barAt >= 0 && stageAt > barAt
  })())
/* 窄宽不让路径消失：头部可换行 + 路径带最小宽度（不靠猜，钉 CSS 规则本身）。 */
ok('头部可换行、路径带最小宽度（窄宽时是控件换行，不是路径被挤没）',
  /\.dsh-git-diffhead\{[^}]*flex-wrap:wrap/.test(clientSource)
  && /\.dsh-git-diffpath\{[^}]*flex:1 1 120px/.test(clientSource)
  && /\.dsh-git-diffpath\{[^}]*min-width:80px/.test(clientSource))
ok('一个都没选时按钮禁用，title 说要先勾',
  applyButtons.every(function (btn) { return btn.props.disabled === true && String(btn.props.title).indexOf('先勾') >= 0 }))
const hunkRow = byClass(tree, 'dsh-git-dl-hunk')[0]
ok('每个 hunk 的 @@ 行有一只框（整段选中/取消）',
  hunkRow !== undefined && byClass(hunkRow, 'dsh-git-cbox').length === 1)
const pickRows = byClass(tree, 'dsh-git-dpick')
ok('每一行都有一只框或一个空槽（对齐文字起点），上下文行是空槽',
  pickRows.length > 0 && pickRows.every(function (slot) {
    return byClass(slot, 'dsh-git-cbox').length === 1 || textOf(slot) === ''
  }))
const ctxSlots = byClass(tree, 'dsh-git-dl-ctx').filter(function (row) {
  return byClass(row, 'dsh-git-cbox').length === 0
})
ok('上下文行没有框（它不是改动）', ctxSlots.length >= 1)

/* 勾一处改动（配对行：一删一加） */
const changeRows = collect(tree).filter(function (node) {
  return typeof node.props.className === 'string'
    && node.props.className.indexOf('dsh-git-dline') >= 0
    && node.props.className.indexOf('dsh-git-dl-add') >= 0
    && node.props.className.indexOf('dsh-git-dl-del') >= 0
})
ok('找到一处配对改动（一删一加算一处）', changeRows.length >= 1)
press(byClass(changeRows[0], 'dsh-git-cbox')[0], 'onClick')
await wait(10)
tree = await settle()
ok('勾上之后「已选 1 行」（配对行算一处）', textOf(tree).indexOf('已选 1 行') >= 0)
ok('「暂存所选」可点了',
  buttonByText(tree, '暂存所选') !== undefined && buttonByText(tree, '暂存所选').props.disabled !== true)

const panelReadsBefore = lastPanelRead()
const diffCallsBeforePick = diffCalls.length
stageLineCalls.length = 0
press(buttonByText(tree, '暂存所选'), 'onClick')
await wait(10)
tree = await settle()
ok('发了一次 git/stage-lines', stageLineCalls.length === 1)
const sent = stageLineCalls[0] || {}
ok('payload：mode=worktree、path 是这个文件',
  sent.mode === 'worktree' && sent.path === 'src/app.js')
ok('payload 的 hunks 是 [{h, lines}]，行是配对行的两个坐标（一删一加）',
  Array.isArray(sent.hunks) && sent.hunks.length === 1
  && sent.hunks[0].h === 0 && Array.isArray(sent.hunks[0].lines) && sent.hunks[0].lines.length === 2)
ok('坐标是 hunk 内的行序号（补丁里那一对是第 2、3 行，从 0 起）',
  sent.hunks != null && sent.hunks[0] != null && sent.hunks[0].lines.join(',') === '1,2')
ok('带上了会话（仓库由 Host 从会话解出）', sent.sessionId === 's-1')
ok('成功后整树重读（多了一次非 quick 的 git/panel）', lastPanelRead() > panelReadsBefore)
ok('成功后差异重读（多发了 git/diff）', diffCalls.length > diffCallsBeforePick)
ok('提示条按处数报账，并说明这个文件已退出勾选（形如「已暂存 N 处（M 段）：<路径>」）',
  textOf(tree).indexOf('已暂存 1 处（1 段）：src/app.js') >= 0
  && textOf(tree).indexOf('已退出勾选') >= 0)
ok('成功后选择清空（又回到「已选 0 行」）', textOf(tree).indexOf('已选 0 行') >= 0)

/* ── 换补丁（普通 -U3 → 大上下文）：选择账必须清空 ──
   大上下文一落地，hunk 边界与编号都变了：同一串 (hunk, 行) 在新补丁里可能正好是
   另一处 ± 行，而发单时 pickContext 递的是 100000（宿主只校验「这个坐标是不是 ±
   行」）。所以换那一份补丁就等于换了一份坐标 —— 选择必须清掉，读者重新在屏上这
   一份里勾。 */
const bigCallsBefore = diffCalls.length
{
  /* 先勾一处改动（同一次进入里、屏上是普通那份补丁）。 */
  const pickAgain = collect(tree).filter(function (node) {
    return typeof node.props.className === 'string'
      && node.props.className.indexOf('dsh-git-dline') >= 0
      && node.props.className.indexOf('dsh-git-dl-add') >= 0
      && node.props.className.indexOf('dsh-git-dl-del') >= 0
  })[0]
  press(byClass(pickAgain, 'dsh-git-cbox')[0], 'onClick')
  await wait(10)
  tree = await settle()
  ok('展开大上下文之前先勾上一处（已选 1 行）', textOf(tree).indexOf('已选 1 行') >= 0)
  /* 打开行号右键菜单（记号格）→ 点「收起未更改的片段」→ 进大上下文读。 */
  const gutter = collect(tree).find(function (node) {
    return typeof node.props.className === 'string'
      && node.props.className.indexOf('dsh-git-dsign') >= 0 && typeof node.props.onContextMenu === 'function'
  })
  gutter.props.onContextMenu({ clientX: 4, clientY: 4, preventDefault: function () {}, stopPropagation: function () {} })
  await wait(10)
  tree = await settle()
  const foldItem = buttons(tree).find(function (btn) { return textOf(btn).indexOf('收起未更改的片段') >= 0 })
  ok('菜单里点得到那一项（勾选态前缀 ✓）', foldItem !== undefined)
  if (foldItem !== undefined) {
    foldItem.props.onClick({ stopPropagation: function () {} })
    await wait(40)
    tree = await settle()
    ok('大上下文读发出去了（context=100000、full=true，路径是这个文件）',
      diffCalls.length > bigCallsBefore
      && diffCalls[diffCalls.length - 1].context === 100000
      && diffCalls[diffCalls.length - 1].full === true
      && diffCalls[diffCalls.length - 1].path === 'src/app.js')
    ok('换到另一份补丁后选择账清空（又回到「已选 0 行」，不会拿旧坐标去打新补丁）',
      textOf(tree).indexOf('已选 0 行') >= 0)
    ok('两个「暂存所选」按钮都回到禁用（0 选中）',
      buttons(tree).filter(function (btn) {
        return textOf(btn) === '暂存所选' || textOf(btn) === '取消暂存所选'
      }).every(function (btn) { return btn.props.disabled === true }))
    /* 在「这一份」补丁里重新勾一处再发单：payload 的 context 必须与屏上这份一致。 */
    const bigRow = collect(tree).filter(function (node) {
      return typeof node.props.className === 'string'
        && node.props.className.indexOf('dsh-git-dline') >= 0
        && node.props.className.indexOf('dsh-git-dl-add') >= 0
        && node.props.className.indexOf('dsh-git-dl-del') >= 0
    })[0]
    press(byClass(bigRow, 'dsh-git-cbox')[0], 'onClick')
    await wait(10)
    tree = await settle()
    stageLineCalls.length = 0
    press(buttonByText(tree, '暂存所选'), 'onClick')
    await wait(10)
    tree = await settle()
    ok('重新勾的那一处按「大上下文」这一份的坐标发单（payload.context = 100000）',
      stageLineCalls.length === 1 && stageLineCalls[0].context === 100000)
  }
}

/* ── 失败：宿主原话进错误条 ──
   模式仍然开着（成功不清模式，只清选择），所以这里直接勾一处再发。 */
const failRow = collect(tree).filter(function (node) {
  return typeof node.props.className === 'string'
    && node.props.className.indexOf('dsh-git-dline') >= 0
    && node.props.className.indexOf('dsh-git-dl-add') >= 0
    && node.props.className.indexOf('dsh-git-dl-del') >= 0
})[0]
press(byClass(failRow, 'dsh-git-cbox')[0], 'onClick')
await wait(10)
tree = await settle()
stageLinesReply = { ok: false, error: 'stale-diff', stderr: '差异已经变了，重新读取一次再选' }
press(buttonByText(tree, '暂存所选'), 'onClick')
await wait(10)
tree = await settle()
ok('失败时把 git 的原话显示出来（错误条）', textOf(tree).indexOf('差异已经变了') >= 0)
/* 补丁区那一份（文档要求「错误条与视图内各一份」）在这套假 DOM 里断言不到：面板
   的错误条插在 body 之前，而假 fiber 按子节点下标认身份 —— 条一出现整棵差异树就
   重挂，组件内的那一份跟着没了（真实 React 里按位置对得上，不会重挂）。所以这里
   钉源码里那一处接线，行为本身由上面那条错误条断言兜着。 */
ok('补丁区也有一份同一句原话（源码里 dsh-git-diffwarn 那条接线在）',
  clientSource.indexOf("key: 'pickerr'") >= 0 && clientSource.indexOf('pickProblem') >= 0)
/* 失败不刷新、不重读：错误条之外一个字节不动（选择在这里不另作断言 —— 这套假 DOM
   的 fiber 是按子节点下标认的，错误条插进来会让整棵子树重挂，真实 React 里按位置
   对上的那棵树没有这个问题）。 */
ok('失败后仍停在同一个文件的差异上（头部路径还是 src/app.js）',
  textOf(byClass(tree, 'dsh-git-diffpath')[0]) === 'src/app.js')
stageLinesReply = null
press(byClass(tree, 'dsh-git-diffpick')[0], 'onClick')
await wait(10)
tree = await settle()

/* ── 未跟踪文件：不画这套控件 ── */
press(buttons(tree).filter(function (btn) { return String(btn.props.title) === '返回文件列表' })[0], 'onClick')
await wait(10)
tree = await settle()
press(changeRow(tree, 'tmp.bin'), 'onClick')
await wait(10)
tree = await settle()
ok('未跟踪文件的差异里没有「按行暂存」（新文件没有按行片段）',
  byClass(tree, 'dsh-git-diffpick').length === 0)
ok('头部「暂存」按钮的 title 说明「新文件只能整体暂存」',
  (function () {
    const btn = buttonByText(tree, '暂存')
    return btn !== undefined && String(btn.props.title).indexOf('新文件只能整体暂存') >= 0
  })())
press(buttons(tree).filter(function (btn) { return String(btn.props.title) === '返回文件列表' })[0], 'onClick')
await wait(10)
tree = await settle()

/* ── 二进制文件：不画框，但要有一句自己的话 ── */
binaryPath = 'notes.md'
press(changeRow(tree, 'notes.md'), 'onClick')
await wait(10)
tree = await settle()
ok('二进制文件的差异里没有「按行暂存」开关（dsh-git-diffwhy 是那句原因，不是开关）',
  byClass(tree, 'dsh-git-diffpick').length === 0
  && byClass(tree, 'dsh-git-diffwhy').length === 1
  && byClass(byClass(tree, 'dsh-git-diffwhy')[0], 'dsh-git-cbox').length === 0
  && textOf(tree).indexOf('二进制文件没有行可挑') >= 0)
binaryPath = ''
press(buttons(tree).filter(function (btn) { return String(btn.props.title) === '返回文件列表' })[0], 'onClick')
await wait(10)
tree = await settle()

/* ── 提交详情那一路：没有这套控件 ── */
press(buttons(tree).find(function (btn) { return textOf(btn).indexOf('历史') >= 0 }), 'onClick')
await wait(10)
tree = await settle()
press(byClass(tree, 'dsh-git-crow')[0], 'onClick')
await wait(10)
tree = await settle()
const commitFile = byClass(tree, 'dsh-git-trow').find(function (row) { return textOf(row).indexOf('new.txt') >= 0 })
press(commitFile, 'onClick')
await wait(10)
tree = await settle()
ok('提交详情的文件差异里没有「按行暂存」（读的是某次提交的补丁，动不了索引）',
  byClass(tree, 'dsh-git-diffpick').length === 0)

/* 回到变更页：按行暂存过的那个文件必须已经退出勾选。 */
press(buttons(tree).find(function (btn) { return textOf(btn).indexOf('变更') >= 0 }), 'onClick')
await wait(10)
tree = await settle()
ok('按行暂存成功后这个文件退出列表勾选（提交时不会再被整文件 add 进索引）',
  byClass(changeRow(tree, 'app.js'), 'dsh-git-cbox-on').length === 0)
