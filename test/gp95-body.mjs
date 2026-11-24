/* ── gp95：变更页「勾了未跟踪目录里展开出来的叶子」→ 提交清单（方案 A 的回归钉）──
 *
 * 报的毛病：勾选未跟踪目录展开出来的文件行（`?? .dsh/rules/` 里的
 * `.dsh/rules/飞书.md`），点提交，文件没进提交。根因在两处口径不一致：
 *
 *   · 勾选账本记的是叶子全路径（`.dsh/rules/飞书.md`）；
 *   · 提交清单原来遍历 changes（git status 的条目）找键 —— 而 git 把未跟踪目录折成
 *     **一条**目录条目（`?? .dsh/rules/`），叶子不在 changes 里。于是勾选一条也没认
 *     出来，客户端退化成裸 commit（不带 paths、不带 stageAll），只有索引里原有的
 *     东西进了提交（命令页里能看到那次提交没有 `git add`）。
 *
 * 本套件现在盯十二节（§1~§12，review 两轮逐项补过）：
 *   1. 展开未跟踪目录、勾叶子 → 提交按钮按「勾 1 项」计，git/commit 的 paths 就是
 *      叶子的全路径，不带 stageAll，也不发独立的 git/stage；
 *      1b. 组工具条「添加」对展开出来的叶子同样生效（pickedOf —— 叶子没有 change
 *          条目，得摊成合成条目才喂得动 onSetStaged）；
 *   2. 已暂存 + 叶子混合勾选 → 勾选数 2，但要 add 的只有叶子；paths 里没有已暂存
 *      的路径（它本来就随索引进这次提交）；
 *   3. 多仓库：别的仓库前缀（repoAbs + \u001f）的键不误算进生效仓库 —— 勾了 beta
 *      的目录，alpha 的提交清单里没有它，清账也只清 alpha 兑现的键；
 *      3b. 多仓库：生效仓库（alpha）展开出来的叶子勾选 → commit paths 带叶子全路径；
 *   4. 账本残留（刷新后已经不在 changes 里的路径）被过滤：不进 paths（pathspec
 *      匹配不上会让整次 `git add` 打回），也不进按钮计数；
 *   5. 提交成功清账「只清兑现的」：这次进了 picked 的键清掉，没兑现的叶子勾原样
 *      留着（回到那棵树里框还是 ☑）；
 *   6. 叶子文件消失、目录条目仍在 → 残留叶子键不进 paths（叶子键要用展开清单
 *      props.untrackedFiles[dir] 证明「现在存在」，只按目录前缀放行不够）；
 *   7. 勾整片未跟踪目录的主流程回归：paths 就是 ['notes/'] 这一条目录条目；
 *   8. 目录键 + 叶子键同账 → 组工具条与提交栏共用同一套去重：「勾选 1 项」、
 *      添加只发 ['notes/']；
 *   9. 「添加」叶子后不出现重复行（不再 A 与 ? 两行、两个同名目录节点）——
 *      展开清单剔除已进索引的叶子，整片进索引的目录条目从乐观快照撤下；
 *  10. 勾整片目录 → 添加 → 提交：目录键随它兑现的叶子一起清账；
 *  11. stageAll 兜底：paths 不给、stageAll:true；清账按 delivered，没兑现的残留勾
 *      不误清；
 *  12. 勾已暂存的文件：悬停不再说「先 git add … 0 项」，提交成功后勾选清掉。
 *
 * mock 与 gp91 同一形状：git/panel 按变量 reply / repoReplies 应答，git/untracked
 * 按目录回叶子清单，git/stage 与 git/commit 记录后照常 ok。勾选/提交的落点全部按
 * calls 里的 method+args 断言。 */

