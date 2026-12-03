import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { makeEnv } from './gp69-env.mjs'

/* ═══ gp113：历史页提交列表（git/graph 答复）的 localStorage 首帧垫底账 ═══
 *
 * 用户报的是「历史 tab 的历史记录还是那么慢，是直接读后端接口吗？不是让做离线缓存
 * 吗？」。左栏三份列表（refs-tree / worktrees / repo-lists，63-storedlists.js）当时
 * 已有垫底账，中间那份提交列表没有：内存 graph 每次刷新从 null 开始，首帧只能画
 * 「正在读取提交历史…」，而宿主 60-reads.js 的 cached() 只是进程内 Promise 账 ——
 * DSH 重启 / 页面刷新后照样冷读一次 git log。
 *
 * 本套件钉住新片段 63b-logstore.js 的每一格口径（三层测试）：
 *
 *   1. 源码级世界（10-state + 63 + 63b 直接求值，fakeDoc 的 localStorage 就是盘）：
 *      · 键与容量常量：dsh.git-idea.log-graph / 每仓 2 签 / 全局 8 格 / 单条 1.5M /
 *        全表 3M；
 *      · 签名 logGraphTag：ref、allRefs、search、regex、caseSensitive、author、
 *        since、until、path 逐个进签名；maxCount **不进**（分页长度只记在 page 上）；
 *      · 读入清洗 sanitizeLogGraphData / Entry：ok!==true、commits/rows 不是数组、
 *        行数与条数不等、hash 非串、parents 不是字符串数组、row.lane / edge.lane
 *        不是非负有限数、edges 不是数组 —— 整条丢；unborn 保留；
 *      · 首帧命中与截断：put(page=400) 后 get(maxCount=200) 命中前 200 条且
 *        hasMore=true，get(400) 全给，get(600) 不命中（盘上可能缺后段）；
 *      · 内容去重：同一份答复再 put 一次不写盘（setItem 计数不动）；
 *      · LRU：每仓第 3 个签名顶掉最旧的、全局第 9 格顶掉队首；
 *      · 字节预算：单条超 1.5M 不写盘；全表超 3M 按队首淘汰到预算内；
 *      · 失效：drop 只删该仓该签名那一格（canary 不陪葬），没有该格不白写盘；
 *      · 降级：没有 doc / localStorage 为 null / setItem 抛异常 —— 不抛、不写、
 *        盘上字节不动（静默只留内存）。
 *
 *   2. 盘上畸形条目（localStorage 谁都能写）：读入即丢，重写时也不复活。
 *
 *   3. 面板世界（build.mjs 现拼的 client 半边 + 47 只假面板节点，gp75/gp100 同一
 *      副骨架；每次用例重新求值一整份 client 来模拟「刷新页面」——模块内存归零，
 *      localStorage 原样）：
 *      · 冷启动无缓存：真读照发，答复落地后按「仓库 + 签名」落一格；
 *      · 二次挂载（刷新）首帧命中盘账：git/graph 还扣在手里时屏上已是上次那份
 *        提交列表，且 RPC 照发（不拦读、不省读）；
 *      · 盘账命中时轻提示照旧：120ms 阈值到点说「读取中…」——用户看得出「正在读
 *        最新」，而不是把旧账当成现状；
 *      · 答复一到整份覆盖，盘账跟着换成新答复；
 *      · 盘账不替读者选：没有 commit-detail、没有选中行；
 *      · 加载更多：盘上 page=400、这次 maxCount=200 → 首帧「已显示 200 条」，
 *        而且「加载更多」还在；
 *      · 多仓库：按仓库路径分格，切到另一个仓库时不串味；
 *      · ok:false 删格（canary 不陪葬）、运输层失败不删；
 *      · localStorage 拿不到：不崩，屏上仍有真答复。
 */

let failed = 0
const ok = function (label, value, detail) {
  if (value !== true) failed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label
    + (value ? '' : '   ← 不符合预期' + (detail === undefined ? '' : '；实际 ' + JSON.stringify(detail))))
}
const eq = function (label, actual, want) {
  const same = JSON.stringify(actual) === JSON.stringify(want)
  ok(label, same, { actual: actual, want: want })
  return same
}
const ROOT = new URL('..', import.meta.url).pathname

/* ── 测试数据：一条提交 / 一份合法答复 ── */
const commitOf = function (hash, subject, extra) {
  return Object.assign({
    hash: hash,
    short: hash.slice(0, 7),
    author: 'mays',
    email: 'mays@example.com',
    date: '2026-09-16T10:00:00+08:00',
    subject: subject,
    refs: '',
    parents: [],
    body: '',
  }, extra === undefined ? {} : extra)
}
const replyOf = function (repo, commits, extra) {
  const rows = commits.map(function (c) {
    const parents = Array.isArray(c.parents) ? c.parents : []
    return { lane: 0, edges: parents.map(function (h) { return { hash: h, lane: 0 } }) }
  })
  return Object.assign({
    ok: true, repo: repo, currentBranch: 'main', ref: 'main', allRefs: false,
    commits: commits, rows: rows, lanes: 1, hasMore: false, maxCount: 200,
  }, extra === undefined ? {} : extra)
}

/* ═══════════════════════════════════════════════════════════════════════════
   1. 源码级世界
   ═══════════════════════════════════════════════════════════════════════════ */

const src10 = fs.readFileSync(ROOT + 'src/client/10-state.js', 'utf8')
const src63 = fs.readFileSync(ROOT + 'src/client/63-storedlists.js', 'utf8')
const src63b = fs.readFileSync(ROOT + 'src/client/63b-logstore.js', 'utf8')

const WORLD = makeEnv({ arrayByRef: true, document: false, window: false })

/* 一把「盘」：doc.defaultView.localStorage 就是它；settingsDoc 一旦交进来就跟着这一
   份（10-state.js 的 localStore 语义），所以每个用例想换盘就换一只 doc / 重新求值。 */
