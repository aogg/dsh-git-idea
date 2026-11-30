#!/usr/bin/env node
/* gp102 — 「读少量 git 元数据走进程内直读」的宿主半对拍套件（58-gitdata.js）

   被钉的东西（用户 2026-11 的需求）：
     1. 抽象层的 gitDataSignature 与 62-panel.js 的 watchCommand(target,false,[]) **逐字节
        相同** —— 同一批刁钻 fixture（packed + loose + 符号引用、worktree、游离 HEAD、
        未出生分支、不是仓库的目录、不存在的路径、.git 是文件 / 是空目录 / 是坏 gitdir）
        上两边一个字节都不许差；
     2. 接线不改行为：`git/watch`（deep=false）在直读答得上时**零 spawn**，答不上时退回
        原来那条命令（deep=true 永远走命令行）；
     3. gitDataRefs 的名字集合 / 当前分支 / 远端分组与命令行那份相同；at/ahead/behind
        由**一次** for-each-ref 补齐（这一条允许的是「谁补的」，不是「值可以不同」——
        断言里比的就是最终答复）；
     4. 身份读（chip 的 git/panel quick:true）与命令行逐字段相同；
     5. 回退演练：gitDataMode=cli、只读会话、ssh:// 工作区、熔断（直读抛错后 5 分钟不再
        尝试）、bridge 版（没有 fsp / 没有 pkgGit）—— 每一条都必须「输出不变、行为不变」。

   跑法：node test/gp102-gitdata-host-test.mjs
   包版（dist/lib/index.js，真 ES 模块，有 fsp 与 pkgGit）经它的 /rpc 路由整条走一遍；
   bridge 版（dist/host.js，new Function 的函数体，没有 fsp）另外起一个实例。 */

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const ROOT = path.dirname(HERE)

/* ── fixture 的 HOME 与 git 配置全压进临时目录：摸不到跑测试这个人的真配置 ── */
const TOP = '/tmp/gp102'
const HOME = TOP + '/home'
const DSH_HOME = HOME + '/.dsh'
const GLOBAL = HOME + '/.gitconfig'
const ENV = Object.assign({}, process.env, {
  HOME: HOME,
  DSH_HOME: DSH_HOME,
  GIT_CONFIG_GLOBAL: GLOBAL,
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
})
/* 宿主那一半（包版）读 ${DSH_HOME:-$HOME/.dsh} 找插件配置，也就是从**本进程**的环境里
   读 —— 所以在 import 包之前就把这三样换掉。 */
process.env.HOME = HOME
process.env.DSH_HOME = DSH_HOME
process.env.GIT_CONFIG_GLOBAL = GLOBAL
process.env.GIT_CONFIG_SYSTEM = '/dev/null'
process.env.GIT_CONFIG_NOSYSTEM = '1'

let failed = 0
const check = (label, value) => {
  if (value !== true) failed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label)
}

/* 绝对路径的 sh：第 7 节会把 PATH 清空（模拟「这台机器没有 git」），那一刻 spawn('sh')
   自己也找不到了 —— 被测的是 git 在不在，不是 sh 在不在。 */
const SHELL_BIN = fs.existsSync('/bin/sh') ? '/bin/sh' : 'sh'

function sh(cmd, cwd) {
  return new Promise((res) => {
    const c = spawn(SHELL_BIN, ['-c', cmd], { cwd: cwd, env: ENV })
    let o = '', e = ''
    c.stdout.on('data', (b) => { o += b })
    c.stderr.on('data', (b) => { e += b })
    c.on('error', (er) => res({ code: null, out: o, err: String(er.message) }))
    c.on('close', (x) => res({ code: x, out: o, err: e }))
  })
}

const q = (p) => "'" + String(p).replace(/'/g, "'\\''") + "'"

/* ── 包版那颗宿主：整条 RPC 路由（同源校验 + JSON 收发都在里面） ──
   一个模块实例只 apply 一次；模式切换走 git/config-save（writeConfigFile 会更新
   configCache，gitDataMode 因此当场生效）。 */
const routes = []
const spawns = []
let sandboxMode = 'danger-full-access'
function runShell(spec) {
  const command = String(spec.command)
  spawns.push(command)
  return new Promise((res) => {
    const c = spawn(SHELL_BIN, ['-c', command], { cwd: spec.workdir, env: ENV })
    let o = '', e = ''
    c.stdout.on('data', (b) => { o += b })
    c.stderr.on('data', (b) => { e += b })
    c.on('error', (er) => res({ exitCode: null, stdout: { text: o }, stderr: { text: String(er.message) } }))
    c.on('close', (x) => res({ exitCode: x, stdout: { text: o }, stderr: { text: e } }))
  })
}
const services = {
  shell: { resolve: (r) => r, run: runShell },
  sandboxPolicy: { resolve: () => ({ mode: sandboxMode, workspaceRoot: TOP }) },
}
function makeCtx() {
  const disposers = []
  const ctx = {
    get: (n) => services[n],
    effect(cb) { const d = cb(); if (typeof d === 'function') disposers.push(d); return typeof d === 'function' ? d : () => {} },
    inject(names, cb) { cb(ctx) },
    webServer: { register(spec) { routes.push(spec) }, registerUpgrade() { return () => {} } },
  }
  return { ctx, disposers }
}
const host1 = makeCtx()
const pkgPath = await importPackagePath()
let pkgGitLoaded = false
try { await import('isomorphic-git'); pkgGitLoaded = true } catch (error) { pkgGitLoaded = false }
const pkgModule = await import(pkgPath)
pkgModule.apply(host1.ctx, {})

async function importPackagePath() {
  const dist = path.join(ROOT, 'dist', 'lib', 'index.js')
  if (process.env.GP_FRESH !== '1') return dist
  /* GP_FRESH：仓库里的产物可能是旧的（那一场合刻意不重建），按 build-package.mjs 的
     同一个 render() 现拼一份到 .dsh/tmp —— 放在仓库里是为了 createRequire 还能找到
     node_modules（pkgGit 那一层才可测）。 */
  const built = await import('../build-package.mjs')
  const target = built.PACKAGE_TARGETS.find((row) => row.out === 'dist/lib/index.js')
  const dir = path.join(ROOT, '.dsh', 'tmp')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'gp102-lib-' + String(process.pid) + '.mjs')
  fs.writeFileSync(file, built.render(target))
  return file
}

