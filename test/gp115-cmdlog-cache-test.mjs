import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { makeEnv } from './gp69-env.mjs'

/* ═══ gp115：「命令」页的 localStorage 首帧垫底账 + 变更 / 读取类型筛选 ═══
 *
 * 63c-cmdlogstore.js 的口径（与 63b-logstore 同一套先例）：
 *
 *   1. 键是**工作区路径**（不是会话 id），同一个工作区换个会话照样命中；另有一条
 *      极小的「会话 → 工作区」指针，只用于仓库清单答复回来之前找到那一格。
 *   2. 首帧：进命令页 / 切回 / 刷新页面时先把盘上快照画出来，git/command-log 照发
 *      —— 不拦读、不省读、不加轮询与定时器；答复一到整份覆盖。
 *   3. 容量：rows ≤ 500、单格 ≤ 600KB、全表 ≤ 2MB、全局 8 格 LRU；超限不写 / 淘汰。
 *   4. 读入清洗：id / time / command / exitCode 类型逐项校验，畸形行整条丢；索引
 *      是唯一真账，孤儿条目回收；索引坏掉整层当无缓存。
 *   5. 运行中的行（exitCode null）不缓存成「…」：落盘前直接丢掉。
 *   6. 失效：答复 ok:false 删格；运输层失败不删；localStorage 拿不到静默只留内存。
 *   7. 类型筛选：全部 / 变更 / 读取三态只筛内存列表；行上画「变更 / 读取」徽标。
 *
 * 前面 1-6 先走源码级世界（10-state + 63c 直接求值，盘是一只可计数 / 可失败的假
 * localStorage），再把面板世界（build.mjs 现拼的 client + gp37 harness）接上去
 * 测「刷新页面首帧」「RPC 照发」「答复覆盖」「类型下拉」。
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

const SRC10 = fs.readFileSync(ROOT + 'src/client/10-state.js', 'utf8')
const SRC63 = fs.readFileSync(ROOT + 'src/client/63-storedlists.js', 'utf8')
const SRC63C = fs.readFileSync(ROOT + 'src/client/63c-cmdlogstore.js', 'utf8')
const WORLD = makeEnv({ arrayByRef: true, document: false, window: false })

/* ── 假 localStorage：读写可数、setItem 可失败、可选没有 length/key/removeItem ── */
const makeDisk = function (options) {
  const opts = options === undefined ? {} : options
  const store = {}
  const writes = []
  const deletes = []
  const disk = { store: store, writes: writes, deletes: deletes, failSet: null, api: null, doc: null }
  const api = {
    getItem: function (key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null
    },
    setItem: function (key, value) {
      const body = String(value)
      if (typeof disk.failSet === 'function' && disk.failSet(key, body) === true) throw new Error('QuotaExceededError')
      writes.push({ key: key, chars: body.length })
      store[key] = body
    },
  }
  if (opts.remove !== false) {
    api.removeItem = function (key) { deletes.push(key); delete store[key] }
  }
  if (opts.enumerate !== false) {
    Object.defineProperty(api, 'length', { get: function () { return Object.keys(store).length }, configurable: true })
    api.key = function (i) { const keys = Object.keys(store); return i >= 0 && i < keys.length ? keys[i] : null }
  }
  disk.api = api
  disk.doc = { defaultView: { localStorage: api } }
  return disk
}