let reply = {
  ok: true, repo: '/tmp/ws', branch: 'main', detached: false, upstream: 'origin/main', ahead: 0, behind: 0,
  sequencer: null, staged: [], unstaged: [], untracked: [], unmerged: [],
}
const withWork = function (staged, unstaged, untracked, unmerged) {
  return Object.assign({}, reply, { staged: staged, unstaged: unstaged, untracked: untracked, unmerged: unmerged || [] })
}
const repoStatus = (repo, extra) => Object.assign({
  ok: true, repo: repo, branch: 'main', detached: false, upstream: '', ahead: 0, behind: 0,
  sequencer: null, staged: [], unstaged: [], untracked: [], unmerged: [],
}, extra)
let reposReply = null
let repoReplies = null
/* 路径确认读（confirmStaged）的假答复：某些场景要模拟「git 真把路径 add 进去了」
   之后的状态，否则确认读会用旧快照把乐观补丁盖回去。 */
let confirmReply = null
/* 未跟踪目录 → 展开时读回来的叶子清单（git/untracked 的 mock）。 */
const untrackedListing = {}
const realCall = host.call
const stageCalls = []
const commitCalls = []
host.call = function (method, args) {
  if (method === 'git/panel') {
    calls.push({ method: method, args: args })
    if (confirmReply != null && args != null && Array.isArray(args.paths) && args.paths.length > 0) {
      /* 真 Host 的按路径读是**局部**答复（partial:true + paths）：mergePanelStatus
         只替换它答过的那些条目、其余原样保留。这里必须照这个形状答，否则整份替换会
         把乐观补丁里「清掉展开清单 / 撤掉整片进索引的目录条目」那一段盖过去，测试
         也就钉不住那段修复。 */
      return Promise.resolve(Object.assign({}, confirmReply, { partial: true, paths: args.paths }))
    }
    if (repoReplies != null && args != null && repoReplies[args.repo] !== undefined) {
      return Promise.resolve(repoReplies[args.repo])
    }
    return Promise.resolve(reply)
  }
  if (method === 'git/repos') {
    calls.push({ method: method, args: args })
    return Promise.resolve(reposReply)
  }
  if (method === 'git/untracked') {
    calls.push({ method: method, args: args })
    const dir = args != null ? String(args.dir) : ''
    return Promise.resolve({ ok: true, repo: '/tmp/ws', dir: dir, files: untrackedListing[dir] || [] })
  }
  if (method === 'git/stage') {
    calls.push({ method: method, args: args })
    stageCalls.push(args)
    return Promise.resolve({ ok: true, repo: '/tmp/ws', stdout: '', stderr: '', exitCode: 0 })
  }
  if (method === 'git/commit') {
    calls.push({ method: method, args: args })
    commitCalls.push(args)
    return Promise.resolve({ ok: true, repo: '/tmp/ws', stdout: '', stderr: '', exitCode: 0 })
  }
  return realCall(method, args)
}

const callsSince = (mark, method) => calls.slice(mark).filter((c) => c.method === method)
const toolsOf = (t) => byClass(t, 'dsh-git-ctools')
const commitButton = (t) => byClass(t, 'dsh-git-primary')[0]
const buttonText = (t) => (commitButton(t) === undefined ? '' : textOf(commitButton(t)))
const buttonTitle = (t) => (commitButton(t) === undefined ? '' : String(commitButton(t).props.title))

const clickText = async function (tree, label) {
  const hit = buttons(tree).find((b) => textOf(b).indexOf(label) >= 0)
  if (hit === undefined) throw new Error('点不到「' + label + '」')
  hit.props.onClick()
  await wait(20)
}
/* 按行内文字找一个 trow，取第一只勾选框。叶子行只用文件名（树视图），所以这里
   认的是「文字里有这个标识」而不是全路径相等。 */