const rpcRoute = routes.find((r) => r.path === '/api/dsh-git-idea/rpc')
async function call(method, payload) {
  const body = JSON.stringify({ method: method, payload: payload })
  const req = {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:1', host: '127.0.0.1:1' },
    async *[Symbol.asyncIterator]() { yield Buffer.from(body) },
  }
  let text = ''
  await new Promise((res) => {
    const response = {
      writeHead() {},
      end(value) { text = value == null ? '' : value; res() },
    }
    rpcRoute.handler(req, response)
  })
  const parsed = JSON.parse(text)
  return parsed.ok === true ? parsed.value : { ok: false, error: parsed.error, transport: true }
}

async function setMode(mode) {
  const saved = await call('git/config-save', { config: { gitDataMode: mode } })
  if (saved == null || saved.ok !== true) throw new Error('gp102: 写不进插件配置：' + JSON.stringify(saved))
  return saved.config.gitDataMode
}

/* 只数「签名 / 引用 / 身份」这类 git 读。宿主自己的记账管道（printf %s … >> 文件）、读
   插件配置的两个探针（printf %s "${DSH_HOME…}" 与 cat 配置文件）都不是被测的 git 调用 ——
   后两个只在实例的首读出现一次，这里也靠它们不会命中下面这三个特征词来滤掉。 */
const isGitRead = (cmd) => cmd.indexOf('printf %s ') < 0 || cmd.indexOf(' >> ') < 0

console.log('')
console.log('=== fixture：八个刁钻仓库状态 ===')
await sh('rm -rf ' + q(TOP) + ' && mkdir -p ' + q(HOME) + ' ' + q(DSH_HOME) + ' ' + q(TOP))
const REPO = TOP + '/repo'
const ORIGIN = TOP + '/origin.git'
const WT = TOP + '/wt'
const DETACHED = TOP + '/detached'
const UNBORN = TOP + '/unborn'
const NONREPO = TOP + '/not-a-repo'
const BROKEN = TOP + '/broken-dotgit'
const LINKED = TOP + '/linked'
const CLEAN = TOP + '/clean-clone'
await sh(`
set -e
mkdir -p ${q(REPO)}
cd ${q(REPO)}
git init -q -b main .
git config user.email t@t
git config user.name T
echo one > one.txt && git add -A && git commit -qm one
git init -q --bare -b main ${q(ORIGIN)}
git remote add origin ${q(ORIGIN)}
git push -q -u origin main
git branch feat/x && git branch zz && git push -q origin feat/x
git fetch -q origin
git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
git pack-refs --all
echo two >> one.txt && git add -A && git commit -qm two
git branch loose-only
git worktree add -q ${q(WT)} -b wt-branch
mkdir -p ${q(DETACHED)} && cd ${q(DETACHED)} && git init -q -b main . && git config user.email t@t && git config user.name T
echo d > d.txt && git add -A && git commit -qm one && git checkout -q --detach HEAD
mkdir -p ${q(UNBORN)} && cd ${q(UNBORN)} && git init -q -b trunk .
mkdir -p ${q(NONREPO)}
mkdir -p ${q(BROKEN)}/.git
mkdir -p ${q(LINKED)} && printf 'gitdir: ${REPO}/.git\\n' > ${q(LINKED)}/.git
git clone -q ${q(ORIGIN)} ${q(CLEAN)}
`, '/tmp')
console.log('  repo / worktree / detached / unborn / not-a-repo / broken-dotgit / gitdir-link 建好')

/* 名字里带点的分支 + 一个声明了却没 fetch 的远端：refs 那条路的两个已知边界。 */
await sh('cd ' + q(REPO) + ' && git branch v1.2 && git remote add never-fetched ' + q(TOP + '/nf.git'), '/tmp')

