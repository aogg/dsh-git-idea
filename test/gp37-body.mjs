
/* ── 左侧分支树：单击只选中，双击才联动中间的历史 ── */

/* 样式由 styles.insert 注入，测试里拿不到，预算要用的数字直接从源文件读 */
const sourceCss = fs.readFileSync(process.env.GP_SRC || new URL('../client.js', import.meta.url).pathname, 'utf8')

const treeRows = (t) => collect(t).filter((n) => typeof n.props.className === 'string' && n.props.className.split(' ').indexOf('dsh-git-trow') >= 0)
/* 分支行不再是名字独占一行：名字与「跟踪的上游」小字包在同一个纵列里（tmain/tsub），
   整行的 textOf 因此是「名字 + 上游小字」，不再等于分支名 —— 按名字那一格（tname）
   比对；HEAD 组的行名字前带 ★ 记号（在 tname 外面），比对前先剥掉。 */
const tnameOf = (row) => { const n = byClass(row, 'dsh-git-tname')[0]; return n === undefined ? '' : textOf(n) }
const trowWith = (t, label) => {
  const bare = label.charAt(0) === '★' ? label.slice(1) : label
  return treeRows(t).find((n) => tnameOf(n) === bare)
}
const graphCalls = () => calls.filter((c) => c.method === 'git/graph')
const lastGraph = () => graphCalls()[graphCalls().length - 1]

async function openLog() {
  const t = await openPanel()
  /* 面板默认在「历史」页 */
  return t
}

console.log('== 中间栏：IDEA 式一行筛选（不再有第二排输入框）==')
let t = await openLog()
console.log('  工具栏文本:', JSON.stringify(textOf(byClass(t, 'dsh-git-tools')[0])))
ok('工具栏只有一行', byClass(t, 'dsh-git-tools').length === 1)
ok('旧的第二排筛选框没了', byClass(t, 'dsh-git-filters').length === 0)
ok('旧的「筛选」开关按钮没了', buttons(byClass(t, 'dsh-git-tools')[0]).every((b) => textOf(b).indexOf('筛选') < 0))
ok('搜索框带放大镜', byClass(t, 'dsh-git-logsearch').length === 1 && byClass(t, 'dsh-git-logsearch-ico').length === 1)
ok('搜索框 placeholder 写明提交信息或提交 ID 前缀', byClass(t, 'dsh-git-logsearch-input')[0].props.placeholder === '搜索提交信息或 ID 前缀…')
/* 「行：」显示选择器（不是筛选）搬到了工具条最右端、提交计数的紧左边（见下面
   dsh-git-tail 的断言）：它也还是一个 .dsh-git-lf，但触发器从原生 select 换成了
   整枚可点的按钮（dsh-git-msgsel-btn，浮动面板与分支范围同款），不再是
   .dsh-git-lf-select —— 下面所有按下标找作者/时间 select 的地方整体前移一位。 */
/* v1.5 起这条工具条最前面多了两只「作用域下拉」（仓库 / 工作树，80-panel.js 的
   ScopeSelect）：它们也挂 .dsh-git-lf 的观感，但**不是筛选器** —— 换的是「这一页
   对着哪个仓库 / 工作区」，不发任何 git 读。所以下面所有「第几个筛选器」的账都要
   先把它们剥掉（标记类是 .dsh-git-scope，见 ScopeSelect 的注释）。 */
const lfFilters = () => byClass(t, 'dsh-git-lf')
  .filter((n) => String(n.props.className || '').split(' ').indexOf('dsh-git-scope') < 0)
const lfScopes = () => byClass(t, 'dsh-git-lf')
  .filter((n) => String(n.props.className || '').split(' ').indexOf('dsh-git-scope') >= 0)
ok('两个作用域下拉在最前面（仓库 / 工作树，R2 的位置）',
  lfScopes().length === 2
  && textOf(lfScopes()[0]).indexOf('仓库：') === 0 && textOf(lfScopes()[1]).indexOf('工作树：') === 0
  && collect(byClass(t, 'dsh-git-tools')[0]).indexOf(lfScopes()[0]) < collect(byClass(t, 'dsh-git-tools')[0]).indexOf(lfScopes()[1]))
ok('四个筛选触发器都在（分支/作者/时间/路径），右端还有「行：」显示选择器', lfFilters().length === 5)
ok('分支筛选一直显示「分支：」', textOf(lfFilters()[0]).indexOf('分支：') === 0)
ok('未设置时只显示字段名（作者/时间/路径）', lfFilters().slice(1, 4).map(textOf).join('|').indexOf('：') < 0)
ok('分支触发器用短标签（当前 main）', textOf(lfFilters()[0]).indexOf('当前 main') > 0
  && textOf(lfFilters()[0]).indexOf('当前分支（') < 0)
ok('作者/时间还是无边框 select、路径是 input；分支与「行：」、两个作用域下拉都换成了浮动面板的触发器（「行：」整枚可点）',
  byClass(t, 'dsh-git-lf-select').length === 2 && byClass(t, 'dsh-git-lf-input').length === 1
  && byClass(t, 'dsh-git-lfsel-btn').length === 3 && byClass(t, 'dsh-git-msgsel-btn').length === 1)
/* 只看中间栏这条工具栏：面板头部那组同步按钮也是 .dsh-git-tool */
const toolBar = byClass(t, 'dsh-git-tools')[0]
console.log('  这条工具栏里的 .dsh-git-tool:', JSON.stringify(byClass(toolBar, 'dsh-git-tool').map((b) => b.props.title)))
ok('拣选/还原/标签/分支四个图标键没了（对选中提交的动作搬进了提交行右键菜单）',
  byClass(toolBar, 'dsh-git-tool-ico').length === 0 && byClass(toolBar, 'dsh-git-tool').length === 0)
const actBtns = byClass(toolBar, 'dsh-git-acts-btn')
ok('⚡ 还在，仍是那个「开一个菜单」的按钮（⋯ 更多操作已整个下掉）', byClass(toolBar, 'dsh-git-acts').length === 1 && actBtns.length === 1)
ok('⚡ 的说明照旧（快捷命令的命令模板代值）', String(actBtns[0].props.title).indexOf('快捷命令') === 0)
/* 右端簇：「行：」选择器与提交计数一起钉在最右，计数永远是最后一个 —— 簇内同
   一条 flex 行，计数几位数两者都不会重叠。 */
const tailBar = byClass(toolBar, 'dsh-git-tail')[0]
const tailKids = tailBar === undefined ? [] : collect(tailBar).filter((n) => typeof n.props.className === 'string'
  && (n.props.className.indexOf('dsh-git-msgsel-btn') >= 0 || n.props.className.indexOf('dsh-git-count') >= 0))
ok('「行：」选择器钉在提交计数的紧左边（右端簇里、计数最右）', tailBar !== undefined
  && tailKids.length === 2
  && tailKids[0].props.className.indexOf('dsh-git-msgsel-btn') >= 0
  && tailKids[1].props.className.indexOf('dsh-git-count') >= 0)
ok('「行：」选择器是显示设置：不进 filterCount、没有 ×（簇里只有触发器与计数）',
  tailBar !== undefined && byClass(tailBar, 'dsh-git-lf-x').length === 0 && byClass(tailBar, 'dsh-git-lclear').length === 0)

console.log('')
console.log('== 「行：」选择器：整枚控件可点，浮动面板 8 个选项 ==')
const msgReads0 = graphCalls().length
const msgBtn = byClass(t, 'dsh-git-msgsel-btn')[0]
ok('触发器长「行：1」（标签在按钮里，点标签也是点按钮）', msgBtn !== undefined && textOf(msgBtn) === '行：1')
msgBtn.props.onClick()
await wait(10)
t = await settle('pop')
/* 分支范围的面板也是 .dsh-git-lfsel —— 此时只开过「行：」这一个面板 */
ok('点触发器开浮动面板：8 个选项（1/2/3/4/5/8/10/全部）',
  byClass(t, 'dsh-git-lfsel').length === 1 && byClass(t, 'dsh-git-lfsel-item').length === 8)
ok('当前项带 ✓（默认 1）', byClass(t, 'dsh-git-lfsel-item')[0].props.className.indexOf('dsh-git-lfsel-item-on') >= 0)
byClass(t, 'dsh-git-lfsel-item')[3].props.onClick({ stopPropagation() {} })
await wait(10)
t = await settle('pop')
ok('点选项即生效并收起：显示行数换成 4', byClass(t, 'dsh-git-lfsel').length === 0
  && textOf(byClass(t, 'dsh-git-msgsel-btn')[0]) === '行：4')
ok('换成 4 没有重新读历史（显示设置只重画）', graphCalls().length === msgReads0)
byClass(t, 'dsh-git-msgsel-btn')[0].props.onClick()
await wait(10)
t = await settle('pop')
byClass(t, 'dsh-git-lfsel-item')[0].props.onClick({ stopPropagation() {} })
await wait(10)
t = await settle('pop')
ok('收工换回 1（后面的用例按默认行高算）', textOf(byClass(t, 'dsh-git-msgsel-btn')[0]) === '行：1'
  && byClass(t, 'dsh-git-lfsel').length === 0)

console.log('')
console.log('== 中间这条工具栏：一行装得下，且筛选一多也不乱 ==')
const pxNum = (re) => {
  const m = sourceCss.match(re)
  return m === null ? -1 : Number(m[1])
}
const padRight = pxNum(/\.dsh-git-tools\{[^}]*padding:\d+px (\d+)px \d+px \d+px/)
const searchMax = pxNum(/\.dsh-git-logsearch\{[^}]*max-width:(\d+)px/)
const selectRule = (sourceCss.match(/\.dsh-git-lf-select\{[^}]*\}/) || [''])[0]
ok('工具条给右端「选择器 + 条数」的簇留出了位置', padRight >= 118)
ok('「行：」选择器与条数一起绝对定位钉在右端（计数自己不再定位，簇内排它左边）',
  /\.dsh-git-tail\{[^}]*position:absolute[^}]*right:8px/.test(sourceCss)
  && /\.dsh-git-count\{[^}]*position:absolute/.test(sourceCss) === false)
ok('这条工具栏不再换行（分支名再长也挤不散）', /\.dsh-git-tools\{[^}]*flex-wrap:nowrap/.test(sourceCss))
ok('分组/目录的条数跟在名字后面（不再顶到最右）', /\.dsh-git-tdim\{[^}]*\}/.test(sourceCss) && /\.dsh-git-tdim\{[^}]*margin-left:auto/.test(sourceCss) === false)
ok('筛选触发器可以让位（flex:0 1 auto + min-width:0）', /\.dsh-git-lf\{[^}]*flex:0 1 auto[^}]*min-width:0/.test(sourceCss))
ok('26px 图标键的画法还在，但主人换了（差异头部的返回/⟳/☰，不再是提交操作）', /\.dsh-git-tool-ico\{[^}]*width:26px/.test(sourceCss))
ok('⚡ 这个开菜单的按钮照旧是 26px 方块', /\.dsh-git-acts-btn\{[^}]*width:26px/.test(sourceCss))
ok('搜索框不再是越大越好（上限收到 260 以内）', searchMax > 0 && searchMax <= 260)
ok('下拉不再写死宽度（改为按当前显示的值量宽）', selectRule.indexOf('max-width') < 0)
ok('下拉关着时长名以省略号收尾（cap 放宽后靠它兜住）', selectRule.indexOf('text-overflow:ellipsis') >= 0)

