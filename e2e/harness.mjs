import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright-core'
import {
  E2E_DIR,
  makeProjectFolder,
  settingsFor,
  tempRoot,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { startFakeModel } from './fakeModel.mjs'
import { startFakeMineru } from './fakeMineru.mjs'
import { startFakeDoi } from './fakeDoi.mjs'
import { resolveSeed } from './seeds/index.mjs'
import { speedMotion, waitUntil } from '../scripts/debug/harnessHelpers.mjs'
import { registerApp } from '../scripts/debug/testHook.mjs'

/**
 * The bridge helpers every migrated scenario uses (docs/plan/debug-harness.md
 * 阶段 3): `settle`, `goto`, `act`, `snapshot`, `audit`.
 *
 * Re-exported from `scripts/debug/harnessHelpers.mjs`, which is also what the
 * `pnpm dbg` session calls, so a session and a test cannot drift into two ways
 * of waiting for the page. The legacy helpers further down (`waitForIdle`,
 * `settled`, `frames`, `gone`) stay until the files that use them are migrated.
 */
export {
  act,
  audit,
  describeAct,
  describeEvent,
  describeViolation,
  goto,
  hasBridge,
  isKnownViolation,
  settle,
  settleCallsOf,
  settleMsOf,
  snapshot,
  speedMotion,
  unexpectedViolations,
  waitUntil
} from '../scripts/debug/harnessHelpers.mjs'

/**
 * Launching the app the harness drives.
 *
 * The rules this file exists to keep:
 *
 * - It only ever runs the build in `out-e2e/`, never `out/` (the dev server's)
 *   and never the app the reader has on screen.
 * - `ASIDE_USER_DATA` is a folder it has just created under `/tmp/aside-e2e`;
 *   the main process refuses anything else, and this refuses to start without
 *   one, so a broken launch cannot silently reach the real data folder.
 * - The window is created hidden by main (`ASIDE_E2E=1`), so nothing appears on
 *   the reader's screen and no keystroke of theirs lands in the test.
 * - The app cannot reach the internet (`src/main/e2eNetwork.ts`, installed by
 *   main when `ASIDE_E2E=1`). `releaseNetworkGuard` takes that off a running app,
 *   and `ASIDE_E2E_NETWORK_GUARD=0` does it to every launch of a run: the
 *   reverse self-proof in `e2e/network-guard.e2e.mjs` needs the same request with
 *   the guard not there, to show that "blocked" is not "this machine has no
 *   network", and the guard's own test needs to be run once with it off to show
 *   that it goes red. Nothing in the app reads the variable, and a shipped build
 *   has no guard to release in the first place.
 */

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '')
// Workers build side by side: ASIDE_E2E_OUT names this run's build directory
// (e2e/builds don't share a folder or they overwrite each other). Without it
// the standing out-e2e build is used.
const OUT = join(ROOT, process.env.ASIDE_E2E_OUT || 'out-e2e', 'main', 'index.js')
const SHOTS = join(E2E_DIR, 'shots')

/**
 * The PIDs a listing of `pid ppid command` lines says are leftovers of a
 * harness run whose test process has died.
 *
 * Pure, so the rule can be read (and checked) without a process table. An
 * Electron main process is a leftover only when its parent is gone, and a dead
 * parent shows up as ppid 1: launchd adopts the orphan. A parent that is still
 * there means another worker's test is running right now — that is the case
 * this rule must leave alone, because killing it made two runs side by side
 * fail at random. A Helper follows its main process (same profile, whose main
 * is a leftover) or is itself adopted; a Helper with a live main is not ours.
 *
 * Every line also has to carry a profile path under /tmp/aside-e2e, so nothing
 * else on the machine is ever a candidate — in particular not the reader's own
 * app, whose command line has neither that path nor an orphaned parent.
 */