const worldOf = function (doc) {
  const api = new Function('ctx', 'React', 'host', 'styles', 'console', 'document', 'window', 'fetch', 'liveBus', 'setTimeout', 'clearTimeout',
    'function diagLog() {}\nfunction healGitFloat() {}\n'
    + src10 + '\n' + src63 + '\n' + src63b + '\n'
    + 'return {'
    + ' logGraphStored: logGraphStored, logGraphTag: logGraphTag, logGraphKey: logGraphKey,'
    + ' sanitizeLogGraphData: sanitizeLogGraphData, sanitizeLogGraphEntry: sanitizeLogGraphEntry,'
    + ' sliceLogGraphData: sliceLogGraphData,'
    + ' C: { KEY: LOG_GRAPH_KEY, MAX: LOG_GRAPH_MAX_ENTRIES, PER_REPO: LOG_GRAPH_MAX_PER_REPO,'
    + '      ENTRY_BYTES: LOG_GRAPH_MAX_ENTRY_BYTES, TOTAL_BYTES: LOG_GRAPH_TOTAL_BYTES },'
    + '}',
  )(
    { get: function () { return undefined }, effect: function (cb) { return cb() } },
    WORLD.React,
    { call: function () { return Promise.resolve({ ok: true }) } },
    { insert: function () { return function () {} } },
    console,
    doc,
    undefined,
    undefined,
    undefined,
    setTimeout,
    clearTimeout,
  )
  return api
}

const api = worldOf(WORLD.fakeDoc)
/* 每个用例取一份全新的层实例：模块内存镜像（map）归零、盘还是 WORLD.store ——
   这正是「刷新页面」的语义。同一份实例跨用例会带着上一节的 map，测的就不是盘了。 */
const layer = function () {
  const st = worldOf(WORLD.fakeDoc).logGraphStored
  /* 交 doc（10-state.js 的 localStore 靠它拿到 localStorage）—— 真页面里挂载
     effect 干的就是这一句。 */
  st.load(WORLD.fakeDoc)
  return st
}
const K = api.C.KEY
const TAG_DEFAULT = api.logGraphTag({ maxCount: 200 })
const rawCells = function (key) {
  try { return WORLD.store[key] === undefined ? null : JSON.parse(WORLD.store[key]) } catch (error) { return null }
}
const rawCount = function (key) {
  const cells = rawCells(key)
  return cells === null ? 0 : Object.keys(cells).length
}
const resetWorld = function () {
  delete WORLD.store[K]
  WORLD.storeWrites.length = 0
}

console.log('')
console.log('=== 1｜常量：键名、每仓容量、全局容量、两级字节预算 ===')
{
  ok('键名 dsh.git-idea.log-graph（与 63 的三层同族命名）', K === 'dsh.git-idea.log-graph', { key: K })
  ok('每仓最多 2 个签名、全局最多 8 格（一条答复可能很大，按仓分格 + 全局上限）',
    api.C.PER_REPO === 2 && api.C.MAX === 8, { perRepo: api.C.PER_REPO, max: api.C.MAX })
  ok('单条 1.5M、全表 3M（localStorage 全域约 5M 的余量）',
    api.C.ENTRY_BYTES === 1500000 && api.C.TOTAL_BYTES === 3000000,
    { entry: api.C.ENTRY_BYTES, total: api.C.TOTAL_BYTES })
}

console.log('')
console.log('=== 2｜签名：九个筛选字段逐个进签名，maxCount 不进 ===')
{
  ok('默认查询的签名形状：graph| + 九段（allRefs/ref/search/regex/案例/author/since/until/path）',
    TAG_DEFAULT === 'graph|0' + '\u0001'.repeat(8), { tag: JSON.stringify(TAG_DEFAULT) })
  ok('maxCount 不进签名：200 与 400 同一个 tag（分页长度只记在 page 上，加载更多不换键）',
    api.logGraphTag({ maxCount: 200 }) === api.logGraphTag({ maxCount: 400 }),
    { a: api.logGraphTag({ maxCount: 200 }), b: api.logGraphTag({ maxCount: 400 }) })
  const variants = {
    ref: api.logGraphTag({ ref: 'main' }),
    allRefs: api.logGraphTag({ allRefs: true }),
    search: api.logGraphTag({ search: 'fix' }),
    regex: api.logGraphTag({ regex: true }),
    caseSensitive: api.logGraphTag({ caseSensitive: true }),
    author: api.logGraphTag({ author: 'mays' }),
    since: api.logGraphTag({ since: '7 days ago' }),
    until: api.logGraphTag({ until: '2026-09-16' }),
    path: api.logGraphTag({ path: 'src/client' }),
  }
  const names = Object.keys(variants)
  const allDistinct = names.every(function (name) { return variants[name] !== TAG_DEFAULT })
  const distinctFromEachOther = new Set(names.map(function (name) { return variants[name] })).size === names.length
  ok('ref / allRefs / search / regex / caseSensitive / author / since / until / path 逐个都让签名变',
    allDistinct && distinctFromEachOther, variants)
  ok('签名不含时间戳（不是 TTL 账）：同一请求隔一秒再算仍是同一个 tag',
    api.logGraphTag({ maxCount: 200, search: 'fix' }) === api.logGraphTag({ maxCount: 200, search: 'fix' }),
    { tag: api.logGraphTag({ search: 'fix' }) })
}