const trowByText = function (t, label) {
  return byClass(t, 'dsh-git-trow').find((r) => textOf(r).indexOf(label) >= 0)
}
const boxOf = function (t, label) {
  const row = trowByText(t, label)
  return row === undefined ? undefined : byClass(row, 'dsh-git-cbox')[0]
}
const groupBoxOf = function (t, label) {
  const row = byClass(t, 'dsh-git-cgroup').find((r) => textOf(r).indexOf(label) >= 0)
  return row === undefined ? undefined : byClass(row, 'dsh-git-cbox')[0]
}
const rowsWith = function (t, label) {
  return byClass(t, 'dsh-git-trow').filter((r) => textOf(r).indexOf(label) >= 0)
}
const tickRow = async function (t, label) {
  const box = boxOf(t, label)
  if (box === undefined) throw new Error('勾不到「' + label + '」这一行')
  box.props.onClick({ stopPropagation: function () {} })
  await wait(10)
}
/* 展开未跟踪目录：双击那一行（toggleUntracked），等 git/untracked 的答复落地。 */
const expandDir = async function (t, label, settleFn) {
  const row = trowByText(t, label)
  if (row === undefined || typeof row.props.onDoubleClick !== 'function') throw new Error('展不开「' + label + '」')
  row.props.onDoubleClick()
  await wait(20)
  return await (settleFn === undefined ? settle : settleFn)()
}
/* 干净重挂：fiber 全清，面板从零开始（勾选账也空）。 */
const openChanges = async function () {
  fibers.clear()
  const t = await openPanel()
  await clickText(t, '变更')
  return await settle()
}
/* 提交那一段的公共动作：填信息、点主按钮、等落地。 */
const sendCommit = async function (message, settleFn) {
  const settleTo = settleFn === undefined ? settle : settleFn
  const area = collect(tree).filter((n) => n.type === 'textarea')[0]
  if (area !== undefined) area.props.onChange({ target: { value: message } })
  await wait(5)
  tree = await settleTo()
  const button = commitButton(tree)
  if (button === undefined) throw new Error('提交按钮不在')
  button.props.onClick()
  await wait(10)
  return await settleTo()
}

let tree = null

console.log('')
console.log('=== 1. 展开未跟踪目录、勾叶子 → 提交清单带叶子全路径 ===')
reply = withWork([], [], [{ path: 'notes/', code: '??' }])
untrackedListing['notes/'] = ['notes/leaf-one.md', 'notes/leaf-two.md']
tree = await openChanges()
ok('展开前：未跟踪目录只有一行（叶子还没读回来）', boxOf(tree, 'leaf-one.md') === undefined)
tree = await expandDir(tree, 'notes/')
ok('双击展开后，叶子行出现（读回 git/untracked 的清单）', boxOf(tree, 'leaf-one.md') !== undefined)
await tickRow(tree, 'leaf-one.md')
tree = await settle()
ok('勾叶子后按钮话术按勾选计（提交 勾选1 项；旧口径会显示 0 → 全部暂存并提交）',
  buttonText(tree) === '提交 勾选1 项')
ok('悬停话术说要 add 的项数（先 git add 勾选中尚未暂存的 1 项）',
  buttonTitle(tree).indexOf('先 git add 勾选中尚未暂存的 1 项') >= 0)
let mark = calls.length
commitCalls.length = 0
stageCalls.length = 0
tree = await sendCommit('未跟踪叶子一起提交')
ok('git/commit 的 paths 就是叶子的全路径（不是目录条目、也不是空）',
  commitCalls.length === 1 && JSON.stringify(commitCalls[0].paths) === JSON.stringify(['notes/leaf-one.md']))
ok('不传 stageAll（走的是 paths 分支，工作区别的没被卷进来）',
  commitCalls.length === 1 && commitCalls[0].stageAll === undefined)
ok('没有先发独立的 git/stage（add 由 commit 捎带）',
  stageCalls.length === 0 && callsSince(mark, 'git/stage').length === 0)

console.log('')
console.log('=== 1b. 组工具条「添加」对展开出来的叶子同样生效（pickedOf） ===')
untrackedListing['notes/'] = ['notes/leaf-one.md', 'notes/leaf-two.md']
tree = await openChanges()
tree = await expandDir(tree, 'notes/')
await tickRow(tree, 'leaf-one.md')
tree = await settle()
let bars = toolsOf(tree)
ok('@new 工具条把它算进「已勾选 1 项」（叶子没有 change 条目，旧口径是 0 → 按钮禁用）',
  bars.length === 1 && textOf(bars[0]).indexOf('已勾选 1 项') >= 0
  && buttons(bars[0])[0].props.disabled !== true)
