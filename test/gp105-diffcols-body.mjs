/* ═══ gp105：并排差异 = 两 pane 各自滚动 + 两栏等宽（一边没内容也不塌） ═══

   两条用户反馈连着来，这个套件各钉一遍：

   1. 「并排差异里一边没有内容时（新增文件只有右栏 + 行、删除文件只有左栏 - 行、
      某段 hunk 只落一侧），空白那侧被压成一条缝，另一侧撑满」——宽度账的口径是
      **两栏永远等宽，宽度由两侧内容较宽的那一侧定**，空的那栏跟着同宽。
   2. 「左边不能整体横向滚动，可以单边横向滚动，另一边同步跟上，起码两个滚动条」
      ——不折行档改成两个 pane：各 50%、各自 overflow:auto（每个 pane 一条横向滚动
      条、一条纵向滚动条），onScroll 把 scrollLeft / scrollTop 同步到另一栏
      （55-diff.js 的 syncDiffPanes）。折行档（行高由内容定）仍是一张表。

   因此这个套件盯四层：

     A. 结构（面板世界里渲染出来的 fiber 树）：不折行档是两个 dsh-git-dpane，各带
        一个 dsh-git-dpane-wrap；行是「一行即一半」（行上挂 dsh-git-dhalf-old / -new，
        不是 td）；hunk / meta 行两 pane 各一行、同高，文字只在左 pane（右 pane 是
        同高的底，整行底色的带子横贯两栏）。
     B. 宽度账（写在每个 pane wrap 的 style.width 上，`calc(N ch + M px)`，N/M 是
        **每一栏**的数）：两个 wrap 逐字相同 —— 两栏横向滚动范围一致，同步才完整；
        与「哪一边有内容」无关（只有 + 行的补丁与只有 - 行的一模一样）；CJK/全角算
        2 格；整行行（hunk / meta）现在只画在左 pane，所以它**整条**计入一栏宽度。
     C. 滚动同步：源码级的判等写法（值相等就不写，事件链自然止住）与 fiber 级的真
        行为（滚左 pane → 右 pane 跟上；再滚右 pane → 左 pane 跟上；同值时零写入）。
     D. CSS 层的配套：两 pane 各 overflow:auto、严格等宽（flex:1 1 0）、行高 18px、
        中间 1px 分隔线；**高度链**（容器 height:100% + min-height:0、父级 flex 列、
        pane height:100% —— 没有这一层，pane 就被内容撑成内容高，两个滚动条根本不会
        出现）；折行档整块仍是 overflow:auto 的一张表。

   料是几个单侧/单侧的补丁，文件名一样长（路径出现在 meta 整行里，长度不同就把宽度
   账里的「整行」那一项搅浑了）。 */

/* 胶合后的套件落在 dist/test/ 下（test/build-suites.mjs 的产物），src/ 在仓根。 */
const ROOT105 = new URL('../../', import.meta.url).pathname

/* 一段只有单侧的补丁：同一个 hunk 头、同一对同长路径，只有内容行不同。 */
const oneSided = function (name, side, lines) {
  const path = 'src/' + name + '.txt'
  const out = [
    'diff --git a/' + path + ' b/' + path,
    '--- a/' + path,
    '+++ b/' + path,
    '@@ -1,' + String(lines.length) + ' +1,' + String(lines.length) + ' @@',
  ]
  for (let i = 0; i < lines.length; i += 1) out.push((side === 'add' ? '+' : '-') + lines[i])
  return out.join('\n') + '\n'
}

/* 文件名都是 8 字符（a040.txt 这种），所以 meta 整行都是 40 格：
   'diff --git a/src/a040.txt b/src/a040.txt'。 */