const worldOf = function (doc) {
  return new Function('ctx', 'React', 'host', 'styles', 'console', 'document', 'window', 'fetch', 'liveBus', 'setTimeout', 'clearTimeout',
    'function diagLog() {}\nfunction healGitFloat() {}\nfunction isStr(value) { return typeof value === \'string\' }\n'
    + SRC10 + '\n' + SRC63 + '\n' + SRC63C + '\n'
    + 'return {'
    + ' cmdlogStoreLayer: cmdlogStoreLayer,'
    + ' cmdlogStoreId: cmdlogStoreId, cmdlogStoreEntryKey: cmdlogStoreEntryKey,'
    + ' cmdlogStoreWorkspace: cmdlogStoreWorkspace,'
    + ' sanitizeCmdlogStoredRow: sanitizeCmdlogStoredRow,'
    + ' sanitizeCmdlogStoredRows: sanitizeCmdlogStoredRows,'
    + ' sanitizeCmdlogStoreEntry: sanitizeCmdlogStoreEntry,'
    + ' sanitizeCmdlogStoreIndexRow: sanitizeCmdlogStoreIndexRow,'
    + ' cmdlogHintGet: cmdlogHintGet, cmdlogHintPut: cmdlogHintPut,'
    + ' C: { INDEX_KEY: CMDLOG_STORE_INDEX_KEY, ENTRY_PREFIX: CMDLOG_STORE_ENTRY_PREFIX,'
    + '   HINT_KEY: CMDLOG_STORE_HINT_KEY, MAX: CMDLOG_STORE_MAX_ENTRIES,'
    + '   ENTRY_BYTES: CMDLOG_STORE_MAX_ENTRY_BYTES, TOTAL_BYTES: CMDLOG_STORE_TOTAL_BYTES,'
    + '   MAX_ROWS: CMDLOG_STORE_MAX_ROWS }'
    + '}',
  )(
    { get: function () { return undefined }, effect: function (cb) { return cb() } },
    WORLD.React, { call: function () { return Promise.resolve(null) } },
    { insert: function () { return function () {} } }, console, undefined, undefined, undefined, undefined,
    setTimeout, clearTimeout,
  )
}
const layerOn = function (docOrDisk) {
  const doc = docOrDisk != null && docOrDisk.doc !== undefined ? docOrDisk.doc : docOrDisk
  const w = worldOf(doc)
  w.cmdlogStoreLayer.load(doc)
  return w.cmdlogStoreLayer
}
const api = worldOf(null)
const K_INDEX = api.C.INDEX_KEY
const K_PREFIX = api.C.ENTRY_PREFIX

const rowOf = function (id, time, command, desc, kind, extra) {
  return Object.assign({
    id: id, time: time, command: command, description: desc,
    cwd: '/w', exitCode: 0, durationMs: 5, kind: kind, source: 'panel', sessionId: 's-1',
  }, extra === undefined ? {} : extra)
}
const entryKeyOf = function (workspace) { return api.cmdlogStoreEntryKey(api.cmdlogStoreId(api.cmdlogStoreWorkspace(workspace))) }
const indexRowsOf = function (disk) {
  const raw = disk.store[K_INDEX]
  if (raw === undefined) return null
  try { const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed : null } catch (error) { return null }
}
const clearDisk = function (disk) {
  for (const key of Object.keys(disk.store)) delete disk.store[key]
  disk.writes.length = 0
  disk.deletes.length = 0
}

console.log('')
console.log('=== 0｜存储形状：索引键 + 每格条目键；键是工作区路径（尾部斜杠不作数） ===')
{
  const disk = makeDisk()
  const st = layerOn(disk)
  st.put('/tmp/gp115-ws/', [rowOf('c1', 1000, 'git log -1', '看提交历史', 'read')], { clipped: true })
  const rows = indexRowsOf(disk)
  ok('索引是一行小字段 {id, workspace, rows, bytes, at}，没有记录正文',
    rows != null && rows.length === 1 && rows[0].workspace === '/tmp/gp115-ws'
    && rows[0].rows === 1 && rows[0].data === undefined,
    rows)
  const entry = JSON.parse(disk.store[entryKeyOf('/tmp/gp115-ws')])
  ok('条目在自己的键里：{workspace, rows, clipped, at, bytes}',
    entry.workspace === '/tmp/gp115-ws' && entry.rows.length === 1 && entry.clipped === true
    && typeof entry.bytes === 'number', entry)
  const hit = st.get('/tmp/gp115-ws')
  ok('尾部斜杠不作数：/tmp/gp115-ws/ 写、/tmp/gp115-ws 读命中',
    hit != null && hit.rows.length === 1 && hit.rows[0].kind === 'read' && hit.clipped === true, hit)
  ok('别的路径 / 空路径不命中', st.get('/tmp/other') === null && st.get('') === null)
  ok('盘上条目键数量 = 索引行数（没有孤儿）',
    Object.keys(disk.store).filter(function (key) { return key.indexOf(K_PREFIX) === 0 }).length === rows.length)
}