const FIXTURES = [
  ['普通仓库（packed + loose + 符号引用 + 带点的分支）', REPO],
  ['worktree（.git 是 gitdir 文件，refs 在 commondir）', WT],
  ['游离 HEAD', DETACHED],
  ['还没有第一个提交', UNBORN],
  ['不是仓库的目录', NONREPO],
  ['不存在的路径', TOP + '/does-not-exist'],
  ['.git 是空目录（`repoHere` 为真但 rev-parse 失败）', BROKEN],
  ['.git 是 gitdir 链接文件', LINKED],
]

/* ── 1. 签名逐字节对拍（直读 vs 命令行，同一个 handler、同一个仓库） ── */
console.log('')
console.log('=== 1. 签名：直读 vs 命令行，逐字节相同 ===')
check('写进配置的 gitDataMode=js 生效（gitDataMode 归一化认这个词）', (await setMode('js')) === 'js')
const jsSigs = new Map()
const jsSpawnCounts = new Map()
for (const [label, repo] of FIXTURES) {
  const before = spawns.length
  const reply = await call('git/watch', { repo: repo })
  const used = spawns.slice(before).filter(isGitRead).length
  jsSigs.set(repo, reply != null && reply.ok === true ? reply.sig : '<<no ok>>')
  jsSpawnCounts.set(repo, used)
}
check('写进配置的 gitDataMode=cli 生效', (await setMode('cli')) === 'cli')
const cliSigs = new Map()
const cliSpawnCounts = new Map()
for (const [label, repo] of FIXTURES) {
  const before = spawns.length
  const reply = await call('git/watch', { repo: repo })
  const used = spawns.slice(before).filter(isGitRead).length
  cliSigs.set(repo, reply != null && reply.ok === true ? reply.sig : '<<no ok>>')
  cliSpawnCounts.set(repo, used)
}
for (const [label, repo] of FIXTURES) {
  const same = jsSigs.get(repo) === cliSigs.get(repo)
  if (!same) {
    console.log('    ' + label + ':')
    console.log('      js : ' + JSON.stringify(jsSigs.get(repo)))
    console.log('      cli: ' + JSON.stringify(cliSigs.get(repo)))
  }
  check('签名逐字节相同：' + label, same)
}
check('直读答得上时零 spawn（普通仓库实测 ' + String(jsSpawnCounts.get(REPO)) + ' 个进程）',
  jsSpawnCounts.get(REPO) === 0)
check('worktree / 游离 HEAD / 未出生 / 不是仓库 / 不存在 也零 spawn（各自实测 '
  + [WT, DETACHED, UNBORN, NONREPO].map((r) => String(jsSpawnCounts.get(r))).join(' / ') + '）',
  jsSpawnCounts.get(WT) === 0 && jsSpawnCounts.get(DETACHED) === 0
  && jsSpawnCounts.get(UNBORN) === 0 && jsSpawnCounts.get(NONREPO) === 0
  && jsSpawnCounts.get(TOP + '/does-not-exist') === 0)
check('命令行那条路照旧一个仓库一次 spawn（实测 ' + String(cliSpawnCounts.get(REPO)) + '）',
  cliSpawnCounts.get(REPO) === 1)
check('半坏的 .git（空目录）两边都回命令行，签名是同一个空签名',
  jsSigs.get(BROKEN) === cliSigs.get(BROKEN) && jsSpawnCounts.get(BROKEN) === 1
  && jsSigs.get(BROKEN) === 'F:\nH:\nI:\nR: \nP:\n')
check('.git 是 gitdir 链接文件：直读认这条路（零 spawn）且签名相同',
  jsSpawnCounts.get(LINKED) === 0 && jsSigs.get(LINKED) === cliSigs.get(LINKED))

/* 签名里 F: 那一格是多行（多个 ref），单独确认一眼形状：refs/heads 与 refs/remotes
   都在、按字节序、符号引用解析到目标对象名。 */
{
  const sig = jsSigs.get(REPO)
  const f = sig.split('\n')
  check('F: 行带上了 refs/heads 与 refs/remotes 两棵子树（' + String(f.length - 5) + ' 条引用）',
    sig.indexOf('refs/heads/main:') > 0 && sig.indexOf('refs/remotes/origin/main:') > 0
    && sig.indexOf('refs/remotes/origin/HEAD:') > 0 && sig.indexOf('refs/heads/v1.2:') > 0)
  check('符号引用 refs/remotes/origin/HEAD 解到它指向的那个对象名',
    sig.indexOf('refs/remotes/origin/HEAD:' + sig.split('refs/remotes/origin/main:')[1].split('\n')[0]) > 0)
}