const FILES105 = [
  /* 只有 + 行、40 个半角字符 —— 空侧对称的左半。 */
  { path: 'src/a040.txt', text: oneSided('a040', 'add', ['A'.repeat(40)]) },
  /* 只有 - 行、同样 40 格 —— 与上一份成对：哪边有内容都不影响宽度。 */
  { path: 'src/d040.txt', text: oneSided('d040', 'del', ['A'.repeat(40)]) },
  /* 20 个汉字 = 40 格：与 d040 一样宽（CJK 算 2 格）。 */
  { path: 'src/c040.txt', text: oneSided('c040', 'del', ['中文'.repeat(10)]) },
  /* 4 格：比 meta 整行（40 格）窄 —— 一栏宽度由整行定，不是 4。 */
  { path: 'src/a004.txt', text: oneSided('a004', 'add', ['AAAA']) },
  /* 8 格：同样落在「整行定宽」那一档，与 a004 一样宽。 */
  { path: 'src/d008.txt', text: oneSided('d008', 'del', ['A'.repeat(8)]) },
  /* 一侧只有一行的 hunk（另一半整段空着）：同一笔账。 */
  { path: 'src/s001.txt', text: oneSided('s001', 'add', ['A'.repeat(40)]) },
  /* 120 格：比 meta 整行宽 —— 这一档宽度由内容定（一栏 120 格），空侧跟着同宽。 */
  { path: 'src/w120.txt', text: oneSided('w120', 'add', ['W'.repeat(120)]) },
]

const diffCalls105 = []
const baseCall105 = host.call
host.call = function (method, args) {
  if (method === 'git/panel') {
    calls.push({ method: method, args: args })
    const reply = {
      ok: true, repo: '/tmp/ws', branch: 'main', detached: false,
      upstream: 'origin/main', ahead: 0, behind: 0, sequencer: null,
    }
    if (args != null && args.quick === true) return Promise.resolve(reply)
    const unstaged = []
    for (let i = 0; i < FILES105.length; i += 1) unstaged.push({ path: FILES105[i].path, code: 'M' })
    return Promise.resolve(Object.assign(reply, {
      staged: [], unstaged: unstaged, untracked: [], unmerged: [],
    }))
  }
  if (method === 'git/diff') {
    diffCalls105.push(args)
    for (let i = 0; i < FILES105.length; i += 1) {
      const one = FILES105[i]
      if (args != null && args.path === one.path) {
        return Promise.resolve({
          ok: true, mode: args.mode, path: one.path, text: one.text,
          added: 1, removed: 1, binary: false, truncated: false, empty: false,
        })
      }
    }
  }
  return baseCall105(method, args)
}

/* 当前屏上这一栏的宽度账：{ chars, px, text, wraps, same }。两个 pane 的 wrap 都要读
   （「两栏逐字同宽」本身就是要盯的一条），形状只有 `calc(<N>ch + <M>px)` 这一种，
   N/M 是**每一栏**的数（两 pane 各 50%，同一个数钉宽）。 */
const widthOf = function (tree) {
  const wraps = byClass(tree, 'dsh-git-dpane-wrap')
  const styles = wraps.map(function (one) {
    const style = one == null ? undefined : one.props.style
    return style == null || style.width === undefined ? '' : String(style.width)
  })
  const raw = styles.length === 0 ? '' : styles[0]
  const hit = /^calc\((\d+)ch \+ (\d+)px\)$/.exec(raw)
  return {
    chars: hit === null ? -1 : parseInt(hit[1], 10),
    px: hit === null ? -1 : parseInt(hit[2], 10),
    text: raw,
    wraps: wraps.length,
    same: styles.length === 2 && styles[0] === styles[1],
  }
}

/* 打开一个文件的差异：从变更页的行点进去（返回键在头部，标题「返回文件列表」）。 */
const openDiff105 = async function (path) {
  const base = path.split('/').pop()
  const row = byClass(await settle(), 'dsh-git-trow').find(function (r) { return textOf(r).indexOf(base) >= 0 })
  if (row === undefined) throw new Error('变更树里没有「' + path + '」')
  row.props.onClick()
  await wait(20)
  return await settle()
}
const backToList105 = async function () {
  /* 返回键是个图标按钮：标题「返回文件列表」，没有文字（按 title 找，与 gp42 同）。 */
  const back = buttons(await settle()).find(function (b) { return String(b.props.title).indexOf('返回文件列表') >= 0 })
  if (back === undefined) throw new Error('找不到「返回文件列表」')
  back.props.onClick()
  await wait(20)
  return await settle()
}

let tree105 = await openPanel()
const tab105 = buttons(tree105).find(function (b) { return textOf(b).indexOf('变更') >= 0 })
tab105.props.onClick()
await wait(10)
tree105 = await settle()

console.log('')
console.log('== 结构：两个 pane、两个滚动容器 ==')