console.log('')
console.log('=== 1｜读入清洗：畸形行整条丢；运行中（exitCode null）不落盘；未知 kind 按 change ===')
{
  const clean = api.sanitizeCmdlogStoredRow
  ok('合法行收下（id / time / command / exitCode / kind）',
    clean(rowOf('a1', 1000, 'git log', '看提交历史', 'read')) != null)
  const bads = {
    'id 缺失': rowOf('', 1000, 'git log', '看提交历史', 'read'),
    'command 缺失': rowOf('a1', 1000, '', '', 'read'),
    'time 是字符串': rowOf('a1', '1000', 'git log', '看提交历史', 'read'),
    'time 非正': rowOf('a1', 0, 'git log', '看提交历史', 'read'),
    'exitCode 是 null（运行中）': rowOf('a1', 1000, 'git log', '看提交历史', 'read', { exitCode: null }),
    'exitCode 是字符串': rowOf('a1', 1000, 'git log', '看提交历史', 'read', { exitCode: '0' }),
  }
  let dropped = 0
  for (const name of Object.keys(bads)) if (clean(bads[name]) === null) dropped += 1
  ok('畸形行逐项整条丢（' + String(dropped) + '/' + String(Object.keys(bads).length) + '）',
    dropped === Object.keys(bads).length)
  const unknown = clean(rowOf('a1', 1000, 'git log', '看提交历史', 'frobnicate'))
  ok('未知 kind 按 change（旧盘账 / 手改都不画成未知）', unknown != null && unknown.kind === 'change', unknown)
  const projected = clean(Object.assign(rowOf('a1', 1000, 'git log', '看提交历史', 'read'), { sessionId: 's-9', evil: 1 }))
  ok('字段投影：只留渲染要用的，会话 id 不进盘（缓存按工作区分格）',
    projected.sessionId === undefined && projected.evil === undefined, projected)
  eq('读入最多 500 行', api.sanitizeCmdlogStoredRows(new Array(600).fill(rowOf('r1', 1000, 'git log', '看提交历史', 'read'))).length, 500)

  /* 写入口也替运行中的行兜底：答复里正在跑的那几行不会被存成「…」。 */
  const disk = makeDisk()
  const st = layerOn(disk)
  st.put('/w', [
    rowOf('done', 1000, 'git status', '看工作区状态', 'read'),
    rowOf('running', 2000, 'git log', '看提交历史', 'read', { exitCode: null }),
  ])
  const hit = st.get('/w')
  eq('put 落盘前丢掉运行中的行（只留已结束那一条）', hit.rows.map(function (one) { return one.id }), ['done'])
}

console.log('')
console.log('=== 2｜容量：rows ≤ 500 / 单格 ≤ 600KB / 全表 ≤ 2MB / 8 格 LRU ===')
{
  const disk = makeDisk()
  const st = layerOn(disk)
  const many = []
  for (let i = 0; i < 600; i += 1) many.push(rowOf('m' + String(i), 1000 + i, 'git log -- ' + String(i), '看提交历史', 'read'))
  st.put('/big', many)
  eq('一次快照最多存 500 行', st.get('/big').rows.length, 500)

  clearDisk(disk)
  const st2 = layerOn(disk)
  const huge = []
  for (let i = 0; i < 500; i += 1) huge.push(rowOf('h' + String(i), 1000 + i, 'x'.repeat(2000), '看提交历史', 'read'))
  st2.put('/huge', huge)
  ok('单格超过 600KB 就不写盘（索引一行都没有、条目键也没有）',
    (indexRowsOf(disk) === null || indexRowsOf(disk).length === 0)
    && Object.keys(disk.store).filter(function (key) { return key.indexOf(K_PREFIX) === 0 }).length === 0,
    { rows: indexRowsOf(disk) })

  clearDisk(disk)
  const st3 = layerOn(disk)
  for (let w = 0; w < 10; w += 1) {
    const list = []
    for (let i = 0; i < 100; i += 1) list.push(rowOf('w' + String(w) + '_' + String(i), 1000 + i, 'git log -' + String(i), '看提交历史', 'read'))
    st3.put('/ws' + String(w), list)
  }
  const rows = indexRowsOf(disk)
  eq('全局 8 格 LRU：写第 9、10 个工作区后索引只剩 8 行', rows.length, 8)
  ok('队首最旧的 /ws0、/ws1 被淘汰（索引行与条目键一起走）',
    st3.get('/ws0') === null && st3.get('/ws1') === null && st3.get('/ws9') != null)
  ok('盘上条目键数量 = 索引行数', Object.keys(disk.store).filter(function (key) { return key.indexOf(K_PREFIX) === 0 }).length === rows.length)

  /* 全表字节预算：每格约 300KB，8 格会超过 2M，按队首淘汰到预算内。 */
  clearDisk(disk)
  const st4 = layerOn(disk)
  for (let w = 0; w < 8; w += 1) {
    const list = []
    for (let i = 0; i < 250; i += 1) {
      list.push(rowOf('b' + String(w) + '_' + String(i), 1000 + i, 'git log -' + String(i) + ' ' + 'y'.repeat(2100), '看提交历史', 'read'))
    }
    st4.put('/budget' + String(w), list)
  }
  const budgetRows = indexRowsOf(disk)
  const total = budgetRows.reduce(function (sum, one) { return sum + one.bytes }, 0)
  ok('全表按索引 bytes 求和淘汰到 2M 内（' + String(budgetRows.length) + ' 格 / '
    + String(Math.round(total / 1024)) + 'KB）', total <= api.C.TOTAL_BYTES && budgetRows.length >= 1)
  ok('预算制裁掉的是最早的格，最新那一格必在',
    st4.get('/budget7') != null && st4.get('/budget0') === null)
}