/* 具体到数字：把四个筛选都设上，量几个控件自己的宽度之和。
   分支范围不再是 select（浮动面板的触发器是 dsh-git-lfsel-btn）、「行：」也换成
   了按钮触发器并搬去右端，select 只剩作者/时间两个：[0]=作者、[1]=时间。 */
const setFilter = async (i, value) => {
  byClass(t, 'dsh-git-lf-select')[i].props.onChange({ target: { value: value } })
  await wait(10)
  t = await settle('pop')
}
await setFilter(0, 'mays@example.com')
await setFilter(1, 'week')
byClass(t, 'dsh-git-lf-input')[0].props.onChange({ target: { value: 'src/main/java' } })
await wait(5)
t = await settle('pop')
byClass(t, 'dsh-git-lf-input')[0].props.onKeyDown({ key: 'Enter', preventDefault() {} })
await wait(10)
t = await settle('pop')
const trigW = byClass(t, 'dsh-git-lf-select').map((s) => Number(String(s.props.style.width).replace('px', '')))
const brW = Number(String(byClass(t, 'dsh-git-lfsel-btn')[0].props.style.width).replace('px', ''))
const pathW = Number(String(byClass(t, 'dsh-git-lf-input')[0].props.style.width).replace('px', ''))
console.log('  触发器宽度:', JSON.stringify(trigW), ' 分支触发器:', brW, ' 路径框:', pathW,
  ' 合计:', trigW.reduce((a, b) => a + b, 0) + brW + pathW)
ok('四个筛选控件宽度之和 < 320px（选了条件也不会把行撑爆）', trigW.reduce((a, b) => a + b, 0) + brW + pathW < 320)
ok('短值的下拉会缩到贴合文字（mays 不再是 112px 空框）', (function () {
  const authorSel = byClass(t, 'dsh-git-lf-select')[0]
  return Number(String(authorSel.props.style.width).replace('px', '')) < 60
})())
ok('作者/时间的下拉仍以 132 封顶（放宽只属于分支范围）', trigW[0] <= 132 && trigW[1] <= 132)
ok('分支触发器这一格在分支自己的 cap（300）之内', brW <= 300)
/* 工具栏一行要装下的东西：⚡ 一个 26px 键 + 分隔线 + 搜索框最小宽
   + 四个触发器的标签前缀 + 它们各自的控件 + 右端簇（选择器 + 条数）预留的位置 + 间距 */
const chrome = 1 * 26 + 3 + 7 + 80 + (22 * 4) + 118 + 12 * 3
console.log('  固定部分:', chrome, 'px  控件:', trigW.reduce((a, b) => a + b, 0) + brW + pathW, 'px')
ok('筛选全设上也只要 ~600px 出头（常见宽度下仍是一行）', chrome + trigW.reduce((a, b) => a + b, 0) + brW + pathW < 660)

/* 收工：把筛选清掉，后面的用例假设没有筛选 */
await setFilter(0, '')
await setFilter(1, 'all')
byClass(t, 'dsh-git-lf-input')[0].props.onChange({ target: { value: '' } })
await wait(5)
t = await settle('pop')
byClass(t, 'dsh-git-lf-input')[0].props.onKeyDown({ key: 'Enter', preventDefault() {} })
await wait(10)
t = await settle('pop')
ok('收工后「全部清除」也跟着消失', byClass(t, 'dsh-git-lclear').length === 0)
ok('没有筛选时不显示「全部清除」', byClass(t, 'dsh-git-lclear').length === 0)

console.log('')
console.log('== 单击分支：只选中，不改中间的历史 ==')
t = await openLog()
const before = graphCalls().length
const featureRow = trowWith(t, 'feature')
ok('左侧树里有 feature 分支行', featureRow !== undefined)
featureRow.props.onClick()
await wait(15)
t = await settle('pop')
const afterClick = graphCalls().slice(before)
console.log('  单击后新增的 git/graph:', JSON.stringify(afterClick.map((c) => c.args.ref || (c.args.allRefs ? '@all' : 'main'))))
ok('单击没有重新读历史', afterClick.length === 0)
ok('单击选中了那一行', String(trowWith(t, 'feature').props.className).indexOf('dsh-git-trow-sel') >= 0)
ok('单击没有把它标成筛选范围', String(trowWith(t, 'feature').props.className).indexOf('dsh-git-trow-scope') < 0)
ok('单击给了「双击」提示', String(trowWith(t, 'feature').props.title).indexOf('双击') > 0)

console.log('')
console.log('== 双击分支：这才把历史切到它 ==')
trowWith(t, 'feature').props.onDoubleClick()
await wait(15)
t = await settle('pop')
console.log('  双击后的 git/graph:', JSON.stringify(graphCalls().slice(before).map((c) => c.args.ref || (c.args.allRefs ? '@all' : 'main'))))
ok('双击重新读了历史', graphCalls().length > before + 0 && lastGraph().args.ref === 'feature')
ok('双击后那一行标成筛选范围', String(trowWith(t, 'feature').props.className).indexOf('dsh-git-trow-scope') >= 0)
ok('双击后分支筛选触发器显示该分支', textOf(byClass(t, 'dsh-git-lf')
  .filter((n) => String(n.props.className || '').split(' ').indexOf('dsh-git-scope') < 0)[0]).indexOf('feature') > 0)
ok('别的分支没有被标成范围', String(trowWith(t, 'stable').props.className).indexOf('dsh-git-trow-scope') < 0)

console.log('')
console.log('== 分组标题也是一行：单击只选中，双击或点三角才折叠 ==')
/* 分组标题（HEAD / 本地 / 远程）原来是这一棵树里唯一单击就折叠的行：点一下树就动，
   选中却没动，看起来像点错了东西。它现在和目录行同一条规矩。 */
const groupRow = (tree, label) => byClass(tree, 'dsh-git-trow').filter((r) => textOf(r).indexOf(label) >= 0)[0]
const localTitle = groupRow(t, '本地')
ok('本地分组有一行标题，带自己的三角',
  localTitle !== undefined && byClass(localTitle, 'dsh-git-tw').length === 1)
ok('标题行也给了「双击」提示', String(localTitle.props.title).indexOf('双击') > 0)
const beforeTitleClick = graphCalls().length
localTitle.props.onClick()
await wait(15)
t = await settle('pop')
ok('单击标题：这一组的分支行都还在（树没有折）',
  trowWith(t, 'stable') !== undefined && trowWith(t, 'feature') !== undefined)
ok('单击标题：变成这一行选中', String(groupRow(t, '本地').props.className).indexOf('dsh-git-trow-sel') >= 0)
ok('单击标题没有重新读历史', graphCalls().length === beforeTitleClick)
ok('同时只有一行是选中的（分支行让位给标题行）', byClass(t, 'dsh-git-trow-sel').length === 1)

console.log('')
console.log('== 双击标题 / 点三角：这才折叠 ==')
/* 手势要是退回「单击就折叠」，这里不该抛异常，只该是一排 ✗：抛出去会把后面
   所有段落一起带走，回归信号就只剩一个栈。 */
const titleAgain = groupRow(t, '本地')
if (titleAgain !== undefined && typeof titleAgain.props.onDoubleClick === 'function') titleAgain.props.onDoubleClick()
await wait(15)
t = await settle('pop')
ok('双击标题：本地这一组折起来了', trowWith(t, 'stable') === undefined)
ok('折起来之后标题行还在，而且照样是选中的',
  groupRow(t, '本地') !== undefined
  && String(groupRow(t, '本地').props.className).indexOf('dsh-git-trow-sel') >= 0)
let titleTwistyStopped = false
const titleTwisty = byClass(groupRow(t, '本地'), 'dsh-git-tw')[0]
if (titleTwisty !== undefined && typeof titleTwisty.props.onClick === 'function') {
  titleTwisty.props.onClick({ stopPropagation: function () { titleTwistyStopped = true } })
}
await wait(15)
t = await settle('pop')
ok('点三角会拦住冒泡（所以它顺手改不了选中）', titleTwistyStopped)
ok('点三角：这一组又展开了', trowWith(t, 'stable') !== undefined)
ok('点三角之后选中的还是标题行', String(groupRow(t, '本地').props.className).indexOf('dsh-git-trow-sel') >= 0)

console.log('')
console.log('== 每个筛选自己带 × 清除 ==')
/* 分支那格的第一个 button 现在是触发器本身（浮动面板的开关），× 要按类名找。 */
const clearBranch = byClass(lfFilters()[0], 'dsh-git-lf-x')[0]
ok('分支筛选上有 ×', clearBranch !== undefined)
if (clearBranch !== undefined) {
  clearBranch.props.onClick({ stopPropagation() {} })
  await wait(15)
  t = await settle('pop')
  console.log('  清除分支范围后:', JSON.stringify(lastGraph().args))
  ok('× 之后回到默认范围（当前分支）', lastGraph().args.allRefs === undefined && lastGraph().args.ref === undefined)
}

console.log('')
console.log('== 作者 / 时间 / 路径三个触发器都会进 history 查询 ==')
const authorSelect = byClass(t, 'dsh-git-lf-select')[0]
authorSelect.props.onChange({ target: { value: 'mays@example.com' } })
await wait(15)
t = await settle('pop')
ok('选作者后 history 带上 author', lastGraph().args.author === 'mays@example.com')
ok('作者触发器变成「作者：」前缀', textOf(lfFilters()[1]).indexOf('作者：') === 0)

const dateSelect = byClass(t, 'dsh-git-lf-select')[1]
dateSelect.props.onChange({ target: { value: 'week' } })
await wait(15)
t = await settle('pop')
ok('选时间后 history 带上 since', typeof lastGraph().args.since === 'string' && lastGraph().args.since.length > 0)
ok('时间触发器显示所选预设', textOf(lfFilters()[2]).indexOf('最近 7 天') > 0)

const pathInput = byClass(t, 'dsh-git-lf-input')[0]
pathInput.props.onChange({ target: { value: 'src/main' } })
await wait(10)
t = await settle('pop')
byClass(t, 'dsh-git-lf-input')[0].props.onKeyDown({ key: 'Enter', preventDefault() {} })
await wait(15)
t = await settle('pop')
ok('路径回车后 history 带上 path', lastGraph().args.path === 'src/main')
ok('路径触发器加了「路径：」前缀', textOf(lfFilters()[3]).indexOf('路径：') === 0)
ok('路径输入框里就是那个路径', byClass(t, 'dsh-git-lf-input')[0].props.value === 'src/main')
ok('此时才出现「全部清除」', byClass(t, 'dsh-git-lclear').length === 1)

const allClear = byClass(t, 'dsh-git-lclear')[0]
allClear.props.onClick()
await wait(15)
t = await settle('pop')
const after = lastGraph().args
console.log('  全部清除后的 git/graph:', JSON.stringify(after))
ok('全部清除撤掉 author/since/path', after.author === undefined && after.since === undefined && after.path === undefined)
ok('全部清除后回到当前分支范围', after.allRefs === undefined && after.ref === undefined)