tree105 = await openDiff105('src/a040.txt')
const paneOld105 = byClass(tree105, 'dsh-git-dpane-old')
const paneNew105 = byClass(tree105, 'dsh-git-dpane-new')
ok('不折行档是两个 pane（左旧右新各一个滚动容器）',
  paneOld105.length === 1 && paneNew105.length === 1
  && byClass(tree105, 'dsh-git-dpane').length === 2)
ok('两个 pane 各带一个 wrap 容器（内容宽钉在它身上）',
  byClass(tree105, 'dsh-git-dpane-wrap').length === 2
  && byClass(paneOld105[0], 'dsh-git-dpane-wrap').length === 1
  && byClass(paneNew105[0], 'dsh-git-dpane-wrap').length === 1)
ok('两 pane 之间一条 1px 分隔线（自己一格，不吃两 pane 的宽度）',
  byClass(tree105, 'dsh-git-dsplit').length === 1)
{
  /* 一行即一半：行自己挂着 dhalf-old / -new（不是 td，也不是「一行两格」）。 */
  const halves = byClass(tree105, 'dsh-git-dhalf')
  const oldOnes = halves.filter(function (n) { return String(n.props.className).indexOf('dsh-git-dhalf-old') >= 0 })
  const newOnes = halves.filter(function (n) { return String(n.props.className).indexOf('dsh-git-dhalf-new') >= 0 })
  ok('半列落到 pane 的行上：行自己就是那一半（dhalf-old / dhalf-new，不是 td）',
    halves.length > 0 && halves.every(function (n) { return n.type === 'div' })
    && byClass(tree105, 'dsh-git-dhalf').every(function (n) { return n.type !== 'td' }))
  ok('左 pane 只装左半、右 pane 只装右半（另一半不在这一行的 DOM 里）',
    oldOnes.length === newOnes.length && oldOnes.length > 0
    && byClass(paneOld105[0], 'dsh-git-dhalf-new').length === 0
    && byClass(paneNew105[0], 'dsh-git-dhalf-old').length === 0
    && byClass(paneOld105[0], 'dsh-git-dhalf-old').length === oldOnes.length
    && byClass(paneNew105[0], 'dsh-git-dhalf-new').length === newOnes.length)
  ok('两个 pane 的行数一样（同步滚动的前提：逐行对应）',
    byClass(paneOld105[0], 'dsh-git-dline').length === byClass(paneNew105[0], 'dsh-git-dline').length)
  /* a040 是只有 + 行的补丁：左 pane 的每一行都是空的半列。 */
  ok('料确实是「只有右栏有内容」：左 pane 的行全是 dhalf-empty、右 pane 带着 + 行',
    oldOnes.length > 0
    && oldOnes.every(function (n) { return String(n.props.className).indexOf('dsh-git-dhalf-empty') >= 0 })
    && newOnes.every(function (n) { return String(n.props.className).indexOf('dsh-git-dhalf-empty') < 0 }))
}
{
  /* hunk / meta：两 pane 各一行、同高；文字与（行选择模式下的）整段选择框只在左
     pane，右 pane 是同高的空占位 —— 同一句话不会在两栏各出现一次。 */
  const hunkRows = byClass(tree105, 'dsh-git-dl-hunk')
  const leftHunks = hunkRows.filter(function (n) { return byClass(paneOld105[0], 'dsh-git-dl-hunk').indexOf(n) >= 0 })
  ok('hunk 行两 pane 各一行（结构行的行高两栏一样，同步后仍逐行对齐）',
    hunkRows.length === 2 && leftHunks.length === 1
    && hunkRows.every(function (n) { return n.type === 'div' && byClass(n, 'dsh-git-dfull').length === 1 }))
  ok('hunk 行里没有半列（整行行不是「一行两半」）',
    hunkRows.every(function (n) { return byClass(n, 'dsh-git-dhalf').length === 0 }))
  ok('hunk 文字只在左 pane（右 pane 是同一底色的空行，带子横贯两栏）',
    textOf(leftHunks[0]).indexOf('@@ -1,1 +1,1 @@') === 0
    && hunkRows.filter(function (n) { return textOf(n).length === 0 }).length === 1
    && String(hunkRows.filter(function (n) { return textOf(n).length === 0 })[0].props.className)
      .indexOf('dsh-git-dl-hunk') >= 0)
  const metaRows = byClass(paneOld105[0], 'dsh-git-dl-meta')
  const metaNew = byClass(paneNew105[0], 'dsh-git-dl-meta')
  ok('meta 行（diff --git 头）同样只在左 pane 带文字，右 pane 同高留底',
    metaRows.length > 0 && textOf(metaRows[0]).indexOf('diff --git a/src/a040.txt') === 0
    && metaNew.length === metaRows.length
    && metaNew.every(function (n) { return textOf(n).length === 0 }))
}