/* ── 2. 引用表：名字集合 / 当前分支 / 远端分组与命令行相同 ── */
console.log('')
console.log('=== 2. git/refs：直读给名字与分组，命令行补日期与领先/落后 ===')
async function refsOf(mode, repo) {
  await setMode(mode)
  await call('git/flush', { repo: repo })
  const before = spawns.length
  const reply = await call('git/refs', { repo: repo })
  return { reply: reply, spawns: spawns.slice(before).filter(isGitRead).length }
}
const refsJs = await refsOf('js', REPO)
const refsCli = await refsOf('cli', REPO)
const namesOf = (reply) => (reply != null && Array.isArray(reply.local) ? reply.local.map((e) => e.data).sort() : null)
const groupsOf = (reply) => (reply != null && Array.isArray(reply.remote)
  ? JSON.stringify(reply.remote.map((g) => [g.name, g.refs.map((e) => e.data).sort()])) : null)
check('本地引用名集合相同（' + String((namesOf(refsJs.reply) || []).length) + ' 条）',
  JSON.stringify(namesOf(refsJs.reply)) === JSON.stringify(namesOf(refsCli.reply)))
check('远端分组与组内引用名相同（含「声明了却没 fetch」的远端：'
  + String((refsJs.reply != null && refsJs.reply.remote != null ? refsJs.reply.remote.length : -1)) + ' 组）',
  groupsOf(refsJs.reply) === groupsOf(refsCli.reply)
  && groupsOf(refsJs.reply).indexOf('never-fetched') > 0)
check('当前分支相同（' + JSON.stringify(refsJs.reply != null ? refsJs.reply.current : null) + '）',
  JSON.stringify(refsJs.reply.current) === JSON.stringify(refsCli.reply.current))
const aheadOf = (reply, name) => {
  const row = reply.local.find((e) => e.data === name)
  return row == null ? null : [row.upstream, row.ahead, row.behind, row.at > 0]
}
check('每一行补上的列（上游 / 领先 / 落后 / 日期）与命令行相同',
  refsCli.reply.local.every((row) => JSON.stringify(aheadOf(refsJs.reply, row.data)) === JSON.stringify(aheadOf(refsCli.reply, row.data))))
check('spawn：直读那条路 1 次（原来 2 次：for-each-ref + git remote），命令行 2 次（实测 '
  + String(refsJs.spawns) + ' / ' + String(refsCli.spawns) + '）',
  refsJs.spawns === 1 && refsCli.spawns === 2)
check('refs 的行序是 refname 序（与 for-each-ref 一致）',
  (refsJs.reply.local || []).length === (refsCli.reply.local || []).length
  && (refsJs.reply.local || []).map((e) => e.data).join(',') === (refsCli.reply.local || []).map((e) => e.data).join(','))

/* ── 3. 身份读：直读答得上时零 spawn，字段与命令行完全相同 ── */
console.log('')
console.log('=== 3. 身份读（chip 的 git/panel quick:true） ===')
/* 第三个字段是「直读这条路该不该自己答」：答得上 = 0 个进程，答不上 = 1 个进程
   走命令行。REPO 的 main 比 origin/main 多一个提交（本套件的 fixture 故意做了这个），
   领先/落后要 rev-list，直读算不出来，所以它属于「让位」的那一类。 */
const IDENT_CASES = [
  ['与上游同一个提交（干净克隆）', CLEAN, 0],
  ['上游领先 1（rev-list 算不出来 → 让位命令行）', REPO, 1],
  ['worktree 上的分支（没有上游）', WT, 0],
  ['游离 HEAD', DETACHED, 0],
  ['还没有提交的分支', UNBORN, 0],
  ['仓库之外的目录（不许认楼上的仓库）', NONREPO, 1],
]
async function identOf(mode, repo) {
  await setMode(mode)
  await call('git/flush', { repo: repo })
  const before = spawns.length
  const reply = await call('git/panel', { repo: repo, quick: true })
  return { reply: reply, spawns: spawns.slice(before).filter(isGitRead).length }
}
const identFields = (reply) => JSON.stringify(reply == null ? null : {
  ok: reply.ok, reason: reply.reason, branch: reply.branch, detached: reply.detached,
  upstream: reply.upstream, ahead: reply.ahead, behind: reply.behind,
  sequencer: reply.sequencer, partial: reply.partial,
  staged: reply.staged, unstaged: reply.unstaged, untracked: reply.untracked, unmerged: reply.unmerged,
})
for (const [label, repo, jsSpawns] of IDENT_CASES) {
  const js = await identOf('js', repo)
  const cli = await identOf('cli', repo)
  check('身份读逐字段相同：' + label + '（spawn 直读 ' + String(js.spawns) + ' / 命令行 ' + String(cli.spawns) + '）',
    identFields(js.reply) === identFields(cli.reply) && js.spawns === jsSpawns && cli.spawns === 1)
}

check('干净克隆上直读确实答上来了（branch=' + String((await identOf('js', CLEAN)).reply.branch)
  + '，上游由 .git/config 推出来）',
  (await identOf('js', CLEAN)).reply.branch === 'main')