console.log('')
console.log('== 搜索框自带的 × ==')
const box = byClass(t, 'dsh-git-logsearch-input')[0]
box.props.onChange({ target: { value: 'AS2' } })
await wait(10)
t = await settle('pop')
ok('有草稿时搜索框出现 ×', byClass(t, 'dsh-git-logsearch-x').length === 1)
byClass(t, 'dsh-git-logsearch-input')[0].props.onKeyDown({ key: 'Enter', preventDefault() {} })
await wait(15)
t = await settle('pop')
ok('回车把搜索交给 history 查询', lastGraph().args.search === 'AS2')
byClass(t, 'dsh-git-logsearch-x')[0].props.onClick({ stopPropagation() {} })
await wait(15)
t = await settle('pop')
ok('× 之后 history 不再带 search', lastGraph().args.search === undefined)
ok('× 之后搜索框空了', byClass(t, 'dsh-git-logsearch-input')[0].props.value === '')

console.log('')
console.log('== 分支范围：触发器 cap 300、关着时 title 给全名，列表是浮动面板 ==')
/* 分支名动辄二十几个字符，132px 只装得下一个省略号 —— 下拉列表已经换成浮动面板
   （BranchScopeSelect），宽度自适应最宽的分支名；触发器沿用 lfWidth 那套
   （cap 300），作者/时间仍以 132 封顶 —— 用一个长中文名把「破得了 132、
   破不了 300」和触发器上的 title 全名一起钉住。 */
const wideSavedCall = host.call
const longBranch = '这是个相当长的中文分支名字用例'
host.call = function (method, args) {
  if (method === 'git/refs') {
    return Promise.resolve({ ok: true, repo: '/tmp/ws', current: [longBranch],
      local: [{ segments: [longBranch], data: longBranch }], remote: [] })
  }
  if (method === 'git/graph') {
    return Promise.resolve({ ok: true, repo: '/tmp/ws', ref: (args && args.ref) || (args && args.allRefs === true ? '' : longBranch), currentBranch: longBranch, commits: graphCommits, rows: [], lanes: 1 })
  }
  return wideSavedCall(method, args)
}
fibers.clear()
const wideTree = await openPanel()
await wait(15)
const wideSettled = await settle('pop')
host.call = wideSavedCall
const wideSelects = byClass(wideSettled, 'dsh-git-lf-select')
const wideTrigger = byClass(wideSettled, 'dsh-git-lfsel-btn')
  .filter((n) => String(n.props.className || '').split(' ').indexOf('dsh-git-scope-btn') < 0)[0]
const wideW = Number(String(wideTrigger.props.style.width).replace('px', ''))
console.log('  长分支名下:', wideW + 'px  title:', JSON.stringify(wideTrigger.props.title))
ok('长分支名撑破 132（旧上限装不下它）', wideW > 132)
ok('但触发器仍在分支自己的 300 之内', wideW <= 300)
ok('触发器的 title 是完整分支名（关着也能悬停读全名）', wideTrigger.props.title === longBranch)
ok('作者/时间在这里仍是 132 封顶', wideSelects
  .every((s) => Number(String(s.props.style.width).replace('px', '')) <= 132))
/* 重挂过后 t 必须跟着换新树：旧树上的 handler 还攥着旧 fiber 的 setter，
   对它触发事件只会把状态写进一棵已经没人渲染的死树。 */
fibers.clear()
t = await openLog()

console.log('')
console.log('== 面板头部：不再有第二个「仓库路径」输入框 ==')
/* 看哪个仓库不是面板的偏好设置，而是会话工作区本身，Host 从会话里取。
   头部再放一个预填着同一个路径的框 + 「应用」，就是把同一件事问两遍。 */
const panelTop = byClass(t, 'dsh-git-top')[0]
console.log('  头部文本:', JSON.stringify(textOf(panelTop)))
ok('头部没有仓库路径框了', byClass(t, 'dsh-git-repo-path').length === 0)
ok('可清除框的那个变体类也一起没了', byClass(t, 'dsh-git-clearable-path').length === 0)
ok('头部一个输入框都不剩', inputs(panelTop).length === 0)
ok('也没有那个「应用」按钮', buttons(panelTop).every((b) => textOf(b) !== '应用'))

console.log('')
console.log('== 提交信息框：也能一键清空 ==')
byClass(t, 'dsh-git-tab')[0].props.onClick()
await wait(15)
t = await settle('pop')
const msgArea = () => collect(byClass(t, 'dsh-git-commitpane')[0]).find((n) => n.type === 'textarea')
ok('提交信息是多行的可清除框', byClass(t, 'dsh-git-clearable-area').length === 1)
ok('空的时候没有 ×', byClass(byClass(t, 'dsh-git-clearable-area')[0], 'dsh-git-clear-x').length === 0)
msgArea().props.onChange({ target: { value: 'fix: something' } })
await wait(5)
t = await settle('pop')
const msgX = byClass(byClass(t, 'dsh-git-clearable-area')[0], 'dsh-git-clear-x')[0]
ok('写了提交信息就出现 ×', msgX !== undefined)
msgX.props.onClick({ stopPropagation() {} })
await wait(5)
t = await settle('pop')
ok('点 × 清空了提交信息', msgArea().props.value === '')

console.log('')
console.log('== 初次打开：不预选任何提交 ==')
/* 全新挂载一次，模拟「刚打开弹层」 */
fibers.clear()
calls.length = 0
let fresh = await openPanel()
fresh = await settle('pop')
const crowSel = () => byClass(fresh, 'dsh-git-crow-sel')
ok('打开后一行提交都没有被选中', crowSel().length === 0)
ok('也没有替用户去读提交详情', calls.filter((c) => c.method === 'git/commit-detail').length === 0)
ok('右栏是空态「选择一个提交」', textOf(byClass(fresh, 'dsh-git-detail')[0]).indexOf('选择一个提交') >= 0)
ok('没有选中时也没有任何常驻的提交操作键（它们住进了右键菜单，菜单要右键才开）',
  byClass(fresh, 'dsh-git-tool-ico').length === 0 && byClass(fresh, 'dsh-git-menu').length === 0)
ok('列表本身有内容（不是没读到）', byClass(fresh, 'dsh-git-crow').length === 3)

console.log('')
console.log('== 点一行才选中，并去读它的详情 ==')
/* 右键菜单如今自带一次「能不能改写」的体检（git/edit-check），「编辑提交消息…」
   开框时还要读一次原始消息（git/commit-messages）：桩按 gp37 的老风格补上这两条
   —— 体检对任何 hash 都答「可以改写」（在当前分支历史上、没推送过、不是根提交），
   HEAD 恒 aaa111（isHead 跟着算）；消息按请求的 hash 原样回一条。别的请求原路
   委托给上面的桩。撤桩在右键菜单的大段落收尾处。 */
const menuSavedCall = host.call
host.call = function (method, args) {
  if (method === 'git/edit-check') {
    calls.push({ method: method, args: args })
    const hashes = args != null && Array.isArray(args.hashes) ? args.hashes : []
    return Promise.resolve({
      ok: true, repo: '/tmp/ws', head: 'aaa111',
      checks: hashes.map((hash) => ({ hash: hash, reachable: true, pushed: false, isHead: hash === 'aaa111', isRoot: false })),
    })
  }
  if (method === 'git/commit-messages') {
    calls.push({ method: method, args: args })
    const hashes = args != null && Array.isArray(args.hashes) ? args.hashes : []
    return Promise.resolve({ ok: true, messages: hashes.map((hash) => ({ hash: hash, subject: 'stub subject', message: 'stub subject\n\nstub body' })) })
  }
  return menuSavedCall(method, args)
}
calls.length = 0
byClass(fresh, 'dsh-git-crow')[1].props.onClick()
await wait(15)
fresh = await settle('pop')
ok('点的那一行被选中', crowSel().length === 1 && textOf(crowSel()[0]).indexOf('second commit') >= 0)
ok('只为点的那一行读详情', calls.filter((c) => c.method === 'git/commit-detail').map((c) => c.args.hash).join(',') === 'bbb222')
ok('右栏换成了那个提交', textOf(byClass(fresh, 'dsh-git-detail')[0]).indexOf('detail subject') >= 0)
/* 解禁的判定跟着选中走：对刚选中的那行右键，动作项都可用（体检随菜单开着就发了，
   答复落定后「编辑提交消息…」也解禁）；合并提交… / 批量删除提交…要 ≥2 条的选区
   才解禁，这里只右键了一条，照旧置灰。 */
byClass(fresh, 'dsh-git-crow')[1].props.onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: 11, clientY: 12 })
await wait(15)
fresh = await settle('pop')
const selMenuItems = buttons(byClass(fresh, 'dsh-git-menu')[0])
ok('选中后右键：菜单八项，动作六项可用（合并/批量删除要选区，先置灰）',
  selMenuItems.length === 8
  && ['拣选', '还原', '打标签…', '从这个提交新建分支…', '编辑提交消息…', '复制 Hash'].every((l) => selMenuItems.find((b) => textOf(b) === l).props.disabled !== true)
  && selMenuItems.find((b) => textOf(b) === '合并提交…').props.disabled === true
  && selMenuItems.find((b) => textOf(b) === '批量删除提交…').props.disabled === true)
fakeDoc.fire('keydown', { key: 'Escape', target: OUTSIDE })
await wait(15)
fresh = await settle('pop')

console.log('')
console.log('== 重新读历史：选中的还在就保留，不在了就清空 ==')
byClass(fresh, 'dsh-git-lf-select')[0].props.onChange({ target: { value: 'mays@example.com' } })
await wait(15)
fresh = await settle('pop')
ok('筛选导致重读后，选中的提交还在', crowSel().length === 1 && textOf(crowSel()[0]).indexOf('second commit') >= 0)
graphCommits = graphCommits.filter((c) => c.hash !== 'bbb222')
byClass(fresh, 'dsh-git-lf-select')[0].props.onChange({ target: { value: '' } })
await wait(15)
fresh = await settle('pop')
ok('选中那行被筛掉后，没有自动改选别的', crowSel().length === 0)
ok('右栏回到空态', textOf(byClass(fresh, 'dsh-git-detail')[0]).indexOf('选择一个提交') >= 0)

console.log('')
console.log('== 悬浮与选中：谁的底色说了算 ==')

/* 行是同一个元素：`.dsh-git-crow` 管悬停、`.dsh-git-crow-sel` 管选中，两条规则的
   权重一样（一个类 + 一个伪类），所以谁写在后面谁赢。选中之后再悬浮上去，选中色
   被悬停色顶掉，看起来就像「选中没了」。这里按级联规则算出真正的胜者，而不是只
   看某条规则在不在 —— 写反了顺序也算得出来。 */
const cssFrom = sourceCss.indexOf('.dsh-git-chip{')
const cssText = cssFrom < 0 ? '' : sourceCss.slice(cssFrom, sourceCss.indexOf('`', cssFrom))
ok('拿到了样式表本身', cssText.indexOf('.dsh-git-crow{') > 0)

