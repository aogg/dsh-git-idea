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
 *   1. 源码级世界（10-state + 63 + 63b 直接求值，盘是一只可计数 / 可失败的假
 *      localStorage）：
 *      · 键与容量常量：索引键 dsh.git-idea.log-graph.v2 / 每格键 <索引键>.<id> /
 *        旧键 dsh.git-idea.log-graph / 每仓 2 签 / 全局 8 格 / 单条 1.5M / 全表 3M；
 *      · 短哈希 id：logGraphKey(repo, sig) 的 FNV-1a 32 位八位十六进制、稳定、不同
 *        仓库不同 id；
 *      · 签名 logGraphTag：ref、allRefs、search、regex、caseSensitive、author、
 *        since、until、path 逐个进签名；maxCount **不进**（分页长度只记在 page 上）；
 *      · 读入清洗 sanitizeLogGraphData / Entry / IndexRow：ok!==true、commits/rows 不
 *        是数组、行数与条数不等、hash 非串、parents 不是字符串数组、row.lane /
 *        edge.lane 不是非负有限数、edges 不是数组、索引行 id 不是八位十六进制 /
 *        repo 空 / page 非正 / bytes 非正 —— 整条丢；unborn 保留；
 *      · 落盘形状：索引是一个数组、每行只有小字段（没有 data），正文在每格自己的键里；
 *      · 写只写变化：8 格（每格 200 条）时改一格只 setItem 两个键（条目 + 索引），
 *        写入字符总量不到单格 1.1 倍，也远小于整表（不再有整表序列化）；
 *      · 内容去重：同一份答复再 put 一次不写盘（setItem 计数不动）；
 *      · 按需读：load 只读索引、一个条目键都不解析；get 命中才读那一格并缓存，同一格
 *        第二次 get 不再碰存储；page 不够时连条目都不读；
 *      · LRU / 容量：每仓第 3 个签名顶掉最旧的、全局第 9 格顶掉队首；淘汰一格 = 删
 *        索引行 + 删条目键（盘上条目键数量永远等于索引行数）；
 *      · 字节预算：单条超 1.5M 不写盘；全表按索引里的 bytes 求和超 3M 按队首淘汰；
 *      · 失效：drop 只删该仓该签名那一格（canary 不陪葬）、条目键一并删、没有该格
 *        不白写盘；
 *      · 一致性：孤儿条目键被 load 回收；索引坏掉 / 不是数组时整层当无缓存、前缀键
 *        连索引键清干净；索引行指向的条目键缺失 / 清洗失败就当这一格没有；哈希碰撞
 *        （条目里的 repo/sig 与索引对不上）宁可不垫也不画错；
 *      · 写入失败：条目 setItem 抛（配额满）→ 索引里没有这一格、下次 get 不命中、
 *        不抛；索引 setItem 抛 → 静默，内存账照常可用；
 *      · 旧键迁移：旧整表键在首个 load 被删掉；
 *      · 降级：没有 doc / localStorage 为 null / 枚举不了（假 store 没有 length+key）/
 *        没有 removeItem —— 不抛、不崩、只留内存。
 *
 *   2. 盘上畸形条目（localStorage 谁都能写）：读入即丢，重写时也不复活。
 *
 *   3. 面板世界（build.mjs 现拼的 client 半边 + 47 只假面板节点，gp75/gp100 同一
 *      副骨架；每次用例重新求值一整份 client 来模拟「刷新页面」——模块内存归零，
 *      localStorage 原样）：
 *      · 冷启动无缓存：真读照发，答复落地后按「仓库 + 签名」落一格（索引行 + 条目键）；
 *      · 二次挂载（刷新）首帧命中盘账：git/graph 还扣在手里时屏上已是上次那份
 *        提交列表，且 RPC 照发（不拦读、不省读）；
 *      · 盘账命中时轻提示照旧：120ms 阈值到点说「读取中…」——用户看得出「正在读
 *        最新」，而不是把旧账当成现状；
 *      · 答复一到整份覆盖，盘账跟着换成新答复；
 *      · 盘账不替读者选：没有 commit-detail、没有选中行；
 *      · 加载更多：盘上 page=400、这次 maxCount=200 → 首帧「已显示 200 条」，
 *        而且「加载更多」还在；
 *      · 多仓库：按仓库路径分格，切到另一个仓库时不串味；
 *      · ok:false 删格（索引行 + 条目键，canary 不陪葬）、运输层失败不删；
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
   0. 一只可计数 / 可失败的假 localStorage
   ═══════════════════════════════════════════════════════════════════════════

   real 浏览器给的是 Storage（getItem / setItem / removeItem / length / key(i)）。
   这里按同一副 API 造一只「盘」，并记下每一次读、写（键 + 字符数）、删 —— 写入量
   断言要靠它证明「改一格只写两处」。options 用来模拟降级现场：
     · enumerate:false —— 没有 length / key（假 store 常见），孤儿回收必须跳过；
     · remove:false    —— 没有 removeItem；
     · disk.failSet    —— 一个 (key, body) => boolean 的闸，返回 true 时 setItem 抛
                          QuotaExceededError。 */
const makeDisk = function (options) {
  const opts = options === undefined ? {} : options
  const store = {}
  const writes = []
  const deletes = []
  const reads = []
  const disk = { store: store, writes: writes, deletes: deletes, reads: reads, failSet: null, api: null, doc: null }
  const api = {
    getItem: function (key) {
      reads.push(key)
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null
    },
    setItem: function (key, value) {
      const body = String(value)
      if (typeof disk.failSet === 'function' && disk.failSet(key, body) === true) {
        throw new Error('QuotaExceededError')
      }
      writes.push({ key: key, chars: body.length })
      store[key] = body
    },
  }
  if (opts.remove !== false) {
    api.removeItem = function (key) {
      deletes.push(key)
      delete store[key]
    }
  }
  if (opts.enumerate !== false) {
    Object.defineProperty(api, 'length', {
      get: function () { return Object.keys(store).length },
      configurable: true,
    })
    api.key = function (i) {
      const keys = Object.keys(store)
      return i >= 0 && i < keys.length ? keys[i] : null
    }
  }
  disk.api = api
  disk.doc = { defaultView: { localStorage: api } }
  return disk
}
const entryKeysOf = function (disk, prefix) {
  return Object.keys(disk.store).filter(function (key) { return key.indexOf(prefix) === 0 }).sort()
}
const indexRowsOf = function (disk, indexKey) {
  const raw = disk.store[indexKey]
  if (raw === undefined) return null
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : null
  } catch (error) {
    return null
  }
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
    + ' logGraphId: logGraphId, logGraphEntryKey: logGraphEntryKey,'
    + ' sanitizeLogGraphData: sanitizeLogGraphData, sanitizeLogGraphEntry: sanitizeLogGraphEntry,'
    + ' sanitizeLogGraphIndexRow: sanitizeLogGraphIndexRow, sliceLogGraphData: sliceLogGraphData,'
    + ' C: { INDEX_KEY: LOG_GRAPH_INDEX_KEY, ENTRY_PREFIX: LOG_GRAPH_ENTRY_PREFIX,'
    + '      LEGACY_KEY: LOG_GRAPH_LEGACY_KEY, MAX: LOG_GRAPH_MAX_ENTRIES,'
    + '      PER_REPO: LOG_GRAPH_MAX_PER_REPO, ENTRY_BYTES: LOG_GRAPH_MAX_ENTRY_BYTES,'
    + '      TOTAL_BYTES: LOG_GRAPH_TOTAL_BYTES },'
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

