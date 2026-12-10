import assert from 'node:assert/strict'
import test from 'node:test'

import { leftoverTargets } from '../e2e/harness.mjs'

/**
 * Which processes the e2e harness may kill.
 *
 * This rule runs before every launch, and getting it wrong would close an app
 * another worker is running (or the one the reader is using) — so the decision
 * is pure and checked here rather than trusted to a `ps` invocation in a
 * sandbox.
 *
 * Several workers share the machine, each from its own `out-e2e-<name>`. A run
 * owns exactly the apps started from its own build directory; a leftover from
 * any other build belongs to someone else and is never a target.
 */

const APP = '/Applications/Study Chat.app/Contents/MacOS/Study Chat'
const DEV = '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron out/main/index.js'
const BUILD = '/repo/out-e2e/main'
const OTHER_BUILD = '/repo/out-e2e-someone-else/main'
const E2E = `/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron ${BUILD}/index.js --no-sandbox --user-data-dir=/tmp/aside-e2e/smoke-abcd/chromium`
const HELPER = `/repo/node_modules/electron/dist/Electron.app/Contents/Frameworks/Electron Helper (Renderer).app/Contents/MacOS/Electron Helper --type=renderer --app-path=${BUILD} --user-data-dir=/tmp/aside-e2e/smoke-abcd/chromium`

const OWN = { out: BUILD }
const listingOf = (...lines) => lines.map((line, index) => `${1000 + index} ${line}`).join('\n')

test('只认自己的 out-e2e 构建且 userData 在 /tmp/aside-e2e 下的 Electron', () => {
  const listing = listingOf(APP, DEV, E2E, HELPER)
  assert.deepEqual(leftoverTargets(listing, OWN), [1002, 1003])
})

test('用户正在用的应用、dev 实例和普通命令都不碰', () => {
  const listing = listingOf(
    APP,
    DEV,
    '/usr/bin/grep --user-data-dir=/tmp/aside-e2e/x',
    '/bin/zsh -c node /tmp/aside-e2e/thing'
  )
  assert.deepEqual(leftoverTargets(listing, OWN), [])
})

test('别的 worker 的构建目录不会被回收', () => {
  const other = E2E.replace(BUILD, OTHER_BUILD)
  const otherHelper = HELPER.replace(BUILD, OTHER_BUILD)
  assert.deepEqual(leftoverTargets(listingOf(other, otherHelper), OWN), [])
  // A prefix is not a match: `out-e2e-someone-else/main` is not ours.
  assert.deepEqual(leftoverTargets(listingOf(E2E, other), OWN), [1000])
})

test('自己的构建目录会被回收', () => {
  assert.deepEqual(leftoverTargets(listingOf(E2E), OWN), [1000])
  assert.deepEqual(leftoverTargets(listingOf(HELPER), OWN), [1000])
})

test('自己的进程不会被杀', () => {
  assert.deepEqual(leftoverTargets(`${process.pid} ${E2E}`, OWN), [])
  const listing = listingOf(E2E)
  assert.deepEqual(leftoverTargets(listing, { ...OWN, self: 1000 }), [])
  assert.deepEqual(leftoverTargets(listing, { ...OWN, self: 7 }), [1000])
})

test('pid 不是数字的行直接跳过', () => {
  // The second line has no pid at all; only the numbered one is a candidate.
  assert.deepEqual(leftoverTargets(`pid ${E2E}`, OWN), [])
  assert.deepEqual(leftoverTargets(`nope ${E2E}\n1001 ${E2E}`, OWN), [1001])
})