function cssRules(raw) {
  /* 注释先去掉：它夹在两条规则之间，会被当成选择器的一部分（浏览器不会，
     这里会），结果就是把规则整条跳过 —— 那正是「假绿」的来源。 */
  const css = raw.replace(/\/\*[\s\S]*?\*\//g, '')
  const out = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m
  while ((m = re.exec(css)) !== null) out.push({ selectors: m[1].split(',').map((s) => s.trim()), body: m[2] })
  return out
}
function cssTokens(selector) {
  return selector.match(/^[a-z]+|\.[A-Za-z0-9_-]+|::?[a-z-]+/g) || []
}
function cssApplies(selector, classes, hovered) {
  if (/[\s>+~]/.test(selector)) return false
  const tokens = cssTokens(selector)
  if (tokens.length === 0) return false
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token.charAt(0) === '.') { if (classes.indexOf(token.slice(1)) < 0) return false }
    else if (token === ':hover') { if (hovered !== true) return false }
    else if (token.charAt(0) === ':') return false
  }
  return true
}
/* 同级里后面的赢，和浏览器一样 */
function cssWinner(css, classes, hovered, property) {
  const rules = cssRules(css)
  let best = null
  for (let i = 0; i < rules.length; i += 1) {
    for (let k = 0; k < rules[i].selectors.length; k += 1) {
      const selector = rules[i].selectors[k]
      if (cssApplies(selector, classes, hovered) !== true) continue
      const decl = rules[i].body.split(';').map((d) => d.trim()).find((d) => d.indexOf(property + ':') === 0)
      if (decl === undefined) continue
      /* 一个类 = 一个伪类 = 一级权重（元素名不算）：所以 hover 那条本来就比
         单纯的 `-sel` 权重高 —— 必须如实算，否则两条都算成 1，靠「后面的赢」
         也能碰巧算对，测出来的就是假的。 */
      const weight = cssTokens(selector).filter((t) => t.charAt(0) === '.' || t.charAt(0) === ':').length
      if (best === null || weight >= best.weight) best = { weight: weight, value: decl.slice(property.length + 1), selector: selector }
    }
  }
  return best
}
const CROW = ['dsh-git-crow']
const CROW_SEL = ['dsh-git-crow', 'dsh-git-crow-sel']
const bg = (classes, hovered) => { const w = cssWinner(cssText, classes, hovered, 'background'); return w === null ? '' : w.value + '   ← ' + w.selector }
console.log('  选中行悬浮:', bg(CROW_SEL, true))
console.log('  选中行静止:', bg(CROW_SEL, false))
console.log('  普通行悬浮:', bg(CROW, true))
ok('选中的行悬浮上去仍然是选中色（悬停色顶不掉它）',
  bg(CROW_SEL, true).indexOf('--dsw-alias-interactive-bg-hover') >= 0)
ok('没悬浮的时候选中行也是选中色', bg(CROW_SEL, false).indexOf('--dsw-alias-interactive-bg-hover') >= 0)
ok('没选中的行悬浮上去还是有悬停色', bg(CROW, true).indexOf('--dsw-alias-bg-layer-2') >= 0)
ok('左侧分支树的行一直是这个规矩（对照）',
  bg(['dsh-git-trow', 'dsh-git-trow-sel'], true).indexOf('--dsw-alias-interactive-bg-hover') >= 0)

/* 切换时图标转圈：只转不改尺寸，所以没有任何布局位移 */
console.log('  转圈的规则:', (cssText.match(/@keyframes dsh-git-spin\{[^}]*\}/) || [''])[0])
ok('转圈是一条 @keyframes 动画，不是靠改尺寸或位置',
  /@keyframes dsh-git-spin\{/.test(cssText) && /\.dsh-git-spin\{[^}]*animation:dsh-git-spin/.test(cssText))

console.log('')
console.log('== 提交行右键：先按单选同一条路选中，再开光标处的菜单 ==')
/* 前面的「重新读历史」段把 graphCommits 永久筛掉过一条（模块级变量）；这里恢复
   原始三条再挂，crow 的下标（bbb222 在第二行）才是段落里写死的那些。parents 补上
   真实图里就有的那条链（aaa111 → bbb222 → ccc333）：多选「能不能整段改写」的
   连续性判据（selectionSpan）读它。 */
graphCommits = [
  { hash: 'aaa111', subject: 'tip commit', author: 'mays', date: '2026-09-16', committedAt: nowSec - 60, refs: ['HEAD -> dev'], parents: ['bbb222'] },
  { hash: 'bbb222', subject: 'second commit', author: 'mays', date: '2026-09-15', committedAt: nowSec - 3600, refs: [], parents: ['ccc333'] },
  { hash: 'ccc333', subject: 'third commit', author: 'jiangzx', date: '2026-09-14', committedAt: nowSec - 7200, refs: [], parents: [] },
]
fibers.clear()
t = await openLog()
const ctxMenus = () => byClass(t, 'dsh-git-menu')
const ctxItems = () => { const m = ctxMenus()[0]; return m === undefined ? [] : buttons(m) }
const rightClickCrow = async (i, x, y) => {
  byClass(t, 'dsh-git-crow')[i].props.onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: x, clientY: y })
  await wait(15)
  t = await settle('pop')
}
calls.length = 0
await rightClickCrow(1, 123, 45)
console.log('  菜单项:', JSON.stringify(ctxItems().map((b) => textOf(b))))
ok('右键先选中那一行（左键单选同一条 openCommit 路）', byClass(t, 'dsh-git-crow-sel').length === 1
  && textOf(byClass(t, 'dsh-git-crow-sel')[0]).indexOf('second commit') >= 0)
ok('只为它读了一次详情', calls.filter((c) => c.method === 'git/commit-detail').map((c) => c.args.hash).join(',') === 'bbb222')
ok('菜单开在光标坐标（position:fixed，left/top = clientX/clientY）', ctxMenus().length === 1
  && ctxMenus()[0].props.style.position === 'fixed'
  && ctxMenus()[0].props.style.left === '123px' && ctxMenus()[0].props.style.top === '45px')
const singleCheck = calls.filter((c) => c.method === 'git/edit-check')
ok('菜单开着就问了一次体检，问的是右键那一条（单选目标集 = [bbb222]）', singleCheck.length === 1
  && JSON.stringify(singleCheck[0].args.hashes) === '["bbb222"]')
ok('八项：拣选 / 还原 / 打标签… / 从这个提交新建分支… / 编辑提交消息… / 合并提交… / 批量删除提交… / 复制 Hash',
  ctxItems().length === 8
  && ctxItems().map(textOf).join('|') === '拣选|还原|打标签…|从这个提交新建分支…|编辑提交消息…|合并提交…|批量删除提交…|复制 Hash')
ok('title：动作四项沿用工具条的话术（拣选/还原把「依次/各」说了进去），复制说剪贴板',
  String(ctxItems()[0].props.title) === '拣选：cherry-pick，把这个提交依次应用到当前分支（最旧的先落）'
  && String(ctxItems()[1].props.title) === '还原：revert，为这个提交各生成一个反向提交来撤销（最旧的先落）'
  && String(ctxItems()[2].props.title) === '标签：在这个提交上打标签'
  && String(ctxItems()[3].props.title) === '分支：从这个提交新建分支并切过去'
  && String(ctxItems()[7].props.title) === '把完整 hash 写进剪贴板')
/* 只右键了一条：合并提交… / 批量删除提交… 这两项天生置灰（选区不足两条），其余
   六项都可用 —— 编辑提交消息… 的解禁就是体检回来这一刻（下一句单独钉）。 */
ok('六项可用；合并提交…与批量删除提交…置灰（只右键了一条，title 说至少 2 条）',
  ['拣选', '还原', '打标签…', '从这个提交新建分支…', '编辑提交消息…', '复制 Hash'].every((l) => ctxItems().find((b) => textOf(b) === l).props.disabled !== true)
  && ctxItems().find((b) => textOf(b) === '合并提交…').props.disabled === true
  && String(ctxItems().find((b) => textOf(b) === '合并提交…').props.title).indexOf('至少 2 条') > 0
  && ctxItems().find((b) => textOf(b) === '批量删除提交…').props.disabled === true)
/* 菜单骨架（分支行菜单同一条断法）：动作组后一条分隔线隔开改写三项，改写组后再
   一条隔开复制 —— 分隔线是 div，不进 buttons()，要下到子元素里数。 */
const ctxKids = Array.isArray(ctxMenus()[0].props.children) ? ctxMenus()[0].props.children : [ctxMenus()[0].props.children]
const ctxKidIndex = (label) => ctxKids.findIndex((k) => k != null && k.props !== undefined && textOf(k) === label)
const ctxKidClass = (i) => (ctxKids[i] == null || ctxKids[i].props === undefined || typeof ctxKids[i].props.className !== 'string' ? '' : ctxKids[i].props.className)
ok('两条分隔线把菜单分成三段：动作 / 改写三项 / 复制',
  byClass(ctxMenus()[0], 'dsh-git-menu-sep').length === 2
  && ctxKidClass(ctxKidIndex('从这个提交新建分支…') + 1).indexOf('dsh-git-menu-sep') >= 0
  && ctxKidIndex('编辑提交消息…') === ctxKidIndex('从这个提交新建分支…') + 2
  && ctxKidClass(ctxKidIndex('复制 Hash') - 1).indexOf('dsh-git-menu-sep') >= 0)
/* 编辑提交消息…要等体检（git/edit-check）回来才解禁 —— 菜单先开、体检后到。
   右键之后一个 await 都不落、同步渲一帧：此刻答复必然还没回来，这一项必须还是
   置灰的，title 把「正在检查」说在明处。 */
byClass(t, 'dsh-git-crow')[1].props.onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: 7, clientY: 8 })
const checkPendingFrame = renderRoot(makeElement(popover, { sessionId: 's-1' }), 'pop')
const pendingReword = buttons(byClass(checkPendingFrame, 'dsh-git-menu')[0]).find((b) => textOf(b) === '编辑提交消息…')
ok('体检没回来之前「编辑提交消息…」置灰（title 说正在检查）',
  pendingReword !== undefined && pendingReword.props.disabled === true
  && String(pendingReword.props.title).indexOf('正在检查这个提交能不能改写') > 0)
await wait(15)
t = await settle('pop')
ok('体检回来之后「编辑提交消息…」解禁（title 换成它自己的说明）',
  ctxItems().find((b) => textOf(b) === '编辑提交消息…').props.disabled !== true
  && String(ctxItems().find((b) => textOf(b) === '编辑提交消息…').props.title).indexOf('正在检查') < 0)

/* 菜单开着时点头部 ⇣ fetch：它走同步组自己的运行中标记（syncRunning），不再抬面板级
   busy —— 菜单照常开着，六项照常可用，这句钉住「同步动作不阻塞面板」。合并提交… /
   批量删除提交…的置灰与 busy 无关（选区不足两条），跟着照旧。 */
const fetchBtn = byClass(t, 'dsh-git-tool').find((b) => String(b.props.title).indexOf('fetch：') === 0)
fetchBtn.props.onClick()
/* renderRoot 的第二个参数是 fiber 的路径前缀：必须照 popTree 用 'pop'，
   才会落在挂着的同一批 fiber 上读到那一帧；换个名字等于新挂一套。 */
