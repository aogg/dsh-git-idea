#!/usr/bin/env node
/* gp96 — git/branch-upstream（修改跟踪分支 / 取消跟踪）的宿主半套件。
 *
 * 缺陷钉子：客户端（src/client/80-panel.js 的 ctxSetUpstream）发的是
 *   { name: <本地分支名>, upstream: { remote, branch } }   绑定
 *   { name: <本地分支名>, unset: true }                     取消跟踪
 * 而宿主 78-actions.js 的 branchUpstreamRun 读到的是 input.branch —— 请求体里没有
 * 这个字段，于是本地分支名恒为空，每一次「修改跟踪分支…」都返回
 *   { ok:false, error:'bad-value', stderr:'需要一个合法的本地分支名…' }
 * 面板顶部那条黄条就是它的 stderr。三处代码互证：客户端发 name、80-rpc.js 原样透
 * 传、宿主读 branch。
 *
 * 修法（方案甲）：宿主改读 input.name（本文件 branchRenameRun 与 80-rpc.js 的
 * git/branch-delete 都用 name，是这个项目「本地分支名」的字段惯例；而在这个接口里
 * branch 还与 upstream.branch（上游分支名）撞名），input.branch 保留为兼容别名 ——
 * 给了 name 就只认 name，没给 name 才读 branch。
 *
 * 本套件钉五层（真仓库 + 真 shell，argv 由宿主拼、git 真执行）：
 *   1. name 设上游成功：答复 ok:true 且 setUpstream 与请求一致，git 的上游真改了；
 *   2. branch 旧别名照样成功（兼容不倒退）；
 *   3. name + unset:true 取消跟踪成功，git 侧上游真的没了；
 *   4. 两个字段都给时 name 优先（branch 被无视，另一个分支的上游一个字节不动）；
 *   5. 空名 / 前导 - / 控制字符 / 两个字段都没给：一律 error:'bad-value'，且拒绝时
 *      仓库状态一个字节没变（refs 与 .git/config 的字节比对），一次 git 都没跑。
 *
 * 跑法：node test/gp96-branch-upstream-host-test.mjs（GP_SRC 指向要测的 host 拼接
 * 产物；手动跑时读 dist/host.js —— 用 node build.mjs 现拼一份）。 */

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const body = fs.readFileSync(process.env.GP_SRC || new URL('../dist/host.js', import.meta.url).pathname, 'utf8')

let failed = 0
const check = (label, value) => {
  if (value !== true) failed += 1
  console.log('  ' + (value ? '✓' : '✗') + ' ' + label)
}

/* ── fixture：bare origin + 一个带两条分支的真仓库，全部落在 /tmp ──
 * HOME / GIT_CONFIG_GLOBAL / SYSTEM 压进临时目录：不读宿主机全局 git 配置，
 * 也就不会被别人的 user.name / core.editor 影响。 */
const TOP = '/tmp/gp96-top'
const R = TOP + '/repo'
const O = TOP + '/origin.git'
const HOME = '/tmp/gp96-home'
const GLOBAL = HOME + '/.gitconfig'
const ENV = Object.assign({}, process.env, {
  HOME: HOME, DSH_HOME: HOME + '/.dsh',
  GIT_CONFIG_GLOBAL: GLOBAL, GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
})

function sh(cmd, cwd) {
  return new Promise((res) => {
    const c = spawn('sh', ['-c', cmd], { cwd: cwd, env: ENV })
    let o = '', e = ''
    c.stdout.on('data', (b) => { o += b })
    c.stderr.on('data', (b) => { e += b })
    c.on('error', (er) => res({ code: null, out: o, err: String(er.message) }))
    c.on('close', (x) => res({ code: x, out: o, err: e }))
  })
}

/* 一份新的宿主实例：shell 层把 spec.command 原样交给 sh -c（cwd = spec.workdir），
 * spy 记下每条命令 —— 「拒绝了就一次 git 都没跑」要拿它作证。 */