console.log('')
console.log('=== 3｜失效 / 一致性 / 降级：ok:false 删格、孤儿回收、索引坏掉、写失败、无 localStorage ===')
{
  const disk = makeDisk()
  const st = layerOn(disk)
  st.put('/doomed', [rowOf('d1', 1000, 'git log', '看提交历史', 'read')])
  st.put('/canary', [rowOf('c1', 1001, 'git add -- a', '暂存', 'change')])
  st.drop('/doomed')
  ok('drop 只删该工作区（索引行与条目键都没了），canary 原样在',
    st.get('/doomed') === null && st.get('/canary') != null
    && disk.store[entryKeyOf('/doomed')] === undefined && indexRowsOf(disk).length === 1)
  const writesBefore = disk.writes.length
  st.drop('/never')
  ok('drop 没有这一格时不白写一次盘', disk.writes.length === writesBefore)

  /* 孤儿回收：索引是唯一真账。 */
  disk.store[K_PREFIX + 'deadbeef'] = JSON.stringify({ workspace: '/orphan', rows: [], clipped: false, at: 1, bytes: 1 })
  layerOn(disk)
  layerOn(disk).load(disk.doc)
  ok('load 删掉索引里没有的孤儿条目键', disk.store[K_PREFIX + 'deadbeef'] === undefined)

  /* 索引整份坏掉：整层当无缓存，前缀键连索引键清干净。 */
  const broken = makeDisk()
  broken.store[K_INDEX] = '{not-json'
  broken.store[K_PREFIX + 'deadbeef'] = '{"x":1}'
  let threw = null
  try { layerOn(broken) } catch (error) { threw = String(error && error.message) }
  ok('索引坏掉：不崩，整层当无缓存、前缀键清干净',
    threw === null && broken.store[K_INDEX] === undefined && broken.store[K_PREFIX + 'deadbeef'] === undefined)

  /* 写失败：条目写不进去时索引不留一行指向空气。 */
  const full = makeDisk()
  full.failSet = function () { return true }
  let threwFull = null
  try { layerOn(full).put('/full', [rowOf('f1', 1000, 'git log', '看提交历史', 'read')]) } catch (error) {
    threwFull = String(error && error.message)
  }
  ok('条目 setItem 抛（配额满）：不抛到调用方，索引一行都不留',
    threwFull === null && (indexRowsOf(full) === null || indexRowsOf(full).length === 0))

  /* 没有枚举能力 / 没有 removeItem：静默降级。 */
  const minimal = makeDisk({ enumerate: false, remove: false })
  let threwMin = null
  let stMin = null
  try {
    stMin = layerOn(minimal)
    stMin.load(minimal.doc)
    stMin.put('/w', [rowOf('m1', 1000, 'git log', '看提交历史', 'read')])
  } catch (error) { threwMin = String(error && error.message) }
  ok('假 store 没有 length/key/removeItem：不崩，照常读写',
    threwMin === null && stMin != null && stMin.get('/w') != null)

  /* localStorage 拿不到：只留内存，不崩不改界面（返回 null / put 是 no-op）。 */
  let stNone = null
  let threwNone = null
  try {
    const docNone = { defaultView: { localStorage: null } }
    stNone = worldOf(docNone).cmdlogStoreLayer
    stNone.load(docNone)
    stNone.put('/w', [rowOf('n1', 1000, 'git log', '看提交历史', 'read')])
  } catch (error) { threwNone = String(error && error.message) }
  ok('localStorage 为 null：不崩、get 回 null', threwNone === null && stNone != null && stNone.get('/w') === null)
}