const fetchFrame = renderRoot(makeElement(popover, { sessionId: 's-1' }), 'pop')
const fetchItems = buttons(byClass(fetchFrame, 'dsh-git-menu')[0])
ok('fetch 进行中菜单照常可用（同步动作不抬面板 busy；合并/批量删除仍因选区不足置灰）',
  fetchItems.length === 8
  && ['拣选', '还原', '打标签…', '从这个提交新建分支…', '编辑提交消息…', '复制 Hash'].every((l) => fetchItems.find((b) => textOf(b) === l).props.disabled !== true)
  && fetchItems.find((b) => textOf(b) === '合并提交…').props.disabled === true)
await wait(15)
t = await settle('pop')

/* !canAct 的另一条腿（busy）还得有人看得见。同步组的四个键不抬 busy 了，还有一条
   老路照旧抬：序列器横幅的「继续」走的是无键 runOp —— 把 mock 的面板答复临时改成
   「有一个进行中的变基」，点「继续」把 busy 抬起来，菜单不受影响地开着，除了不带
   动作的「复制 Hash」，其余七项跟着全部置灰。 */
OK_PANEL.sequencer = 'rebase'
t = await settle('pop')
const contBtn = buttons(t).find((b) => textOf(b) === '继续')
if (contBtn === undefined) throw new Error('busy 帧：序列器横幅的「继续」没找到')
contBtn.props.onClick()
const busyFrame = renderRoot(makeElement(popover, { sessionId: 's-1' }), 'pop')
const busyItems = buttons(byClass(busyFrame, 'dsh-git-menu')[0])
ok('busy 帧里除「复制 Hash」外全部置灰（复制不发起动作，busy 不拦它）',
  busyItems.length === 8
  && busyItems.find((b) => textOf(b) === '复制 Hash').props.disabled !== true
  && busyItems.every((b) => textOf(b) === '复制 Hash' || b.props.disabled === true))
OK_PANEL.sequencer = null
await wait(15)
t = await settle('pop')

/* 动作目标 = 右键那一条（与多选无关）。发参形状是新契约：targets 数组（Host 的
   sequenceTargets 吃它），不再有 target 字符串。 */
calls.length = 0
ctxItems()[0].props.onClick({ stopPropagation() {} })
await wait(15)
t = await settle('pop')
const pickCalls = calls.filter((c) => c.method === 'git/sequence')
ok('拣选把 cherry-pick 发给右键那一条（targets 单元素数组，record 沿用插件配置）', pickCalls.length === 1
  && pickCalls[0].args.op === 'cherry-pick' && pickCalls[0].args.action === 'start'
  && JSON.stringify(pickCalls[0].args.targets) === '["bbb222"]' && pickCalls[0].args.target === undefined
  && pickCalls[0].args.record === false)
ok('点完动作菜单收起', ctxMenus().length === 0)
await rightClickCrow(1, 3, 4)
calls.length = 0
ctxItems()[1].props.onClick({ stopPropagation() {} })
await wait(15)
t = await settle('pop')
const revCalls = calls.filter((c) => c.method === 'git/sequence')
ok('还原把 revert 发给右键那一条（targets 单元素数组）', revCalls.length === 1
  && revCalls[0].args.op === 'revert' && JSON.stringify(revCalls[0].args.targets) === '["bbb222"]')

/* 「编辑提交消息…」点开的是 qc-box 对话框：体检答复里的 HEAD 记成 expect，原始
   消息（git/commit-messages）开框即预填 —— 桩回的那条 stub subject 应当已经在
   textarea 里；「取消」关框。 */
await rightClickCrow(1, 3, 4)
const rewordCallMark = calls.length
ctxItems().find((b) => textOf(b) === '编辑提交消息…').props.onClick({ stopPropagation() {} })
await wait(15)
t = await settle('pop')
const rewordBoxNode = byClass(t, 'dsh-git-qc-box')[0]
ok('编辑提交消息… 打开对话框，原始消息已经预填', rewordBoxNode !== undefined
  && collect(rewordBoxNode).some((n) => n.type === 'textarea' && String(n.props.value).indexOf('stub subject') === 0))
ok('开框读的是 git/commit-messages，问的正是右键那一条',
  calls.slice(rewordCallMark).some((c) => c.method === 'git/commit-messages' && JSON.stringify(c.args.hashes) === '["bbb222"]'))
collect(rewordBoxNode).find((n) => n.type === 'button' && textOf(n) === '取消').props.onClick({ stopPropagation() {} })
await wait(10)
t = await settle('pop')
ok('取消关掉对话框', byClass(t, 'dsh-git-qc-box').length === 0)

/* 复制 Hash：剪贴板在这个环境里写不进去，走的失败路 —— 提示条把完整 hash 原样给出。 */
await rightClickCrow(1, 3, 4)
ctxItems().find((b) => textOf(b) === '复制 Hash').props.onClick({ stopPropagation() {} })
await wait(15)
t = await settle('pop')
ok('复制 Hash 落提示条（剪贴板不可用，提示条给了完整 hash）',
  textOf(byClass(t, 'dsh-git-oknote')[0]).indexOf('无法写入剪贴板') >= 0
  && textOf(byClass(t, 'dsh-git-oknote')[0]).indexOf('bbb222') >= 0
  && ctxMenus().length === 0)

/* 打标签…：开的就是原来的内联输入行，可清除框的手感照旧 */
await rightClickCrow(0, 5, 6)
ctxItems()[2].props.onClick({ stopPropagation() {} })
await wait(15)
t = await settle('pop')
const promptInput = () => collect(byClass(t, 'dsh-git-prompt')[0]).find((n) => n.type === 'input')
ok('打标签… 打开了内联输入行', byClass(t, 'dsh-git-prompt').length === 1)
ok('空的时候没有 ×', byClass(byClass(t, 'dsh-git-prompt')[0], 'dsh-git-clear-x').length === 0)
promptInput().props.onChange({ target: { value: 'v1.0.0' } })
await wait(5)
t = await settle('pop')
const promptX = byClass(byClass(t, 'dsh-git-prompt')[0], 'dsh-git-clear-x')[0]
ok('输入后出现 ×', promptX !== undefined)
promptX.props.onClick({ stopPropagation() {} })
await wait(5)
t = await settle('pop')
ok('点 × 清空了标签名', promptInput().props.value === '')

/* 从这个提交新建分支…：同一扇门，输入行换成分支的 */
await rightClickCrow(0, 5, 6)
ctxItems()[3].props.onClick({ stopPropagation() {} })
await wait(15)
t = await settle('pop')
ok('从这个提交新建分支… 打开的是分支的输入行', byClass(t, 'dsh-git-prompt').length === 1
  && promptInput().props.placeholder === '例如 feature/login')
promptInput().props.onKeyDown({ key: 'Escape', preventDefault() {} })
await wait(10)
t = await settle('pop')
ok('Escape 收起输入行', byClass(t, 'dsh-git-prompt').length === 0)

console.log('')
console.log('== 右键菜单的开合与多选 ==')
/* Ctrl+点击两行进多选（行左缘出强调条），再右键第三行：单选切过去，多选一个不动，
   菜单的动作也只对右键那一条。 */
byClass(t, 'dsh-git-crow')[0].props.onClick({ ctrlKey: true })
await wait(10)
t = await settle('pop')
byClass(t, 'dsh-git-crow')[1].props.onClick({ ctrlKey: true })
await wait(10)
t = await settle('pop')
const multiRows = (tree) => byClass(tree, 'dsh-git-crow-multi')
ok('Ctrl+点击两行进了多选（两行都带多选强调条）', multiRows(t).length === 2)
await rightClickCrow(2, 9, 9)
ok('右键第三行：单选切到它', byClass(t, 'dsh-git-crow-sel').length === 1
  && textOf(byClass(t, 'dsh-git-crow-sel')[0]).indexOf('third commit') >= 0)
ok('多选还是两行（Ctrl 多选不被右键清掉）', multiRows(t).length === 2)
calls.length = 0
ctxItems()[0].props.onClick({ stopPropagation() {} })
await wait(15)
t = await settle('pop')
const thirdPick = calls.filter((c) => c.method === 'git/sequence')
ok('拣选的目标是右键那一条（ccc333），不是多选里的任何一条', thirdPick.length === 1
  && JSON.stringify(thirdPick[0].args.targets) === '["ccc333"]')

/* 上一段的多选（aaa111 + bbb222，图上连续的一段）还在：这回右键的行就在选区里
   —— 菜单按选区收放（PhpStorm：动作作用于 selection），拣选/还原标出「（2 条）」、
   发参把整份选区按执行顺序（最旧→最新）交出去；体检问的也是整份。 */
ok('上一段的两行多选还在（aaa111 + bbb222，图上连续的一段）', multiRows(t).length === 2)
calls.length = 0
await rightClickCrow(1, 11, 12)
ok('右键行在多选里：拣选/还原标出「（2 条）」，体检问整份选区',
  ctxItems().find((b) => textOf(b) === '拣选（2 条）') !== undefined
  && ctxItems().find((b) => textOf(b) === '还原（2 条）') !== undefined
  && ctxItems().find((b) => textOf(b) === '拣选') === undefined
  && (calls.filter((c) => c.method === 'git/edit-check')[0] || { args: {} }).args.hashes !== undefined
  && JSON.stringify(calls.filter((c) => c.method === 'git/edit-check')[0].args.hashes) === '["aaa111","bbb222"]')
ok('选区连续、最新一条就是 HEAD：合并提交…与批量删除提交…解禁（title 说「2 条连续提交」）',
  ctxItems().find((b) => textOf(b) === '合并提交…').props.disabled !== true
  && String(ctxItems().find((b) => textOf(b) === '合并提交…').props.title).indexOf('2 条连续提交') > 0
  && ctxItems().find((b) => textOf(b) === '批量删除提交…').props.disabled !== true)
ctxItems()[0].props.onClick({ stopPropagation() {} })
await wait(15)
t = await settle('pop')
const selPick = calls.filter((c) => c.method === 'git/sequence')
ok('拣选把整份选区按最旧→最新发出去（bbb222 在前、aaa111 在后）', selPick.length === 1
  && JSON.stringify(selPick[0].args.targets) === '["bbb222","aaa111"]')

/* 这一段收工：把体检/消息的桩撤掉，后面段落的 calls 不再有菜单的噪音。 */
host.call = menuSavedCall

/* Escape 与滚动都收走菜单 */
await rightClickCrow(0, 3, 4)
ok('菜单又开了', ctxMenus().length === 1)
fakeDoc.fire('keydown', { key: 'Escape', target: OUTSIDE })
await wait(15)
t = await settle('pop')
ok('Escape 收走菜单', ctxMenus().length === 0)
await rightClickCrow(0, 3, 4)
fakeDoc.fire('scroll', { target: OUTSIDE })
await wait(15)
t = await settle('pop')
ok('滚动收走菜单（菜单自己内部的滚动不算）', ctxMenus().length === 0)