function makeHost(spy) {
  function runShell(spec) {
    if (spy !== undefined) spy.push({ command: spec.command, workdir: spec.workdir })
    return new Promise((res) => {
      const c = spawn('sh', ['-c', spec.command], { cwd: spec.workdir, env: ENV })
      let o = '', e = ''
      c.stdout.on('data', (b) => { o += b })
      c.stderr.on('data', (b) => { e += b })
      c.on('error', (er) => res({ exitCode: null, stdout: { text: o }, stderr: { text: String(er.message) } }))
      c.on('close', (x) => res({ exitCode: x, stdout: { text: o }, stderr: { text: e } }))
    })
  }
  const handlers = new Map()
  const ctx = {
    get: (n) => (n === 'shell' ? { resolve: (r) => r, run: runShell } : undefined),
    effect(cb) { const d = cb(); return typeof d === 'function' ? d : () => {} },
  }
  const harness = { handle(n, f) { handlers.set(n, f); return () => {} } }
  new Function('ctx', 'harness', 'console', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', body)(
    ctx, harness, console, (s) => Buffer.from(s, 'binary').toString('base64'),
    (s) => Buffer.from(s, 'base64').toString('binary'), TextEncoder, TextDecoder).apply(ctx)
  return (n) => handlers.get(n)
}

/* 一个分支现在的上游（git 自己的答案，不是配置里猜的）：没有上游答空串。 */
const upstreamOf = async (branch) => {
  const r = await sh('git rev-parse --abbrev-ref --symbolic-full-name ' + branch + '@{u}', R)
  return r.code === 0 ? r.out.trim() : ''
}

/* 仓库「现场」的字节指纹：本地分支的 refs（含上游）与 .git/config 全文。
 * 拒绝类断言靠它 —— 只要有一个字节变了就对不上。 */
const stateOf = async () => {
  const refs = await sh("git for-each-ref --format='%(refname) %(objectname) %(upstream)' refs/heads", R)
  return refs.out + '\n@@config@@\n' + fs.readFileSync(path.join(R, '.git/config'), 'utf8')
}

await sh('rm -rf ' + TOP + ' ' + HOME + ' && mkdir -p ' + HOME + ' ' + R)
const setup = await sh(
  'cd ' + R + ' && git init -q -b main'
  + ' && git config user.email t@t && git config user.name T'
  + " && printf 'a\\n' > a.txt && git add -A && git commit -qm first"
  + ' && git clone -q --bare . ' + O
  + ' && git remote add origin ' + O
  + ' && git push -q -u origin main'
  /* feature 从本地 main 起：git 不给它上游（要的正是「还没有上游」的起点）。 */
  + " && git checkout -q -b feature && printf 'f\\n' > f.txt && git add -A && git commit -qm feat"
  + ' && git push -q origin feature'
  + ' && git checkout -q main'
  /* main 故意绑到 origin/feature：第 4 节要能分辨「改的是 feature 还是 main」。 */
  + ' && git branch --set-upstream-to=origin/feature main >/dev/null',
  '/tmp')
if (setup.code !== 0) {
  console.error('fixture 建不起来：' + setup.err)
  process.exit(1)
}

const spy = []
const H = makeHost(spy)
const call = async (payload) => await H('git/branch-upstream')(Object.assign({ sessionId: 's96', repo: R }, payload))

console.log('')
console.log('=== 1. name 设上游：答复 ok:true，git 的上游真改了 ===')
{
  const reply = await call({ name: 'feature', upstream: { remote: 'origin', branch: 'main' } })
  check('答复 ok:true（实际 ok=' + reply.ok + ' exitCode=' + reply.exitCode
    + ' error=' + String(reply.error) + '）',
    reply.ok === true && reply.exitCode === 0)
  check('答复 setUpstream 与请求一致：{remote:"origin", branch:"main"}',
    reply.setUpstream != null && reply.setUpstream.remote === 'origin' && reply.setUpstream.branch === 'main')
  check('git 侧上游真变了：feature@{u} = origin/main（实际 ' + ((await upstreamOf('feature')) || '（没有上游）') + '）',
    (await upstreamOf('feature')) === 'origin/main')
  check('拼出来的命令就是 --set-upstream-to=origin/main feature',
    typeof reply.command === 'string'
    && reply.command.indexOf('--set-upstream-to=origin/main') >= 0
    && / feature$/.test(reply.command))
  check('答复带回来的命令是 git branch 那一条（命令页靠它认出这次做了什么）',
    typeof reply.command === 'string' && reply.command.indexOf('git branch') === 0)
}