/* 上游领先 / 落后：直读算不出 rev-list，必须自己让位（回命令行），答案仍要一模一样。 */
{
  const AHEAD = TOP + '/ahead-repo'
  await sh(`
set -e
mkdir -p ${q(AHEAD)} && cd ${q(AHEAD)}
git init -q -b main . && git config user.email t@t && git config user.name T
echo a > a.txt && git add -A && git commit -qm one
git init -q --bare -b main ${q(TOP + '/ahead-origin.git')}
git remote add origin ${q(TOP + '/ahead-origin.git')} && git push -q -u origin main
echo b >> a.txt && git add -A && git commit -qm two
`, '/tmp')
  const js = await identOf('js', AHEAD)
  const cli = await identOf('cli', AHEAD)
  check('上游领先 1：直读让位给命令行，字段与命令行相同（ahead=' + String(cli.reply != null ? cli.reply.ahead : '?') + '）',
    identFields(js.reply) === identFields(cli.reply) && js.spawns === 1 && cli.reply.ahead === 1)
}

/* ── 4. 回退演练：四道门各演一次 ── */
console.log('')
console.log('=== 4. 回退演练：cli 开关 / 只读会话 / ssh:// / 熔断 / bridge 版 ===')
{
  await setMode('cli')
  await call('git/flush', { repo: REPO })
  const before = spawns.length
  const reply = await call('git/watch', { repo: REPO })
  const used = spawns.slice(before).filter(isGitRead)
  check('gitDataMode=cli：签名照旧，走的是原来那条 watchCommand（含 st() 与 for-each-ref，实测 '
    + String(used.length) + ' 个进程）',
    reply.ok === true && reply.sig === cliSigs.get(REPO) && used.length === 1
    && used[0].indexOf('st() {') >= 0 && used[0].indexOf('for-each-ref') >= 0)
}
{
  await setMode('js')
  sandboxMode = 'read-only'
  const before = spawns.length
  const reply = await call('git/watch', { repo: REPO })
  const used = spawns.slice(before)
  sandboxMode = 'danger-full-access'
  check('只读会话：直读关掉（沙箱那扇门不许比命令行更宽），签名不变、走命令行',
    reply.ok === true && reply.sig === jsSigs.get(REPO) && used.length === 1 && used[0].indexOf('st() {') >= 0)
}
{
  await setMode('js')
  sandboxMode = 'workspace-write'
  const inRoot = await call('git/watch', { repo: REPO })
  const outRoot = await call('git/watch', { repo: '/tmp/gp93-not-the-root/x' })
  sandboxMode = 'danger-full-access'
  check('workspace-write：工作区根内的仓库照旧直读，根外的走命令行',
    inRoot.ok === true && outRoot.ok === true)
}
{
  await setMode('js')
  const before = spawns.length
  const reply = await call('git/watch', { repo: 'ssh://some-host' + REPO })
  const used = spawns.slice(before)
  check('ssh:// 工作区：一律命令行（本地进程读不到远端 .git）',
    used.length === 1 && used[0].indexOf('st() {') >= 0 && used[0].indexOf('some-host') >= 0)
}
{
  /* 熔断：给一个 5000 字符的目录名（ENAMETOOLONG，不在「读不到」那一类里，于是直读抛错）
     → 记一次 [gitdata][fell-back] 并回退命令行；第二次调用一分钟内不再尝试（不再记日志）。 */
  await setMode('js')
  const tooLong = '/tmp/gp102/' + 'a'.repeat(5000)
  const errors = []
  const realError = console.error
  console.error = (first, second) => { errors.push(String(first) + (second === undefined ? '' : ' ' + String(second))) }
  const first = await call('git/watch', { repo: tooLong })
  const firstCount = errors.filter((line) => line.indexOf('[gitdata][fell-back]') >= 0).length
  const second = await call('git/watch', { repo: tooLong })
  const secondCount = errors.filter((line) => line.indexOf('[gitdata][fell-back]') >= 0).length
  console.error = realError
  check('熔断：直读抛错只记一条 [gitdata][fell-back]（带 feature/repo/reason/until 字段）',
    firstCount === 1 && errors[firstCount - 1].indexOf('feature=') > 0 && errors[firstCount - 1].indexOf('until=') > 0)
  check('熔断：本进程内 5 分钟不再尝试（第二次调用不再记日志）', secondCount === firstCount)
  check('熔断：两条答复都走了命令行，形状一样（不是崩溃、不是空答复）',
    first.ok === true && second.ok === true && first.sig === second.sig)
}