/* ── 分支行的右键菜单 ──

   本地 = 签出 → 新建分支… → 拉取 → 变基 → 推送 → 合并×2 → 重命名分支… → 分隔线 →
   复制分支名称 → 修改跟踪分支… → 分隔线 → 删除分支（两段式确认，-d 被拒才给 -D）；
   远程 = 签出（检出为本地分支）→ 新建分支… → 更新这个远端 → 分隔线 → 合并到当前分支
   → 合并到当前分支（--no-ff）→ 变基 → 分隔线 → 复制分支名称 → 分隔线 → 删除远端分支…
   （本地才有的推送 / 拉取 / 重命名 / 修改跟踪分支一件都不给；远端行的动作各发什么
   请求逐条钉在 calls 上）；HEAD 组的行也是分支行，它就是当前分支，删除项与签出都由
   面板置灰。菜单项一律按文案找：按钮下标会随菜单加项漂移，按文字定位才钉得住
   「点的是删除」。夹具里放一个 release/one，顺手看一眼含 / 的分支按目录折叠；两个
   远端各有一条同名的 ro，用来验「远端行的动作只认自己那一组」。 */
console.log('')
console.log('== 分支行右键：本地=签出/新建/拉取/变基/推送/合并/重命名+复制+跟踪+删除（两段式），远程=签出/新建/更新/合并×2/变基/复制/删除远端（两段式）==')
const brSavedCall = host.call
const branchRefs = {
  ok: true, repo: '/tmp/ws', current: ['main'],
  local: [{ segments: ['stable'], data: 'stable' }, { segments: ['main'], data: 'main' }, { segments: ['feature'], data: 'feature' }, { segments: ['release', 'one'], data: 'release/one' }],
  remote: [
    { name: 'origin', refs: [{ segments: ['origin', 'ro'], data: 'origin/ro' }] },
    { name: 'github', refs: [{ segments: ['github', 'ro'], data: 'github/ro' }] },
  ],
}
host.call = function (method, args) {
  if (method === 'git/refs') return Promise.resolve(branchRefs)
  return brSavedCall(method, args)
}
fibers.clear()
let brTree = await openPanel()
await wait(15)
brTree = await settle('pop')
/* 分组折叠：release/one 归到目录行 release 底下，叶子行只显示末段名，全名在
   title 里（treeDirRow / 叶子行的画法见 50-log.js 的 section）。 */
const brDirRow = trowWith(brTree, 'release')
const brLeafRow = trowWith(brTree, 'one')
ok('含 / 的分支按目录折叠：release/one 挂在 release 目录行下，叶子行只显示末段名',
  brDirRow !== undefined && brLeafRow !== undefined
  && byClass(brDirRow, 'dsh-git-tdim')[0] !== undefined
  && textOf(byClass(brDirRow, 'dsh-git-tdim')[0]) === '1'
  && String(brLeafRow.props.title).indexOf('release/one（双击只看这个分支的历史）') === 0)
const openBranchCtx = async (label) => {
  /* squeeze 过的远程行（origin/ro）文本只剩末段 'ro'，全名在 title 里 —— 文本找
     不到就按 title 的「全名（双击…」前缀找。 */
  let row = trowWith(brTree, label)
  if (row === undefined) {
    row = byClass(brTree, 'dsh-git-trow').find((r) => String(r.props.title).indexOf(label + '（') === 0)
  }
  if (row === undefined) throw new Error('找不到分支行 ' + label)
  row.props.onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: 20, clientY: 30 })
  await wait(15)
  brTree = await settle('pop')
}
/* HEAD 组的行（★main）：当前分支 —— 动作四件套在前，复制/跟踪居中，删除在最后但置灰 */
await openBranchCtx('★main')
let brMenu = byClass(brTree, 'dsh-git-menu')[0]
let brItems = brMenu === undefined ? [] : buttons(brMenu)
const brItem = (label) => brItems.find((b) => textOf(b) === label)
ok('HEAD 组的行也是分支行：签出/新建分支…/拉取/变基/推送/合并×2/重命名分支…/复制分支名称/修改跟踪分支…/删除分支 依序都在',
  brItems.length === 11
  && brItems.map(textOf).join('|') === '签出|新建分支…|拉取|变基|推送|合并到当前分支|合并到当前分支（--no-ff）|重命名分支…|复制分支名称|修改跟踪分支…|删除分支')
ok('本地菜单的动作四件套都在，当前分支的「签出」置灰（title 说已经在这个分支上）',
  ['签出', '新建分支…', '推送', '重命名分支…'].every((l) => brItem(l) !== undefined)
  && brItem('签出').props.disabled === true
  && String(brItem('签出').props.title).indexOf('已经在这个分支上') >= 0)
ok('当前分支的删除项置灰（title 说 git 不删除自己）', brItem('删除分支') !== undefined
  && brItem('删除分支').props.disabled === true
  && String(brItem('删除分支').props.title).indexOf('不删除自己') >= 0)
/* 新项的位置仍用子元素顺序钉死，但下标按文案找（菜单加项下标会漂）：动作组之后
   一条分隔线 → 复制分支名称 → 修改跟踪分支… 紧挨着 → 再一条分隔线隔开删除。 */
const brKids = brMenu === undefined ? [] : (Array.isArray(brMenu.props.children) ? brMenu.props.children : [brMenu.props.children])
const brKidIndex = (label) => brKids.findIndex((k) => k != null && k.props !== undefined && textOf(k) === label)
const brKidClass = (i) => (brKids[i] == null || brKids[i].props === undefined || typeof brKids[i].props.className !== 'string' ? '' : brKids[i].props.className)
const brCopyIdx = brKidIndex('复制分支名称')
const brUpIdx = brKidIndex('修改跟踪分支…')
ok('修改跟踪分支… 在「复制分支名称」之后、分隔线之前',
  brCopyIdx >= 0 && brUpIdx === brCopyIdx + 1
  && brKidClass(brUpIdx + 1).indexOf('dsh-git-menu-sep') >= 0)
ok('复制和删除之间有分隔线（动作组后一条、删除前一条，共 2 条）', byClass(brMenu, 'dsh-git-menu-sep').length === 2
  && brKidClass(brCopyIdx - 1).indexOf('dsh-git-menu-sep') >= 0)
brItem('复制分支名称').props.onClick({ stopPropagation() {} })
await wait(15)
brTree = await settle('pop')
ok('右键复制同样落到提示条（菜单收起）', textOf(byClass(brTree, 'dsh-git-oknote')[0]).indexOf('请手动复制分支名：main') >= 0
  && byClass(brTree, 'dsh-git-menu').length === 0)

/* 普通本地分支：两段式删除，第二段才发 -d */
await openBranchCtx('stable')
brItems = buttons(byClass(brTree, 'dsh-git-menu')[0])
ok('普通本地分支的删除项可用', brItems.length === 11 && brItem('删除分支') !== undefined
  && brItem('删除分支').props.disabled !== true)
const armMark = calls.length
brItem('删除分支').props.onClick({ stopPropagation() {} })
await wait(15)
brTree = await settle('pop')
const armItems = buttons(byClass(brTree, 'dsh-git-menu')[0])
ok('第一段只武装：按钮换成「确认删除 stable」，rpc 还没发', armItems.length === 11
  && armItems.find((b) => textOf(b) === '确认删除 stable') !== undefined
  && calls.slice(armMark).every((c) => c.method !== 'git/branch-delete'))
const delMark = calls.length
armItems.find((b) => textOf(b) === '确认删除 stable').props.onClick({ stopPropagation() {} })
await wait(20)
brTree = await settle('pop')
const delCalls = calls.slice(delMark).filter((c) => c.method === 'git/branch-delete')
ok('第二段才发 git/branch-delete（-d，不带 force）', delCalls.length === 1
  && delCalls[0].args.name === 'stable' && delCalls[0].args.force !== true)
ok('删完菜单收起，提示条说了删了哪个', byClass(brTree, 'dsh-git-menu').length === 0
  && textOf(byClass(brTree, 'dsh-git-oknote')[0]).indexOf('已删除分支 stable') >= 0)

/* -d 被拒（not fully merged）才给 -D，-D 自己也要再确认一次 */
host.call = function (method, args) {
  if (method === 'git/branch-delete') {
    calls.push({ method: method, args: args })
    /* git 的原话在 stderr 里（commandDetail 只读 stderr/stdout），-d 的拒绝是这句 */
    if (args.force !== true) return Promise.resolve({ ok: false, stderr: "error: Unable to delete branch 'feature': not fully merged", exitCode: 1 })
    return Promise.resolve({ ok: true, repo: '/tmp/ws', stdout: '', stderr: '', exitCode: 0 })
  }
  if (method === 'git/refs') return Promise.resolve(branchRefs)
  return brSavedCall(method, args)
}
await openBranchCtx('feature')
brItems = buttons(byClass(brTree, 'dsh-git-menu')[0])
brItem('删除分支').props.onClick({ stopPropagation() {} })
await wait(15)
brTree = await settle('pop')
buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === '确认删除 feature').props.onClick({ stopPropagation() {} })
await wait(20)
brTree = await settle('pop')
const forceItems = buttons(byClass(brTree, 'dsh-git-menu')[0])
ok('-d 被拒（not fully merged）：菜单里出现「强制删除（-D）」，错误条说了原因',
  forceItems.length === 11 && forceItems.find((b) => textOf(b) === '强制删除（-D）') !== undefined
  && textOf(byClass(brTree, 'dsh-git-error')[0]).indexOf('还没有合并到别处') >= 0)
forceItems.find((b) => textOf(b) === '强制删除（-D）').props.onClick({ stopPropagation() {} })
await wait(15)
brTree = await settle('pop')
const armForceItems = buttons(byClass(brTree, 'dsh-git-menu')[0])
ok('-D 也要再确认一次（按钮换成「确认强制删除 feature」）', armForceItems.length === 11
  && armForceItems.find((b) => textOf(b) === '确认强制删除 feature') !== undefined)
armForceItems.find((b) => textOf(b) === '确认强制删除 feature').props.onClick({ stopPropagation() {} })
await wait(20)
brTree = await settle('pop')
const forceCalls = calls.filter((c) => c.method === 'git/branch-delete' && c.args.force === true)
ok('第二段发的是 -D（force:true），成功条带「强制 -D」', forceCalls.length === 1
  && forceCalls[0].args.name === 'feature'
  && textOf(byClass(brTree, 'dsh-git-oknote')[0]).indexOf('强制 -D') >= 0
  && byClass(brTree, 'dsh-git-menu').length === 0)
/* 远程段还要 branchRefs 这份 refs（branch-delete 恢复成放行），测完再整体还原 */
host.call = function (method, args) {
  if (method === 'git/refs') return Promise.resolve(branchRefs)
  return brSavedCall(method, args)
}

/* 远程分支行的菜单：签出（检出为本地分支）→ 新建分支… → 更新这个远端 → 分隔线 →
   合并到当前分支 → 合并到当前分支（--no-ff）→ 变基 → 分隔线 → 复制分支名称 →
   分隔线 → 删除远端分支…。八项 + 三条分隔线；本地才有的推送 / 拉取 / 重命名分支… /
   修改跟踪分支… 一项都不在。每个动作发给 rpc 的东西都钉在 calls 上 —— 远端行的名字
   是完整的 origin/ro，合并/变基的 target 与新建分支的起点都要是它，删除远端分支则
   要拆成 remote + branch 两半。 */
