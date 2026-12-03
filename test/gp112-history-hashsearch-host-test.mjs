#!/usr/bin/env node
/* gp112 — 历史页搜索框按**提交 ID 前缀**匹配（src/host/64-history.js 的
 * hashSearchOf / hashCommitRecords）。
 *
 *   背景：搜索框从前只把词交给 `--grep`，而 `--grep` 只翻提交信息（subject/body），
 *   提交 ID 一个字节都不看 —— 读者把历史页看到的短 hash 贴进去得到空列表。现在搜索
 *   词是 4–40 位十六进制（且没开 `.*`）时，除消息匹配外再按对象名前缀找提交：
 *
 *     · 短 hash（这里用 7 位）与完整 40 位都命中，十六进制大小写等价；
 *     · 只留当前历史范围里可达的提交（默认 = 当前分支的祖先；`--all` = 任一 ref）；
 *       别的分支上的提交与悬空提交不出现；
 *     · author / since / until / path 与消息搜索同一套过滤，记录格式同一个；
 *     · 与消息命中合并（同一提交只出现一次，按作者时间倒序），再套 maxCount /
 *       hasMore；
 *     · `.*` 正则模式不参与 hash 匹配；普通消息搜索一个字节都不变；
 *     · 不存在的 hash 不算错误，只是没有 hash 命中 —— 消息匹配照旧返回。
 *
 *   搭法照 gp110 / gp83：整份宿主拼接源求值成一颗真实例，shell 服务用真 `sh -c`
 *   （并把 spec.stdin 原样喂给子进程 —— `git cat-file --batch-check` 靠它读候选表），
 *   HOME / DSH_HOME / git 配置全压进 /tmp；仓库是 /tmp 下的真仓库，提交日期用
 *   GIT_AUTHOR_DATE 钉死，排序断言才有确定的答案。
 *
 *   跑法：GP_FRESH=1 node test/run-all.mjs（本文件在 PROSE 与 hostHalves 里）
 *        GP_SRC=<临时拼接产物> node test/gp112-history-hashsearch-host-test.mjs
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const body = fs.readFileSync(process.env.GP_SRC || new URL('../dist/host.js', import.meta.url).pathname, 'utf8')

let passed = 0
let failed = 0
function check(label, value, detail) {
  if (value === true) {
    passed += 1
    console.log('  ✓ ' + label)
    return
  }
  failed += 1
  console.log('  ✗ ' + label + (detail === undefined ? '' : '   ← ' + detail))
}

/* ═══ 0. fixture：真仓库，提交日期钉死 ═══ */

const TOP = '/tmp/gp112'
const HOME = TOP + '/home'
const DSH_HOME = HOME + '/.dsh'
const GLOBAL = HOME + '/gitconfig'
const REPO = TOP + '/repo'
const ENV = Object.assign({}, process.env, {
  HOME: HOME, DSH_HOME: DSH_HOME,
  GIT_CONFIG_GLOBAL: GLOBAL, GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
})

fs.rmSync(TOP, { recursive: true, force: true })
fs.mkdirSync(HOME, { recursive: true })
fs.writeFileSync(GLOBAL, '[user]\n\tname = T\n\temail = t@t\n[init]\n\tdefaultBranch = main\n')

function spawnGit(args, env, stdin) {
  return new Promise((res) => {
    const child = spawn('git', args, { cwd: REPO, env: env || ENV })
    let out = '', err = ''
    child.stdout.on('data', (b) => { out += b })
    child.stderr.on('data', (b) => { err += b })
    child.on('error', (e) => res({ code: null, out: out, err: String(e.message) }))
    child.on('close', (code) => res({ code: code, out: out, err: err }))
    child.stdin.end(typeof stdin === 'string' ? stdin : '')
  })
}