export function leftoverTargets(listing, { dir = E2E_DIR, self = process.pid } = {}) {
  const rows = []
  for (const line of listing.split('\n')) {
    const [pid, ppid, ...rest] = line.trim().split(/\s+/)
    const command = rest.join(' ')
    if (!pid || !ppid || !/^\d+$/.test(pid) || !/^\d+$/.test(ppid)) continue
    if (!command.includes(dir)) continue
    rows.push({ pid: Number(pid), ppid: Number(ppid), command })
  }
  const helper = (command) => command.includes('Electron Helper')
  const electron = (command) => !helper(command) && /(^|\/)Electron(\s|$)/.test(command)
  const leftovers = new Set()
  for (const row of rows) {
    if (row.pid !== self && electron(row.command) && row.ppid === 1) leftovers.add(row.pid)
  }
  for (const row of rows) {
    if (row.pid === self || !helper(row.command)) continue
    if (row.ppid === 1 || leftovers.has(row.ppid)) leftovers.add(row.pid)
  }
  return [...leftovers].sort((a, b) => a - b)
}

/** One `pgrep` query, as its `pid command` lines; nothing when it cannot run. */
function pgrepLines(args) {
  const result = spawnSync('pgrep', args, { encoding: 'utf8', timeout: 5000 })
  // A sandbox that forbids pgrep (EPERM) or lacks the binary is not an error
  // here: the reaper then simply has nothing it is allowed to kill.
  if (result.error || result.status !== 0 || typeof result.stdout !== 'string') return []
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

/**
 * The `/tmp/aside-e2e` processes whose parent is gone, as `pid ppid command`.
 *
 * `pgrep -P 1` is how to ask "who has no parent left" without a process table
 * (`ps` is refused in the sandbox), because a process whose launcher died is
 * reparented to launchd. Helpers are then looked up by pid under the orphan we
 * already know: that keeps them tied to the dead run, not to a live one. Three
 * levels is more than Electron's own tree needs (main → helper → utility) and
 * bounds the walk if the tree changes underneath.
 *
 * `pgrep` is a parameter rather than a call out to the machine: the walk below
 * is where the listing is stitched together, and a listing is only as good as
 * its parse — a `pid ppid command` line assembled from the wrong column makes
 * the reaper that uses it fail silently (`tests/e2eReap.test.mjs`).
 */
export function leftoverLines(pgrep = pgrepLines, { dir = E2E_DIR } = {}) {
  const rows = []
  const seen = new Set()
  let level = pgrep(['-P', '1', '-lf', dir]).map((line) => ({ line, ppid: 1 }))
  for (let depth = 0; depth < 3 && level.length > 0; depth++) {
    const next = []
    for (const { line, ppid } of level) {
      const [pid, ...rest] = line.trim().split(/\s+/)
      if (!pid || !/^\d+$/.test(pid) || seen.has(Number(pid))) continue
      seen.add(Number(pid))
      rows.push(`${pid} ${ppid} ${rest.join(' ')}`)
      for (const child of pgrep(['-P', pid, '-lf', dir]))
        next.push({ line: child, ppid: Number(pid) })
    }
    level = next
  }
  return rows.join('\n')
}

/**
 * Kills a harness app a crashed run left behind.
 *
 * A launch that throws between `electron.launch` and the test's own `finally`
 * leaves a hidden Electron running, and the next run would then share the
 * machine with it. `leftoverTargets` decides what is ours; this only sends the
 * signal. A sandbox that forbids `pgrep` simply yields nothing to kill.
 */
function reapLeftovers() {
  const killed = []
  for (const pid of leftoverTargets(leftoverLines())) {
    try {
      process.kill(pid, 'SIGKILL')
      killed.push(pid)
    } catch {
      // Already gone.
    }
  }
  // Worth a line: a reap means a run died without its `finally`, and two runs
  // side by side otherwise look like a mystery failure of somebody's test.
  if (killed.length) console.log(`[harness] 清掉遗孤 Electron：${killed.join('、')}`)
  return killed
}

/** Electron's own binary, resolved through its package rather than guessed. */
async function electronPath() {
  const { createRequire } = await import('node:module')
  const require = createRequire(join(ROOT, 'package.json'))
  return require('electron')
}

/**
 * Launch with a seeded profile and a fake model.
 *
 * `seed` is a seed name (`'tour'`, `'empty'`, `'long'`, `'many'`, `'narrow'`,
 * see `e2e/seeds/`), a seed object, or the plain `seed({ userData, folder,
 * fake })` function scenarios have always passed. It runs before the app starts
 * and may write any file the app reads; whatever it returns comes back as `seed`
 * on the handle. A seed's `launch` (width, height, theme) is applied to the
 * window before the first assertion, so the same seed looks the same here and
 * in a standing `pnpm dbg` session. `env` adds to the app's environment.
 *
 * `motion` is the page's motion, not the scenario's subject: `'fast'` (the
 * default) plays it ten times faster before anything else runs, `'real'` leaves
 * it at the reader's speed for the files that assert a frame or a duration.
 * `ASIDE_E2E_MOTION=real` forces every launch to `'real'`, for chasing a failure
 * that only happens at speed; it never forces `'fast'`.
 */
export async function launchApp({
  seed,
  env = {},
  label = 'app',
  mineru = true,
  dataDir,
  motion
} = {}) {
  if (motion !== undefined && motion !== 'fast' && motion !== 'real')
    throw new Error(`launchApp：motion 只能是 'fast' 或 'real'，收到 ${String(motion)}`)
  const motionMode = process.env.ASIDE_E2E_MOTION === 'real' ? 'real' : motion ?? 'fast'
  if (!existsSync(OUT))
    throw new Error(`没有找到 ${OUT}，先运行 pnpm e2e:build（out-e2e 是 e2e 专用的构建）`)
  // Resolved before anything is spawned: a misspelled seed name must not leave
  // a profile, a fake server and a half-launched app behind.
  const seedSpec = resolveSeed(seed)
  // A run that crashed before its `finally` may have left the previous app
  // alive; it would share the machine (and the fake server's port budget) with
  // this one. Only this build's processes with an e2e profile are reaped.
  reapLeftovers()

  const fake = await startFakeModel()
  // Every run gets its own MinerU stand-in: a scenario that imports a paper
  // must never reach the real service, and the address is only honoured under
  // ASIDE_E2E anyway.
  const mineruServer = mineru ? await startFakeMineru() : null
  // The reference lookups are always answered locally: a scenario that cites a
  // paper must never reach doi.org, and the addresses are honoured only under
  // ASIDE_E2E anyway.
  const doiServer = await startFakeDoi()
  const root = await tempRoot(label)
  // A scenario that relaunches the app passes the first run's folder: the
  // point of the second launch is what the first one left on disk.
  const userData = dataDir ?? join(root, 'data')
  mkdirSync(userData, { recursive: true })
  // The main process refuses anything outside a real folder, but a scenario
  // that already pointed this at the reader's own data must not even launch.
  if (!resolve(userData).startsWith(`${E2E_DIR}/`) && !userData.startsWith(`${E2E_DIR}/`))
    throw new Error(`userData 必须在 ${E2E_DIR} 下：${userData}`)
  const folder = await makeProjectFolder('folder')
  const seeded = seedSpec
    ? await seedSpec.write({ userData, folder, fake, mineru: mineruServer, root })
    : undefined

  let child
  let page
  let consoleLines = []
  // The main process's own output: a failure bundle with only the renderer's
  // console is missing the half that says why a launch or an IPC went wrong.
  // Bounded, because a slow stream can print a lot and the bundle keeps the tail.
  const mainLines = []
  const keepMain = (line) => {
    for (const text of String(line).split('\n')) {
      const trimmed = text.replace(/\s+$/, '')
      if (!trimmed) continue
      mainLines.push(trimmed)
      if (mainLines.length > 200) mainLines.splice(0, mainLines.length - 200)
    }
  }
  try {
    child = await electron.launch({
      executablePath: await electronPath(),
      // `--user-data-dir` is Chromium's own profile; the app's files follow
      // ASIDE_USER_DATA. Both point into the same throwaway root. The sandbox
      // cannot initialise inside this environment and a headless GPU process
      // would crash the browser before a page loads; neither flag changes what
      // the renderer does, only how it is hosted.
      // The mock keychain keeps a sandboxed run off the login keychain, which
      // it cannot reach: macOS would answer with a 「找不到钥匙串」 dialog.
      args: [
        OUT,
        '--no-sandbox',
        '--disable-gpu',
        '--use-mock-keychain',
        `--user-data-dir=${join(root, 'chromium')}`
      ],
      env: {
        ...process.env,
        ASIDE_E2E: '1',
        ASIDE_E2E_KEY: 'e2e-key',
        // Only the fake MinerU answers; the real key is never in the harness.
        ASIDE_E2E_MINERU_KEY: 'e2e-mineru-key',
        ASIDE_USER_DATA: userData,
        ASIDE_PROJECT_ROOT: ROOT,
        ASIDE_DOI_BASE: doiServer.baseUrl,
        ASIDE_CROSSREF_BASE: doiServer.baseUrl,
        ...(mineruServer
          ? {
              ASIDE_MINERU_API: `${mineruServer.baseUrl}/api/v4`,
              ASIDE_MINERU_POLL_MS: '40'
            }
          : {}),
        ...env
      }
    })
    child.process()?.stdout?.on('data', keepMain)
    child.process()?.stderr?.on('data', keepMain)
    page = await child.firstWindow()
    page.on('console', (message) => consoleLines.push(`[${message.type()}] ${message.text()}`))
    page.on('pageerror', (error) => consoleLines.push(`[pageerror] ${error.stack ?? error.message}`))
    const launch = seedSpec?.launch ?? {}
    if (launch.width || launch.height)
      await setWindowSize(page, launch.width ?? 1280, launch.height ?? 860)
    if (motionMode === 'fast') await speedUpMotion(page)
  } catch (error) {
    // A launch that dies halfway still owns a process and a server; leaving
    // either behind would make the next run fight it for the machine.
    await child?.close().catch(() => undefined)
    await fake.close().catch(() => undefined)
    await mineruServer?.close().catch(() => undefined)
    await doiServer.close().catch(() => undefined)
    throw error
  }

  const handle = {
    app: child,
    page,
    fake,
    mineru: mineruServer,
    doi: doiServer,
    userData,
    folder,
    seed: seeded,
    root,
    /** The motion mode this launch actually used (`'fast'` | `'real'`). */
    motion: motionMode,
    consoleLines,
    mainLines,
    /** Set by `close()`; the record hook must not screenshot a page that is gone. */
    closed: false,
    /** What the seed asked the window to be, so a caller can restore it. */
    seedLaunch: { ...(seedSpec?.launch ?? {}), seed: seedSpec?.name ?? null },
    /**
     * Closes the app first, then the server: a request in flight while the
     * server dies would report a network error instead of the scenario's own.
     */
    async close() {
      // Before anything is torn down: a failure bundle written after this point
      // would be a screenshot of a dead page. The hook reads this flag.
      handle.closed = true
      // A close that never comes back is the app hanging on the way out: a
      // dialog nobody answered, a window whose close handshake never finished.
      // Waiting forever makes the run look idle with no clue, so the child is
      // killed after a moment and the scenario keeps the console it collected.
      // The deadline timer is cleared once the race is decided: left pending, it
      // keeps the test process alive for the rest of its 8 s after the last app
      // has closed, and every e2e file paid that at exit (measured 12-03: a file
      // that finished at 1.1 s exited at 9.0 s).
      const closing = child.close().catch(() => undefined)
      let deadline
      const settled = await Promise.race([
        closing.then(() => true),
        new Promise((resolve) => {
          deadline = setTimeout(() => resolve(false), 8000) // time-is-the-subject: 关闭的期限，过了就杀进程，不是等页面
        })
      ]).finally(() => clearTimeout(deadline))
      if (!settled) {
        console.log(`[harness] ${label}: 关闭没有返回，杀掉进程`)
        child.process().kill('SIGKILL')
        await closing
      }
      await fake.close().catch(() => undefined)
      await mineruServer?.close().catch(() => undefined)
      await doiServer.close().catch(() => undefined)
    },
    /**
     * Takes the app's network guard off, for the one attempt a reverse
     * self-proof needs: the same request with the guard not there, so its
     * failure is the machine's own and can be compared with the guard's.
     *
     * `webRequest.onBeforeRequest(null)` unsubscribes every listener on that
     * hook — the one main registered for this session, which under `ASIDE_E2E`
     * is the guard. What is left is Electron's own client, so a failure after
     * this is a DNS failure, a refused connection or the sandbox's proxy closing
     * it, never the guard's sentence. (Measured: unguarding this way turns
     * `net::ERR_BLOCKED_BY_CLIENT` into `net::ERR_CONNECTION_CLOSED` at the same
     * address, and the loud line stops.)
     *
     * It has to come from the main process: a listener registered from this
     * driver process is not one Electron's session knows about, so unsubscribing
     * here would leave it in place and the "unguarded" half would still be
     * guarded (measured: the loud line survived).
     *
     * The `fetch` half of the guard stays on: that is main's one HTTP client,
     * and the proofs go through the renderer's. The app is unguarded for the
     * rest of this launch, so a caller must finish with this app.
     *
     * `ASIDE_E2E_NETWORK_GUARD=0` calls this on every launch, so a whole run can
     * be run unguarded (the negative run of `e2e/network-guard.e2e.mjs`: the
     * guard's test has to go red when the guard is not there).
     */
    async releaseNetworkGuard() {
      return child.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest(null))
    },
    /** A screenshot into /tmp/aside-e2e/shots, for a failure's evidence. */
    async screenshot(name) {
      mkdirSync(SHOTS, { recursive: true })
      const path = join(SHOTS, `${name.replace(/[^\w.-]+/g, '_')}.png`)
      await page.screenshot({ path }).catch(() => undefined)
      return path
    }
  }
  // Every launched app is a candidate scene for the record hook: a failing test
  // gets its screenshot, snapshot and event ring without the scenario doing
  // anything (docs/plan/debug-harness.md §C).
  registerApp(handle)
  // A run that turned the guard off does it to every app it launches, so the
  // whole run sees one state: a scenario that only unguarded its own app would
  // still be guarded by whatever else the test started (the record hook, a
  // second scenario in the same file).
  if (process.env.ASIDE_E2E_NETWORK_GUARD === '0') await handle.releaseNetworkGuard()
  return handle
}