console.log('')
console.log('=== 4｜「会话 → 工作区」指针：只在仓库清单答复回来前用来找格；数据仍按工作区存 ===')
{
  const disk = makeDisk()
  const w = worldOf(disk.doc)
  w.cmdlogStoreLayer.load(disk.doc)
  w.cmdlogHintPut('s-1', '/tmp/ws/')
  eq('指针写进去（工作区尾部斜杠归一）', w.cmdlogHintGet('s-1'), '/tmp/ws')
  eq('另一个会话没有指针', w.cmdlogHintGet('s-2'), '')
  w.cmdlogHintPut('s-1', '/tmp/ws')
  ok('同一会话同一工作区不重复写盘', disk.writes.filter(function (one) { return one.key === w.C.HINT_KEY }).length === 1,
    disk.writes)
  ok('数据格不按会话存：put / get 都只认工作区',
    w.cmdlogStoreLayer.put('/tmp/ws', [rowOf('h1', 1000, 'git log', '看提交历史', 'read')]) === undefined
    && w.cmdlogStoreLayer.get('/tmp/ws') != null
    && Object.keys(disk.store).every(function (key) { return key.indexOf('s-1') < 0 }))
}

/* ═══════════════════════════════════════════════════════════════════════════
   面板世界
   ═══════════════════════════════════════════════════════════════════════════ */

let clientPath = process.env.GP_SRC || null
let madeClient = false
if (clientPath === null) {
  const built = await import(ROOT + 'build.mjs')
  clientPath = path.join(os.tmpdir(), 'gp115-client-' + String(process.pid) + '.js')
  fs.writeFileSync(clientPath, built.render(built.TARGETS.find(function (t) { return t.out === 'dist/client.js' })))
  process.env.GP_SRC = clientPath
  madeClient = true
}
const CLIENT_SRC = fs.readFileSync(clientPath, 'utf8')
const harnessTmp = path.join(os.tmpdir(), 'gp115-harness-' + String(process.pid) + '.mjs')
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
const WS = '/tmp/gp115-workspace'
const SESSION = 's-115'
const CACHED = [
  rowOf('c1', 1000, 'git log -3', '看提交历史', 'read'),
  rowOf('c2', 1010, 'git add -- a.txt', '暂存', 'change'),
]
const FRESH = [
  rowOf('f3', 3020, 'git diff', '看差异', 'read'),
  rowOf('f2', 3010, 'git add -- b.txt', '暂存', 'change'),
  rowOf('f1', 3000, 'git status', '看工作区状态', 'read'),
]

const clearStore = function () {
  for (const key of Object.keys(W.store)) delete W.store[key]
}
const reposReply = function () {
  return {
    ok: true, workspace: WS, repos: [WS], manual: [], missing: [], links: [],
    dirs: [], dirRepos: {}, hidden: [], excluded: [],
  }
}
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
      if (method === 'git/repo-applied') return Promise.resolve({ ok: true, repo: WS })
      return W.host.call(method, args)
    },
  }
  new Function('ctx', 'React', 'host', 'styles', 'console', CLIENT_SRC)(
    ctxI, W.React, hostI, { insert: function () { return function () {} } }, console).apply(ctxI)
  const found = function (id) { return registered.find(function (r) { return r.options.id === id }).component }
  return { calls: calls, chip: found('dsh-git-idea-chip'), panel: found('dsh-git-idea-panel') }
}
const mountPanel = async function (inst, label, sessionId) {
  let chipTree = await W.renderUntilStable(W.makeElement(inst.chip, { sessionId: sessionId }), label + '-chip')
  if (String(chipTree.props.className).indexOf('dsh-git-chip-open') < 0) {
    chipTree.props.onClick()
    await W.wait(10)
  }
  let tree = null
  for (let i = 0; i < 4; i += 1) {
    tree = await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: sessionId }), label)
    await W.wait(10)
  }
  return tree
}
const openCmdTab = async function (inst, label, sessionId) {
  let tree = null
  for (let i = 0; i < 6; i += 1) {
    tree = await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: sessionId }), label)
    await W.wait(10)
  }
  const tab = W.buttons(tree).find(function (b) { return String(b.props.className).indexOf('dsh-git-tab') >= 0 && W.textOf(b) === '命令' })
  if (tab == null) return tree
  tab.props.onClick()
  let next = null
  for (let i = 0; i < 3; i += 1) {
    next = await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: sessionId }), label)
    await W.wait(10)
  }
  return next
}
const cmdRows = function (tree) { return W.byClass(tree, 'dsh-git-cmdline') }
const kindBadges = function (tree) { return W.byClass(tree, 'dsh-git-cmdkind') }
const rowTexts = function (tree) { return cmdRows(tree).map(function (row) { return W.textOf(row) }) }
const cmdLogCalls = function (inst) { return inst.calls.filter(function (c) { return c.method === 'git/command-log' }) }
const gateOf = function (method) {
  return {
    hold: true,
    pending: [],
    override: function (asked) {
      if (asked !== method || this.hold !== true) return null
      const self = this
      return new Promise(function (resolve) { self.pending.push(resolve) })
    },
    release: function (reply) {
      this.hold = false
      const list = this.pending.splice(0)
      for (const resolve of list) resolve(reply)
    },
  }
}
/* 用源码级那一层直接往 W.store 里种一格（等价于「上次运行写下的账」）。 */
const seedCache = function (workspace, rows, clipped) {
  const w = worldOf(W.fakeDoc)
  w.cmdlogStoreLayer.load(W.fakeDoc)
  w.cmdlogStoreLayer.put(workspace, rows, { clipped: clipped === true })
}
const hintGet = function (sessionId) {
  const w = worldOf(W.fakeDoc)
  w.cmdlogStoreLayer.load(W.fakeDoc)
  return w.cmdlogHintGet(sessionId)
}
const seedHint = function (sessionId, workspace) {
  const w = worldOf(W.fakeDoc)
  w.cmdlogStoreLayer.load(W.fakeDoc)
  w.cmdlogHintPut(sessionId, workspace)
}
const cacheEntryOf = function (workspace) {
  const raw = W.store[entryKeyOf(workspace)]
  if (raw === undefined) return null
  try { return JSON.parse(raw) } catch (error) { return null }
}