console.log('')
console.log('== 两栏等宽：只有一侧有内容时的宽度账 ==')

const addOnly = widthOf(tree105)
tree105 = await backToList105()
tree105 = await openDiff105('src/d040.txt')
const delOnly = widthOf(tree105)
tree105 = await backToList105()
tree105 = await openDiff105('src/c040.txt')
const cjkOnly = widthOf(tree105)
tree105 = await backToList105()
tree105 = await openDiff105('src/a004.txt')
const narrowAdd = widthOf(tree105)
tree105 = await backToList105()
tree105 = await openDiff105('src/d008.txt')
const narrowDel = widthOf(tree105)
tree105 = await backToList105()
tree105 = await openDiff105('src/w120.txt')
const wideAdd = widthOf(tree105)

ok('宽度账写在每个 pane wrap 的 style.width 上：calc(<N>ch + <M>px)（N/M 是每一栏的数）',
  addOnly.chars > 0 && addOnly.px > 0 && addOnly.text.indexOf('calc(') === 0)
ok('两个 pane 的宽度账逐字相同 —— 两栏横向滚动范围一致，同步才完整',
  addOnly.wraps === 2 && addOnly.same === true
  && delOnly.same === true && cjkOnly.same === true && narrowAdd.same === true && wideAdd.same === true)
ok('只有 + 行的补丁与只有 - 行的补丁（内容一样 40 格）宽度一模一样 —— 空白那侧不塌',
  addOnly.text === delOnly.text && addOnly.chars === delOnly.chars && addOnly.px === delOnly.px)
ok('定宽部分 = 每一栏 76px（行号沟 54 + 记号 12 + 正文右内边距 10），两栏一样',
  addOnly.px === 76)
ok('一栏的内容格数就是最宽那侧（40 格 ⇒ calc(40ch + 76px)）', addOnly.chars === 40)
ok('CJK/全角算 2 格：20 个汉字与 40 个半角字符一样宽',
  cjkOnly.chars === addOnly.chars && cjkOnly.text === addOnly.text)
ok('内容比整行窄时宽度由整行定（meta 整行 40 格 ⇒ 一栏 40ch，不塌到内容宽）',
  narrowAdd.chars === 40)
ok('同一档里「哪边有内容」仍然不影响宽度（4 格的 + 行与 8 格的 - 行同宽）',
  narrowAdd.text === narrowDel.text)
ok('内容比整行宽时宽度由内容定（120 格 ⇒ 一栏 120ch > 40ch）',
  wideAdd.chars === 120 && wideAdd.chars > addOnly.chars)

console.log('')
console.log('== 滚动同步：写在两个 pane 之间 ==')

const clientSrc105 = fs.readFileSync(process.env.GP_SRC || new URL('../client.js', import.meta.url).pathname, 'utf8')
ok('源码级：syncDiffPanes 把 scrollTop / scrollLeft 都搬过去，且值相等时不写（另一侧不会往回写）',
  clientSrc105.indexOf('function syncDiffPanes(source, target)') >= 0
  && clientSrc105.indexOf('if (target.scrollTop !== source.scrollTop) target.scrollTop = source.scrollTop') >= 0
  && clientSrc105.indexOf('if (target.scrollLeft !== source.scrollLeft) target.scrollLeft = source.scrollLeft') >= 0)
ok('源码级：两个 pane 的 onScroll 各以自己为源同步另一栏（滚哪边另一边都跟上）',
  clientSrc105.indexOf('syncDiffPanes(paneBox.old, paneBox.next)') >= 0
  && clientSrc105.indexOf('syncDiffPanes(paneBox.next, paneBox.old)') >= 0)