mark = calls.length
stageCalls.length = 0
await clickText(bars[0], '添加')
tree = await settle()
let one = callsSince(mark, 'git/stage')
ok('点「添加」：git/stage 的 paths 就是那片叶子（合成条目喂得动 onSetStaged）',
  one.length === 1 && JSON.stringify(one[0].args.paths) === JSON.stringify(['notes/leaf-one.md']))

console.log('')
console.log('=== 2. 已暂存 + 叶子混合勾选 → paths 只有未暂存的叶子 ===')
reply = withWork([{ path: 'staged.txt', code: 'M ' }], [], [{ path: 'notes/', code: '??' }])
untrackedListing['notes/'] = ['notes/leaf-one.md']
tree = await openChanges()
tree = await expandDir(tree, 'notes/')
await tickRow(tree, 'leaf-one.md')
tree = await settle()
await tickRow(tree, 'staged.txt')
tree = await settle()
ok('勾选数 2（已暂存的文件也占一个框：提交 勾选2 项）', buttonText(tree) === '提交 勾选2 项')
ok('要 add 的只有 1 项（已暂存的不需要 add）',
  buttonTitle(tree).indexOf('先 git add 勾选中尚未暂存的 1 项') >= 0)
commitCalls.length = 0
tree = await sendCommit('只把未暂存的叶子 add 进来')
ok('paths 只有叶子；已暂存的 staged.txt 不在 paths 里（它本来就随索引进这次提交）',
  commitCalls.length === 1
  && JSON.stringify(commitCalls[0].paths) === JSON.stringify(['notes/leaf-one.md']))

console.log('')
console.log('=== 3. 多仓库：别的仓库前缀（repoAbs + \\u001f）不误算进生效仓库 ===')
const alphaStatus = repoStatus('/tmp/ws/alpha', { unstaged: [{ path: 'alpha-mod.txt', code: ' M' }] })
const betaStatus = repoStatus('/tmp/ws/beta', { untracked: [{ path: 'beta-dir/', code: '??' }] })
reply = alphaStatus
reposReply = { ok: true, workspace: '/tmp/ws', repos: ['/tmp/ws/alpha', '/tmp/ws/beta'], manual: [], missing: [] }
repoReplies = { '/tmp/ws/alpha': alphaStatus, '/tmp/ws/beta': betaStatus }
const pop95 = async () => renderUntilStable(makeElement(popover, { sessionId: 's-95' }), 'pop95')
/* 多仓库那一段落在另一个会话（s-95）上：harness 的 settle() 固定渲 s-1，这里要自己
   按 s-95 反复渲到稳定。 */
const settle95 = async () => { let t = null; for (let i = 0; i < 4; i += 1) { t = await pop95(); await wait(10) } return t }
let multi = await pop95()
await wait(20)
multi = await pop95()
await clickText(multi, '变更')
multi = await pop95()
const pickRepo = (t, path) => byClass(t, 'dsh-git-repo-row').find((r) => String(r.props.key) === 'repo:' + path)
pickRepo(multi, '/tmp/ws/alpha').props.onClick({})
await wait(10)
multi = await pop95()
pickRepo(multi, '/tmp/ws/alpha').props.onClick({ ctrlKey: true })
await wait(10)
multi = await pop95()
pickRepo(multi, '/tmp/ws/beta').props.onClick({ ctrlKey: true })
await wait(30)
multi = await settle95()
multi = await settle95()
ok('两个仓库的变更分组都画出来了（两组工具条）', toolsOf(multi).length === 2)
await tickRow(multi, 'alpha-mod.txt')
multi = await settle95()
await tickRow(multi, 'beta-dir/')
multi = await settle95()
ok('beta 的勾（前缀 /tmp/ws/beta\\u001f）不算进生效仓库：按钮只说勾了 1 项',
  buttonText(multi) === '提交 勾选1 项')
ok('因此要 add 的也只有 alpha 那一条', buttonTitle(multi).indexOf('先 git add 勾选中尚未暂存的 1 项') >= 0)
commitCalls.length = 0
tree = multi
tree = await sendCommit('alpha 的提交不带 beta 的勾', settle95)
ok('git/commit 落在 alpha、paths 只有 alpha-mod.txt（beta 的键被跳过）',
  commitCalls.length === 1
  && JSON.stringify(commitCalls[0].paths) === JSON.stringify(['alpha-mod.txt'])
  && (commitCalls[0].repo === undefined || commitCalls[0].repo === '/tmp/ws/alpha'))