console.log('')
console.log('=== 5｜冷启动无缓存：真读照发，答复落地后按工作区落格；运行中的行不进盘 ===')
{
  clearStore()
  W.store[K_APPLIED] = JSON.stringify({ [SESSION]: WS })
  W.fibers.clear()
  const inst = evalInstance(function (method) {
    if (method === 'git/repos') return Promise.resolve(reposReply())
    if (method === 'git/command-log') {
      return Promise.resolve({
        ok: true, workspace: WS, truncated: true,
        commands: FRESH.concat([rowOf('run', 3030, 'git log --running', '看提交历史', 'read', { exitCode: null })]),
      })
    }
    return null
  })
  let tree = await mountPanel(inst, 'p115-cold', SESSION)
  tree = await openCmdTab(inst, 'p115-cold', SESSION)
  ok('冷启动发了一次 git/command-log（盘上没账，一切照旧）', cmdLogCalls(inst).length === 1, cmdLogCalls(inst).length)
  ok('答复画在屏上（三行 + 一条运行中）',
    rowTexts(tree).length === 4 && rowTexts(tree).some(function (one) { return one.indexOf('git status') >= 0 }),
    rowTexts(tree))
  const entry = cacheEntryOf(WS)
  ok('答复按工作区落一格：三行已结束的行进盘，运行中的行（exitCode null）不进',
    entry != null && entry.rows.length === 3
    && entry.rows.every(function (one) { return typeof one.exitCode === 'number' })
    && !entry.rows.some(function (one) { return one.id === 'run' }), entry)
  ok('clipped 原样存下（首帧也能说「只显示最近 N 条」）', entry != null && entry.clipped === true)
  eq('指针写下了会话 → 工作区', hintGet(SESSION), WS)
  ok('类型徽标：变更 / 读取都画了',
    W.byClass(tree, 'dsh-git-cmdkind-read').length >= 2 && W.byClass(tree, 'dsh-git-cmdkind-change').length >= 1,
    { read: W.byClass(tree, 'dsh-git-cmdkind-read').length, change: W.byClass(tree, 'dsh-git-cmdkind-change').length })
}