fibers.clear()
brTree = await openPanel()
await wait(15)
brTree = await settle('pop')
await openBranchCtx('origin/ro')
const roMenu = byClass(brTree, 'dsh-git-menu')[0]
const roItems = roMenu === undefined ? [] : buttons(roMenu)
const roItem = (label) => roItems.find((b) => textOf(b) === label)
ok('远程分支行八项依序：签出（检出为本地分支）/新建分支…/更新这个远端/合并×2/变基/复制分支名称/删除远端分支…',
  roItems.length === 8
  && roItems.map(textOf).join('|') === '签出（检出为本地分支）|新建分支…|更新这个远端|合并到当前分支|合并到当前分支（--no-ff）|变基|复制分支名称|删除远端分支…')
ok('远程行三条分隔线：更新这个远端之后一条、复制分支名称之前一条、删除远端分支…之前一条',
  byClass(roMenu, 'dsh-git-menu-sep').length === 3)
ok('本地才有的动作一件都不在远端行（推送 / 拉取 / 重命名分支… / 修改跟踪分支…）',
  ['推送', '拉取', '重命名分支…', '修改跟踪分支…'].every((l) => roItem(l) === undefined))
roItem('复制分支名称').props.onClick({ stopPropagation() {} })
await wait(15)
brTree = await settle('pop')
ok('远程行的复制也落提示条', textOf(byClass(brTree, 'dsh-git-oknote')[0]).indexOf('请手动复制分支名：origin/ro') >= 0)

/* a. 新建分支…：起点是行上的完整远程引用名（origin/ro），不是末段 ro —— 提交时
   git/branch-create 的 at 就是它。本地行照旧给本地分支名。 */
console.log('')
console.log('== 远端行的「新建分支…」以 <远端>/<分支> 为起点 ==')
const remoteAtMark = calls.length
await openBranchCtx('origin/ro')
buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === '新建分支…').props.onClick({ stopPropagation() {} })
await wait(15)
brTree = await settle('pop')
const remoteAtPrompt = byClass(brTree, 'dsh-git-prompt')[0]
ok('远端行的「新建分支…」把起点钉成完整远程引用名 origin/ro',
  remoteAtPrompt !== undefined
  && textOf(byClass(remoteAtPrompt, 'dsh-git-hint')[0]) === '新分支名（起点 origin/ro）')
collect(remoteAtPrompt).find((n) => n.type === 'input').props.onChange({ target: { value: 'from-ro' } })
await wait(5)
brTree = await settle('pop')
buttons(byClass(brTree, 'dsh-git-prompt')[0]).find((b) => textOf(b) === '创建').props.onClick({ stopPropagation() {} })
await wait(20)
brTree = await settle('pop')
const remoteCreate = calls.slice(remoteAtMark).filter((c) => c.method === 'git/branch-create')
console.log('  git/branch-create 的参数:', JSON.stringify(remoteCreate.map((c) => c.args)))
ok('提交后 git/branch-create 收到 {name:\'from-ro\', at:\'origin/ro\'}（起点不是 ro、也不是本地名）',
  remoteCreate.length === 1 && remoteCreate[0].args.name === 'from-ro' && remoteCreate[0].args.at === 'origin/ro')
const localAtMark = calls.length
await openBranchCtx('stable')
buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === '新建分支…').props.onClick({ stopPropagation() {} })
await wait(15)
brTree = await settle('pop')
const localAtPrompt = byClass(brTree, 'dsh-git-prompt')[0]
ok('（对照）本地分支行的起点仍是本地分支名 stable',
  localAtPrompt !== undefined
  && textOf(byClass(localAtPrompt, 'dsh-git-hint')[0]) === '新分支名（起点 stable）')
collect(localAtPrompt).find((n) => n.type === 'input').props.onChange({ target: { value: 'from-stable' } })
await wait(5)
brTree = await settle('pop')
buttons(byClass(brTree, 'dsh-git-prompt')[0]).find((b) => textOf(b) === '创建').props.onClick({ stopPropagation() {} })
await wait(20)
brTree = await settle('pop')
const localCreate = calls.slice(localAtMark).filter((c) => c.method === 'git/branch-create')
ok('（对照）本地行提交的是 at:\'stable\'',
  localCreate.length === 1 && localCreate[0].args.at === 'stable' && localCreate[0].args.name === 'from-stable')

/* b. 合并 / --no-ff / 变基：都走 git/sequence，target 是行上的完整名字 origin/ro ——
   git 自己就认得 <远端>/<分支>，客户端不另造一套写法。noFf 只在 --no-ff 那条出现。 */
console.log('')
console.log('== 远端行的合并/变基：git/sequence 的 target 是 origin/ro ==')
const seqArgsRun = async (label) => {
  await openBranchCtx('origin/ro')
  const mark = calls.length
  buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === label).props.onClick({ stopPropagation() {} })
  await wait(20)
  brTree = await settle('pop')
  const one = calls.slice(mark).filter((c) => c.method === 'git/sequence')
  return one.length === 1 ? one[0].args : null
}
const mergeArgs = await seqArgsRun('合并到当前分支')
ok('「合并到当前分支」发 git/sequence：op=merge / action=start / targets=[\'origin/ro\']，且不带 noFf',
  mergeArgs !== null && mergeArgs.op === 'merge' && mergeArgs.action === 'start'
  && JSON.stringify(mergeArgs.targets) === '["origin/ro"]' && mergeArgs.noFf !== true)
const noffArgs = await seqArgsRun('合并到当前分支（--no-ff）')
ok('「合并到当前分支（--no-ff）」同样 op=merge / targets=[\'origin/ro\']，另带 noFf:true',
  noffArgs !== null && noffArgs.op === 'merge' && noffArgs.action === 'start'
  && noffArgs.noFf === true && JSON.stringify(noffArgs.targets) === '["origin/ro"]')
const rebaseArgs = await seqArgsRun('变基')
console.log('  git/sequence 的三次参数:', JSON.stringify([mergeArgs, noffArgs, rebaseArgs]))
ok('远端行的「变基」发 git/sequence：op=rebase / action=start / targets=[\'origin/ro\']（不带 noFf）',
  rebaseArgs !== null && rebaseArgs.op === 'rebase' && rebaseArgs.action === 'start'
  && JSON.stringify(rebaseArgs.targets) === '["origin/ro"]' && rebaseArgs.noFf !== true)

/* c. 更新这个远端：只 fetch 右键这一行的那个远端，不带 --all 的其它变体 */
console.log('')
console.log('== 远端行的「更新这个远端」只抓那一个远端 ==')
await openBranchCtx('origin/ro')
const fetchMark = calls.length
buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === '更新这个远端').props.onClick({ stopPropagation() {} })
await wait(25)
brTree = await settle('pop')
const fetchCalls = calls.slice(fetchMark).filter((c) => c.method === 'git/fetch')
ok('「更新这个远端」发 git/fetch 且带 remote:\'origin\'（既没有 unshallow 也没有 depth）',
  fetchCalls.length === 1 && fetchCalls[0].args.remote === 'origin'
  && fetchCalls[0].args.unshallow === undefined && fetchCalls[0].args.depth === undefined)
/* 同一个动作、另一个远端：远端名来自右键那一行，不是写死的 origin。 */
await openBranchCtx('github/ro')
const ghFetchMark = calls.length
buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === '更新这个远端').props.onClick({ stopPropagation() {} })
await wait(25)
brTree = await settle('pop')
const ghFetchCalls = calls.slice(ghFetchMark).filter((c) => c.method === 'git/fetch')
console.log('  github/ro 的 git/fetch 参数:', JSON.stringify(ghFetchCalls.map((c) => c.args)))
ok('「更新这个远端」对 github/ro 发的是 remote:\'github\'（不是写死的 origin）',
  ghFetchCalls.length === 1 && ghFetchCalls[0].args.remote === 'github'
  && ghFetchCalls[0].args.unshallow === undefined && ghFetchCalls[0].args.depth === undefined)

/* d. 删除远端分支：两段式 —— 第一次点只武装、不发请求，第二次点才发一次
   git/branch-delete-remote，payload 的两半是 remote / branch（分支名不含远端前缀）。
   武装键串把仓库 + 远端 + 分支三件一起写进去。这一格每次开菜单都会被
   openBranchMenu 作废，所以「换一行再右键」永远看不到上一次的武装 —— 跨远端串号
   在界面上不可达，唯一看得见的证据是武装那一刻写进 state 的键（菜单正是拿它渲染
   「确认删除远端 …」）。下面直接读挂载后的 hook state：只拿分支名（或只拿远端名）
   当键的实现写出来的值与这里要求的不等，这两条断言因此会真的失败，而不是恒真。 */
console.log('')
console.log('== 删除远端分支：两段式 + 武装键带仓库/远端/分支 ==')
const armedKeyOf = () => {
  for (const fiber of fibers.values()) {
    for (const value of fiber.hooks) {
      if (typeof value === 'string' && value.indexOf('rdel:') === 0) return value
    }
  }
  return ''
}
await openBranchCtx('origin/ro')
let rdelMark = calls.length
buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === '删除远端分支…').props.onClick({ stopPropagation() {} })
await wait(15)
brTree = await settle('pop')
const armedRemoteItems = buttons(byClass(brTree, 'dsh-git-menu')[0])
ok('第一段只武装：按钮换成「确认删除远端 origin/ro」，rpc 一次都没发',
  armedRemoteItems.length === 8
  && armedRemoteItems.find((b) => textOf(b) === '确认删除远端 origin/ro') !== undefined
  && calls.slice(rdelMark).every((c) => c.method !== 'git/branch-delete-remote'))
const originArmKey = armedKeyOf()
console.log('  武装键（origin/ro）:', JSON.stringify(originArmKey))
/* 键 = rdel: + 仓库 + \\u001f + <远端>/<分支>。单仓库面板里那个仓库半句是空串
   （appliedRepo 为空），所以只钉结构：一个分隔符、末段是完整的 origin/ro。只写
   分支名（...\\u001fro）或只写远端名（...\\u001forigin）都过不了这两句。 */
const armKeyHits = (key, ref) => key.indexOf('rdel:') === 0
  && key.split('\u001f').length === 2
  && key.slice(-(ref.length + 1)) === '\u001f' + ref
ok('武装键是 rdel: + 仓库 + \\u001f + origin/ro（末段是完整引用名，不是只有 ro）',
  armKeyHits(originArmKey, 'origin/ro'))
/* 跨类型不串：此刻的武装只属于远端行 —— 换一个本地分支右键，删除项仍是未武装的
   「删除分支」，整张本地菜单里也没有「确认删除 …」那一款（远端那一套没有漏过来）。 */
await openBranchCtx('stable')
const stableAfterArmItems = buttons(byClass(brTree, 'dsh-git-menu')[0])
ok('远端行武装后右键本地分支 stable：删除项仍是未武装的「删除分支」（跨类型不串）',
  stableAfterArmItems.length === 11
  && stableAfterArmItems.find((b) => textOf(b) === '删除分支') !== undefined
  && stableAfterArmItems.every((b) => textOf(b).indexOf('确认删除') < 0))
/* 同一个分支名、另一个远端：github/ro 单独武装后确认项必须点名 github，键也必须
   与 origin/ro 的不同 —— 键里只写分支名的话这两个键会一模一样。 */
