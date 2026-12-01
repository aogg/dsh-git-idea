/* ═══ gp105：并排差异两栏等宽（一边没内容也不塌） ═══

   用户反馈的那条：并排差异里一边没有内容时（新增文件只有右栏 + 行、删除文件只有
   左栏 - 行、某段 hunk 只落在一侧），左右两栏宽度不相等 —— 空白那侧被压成一条缝，
   另一侧撑满，整块内容看着被拽向空白那边。

   根因是这张表以前是 table-layout:auto：列宽按每一行的内容争，空的一列没有内容
   可争，就只剩行号沟的宽度。现在的口径是「两栏永远等宽，宽度由两侧内容较宽的那
   一侧定」，落地成两件事，这个套件各钉一遍：

     1. 结构（面板世界里渲染出来的 fiber 树）：dsh-git-dtable 是真表格元素（不是
        div 上挂 display:table）—— 跨两列的整行要真的 colspan=2，div 上的 colspan
        属性浏览器不认；列宽由 colgroup 两格各 50% 钉死，行是 tr、半列是 td。
     2. 宽度账（写在 dsh-git-diffwrap 的 style.width 上，`calc(N ch + M px)`）：
        与「哪一边有内容」无关 —— 只有 + 行的补丁和只有 - 行的补丁、内容一样宽时
        两个数一模一样；内容变宽才变宽；CJK/全角算 2 格（20 个汉字 = 40 个半角字符
        一样宽）。
     3. CSS 层的两处配套：table-layout:fixed（不是 auto）、td 的 UA 内边距清掉
        （不清就会从「各半」里吃掉几像素）。

   料是六个单侧补丁，文件名一样长（路径出现在 meta 整行里，长度不同就把宽度账里
   的「整行折半」那一项搅浑了）。 */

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