console.log('')
console.log('=== 6｜刷新首帧：盘账先画、git/command-log 照发、答复一到整份覆盖 ===')
{
  /* 上一节已经写下 WS 的一格与 SESSION 的指针；这次让仓库清单也扣住（工作区只能
     从指针来）—— 正是刷新后第一次进命令页的样子。 */
  const gate = gateOf('git/command-log')
  W.fibers.clear()
  const inst = evalInstance(function (method) {
    if (method === 'git/repos') return Promise.resolve(reposReply())
    return gate.override(method)
  })
  let tree = await mountPanel(inst, 'p115-warm', SESSION)
  tree = await openCmdTab(inst, 'p115-warm', SESSION)
  ok('盘账存在时 git/command-log 照发不省', cmdLogCalls(inst).length === 1, cmdLogCalls(inst).length)
  ok('仓库清单还扣着（工作区路径未解析），首帧已经用指针找到那一格、画上盘账',
    rowTexts(tree).length === 3 && rowTexts(tree).some(function (one) { return one.indexOf('git status') >= 0 }),
    rowTexts(tree))
  ok('盘账命中时不是「正在读取命令记录…」', W.textOf(tree).indexOf('正在读取命令记录') < 0)
  ok('盘账命中时 clipped 提示照旧（只显示最近 3 条）', W.textOf(tree).indexOf('只显示最近 3 条') >= 0,
    W.textOf(tree).slice(0, 160))
  ok('盘账不改变类型徽标：三行里两读一变更',
    W.byClass(tree, 'dsh-git-cmdkind-read').length === 2 && W.byClass(tree, 'dsh-git-cmdkind-change').length === 1,
    { read: W.byClass(tree, 'dsh-git-cmdkind-read').length, change: W.byClass(tree, 'dsh-git-cmdkind-change').length })

  gate.release({ ok: true, workspace: WS, truncated: false, commands: FRESH })
  await W.wait(20)
  tree = await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: SESSION }), 'p115-warm')
  ok('答复一到整份覆盖：屏上换成 FRESH 那三行，盘账里独有的行消失',
    rowTexts(tree).length === 3
    && rowTexts(tree).some(function (one) { return one.indexOf('git status') >= 0 })
    && !rowTexts(tree).some(function (one) { return one.indexOf('git log -3') >= 0 }),
    rowTexts(tree))
  const entry = cacheEntryOf(WS)
  ok('盘账跟着换成新答复（下一次刷新垫的是新的）',
    entry != null && entry.rows.length === 3 && entry.rows[0].id === 'f3' && entry.clipped === false, entry)
}

console.log('')
console.log('=== 7｜类型筛选：全部 / 变更 / 读取三态只筛内存列表 ===')
{
  W.fibers.clear()
  const inst = evalInstance(function (method) {
    if (method === 'git/repos') return Promise.resolve(reposReply())
    if (method === 'git/command-log') return Promise.resolve({ ok: true, workspace: WS, truncated: false, commands: FRESH })
    return null
  })
  let tree = await mountPanel(inst, 'p115-filter', SESSION)
  tree = await openCmdTab(inst, 'p115-filter', SESSION)
  const selectOf = function (t) { return W.collect(t).find(function (n) { return n.type === 'select' }) }
  eq('默认「全部」：三行都在', rowTexts(tree).length, 3)
  const sel = selectOf(tree)
  ok('类型下拉存在（全部类型 / 变更 / 读取）',
    sel != null && sel.props.children.length === 3
    && W.textOf(sel.props.children[0]) === '全部类型'
    && W.textOf(sel.props.children[1]) === '变更'
    && W.textOf(sel.props.children[2]) === '读取', sel == null ? null : sel.props.children.map(W.textOf))
  sel.props.onChange({ target: { value: 'change' } })
  tree = await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: SESSION }), 'p115-filter')
  eq('选「变更」：只剩 git add 那一行', rowTexts(tree).length, 1)
  ok('这一行是变更', rowTexts(tree)[0].indexOf('git add -- b.txt') >= 0 && W.byClass(tree, 'dsh-git-cmdkind-change').length === 1)
  selectOf(tree).props.onChange({ target: { value: 'read' } })
  tree = await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: SESSION }), 'p115-filter')
  eq('选「读取」：status + diff 两行', rowTexts(tree).length, 2)
  ok('两行都是读取', W.byClass(tree, 'dsh-git-cmdkind-read').length === 2 && W.byClass(tree, 'dsh-git-cmdkind-change').length === 0)
  selectOf(tree).props.onChange({ target: { value: 'all' } })
  tree = await W.renderUntilStable(W.makeElement(inst.panel, { sessionId: SESSION }), 'p115-filter')
  eq('切回「全部」：三行都在', rowTexts(tree).length, 3)
}