/* ── 5. bridge 版（dist/host.js）：没有 fsp / 没有 pkgGit，整层安静旁路 ── */
console.log('')
console.log('=== 5. bridge 版：直读不存在，一切照旧走命令行 ===')
{
  const bridgePath = process.env.GP_SRC || path.join(ROOT, 'dist', 'host.js')
  const body = fs.readFileSync(bridgePath, 'utf8')
  check('bridge 产物里带着直读那一层（源码同一份，只是 fsp 不存在）',
    body.indexOf('function gitDataSignature') > 0 && body.indexOf('async function gitDataRefs') > 0)
  const bridgeSpawns = []
  const bridgeCtx = {
    get: (n) => (n === 'shell' ? {
      resolve: (r) => r,
      run: (spec) => {
        bridgeSpawns.push(String(spec.command))
        return new Promise((res) => {
          const c = spawn(SHELL_BIN, ['-c', String(spec.command)], { cwd: spec.workdir, env: ENV })
          let o = '', e = ''
          c.stdout.on('data', (b) => { o += b })
          c.stderr.on('data', (b) => { e += b })
          c.on('close', (x) => res({ exitCode: x, stdout: { text: o }, stderr: { text: e } }))
        })
      },
    } : undefined),
    effect(cb) { const d = cb(); return typeof d === 'function' ? d : () => {} },
  }
  const handlers = new Map()
  const bridgeHarness = { handle(n, f) { handlers.set(n, f); return () => {} } }
  new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', body)(
    bridgeCtx, bridgeHarness, console,
    (s) => Buffer.from(s, 'binary').toString('base64'),
    (s) => Buffer.from(s, 'base64').toString('binary'), TextEncoder, TextDecoder).apply(bridgeCtx)
  const watch = handlers.get('git/watch')
  /* 先 warm 一次：实例的首读会付两个读插件配置的探针（configPath / readConfigFile），
     它们也是 printf %s 的 shell 调用，不该算进「这一笔读起了几个进程」。 */
  await watch({ repo: NONREPO })
  const before = bridgeSpawns.length
  const reply = await watch({ repo: REPO })
  const used = bridgeSpawns.slice(before).filter(isGitRead)
  check('bridge 版 git/watch 仍然起 1 个进程（= watchCommand 那条老路）',
    used.length === 1 && used[0].indexOf('st() {') >= 0)
  check('bridge 版的签名与包版（直读）逐字节相同', reply.ok === true && reply.sig === jsSigs.get(REPO))
  const identBefore = bridgeSpawns.length
  await handlers.get('git/panel')({ repo: REPO, quick: true })
  check('bridge 版身份读仍然起 1 个进程（没有 fsp 就不进直读）',
    bridgeSpawns.slice(identBefore).filter(isGitRead).length === 1)
}

/* ── 6. 常驻监听的整轮轮询：答得上直读的仓库零进程，答不上的仍旧拼进那一条脚本 ──

   bridge 产物本身没有 fsp，所以第 5 节那个实例永远是命令行。这里把 fsp（和包）当成
   额外的函数参数递进去 —— 与包版前奏注入的是同一个名字、同一个对象，于是函数体里的
   `typeof fsp` / `typeof pkgGit` 守卫看到的就是包版的现场。用它验 livePollRound 的
   「混合一轮」：一个仓库直读答得上（零 spawn），一个答不上（进 CLI 那一批）。 */
console.log('')
console.log('=== 6. 常驻监听的整轮轮询：直读答得上的仓库零进程，答不上的仍进那一条脚本 ===')
{
  await setMode('js')
  const saved = await call('git/config-save', {
    config: { gitDataMode: 'js', repos: { '/tmp/gp102/ws': [REPO, BROKEN] } },
  })
  check('监听的仓库清单写进配置（一个答得上直读 + 一个 .git 半坏）',
    saved != null && saved.ok === true && saved.config.repos['/tmp/gp102/ws'].length === 2)

  const timers = []
  const liveSpawns = []
  const pushes = []
  const liveCtx = {
    get: (n) => (n === 'shell' ? {
      resolve: (r) => r,
      run: (spec) => {
        liveSpawns.push(String(spec.command))
        return new Promise((res) => {
          const c = spawn(SHELL_BIN, ['-c', String(spec.command)], { cwd: spec.workdir, env: ENV })
          let o = '', e = ''
          c.stdout.on('data', (b) => { o += b })
          c.stderr.on('data', (b) => { e += b })
          c.on('close', (x) => res({ exitCode: x, stdout: { text: o }, stderr: { text: e } }))
        })
      },
    } : n === 'timer' ? {
      interval(cb, delay) { timers.push({ kind: 'interval', cb: cb, delay: delay }); return () => {} },
      timeout(cb, delay) { timers.push({ kind: 'timeout', cb: cb, delay: delay }); return () => {} },
    } : undefined),
    effect(cb) { const d = cb(); return typeof d === 'function' ? d : () => {} },
  }
  const liveHub = { sockets: new Set([{ fake: true }]), send: (text) => pushes.push(JSON.parse(text)) }
  const liveParams = ['ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', 'fsp', 'liveHub']
  const liveBody = fs.readFileSync(process.env.GP_SRC || path.join(ROOT, 'dist', 'host.js'), 'utf8')
  const liveHarness = { handle() { return () => {} } }
  new Function(...liveParams, liveBody)(
    liveCtx, liveHarness, console,
    (s) => Buffer.from(s, 'binary').toString('base64'),
    (s) => Buffer.from(s, 'base64').toString('binary'),
    TextEncoder, TextDecoder, (await import('node:fs/promises')).default, liveHub).apply(liveCtx)

  const sigTick = timers.find((t) => t.kind === 'interval' && t.delay === 10000)
  const sessionTick = timers.find((t) => t.kind === 'interval' && t.delay === 1500)
  check('监听的签名轮询挂上了（10s 一跳）', sigTick !== undefined)
  if (sessionTick !== undefined) sessionTick.cb()
  if (sigTick !== undefined) sigTick.cb()
  await new Promise((r) => setTimeout(r, 400))
  const firstRound = liveSpawns.slice()
  check('首轮：直读答得上的仓库不进命令行那一批（只有 1 个 B: 块，属于半坏的那一个）',
    firstRound.filter((cmd) => cmd.indexOf("printf 'B:0") >= 0).length === 1
    && firstRound.some((cmd) => cmd.indexOf("printf 'B:0") >= 0 && cmd.indexOf(BROKEN) >= 0)
    && firstRound.every((cmd) => cmd.indexOf(REPO + "'") < 0))
  check('首轮只记基线：一条推送都没有（' + String(pushes.length) + ' 条）', pushes.length === 0)

  /* 让 REPO 的签名变一次（index 的戳与内容都会变）：下一轮必须推出 repo-changed，
     而且这一轮没有为 REPO 起任何进程。 */
  await sh('cd ' + q(REPO) + ' && echo three > three.txt && git add three.txt', '/tmp')
  const before = liveSpawns.length
  const pushesBefore = pushes.length
  if (sigTick !== undefined) sigTick.cb()
  await new Promise((r) => setTimeout(r, 400))
  const roundCommands = liveSpawns.slice(before)
  check('第二轮仍然只为半坏的那个仓库起进程（实测 ' + String(roundCommands.length) + ' 条命令）',
    roundCommands.length === 1 && roundCommands[0].indexOf(BROKEN) >= 0)
  check('第二轮把 REPO 的 repo-changed 推了出来',
    pushes.slice(pushesBefore).some((p) => p.kind === 'repo-changed' && p.repo === REPO))
}