// --- page helpers ---------------------------------------------------------

/**
 * The page's motion at ten times the reader's speed, before any scenario runs:
 * both halves at once (CSS/WAAPI through CDP, Motion's springs through the
 * bridge — `speedMotion` in `scripts/debug/harnessHelpers.mjs`).
 *
 * A launch that silently stayed at normal speed would be invisible and would
 * cost every run the seconds this is for, so either half missing is a failed
 * launch rather than a slow test. The bridge installs after the page's own
 * `main.tsx` asks main for permission, which is later than `firstWindow()`;
 * waiting for `instantMotion` — not just `__asideDebug` — also covers a build
 * whose bridge predates the method.
 */
async function speedUpMotion(page, timeout = 20_000) {
  try {
    await page.waitForFunction(
      () => typeof window.__asideDebug?.instantMotion === 'function',
      undefined,
      { timeout }
    )
    const speed = await speedMotion(page, 10)
    if (speed.cdp !== 'ok' || speed.motion !== 'on')
      throw new Error(`cdp: ${speed.cdp}, motion: ${speed.motion}`)
  } catch (error) {
    throw new Error(
      `launchApp：motion 'fast' 没有生效（${error instanceof Error ? error.message : String(error)}）；` +
        '这个文件要常速就传 motion: \'real\''
    )
  }
}