async function commit(spec) {
  for (const name of Object.keys(spec.files)) {
    fs.writeFileSync(path.join(REPO, name), spec.files[name])
  }
  const env = Object.assign({}, ENV, {
    GIT_AUTHOR_DATE: spec.date, GIT_COMMITTER_DATE: spec.date,
  })
  if (spec.author !== undefined) {
    env.GIT_AUTHOR_NAME = spec.author
    env.GIT_AUTHOR_EMAIL = spec.author.toLowerCase() + '@example.com'
  }
  const added = await spawnGit(['add', '-A'], env)
  if (added.code !== 0) throw new Error('git add 失败：' + added.err)
  const made = await spawnGit(['commit', '-q', '-m', spec.message], env)
  if (made.code !== 0) throw new Error('git commit 失败：' + made.err)
  const head = await spawnGit(['rev-parse', 'HEAD'], env)
  return head.out.trim()
}

fs.mkdirSync(REPO, { recursive: true })
const inited = await spawnGit(['init', '-q', '.'])
if (inited.code !== 0) throw new Error('git init 失败：' + inited.err)

/*      main:  c1(01-01) → c2(01-02) → c3(01-04) → c5(01-05) → c6(01-06)
        side:  c1 → c4(01-03)（作者 Other，不被 main 可达）
        dangling:  c3 的子孙，没有任何 ref 指着它
   c5 的提交信息里写着 c2 的短 hash：搜索那个前缀时，hash 命中 c2、消息命中 c5，
   两条都要在，且按作者时间倒序（c5 在前）。 */
const c1 = await commit({ message: 'alpha first commit', files: { 'a.txt': 'a1\n' }, date: '2024-01-01 10:00:00 +0000' })
const c2 = await commit({ message: 'beta second commit deadbeef', files: { 'b.txt': 'b1\n' }, date: '2024-01-02 10:00:00 +0000' })
const sideBranch = await spawnGit(['checkout', '-q', '-b', 'side', c1])
if (sideBranch.code !== 0) throw new Error('git checkout side 失败：' + sideBranch.err)
const c4 = await commit({
  message: 'side delta commit', files: { 'side.txt': 's1\n' },
  date: '2024-01-03 10:00:00 +0000', author: 'Other',
})
const backMain = await spawnGit(['checkout', '-q', 'main'])
if (backMain.code !== 0) throw new Error('git checkout main 失败：' + backMain.err)
const c3 = await commit({ message: 'gamma third commit', files: { 'c.txt': 'c1\n' }, date: '2024-01-04 10:00:00 +0000' })
const c5 = await commit({
  message: 'cafe one mentions ' + c2.slice(0, 7),
  files: { 'd.txt': 'd1\n' }, date: '2024-01-05 10:00:00 +0000',
})
const c6 = await commit({ message: 'cafe two', files: { 'e.txt': 'e1\n' }, date: '2024-01-06 10:00:00 +0000' })

const treeOfC3 = (await spawnGit(['rev-parse', c3 + '^{tree}'])).out.trim()
const danglingEnv = Object.assign({}, ENV, {
  GIT_AUTHOR_DATE: '2024-01-07 10:00:00 +0000', GIT_COMMITTER_DATE: '2024-01-07 10:00:00 +0000',
})
const dangling = (await spawnGit(
  ['commit-tree', treeOfC3, '-p', c3, '-m', 'dangling orphan commit'], danglingEnv)).out.trim()
if (dangling.length !== 40) throw new Error('gp112: 悬空提交没造出来')

const shortOf = (hash) => hash.slice(0, 7)

/* ═══ 1. 宿主实例：真 sh -c，stdin 透传 ═══ */

function runShell(spec) {
  return new Promise((res) => {
    const child = spawn('sh', ['-c', String(spec.command)], { cwd: spec.workdir, env: ENV })
    let out = '', err = ''
    child.stdout.on('data', (b) => { out += b })
    child.stderr.on('data', (b) => { err += b })
    child.on('error', (e) => res({ exitCode: null, stdout: { text: out }, stderr: { text: String(e.message) } }))
    child.on('close', (code) => res({ exitCode: code, stdout: { text: out }, stderr: { text: err } }))
    /* `git cat-file --batch-check` 从 stdin 读候选表；不用 stdin 的命令拿到一个
       立即 EOF 的管道，行为与没写一样。 */
    child.stdin.end(typeof spec.stdin === 'string' ? spec.stdin : '')
  })
}