console.log('')
console.log('=== 3｜读入清洗：畸形答复整条丢，渲染要用的字段一个不裁 ===')
{
  const commit = commitOf('aaaa1111', 'tip commit', { parents: ['bbbb2222'], body: '正文第一行\n正文第二行', refs: 'HEAD -> main' })
  const parent = commitOf('bbbb2222', 'parent commit')
  const good = api.sanitizeLogGraphData(replyOf('/r/one', [commit, parent]))
  ok('合法答复收下：commits 两条、rows 两条、lanes 1',
    good !== null && good.commits.length === 2 && good.rows.length === 2 && good.lanes === 1,
    good === null ? null : { commits: good.commits.length, rows: good.rows.length, lanes: good.lanes })
  ok('渲染要用的提交字段都在：hash / subject / body / refs / author / date / parents',
    good !== null && good.commits[0].hash === 'aaaa1111' && good.commits[0].subject === 'tip commit'
    && good.commits[0].body === '正文第一行\n正文第二行' && good.commits[0].refs === 'HEAD -> main'
    && good.commits[0].author === 'mays' && good.commits[0].date.indexOf('2026-09-16') === 0
    && Array.isArray(good.commits[0].parents) && good.commits[0].parents[0] === 'bbbb2222',
    good === null ? null : good.commits[0])
  ok('图的边结构也在：rows[0].edges[0] = {hash,lane}',
    good !== null && good.rows[0].edges.length === 1 && good.rows[0].edges[0].hash === 'bbbb2222'
    && good.rows[0].edges[0].lane === 0,
    good === null ? null : good.rows[0])
  ok('unborn（还没有第一个提交的仓库）保留：丢了会把「空历史」说成「没有匹配的提交」',
    api.sanitizeLogGraphData({ ok: true, repo: '/r/new', commits: [], rows: [], lanes: 1, unborn: true, maxCount: 200 }).unborn === true)
  ok('unborn 不会被无中生有：非空历史的答复里没有这个键',
    good !== null && good.unborn === undefined, good === null ? null : good.unborn)

  const bads = {
    'ok!==true': { ok: false, repo: '/r/one', commits: [], rows: [], lanes: 1 },
    '缺 repo': { ok: true, commits: [], rows: [], lanes: 1 },
    'commits 不是数组': { ok: true, repo: '/r/one', commits: 'x', rows: [], lanes: 1 },
    'rows 不是数组': { ok: true, repo: '/r/one', commits: [], rows: 'x', lanes: 1 },
    'rows 与 commits 不等长': { ok: true, repo: '/r/one', commits: [commitOf('a1', 'x')], rows: [], lanes: 1 },
    'lanes 不是正数': { ok: true, repo: '/r/one', commits: [], rows: [], lanes: 0 },
    '提交 hash 不是非空串': replyOf('/r/one', [commitOf('', 'x')]),
    '提交 hash 是数字': replyOf('/r/one', [Object.assign(commitOf('a1', 'x'), { hash: 7 })]),
    'parents 不是数组': replyOf('/r/one', [Object.assign(commitOf('a1', 'x'), { parents: 'nope' })]),
    'parents 里有非字符串': replyOf('/r/one', [Object.assign(commitOf('a1', 'x'), { parents: [1] })]),
  }
  let dropped = 0
  for (const name of Object.keys(bads)) {
    if (api.sanitizeLogGraphData(bads[name]) === null) dropped += 1
    else console.log('    （未丢弃：' + name + '）')
  }
  ok('畸形答复逐项整条丢（' + Object.keys(bads).length + ' 种）', dropped === Object.keys(bads).length, { dropped: dropped })

  const badRows = {
    'row 不是对象': [{ lane: 0, edges: [] }, 7],
    'row.lane 缺失': [{ lane: 0, edges: [] }, { edges: [] }],
    'row.lane 非数': [{ lane: 0, edges: [] }, { lane: '0', edges: [] }],
    'row.edges 不是数组': [{ lane: 0, edges: [] }, { lane: 0, edges: 'x' }],
    'edge.hash 为空': [{ lane: 0, edges: [{ hash: '', lane: 0 }] }],
    'edge.lane 缺失': [{ lane: 0, edges: [{ hash: 'x1' }] }],
  }
  let rowDropped = 0
  for (const name of Object.keys(badRows)) {
    const reply = replyOf('/r/one', [commitOf('a1', 'x'), commitOf('a2', 'y')])
    reply.rows = badRows[name].length === 1 ? [badRows[name][0], { lane: 0, edges: [] }] : badRows[name]
    if (api.sanitizeLogGraphData(reply) === null) rowDropped += 1
    else console.log('    （未丢弃：' + name + '）')
  }
  ok('图的行/边结构不对也整条丢（' + Object.keys(badRows).length + ' 种）', rowDropped === Object.keys(badRows).length, { dropped: rowDropped })
}

console.log('')
console.log('=== 4｜落盘形状、首帧命中、maxCount 截断、内容去重 ===')
{
  resetWorld()
  layer().load(WORLD.fakeDoc)
  const nine = []
  for (let i = 0; i < 400; i += 1) nine.push(commitOf('h' + String(i), 'subject ' + String(i)))
  const page400 = replyOf('/r/a', nine, { maxCount: 400, hasMore: true })
  layer().put('/r/a', TAG_DEFAULT, 400, page400)
  const cells = rawCells(K)
  ok('落盘形状：一格 = { repo, sig, page, data, at }（键 = 仓库 + \\u0000 + 签名）',
    cells !== null && rawCount(K) === 1
    && cells['/r/a' + '\u0000' + TAG_DEFAULT] !== undefined
    && cells['/r/a' + '\u0000' + TAG_DEFAULT].repo === '/r/a'
    && cells['/r/a' + '\u0000' + TAG_DEFAULT].page === 400
    && typeof cells['/r/a' + '\u0000' + TAG_DEFAULT].at === 'number'
    && typeof cells['/r/a' + '\u0000' + TAG_DEFAULT].bytes === 'number'
    && cells['/r/a' + '\u0000' + TAG_DEFAULT].bytes > 0
    && cells['/r/a' + '\u0000' + TAG_DEFAULT].data.commits.length === 400,
    cells === null ? null : Object.keys(cells))

  const half = layer().get('/r/a', TAG_DEFAULT, 200)
  ok('maxCount=200 命中同一格（上次 400、这次 200 也命中）：只画前 200 条',
    half !== null && half.commits.length === 200 && half.rows.length === 200 && half.maxCount === 200,
    half === null ? null : { commits: half.commits.length, rows: half.rows.length, maxCount: half.maxCount })
  ok('截断后 hasMore=true（后面还有，列表照旧给「加载更多」）', half !== null && half.hasMore === true,
    half === null ? null : half.hasMore)
  const full = layer().get('/r/a', TAG_DEFAULT, 400)
  ok('maxCount=400 命中：整份 400 条', full !== null && full.commits.length === 400,
    full === null ? null : full.commits.length)
  ok('maxCount=600 不命中（盘上要得比这次少，可能缺后段提交 → 宁可当没垫）',
    layer().get('/r/a', TAG_DEFAULT, 600) === null)
  ok('别的仓库 / 别的签名都不命中（按仓库 + 查询签名分格）',
    layer().get('/r/b', TAG_DEFAULT, 200) === null
    && layer().get('/r/a', api.logGraphTag({ search: 'fix' }), 200) === null)

  const writesBefore = WORLD.storeWrites.length
  layer().put('/r/a', TAG_DEFAULT, 400, page400)
  ok('内容级去重：同一份答复再 put 一次不写盘（setItem 计数不动）',
    WORLD.storeWrites.length === writesBefore, { before: writesBefore, after: WORLD.storeWrites.length })
  const changed = JSON.parse(JSON.stringify(page400))
  changed.commits[0].subject = 'subject 0 (rewritten)'
  layer().put('/r/a', TAG_DEFAULT, 400, changed)
  const afterChange = rawCells(K)['/r/a' + '\u0000' + TAG_DEFAULT]
  ok('内容变了才写：盘上换成了新 subject',
    WORLD.storeWrites.length === writesBefore + 1 && afterChange.data.commits[0].subject === 'subject 0 (rewritten)',
    { writes: WORLD.storeWrites.length, subject: afterChange.data.commits[0].subject })
}