/**
 * The window's content size, checked against the page's own `innerWidth`: the
 * app is laid out in the page, so the page is what `size` means here.
 */
export async function setWindowSize(page, width, height, timeout = 10_000) {
  await page.setViewportSize({ width, height })
  await page.waitForFunction(
    ([w, h]) => window.innerWidth === w && window.innerHeight === h,
    [width, height],
    { timeout }
  )
}

/**
 * The app has booted: the preload bridge is there, React has painted something
 * and the boot screen is gone.
 *
 * `window.api` alone is too early, and "no `.boot` anywhere" is *also* too
 * early: before React's first commit the root is empty, so a query at that
 * moment sees a white page (a `dbg start --seed long` session answered "0
 * landmarks" that way). The root having a child and no boot screen means the
 * first commit has landed.
 */
export async function waitForApp(page, timeout = 20_000) {
  await page.waitForFunction(
    () => {
      const root = document.getElementById('root')
      return Boolean(window.api) && Boolean(root?.childElementCount) && !document.querySelector('.boot')
    },
    undefined,
    { timeout }
  )
}

const COMPOSER = '.composer-page textarea.composer-input'

/** Type a question and press Enter; resolves once the composer is empty again. */
export async function ask(page, text) {
  const box = page.locator(COMPOSER)
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await page.waitForFunction(
    (selector) => document.querySelector(selector)?.value === '',
    COMPOSER,
    { timeout: 5000 }
  )
}