const handlers = new Map()
const ctx = {
  get: (name) => (name === 'shell' ? { resolve: (request) => request, run: runShell } : undefined),
  effect(cb) { const disposer = cb(); return typeof disposer === 'function' ? disposer : () => {} },
}
const harness = { handle(name, fn) { handlers.set(name, fn); return () => {} } }
const factory = new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', 'fsp', body)
factory(ctx, harness, console,
  (s) => Buffer.from(s, 'binary').toString('base64'),
  (s) => Buffer.from(s, 'base64').toString('binary'),
  TextEncoder, TextDecoder, fs.promises).apply(ctx)

const graphOf = function (extra) {
  const handler = handlers.get('git/graph')
  if (handler === undefined) throw new Error('gp112: git/graph 没注册')
  return handler(Object.assign({ sessionCwd: REPO, maxCount: 50 }, extra))
}
const hashesOf = (reply) => (reply.commits || []).map((one) => one.hash)

/* ═══ 2. 源码钉住：这条通道真的在宿主里 ═══ */

console.log('')
console.log('=== 0. 宿主拼装体里带着 hash 前缀这条通道 ===')
check('源码里有 hashSearchOf / hashCommitRecords / --disambiguate',
  body.indexOf('function hashSearchOf(') >= 0 && body.indexOf('function hashCommitRecords(') >= 0
  && body.indexOf("'--disambiguate='") >= 0)
check('两块读用同一份记录格式（LOG_RECORD_FORMAT 只写一次）',
  (body.match(/const LOG_RECORD_FORMAT =/g) || []).length === 1
  && body.indexOf("'--pretty=format:%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%D%x1f%P%x1f%b%x1e'") >= 0)

/* ═══ 3. 短 hash / 完整 hash / 大写 ═══ */

console.log('')
console.log('=== 1. 短 7 位与完整 40 位都命中，大写也认 ===')
{
  const short = await graphOf({ search: shortOf(c1) })
  check('7 位短 hash（消息里没有这串）：只回 c1', short.ok === true
    && hashesOf(short).length === 1 && hashesOf(short)[0] === c1,
    JSON.stringify(hashesOf(short)))

  const full = await graphOf({ search: c2 })
  check('完整 40 位：只回 c2', full.ok === true
    && hashesOf(full).length === 1 && hashesOf(full)[0] === c2,
    JSON.stringify(hashesOf(full)))

  const upperShort = await graphOf({ search: shortOf(c1).toUpperCase() })
  check('大写短 hash 命中同一个提交（十六进制大小写等价）',
    hashesOf(upperShort).length === 1 && hashesOf(upperShort)[0] === c1,
    JSON.stringify(hashesOf(upperShort)))

  const upperFull = await graphOf({ search: c4.toUpperCase(), allRefs: true })
  check('大写完整 hash 也命中（c4 在 side 上，这里配 --all）',
    hashesOf(upperFull).length === 1 && hashesOf(upperFull)[0] === c4,
    JSON.stringify(hashesOf(upperFull)))

  const caseSensitive = await graphOf({ search: shortOf(c1), caseSensitive: true })
  check('Cc（caseSensitive）不影响 hash 匹配', hashesOf(caseSensitive)[0] === c1)

  const three = await graphOf({ search: shortOf(c1).slice(0, 3) })
  check('3 位太短：不当 hash 搜（消息里也没有 → 空列表）', hashesOf(three).length === 0)
}

/* ═══ 4. 与消息匹配合并 ═══ */

