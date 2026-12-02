#!/usr/bin/env node
/* The gp3x suites are one shared harness plus a body, and the benchmarks are
   the same shape. This glues them, with the newline the earlier by-hand
   concatenation happened to get away with not having.

   Same contract as build.mjs: the generated file is an artifact, its sources are
   the `.part` and the `-body`, and `--check` says whether the artifact on disk
   still matches them. run-all.mjs asks both before it trusts a green run — a
   body edited without re-gluing would otherwise leave the suite asserting what
   the body said last time, and nothing inside a suite can see that.

   Like every build product the glued suites land under dist/ — dist/test/ —
   so the tracked test/ tree holds sources (bodies, harness) only. A suite at
   dist/test/ keeps reading the bridge client half one directory up, exactly
   as a suite at test/ used to read it at the root. */

import fs from 'node:fs'
import path from 'node:path'

const HERE = path.dirname(new URL(import.meta.url).pathname)
/* One level up from test/, beside dist/host.js and dist/client.js. */
const DIST_TEST = path.join(HERE, '..', 'dist', 'test')

export const SUITES = [
  ['gp37-body.mjs', 'gp37-logpanel-test.mjs'],
  ['gp38-body.mjs', 'gp38-flyout-test.mjs'],
  ['gp39-body.mjs', 'gp39-session-test.mjs'],
  ['gp40-body.mjs', 'gp40-refactor-test.mjs'],
  ['gp41-body.mjs', 'gp41-watch-test.mjs'],
  ['gp42-body.mjs', 'gp42-diff-test.mjs'],
  ['gp43-body.mjs', 'gp43-settings-test.mjs'],
  ['gp44-body.mjs', 'gp44-shared-test.mjs'],
  ['gp45-body.mjs', 'gp45-actions-test.mjs'],
  ['gp46-body.mjs', 'gp46-panelbounds-test.mjs'],
  ['gp47-body.mjs', 'gp47-conflict-test.mjs'],
  ['gp49-body.mjs', 'gp49-config-test.mjs'],
  ['gp50-body.mjs', 'gp50-client-test.mjs'],
  ['gp51-body.mjs', 'gp51-client-test.mjs'],
  ['gp52-body.mjs', 'gp52-complete-badge-test.mjs'],
  ['gp53-body.mjs', 'gp53-client-test.mjs'],
  ['gp56-body.mjs', 'gp56-client-test.mjs'],
  ['gp57-body.mjs', 'gp57-client-test.mjs'],
  ['gp58-body.mjs', 'gp58-client-test.mjs'],
  ['gp60-body.mjs', 'gp60-client-test.mjs'],
  ['gp61-body.mjs', 'gp61-client-test.mjs'],
  ['gp62-body.mjs', 'gp62-client-test.mjs'],
  ['gp63-body.mjs', 'gp63-client-test.mjs'],
  ['gp67-body.mjs', 'gp67-client-test.mjs'],
  ['gp74-body.mjs', 'gp74-client-test.mjs'],
  ['gp75-body.mjs', 'gp75-client-test.mjs'],
  ['gp80-body.mjs', 'gp80-client-test.mjs'],
  ['gp81-body.mjs', 'gp81-client-test.mjs'],
  ['gp82-body.mjs', 'gp82-client-test.mjs'],
  ['gp91-body.mjs', 'gp91-client-test.mjs'],
  ['gp95-body.mjs', 'gp95-commitchecked-test.mjs'],
  ['gp99-body.mjs', 'gp99-diffall-partial-test.mjs'],
  ['gp105-diffcols-body.mjs', 'gp105-diff-cols-test.mjs'],
  ['gp106-detail-copy-body.mjs', 'gp106-detail-copy-test.mjs'],
  ['gp107-clock-visibility-body.mjs', 'gp107-clock-visibility-test.mjs'],
  ['gp108-sync-chip-body.mjs', 'gp108-sync-chip-test.mjs'],
  ['bench-body.mjs', 'bench.mjs'],
  ['bench-branch-body.mjs', 'bench-branch.mjs'],
]

export function render(body) {
  const harness = fs.readFileSync(path.join(HERE, 'gp37-harness.part'), 'utf8')
  return harness + '\n' + fs.readFileSync(path.join(HERE, body), 'utf8')
}

export function buildAll(write) {
  const report = []
  for (const [body, out] of SUITES) {
    const next = render(body)
    const file = path.join(DIST_TEST, out)
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    const stale = current !== next
    if (write && stale) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, next)
    }
    report.push({ out: 'dist/test/' + out, stale: stale, bytes: Buffer.byteLength(next) })
  }
  return report
}

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)
if (invokedDirectly) {
  const check = process.argv.indexOf('--check') >= 0
  const report = buildAll(check !== true)
  let bad = 0
  for (const row of report) {
    const state = row.stale ? (check ? 'STALE' : 'written') : 'current'
    if (check && row.stale) bad += 1
    console.log(row.out.padEnd(24) + state.padEnd(9) + String(row.bytes).padStart(9) + ' bytes')
  }
  if (bad > 0) {
    console.error('suites: ' + String(bad) + ' generated file(s) are not up to date — run `node test/build-suites.mjs`')
    process.exit(1)
  }
}
