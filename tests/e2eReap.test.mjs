import assert from 'node:assert/strict'
import test from 'node:test'

import { leftoverTargets } from '../e2e/harness.mjs'

/**
 * Which processes the e2e harness may kill.
 *
 * This rule runs before every launch, and getting it wrong would close the
 * application the reader is using — so the decision is pure and checked here
 * rather than trusted to a `ps` invocation in a sandbox.
 */

const APP = '/Applications/Study Chat.app/Contents/MacOS/Study Chat'
const DEV = '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron out/main/index.js'
const E2E =
  '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron out-e2e/main/index.js --no-sandbox --user-data-dir=/tmp/aside-e2e/smoke-abcd/chromium'
const HELPER =
  '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron Helper (Renderer).app/Contents/MacOS/Electron Helper --user-data-dir=/tmp/aside-e2e/smoke-abcd/chromium'

const listingOf = (...lines) =>
  lines.map((line, index) => `${1000 + index} ${line}`).join('\n')

test('只认 out-e2e 且 userData 在 /tmp/aside-e2e 下的 Electron', () => {
  const listing = listingOf(APP, DEV, E2E, HELPER)
  assert.deepEqual(leftoverTargets(listing), [1002, 1003])
})

test('用户正在用的应用、dev 实例和普通命令都不碰', () => {
  const listing = listingOf(
    APP,
    DEV,
    '/usr/bin/grep --user-data-dir=/tmp/aside-e2e/x',
    '/bin/zsh -c node /tmp/aside-e2e/thing'
  )
  assert.deepEqual(leftoverTargets(listing), [])
})

test('自己的进程不会被杀', () => {
  const listing = listingOf(E2E)
  assert.deepEqual(leftoverTargets(listing, { self: 1000 }), [])
  assert.deepEqual(leftoverTargets(listing, { self: 7 }), [1000])
})

test('pid 不是数字的行直接跳过', () => {
  // The second line has no pid at all; only the numbered one is a candidate.
  assert.deepEqual(leftoverTargets(`pid ${E2E}\n${E2E}`), [])
  assert.deepEqual(leftoverTargets(`nope ${E2E}\n1001 ${E2E}`), [1001])
})
