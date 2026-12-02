import assert from 'node:assert/strict'
import test from 'node:test'

import { leftoverLines, leftoverTargets } from '../e2e/harness.mjs'
import { E2E_DIR } from '../e2e/fixtures.mjs'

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

/**
 * The listing those decisions are made on: `leftoverLines` stitches three
 * `pgrep` answers into `pid ppid command` lines, and everything above is only
 * as true as that stitch. A parse that reads the command as the pid, or writes
 * the wrong parent in the middle column, leaves `leftoverTargets` green on
 * hand-written lines while the reaper stops killing anything real.
 *
 * The answers below are the shapes `pgrep -lf` prints on this machine: `pid`
 * then the whole command line (the Electron binary, its script, the profile
 * path), one line per process, nothing for a pid that has no children.
 */
const ELECTRON = '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'
const PROFILE = `${E2E_DIR}/smoke-abcd/chromium`
const MAIN = `${ELECTRON} out-e2e/main/index.js --user-data-dir=${PROFILE}`
const RENDERER = `${ELECTRON} Helper (Renderer) --type=renderer --user-data-dir=${PROFILE}`
const GPU = `${ELECTRON} Helper (GPU) --type=gpu-process --user-data-dir=${PROFILE}`
const PLUGIN = `${ELECTRON} Helper (Plugin) --type=utility --user-data-dir=${PROFILE}`
const UTILITY = `${ELECTRON} Helper --type=utility --user-data-dir=${PROFILE}`

/** A stand-in for the real `pgrep`: answers `-P <parent> -lf <dir>` from a tree. */
function pgrepFrom(tree) {
  const calls = []
  const pgrep = (args) => {
    calls.push(args)
    return tree[Number(args[1])] ?? []
  }
  pgrep.calls = calls
  return pgrep
}

/** `pid ppid command` back into rows, which is what the assertions are about. */
const rowsOf = (listing) =>
  listing
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [pid, ppid, ...rest] = line.split(/\s+/)
      return { pid: Number(pid), ppid: Number(ppid), command: rest.join(' ') }
    })

const line = (pid, command) => `${pid} ${command}`

test('leftoverLines 把 pgrep 的回答拼成 pid ppid command，并带着父子关系', () => {
  // One run whose launcher died (ppid 1 at the root), a helper adopted on its
  // own, and a helper tree under each — the three levels the walk allows.
  const pgrep = pgrepFrom({
    1: [line(1001, MAIN), line(1002, GPU)],
    1001: [line(1003, RENDERER), line(1004, PLUGIN)],
    1002: [line(1005, UTILITY)]
  })
  const listing = leftoverLines(pgrep, { dir: E2E_DIR })

  assert.deepEqual(rowsOf(listing), [
    { pid: 1001, ppid: 1, command: MAIN },
    { pid: 1002, ppid: 1, command: GPU },
    // Under an orphan main: the parent is still running, the launcher is not.
    { pid: 1003, ppid: 1001, command: RENDERER },
    { pid: 1004, ppid: 1001, command: PLUGIN },
    { pid: 1005, ppid: 1002, command: UTILITY }
  ])
  // The listing is the argument of the decision, and the ids are the same.
  assert.deepEqual(leftoverTargets(listing), [1001, 1002, 1003, 1004, 1005])
  // Every query names the profile folder the run writes to.
  assert.ok(pgrep.calls.length >= 3)
  for (const args of pgrep.calls) {
    assert.equal(args[0], '-P')
    assert.deepEqual(args.slice(2), ['-lf', E2E_DIR], `pgrep 的查询没有带目录：${args.join(' ')}`)
  }
})

test('活父进程下的 Electron 不是遗孤：中间那一列是问过的 pid，不是 1', () => {
  // The adopted process is not always an Electron: here a stray runner under the
  // profile path (ppid 1) still has a live child. The child's middle column has
  // to be 2001 — if every root row were written as `ppid 1`, somebody else's
  // running app would be reaped as an orphan of a dead run.
  const pgrep = pgrepFrom({
    1: [line(2001, `/usr/bin/grep --user-data-dir=${PROFILE}`)],
    2001: [line(2002, MAIN)]
  })
  const listing = leftoverLines(pgrep, { dir: E2E_DIR })
  assert.deepEqual(rowsOf(listing), [
    { pid: 2001, ppid: 1, command: `/usr/bin/grep --user-data-dir=${PROFILE}` },
    { pid: 2002, ppid: 2001, command: MAIN }
  ])
  assert.deepEqual(leftoverTargets(listing), [])
})

test('leftoverLines 遇到坏行不抛错，也不把坏行当成目标', () => {
  // Shapes a truncated or garbled pgrep output can have: a header-like line, a
  // line with no command at all, empty and whitespace-only lines.
  const pgrep = pgrepFrom({
    1: [
      '',
      '   ',
      `pid ${PROFILE}`,
      '1009',
      // A real line after the junk: the parse has to recover, not give up.
      line(1001, MAIN)
    ]
  })
  let listing
  assert.doesNotThrow(() => {
    listing = leftoverLines(pgrep, { dir: E2E_DIR })
  })
  assert.ok(listing.includes('1001 1 '), `坏行把后面的好行一起丢了：${listing}`)
  // Nothing without a numbered pid and an Electron main in an e2e profile is a
  // candidate, and the pid-only line has no command to match on.
  assert.deepEqual(leftoverTargets(listing), [1001])
})