ok('源码级：窗口挂在 panes 上（右 pane），同步之后才复量',
  /onScroll: scrollPane\(side\)/.test(clientSrc105.replace(/ /g, ' '))
  && clientSrc105.indexOf('win.attach(node)') >= 0)
{
  /* fiber 级：把两个 pane 的 ref 换成两只记账的假节点，滚一边看另一边跟不跟。 */
  tree105 = await backToList105()
  tree105 = await openDiff105('src/a040.txt')
  const leftPane = byClass(tree105, 'dsh-git-dpane-old')[0]
  const rightPane = byClass(tree105, 'dsh-git-dpane-new')[0]
  const makePane = function () {
    const node = { writes: 0, top: 0, left: 0, clientHeight: 400, scrollHeight: 4000, clientWidth: 300, scrollWidth: 1200 }
    Object.defineProperty(node, 'scrollTop', {
      get: function () { return this.top },
      set: function (value) { this.writes += 1; this.top = value },
    })
    Object.defineProperty(node, 'scrollLeft', {
      get: function () { return this.left },
      set: function (value) { this.writes += 1; this.left = value },
    })
    return node
  }
  const left = makePane()
  const right = makePane()
  leftPane.props.ref(left)
  rightPane.props.ref(right)
  left.top = 54
  left.left = 120
  leftPane.props.onScroll()
  ok('滚左 pane：右 pane 的 scrollTop / scrollLeft 跟到同一位置（纵向 + 横向都同步）',
    right.scrollTop === 54 && right.scrollLeft === 120)
  right.top = 90
  right.left = 36
  rightPane.props.onScroll()
  ok('滚右 pane：左 pane 反过来跟到同一位置（同步是双向的）',
    left.scrollTop === 90 && left.scrollLeft === 36)
  const rightWrites = right.writes
  rightPane.props.onScroll()
  ok('同值时零写入（值相等就不写 —— 事件链自然止住，不会两边互相踢）',
    right.writes === rightWrites)
}

console.log('')
console.log('== 折行档：仍是一张表（行高由内容定，不能拆 pane） ==')

tree105 = await backToList105()
tree105 = await openDiff105('src/a040.txt')
{
  /* 右键行号格 → 行号菜单 → 自动换行。 */
  const cell = collect(tree105).find(function (n) {
    return typeof n.props.className === 'string'
      && n.props.className.indexOf('dsh-git-dsign') >= 0 && typeof n.props.onContextMenu === 'function'
  })
  ok('行号格上挂着行号菜单（换档入口）', cell !== undefined)
  cell.props.onContextMenu({ clientX: 4, clientY: 4, preventDefault: function () {}, stopPropagation: function () {} })
  await wait(10)
  tree105 = await settle()
  const wrapBtn = buttons(tree105).find(function (b) { return textOf(b).indexOf('自动换行') >= 0 })
  ok('行号菜单里有「自动换行」', wrapBtn !== undefined)
  wrapBtn.props.onClick({ stopPropagation: function () {} })
  await wait(20)
  tree105 = await settle()
}
{
  const table105 = byClass(tree105, 'dsh-git-dtable')
  const cols = table105.length === 0 ? [] : collect(table105[0]).filter(function (n) { return n.type === 'col' })
  ok('折行档退回一张表（table 元素 + 两格 colgroup 各 50%）',
    table105.length === 1 && table105[0].type === 'table'
    && cols.length === 2 && cols[0].props.style.width === '50%' && cols[1].props.style.width === '50%')
  ok('折行档没有 pane（行高由内容定：两 pane 会把行对歪，所以这一档不拆）',
    byClass(tree105, 'dsh-git-dpane').length === 0
    && byClass(tree105, 'dsh-git-dpane-wrap').length === 0)
  const wrapEl = byClass(tree105, 'dsh-git-diffwrap')[0]
  ok('折行档的 wrap 退回 100% 宽（容器不限宽就折不起来），整块仍是一个滚动容器',
    wrapEl !== undefined && String(wrapEl.props.className).indexOf('dsh-git-diffwrap-wrap') >= 0
    && wrapEl.props.style === undefined)
  ok('折行档的行仍是 tr + td（表格档没被动过）',
    byClass(tree105, 'dsh-git-dline').every(function (n) { return n.type === 'tr' })
    && byClass(tree105, 'dsh-git-dhalf').every(function (n) { return n.type === 'td' }))
}
{
  /* 关掉折行，回到两 pane —— 档位来回都要干净。 */
  const cell = collect(tree105).find(function (n) {
    return typeof n.props.className === 'string'
      && n.props.className.indexOf('dsh-git-dsign') >= 0 && typeof n.props.onContextMenu === 'function'
  })
  cell.props.onContextMenu({ clientX: 4, clientY: 4, preventDefault: function () {}, stopPropagation: function () {} })
  await wait(10)
  tree105 = await settle()
  const offBtn = buttons(tree105).find(function (b) { return textOf(b).indexOf('✓ 自动换行') >= 0 })
  ok('换行开着时菜单项是勾上的「✓ 自动换行」', offBtn !== undefined)
  offBtn.props.onClick({ stopPropagation: function () {} })
  await wait(20)
  tree105 = await settle()
  ok('换行关掉：回到两 pane，表退场', byClass(tree105, 'dsh-git-dpane').length === 2
    && byClass(tree105, 'dsh-git-dtable').length === 0)
}