console.log('')
console.log('=== 8｜ok:false 删格、运输层失败不删；localStorage 拿不到不崩 ===')
{
  clearStore()
  seedCache(WS, CACHED, false)
  seedHint(SESSION, WS)
  W.fibers.clear()
  const inst = evalInstance(function (method) {
    if (method === 'git/repos') return Promise.resolve(reposReply())
    if (method === 'git/command-log') {
      return new Promise(function (resolve) {
        setTimeout(function () { resolve({ ok: false, error: '读不了这个工作区的命令记录' }) }, 30)
      })
    }
    return null
  })
  let tree = await mountPanel(inst, 'p115-fail', SESSION)
  tree = await openCmdTab(inst, 'p115-fail', SESSION)
  ok('ok:false 删掉该工作区的格（索引与条目键都没了）',
    indexRowsOf({ store: W.store }) === null || indexRowsOf({ store: W.store }).every(function (one) { return one.workspace !== WS }),
    indexRowsOf({ store: W.store }))
  ok('屏上保留盘账列表并挂出错误原话（错误不顶掉列表）',
    rowTexts(tree).length === 2 && W.textOf(tree).indexOf('读不了这个工作区的命令记录') >= 0,
    W.textOf(tree).slice(0, 160))

  clearStore()
  seedCache(WS, CACHED, false)
  const indexBefore = W.store[K_INDEX]
  const entryBefore = W.store[entryKeyOf(WS)]
  W.fibers.clear()
  const instReject = evalInstance(function (method) {
    if (method === 'git/repos') return Promise.resolve(reposReply())
    if (method === 'git/command-log') return Promise.reject(new Error('transport down'))
    return null
  })
  await mountPanel(instReject, 'p115-reject', SESSION)
  ok('运输层失败：盘账一个字节没动', W.store[K_INDEX] === indexBefore && W.store[entryKeyOf(WS)] === entryBefore)

  /* localStorage 拿不到：不崩、屏上仍有真答复。 */
  clearStore()
  const savedView = W.fakeDoc.defaultView
  const savedStorage = savedView.localStorage
  savedView.localStorage = null
  let treeNone = null
  let threw = null
  try {
    W.fibers.clear()
    const instNone = evalInstance(function (method) {
      if (method === 'git/repos') return Promise.resolve(reposReply())
      if (method === 'git/command-log') return Promise.resolve({ ok: true, workspace: WS, truncated: false, commands: FRESH })
      return null
    })
    treeNone = await mountPanel(instNone, 'p115-nostorage', SESSION)
    treeNone = await openCmdTab(instNone, 'p115-nostorage', SESSION)
  } catch (error) {
    threw = String(error && error.message)
  } finally {
    savedView.localStorage = savedStorage
  }
  ok('localStorage 为 null：面板照常挂起来、没有异常', threw === null, { threw: threw })
  ok('屏上是真答复（不靠盘账）', treeNone != null && rowTexts(treeNone).length === 3, treeNone == null ? null : rowTexts(treeNone))
}

console.log('')
console.log('=== 9｜接线（源码级）：首帧垫底 / 答复落盘 / ok:false 删格 / 不改变刷新时机 ===')
{
  const panelSrc = fs.readFileSync(ROOT + 'src/client/80-panel.js', 'utf8')
  ok('readCmdLog 里先用盘账垫底（cmdlogStoreLayer.get(cmdLogCacheWorkspace)）',
    panelSrc.indexOf('cmdlogStoreLayer.get(cmdLogCacheWorkspace)') >= 0)
  ok('读照样发：callHost(\'git/command-log\', …) 没有被任何 early return 挡住',
    panelSrc.indexOf("callHost('git/command-log', { sessionId: sessionId, limit: 500 })") >= 0)
  ok('ok:true 落盘、ok:false 删格、运输层失败在 catch 里不删',
    panelSrc.indexOf('cmdlogStoreLayer.put(replyWorkspace,') >= 0
    && panelSrc.indexOf('cmdlogStoreLayer.drop(one)') >= 0)
  ok('挂载 effect 交 doc：cmdlogStoreLayer.load(doc)',
    panelSrc.indexOf('cmdlogStoreLayer.load(doc)') >= 0)
  ok('盘账命中时「答复一到整份覆盖」：cacheIds 被摘掉后再合并',
    panelSrc.indexOf('previous.cacheIds') >= 0)
  const clientSrc = fs.readFileSync(ROOT + 'src/client/57-cmdlog.js', 'utf8')
  ok('命令页有类型筛选状态与三态下拉',
    clientSrc.indexOf("React.useState('all')") >= 0 && clientSrc.indexOf("'全部类型'") >= 0
    && clientSrc.indexOf("'变更'") >= 0 && clientSrc.indexOf("'读取'") >= 0)
  ok('行上有类型徽标（dsh-git-cmdkind- + kind）',
    clientSrc.indexOf("dsh-git-cmdkind dsh-git-cmdkind-' + kind") >= 0)
  const buildSrc = fs.readFileSync(ROOT + 'build.mjs', 'utf8')
  ok('新片段进了构建清单（63c 排在 63b 之后）',
    buildSrc.indexOf("'src/client/63c-cmdlogstore.js'") >= 0
    && buildSrc.indexOf("'src/client/63b-logstore.js'") < buildSrc.indexOf("'src/client/63c-cmdlogstore.js'"))
}

console.log('')
console.log(failed === 0 ? '（gp115 全部通过）' : '（gp115 有 ' + String(failed) + ' 条失败）')
if (failed > 0) process.exitCode = 1
