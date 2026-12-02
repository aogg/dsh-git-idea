/* ── gp108：对话框分支卡里的同步 chip 与顶栏同步组，动画与样式都是同一份 ──
 *
 * 用户原话：「对话框的分支，鼠标移入的浮动弹窗，里面的操作按钮没有动画，参考历史 tab
 * 页面时的顶部按钮组，加上动画，还有样式也同步下，现在样式不一致。」
 *
 * 三节各钉一头（计划 `.dsh/tmp/product/分支弹窗按钮与顶栏同步/计划.md` 第 8 节）：
 *
 *   A. 静态骨相只有一份：`46-css.js` 里 `.dsh-git-tool,.dsh-git-bs-chip` 并列写着
 *      尺寸 / 圆角 / 透明边框 / 悬停只换底色 / 禁用 .4 / 0.15s 过渡 —— 弹窗那半边
 *      不再自带 `border:1px solid …border-l1` 与 22px 定高（那是「两个面孔」的来源）；
 *      `＋ 新建分支` 的虚线、`☆ 收藏` 只留琥珀色字这两条例外照旧。
 *   B. 运行中动画接上：卡片里按下 ⇣ / ↓ / ↑ 中的任一颗，那颗按钮自己带上
 *      `dsh-git-bs-chip-run`（品牌色描边/字色、透明度 1），记号包进
 *      `.dsh-git-spin` 转起来；同排其余几颗不转。跑完就复原。
 *   C. 角标照旧：↓1 / ↑2 那两个数字药丸在运行中也还在（合并规则没把谁吃掉）。
 *
 * 做法：共享运行中账（78-actions.js 的 syncActionRunning）没有对外口子，所以这里走
 * 真路 —— 点卡片里那三颗按钮，宿主 `git/fetch` / `git/pull` / `git/push` 三个答复
 * 挂成可控的 deferred：挂住 = 正在跑，放掉 = 跑完。类名 `dsh-git-bs-chip` 一个字
 * 没改（gp34b 按它取按钮），这里按它取到的那五颗就是同一批按钮。
 */

console.log('')
console.log('== A. 静态：两处骨相写在同一组并列选择器里（46-css.js）==')
const CSS_FILE108 = (function () {
  /* 这条 body 被 glue 进 dist/test/ ⇒ 仓库根是两个 ../；单独跑时（test/）是一个。 */
  const candidates = [
    new URL('../../src/client/46-css.js', import.meta.url),
    new URL('../src/client/46-css.js', import.meta.url),
  ]
  for (const one of candidates) {
    if (fs.existsSync(one.pathname)) return one.pathname
  }
  throw new Error('gp108: 找不到 src/client/46-css.js')
})()
const css108 = fs.readFileSync(CSS_FILE108, 'utf8')
/* 行首的那条规则（不拿并列选择器里的后半截冒充本体） */
const rule108 = (selector) => (css108.match(new RegExp('(?:\\n|^)' + selector + '\\{[^}]*\\}')) || [''])[0]
const shared108 = rule108('\\.dsh-git-tool,\\.dsh-git-bs-chip')
console.log('  并列规则:', shared108)
ok('顶栏与弹窗的骨相写在同一组并列选择器里（.dsh-git-tool,.dsh-git-bs-chip）',
  shared108.length > 0)
ok('这组里同时钉住尺寸与透明边框（24px 高、padding 0 7px、border 1px solid transparent）',
  shared108.indexOf('height:24px') >= 0 && shared108.indexOf('padding:0 7px') >= 0
  && shared108.indexOf('border:1px solid transparent') >= 0)
ok('这组里带 0.15s 过渡（背景色/边框色/字色三项，两个方向都平滑）',
  /transition:background-color \.15s ease,border-color \.15s ease,color \.15s ease/.test(shared108))
const chipBody108 = rule108('\\.dsh-git-bs-chip')
console.log('  弹窗本体:', chipBody108)
ok('弹窗本体不再自带可见边框与 22px 定高（骨相搬到上面那一组，只剩弹窗独有的）',
  chipBody108.indexOf('border:1px solid var(--dsw-alias-border-l1)') < 0
  && chipBody108.indexOf('height:22px') < 0 && chipBody108.indexOf('border:1px solid transparent') < 0)