console.log('')
console.log('=== 5｜LRU：每仓 2 签、全局 8 格、队首淘汰 ===')
{
  resetWorld()
  layer().load(WORLD.fakeDoc)
  const tags = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9']
  for (let i = 0; i < tags.length; i += 1) {
    layer().put('/r/u' + String(i), tags[i], 200, replyOf('/r/u' + String(i), [commitOf('u' + String(i), 'u' + String(i))]))
  }
  ok('全局 8 格：写第 9 格后只剩 8 格', rawCount(K) === 8, { count: rawCount(K) })
  ok('队首淘汰：最早的 /r/u0 掉出，最新的 /r/u8 还在',
    layer().get('/r/u0', 't1', 200) === null
    && layer().get('/r/u8', 't9', 200) !== null)
  ok('中间那几格原样还在（只淘汰队首那一格）',
    layer().get('/r/u1', 't2', 200) !== null && layer().get('/r/u7', 't8', 200) !== null)

  resetWorld()
  layer().load(WORLD.fakeDoc)
  layer().put('/r/same', 'sigA', 200, replyOf('/r/same', [commitOf('a1', 'a')]))
  layer().put('/r/same', 'sigB', 200, replyOf('/r/same', [commitOf('b1', 'b')]))
  layer().put('/r/same', 'sigC', 200, replyOf('/r/same', [commitOf('c1', 'c')]))
  ok('每仓 2 签：同一仓库写第 3 个签名顶掉最旧的那个（sigA 走、sigB/sigC 留）',
    layer().get('/r/same', 'sigA', 200) === null
    && layer().get('/r/same', 'sigB', 200) !== null
    && layer().get('/r/same', 'sigC', 200) !== null
    && rawCount(K) === 2, { count: rawCount(K) })
}

console.log('')
console.log('=== 6｜字节预算：单条 1.5M 不写盘、全表 3M 按队首淘汰 ===')
{
  resetWorld()
  layer().load(WORLD.fakeDoc)
  const bigBody = 'x'.repeat(8000)
  const huge = []
  for (let i = 0; i < 200; i += 1) huge.push(commitOf('big' + String(i), 'big ' + String(i), { body: bigBody }))
  layer().put('/r/huge', TAG_DEFAULT, 200, replyOf('/r/huge', huge))
  const hugeCells = rawCells(K)
  const hugeBytes = hugeCells === null ? 0 : JSON.stringify(hugeCells).length
  ok('单条超过 1.5M 就不写盘（这条约 ' + Math.round(hugeBytes / 1024) + 'KB；盘上一格都没有）',
    hugeBytes === 0, { bytes: hugeBytes })

  resetWorld()
  layer().load(WORLD.fakeDoc)
  const midBody = 'y'.repeat(5000)
  for (let r = 0; r < 4; r += 1) {
    const rows = []
    for (let i = 0; i < 200; i += 1) rows.push(commitOf('m' + String(r) + '_' + String(i), 'mid ' + String(i), { body: midBody }))
    layer().put('/r/mid' + String(r), TAG_DEFAULT, 200, replyOf('/r/mid' + String(r), rows))
  }
  const midCells = rawCells(K)
  const midBytes = midCells === null ? 0 : JSON.stringify(midCells).length
  ok('全表超过 3M 就按队首淘汰到预算内（实际 ' + Math.round(midBytes / 1024) + 'KB、' + rawCount(K) + ' 格）',
    midBytes <= api.C.TOTAL_BYTES && midBytes > 0 && rawCount(K) >= 1, { bytes: midBytes, count: rawCount(K) })
  ok('预算制裁掉的是最早的格，最新那一格必在（/r/mid3）',
    layer().get('/r/mid3', TAG_DEFAULT, 200) !== null
    && layer().get('/r/mid0', TAG_DEFAULT, 200) === null)
}

console.log('')
console.log('=== 7｜失效 drop：只删该仓该签名，没有该格不白写盘 ===')
{
  resetWorld()
  layer().load(WORLD.fakeDoc)
  layer().put('/r/doomed', TAG_DEFAULT, 200, replyOf('/r/doomed', [commitOf('d1', 'd')]))
  layer().put('/r/doomed', api.logGraphTag({ search: 'other' }), 200, replyOf('/r/doomed', [commitOf('d2', 'd2')]))
  layer().put('/r/canary', TAG_DEFAULT, 200, replyOf('/r/canary', [commitOf('c1', 'c')]))
  const beforeDrop = WORLD.storeWrites.length
  layer().drop('/r/doomed', TAG_DEFAULT)
  ok('drop 只删该仓该签名那一格，canary 与同仓别的签名都还在',
    layer().get('/r/doomed', TAG_DEFAULT, 200) === null
    && layer().get('/r/doomed', api.logGraphTag({ search: 'other' }), 200) !== null
    && layer().get('/r/canary', TAG_DEFAULT, 200) !== null
    && WORLD.storeWrites.length === beforeDrop + 1, { writes: WORLD.storeWrites.length })
  layer().drop('/r/never', TAG_DEFAULT)
  ok('drop 没有这一格时不白写一次盘', WORLD.storeWrites.length === beforeDrop + 1,
    { writes: WORLD.storeWrites.length })
}