multi = await settle95()
ok('清账只清生效仓库兑现的：alpha 那条回 ☐', boxOf(multi, 'alpha-mod.txt') !== undefined && textOf(boxOf(multi, 'alpha-mod.txt')) === '☐')
ok('别的仓库（beta）的勾原样留着：它的提交没有发生',
  boxOf(multi, 'beta-dir/') !== undefined && textOf(boxOf(multi, 'beta-dir/')) === '☑')
repoReplies = null
reposReply = null

console.log('')
console.log('=== 3b. 多仓库：生效仓库展开出来的叶子勾选 → commit paths 带叶子 ===')
const alphaLeaf = repoStatus('/tmp/ws/alpha', {
  unstaged: [{ path: 'alpha-mod.txt', code: ' M' }],
  untracked: [{ path: 'alpha-notes/', code: '??' }],
})
const betaLeaf = repoStatus('/tmp/ws/beta', { untracked: [{ path: 'beta-dir/', code: '??' }] })
reply = alphaLeaf
reposReply = { ok: true, workspace: '/tmp/ws', repos: ['/tmp/ws/alpha', '/tmp/ws/beta'], manual: [], missing: [] }
repoReplies = { '/tmp/ws/alpha': alphaLeaf, '/tmp/ws/beta': betaLeaf }
untrackedListing['alpha-notes/'] = ['alpha-notes/alpha-leaf.md']
const pop96 = async () => renderUntilStable(makeElement(popover, { sessionId: 's-96' }), 'pop96')
const settle96 = async () => { let t = null; for (let i = 0; i < 4; i += 1) { t = await pop96(); await wait(10) } return t }
let leafTree = await pop96()
await wait(20)
leafTree = await pop96()
await clickText(leafTree, '变更')
leafTree = await pop96()
pickRepo(leafTree, '/tmp/ws/alpha').props.onClick({})
await wait(10)
leafTree = await pop96()
pickRepo(leafTree, '/tmp/ws/alpha').props.onClick({ ctrlKey: true })
await wait(10)
leafTree = await pop96()
pickRepo(leafTree, '/tmp/ws/beta').props.onClick({ ctrlKey: true })
await wait(30)
leafTree = await settle96()
leafTree = await settle96()
leafTree = await expandDir(leafTree, 'alpha-notes/', settle96)
await tickRow(leafTree, 'alpha-leaf.md')
leafTree = await settle96()
ok('多仓库里勾生效仓库展开的叶子：按钮只说勾了 1 项', buttonText(leafTree) === '提交 勾选1 项')
ok('悬停说要 add 的 1 项（叶子是生效仓库自己的路径）',
  buttonTitle(leafTree).indexOf('先 git add 勾选中尚未暂存的 1 项') >= 0)
commitCalls.length = 0
tree = leafTree
tree = await sendCommit('alpha 展开出来的叶子随提交走', settle96)
ok('git/commit 的 paths 含 alpha 的叶子全路径（前缀剥对了、展开清单也对上了）',
  commitCalls.length === 1
  && JSON.stringify(commitCalls[0].paths) === JSON.stringify(['alpha-notes/alpha-leaf.md']))
repoReplies = null
reposReply = null

console.log('')
console.log('=== 4. 账本残留（刷新后已不存在的路径）被过滤 ===')
reply = withWork([], [{ path: 'a.txt', code: ' M' }], [{ path: 'notes/', code: '??' }])
untrackedListing['notes/'] = ['notes/leaf-one.md']
tree = await openChanges()
tree = await expandDir(tree, 'notes/')
await tickRow(tree, 'leaf-one.md')
tree = await settle()
await tickRow(tree, 'a.txt')
tree = await settle()
ok('先勾两处：勾选数 2', buttonText(tree) === '提交 勾选2 项')
/* 刷新：notes/ 从 changes 里消失（删掉/被忽略/换了仓库都可能），账本里那条叶子成了残留。 */
reply = withWork([], [{ path: 'a.txt', code: ' M' }], [])
await clickText(tree, '⟳')
tree = await settle()
ok('刷新后残留键不进计数（提交 勾选1 项，只算还在的 a.txt）', buttonText(tree) === '提交 勾选1 项')
ok('悬停话术同一条口径（要 add 的 1 项）',
  buttonTitle(tree).indexOf('先 git add 勾选中尚未暂存的 1 项') >= 0)