console.log('')
console.log('=== 2. branch 旧别名照样成功（兼容不倒退）===')
{
  const reply = await call({ branch: 'feature', upstream: { remote: 'origin', branch: 'feature' } })
  check('旧形状 {branch, upstream} 仍然 ok:true（实际 ok=' + reply.ok
    + ' error=' + String(reply.error) + '）', reply.ok === true)
  check('setUpstream = {remote:"origin", branch:"feature"}',
    reply.setUpstream != null && reply.setUpstream.remote === 'origin' && reply.setUpstream.branch === 'feature')
  check('git 侧跟着换了：feature@{u} = origin/feature',
    (await upstreamOf('feature')) === 'origin/feature')
}

console.log('')
console.log('=== 3. name + unset:true 取消跟踪 ===')
{
  const reply = await call({ name: 'feature', unset: true })
  check('答复 ok:true（实际 ok=' + reply.ok + ' exitCode=' + reply.exitCode
    + ' error=' + String(reply.error) + '）', reply.ok === true && reply.exitCode === 0)
  check('git 侧上游真的没了：feature@{u} 读不出来（实际 ' + ((await upstreamOf('feature')) || '（没有上游）') + '）',
    (await upstreamOf('feature')) === '')
  check('命令是 --unset-upstream feature',
    typeof reply.command === 'string' && reply.command.indexOf('branch --unset-upstream feature') >= 0)
  check('取消跟踪后答复上没有 setUpstream（这次没绑，不含糊）', reply.setUpstream === undefined)
}

console.log('')
console.log('=== 4. 两个字段都给：name 优先，branch 被无视，另一个分支的上游不动 ===')
{
  const mainBefore = await upstreamOf('main')
  const reply = await call({
    name: 'feature', branch: 'main',
    upstream: { remote: 'origin', branch: 'main' },
  })
  check('答复 ok:true（name 生效，不是 bad-value）', reply.ok === true)
  check('动的是 name 那条分支：feature@{u} = origin/main',
    (await upstreamOf('feature')) === 'origin/main')
  check('branch 那条分支一个字节没动：main@{u} 仍是 ' + (mainBefore || '（没有上游）'),
    (await upstreamOf('main')) === mainBefore)
}

console.log('')
console.log('=== 5. 非法名一律拒且现场不变（refs 与 .git/config 字节比对）===')
{
  const bads = [
    { label: '空串 name', payload: { name: '', upstream: { remote: 'origin', branch: 'main' } } },
    { label: '只有空白 name', payload: { name: '   ', upstream: { remote: 'origin', branch: 'main' } } },
    { label: '以 - 开头', payload: { name: '-feature', upstream: { remote: 'origin', branch: 'main' } } },
    { label: '含控制字符', payload: { name: 'fea\u0001ture', upstream: { remote: 'origin', branch: 'main' } } },
    { label: '两个字段都没给', payload: { upstream: { remote: 'origin', branch: 'main' } } },
    { label: '空名 + unset', payload: { name: '', unset: true } },
    { label: '非法 name + unset', payload: { name: '-x', unset: true } },
  ]
  for (const one of bads) {
    const before = await stateOf()
    const marks = spy.length
    const reply = await call(one.payload)
    const after = await stateOf()
    const ran = spy.slice(marks).filter((c) => /git 'branch'/.test(c.command))
    check(one.label + '：ok:false + error:"bad-value"（实际 error=' + String(reply.error) + '）',
      reply.ok === false && reply.error === 'bad-value')
    check(one.label + '：stderr 是那句人话（面板黄条上看到的就是它）',
      typeof reply.stderr === 'string' && reply.stderr.indexOf('需要一个合法的本地分支名') === 0)
    check(one.label + '：仓库状态一个字节没变，一次 git branch 都没跑'
      + '（实际命令 ' + String(ran.length) + ' 条）',
      before === after && ran.length === 0)
  }
  check('这一节跑完 feature 的上游仍是第 4 节绑的 origin/main（拒绝没有副作用）',
    (await upstreamOf('feature')) === 'origin/main')
}

console.log('')
if (failed > 0) {
  console.log('✗ ' + String(failed) + ' 条不符合预期')
  process.exit(1)
}
console.log('（gp96 全部通过）')