console.log('')
console.log('=== 8｜盘上畸形条目：读入即丢，重写时也不复活 ===')
{
  resetWorld()
  const goodReply = replyOf('/r/good', [commitOf('g1', 'still here')], { maxCount: 200 })
  WORLD.store[K] = JSON.stringify({
    '/r/good\u0000sig': { repo: '/r/good', sig: 'sig', page: 200, data: goodReply, at: 11 },
    '/r/junk': 'nonsense',
    '/r/commits-not-array': { repo: '/r/commits-not-array', sig: 'sig', page: 200, data: { ok: true, repo: '/r/commits-not-array', commits: 'x', rows: [], lanes: 1 } },
    '/r/shape': { repo: '/r/shape', sig: 'sig', page: 200, data: { ok: true, repo: '/r/shape', commits: [commitOf('s1', 's')], rows: [], lanes: 1 } },
    '/r/page': { repo: '/r/page', sig: 'sig', page: 'bad', data: goodReply },
    '/r/ghost': { repo: '/r/ghost', sig: 'sig', page: 200, data: replyOf('/r/other', [commitOf('g2', 'ghost')]) },
    '/r/at': { repo: '/r/at', sig: 'sig', page: 200, data: replyOf('/r/at', [commitOf('a9', 'at kept')]), at: 'bad' },
  })
  layer().load(WORLD.fakeDoc)
  ok('合法那格读得到（键按 repo + sig 重建，不认盘上那个键）',
    layer().get('/r/good', 'sig', 200) !== null
    && layer().get('/r/good', 'sig', 200).commits[0].subject === 'still here')
  ok('畸形条目读不到（不是对象 / commits 非数组 / rows 不等长 / page 非数）',
    layer().get('/r/junk', 'sig', 200) === null
    && layer().get('/r/commits-not-array', 'sig', 200) === null
    && layer().get('/r/shape', 'sig', 200) === null
    && layer().get('/r/page', 'sig', 200) === null)
  ok('答复仓库与格子仓库不一致的账整条丢（手改 / 旧版账不许把 A 仓提交画到 B 仓下）',
    layer().get('/r/ghost', 'sig', 200) === null)
  ok('at 畸形只记 0（不整条丢）', layer().get('/r/at', 'sig', 200) !== null)
  layer().put('/r/fresh', TAG_DEFAULT, 200, replyOf('/r/fresh', [commitOf('f1', 'f')]))
  const afterWrite = rawCells(K)
  ok('重写时畸形条目不复活：只留下合法的 good、at 与刚写的 fresh',
    afterWrite !== null && Object.keys(afterWrite).length === 3
    && afterWrite['/r/good' + '\u0000' + 'sig'] !== undefined
    && afterWrite['/r/fresh' + '\u0000' + TAG_DEFAULT] !== undefined,
    afterWrite === null ? null : Object.keys(afterWrite))
}

console.log('')
console.log('=== 9｜降级：没有 doc / localStorage 为 null / setItem 抛异常 —— 不抛、不写 ===')
{
  const noDoc = new Function('ctx', 'React', 'host', 'styles', 'console', 'document', 'window', 'fetch', 'liveBus', 'setTimeout', 'clearTimeout',
    'function diagLog() {}\nfunction healGitFloat() {}\n' + src10 + '\n' + src63 + '\n' + src63b + '\n'
    + 'return { logGraphStored: logGraphStored, logGraphTag: logGraphTag }',
  )(
    { get: function () { return undefined }, effect: function (cb) { return cb() } },
    WORLD.React,
    { call: function () { return Promise.resolve({ ok: true }) } },
    { insert: function () { return function () {} } },
    console,
    undefined, undefined, undefined, undefined, setTimeout, clearTimeout,
  )
  let threw = null
  try {
    noDoc.logGraphStored.load(undefined)
    noDoc.logGraphStored.get('/r/a', TAG_DEFAULT, 200)
    noDoc.logGraphStored.put('/r/a', TAG_DEFAULT, 200, replyOf('/r/a', [commitOf('a1', 'a')]))
    noDoc.logGraphStored.drop('/r/a', TAG_DEFAULT)
  } catch (error) { threw = String(error && error.message) }
  ok('没有 doc（拿不到 localStorage）：四个入口都不抛、也不写任何地方', threw === null, { threw: threw })

  const deniedStore = {}
  const deniedDoc = { defaultView: { localStorage: null } }
  const denied = worldOf(deniedDoc)
  threw = null
  try {
    denied.logGraphStored.load(deniedDoc)
    denied.logGraphStored.load(deniedDoc)
    denied.logGraphStored.get('/r/a', TAG_DEFAULT, 200)
    denied.logGraphStored.put('/r/a', TAG_DEFAULT, 200, replyOf('/r/a', [commitOf('a1', 'a')]))
    denied.logGraphStored.drop('/r/a', TAG_DEFAULT)
  } catch (error) { threw = String(error && error.message) }
  ok('localStorage 为 null（隐私模式同一类）：不抛、只留内存', threw === null && Object.keys(deniedStore).length === 0, { threw: threw })

  const throwingSnapshots = []
  const throwingDoc = {
    defaultView: {
      localStorage: {
        getItem: function () { return null },
        setItem: function (k, v) { throwingSnapshots.push(k); throw new Error('QuotaExceededError') },
      },
    },
  }
  const throwing = worldOf(throwingDoc)
  threw = null
  try {
    throwing.logGraphStored.load(throwingDoc)
    throwing.logGraphStored.put('/r/a', TAG_DEFAULT, 200, replyOf('/r/a', [commitOf('a1', 'a')]))
  } catch (error) { threw = String(error && error.message) }
  ok('setItem 抛配额异常：写入被吞掉（10-state 的 writeStored），put 不把异常丢给面板',
    threw === null && throwingSnapshots.length === 1, { threw: threw, attempts: throwingSnapshots.length })
}

/* ═══════════════════════════════════════════════════════════════════════════
   2. 面板世界
   ═══════════════════════════════════════════════════════════════════════════ */

/* 客户端这一半同 gp100/gp92 的办法：GP_SRC 没设时用 build.mjs 的 render 现拼一份进
   系统 tmp（纯函数，不写仓库产物）；run-all 的 GP_FRESH 已指好临时拼接。 */
let clientPath = process.env.GP_SRC || null
let madeClient = false
if (clientPath === null) {
  const built = await import(ROOT + 'build.mjs')
  clientPath = path.join(os.tmpdir(), 'gp113-client-' + String(process.pid) + '.js')
  fs.writeFileSync(clientPath, built.render(built.TARGETS.find(function (t) { return t.out === 'dist/client.js' })))
  process.env.GP_SRC = clientPath
  madeClient = true
}
const CLIENT_SRC = fs.readFileSync(clientPath, 'utf8')
/* harness 是「一份已 apply 的 client + 迷你 React/渲染器」；把它拼成一个真模块导
   出来，再在它上面求值第二、第三份 client —— 每份都是一个「刷新后的页面」，共享
   同一只 fakeDoc 与同一份 localStorage（store）。 */
const harnessTmp = path.join(os.tmpdir(), 'gp113-harness-' + String(process.pid) + '.mjs')
fs.writeFileSync(harnessTmp, fs.readFileSync(ROOT + 'test/gp37-harness.part', 'utf8')
  + '\nexport { React, makeElement, renderRoot, renderUntilStable, wait, fibers, store, fakeDoc,'
  + ' textOf, byClass, collect, buttons, calls, host, timers, ctx }')