commitCalls.length = 0
tree = await sendCommit('残留路径不进 pathspec')
ok('paths 只有 a.txt（残留路径不进 git add，免得一条匹配不上的 pathspec 打回整次提交）',
  commitCalls.length === 1 && JSON.stringify(commitCalls[0].paths) === JSON.stringify(['a.txt']))

console.log('')
console.log('=== 5. 提交成功清账：只清兑现的键 ===')
reply = withWork([], [{ path: 'a.txt', code: ' M' }], [{ path: 'notes/', code: '??' }])
untrackedListing['notes/'] = ['notes/leaf-one.md']
tree = await openChanges()
tree = await expandDir(tree, 'notes/')
await tickRow(tree, 'leaf-one.md')
tree = await settle()
await tickRow(tree, 'a.txt')
tree = await settle()
reply = withWork([], [{ path: 'a.txt', code: ' M' }], [])
await clickText(tree, '⟳')
tree = await settle()
commitCalls.length = 0
tree = await sendCommit('清账只清兑现的')
ok('这次真的提交的 a.txt：勾被清掉（框回 ☐）',
  boxOf(tree, 'a.txt') !== undefined && textOf(boxOf(tree, 'a.txt')) === '☐')
/* 把 notes/ 放回 changes 再看那一行：叶子勾若还在，框就是 ☑ —— 这就是「没兑现的
   勾不跟着消失」。 */
reply = withWork([], [{ path: 'a.txt', code: ' M' }], [{ path: 'notes/', code: '??' }])
await clickText(tree, '⟳')
tree = await settle()
ok('没兑现的叶子勾还留着：notes/ 回来后 leaf-one.md 的框仍是 ☑',
  boxOf(tree, 'leaf-one.md') !== undefined && textOf(boxOf(tree, 'leaf-one.md')) === '☑')

console.log('')
console.log('=== 6. 叶子文件消失、目录条目仍在 → 残留叶子键不进 paths ===')
reply = withWork([], [{ path: 'a.txt', code: ' M' }], [{ path: 'notes/', code: '??' }])
untrackedListing['notes/'] = ['notes/leaf-one.md', 'notes/leaf-old.md']
tree = await openChanges()
tree = await expandDir(tree, 'notes/')
await tickRow(tree, 'leaf-old.md')
tree = await settle()
await tickRow(tree, 'a.txt')
tree = await settle()
ok('先勾两处：勾选数 2', buttonText(tree) === '提交 勾选2 项')
/* 叶子文件没了，目录条目还在（review 的复现：notes/ 仍在 changes 里）。收起再展开
   读回一份新清单，里面已经没有那片叶子 —— 只有前缀放行的话，这里仍会把它算成一项。 */
untrackedListing['notes/'] = ['notes/leaf-one.md']
tree = await expandDir(tree, 'notes/')
tree = await expandDir(tree, 'notes/')
ok('再展开读回的清单里没有 leaf-old（残留键还在账本里，但树上看不见了）',
  boxOf(tree, 'leaf-old.md') === undefined && boxOf(tree, 'a.txt') !== undefined)
ok('残留叶子不进计数（提交 勾选1 项，只算还在的 a.txt）', buttonText(tree) === '提交 勾选1 项')
ok('悬停话术同一条口径（要 add 的 1 项）',
  buttonTitle(tree).indexOf('先 git add 勾选中尚未暂存的 1 项') >= 0)
commitCalls.length = 0
tree = await sendCommit('清单里没有的叶子不进 pathspec')
ok('paths 只有 a.txt（不存在的叶子不进 git add，免得整次提交被打回）',
  commitCalls.length === 1 && JSON.stringify(commitCalls[0].paths) === JSON.stringify(['a.txt']))