console.log('')
console.log('== CSS：两 pane 各自滚动、严格等宽，折行档仍是单容器 ==')

const css105 = fs.readFileSync(ROOT105 + 'src/client/46-css.js', 'utf8')
/* 只取「行首就以这个类开头」的那条规则（`.dsh-git-dpane .dsh-git-dhalf{...}` 这种
   带前缀的覆盖不能被当成基类规则读）。 */
const ruleOf105 = function (name) {
  const hit = new RegExp('(?:^|\\n)\\.' + name + '\\{([^}]*)\\}').exec(css105)
  return hit === null ? '' : '.' + name + '{' + hit[1]
}
ok('两 pane 的容器是 flex + overflow:hidden（滚动交给 pane，整块不再整体横向滚动）',
  ruleOf105('dsh-git-diff-panes').indexOf('display:flex') >= 0
  && ruleOf105('dsh-git-diff-panes').indexOf('overflow:hidden') >= 0)
ok('每个 pane 自己就是滚动容器：overflow:auto（每个 pane 一条横向 + 一条纵向滚动条）',
  ruleOf105('dsh-git-dpane').indexOf('overflow:auto') >= 0)
ok('两 pane 严格等宽：flex:1 1 0（基准 0，不按内容分），min-width:0 才缩得下去',
  ruleOf105('dsh-git-dpane').indexOf('flex:1 1 0') >= 0
  && ruleOf105('dsh-git-dpane').indexOf('min-width:0') >= 0)
ok('pane 里的 wrap 至少铺满一栏（min-width:100%，内容更宽时按 width 钉的数）',
  ruleOf105('dsh-git-dpane-wrap').indexOf('min-width:100%') >= 0)
ok('两 pane 之间是 1px 分隔线（以前是 td 的 border-right，现在是独立一格）',
  ruleOf105('dsh-git-dsplit').indexOf('width:1px') >= 0)

/* ── 高度链：pane 有界，滚动条才存在 ──

   上面那几条说的全是「怎么滚」（display:flex / overflow:hidden / overflow:auto），
   没有一条说「多高」—— 而「两个滚动条」还差一个前提：pane 的高度必须来自父级的定高
   档位，不能是内容高。高度一旦退回 auto，wrap 的 min-height（行数 × 18px）就把 pane
   自己撑满，pane 永不溢出 ⇒ 没有滚动条；根上的 overflow:hidden 反而把超出一屏的补丁
   裁掉，长 diff 既看不见也滚不动。这一层以前没有任何断言：fiber 级断言看的是类名与
   宽度账，CSS 级断言看的是溢出与等宽，两处都不包含「高度从哪来」。所以补上这条链的
   两端，任何一端被改回去都会红：

     ① 容器 .dsh-git-diff-panes 自己写了 height:100% + min-height:0（不靠隐式撑高）；
     ② 它的父级 .dsh-git-diffsec-wrap 仍是 flex 列 + flex:1 + min-height:0 ——
        百分比得有东西可解，否则 height:100% 会自己降级成 auto；
     ③ 每个 pane 也钉 height:100%（= 那一格，不被内容撑高）；
     ④ 根 .dsh-git-diff 仍是 flex:1 + min-height:0 那一格；容器与根是**同一个元素**
        （PatchBody 的根 div 同时挂两个类，见 55-diff.js 的 pane 档返回）。 */