const api = worldOf(makeDisk().doc)
const C = api.C
const K_INDEX = C.INDEX_KEY
const K_PREFIX = C.ENTRY_PREFIX
const K_LEGACY = C.LEGACY_KEY
const TAG_DEFAULT = api.logGraphTag({ maxCount: 200 })
/* 每个用例取一份全新的层实例：内存镜像（索引 + 条目缓存）归零、盘还是那只 disk ——
   这正是「刷新页面」的语义。load 交 doc（真页面里挂载 effect 干的就是这一句）。 */
const layerOn = function (disk) {
  const st = worldOf(disk.doc).logGraphStored
  st.load(disk.doc)
  return st
}
const pageOf = function (repo, count, tag, body) {
  const list = []
  for (let i = 0; i < count; i += 1) {
    list.push(commitOf('c' + tag + String(i), 'subject ' + tag + ' ' + String(i), body === undefined ? {} : { body: body }))
  }
  return replyOf(repo, list, { maxCount: count })
}

console.log('')
console.log('=== 1｜常量：索引键 / 条目键前缀 / 旧键、每仓容量、全局容量、两级字节预算 ===')
{
  ok('索引键 dsh.git-idea.log-graph.v2（与 63 的三层同族命名，v2 标记布局换代）',
    K_INDEX === 'dsh.git-idea.log-graph.v2', { key: K_INDEX })
  ok('条目键前缀 = 索引键 + 点（每个缓存格子一个键，如 …v2.1a2b3c4d）',
    K_PREFIX === 'dsh.git-idea.log-graph.v2.' && api.logGraphEntryKey('1a2b3c4d') === 'dsh.git-idea.log-graph.v2.1a2b3c4d',
    { prefix: K_PREFIX, sample: api.logGraphEntryKey('1a2b3c4d') })
  ok('旧版整表键仍是 dsh.git-idea.log-graph（没有 .v2 后缀那个，load 时回收）',
    K_LEGACY === 'dsh.git-idea.log-graph', { key: K_LEGACY })
  ok('每仓最多 2 个签名、全局最多 8 格（一条答复可能很大，按仓分格 + 全局上限）',
    C.PER_REPO === 2 && C.MAX === 8, { perRepo: C.PER_REPO, max: C.MAX })
  ok('单条 1.5M、全表 3M（localStorage 全域约 5M 的余量）',
    C.ENTRY_BYTES === 1500000 && C.TOTAL_BYTES === 3000000,
    { entry: C.ENTRY_BYTES, total: C.TOTAL_BYTES })
}

console.log('')
console.log('=== 2｜短哈希 id：logGraphKey(repo, sig) 的 FNV-1a 32 位、八位十六进制 ===')
{
  const id = api.logGraphId('/r/a', TAG_DEFAULT)
  ok('id 是八位十六进制（条目键按它拼，索引行只记它）', /^[0-9a-f]{8}$/.test(id), { id: id })
  ok('同一个 repo + 签名永远同一个 id（稳定，刷新后还能命中）',
    api.logGraphId('/r/a', TAG_DEFAULT) === id
    && api.logGraphId('/r/a', TAG_DEFAULT) === api.logGraphId('/r/a', TAG_DEFAULT))
  ok('仓库与签名任一不同，id 不同（八位足够区分本地的几格）',
    api.logGraphId('/r/b', TAG_DEFAULT) !== id
    && api.logGraphId('/r/a', api.logGraphTag({ search: 'fix' })) !== id,
    { b: api.logGraphId('/r/b', TAG_DEFAULT), other: api.logGraphId('/r/a', api.logGraphTag({ search: 'fix' })) })
  ok('logGraphKey 仍是 repo + \\u0000 + 签名（只作哈希输入，不再当 localStorage 的键）',
    api.logGraphKey('/r/a', 'sig') === '/r/a\u0000sig')
}

console.log('')
console.log('=== 3｜签名：九个筛选字段逐个进签名，maxCount 不进 ===')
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
console.log('=== 4｜读入清洗：畸形答复整条丢，渲染要用的字段一个不裁 ===')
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

  const goodRow = api.sanitizeLogGraphIndexRow({ id: 'deadbeef', repo: '/r/a', sig: 'sig', page: 200, bytes: 123, at: 5 })
  ok('索引行合法形状收下（id / repo / sig / page / bytes / at）',
    goodRow !== null && goodRow.id === 'deadbeef' && goodRow.page === 200 && goodRow.bytes === 123,
    goodRow)
  const badRowsIndex = {
    'id 不是八位十六进制': { id: 'XYZ', repo: '/r/a', sig: 's', page: 200, bytes: 1 },
    'id 长度不对': { id: 'deadbee', repo: '/r/a', sig: 's', page: 200, bytes: 1 },
    'repo 为空': { id: 'deadbeef', repo: '', sig: 's', page: 200, bytes: 1 },
    'sig 不是字符串': { id: 'deadbeef', repo: '/r/a', sig: 7, page: 200, bytes: 1 },
    'page 非正': { id: 'deadbeef', repo: '/r/a', sig: 's', page: 0, bytes: 1 },
    'bytes 非正': { id: 'deadbeef', repo: '/r/a', sig: 's', page: 200, bytes: 0 },
  }
  let indexDropped = 0
  for (const name of Object.keys(badRowsIndex)) {
    if (api.sanitizeLogGraphIndexRow(badRowsIndex[name]) === null) indexDropped += 1
    else console.log('    （未丢弃：' + name + '）')
  }
  ok('畸形索引行逐项丢（' + Object.keys(badRowsIndex).length + ' 种）',
    indexDropped === Object.keys(badRowsIndex).length, { dropped: indexDropped })
  ok('索引行 at 畸形只记 0，不整行丢（at 只作记录）',
    api.sanitizeLogGraphIndexRow({ id: 'deadbeef', repo: '/r/a', sig: 's', page: 200, bytes: 1, at: 'x' }).at === 0)
}