console.log('')
console.log('=== 7. 勾整片未跟踪目录 → paths 就是目录条目（主流程回归） ===')
reply = withWork([], [], [{ path: 'notes/', code: '??' }])
untrackedListing['notes/'] = ['notes/leaf-one.md', 'notes/leaf-two.md']
tree = await openChanges()
tree = await expandDir(tree, 'notes/')
await tickRow(tree, 'notes/')
tree = await settle()
ok('勾整片目录：按钮计 1 项（一条目录 = 一条框）', buttonText(tree) === '提交 勾选1 项')
ok('悬停说 1 项（目录的 pathspec 覆盖整片，不数里面的文件）',
  buttonTitle(tree).indexOf('先 git add 勾选中尚未暂存的 1 项') >= 0)
commitCalls.length = 0
tree = await sendCommit('整片目录一起提交')
ok("paths 就是目录条目 ['notes/']（不带尾斜杠就盖不住整片）",
  commitCalls.length === 1 && JSON.stringify(commitCalls[0].paths) === JSON.stringify(['notes/'])
  && commitCalls[0].stageAll === undefined)

console.log('')
console.log('=== 8. 目录键 + 叶子键同账：工具条与提交栏同一套去重 ===')
reply = withWork([], [], [{ path: 'notes/', code: '??' }])
untrackedListing['notes/'] = ['notes/leaf-one.md']
tree = await openChanges()
tree = await expandDir(tree, 'notes/')
await tickRow(tree, 'leaf-one.md')
tree = await settle()
/* 再整组全选：组头把目录路径也记进账，此时账本里目录键与叶子键同时存在。 */
groupBoxOf(tree, '新增的文件').props.onClick({ stopPropagation: function () {} })
tree = await settle()
bars = toolsOf(tree)
ok('工具条只算 1 项（目录盖住叶子，不重复计数）',
  bars.length === 1 && textOf(bars[0]).indexOf('已勾选 1 项') >= 0)
ok('提交栏同口径：提交 勾选1 项', buttonText(tree) === '提交 勾选1 项')
ok('悬停也只说 1 项', buttonTitle(tree).indexOf('先 git add 勾选中尚未暂存的 1 项') >= 0)
mark = calls.length
stageCalls.length = 0
await clickText(bars[0], '添加')
tree = await settle()
one = callsSince(mark, 'git/stage')
ok("「添加」只发目录 pathspec ['notes/']（叶子被目录盖住，不再多一条）",
  one.length === 1 && JSON.stringify(one[0].args.paths) === JSON.stringify(['notes/']))

console.log('')
console.log('=== 9. 添加叶子后不出现重复行（A 与 ? 两行、两个 notes 节点） ===')
reply = withWork([], [], [{ path: 'notes/', code: '??' }])
untrackedListing['notes/'] = ['notes/leaf-one.md']
tree = await openChanges()
tree = await expandDir(tree, 'notes/')
await tickRow(tree, 'leaf-one.md')
tree = await settle()
/* 确认读模拟真 git：这片叶子已进索引（A.），目录不再是未跟踪。 */
confirmReply = repoStatus('/tmp/ws', { staged: [{ path: 'notes/leaf-one.md', code: 'A.' }] })
mark = calls.length
await clickText(toolsOf(tree)[0], '添加')
tree = await settle()
confirmReply = null
ok('同一文件只有一行（不再 A 与 ? 两行）', rowsWith(tree, 'leaf-one.md').length === 1)
ok('整片进索引的目录条目也从快照里撤下（不再有 ?? notes/ 那一行）',
  rowsWith(tree, 'notes/').length === 0)