/**
 * Waits until no answer is streaming: the caret is the app's own "still
 * arriving" marker, and the composer's stop button is gone.
 *
 * Legacy: for a reply, migrate to `waitForReply` followed by `settle(page)`
 * (see e2e/README.md「固定的等待换成什么」). Kept unchanged until the files
 * that use it are migrated.
 */
export async function waitForIdle(page, timeout = 20000) {
  await page.waitForFunction(
    () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
    undefined,
    { timeout }
  )
}

/**
 * The rail row of one conversation, by the id a scenario seeded. The title is
 * not a handle: a conversation that has sent anything is renamed by the model.
 */
export function railRow(page, ref) {
  return page.locator(`.rail-item[data-session-id="${ref}"]`)
}

/**
 * Clicks a conversation in the rail and waits until it is the one on screen.
 *
 * The rail row turns active from the store before the session file is read, so
 * the row alone is not proof; the column is. Either column counts: a file can
 * stay open across a switch inside one project, and a conversation fills the
 * middle column when there is none. A file column is also drawn — empty — while
 * the file it restores is still being read, so an empty one is the read in
 * flight, not the page; its end is what this waits for after the column.
 */
export async function switchTo(page, id) {
  await railRow(page, id).locator('.rail-open').click()
  await page.waitForFunction(
    (sessionId) => {
      const active = document.querySelector('.rail-item.is-active')?.getAttribute('data-session-id')
      if (active !== sessionId) return false
      if (!document.querySelector('.file-head') && !document.querySelector('.composer-page')) return false
      const scroller = document.querySelector('.file-scroll')
      if (!scroller || scroller.childElementCount > 0) return true
      // An empty column is only the end if the file it names cannot fill it.
      return Boolean(document.querySelector('.file-head .file-gone'))
    },
    id,
    { timeout: 15000 }
  )
}