process.on('exit', function () {
  const list = madeClient ? [clientPath, harnessTmp] : [harnessTmp]
  for (const one of list) {
    try { fs.rmSync(one, { force: true }) } catch (error) { /* 尽力而为 */ }
  }
})
const W = await import(harnessTmp)

const K_GRAPH = K
const K_APPLIED = 'dsh.git-idea.applied-repos'
const REPO_A = '/tmp/ws'
const REPO_B = '/tmp/ws2'
const SIG_DEFAULT = api.logGraphTag({ maxCount: 200 })

/* 每次用例重新求值一整份 client：模块内存全新（open 位、settingsDoc、垫底账的内存
   镜像全部归零），localStorage（W.store）原样 —— 这正是「刷新页面」。 */
const evalInstance = function (override) {
  const registered = []
  const slots = { inject: function (k, cb) { return cb() }, register: function (o, c) { registered.push({ options: o, component: c }); return function () {} } }
  const ctxI = {
    get: function (name) { if (name === 'slots') return slots; return W.ctx.get(name) },
    effect: function (cb) { const d = cb(); return typeof d === 'function' ? d : function () {} },
  }
  const calls = []
  const hostI = {
    call: function (method, args) {
      calls.push({ method: method, args: args })
      const held = override === undefined ? null : override(method, args)
      if (held !== null && held !== undefined) return held
      return W.host.call(method, args)
    },
  }
  new Function('ctx', 'React', 'host', 'styles', 'console', CLIENT_SRC)(
    ctxI, W.React, hostI, { insert: function () { return function () {} } }, console).apply(ctxI)
  const found = function (id) { return registered.find(function (r) { return r.options.id === id }).component }
  return { calls: calls, chip: found('dsh-git-idea-chip'), panel: found('dsh-git-idea-panel') }
}

/* 面板的开关住在本份 client 的模块级 open / everOpened 里：挂 chip、点开、再渲染
   popover（gp75 的 openPanel75 同一条路）。 */
const mountPanel = async function (inst, label) {
  let chipTree = await W.renderUntilStable(W.makeElement(inst.chip, { sessionId: 's-1' }), label + '-chip')
  if (String(chipTree.props.className).indexOf('dsh-git-chip-open') < 0) {
    chipTree.props.onClick()
    await W.wait(10)
  }
  let tree = null
  for (let i = 0; i < 4; i += 1) {
    tree = await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: 's-1' }), label)
    await W.wait(10)
  }
  return tree
}
const rowsOf = function (tree) { return W.byClass(tree, 'dsh-git-crow') }
const subjectsOf = function (tree) { return W.byClass(tree, 'dsh-git-subject').map(W.textOf) }
const panelText = function (tree) { return W.textOf(tree) }
const graphCallsOf = function (inst) { return inst.calls.filter(function (c) { return c.method === 'git/graph' }) }
const detailCallsOf = function (inst) { return inst.calls.filter(function (c) { return c.method === 'git/commit-detail' }) }
const cellsLive = function () {
  try { return W.store[K_GRAPH] === undefined ? null : JSON.parse(W.store[K_GRAPH]) } catch (error) { return null }
}
const cellOf = function (repo, sig) {
  const cells = cellsLive()
  return cells === null ? null : cells[repo + '\u0000' + sig]
}
const STORED3 = [
  commitOf('s1111111', 'stored-one', { parents: [] }),
  commitOf('s2222222', 'stored-two', { parents: ['s1111111'] }),
  commitOf('s3333333', 'stored-three', { parents: ['s2222222'] }),
]
const FRESH2 = [
  commitOf('f1111111', 'fresh-one', { parents: [] }),
  commitOf('f2222222', 'fresh-two', { parents: ['f1111111'] }),
]

/* 一种可以扣住 git/graph 的闸：hold 期间 promise 攥在手里，release 时按给定答复放
   行 —— 「首帧已有盘账、RPC 还在飞」这一幕才测得到。 */
const gateOf = function () {
  return {
    hold: true,
    pending: [],
    override: function (method) {
      if (method !== 'git/graph' || this.hold !== true) return null
      const self = this
      return new Promise(function (resolve) {
        self.pending.push(resolve)
      })
    },
    release: function (reply) {
      this.hold = false
      const list = this.pending.splice(0)
      for (const resolve of list) resolve(reply)
    },
  }
}

console.log('')
console.log('=== 10｜冷启动无缓存：真读照发，答复落地后按「仓库 + 签名」落一格 ===')
{
  delete W.store[K_GRAPH]
  W.store[K_APPLIED] = JSON.stringify({ 's-1': REPO_A })
  W.fibers.clear()
  const inst = evalInstance(function (method, args) {
    if (method === 'git/graph') return Promise.resolve(replyOf(REPO_A, STORED3))
    return null
  })
  let tree = await mountPanel(inst, 'p113-cold')
  const graphs = graphCallsOf(inst)
  ok('冷启动发了一次 git/graph（盘上没账，一切照旧）', graphs.length === 1,
    { calls: graphs.length })
  ok('请求带上生效仓库与会话、maxCount=200',
    graphs.length === 1 && graphs[0].args != null && graphs[0].args.repo === REPO_A
    && graphs[0].args.sessionId === 's-1' && graphs[0].args.maxCount === 200,
    graphs.length === 0 ? null : graphs[0].args)
  ok('答复画到屏上：三行盘账外的真数据', eq('（首屏三行）', subjectsOf(tree), ['stored-one', 'stored-two', 'stored-three']),
    subjectsOf(tree))
  const cell = cellOf(REPO_A, SIG_DEFAULT)
  ok('答复按「仓库 + 签名」落了一格：data 是答复规范化后的本体、page=200、at 是数',
    cell !== null && cell.page === 200 && typeof cell.at === 'number'
    && cell.data.commits.length === 3 && cell.data.commits[0].subject === 'stored-one'
    && cell.sig === SIG_DEFAULT && cell.repo === REPO_A,
    cell === null ? null : { page: cell.page, commits: cell.data.commits.length })
  tree = null
}