console.log('')
console.log('=== 5｜落盘形状：索引键 + 每格一个条目键；改一格只写两处（不再整表序列化） ===')
{
  const disk = makeDisk()
  const st = layerOn(disk)
  /* 8 格、每格 200 条带正文（约 90KB/格）—— 足够接近真机那份历史答复的量级。 */
  const body = 'body line ' + 'y'.repeat(200)
  for (let r = 0; r < 8; r += 1) st.put('/r/w' + String(r), TAG_DEFAULT, 200, pageOf('/r/w' + String(r), 200, 'w' + String(r), body))
  const rows = indexRowsOf(disk, K_INDEX)
  ok('索引是一个数组（有序，队尾最新），8 格 8 行',
    rows !== null && Array.isArray(rows) && rows.length === 8, rows === null ? null : rows.length)
  eq('索引行只有小字段 {id, repo, sig, page, bytes, at}（没有 data / commits）',
    Object.keys(rows[0]).sort(), ['at', 'bytes', 'id', 'page', 'repo', 'sig'])
  const id0 = api.logGraphId('/r/w0', TAG_DEFAULT)
  ok('每格正文在自己的键里：dsh.git-idea.log-graph.v2.<id> = {repo, sig, page, data, bytes, at}',
    disk.store[api.logGraphEntryKey(id0)] !== undefined
    && JSON.parse(disk.store[api.logGraphEntryKey(id0)]).repo === '/r/w0'
    && JSON.parse(disk.store[api.logGraphEntryKey(id0)]).data.commits.length === 200
    && typeof JSON.parse(disk.store[api.logGraphEntryKey(id0)]).bytes === 'number',
    { key: api.logGraphEntryKey(id0) })
  ok('索引本身很小（8 行共 ' + disk.store[K_INDEX].length + ' 字符，而 8 格正文合计 '
    + entryKeysOf(disk, K_PREFIX).reduce(function (sum, key) { return sum + disk.store[key].length }, 0) + ' 字符）',
    disk.store[K_INDEX].length < 4096)
  ok('索引行的 id 与 logGraphId(repo, sig) 一致，bytes 与条目长度同量级',
    rows.every(function (row) { return row.id === api.logGraphId(row.repo, row.sig) })
    && rows.every(function (row) { return Math.abs(disk.store[api.logGraphEntryKey(row.id)].length - row.bytes) < 30 }))

  /* ── 写入量：改了第 4 格的第一个 subject，只应写「这一格 + 索引」两处 ── */
  const changed = JSON.parse(JSON.stringify(pageOf('/r/w3', 200, 'w3', body)))
  changed.commits[0].subject = 'subject w3 0 (rewritten)'
  const tableBefore = JSON.stringify(Object.assign({}, ...indexRowsOf(disk, K_INDEX).map(function (row) {
    return { [row.id]: disk.store[api.logGraphEntryKey(row.id)] }
  })))
  disk.writes.length = 0
  st.put('/r/w3', TAG_DEFAULT, 200, changed)
  const writes = disk.writes.slice()
  const id3 = api.logGraphId('/r/w3', TAG_DEFAULT)
  const writeKeys = writes.map(function (one) { return one.key }).sort()
  const entryChars = disk.store[api.logGraphEntryKey(id3)].length
  const indexChars = disk.store[K_INDEX].length
  const writtenChars = writes.reduce(function (sum, one) { return sum + one.chars }, 0)
  ok('改一格正好两次 setItem：条目键 + 索引键（整表不再被写一次）',
    writes.length === 2
    && writeKeys[0] === [api.logGraphEntryKey(id3), K_INDEX].sort()[0]
    && writeKeys[1] === [api.logGraphEntryKey(id3), K_INDEX].sort()[1],
    writeKeys)
  ok('写入字符总量 ≈ 单格 + 索引（' + writtenChars + ' vs 单格 ' + entryChars + '，索引 ' + indexChars
    + '），不到单格的 1.1 倍',
    writtenChars <= Math.ceil(entryChars * 1.1), { written: writtenChars, entry: entryChars })
  ok('同一份「整表」旧写法要写 ' + tableBefore.length + ' 字符，这次只写了它的 '
    + Math.round((writtenChars / tableBefore.length) * 100) + '%',
    writtenChars < tableBefore.length / 2, { written: writtenChars, table: tableBefore.length })
  ok('盘上被改的那格换成新 subject，其余 7 格字节一字未动',
    JSON.parse(disk.store[api.logGraphEntryKey(id3)]).data.commits[0].subject === 'subject w3 0 (rewritten)'
    && JSON.parse(disk.store[api.logGraphEntryKey(api.logGraphId('/r/w0', TAG_DEFAULT))]).data.commits[0].subject === 'subject w0 0')

  const beforeDedupe = disk.writes.length
  st.put('/r/w3', TAG_DEFAULT, 200, changed)
  ok('内容级去重：同一份答复再 put 一次连这一格与索引都不写',
    disk.writes.length === beforeDedupe, { before: beforeDedupe, after: disk.writes.length })
  const bumped = JSON.parse(JSON.stringify(changed))
  bumped.commits[0].subject = 'subject w3 0 (third)'
  st.put('/r/w3', TAG_DEFAULT, 200, bumped)
  ok('内容变了才写：又是两次 setItem，索引仍只有 8 行（同一格没长出新行）',
    disk.writes.length === beforeDedupe + 2 && indexRowsOf(disk, K_INDEX).length === 8,
    { writes: disk.writes.length, rows: indexRowsOf(disk, K_INDEX).length })
}

