import assert from 'node:assert/strict'
import test from 'node:test'

import { leftoverTargets } from '../e2e/harness.mjs'

/**
 * Which processes the e2e harness may kill.
 *
 * This rule runs before every launch, and getting it wrong would either close
 * the application the reader is using or SIGKILL another worker's live test —
 * so the decision is pure and checked here rather than trusted to a `pgrep`
 * invocation in a sandbox.
 *
 * A leftover is a process whose launcher died: launchd adopts it, so its ppid
 * is 1. Anything whose parent is still there belongs to a run in progress.
 */

const APP = '/Applications/Study Chat.app/Contents/MacOS/Study Chat'
const DEV = '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron out/main/index.js'
const E2E =
  '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron out-e2e/main/index.js --no-sandbox --user-data-dir=/tmp/aside-e2e/smoke-abcd/chromium'
const HELPER =
  '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron Helper (Renderer).app/Contents/MacOS/Electron Helper --user-data-dir=/tmp/aside-e2e/smoke-abcd/chromium'

/** `pid ppid command` lines, as both `ps` and the harness's pgrep walk emit them. */
const listingOf = (...lines) =>
  lines.map(([pid, ppid, command]) => `${pid} ${ppid} ${command}`).join('\n')

test('ppid=1 的 Electron 是遗孤，会杀掉', () => {
  assert.deepEqual(leftoverTargets(listingOf([1001, 1, E2E])), [1001])
})

test('父进程还活着的 Electron 不碰（别的 worker 正在跑）', () => {
  // The test process 900 is still running: this app belongs to a live run.
  assert.deepEqual(leftoverTargets(listingOf([1001, 900, E2E])), [])
})

test('遗孤主进程的 Helper 一起杀，活进程的 Helper 不杀', () => {
  const orphan = [1001, 1, E2E]
  const orphanHelpers = [
    [1002, 1001, HELPER],
    [1003, 1001, `${HELPER} --type=utility`]
  ]
  const live = [2001, 900, E2E]
  // A live main whose helper was reparented should still be reaped: ppid 1 is
  // an orphan by itself, whichever process it was.
  const adoptedHelper = [2002, 1, HELPER]
  assert.deepEqual(
    leftoverTargets(listingOf(orphan, ...orphanHelpers, live, adoptedHelper)),
    [1001, 1002, 1003, 2002]
  )
})

test('自己的进程不会被杀', () => {
  assert.deepEqual(leftoverTargets(listingOf([1000, 1, E2E]), { self: 1000 }), [])
  assert.deepEqual(leftoverTargets(listingOf([1000, 1, E2E]), { self: 7 }), [1000])
})

test('用户正在用的应用、dev 实例、非 Electron 的遗孤都不碰', () => {
  assert.deepEqual(
    leftoverTargets(
      listingOf(
        [1001, 1, APP],
        [1002, 1, DEV],
        // A stray shell or test runner of ours is never a harness Electron.
        [1003, 1, '/usr/bin/grep --user-data-dir=/tmp/aside-e2e/x'],
        [1004, 1, '/bin/zsh -c node /tmp/aside-e2e/thing'],
        [1005, 1, '/opt/homebrew/bin/node --test e2e/perf/seek.e2e.mjs']
      )
    ),
    []
  )
})

test('pid 或 ppid 不是数字的行直接跳过', () => {
  // Neither line is `pid ppid command`; only the numbered one is a candidate.
  assert.deepEqual(leftoverTargets(`pid ${E2E}\n${E2E}`), [])
  assert.deepEqual(leftoverTargets(`nope ${E2E}\n1001 x ${E2E}\n1002 1 ${E2E}`), [1002])
})