/* 六个文件的文件名一样长（8 字符），meta 整行因此逐字节一样。 */
const FILES105 = [
  /* 只有 + 行、40 个半角字符 —— 空侧对称的左半。 */
  { path: 'src/a040.txt', text: oneSided('a040', 'add', ['A'.repeat(40)]) },
  /* 只有 - 行、同样 40 格 —— 与上一份成对：哪边有内容都不影响宽度。 */
  { path: 'src/d040.txt', text: oneSided('d040', 'del', ['A'.repeat(40)]) },
  /* 20 个汉字 = 40 格：与 d040 一样宽（CJK 算 2 格）。 */
  { path: 'src/c040.txt', text: oneSided('c040', 'del', ['中文'.repeat(10)]) },
  /* 4 格：比 40 格窄，且此时宽度由 meta 整行折半（20 格）决定，不是 4。 */
  { path: 'src/a004.txt', text: oneSided('a004', 'add', ['AAAA']) },
  /* 8 格：同样落在「meta 整行折半」那一档，与 a004 一样宽。 */
  { path: 'src/d008.txt', text: oneSided('d008', 'del', ['A'.repeat(8)]) },
  /* 一侧只有一行的 hunk（另一半整段空着）：同一笔账。 */
  { path: 'src/s001.txt', text: oneSided('s001', 'add', ['A'.repeat(40)]) },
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

/* 当前屏上这段补丁的宽度账：{ chars, px, text }，读的是 wrap 容器上的 width。
   形状只有 `calc(<N>ch + <M>px)` 这一种（两栏各半，所以 N/M 都是「两倍」）。 */
const widthOf = function (tree) {
  const box = byClass(tree, 'dsh-git-diffwrap')[0]
  const style = box == null ? undefined : box.props.style
  const raw = style == null || style.width === undefined ? '' : String(style.width)
  const hit = /^calc\((\d+)ch \+ (\d+)px\)$/.exec(raw)
  if (hit === null) return { chars: -1, px: -1, text: raw }
  return { chars: parseInt(hit[1], 10), px: parseInt(hit[2], 10), text: raw }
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
console.log('== 两栏等宽：只有一侧有内容时的宽度账 ==')

tree105 = await openDiff105('src/a040.txt')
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

{
  const wrapEl = byClass(tree105, 'dsh-git-diffwrap')[0]
  ok('宽度账写在 wrap 容器的 style.width 上：calc(<N>ch + <M>px)（两栏各半，N/M 是两倍）',
    wrapEl !== undefined && addOnly.chars > 0 && addOnly.px > 0
    && String(wrapEl.props.style.width).indexOf('calc(') === 0)
}
ok('只有 + 行的补丁与只有 - 行的补丁（内容一样 40 格）宽度一模一样 —— 空白那侧不塌',
  addOnly.text === delOnly.text && addOnly.chars === delOnly.chars && addOnly.px === delOnly.px)
ok('定宽部分 = 两倍 76px（行号沟 54 + 记号 12 + 正文右内边距 10），两栏一样',
  addOnly.px === 152)
ok('一栏的内容格数就是最宽那侧（40 格 ⇒ 两栏共 80ch）', addOnly.chars === 80)
ok('CJK/全角算 2 格：20 个汉字与 40 个半角字符一样宽',
  cjkOnly.chars === addOnly.chars && cjkOnly.text === addOnly.text)
ok('内容比 meta 整行窄时宽度由整行折半定（40 格 ⇒ 一栏 20 格 ⇒ 共 40ch），不塌到内容宽',
  narrowAdd.chars === 40 && narrowAdd.chars < addOnly.chars)
ok('同一档里「哪边有内容」仍然不影响宽度（4 格的 + 行与 8 格的 - 行同宽）',
  narrowAdd.text === narrowDel.text)

console.log('')
console.log('== 结构：真表格 + colgroup 两格各 50% ==')

tree105 = await backToList105()
tree105 = await openDiff105('src/s001.txt')
const table105 = byClass(tree105, 'dsh-git-dtable')[0]
ok('补丁表是真表格元素（table）', table105 !== undefined && table105.type === 'table')
{
  const cols = collect(table105).filter(function (n) { return n.type === 'col' })
  ok('colgroup 里两格各 50% —— 列宽只由这两格定，与内容无关',
    cols.length === 2 && cols[0].props.style.width === '50%' && cols[1].props.style.width === '50%')
  ok('三张补丁表都是两格（换文件后结构一样）',
    byClass(tree105, 'dsh-git-dtable').length === 1 && cols.length === 2)
}
{
  const lineRows = byClass(tree105, 'dsh-git-dline')
  ok('行是 tr、两半是 td（不是 div 上挂 display:table-*）',
    lineRows.length > 0 && lineRows.every(function (r) { return r.type === 'tr' })
    && byClass(tree105, 'dsh-git-dhalf').every(function (c) { return c.type === 'td' })
    && byClass(tree105, 'dsh-git-dhalf').length > 0)
}
{
  const hunkRow = byClass(tree105, 'dsh-git-dl-hunk')[0]
  const full = hunkRow === undefined ? undefined : byClass(hunkRow, 'dsh-git-dfull')[0]
  const metaRow = byClass(tree105, 'dsh-git-dl-meta')[0]
  const metaFull = metaRow === undefined ? undefined : byClass(metaRow, 'dsh-git-dfull')[0]
  ok('hunk 行整行横跨两列：一格 colspan=2 的 td（div 上的 colspan 浏览器不认）',
    hunkRow !== undefined && full !== undefined && full.type === 'td' && full.props.colSpan === 2
    && byClass(hunkRow, 'dsh-git-dhalf').length === 0)
  ok('meta 行（diff --git 头）同样是一格 colspan=2 的 td',
    metaRow !== undefined && metaFull !== undefined && metaFull.type === 'td' && metaFull.props.colSpan === 2)
}
{
  /* 只有 + 行的一段：左半每一格都是空的（没有行号、记号、正文），右半有内容 ——
     这正是用户截图里的那个形状，宽度账却在两侧对称。 */
  const halves = byClass(tree105, 'dsh-git-dhalf')
  const lefts = halves.filter(function (h) { return String(h.props.className).indexOf('dsh-git-dhalf-old') >= 0 })
  const rights = halves.filter(function (h) { return String(h.props.className).indexOf('dsh-git-dhalf-new') >= 0 })
  ok('料确实是「只有右栏有内容」：左半全部 dhalf-empty、右半带着 + 行',
    lefts.length > 0 && rights.length === lefts.length
    && lefts.every(function (h) { return String(h.props.className).indexOf('dsh-git-dhalf-empty') >= 0 })
    && rights.every(function (h) { return String(h.props.className).indexOf('dsh-git-dhalf-empty') < 0 }))
}

console.log('')
console.log('== CSS：固定布局与清掉的 UA 内边距 ==')

const css105 = fs.readFileSync(ROOT105 + 'src/client/46-css.js', 'utf8')
const ruleOf105 = function (name) {
  const at = css105.indexOf('.' + name + '{')
  if (at < 0) return ''
  const end = css105.indexOf('}', at)
  return end < 0 ? '' : css105.slice(at, end)
}
ok('dsh-git-dtable 是 table-layout:fixed（不再是 auto —— auto 就是「空的那列塌掉」的根因）',
  ruleOf105('dsh-git-dtable').indexOf('table-layout:fixed') >= 0
  && ruleOf105('dsh-git-dtable').indexOf('table-layout:auto') < 0)
ok('表格清掉 border-spacing（UA 默认 2px，不清就会从「两栏各半」里吃掉几像素）',
  ruleOf105('dsh-git-dtable').indexOf('border-spacing:0') >= 0)
ok('td 上的 UA 内边距清掉（半列与整行这两条都有 padding:0）',
  ruleOf105('dsh-git-dhalf').indexOf('padding:0') >= 0
  && ruleOf105('dsh-git-dfull').indexOf('padding:0') >= 0)
ok('左半的分隔线还在（border-right 那一档）',
  ruleOf105('dsh-git-dhalf-old').indexOf('border-right') >= 0)
ok('横向滚动档的容器宽度机制没动：min-width:100% + max-content（内容比容器宽时才有横向滚动）',
  ruleOf105('dsh-git-diffwrap').indexOf('min-width:100%') >= 0
  && ruleOf105('dsh-git-diffwrap').indexOf('width:max-content') >= 0)
ok('折行档仍退回 100% 宽（容器不限宽就折不起来）',
  ruleOf105('dsh-git-diffwrap-wrap').indexOf('width:100%') >= 0)
ok('折行档两栏的换行规则没动（pre-wrap + break-all）',
  css105.indexOf('.dsh-git-dtable-wrap .dsh-git-dhalf,.dsh-git-dtable-wrap .dsh-git-dfull{white-space:pre-wrap;word-break:break-all}') >= 0)