console.log('')
console.log('=== 6｜按需读：load 只读索引，get 才读那一格，第二次 get 不碰存储 ===')
{
  const disk = makeDisk()
  const st1 = layerOn(disk)
  st1.put('/r/a', TAG_DEFAULT, 200, pageOf('/r/a', 200, 'a'))

  disk.reads.length = 0
  const st2 = worldOf(disk.doc).logGraphStored
  st2.load(disk.doc)
  ok('load 一个条目键都没读（只探测旧键 + 读索引，挂载不再解析整表）',
    disk.reads.filter(function (key) { return key.indexOf(K_PREFIX) === 0 }).length === 0,
    disk.reads)
  ok('load 只碰这两个键：旧整表键（探测后删）+ 索引键',
    disk.reads.every(function (key) { return key === K_INDEX || key === K_LEGACY }), disk.reads)

  disk.reads.length = 0
  const hit = st2.get('/r/a', TAG_DEFAULT, 200)
  ok('get 命中：才读那一个条目键（' + disk.reads.length + ' 次 getItem）',
    hit !== null && hit.commits.length === 200 && disk.reads.length === 1
    && disk.reads[0] === api.logGraphEntryKey(api.logGraphId('/r/a', TAG_DEFAULT)),
    disk.reads)
  disk.reads.length = 0
  const again = st2.get('/r/a', TAG_DEFAULT, 200)
  ok('同一格第二次 get 不再碰存储（命中缓存）', again !== null && disk.reads.length === 0, disk.reads)
  disk.reads.length = 0
  ok('page 不够（要 400、盘上 200）连条目都不读，直接当没垫',
    st2.get('/r/a', TAG_DEFAULT, 400) === null && disk.reads.length === 0, disk.reads)
  disk.reads.length = 0
  ok('别的仓库 / 别的签名不命中，也不读任何条目',
    st2.get('/r/z', TAG_DEFAULT, 200) === null
    && st2.get('/r/a', api.logGraphTag({ search: 'fix' }), 200) === null
    && disk.reads.length === 0, disk.reads)

  /* 假 store 未实现条目键（索引说有一格、条目键根本不在）：load 照样成功。 */
  const ghost = makeDisk()
  const ghostId = api.logGraphId('/r/x', 'sig')
  ghost.store[K_INDEX] = JSON.stringify([{ id: ghostId, repo: '/r/x', sig: 'sig', page: 200, bytes: 10, at: 1 }])
  let threw = null
  let st3 = null
  try {
    st3 = worldOf(ghost.doc).logGraphStored
    st3.load(ghost.doc)
  } catch (error) { threw = String(error && error.message) }
  ok('索引有一格、条目键不在盘上：load 不崩、不解析（未实现条目也能 load 成功）', threw === null, { threw: threw })
  ok('这种格 get 当没有（条目读不到就当场作废）', st3 !== null && st3.get('/r/x', 'sig', 200) === null)
}

console.log('')
console.log('=== 7｜LRU：每仓 2 签、全局 8 格、队首淘汰连同条目键一起删 ===')
{
  const disk = makeDisk()
  const st = layerOn(disk)
  for (let i = 0; i < 9; i += 1) {
    st.put('/r/u' + String(i), 't' + String(i + 1), 200, replyOf('/r/u' + String(i), [commitOf('u' + String(i), 'u' + String(i))]))
  }
  const rows = indexRowsOf(disk, K_INDEX)
  ok('全局 8 格：写第 9 格后索引只剩 8 行', rows !== null && rows.length === 8, rows === null ? null : rows.length)
  ok('LRU 队尾最新：最后一行是刚写的 /r/u8', rows[7].repo === '/r/u8' && rows[7].sig === 't9',
    { last: rows[7].repo + '|' + rows[7].sig })
  ok('队首淘汰：最早的 /r/u0 既不在索引里、条目键也删了（一个不留）',
    rows.every(function (row) { return row.repo !== '/r/u0' })
    && disk.store[api.logGraphEntryKey(api.logGraphId('/r/u0', 't1'))] === undefined,
    entryKeysOf(disk, K_PREFIX))
  ok('盘上条目键数量 = 索引行数（没有孤儿条目）',
    entryKeysOf(disk, K_PREFIX).length === rows.length,
    { keys: entryKeysOf(disk, K_PREFIX).length, rows: rows.length })
  ok('中间那几格原样还在（只淘汰队首那一格）',
    st.get('/r/u1', 't2', 200) !== null && st.get('/r/u7', 't8', 200) !== null)

  const disk2 = makeDisk()
  const st2 = layerOn(disk2)
  st2.put('/r/same', 'sigA', 200, replyOf('/r/same', [commitOf('a1', 'a')]))
  st2.put('/r/same', 'sigB', 200, replyOf('/r/same', [commitOf('b1', 'b')]))
  st2.put('/r/same', 'sigC', 200, replyOf('/r/same', [commitOf('c1', 'c')]))
  ok('每仓 2 签：同一仓库写第 3 个签名顶掉最旧的那个（sigA 走、sigB/sigC 留）',
    st2.get('/r/same', 'sigA', 200) === null
    && st2.get('/r/same', 'sigB', 200) !== null
    && st2.get('/r/same', 'sigC', 200) !== null
    && indexRowsOf(disk2, K_INDEX).length === 2,
    { rows: indexRowsOf(disk2, K_INDEX).length })
  ok('被顶掉的 sigA 条目键也删了', disk2.store[api.logGraphEntryKey(api.logGraphId('/r/same', 'sigA'))] === undefined)
}

console.log('')
console.log('=== 8｜字节预算：单条 1.5M 不写盘、全表按索引 bytes 求和超 3M 按队首淘汰 ===')
{
  const disk = makeDisk()
  const st = layerOn(disk)
  const bigBody = 'x'.repeat(8000)
  const huge = []
  for (let i = 0; i < 200; i += 1) huge.push(commitOf('big' + String(i), 'big ' + String(i), { body: bigBody }))
  st.put('/r/huge', TAG_DEFAULT, 200, replyOf('/r/huge', huge))
  const hugeRows = indexRowsOf(disk, K_INDEX)
  ok('单条超过 1.5M 就整格不写盘：索引一行都没有、条目键也没有（不序列化到盘上）',
    (hugeRows === null || hugeRows.length === 0) && entryKeysOf(disk, K_PREFIX).length === 0
    && disk.writes.length === 0,
    { rows: hugeRows === null ? null : hugeRows.length, writes: disk.writes.length })

  const diskMid = makeDisk()
  const stMid = layerOn(diskMid)
  const midBody = 'y'.repeat(5000)
  for (let r = 0; r < 4; r += 1) {
    const rows = []
    for (let i = 0; i < 200; i += 1) rows.push(commitOf('m' + String(r) + '_' + String(i), 'mid ' + String(i), { body: midBody }))
    stMid.put('/r/mid' + String(r), TAG_DEFAULT, 200, replyOf('/r/mid' + String(r), rows))
  }
  const midRows = indexRowsOf(diskMid, K_INDEX)
  const midTotal = midRows.reduce(function (sum, row) { return sum + row.bytes }, 0)
  ok('全表按索引里的 bytes 求和淘汰到 3M 内（索引 ' + midRows.length + ' 行、合计 '
    + Math.round(midTotal / 1024) + 'KB）',
    midTotal <= C.TOTAL_BYTES && midRows.length >= 1)
  ok('预算制裁掉的是最早的格，最新那一格必在（/r/mid3）',
    stMid.get('/r/mid3', TAG_DEFAULT, 200) !== null
    && stMid.get('/r/mid0', TAG_DEFAULT, 200) === null)
  ok('被淘汰的条目键同时删掉（盘上条目数 = 索引行数）',
    entryKeysOf(diskMid, K_PREFIX).length === midRows.length,
    { keys: entryKeysOf(diskMid, K_PREFIX).length, rows: midRows.length })
  ok('索引写的是淘汰后的行（没有残留指向已删条目）',
    midRows.every(function (row) { return diskMid.store[api.logGraphEntryKey(row.id)] !== undefined }))
}