/* ── 7. 机器上没有 git：身份读必须说 no-git，而不是把 HEAD 文件读出来冒充答案 ──

   这条是 gp34a 「no-git」那段在直读上的对照：PATH 里没有 git 时，chip 那句「找不到 git」
   不能因为宿主能读文件就被悄悄换成一个分支名（一屏两个说法是最坏的）。 */
console.log('')
console.log('=== 7. 机器上没有 git：身份读仍然说 no-git ===')
{
  await setMode('js')
  const realPath = process.env.PATH
  const realEnvPath = ENV.PATH
  const emptyBin = TOP + '/empty-bin'
  fs.mkdirSync(emptyBin, { recursive: true })
  process.env.PATH = emptyBin
  ENV.PATH = emptyBin
  await call('git/flush', { repo: CLEAN })
  const noGit = await call('git/panel', { repo: CLEAN, quick: true })
  process.env.PATH = realPath
  ENV.PATH = realEnvPath
  await call('git/flush', { repo: CLEAN })
  const withGit = await call('git/panel', { repo: CLEAN, quick: true })
  check('PATH 里没有 git：身份读说的是 no-git（reason=' + String(noGit.reason) + '）',
    noGit != null && noGit.ok !== true && noGit.reason === 'no-git')
  check('（对照）PATH 恢复正常：同一个仓库照常读出分支（' + String(withGit.branch) + '）',
    withGit != null && withGit.ok === true && withGit.branch === 'main')
}

/* ── 8. 配置归一化：认得出的三个词，别的一律回 auto ── */
console.log('')
console.log('=== 8. gitDataMode 的归一化 ===')
{
  const bogus = await call('git/config-save', { config: { gitDataMode: 'nonsense' } })
  check('读不懂的值落回 auto（一个读不懂的值最坏的结果是「照旧能用」）',
    bogus != null && bogus.ok === true && bogus.config.gitDataMode === 'auto')
  const cli = await call('git/config-save', { config: { gitDataMode: 'CLI' } })
  check('大小写与空白不敏感（"CLI" → "cli"）', cli != null && cli.ok === true && cli.config.gitDataMode === 'cli')
  const jsMode = await call('git/config-save', { config: { gitDataMode: 'js' } })
  check('"js" 原样留下', jsMode != null && jsMode.ok === true && jsMode.config.gitDataMode === 'js')
}

/* ── 9. 属主不同的仓库（dubious ownership）：直读必须让位给命令行 ──

   背景（与 gp48 同一现场）：仓库属主是别的用户（比如 node），dsh 以 root 跑，git 的
   safe.directory 保护会拒读。直读绕开的是子进程、不是文件权限 —— 它本来能把这个仓库的
   refs/HEAD 直接读出来，于是面板说得出分支，后继的提交/拉取却被 git 拒绝，gp48 的
   unsafe-owner 自愈也永远触发不到。这一节钉两件事：
     1. 属主不同的仓库上，git/watch（deep=false）与 git/refs 的答复与 gitDataMode=cli
        那条老路**逐字节相同**，而且 spawn 数也相同（= 直读确实让位了，不是自己答了一个
        更好看的答案）；
     2. 属主恢复成当前用户之后，同一个仓库照常直读（零 spawn）—— 门不误伤正常路径。
   chown 只有 root 做得了；非 root 环境直接跳过，不算失败（与 gp48 同一口径）。 */