console.log('')
console.log('=== 2. hash 命中与消息命中合并、按作者时间倒序 ===')
{
  const merged = await graphOf({ search: shortOf(c2) })
  check('搜 c2 短 hash：hash 命中 c2，消息命中 c5（c5 正文写着这串）—— 两条都在',
    merged.ok === true && hashesOf(merged).length === 2
    && hashesOf(merged).indexOf(c2) >= 0 && hashesOf(merged).indexOf(c5) >= 0,
    JSON.stringify(hashesOf(merged)))
  check('合并后按作者时间倒序：先 c5（01-05）再 c2（01-02）',
    hashesOf(merged)[0] === c5 && hashesOf(merged)[1] === c2,
    JSON.stringify(hashesOf(merged)))
  check('合并后没有重复的 hash', new Set(hashesOf(merged)).size === hashesOf(merged).length)
  check('提交记录字段仍然完整（hash/short/author/date/subject/parents/body）', (function () {
    const one = merged.commits[0]
    return one.short.length === 7 && one.author === 'T' && one.date.indexOf('2024-01-05T') === 0
      && one.subject === 'cafe one mentions ' + shortOf(c2) && Array.isArray(one.parents)
      && typeof one.body === 'string'
  })())
  check('图布局跟着合并结果走（rows 与 commits 等长）',
    Array.isArray(merged.rows) && merged.rows.length === merged.commits.length)
}

/* ═══ 5. 不存在的 hash / 正则模式 ═══ */

console.log('')
console.log('=== 3. 查不到的 hash 不命中，消息匹配照旧；正则模式不做 hash 匹配 ===')
{
  const dead = await graphOf({ search: 'deadbeef' })
  check('不存在的 hash 前缀：不是错误，只是没有 hash 命中；消息里那串照样命中 c2',
    dead.ok === true && hashesOf(dead).length === 1 && hashesOf(dead)[0] === c2,
    JSON.stringify(hashesOf(dead)))

  const nothing = await graphOf({ search: 'ffffffffffff' })
  check('不存在的长 hash 前缀：空列表、ok:true', nothing.ok === true && hashesOf(nothing).length === 0)

  const regex = await graphOf({ search: shortOf(c1), regex: true })
  check('.* 正则模式：同一个 7 位前缀当正则用，不参与 hash 匹配（空列表）',
    regex.ok === true && hashesOf(regex).length === 0, JSON.stringify(hashesOf(regex)))

  const regexMsg = await graphOf({ search: 'alpha.*commit', regex: true })
  check('.* 正则模式对消息照旧生效（alpha.*commit 命中 c1）',
    hashesOf(regexMsg).length === 1 && hashesOf(regexMsg)[0] === c1)
}

/* ═══ 6. 范围：当前分支 / --all / 悬空 ═══ */

console.log('')
console.log('=== 4. 只回当前历史范围可达的提交 ===')
{
  const scoped = await graphOf({ search: shortOf(c4) })
  check('默认范围（main）：side 上的 c4 不出现', scoped.ok === true && hashesOf(scoped).length === 0,
    JSON.stringify(hashesOf(scoped)))

  const all = await graphOf({ search: shortOf(c4), allRefs: true })
  check('--all：c4 出现', hashesOf(all).length === 1 && hashesOf(all)[0] === c4,
    JSON.stringify(hashesOf(all)))

  const byRef = await graphOf({ search: shortOf(c4), ref: 'side' })
  check('显式 ref=side：c4 出现', hashesOf(byRef).length === 1 && hashesOf(byRef)[0] === c4)

  const danglingMain = await graphOf({ search: shortOf(dangling) })
  const danglingAll = await graphOf({ search: shortOf(dangling), allRefs: true })
  check('悬空提交（没有任何 ref 可达）在当前分支与 --all 下都不出现',
    hashesOf(danglingMain).length === 0 && hashesOf(danglingAll).length === 0,
    JSON.stringify(hashesOf(danglingMain)) + ' / ' + JSON.stringify(hashesOf(danglingAll)))

  const sideAll = await graphOf({ search: shortOf(c1), allRefs: true, maxCount: 50 })
  check('--all 的 hash 搜索不会把不可达提交混进来（c1 仍只回它自己）',
    hashesOf(sideAll).length === 1 && hashesOf(sideAll)[0] === c1)
}

/* ═══ 7. author / path 与消息搜索同一套过滤 ═══ */