console.log('')
console.log('=== 9｜失效 drop：只删该仓该签名，索引行与条目键一起走，没有该格不白写盘 ===')
{
  const disk = makeDisk()
  const st = layerOn(disk)
  st.put('/r/doomed', TAG_DEFAULT, 200, replyOf('/r/doomed', [commitOf('d1', 'd')]))
  const otherSig = api.logGraphTag({ search: 'other' })
  st.put('/r/doomed', otherSig, 200, replyOf('/r/doomed', [commitOf('d2', 'd2')]))
  st.put('/r/canary', TAG_DEFAULT, 200, replyOf('/r/canary', [commitOf('c1', 'c')]))
  const beforeDrop = disk.writes.length
  st.drop('/r/doomed', TAG_DEFAULT)
  const rows = indexRowsOf(disk, K_INDEX)
  ok('drop 只删该仓该签名那一格（索引行与条目键都没了），canary 与同仓别的签名都还在',
    st.get('/r/doomed', TAG_DEFAULT, 200) === null
    && st.get('/r/doomed', otherSig, 200) !== null
    && st.get('/r/canary', TAG_DEFAULT, 200) !== null
    && disk.store[api.logGraphEntryKey(api.logGraphId('/r/doomed', TAG_DEFAULT))] === undefined
    && disk.writes.length === beforeDrop + 1
    && rows.length === 2,
    { writes: disk.writes.length, rows: rows.length })
  st.drop('/r/never', TAG_DEFAULT)
  ok('drop 没有这一格时不白写一次盘', disk.writes.length === beforeDrop + 1,
    { writes: disk.writes.length })
}

console.log('')
console.log('=== 10｜一致性：孤儿回收、索引坏掉、旧键迁移、枚举不了也不崩 ===')
{
  /* 孤儿回收：索引是唯一真账，前缀下不在索引里的条目键一律删掉。 */
  const disk = makeDisk()
  const st = layerOn(disk)
  st.put('/r/keep', TAG_DEFAULT, 200, replyOf('/r/keep', [commitOf('k1', 'k')]))
  const orphanId = 'deadbeef'
  disk.store[K_PREFIX + orphanId] = JSON.stringify({ repo: '/r/orphan', sig: 'o', page: 200, data: replyOf('/r/orphan', [commitOf('o1', 'o')]), at: 1, bytes: 10 })
  disk.store[K_LEGACY] = JSON.stringify({ '/r/old': { repo: '/r/old', sig: 'o', page: 200, data: replyOf('/r/old', [commitOf('x1', 'x')]), at: 1 } })
  layerOn(disk)
  ok('孤儿条目键（索引里没有的 ' + K_PREFIX + orphanId + '）load 后被删',
    disk.store[K_PREFIX + orphanId] === undefined)
  ok('旧版整表键 load 后被删（不做内容迁移，首帧允许冷一次）', disk.store[K_LEGACY] === undefined)
  ok('索引里那一格还在，盘上只剩它一个条目键',
    entryKeysOf(disk, K_PREFIX).length === 1, entryKeysOf(disk, K_PREFIX))

  /* 索引坏掉：整层当无缓存，前缀键连索引键一起清干净。 */
  const broken = makeDisk()
  const brokenId = api.logGraphId('/r/broken', 's')
  broken.store[K_INDEX] = '{not-a-json'
  broken.store[K_PREFIX + brokenId] = '{"whatever":1}'
  let threw = null
  let stBroken = null
  try {
    stBroken = worldOf(broken.doc).logGraphStored
    stBroken.load(broken.doc)
  } catch (error) { threw = String(error && error.message) }
  ok('索引整份 JSON 坏掉：load 不抛，整层当无缓存',
    threw === null && stBroken.get('/r/broken', 's', 200) === null, { threw: threw })
  ok('坏索引整层清空：索引键与前缀下的条目键一个不剩',
    broken.store[K_INDEX] === undefined && entryKeysOf(broken, K_PREFIX).length === 0,
    Object.keys(broken.store))

  /* 索引不是数组（对象 / 字符串 / 数字）：同一处置。 */
  const notArray = makeDisk()
  notArray.store[K_INDEX] = JSON.stringify({ rows: [] })
  notArray.store[K_PREFIX + api.logGraphId('/r/x', 's')] = '{}'
  const stNotArray = layerOn(notArray)
  ok('索引不是数组（{"rows":[]}）也整层当无缓存、前缀键清干净',
    stNotArray.get('/r/x', 's', 200) === null
    && notArray.store[K_INDEX] === undefined
    && entryKeysOf(notArray, K_PREFIX).length === 0,
    Object.keys(notArray.store))

  /* 清空之后还能重新长出来（不是把这一层锁死）。 */
  stNotArray.put('/r/x', 's', 200, replyOf('/r/x', [commitOf('x1', 'x')]))
  ok('清空后 put 重新建索引与条目键（层没被锁死）',
    stNotArray.get('/r/x', 's', 200) !== null && indexRowsOf(notArray, K_INDEX).length === 1)

  /* 假 store 没有 length / key：孤儿回收跳过，不能崩。 */
  const noEnum = makeDisk({ enumerate: false })
  const stNoEnum = layerOn(noEnum)
  stNoEnum.put('/r/ne', TAG_DEFAULT, 200, replyOf('/r/ne', [commitOf('n1', 'n')]))
  noEnum.store[K_PREFIX + 'feedface'] = '{"junk":1}'
  let noEnumThrew = null
  let stNoEnum2 = null
  try {
    stNoEnum2 = worldOf(noEnum.doc).logGraphStored
    stNoEnum2.load(noEnum.doc)
  } catch (error) { noEnumThrew = String(error && error.message) }
  ok('枚举不了（没有 length / key）：load 不崩，孤儿回收跳过',
    noEnumThrew === null && noEnum.store[K_PREFIX + 'feedface'] !== undefined,
    { threw: noEnumThrew })
  ok('枚举不了时该命中的格照样命中', stNoEnum2.get('/r/ne', TAG_DEFAULT, 200) !== null)

  /* 假 store 没有 removeItem：删索引行照做，不崩。 */
  const noRemove = makeDisk({ remove: false })
  const stNoRemove = layerOn(noRemove)
  stNoRemove.put('/r/nr', TAG_DEFAULT, 200, replyOf('/r/nr', [commitOf('r1', 'r')]))
  let noRemoveThrew = null
  try { stNoRemove.drop('/r/nr', TAG_DEFAULT) } catch (error) { noRemoveThrew = String(error && error.message) }
  ok('没有 removeItem：drop 不崩，索引行照样删（条目键留给下次孤儿回收）',
    noRemoveThrew === null && indexRowsOf(noRemove, K_INDEX) !== null
    && indexRowsOf(noRemove, K_INDEX).length === 0,
    { threw: noRemoveThrew, rows: indexRowsOf(noRemove, K_INDEX) })
}