const panesRule105 = ruleOf105('dsh-git-diff-panes')
ok('高度链①：pane 容器自己写了 height:100%（高度不靠父级 flex 隐式撑）',
  panesRule105.indexOf('height:100%') >= 0)
ok('高度链②：pane 容器还有 min-height:0（否则 flex 项的 auto 最小高度顶到内容高）',
  panesRule105.indexOf('min-height:0') >= 0)
ok('高度链③：父级 .dsh-git-diffsec-wrap 是 flex 列 + flex:1 + min-height:0（百分比解得出）',
  ruleOf105('dsh-git-diffsec-wrap').indexOf('flex:1') >= 0
  && ruleOf105('dsh-git-diffsec-wrap').indexOf('flex-direction:column') >= 0
  && ruleOf105('dsh-git-diffsec-wrap').indexOf('min-height:0') >= 0)
ok('高度链④：每个 pane 也钉了 height:100%（= 那一格，不被内容撑成内容高）',
  ruleOf105('dsh-git-dpane').indexOf('height:100%') >= 0)
ok('高度链⑤：根 .dsh-git-diff 仍是 flex:1 + min-height:0（容器与根同一个元素，两个类挂一起）',
  ruleOf105('dsh-git-diff').indexOf('flex:1') >= 0
  && ruleOf105('dsh-git-diff').indexOf('min-height:0') >= 0
  && clientSrc105.indexOf("className: 'dsh-git-diff dsh-git-diff-panes'") >= 0)
ok('pane 档的行是 18px 高的块（虚拟窗口的整数行高算术不被破坏）',
  css105.indexOf('.dsh-git-dpane .dsh-git-drow{display:block;height:18px;line-height:18px') >= 0)
ok('pane 档的行不再吃表格的 display（table-row / table-cell 被 pane 前缀压过）',
  css105.indexOf('.dsh-git-dpane .dsh-git-dhalf{display:block;border-right:0}') >= 0)
/* 结构行（hunk / meta / note / 折叠条）是 drow + dline + dfull 三个类挂在同一个 div 上：
   基类给的是 table-row + table-cell，pane 里要的是一整行 18px 的块。drow 那条靠
   0,2,0 压过 0,1,0 的 dfull，本来就够用 —— 但那是「特异性恰好更高」的巧合，所以
   pane 档再给 dfull 一条显式的 block（同特异性写在后面）。 */
ok('pane 档的结构行也是 block/18px（drow + dfull 挂同一个元素，不残留 table-cell）',
  css105.indexOf('.dsh-git-dpane .dsh-git-dfull{display:block;height:18px;line-height:18px') >= 0
  && css105.indexOf('.dsh-git-dpane .dsh-git-drow{display:block;height:18px;line-height:18px') >= 0)
ok('折行档整块仍是一个滚动容器（overflow:auto）',
  ruleOf105('dsh-git-diff-wrap').indexOf('overflow:auto') >= 0)
ok('折行档的表仍是 table-layout:fixed（不是 auto —— auto 就是「空的那列塌掉」的根因）',
  ruleOf105('dsh-git-dtable').indexOf('table-layout:fixed') >= 0
  && ruleOf105('dsh-git-dtable').indexOf('table-layout:auto') < 0)
ok('表格清掉 border-spacing（UA 默认 2px，不清就会从「两栏各半」里吃掉几像素）',
  ruleOf105('dsh-git-dtable').indexOf('border-spacing:0') >= 0)
ok('td 上的 UA 内边距清掉（半列与整行这两条都有 padding:0）',
  ruleOf105('dsh-git-dhalf').indexOf('padding:0') >= 0
  && ruleOf105('dsh-git-dfull').indexOf('padding:0') >= 0)
ok('折行档两栏的换行规则没动（pre-wrap + break-all）',
  css105.indexOf('.dsh-git-dtable-wrap .dsh-git-dhalf,.dsh-git-dtable-wrap .dsh-git-dfull{white-space:pre-wrap;word-break:break-all}') >= 0)
ok('折行档的 wrap 容器退回 100% 宽（容器不限宽就折不起来）',
  ruleOf105('dsh-git-diffwrap-wrap').indexOf('width:100%') >= 0)