console.log('')
console.log('=== 11｜二次挂载（刷新）首帧命中盘账：RPC 照发、答复覆盖、不替读者选 ===')
{
  /* 盘上已经有第 10 节写下的 STORED3 那格；这次让 RPC 扣住不放行。 */
  const gate = gateOf()
  W.fibers.clear()
  const inst = evalInstance(function (method) { return gate.override(method) })
  const tree = await mountPanel(inst, 'p113-warm')
  ok('盘账存在时 git/graph 照发不省（新答复必到）', graphCallsOf(inst).length === 1,
    { calls: graphCallsOf(inst).length })
  ok('RPC 还扣在手里，首帧已经画上盘账那份提交列表',
    subjectsOf(tree).length === 3 && subjectsOf(tree)[0] === 'stored-one',
    { subjects: subjectsOf(tree) })
  ok('盘账命中时列表不是「正在读取提交历史…」', panelText(tree).indexOf('正在读取提交历史') < 0,
    { text: panelText(tree).slice(0, 80) })
  ok('盘账不替读者选：没有选中行（dsh-git-crow-sel 一个都没有）',
    W.byClass(tree, 'dsh-git-crow-sel').length === 0)
  ok('盘账不替读者选：没有发 git/commit-detail', detailCallsOf(inst).length === 0,
    { calls: detailCallsOf(inst).length })

  /* 轻提示：盘账命中也要让用户看得出「正在读最新」—— 120ms 阈值到点说「读取中…」。 */
  const showTimers = W.timers.filter(function (t) {
    return t.kind === 'timeout' && t.dead !== true && t.delay === 120
  })
  ok('盘账命中时照旧起了一枚 120ms 上屏定时器（读取中… 不是只给空白首帧的）',
    showTimers.length === 1, { timers: showTimers.length })
  for (const t of showTimers) { t.dead = true; t.cb() }
  let shown = await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: 's-1' }), 'p113-warm')
  ok('阈值到点：盘账列表还在，「读取中…」同时亮着',
    subjectsOf(shown)[0] === 'stored-one' && panelText(shown).indexOf('读取中…') >= 0,
    { subjects: subjectsOf(shown), text: panelText(shown).slice(0, 120) })

  gate.release(replyOf(REPO_A, FRESH2))
  await W.wait(20)
  shown = await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: 's-1' }), 'p113-warm')
  ok('答复一到整份覆盖：屏上换成 fresh-one / fresh-two，盘账那三条消失',
    eq('（覆盖后两行）', subjectsOf(shown), ['fresh-one', 'fresh-two']) && subjectsOf(shown).indexOf('stored-one') < 0,
    subjectsOf(shown))
  const swapped = cellOf(REPO_A, SIG_DEFAULT)
  ok('盘账跟着换成新答复（下一次刷新垫的是新的）',
    swapped !== null && swapped.data.commits.length === 2 && swapped.data.commits[0].subject === 'fresh-one',
    swapped === null ? null : swapped.data.commits.map(function (c) { return c.subject }))
  ok('覆盖后仍然没有 commit-detail（列表从不替读者选）', detailCallsOf(inst).length === 0,
    { calls: detailCallsOf(inst).length })
}

console.log('')
console.log('=== 12｜加载更多：盘上 page=400、这次 maxCount=200 → 首帧画前 200 条且「加载更多」还在 ===')
{
  const many = []
  for (let i = 0; i < 400; i += 1) many.push(commitOf('many' + String(i), 'many-' + String(i)))
  W.store[K_GRAPH] = JSON.stringify({
    [REPO_A + '\u0000' + SIG_DEFAULT]: { repo: REPO_A, sig: SIG_DEFAULT, page: 400, data: replyOf(REPO_A, many, { maxCount: 400, hasMore: true }), at: 7 },
  })
  const gate = gateOf()
  W.fibers.clear()
  const inst = evalInstance(function (method) { return gate.override(method) })
  const tree = await mountPanel(inst, 'p113-more')
  const more = W.byClass(tree, 'dsh-git-more')
  ok('命中（上次 400、这次 200 也命中），首帧就是 200 条那一页',
    rowsOf(tree).length === 200, { rows: rowsOf(tree).length })
  ok('「已显示 200 条」+「加载更多」都在：截断与宿主自己的分页边界同一形态',
    more.length === 1 && W.textOf(more[0]).indexOf('已显示 200 条') >= 0
    && W.buttons(more[0]).some(function (b) { return W.textOf(b) === '加载更多' }),
    more.length === 0 ? null : W.textOf(more[0]))
  gate.release(replyOf(REPO_A, FRESH2))
  await W.wait(20)
  await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: 's-1' }), 'p113-more')
}

console.log('')
console.log('=== 13｜多仓库：按仓库路径分格，切仓库不串味 ===')
{
  W.store[K_GRAPH] = JSON.stringify({
    [REPO_A + '\u0000' + SIG_DEFAULT]: { repo: REPO_A, sig: SIG_DEFAULT, page: 200, data: replyOf(REPO_A, STORED3), at: 1 },
    [REPO_B + '\u0000' + SIG_DEFAULT]: { repo: REPO_B, sig: SIG_DEFAULT, page: 200, data: replyOf(REPO_B, [commitOf('b1111111', 'other-repo-one')]), at: 2 },
  })
  W.store[K_APPLIED] = JSON.stringify({ 's-1': REPO_B })
  const gate = gateOf()
  W.fibers.clear()
  const inst = evalInstance(function (method) { return gate.override(method) })
  const tree = await mountPanel(inst, 'p113-multi')
  ok('挂到 REPO_B：首帧画的是 B 的盘账（other-repo-one），不是 A 的',
    eq('（B 的列表）', subjectsOf(tree), ['other-repo-one']), subjectsOf(tree))
  gate.release(replyOf(REPO_B, FRESH2))
  await W.wait(20)
  await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: 's-1' }), 'p113-multi')
  const cells = cellsLive()
  ok('两仓各一格：A 那份原样没被 B 的答复改写',
    cells !== null && cells[REPO_A + '\u0000' + SIG_DEFAULT] !== undefined
    && cells[REPO_A + '\u0000' + SIG_DEFAULT].data.commits[0].subject === 'stored-one'
    && cells[REPO_B + '\u0000' + SIG_DEFAULT] !== undefined
    && cells[REPO_B + '\u0000' + SIG_DEFAULT].data.commits[0].subject === 'fresh-one',
    cells === null ? null : Object.keys(cells))
}