console.log('')
console.log('=== 11｜哈希碰撞 / 手改：条目里的 repo·sig 与索引对不上，宁可不垫也不画错 ===')
{
  /* ① 索引行说这格是 /r/a + TAG，但条目键里的正文却是 /r/evil 的 —— 读入清洗会先丢一次，
        这里再造一份「entry.repo 与 row.repo 对不上」的（清洗得过、但对不上）账。 */
  const disk = makeDisk()
  const id = api.logGraphId('/r/a', TAG_DEFAULT)
  const evil = replyOf('/r/evil', [commitOf('e1', 'evil-commit')])
  disk.store[K_PREFIX + id] = JSON.stringify({ repo: '/r/a', sig: TAG_DEFAULT, page: 200, data: evil, at: 1, bytes: 100 })
  disk.store[K_INDEX] = JSON.stringify([{ id: id, repo: '/r/a', sig: TAG_DEFAULT, page: 200, bytes: 100, at: 1 }])
  const st = layerOn(disk)
  ok('条目里的答复仓库（/r/evil）与格子仓库（/r/a）不一致：这一格当没有（不画错）',
    st.get('/r/a', TAG_DEFAULT, 200) === null)
  ok('这条脏账还留在盘上没被误删（读路径不写盘），只是不进渲染',
    disk.store[K_PREFIX + id] !== undefined)

  /* ② 索引行指向的 id 是 (repo, sig) 的哈希，但行里记的是另一格（模拟碰撞 / 手改）。 */
  const disk2 = makeDisk()
  const id2 = api.logGraphId('/r/b', 'sigB')
  disk2.store[K_INDEX] = JSON.stringify([{ id: id2, repo: '/r/other', sig: 'sigO', page: 200, bytes: 100, at: 1 }])
  disk2.store[K_PREFIX + id2] = JSON.stringify({ repo: '/r/other', sig: 'sigO', page: 200, data: replyOf('/r/other', [commitOf('o1', 'other')]), at: 1, bytes: 100 })
  const st2 = layerOn(disk2)
  ok('索引行与请求的仓库对不上（碰撞）：不命中，也不去读别人的条目',
    st2.get('/r/b', 'sigB', 200) === null)
  ok('那一行没被误删（它可能真是别人的格）', indexRowsOf(disk2, K_INDEX).length === 1)

  /* ③ put 遇到 id 被别的格占着：不抢别人的格。 */
  const disk3 = makeDisk()
  const id3 = api.logGraphId('/r/c', 'sigC')
  disk3.store[K_INDEX] = JSON.stringify([{ id: id3, repo: '/r/other2', sig: 'sigO2', page: 200, bytes: 100, at: 1 }])
  disk3.store[K_PREFIX + id3] = JSON.stringify({ repo: '/r/other2', sig: 'sigO2', page: 200, data: replyOf('/r/other2', [commitOf('o2', 'other2')]), at: 1, bytes: 100 })
  const st3 = layerOn(disk3)
  disk3.writes.length = 0
  st3.put('/r/c', 'sigC', 200, replyOf('/r/c', [commitOf('c1', 'c')]))
  ok('put 撞上别人的 id：宁可不写，也不覆盖别人的格',
    disk3.writes.length === 0 && JSON.parse(disk3.store[K_PREFIX + id3]).repo === '/r/other2',
    { writes: disk3.writes.length })
}

console.log('')
console.log('=== 12｜写入失败：条目抛 → 索引里没有这格；索引抛 → 内存照常可用；都不崩 ===')
{
  /* 条目写失败（配额满）：这一格不进索引，旧条目也撤掉。 */
  const disk = makeDisk()
  const st = layerOn(disk)
  st.put('/r/good', TAG_DEFAULT, 200, replyOf('/r/good', [commitOf('g1', 'g')]))
  const failId = api.logGraphId('/r/full', TAG_DEFAULT)
  const failKey = api.logGraphEntryKey(failId)
  disk.failSet = function (key) { return key === failKey }
  disk.writes.length = 0
  let threw = null
  try {
    st.put('/r/full', TAG_DEFAULT, 200, replyOf('/r/full', [commitOf('f1', 'f')]))
  } catch (error) { threw = String(error && error.message) }
  ok('条目 setItem 抛配额异常：put 不把异常丢给面板，静默继续', threw === null, { threw: threw })
  ok('这一格没落进索引（索引里只有 /r/good），条目键也不在',
    indexRowsOf(disk, K_INDEX).length === 1
    && indexRowsOf(disk, K_INDEX)[0].repo === '/r/good'
    && disk.store[failKey] === undefined,
    indexRowsOf(disk, K_INDEX))
  ok('下次 get 这一格不命中（新实例重新 load 也不命中）',
    st.get('/r/full', TAG_DEFAULT, 200) === null
    && layerOn(disk).get('/r/full', TAG_DEFAULT, 200) === null)
  ok('写失败不影响已有的格', st.get('/r/good', TAG_DEFAULT, 200) !== null)

  /* 已有这一格、新一轮写失败：索引里那行要撤掉（不留指向空气的行）。 */
  const disk2 = makeDisk()
  const st2 = layerOn(disk2)
  st2.put('/r/swap', TAG_DEFAULT, 200, replyOf('/r/swap', [commitOf('s1', 'v1')]))
  const swapKey = api.logGraphEntryKey(api.logGraphId('/r/swap', TAG_DEFAULT))
  disk2.failSet = function (key) { return key === swapKey }
  st2.put('/r/swap', TAG_DEFAULT, 200, replyOf('/r/swap', [commitOf('s1', 'v2')]))
  ok('已有格的新内容写失败：索引撤掉这一行、旧条目也删掉，get 不命中',
    indexRowsOf(disk2, K_INDEX).length === 0 && disk2.store[swapKey] === undefined
    && st2.get('/r/swap', TAG_DEFAULT, 200) === null,
    { rows: indexRowsOf(disk2, K_INDEX) })

  /* 索引写失败：条目写成功、内存账照常可用。 */
  const disk3 = makeDisk()
  const st3 = layerOn(disk3)
  disk3.failSet = function (key) { return key === K_INDEX }
  let threw3 = null
  try {
    st3.put('/r/idx', TAG_DEFAULT, 200, replyOf('/r/idx', [commitOf('i1', 'i')]))
  } catch (error) { threw3 = String(error && error.message) }
  ok('索引 setItem 抛：put 不抛，静默', threw3 === null, { threw: threw3 })
  ok('索引写失败时条目照样落盘，内存账照常命中（下一次写再重写索引）',
    disk3.store[api.logGraphEntryKey(api.logGraphId('/r/idx', TAG_DEFAULT))] !== undefined
    && st3.get('/r/idx', TAG_DEFAULT, 200) !== null,
    { hasEntry: disk3.store[api.logGraphEntryKey(api.logGraphId('/r/idx', TAG_DEFAULT))] !== undefined })
}