ok('两边的悬停都只换底色（并列规则里，弹窗那条不再带 border-color 变色）',
  /\.dsh-git-tool:hover:not\(:disabled\),\.dsh-git-bs-chip:hover:not\(:disabled\)\{background:var\(--dsw-alias-interactive-bg-hover\)\}/.test(css108)
  && /\.dsh-git-bs-chip:hover\{/.test(css108) === false)
ok('禁用透明度统一 .4（并列一条，弹窗不再单写 .45）',
  /\.dsh-git-tool:disabled,\.dsh-git-bs-chip:disabled\{opacity:\.4/.test(css108)
  && rule108('\\.dsh-git-bs-chip:disabled') === '')
ok('运行中那条是并列规则（品牌色描边/字色 + 透明度回 1，两条一起改）',
  /\.dsh-git-tool\.dsh-git-tool-run,\.dsh-git-bs-chip\.dsh-git-bs-chip-run\{opacity:1;border-color:var\(--dsw-alias-brand-primary\);color:var\(--dsw-alias-brand-primary\)/.test(css108))
ok('转圈用的 inline-block 也是并列一条（字符才吃得到 transform）',
  /\.dsh-git-tool-run \.dsh-git-spin,\.dsh-git-bs-chip-run \.dsh-git-spin\{display:inline-block\}/.test(css108))
ok('数字角标合并成一条并列规则（顶栏与弹窗同一个画法）',
  /\.dsh-git-tool-badge,\.dsh-git-bs-chip-n\{[^}]*min-width:14px[^}]*height:14px/.test(css108))
ok('＋ 新建分支的虚线描边保留', /\.dsh-git-bs-chip-new\{border-style:dashed\}/.test(css108))
const favOn108 = rule108('\\.dsh-git-bs-fav-on')
ok('☆ 收藏选中态只留琥珀色字（边框色删了，它反正看不见）',
  favOn108.indexOf('color:var(--dsw-alias-state-warn-primary)') >= 0
  && favOn108.indexOf('border-color') < 0)

console.log('')
console.log('== B. 运行中：卡片里按下 ⇣ / ↓ / ↑，只有那一颗转起来 ==')
/* 三个网络答复挂成可控的 deferred：挂住 = 这个动作正在跑（共享账里为 true），
   放掉 = 跑完（账里清掉）。其余读路一律走原来的宿主桩。 */
const held108 = {}
const realCall108 = host.call
host.call = function (method, args) {
  if (method === 'git/fetch' || method === 'git/pull' || method === 'git/push') {
    return new Promise(function (resolve) { held108[method] = resolve })
  }
  return realCall108(method, args)
}
const release108 = function (method) {
  const resolve = held108[method]
  if (typeof resolve !== 'function') throw new Error('gp108: ' + method + ' 没有被挂住')
  held108[method] = null
  resolve({ ok: true, repo: '/tmp/ws', stdout: '', stderr: '', exitCode: 0 })
}
const click108 = () => ({ preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0 })
const chips108 = (t) => byClass(t, 'dsh-git-bs-chip')
const chipOf108 = (t, needle) => chips108(t).find((c) => String(c.props.title).indexOf(needle) >= 0)
const cls108 = (n) => String(n == null ? '' : n.props.className)
const running108 = (t) => chips108(t).filter((c) => cls108(c).split(' ').indexOf('dsh-git-bs-chip-run') >= 0)
const spun108 = (chipNode) => byClass(chipNode, 'dsh-git-spin')
const glyph108 = (chipNode) => byClass(chipNode, 'dsh-git-bs-glyph')[0]
const badge108 = (chipNode) => byClass(chipNode, 'dsh-git-bs-chip-n')[0]
/* 点一颗 chip，等共享账 + 重画都落定 */
async function press108(tree, needle) {
  const target = chipOf108(tree, needle)
  if (target === undefined) throw new Error('gp108: 找不到 chip «' + needle + '»')
  target.props.onClick(click108())
  await wait(20)
  return await settle('pop')
}
async function releaseAll108() {
  await wait(20)
  return await settle('pop')
}

let t108 = await openSwitcher()
ok('弹出那张卡里仍是那五颗按钮（类名 dsh-git-bs-chip 一个字没改）',
  chips108(t108).length === 5 && byClass(t108, 'dsh-git-bs-head-acts').length === 1)
ok('还没跑的时候：一颗都不带 -run、也没有转圈的 span',
  running108(t108).length === 0
  && chips108(t108).every((c) => spun108(c).length === 0))
/* 三个动作的题注与记号都对得上：⇣ 获取 / ↓ 拉取 / ↑ 推送 */
console.log('  记号:', JSON.stringify(chips108(t108).map((c) => textOf(c))))
ok('三颗同步 chip 的记号还是 ⇣ / ↓ / ↑（弹窗与顶栏同一套字符）',
  textOf(chipOf108(t108, '获取远端最新')) === '⇣' && textOf(chipOf108(t108, '拉取当前分支')) === '↓1'
  && textOf(chipOf108(t108, '推送当前分支')) === '↑2')

t108 = await press108(t108, '获取远端最新')
const fetchChip108 = chipOf108(t108, '获取远端最新')
console.log('  按下 ⇣ 之后:', JSON.stringify(cls108(fetchChip108)))
console.log('  chip 文本:', JSON.stringify(textOf(fetchChip108)))
ok('⇣ 正在跑：那一颗的 className 带上 dsh-git-bs-chip-run',
  cls108(fetchChip108).split(' ').indexOf('dsh-git-bs-chip-run') >= 0)
ok('⇣ 正在跑：记号外面包着 .dsh-git-spin（字符才转得起来，与顶栏 tool() 同一画法）',
  spun108(fetchChip108).length === 1 && textOf(spun108(fetchChip108)[0]) === '⇣'
  && glyph108(fetchChip108) !== undefined && textOf(glyph108(fetchChip108)) === '⇣')
ok('⇣ 正在跑：题注说明「（运行中…）」、按钮自身禁用（防重复点击）',
  String(fetchChip108.props.title).indexOf('（运行中…）') >= 0 && fetchChip108.props.disabled === true)
ok('同排的 ↓ 与 ↑ 不带 -run、也不转（只有正在跑的那一颗变）',
  running108(t108).length === 1
  && cls108(chipOf108(t108, '拉取当前分支')).split(' ').indexOf('dsh-git-bs-chip-run') < 0
  && cls108(chipOf108(t108, '推送当前分支')).split(' ').indexOf('dsh-git-bs-chip-run') < 0
  && spun108(chipOf108(t108, '拉取当前分支')).length === 0
  && spun108(chipOf108(t108, '推送当前分支')).length === 0)
ok('新建分支 / 收藏那两颗不参与同步账（永远不带 -run）',
  cls108(chipOf108(t108, '新建分支')).split(' ').indexOf('dsh-git-bs-chip-run') < 0
  && cls108(chipOf108(t108, '收藏')).split(' ').indexOf('dsh-git-bs-chip-run') < 0)

console.log('')
console.log('== C. 跑完复原，↓ 与 ↑ 走的是同一条账 ==')
release108('git/fetch')
t108 = await releaseAll108()
ok('⇣ 跑完：-run 与转圈都撤掉，题注回到常态',
  running108(t108).length === 0
  && chips108(t108).every((c) => spun108(c).length === 0)
  && String(chipOf108(t108, '获取远端最新').props.title).indexOf('（运行中…）') < 0)

t108 = await press108(t108, '拉取当前分支')
const pullChip108 = chipOf108(t108, '拉取当前分支')
ok('↓ 正在跑：同一颗按钮同样的 -run 与转圈（共享账里的 pull）',
  cls108(pullChip108).split(' ').indexOf('dsh-git-bs-chip-run') >= 0
  && spun108(pullChip108).length === 1 && textOf(spun108(pullChip108)[0]) === '↓'
  && running108(t108).length === 1)
ok('↓ 正在跑时角标 ↓1 照常在（数字药丸没被运行中吃掉）',
  badge108(pullChip108) !== undefined && textOf(badge108(pullChip108)) === '1')
release108('git/pull')
t108 = await releaseAll108()

t108 = await press108(t108, '推送当前分支')
const pushChip108 = chipOf108(t108, '推送当前分支')
ok('↑ 正在跑：-run 与转圈、角标 ↑2 一起在',
  cls108(pushChip108).split(' ').indexOf('dsh-git-bs-chip-run') >= 0
  && spun108(pushChip108).length === 1 && textOf(spun108(pushChip108)[0]) === '↑'
  && badge108(pushChip108) !== undefined && textOf(badge108(pushChip108)) === '2'
  && running108(t108).length === 1)
release108('git/push')
t108 = await releaseAll108()

console.log('')
console.log('== D. 角标常态：↓1 / ↑2 各就各位，⇣ 没有角标 ==')
const strip108 = chips108(t108)
ok('⇣ 没有角标（它本来就没有可数的那件事）', badge108(chipOf108(t108, '获取远端最新')) === undefined)
ok('↓ 角标 1、↑ 角标 2（照旧从当前分支与上游的分岔来）',
  textOf(badge108(chipOf108(t108, '拉取当前分支'))) === '1'
  && textOf(badge108(chipOf108(t108, '推送当前分支'))) === '2'
  && byClass(t108, 'dsh-git-bs-chip-n').length === 2)
ok('整条动作区还是五颗，顺序没变（⇣ ↓ ↑ + ☆）',
  strip108.length === 5
  && textOf(strip108[0]).indexOf('⇣') === 0 && textOf(strip108[1]).indexOf('↓') === 0
  && textOf(strip108[2]).indexOf('↑') === 0 && textOf(strip108[3]) === '+'
  && ['☆', '★'].indexOf(textOf(strip108[4])) >= 0)