/**
 * Waits until the app is actually showing the answer of a just-sent question,
 * rather than the empty reply node that exists before the first frame.
 */
export async function waitForReply(page, timeout = 10000) {
  await page.waitForFunction(
    () => {
      const carets = document.querySelectorAll('.msg-reply .caret').length
      const reply = document.querySelector('.msg-reply .prose')
      return carets > 0 && Boolean(reply)
    },
    undefined,
    { timeout }
  )
}

/** Frames, for work that a scenario must let the page finish (a chip, a wash).
 *
 * Legacy: `settle(page)` is the replacement — it waits for the page to be still
 * instead of for a guessed number of frames. Exported for the unmigrated
 * scenarios; behaviour unchanged.
 */
export async function frames(page, count = 2) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let left = n
        const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick))
        requestAnimationFrame(tick)
      }),
    count
  )
}

/** A press somewhere harmless that is not the selection chip. */
export async function pressElsewhere(page) {
  await page.mouse.click(8, 200)
}

/**
 * Wait for the exit of a surface to finish, i.e. for its node to be gone.
 *
 * Departures are animated, so `count()` right after the press that closed
 * something still finds it — that is the animation, not a bug. A scenario that
 * means "it is gone" waits here; one that means "it is leaving" asserts the
 * node is still there and *then* waits. The selector is a state, not a class
 * name: the caller passes what it expects to disappear.
 *
 * Legacy: `settle(page)` is the replacement (it already waits for the exit
 * animation). `locator.waitFor({ state: 'detached' })` is the condition-based
 * alternative when the disappearance itself is what is being asserted.
 */