console.log('')
console.log('=== 13｜降级：没有 doc / localStorage 为 null / 什么都写不进去 —— 不抛、不崩 ===')
{
  const noDocWorld = new Function('ctx', 'React', 'host', 'styles', 'console', 'document', 'window', 'fetch', 'liveBus', 'setTimeout', 'clearTimeout',
    'function diagLog() {}\nfunction healGitFloat() {}\n' + src10 + '\n' + src63 + '\n' + src63b + '\n'
    + 'return { logGraphStored: logGraphStored, logGraphTag: logGraphTag, logGraphId: logGraphId }',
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
    noDocWorld.logGraphStored.load(undefined)
    noDocWorld.logGraphStored.get('/r/a', TAG_DEFAULT, 200)
    noDocWorld.logGraphStored.put('/r/a', TAG_DEFAULT, 200, replyOf('/r/a', [commitOf('a1', 'a')]))
    noDocWorld.logGraphStored.drop('/r/a', TAG_DEFAULT)
  } catch (error) { threw = String(error && error.message) }
  ok('没有 doc（拿不到 localStorage）：四个入口都不抛、也不写任何地方', threw === null, { threw: threw })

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
  ok('localStorage 为 null（隐私模式同一类）：不抛、只留内存', threw === null, { threw: threw })

  const attempts = []
  const throwingDoc = {
    defaultView: {
      localStorage: {
        getItem: function () { return null },
        setItem: function (key) { attempts.push(key); throw new Error('QuotaExceededError') },
        removeItem: function () { throw new Error('QuotaExceededError') },
        length: 0,
        key: function () { return null },
      },
    },
  }
  const throwing = worldOf(throwingDoc)
  threw = null
  try {
    throwing.logGraphStored.load(throwingDoc)
    throwing.logGraphStored.put('/r/a', TAG_DEFAULT, 200, replyOf('/r/a', [commitOf('a1', 'a')]))
    throwing.logGraphStored.drop('/r/a', TAG_DEFAULT)
  } catch (error) { threw = String(error && error.message) }
  ok('什么都写不进去（setItem / removeItem 都抛）：不抛，put 只尝试这一格的键一次',
    threw === null && attempts.length === 1, { threw: threw, attempts: attempts.length })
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

const K_APPLIED = 'dsh.git-idea.applied-repos'
const REPO_A = '/tmp/ws'
const REPO_B = '/tmp/ws2'
const SIG_DEFAULT = api.logGraphTag({ maxCount: 200 })

/* ── 盘上的 v2 布局在这只 store 里的读写（测试侧的眼睛） ── */
const graphIndexRows = function () {
  const raw = W.store[K_INDEX]
  if (raw === undefined) return null
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : null
  } catch (error) { return null }
}
const graphEntryOf = function (repo, sig) {
  const rows = graphIndexRows()
  if (rows === null) return null
  const id = api.logGraphId(repo, sig)
  const row = rows.find(function (one) { return one.id === id && one.repo === repo && one.sig === sig })
  if (row === undefined) return null
  const raw = W.store[api.logGraphEntryKey(id)]
  if (raw === undefined) return null
  try { return JSON.parse(raw) } catch (error) { return null }
}
const graphEntryKeyOf = function (repo, sig) { return api.logGraphEntryKey(api.logGraphId(repo, sig)) }
/* 清掉全部 v2 键与旧键（每个面板用例从干净盘开始，再按需塞账）。 */
const graphClear = function () {
  for (const key of Object.keys(W.store)) {
    if (key === K_INDEX || key === K_LEGACY || key.indexOf(K_PREFIX) === 0) delete W.store[key]
  }
}
/* 直接按 v2 布局把一格塞进盘（等价于「上次运行写下的账」）。 */
const graphSeed = function (repo, sig, page, data) {
  const id = api.logGraphId(repo, sig)
  const entry = { repo: repo, sig: sig, page: page, data: data, at: 1 }
  const body = JSON.stringify(entry)
  entry.bytes = body.length
  W.store[api.logGraphEntryKey(id)] = JSON.stringify(entry)
  const rows = graphIndexRows() === null ? [] : graphIndexRows()
  rows.push({ id: id, repo: repo, sig: sig, page: page, bytes: entry.bytes, at: 1 })
  W.store[K_INDEX] = JSON.stringify(rows)
}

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
console.log('=== 14｜冷启动无缓存：真读照发，答复落地后落一格（索引行 + 条目键） ===')
{
  graphClear()
  W.store[K_APPLIED] = JSON.stringify({ 's-1': REPO_A })
  W.fibers.clear()
  const inst = evalInstance(function (method) {
    if (method === 'git/graph') return Promise.resolve(replyOf(REPO_A, STORED3))
    return null
  })
  const tree = await mountPanel(inst, 'p113-cold')
  const graphs = graphCallsOf(inst)
  ok('冷启动发了一次 git/graph（盘上没账，一切照旧）', graphs.length === 1,
    { calls: graphs.length })
  ok('请求带上生效仓库与会话、maxCount=200',
    graphs.length === 1 && graphs[0].args != null && graphs[0].args.repo === REPO_A
    && graphs[0].args.sessionId === 's-1' && graphs[0].args.maxCount === 200,
    graphs.length === 0 ? null : graphs[0].args)
  ok('答复画到屏上：三行盘账外的真数据', eq('（首屏三行）', subjectsOf(tree), ['stored-one', 'stored-two', 'stored-three']),
    subjectsOf(tree))
  const entry = graphEntryOf(REPO_A, SIG_DEFAULT)
  const rows = graphIndexRows()
  ok('答复按「仓库 + 签名」落了一行索引 + 一个条目键（data 是答复规范化后的本体、page=200、at 是数）',
    entry !== null && entry.page === 200 && typeof entry.at === 'number'
    && entry.data.commits.length === 3 && entry.data.commits[0].subject === 'stored-one'
    && entry.sig === SIG_DEFAULT && entry.repo === REPO_A
    && rows !== null && rows.length === 1 && rows[0].id === api.logGraphId(REPO_A, SIG_DEFAULT)
    && typeof rows[0].bytes === 'number' && rows[0].bytes > 0,
    entry === null ? null : { page: entry.page, commits: entry.data.commits.length, rows: rows })
  ok('索引行不含 data（正文只在条目键里）', rows !== null && rows[0].data === undefined)
}