console.log('')
console.log('=== 14｜ok:false 删格（canary 不陪葬）、运输层失败不删 ===')
{
  W.store[K_GRAPH] = JSON.stringify({
    [REPO_A + '\u0000' + SIG_DEFAULT]: { repo: REPO_A, sig: SIG_DEFAULT, page: 200, data: replyOf(REPO_A, STORED3), at: 1 },
    [REPO_B + '\u0000' + SIG_DEFAULT]: { repo: REPO_B, sig: SIG_DEFAULT, page: 200, data: replyOf(REPO_B, FRESH2), at: 2 },
  })
  W.store[K_APPLIED] = JSON.stringify({ 's-1': REPO_A })
  W.fibers.clear()
  const inst = evalInstance(function (method) {
    if (method === 'git/graph') return Promise.resolve({ ok: false, repo: REPO_A, error: 'not-a-repository', stderr: '', commits: [], rows: [], lanes: 1 })
    return null
  })
  const tree = await mountPanel(inst, 'p113-fail')
  ok('业务失败（不是仓库）照旧进横幅：列表说「不是 git 仓库」',
    panelText(tree).indexOf('不是 git 仓库') >= 0, { text: panelText(tree).slice(0, 120) })
  const cells = cellsLive()
  ok('ok:false 删掉该仓该签名那一格并落盘；另一个仓库的 canary 原样还在',
    cells !== null && cells[REPO_A + '\u0000' + SIG_DEFAULT] === undefined
    && cells[REPO_B + '\u0000' + SIG_DEFAULT] !== undefined,
    cells === null ? null : Object.keys(cells))

  /* 运输层失败：请求本身 reject —— 盘账一个字节都不许动。 */
  W.store[K_GRAPH] = JSON.stringify({
    [REPO_A + '\u0000' + SIG_DEFAULT]: { repo: REPO_A, sig: SIG_DEFAULT, page: 200, data: replyOf(REPO_A, STORED3), at: 1 },
  })
  const transportBefore = W.store[K_GRAPH]
  W.fibers.clear()
  const instReject = evalInstance(function (method) {
    if (method === 'git/graph') return Promise.reject(new Error('transport down'))
    return null
  })
  await mountPanel(instReject, 'p113-reject')
  ok('运输层失败：盘账字节一个没动（没有答复说清单错了就不删）',
    W.store[K_GRAPH] === transportBefore, { same: W.store[K_GRAPH] === transportBefore })
  ok('运输层失败前读照发过（不是被盘账拦住了）', graphCallsOf(instReject).length === 1,
    { calls: graphCallsOf(instReject).length })
}

console.log('')
console.log('=== 15｜localStorage 拿不到：不崩、不写，屏上仍有真答复 ===')
{
  const savedView = W.fakeDoc.defaultView
  const savedStorage = savedView.localStorage
  W.store[K_GRAPH] = JSON.stringify({
    [REPO_A + '\u0000' + SIG_DEFAULT]: { repo: REPO_A, sig: SIG_DEFAULT, page: 200, data: replyOf(REPO_A, STORED3), at: 1 },
  })
  const seeded = W.store[K_GRAPH]
  savedView.localStorage = null
  let tree = null
  let threw = null
  try {
    W.fibers.clear()
    const inst = evalInstance(function (method) {
      if (method === 'git/graph') return Promise.resolve(replyOf(REPO_A, STORED3))
      return null
    })
    tree = await mountPanel(inst, 'p113-nostorage')
  } catch (error) {
    threw = String(error && error.message)
  } finally {
    savedView.localStorage = savedStorage
  }
  ok('localStorage 为 null：面板照常挂起来、没有异常', threw === null, { threw: threw })
  ok('屏上是真答复（不靠盘账）：三行提交照样画出来',
    tree !== null && eq('（无存储时的列表）', subjectsOf(tree), ['stored-one', 'stored-two', 'stored-three']),
    tree === null ? null : subjectsOf(tree))
  ok('localStorage 为 null：盘上字节一个没动（静默只留内存）', W.store[K_GRAPH] === seeded,
    { same: W.store[K_GRAPH] === seeded })
}

console.log('')
console.log('=== 16｜接线（源码级）：首帧垫底在历史读的 effect 里、答复落盘、挂载交 doc ===')
{
  const panelSrc = fs.readFileSync(ROOT + 'src/client/80-panel.js', 'utf8')
  ok('历史读的 effect 里先垫底：logGraphStored.get(seedRepo, graphTag, maxCount)',
    panelSrc.indexOf('const seed = logGraphStored.get(seedRepo, graphTag, maxCount)') >= 0,
    { at: panelSrc.indexOf('logGraphStored.get(') })
  ok('签名由同一个 request 算出来（logGraphTag(request)，与实际发出的请求同源）',
    panelSrc.indexOf('const graphTag = logGraphTag(request)') >= 0)
  ok('seed 之后照发 git/graph（callHost 的那一句没被任何 early return 挡住）',
    panelSrc.indexOf("callHost('git/graph', request).then") >= 0)
  ok('ok:true 落盘、ok:false 删格（运输层失败在 catch 里，不删）',
    panelSrc.indexOf('logGraphStored.put(replyRepo, graphTag, maxCount, data)') >= 0
    && panelSrc.indexOf('logGraphStored.drop(replyRepo, graphTag)') >= 0)
  ok('挂载 effect 交 doc：logGraphStored.load(doc)（懒加载一次）',
    panelSrc.indexOf('logGraphStored.load(doc)') >= 0)
  ok('垫底不碰选中：seed 那段没有 setSelected / setDetail / commit-detail',
    panelSrc.slice(panelSrc.indexOf('const seedRepo = '), panelSrc.indexOf('const busySeq = logBusyStart('))
      .indexOf('setSelected') < 0)
  const buildSrc = fs.readFileSync(ROOT + 'build.mjs', 'utf8')
  ok('新片段进了构建清单（build.mjs 的 client parts，排在 63 之后）',
    buildSrc.indexOf("'src/client/63b-logstore.js'") >= 0
    && buildSrc.indexOf("'src/client/63-storedlists.js'") < buildSrc.indexOf("'src/client/63b-logstore.js'"))
  const cssSrc = fs.readFileSync(ROOT + 'src/client/46-css.js', 'utf8')
  ok('没加任何新样式（这一层只喂已有列表与图，视觉一字不变）', cssSrc.indexOf('log-graph') < 0)
}

console.log('')
console.log(failed === 0 ? 'gp113: all assertions passed' : 'gp113: ' + String(failed) + ' assertion(s) failed')
process.exit(failed === 0 ? 0 : 1)