await openBranchCtx('github/ro')
const ghArmMark = calls.length
buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === '删除远端分支…').props.onClick({ stopPropagation() {} })
await wait(15)
brTree = await settle('pop')
const ghItems = buttons(byClass(brTree, 'dsh-git-menu')[0])
ok('github/ro 自己武装后是「确认删除远端 github/ro」，且第一段一次 rpc 都没发',
  ghItems.length === 8
  && ghItems.find((b) => textOf(b) === '确认删除远端 github/ro') !== undefined
  && ghItems.every((b) => textOf(b).indexOf('确认删除远端 origin/') < 0)
  && calls.slice(ghArmMark).every((c) => c.method !== 'git/branch-delete-remote'))
const githubArmKey = armedKeyOf()
console.log('  武装键（github/ro）:', JSON.stringify(githubArmKey))
ok('同名分支、不同远端：github/ro 的武装键末段是 github/ro，且与 origin/ro 的键不同（键里带着远端名）',
  armKeyHits(githubArmKey, 'github/ro')
  && githubArmKey !== originArmKey)
/* github/ro 也走完第二段：rpc 收到的是 remote='github'，不是写死的 origin。 */
rdelMark = calls.length
buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === '确认删除远端 github/ro').props.onClick({ stopPropagation() {} })
await wait(25)
brTree = await settle('pop')
const ghDelCalls = calls.slice(rdelMark).filter((c) => c.method === 'git/branch-delete-remote')
console.log('  github/ro 的 git/branch-delete-remote 参数:', JSON.stringify(ghDelCalls.map((c) => c.args)))
ok('github/ro 第二段发一次 git/branch-delete-remote：remote=\'github\'、branch=\'ro\'',
  ghDelCalls.length === 1 && ghDelCalls[0].args.remote === 'github' && ghDelCalls[0].args.branch === 'ro')
ok('删完 github 的菜单收起，提示条说清删的是 github/ro',
  byClass(brTree, 'dsh-git-menu').length === 0
  && textOf(byClass(brTree, 'dsh-git-oknote')[0]).indexOf('已删除远端分支 github/ro') >= 0)
/* origin/ro 再走一遍同一套两段式（对照：两条远端各自生效）。 */
await openBranchCtx('origin/ro')
rdelMark = calls.length
buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === '删除远端分支…').props.onClick({ stopPropagation() {} })
await wait(15)
brTree = await settle('pop')
buttons(byClass(brTree, 'dsh-git-menu')[0]).find((b) => textOf(b) === '确认删除远端 origin/ro').props.onClick({ stopPropagation() {} })
await wait(25)
brTree = await settle('pop')
const rdelCalls = calls.slice(rdelMark).filter((c) => c.method === 'git/branch-delete-remote')
console.log('  git/branch-delete-remote 的参数:', JSON.stringify(rdelCalls.map((c) => c.args)))
ok('第二段才发一次 git/branch-delete-remote：remote=\'origin\'、branch=\'ro\'（branch 不含远端前缀）',
  rdelCalls.length === 1 && rdelCalls[0].args.remote === 'origin' && rdelCalls[0].args.branch === 'ro')
ok('删完菜单收起，提示条说清删的是远端服务器上那条',
  byClass(brTree, 'dsh-git-menu').length === 0
  && textOf(byClass(brTree, 'dsh-git-oknote')[0]).indexOf('已删除远端分支 origin/ro') >= 0)
host.call = brSavedCall
/* 同样把 t 换回活树（fibers 被这几段重挂过），说明页那一段还接着用 t */
fibers.clear()
t = await openLog()

/* ── 清空按钮还活着，只是搬到了唯一还需要它的地方 ──

   头部那个路径框删掉之后，「一个框 + 里面的 ×」只剩说明页在用：路径没能确定
   的时候才需要人填，填错了要能一键清掉。这一段单独放在最后，因为它会把面板
   换成「路径没定」的说明页，后面的段落不能再借用这棵树。 */
console.log('')
console.log('== 说明页上的框仍然一键清空 ==')
const beforeSetupRead = host.call
host.call = function (method, args) {
  if (method === 'git/panel') {
    calls.push({ method: method, args: args })
    return Promise.resolve({
      ok: false, repo: '', error: 'no-session-repo', reason: 'no-path',
      stderr: '', exitCode: 1, staged: [], unstaged: [], untracked: [], unmerged: [],
    })
  }
  return beforeSetupRead(method, args)
}
/* 标签必须和别的段落一样是 'pop'：harness 把根路径也算进 fiber 的键，
   换个标签等于整棵树重新挂载，框里的草稿就没了。面板已经在读一个正常仓库，
   所以先按一下「重新读取」（它会忽略缓存重读，于是读到下面这个 stub）。 */
const refreshBtn = byClass(t, 'dsh-git-tool').filter((b) => String(b.props.title).indexOf('重新读取仓库') === 0)[0]
refreshBtn.props.onClick()
await wait(15)
const setupTree = await settle('pop')
const setupBox = byClass(setupTree, 'dsh-git-clearable')[0]
console.log('  说明页标题:', textOf(byClass(setupTree, 'dsh-git-setup-h')[0]))
ok('路径没定时用的是可清除的框', setupBox !== undefined && inputs(setupBox).length === 1)
ok('空的时候不显示 ×', byClass(setupBox, 'dsh-git-clear-x').length === 0)
inputs(setupBox)[0].props.onChange({ target: { value: '/tmp/other' } })
await wait(5)
const filledTree = await settle('pop')
const filledX = byClass(byClass(filledTree, 'dsh-git-clearable')[0], 'dsh-git-clear-x')[0]
ok('填了内容就出现 ×', filledX !== undefined)
filledX.props.onClick({ stopPropagation() {} })
await wait(5)
const clearedTree = await settle('pop')
ok('点 × 清空了框', inputs(byClass(clearedTree, 'dsh-git-clearable')[0])[0].props.value === '')
host.call = beforeSetupRead


/* ── 图形：虚线，和画到页外的那条线 ──

   过滤后的图形由 Host 按真实 DAG 排（见 Host 那一半的 layoutVisible）：边连到最近
   的**可见**祖先，中间隔着被筛掉的提交时标成虚线；连不到可见祖先的边，画面要把它
   画到**画出来的最后一行底下**，而不是在圆点下面一行就断（以前就是那样，一整屏
   匹配看过去像一排棒棒糖）。这一节把三件事钉在线的形状上：实线没有 dash、虚线有
   dash、离开这一页的线一直画到底。 */
console.log('')
console.log('== 图形：虚线 = 中间有看不见的提交 ==')
const graphSavedCall = host.call
const dashCommits = [
  { hash: 'd1', subject: 'newest match', author: 'mays', date: '2026-09-16', committedAt: nowSec - 10, refs: [] },
  { hash: 'd2', subject: 'second match', author: 'mays', date: '2026-09-15', committedAt: nowSec - 20, refs: [] },
  { hash: 'd3', subject: 'third match', author: 'mays', date: '2026-09-14', committedAt: nowSec - 30, refs: [] },
  { hash: 'd4', subject: 'fourth match', author: 'mays', date: '2026-09-13', committedAt: nowSec - 40, refs: [] },
]
const dashRows = [
  { lane: 0, edges: [{ hash: 'd2', lane: 0 }] },
  { lane: 0, edges: [{ hash: 'd4', lane: 1, dashed: true }] },
  { lane: 1, edges: [{ hash: 'gone', lane: 1, dashed: true }] },
  { lane: 1, edges: [] },
]
host.call = function (method, args) {
  if (method === 'git/graph') {
    return Promise.resolve({ ok: true, repo: '/tmp/ws', ref: 'main', currentBranch: 'main', commits: dashCommits, rows: dashRows, lanes: 2, hasMore: false })
  }
  return graphSavedCall(method, args)
}
graphCommits = dashCommits
/* 上一节把面板留在了「不是仓库」的说明页上，所以这里重新挂载一次；mock 先装好，
   挂载时那一次读拿到的就是上面这份带 rows 的回答。 */
fibers.clear()
fresh = await openPanel()
await wait(15)
fresh = await settle('pop')
host.call = graphSavedCall

const graphSvg = byClass(fresh, 'dsh-git-graph')[0]
const gpaths = graphSvg === undefined ? [] : graphSvg.props.children.filter((n) => n.type === 'path')
const gcircles = graphSvg === undefined ? [] : graphSvg.props.children.filter((n) => n.type === 'circle')
const dOf = (i) => (gpaths[i] === undefined ? '' : String(gpaths[i].props.d))
ok('四条匹配画四个点', gcircles.length === 4)
ok('三条边画三条线', gpaths.length === 3)
ok('相邻的可见父提交：实线（没有 dash）', gpaths[0] !== undefined && gpaths[0].props.strokeDasharray === undefined)
ok('中间藏着看不见的提交：虚线', gpaths[1] !== undefined && gpaths[1].props.strokeDasharray === '3 3')
ok('虚线的弯从自己的道走到父提交那条道（x 10 → 24）',
  dOf(1).indexOf('M 10 ') === 0 && dOf(1).indexOf('24 ') > 0)
ok('连不到可见祖先的边也是虚线', gpaths[2] !== undefined && gpaths[2].props.strokeDasharray === '3 3')
/* 行高 26：最后一行的圆心在 y=91，行底是 117。老写法会停在 91（自己下面一行）。 */
ok('离开这一页的线一直画到画出来的最后一行底下（y=117，而不是 91）',
  dOf(2).indexOf('M 24 65') === 0 && dOf(2).slice(-4) === ' 117')

/* ── 一个提交都还没有的仓库（刚 init） ──
   `git log <branch>` 在这里必然失败，但历史是空的，不是读不动 —— 宿主现在直接回
   `ok:true, unborn:true, commits:[]`（见 gp34a 那段）。客户端要是把它说成「没有匹配的
   提交」，人就会去清筛选，而屏幕上一个筛选都没开。 */
const unbornSaved = host.call
const unbornPanel = async (graph) => {
  host.call = function (method, args) {
    if (method === 'git/graph') return Promise.resolve(Object.assign({ ok: true, repo: '/tmp/ws', ref: 'main', currentBranch: 'main', rows: [], lanes: 1, hasMore: false }, graph))
    return unbornSaved(method, args)
  }
  fibers.clear()
  fresh = await openPanel()
  await wait(15)
  const tree = await settle('pop')
  host.call = unbornSaved
  return byClass(tree, 'dsh-git-pane').map(textOf).join(' | ')
}
const unbornText = await unbornPanel({ unborn: true, commits: [] })
console.log('  还没有提交时:', JSON.stringify(unbornText))
ok('还没有提交时说的是「这个仓库还没有提交」', unbornText.indexOf('这个仓库还没有提交') >= 0)
ok('不说成「没有匹配的提交」（那会让人去清一个没开的筛选）', unbornText.indexOf('没有匹配') < 0)
/* 负对照：真的是筛选没匹配到时，句子还得是原来那句 */
const filteredText = await unbornPanel({ commits: [] })
console.log('  筛完没匹配时:', JSON.stringify(filteredText))
ok('（对照）筛选没匹配到仍然是「没有匹配的提交」',
  filteredText.indexOf('没有匹配的提交') >= 0 && filteredText.indexOf('还没有提交') < 0)