console.log('')
console.log('=== 10. 勾整片目录 → 添加 → 提交：目录键随兑现的叶子一起清账 ===')
reply = withWork([], [], [{ path: 'notes/', code: '??' }])
untrackedListing['notes/'] = ['notes/leaf-one.md', 'notes/leaf-two.md']
tree = await openChanges()
tree = await expandDir(tree, 'notes/')
await tickRow(tree, 'notes/')
tree = await settle()
confirmReply = repoStatus('/tmp/ws', {
  staged: [{ path: 'notes/leaf-one.md', code: 'A.' }, { path: 'notes/leaf-two.md', code: 'A.' }],
})
await clickText(toolsOf(tree)[0], '添加')
tree = await settle()
confirmReply = null
ok('整片进索引后目录行从树里消失（叶子上位成暂存行）', rowsWith(tree, 'notes/').length === 0)
commitCalls.length = 0
/* 提交前把 mock 的快照换回未跟踪态：提交成功后的整树重读会看到它，正好用来检查
   目录键有没有被清掉。 */
reply = repoStatus('/tmp/ws', { untracked: [{ path: 'notes/', code: '??' }] })
tree = await sendCommit('整片进索引后提交')
ok('目录键已没有可 add 的 pathspec → 裸提交索引（不带 paths / stageAll）',
  commitCalls.length === 1 && commitCalls[0].paths === undefined && commitCalls[0].stageAll === undefined)
ok('目录键随这次提交清账：展开行框回到 ☐（旧口径会残留一个 ☑）',
  boxOf(tree, 'notes/') !== undefined && textOf(boxOf(tree, 'notes/')) === '☐')

console.log('')
console.log('=== 11. stageAll 兜底：清账按 delivered（没有兑现的键不误清） ===')
reply = withWork([], [{ path: 'a.txt', code: ' M' }], [{ path: 'notes/', code: '??' }])
untrackedListing['notes/'] = ['notes/leaf-one.md']
tree = await openChanges()
tree = await expandDir(tree, 'notes/')
await tickRow(tree, 'leaf-one.md')
tree = await settle()
ok('先勾上叶子（提交 勾选1 项）', buttonText(tree) === '提交 勾选1 项')
/* 目录条目也没了：账本里的叶子成了没有任何 changes 条目能证明的残留。 */
reply = withWork([], [{ path: 'a.txt', code: ' M' }], [])
await clickText(tree, '⟳')
tree = await settle()
ok('残留键不进计数：按钮退回「全部暂存并提交」', buttonText(tree).indexOf('全部暂存并提交') === 0)
commitCalls.length = 0
tree = await sendCommit('没有可兑现的勾：全部暂存并提交')
ok('走 stageAll 兜底（paths 不给、stageAll:true）',
  commitCalls.length === 1 && commitCalls[0].stageAll === true && commitCalls[0].paths === undefined)
/* 账本里那条残留键不在这次 stageAll 的兑现范围（change 里没有它、git 也没有这条
   路径），所以它原样留着 —— delivered 口径，而不是一把全清。 */
reply = withWork([], [{ path: 'a.txt', code: ' M' }], [{ path: 'notes/', code: '??' }])
await clickText(tree, '⟳')
tree = await settle()
ok('stageAll 提交后没兑现的勾还在（□ 不是全清）',
  boxOf(tree, 'leaf-one.md') !== undefined && textOf(boxOf(tree, 'leaf-one.md')) === '☑')

console.log('')
console.log('=== 12. 已暂存的勾选：悬停不再说「git add … 0 项」，成功后清账 ===')
reply = withWork([{ path: 's.txt', code: 'M ' }], [], [])
tree = await openChanges()
await tickRow(tree, 's.txt')
tree = await settle()
ok('勾已暂存的文件：勾选数 1', buttonText(tree) === '提交 勾选1 项')
ok('悬停话术不矛盾（不说「先 git add … 0 项」，改说都已在索引里）',
  buttonTitle(tree).indexOf('0 项') < 0 && buttonTitle(tree).indexOf('都已在索引里') >= 0)
commitCalls.length = 0
tree = await sendCommit('只提交索引里已有的')
ok('裸提交索引（paths / stageAll 都不带）',
  commitCalls.length === 1 && commitCalls[0].paths === undefined && commitCalls[0].stageAll === undefined)
ok('已暂存的勾选兑现后清掉（框回 ☐）',
  boxOf(tree, 's.txt') !== undefined && textOf(boxOf(tree, 's.txt')) === '☐')