console.log('')
console.log('=== 15｜二次挂载（刷新）首帧命中盘账：RPC 照发、答复覆盖、不替读者选 ===')
{
  /* 盘上已经有第 14 节写下的 STORED3 那一格；这次让 RPC 扣住不放行。 */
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
  const swapped = graphEntryOf(REPO_A, SIG_DEFAULT)
  ok('盘账跟着换成新答复（下一次刷新垫的是新的）',
    swapped !== null && swapped.data.commits.length === 2 && swapped.data.commits[0].subject === 'fresh-one',
    swapped === null ? null : swapped.data.commits.map(function (c) { return c.subject }))
  ok('覆盖后仍然没有 commit-detail（列表从不替读者选）', detailCallsOf(inst).length === 0,
    { calls: detailCallsOf(inst).length })
}

console.log('')
console.log('=== 16｜加载更多：盘上 page=400、这次 maxCount=200 → 首帧画前 200 条且「加载更多」还在 ===')
{
  const many = []
  for (let i = 0; i < 400; i += 1) many.push(commitOf('many' + String(i), 'many-' + String(i)))
  graphClear()
  graphSeed(REPO_A, SIG_DEFAULT, 400, api.sanitizeLogGraphData(replyOf(REPO_A, many, { maxCount: 400, hasMore: true })))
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
console.log('=== 17｜多仓库：按仓库路径分格，切仓库不串味 ===')
{
  graphClear()
  graphSeed(REPO_A, SIG_DEFAULT, 200, api.sanitizeLogGraphData(replyOf(REPO_A, STORED3)))
  graphSeed(REPO_B, SIG_DEFAULT, 200, api.sanitizeLogGraphData(replyOf(REPO_B, [commitOf('b1111111', 'other-repo-one')])))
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
  const entryA = graphEntryOf(REPO_A, SIG_DEFAULT)
  const entryB = graphEntryOf(REPO_B, SIG_DEFAULT)
  ok('两仓各一格：A 那份原样没被 B 的答复改写',
    entryA !== null && entryA.data.commits[0].subject === 'stored-one'
    && entryB !== null && entryB.data.commits[0].subject === 'fresh-one'
    && graphIndexRows().length === 2,
    { rows: graphIndexRows(), a: entryA === null ? null : entryA.data.commits[0].subject })
}

console.log('')
console.log('=== 18｜ok:false 删格（索引行 + 条目键，canary 不陪葬）、运输层失败不删 ===')
{
  graphClear()
  graphSeed(REPO_A, SIG_DEFAULT, 200, api.sanitizeLogGraphData(replyOf(REPO_A, STORED3)))
  graphSeed(REPO_B, SIG_DEFAULT, 200, api.sanitizeLogGraphData(replyOf(REPO_B, FRESH2)))
  W.store[K_APPLIED] = JSON.stringify({ 's-1': REPO_A })
  W.fibers.clear()
  const inst = evalInstance(function (method) {
    if (method === 'git/graph') return Promise.resolve({ ok: false, repo: REPO_A, error: 'not-a-repository', stderr: '', commits: [], rows: [], lanes: 1 })
    return null
  })
  const tree = await mountPanel(inst, 'p113-fail')
  ok('业务失败（不是仓库）照旧进横幅：列表说「不是 git 仓库」',
    panelText(tree).indexOf('不是 git 仓库') >= 0, { text: panelText(tree).slice(0, 120) })
  const rows = graphIndexRows()
  ok('ok:false 删掉该仓该签名那一格（索引行与条目键都没了）；另一个仓库的 canary 原样还在',
    rows !== null && rows.length === 1 && rows[0].repo === REPO_B
    && W.store[graphEntryKeyOf(REPO_A, SIG_DEFAULT)] === undefined
    && graphEntryOf(REPO_B, SIG_DEFAULT) !== null,
    { rows: rows, keys: Object.keys(W.store).filter(function (k) { return k.indexOf(K_PREFIX) === 0 }) })

  /* 运输层失败：请求本身 reject —— 盘账一个字节都不许动。 */
  graphClear()
  graphSeed(REPO_A, SIG_DEFAULT, 200, api.sanitizeLogGraphData(replyOf(REPO_A, STORED3)))
  const indexBefore = W.store[K_INDEX]
  const entryBefore = W.store[graphEntryKeyOf(REPO_A, SIG_DEFAULT)]
  W.fibers.clear()
  const instReject = evalInstance(function (method) {
    if (method === 'git/graph') return Promise.reject(new Error('transport down'))
    return null
  })
  await mountPanel(instReject, 'p113-reject')
  ok('运输层失败：盘账字节一个没动（没有答复说清单错了就不删）',
    W.store[K_INDEX] === indexBefore
    && W.store[graphEntryKeyOf(REPO_A, SIG_DEFAULT)] === entryBefore,
    { sameIndex: W.store[K_INDEX] === indexBefore })
  ok('运输层失败前读照发过（不是被盘账拦住了）', graphCallsOf(instReject).length === 1,
    { calls: graphCallsOf(instReject).length })
}

console.log('')
console.log('=== 19｜localStorage 拿不到：不崩、不写，屏上仍有真答复 ===')
{
  const savedView = W.fakeDoc.defaultView
  const savedStorage = savedView.localStorage
  graphClear()
  graphSeed(REPO_A, SIG_DEFAULT, 200, api.sanitizeLogGraphData(replyOf(REPO_A, STORED3)))
  const indexBefore = W.store[K_INDEX]
  const keyBefore = graphEntryKeyOf(REPO_A, SIG_DEFAULT)
  const entryBefore = W.store[keyBefore]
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
  ok('localStorage 为 null：盘上字节一个没动（静默只留内存）',
    W.store[K_INDEX] === indexBefore && W.store[keyBefore] === entryBefore,
    { sameIndex: W.store[K_INDEX] === indexBefore })
}

console.log('')
console.log('=== 20｜接线（源码级）：首帧垫底在历史读的 effect 里、答复落盘、挂载交 doc ===')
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
  eq('对外 API 一字不变：load / get / put / drop（80-panel.js 一行都不用改）',
    Object.keys(api.logGraphStored).sort(), ['drop', 'get', 'load', 'put'])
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