export async function gone(page, selector, timeout = 2000) {
  await page.waitForFunction(
    (sel) => !document.querySelector(sel),
    selector,
    { timeout }
  )
}

/**
 * Wait until the columns stop moving.
 *
 * A panel's entrance hands its width back through a margin, so the column beside
 * it widens over a third of a second. Anything that measures the page in that
 * window — a grip's box, a paragraph's — reads a place that is about to move,
 * and a drag aimed there lands somewhere else. The columns' own widths are the
 * thing that settles, so this polls them rather than a class or a timer.
 *
 * Legacy: `settle(page)` is the replacement — it waits for the same thing (two
 * frames with no landmark moving) plus the rest of the page's quiet. This one
 * stays because the unmigrated files call it, with its behaviour unchanged.
 */
export async function settled(page, timeout = 4000) {
  const width = () =>
    page.evaluate(() => {
      const node = document.querySelector('.page') ?? document.querySelector('.file-head')
      return node ? Math.round(node.getBoundingClientRect().width * 10) / 10 : -1
    })
  const until = Date.now() + timeout
  let last = await width()
  let stable = 0
  while (Date.now() < until) {
    await frames(page, 2)
    const now = await width()
    stable = now === last ? stable + 1 : 0
    last = now
    if (stable >= 2) return
  }
}

/** The clipboard's text, read through Electron's own clipboard API. */
async function clipboardText(app) {
  return app.evaluate(async ({ clipboard }) => clipboard.readText())
}

/**
 * A copy is asynchronous (`navigator.clipboard.writeText`), and the clipboard is
 * shared with everything else on the machine, so reading it once right after a
 * click can return the previous copy. This parks a sentinel there first and
 * waits for it to be replaced.
 */
export async function copyWith(app, page, action, timeout = 5000) {
  const SENTINEL = `aside-e2e-${Date.now()}`
  await app.app.evaluate(({ clipboard }, text) => clipboard.writeText(text), SENTINEL)
  await action()
  // The fact is the clipboard's text; polling it is how the wait sees the copy
  // event land. `page` stays in the signature for the callers that pass it.
  void page
  try {
    return await waitUntil(
      async () => {
        const text = await clipboardText(app.app)
        return text && text !== SENTINEL ? text : null
      },
      { timeoutMs: timeout, intervalMs: 50, what: '剪贴板更新' }
    )
  } catch {
    throw new Error('剪贴板没有更新：复制事件没有写出内容')
  }
}

/** Whether the given CSS highlight (the jump wash) is currently registered. */
export async function hasJumpWash(page) {
  return page.evaluate(() => Boolean(window.CSS?.highlights?.get('jump-wash')))
}