console.log('')
console.log('=== 5. author / path 过滤对 hash 命中同样生效 ===')
{
  const other = await graphOf({ search: shortOf(c4), allRefs: true, author: 'Other' })
  check('author=Other + c4 的 hash：命中', hashesOf(other).length === 1 && hashesOf(other)[0] === c4)
  const notOther = await graphOf({ search: shortOf(c4), allRefs: true, author: 'T' })
  check('author=T + c4 的 hash：过滤掉', hashesOf(notOther).length === 0)

  const c2Path = await graphOf({ search: shortOf(c2), path: 'b.txt' })
  check('path=b.txt + c2 的 hash：命中（c2 改过 b.txt）',
    hashesOf(c2Path).length === 1 && hashesOf(c2Path)[0] === c2, JSON.stringify(hashesOf(c2Path)))
  const c1Path = await graphOf({ search: shortOf(c1), path: 'b.txt' })
  check('path=b.txt + c1 的 hash：过滤掉（c1 没改过 b.txt）', hashesOf(c1Path).length === 0)

  const c2Before = await graphOf({ search: shortOf(c2), since: '2024-01-03 00:00:00 +0000' })
  const c2After = await graphOf({ search: shortOf(c2), until: '2024-01-03 00:00:00 +0000' })
  check('since 之后：hash 命中 c2 被过滤掉，消息命中 c5 还在；until 之前：反过来只剩 c2',
    JSON.stringify(hashesOf(c2Before)) === JSON.stringify([c5])
    && JSON.stringify(hashesOf(c2After)) === JSON.stringify([c2]),
    JSON.stringify(hashesOf(c2Before)) + ' / ' + JSON.stringify(hashesOf(c2After)))
}

/* ═══ 8. maxCount / hasMore 在合并之后算 ═══ */

console.log('')
console.log('=== 6. maxCount / hasMore 在合并之后算 ===')
{
  const one = await graphOf({ search: shortOf(c2), maxCount: 1 })
  check('合并出 2 条、maxCount=1：只回 1 条、hasMore:true',
    hashesOf(one).length === 1 && one.hasMore === true && one.maxCount === 1,
    JSON.stringify(hashesOf(one)) + ' hasMore=' + String(one.hasMore))
  check('只回的那条是合并排序后的第一条（c5）', hashesOf(one)[0] === c5)

  const cafe = await graphOf({ search: 'cafe', maxCount: 1 })
  check('像 hex 但查不到对象的词（cafe）：照旧走消息匹配，maxCount=1 时 hasMore:true',
    cafe.ok === true && hashesOf(cafe).length === 1 && cafe.hasMore === true
    && [c5, c6].indexOf(hashesOf(cafe)[0]) >= 0,
    JSON.stringify(hashesOf(cafe)))
}

/* ═══ 9. 普通消息搜索回归 ═══ */

console.log('')
console.log('=== 7. 普通消息搜索一个字节都不变 ===')
{
  const plain = await graphOf({ search: 'commit' })
  check('普通词（非 hex）：只按消息匹配、按 --date-order 排（c3, c2, c1；side 上的 c4 不在范围）',
    plain.ok === true && JSON.stringify(hashesOf(plain)) === JSON.stringify([c3, c2, c1]),
    JSON.stringify(hashesOf(plain)))
  check('普通词不碰 hash 通道：一条不多一条不少（3 条）', hashesOf(plain).length === 3)
  check('普通搜索的提交记录 subject 原样返回',
    plain.commits[0].subject === 'gamma third commit' && plain.commits[2].subject === 'alpha first commit')

  const none = await graphOf({ search: '现在的历史上没有这句话' })
  check('没有任何匹配：空列表、ok:true、hasMore:false',
    none.ok === true && hashesOf(none).length === 0 && none.hasMore === false)
}

/* ═══ 10. 空仓库 / 不是仓库的既有分支不变 ═══ */

console.log('')
console.log('=== 8. 既有错误分支不变 ===')
{
  const emptyDir = TOP + '/empty'
  fs.mkdirSync(emptyDir, { recursive: true })
  const outside = await graphOf({ sessionCwd: emptyDir, search: shortOf(c1) })
  check('不是 git 仓库：still ok:false / not-a-repository，没被 hash 通道吞掉',
    outside.ok === false && outside.error === 'not-a-repository')
}

console.log('')
if (failed > 0) {
  console.log('✗ ' + failed + ' 条不符合预期（' + passed + ' ✓）')
  process.exit(1)
}
console.log('（gp112 全部通过：' + passed + ' ✓）')