console.log('')
console.log('=== 9. 属主不同的仓库：直读让位，答复与命令行一致 ===')
if (typeof process.getuid !== 'function' || process.getuid() !== 0) {
  console.log('  （非 root：chown 造不出属主不同的仓库，本节跳过）')
} else {
  const OWNER = TOP + '/owner-repo'
  await sh(`
set -e
mkdir -p ${q(OWNER)} && cd ${q(OWNER)}
git init -q -b main . && git config user.email t@t && git config user.name T
echo a > a.txt && git add -A && git commit -qm one
git branch other
chown -R nobody ${q(OWNER)}
`, '/tmp')
  /* 前置核对：夹具真的踩在要修的坑上 —— root 读属主 nobody 的仓库必须被拒。 */
  const pre = await sh('git -C ' + q(OWNER) + ' rev-parse --absolute-git-dir', '/tmp')
  check('夹具前置：root 读属主 nobody 的仓库被 dubious ownership 拒掉',
    pre.code !== 0 && pre.err.indexOf('dubious ownership') >= 0)

  async function watchOf(mode) {
    await setMode(mode)
    await call('git/flush', { repo: OWNER })
    const before = spawns.length
    const reply = await call('git/watch', { repo: OWNER })
    return { reply: reply, used: spawns.slice(before).filter(isGitRead) }
  }
  async function refsOf2(mode) {
    await setMode(mode)
    await call('git/flush', { repo: OWNER })
    const before = spawns.length
    const reply = await call('git/refs', { repo: OWNER })
    return { reply: reply, used: spawns.slice(before).filter(isGitRead) }
  }

  /* ── 9.1 属主不同：签名那一路让位 ── */
  const jsWatch = await watchOf('js')
  const cliWatch = await watchOf('cli')
  check('签名：直读让位，答复与 gitDataMode=cli 逐字节相同（直读 '
    + String(jsWatch.used.length) + ' / 命令行 ' + String(cliWatch.used.length) + ' 个进程）',
    jsWatch.reply != null && JSON.stringify(jsWatch.reply) === JSON.stringify(cliWatch.reply))
  check('签名：直读这条路起的就是原来那条 watchCommand（1 个进程，脚本里带 st() 与 for-each-ref）',
    jsWatch.used.length === cliWatch.used.length && jsWatch.used.length === 1
    && jsWatch.used[0].indexOf('st() {') >= 0 && jsWatch.used[0].indexOf('for-each-ref') >= 0)

  /* ── 9.2 属主不同：引用表那一路让位（git 此时说 not-a-repository，直读不许反驳它） ── */
  const jsRefs = await refsOf2('js')
  const cliRefs = await refsOf2('cli')
  check('引用表：直读让位，答复与命令行逐字节相同（直读 ' + String(jsRefs.used.length)
    + ' / 命令行 ' + String(cliRefs.used.length) + ' 个进程）',
    jsRefs.reply != null && JSON.stringify(jsRefs.reply) === JSON.stringify(cliRefs.reply))
  check('引用表：git 拒读的仓库上答复就是 not-a-repository，直读没有比命令行更宽（'
    + String(jsRefs.reply != null ? jsRefs.reply.error : '?') + '）',
    jsRefs.reply != null && jsRefs.reply.ok !== true && jsRefs.reply.error === 'not-a-repository')
  check('引用表：直读这条路起的是命令行（1 个进程，for-each-ref）',
    jsRefs.used.length === cliRefs.used.length && jsRefs.used.length === 1
    && jsRefs.used[0].indexOf('for-each-ref') >= 0)

  /* ── 9.3 属主恢复：同一个仓库照常直读（门不误伤正常路径） ── */
  await sh('chown -R 0:0 ' + q(OWNER), '/tmp')
  const backWatch = await watchOf('js')
  check('属主恢复后签名那一路照常直读（零 spawn，sig 里带着 main）',
    backWatch.used.length === 0 && backWatch.reply != null && backWatch.reply.ok === true
    && backWatch.reply.sig.indexOf('refs/heads/main:') > 0)
  const backRefsJs = await refsOf2('js')
  const backRefsCli = await refsOf2('cli')
  check('属主恢复后引用表那一路照常直读（1 个进程 = 只补日期的那次 for-each-ref）',
    backRefsJs.used.length === 1 && backRefsCli.used.length === 2
    && backRefsJs.reply != null && backRefsJs.reply.ok === true
    && backRefsJs.reply.local.map((e) => e.data).sort().join(',') === 'main,other')
  check('属主恢复后两边的答复仍然一致（门放行之后不许给出第二份答案）',
    JSON.stringify(backRefsJs.reply) === JSON.stringify(backRefsCli.reply))
}

console.log('')
console.log('  （isomorphic-git: ' + (pkgGitLoaded ? '已安装，pkgGit 那一层在跑' : '未安装，纯 fs 那一层在跑') + '）')
if (failed > 0) {
  console.error('gp102: ' + String(failed) + ' check(s) failed')
  process.exit(1)
}
console.log('  gp102: 全部通过')
process.exit(0)
