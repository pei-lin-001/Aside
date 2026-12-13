import { execFileSync } from 'node:child_process'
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
 */

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '')
// Workers build side by side: ASIDE_E2E_OUT names this run's build directory
// (e2e/builds don't share a folder or they overwrite each other). Without it
// the standing out-e2e build is used.
const BUILD = join(ROOT, process.env.ASIDE_E2E_OUT || 'out-e2e', 'main')
const OUT = join(BUILD, 'index.js')
const SHOTS = join(E2E_DIR, 'shots')

/**
 * The PIDs a `ps -x -o pid=,command=` listing says belong to a leftover harness
 * run.
 *
 * Pure, so the rule can be read (and checked) without a process table. A line
 * is a candidate only when all three hold: it is an Electron process, it was
 * started from this run's own build (`out` — the full path of its `main`
 * folder, which the main process carries as its script and the renderer helper
 * as `--app-path`, so `out-e2e-alice` never matches `out-e2e-bob`), and it
 * carries a profile under /tmp/aside-e2e. Workers run side by side; one of
 * them must never reap another one's app, and the reader's own app has neither
 * path.
 */
export function leftoverTargets(listing, { out = BUILD, dir = E2E_DIR, self = process.pid } = {}) {
  const targets = []
  for (const line of listing.split('\n')) {
    const [pid, ...rest] = line.trim().split(/\s+/)
    const command = rest.join(' ')
    if (!pid || !/^\d+$/.test(pid) || Number(pid) === self) continue
    if (!command.includes(out)) continue
    if (!command.includes(dir)) continue
    if (!/(^|\/)Electron(\s|$)/.test(command) && !command.includes('Electron Helper')) continue
    targets.push(Number(pid))
  }
  return targets
}

/**
 * Kills a harness app a crashed run left behind.
 *
 * A launch that throws between `electron.launch` and the test's own `finally`
 * leaves a hidden Electron running, and the next run would then share the
 * machine with it. `leftoverTargets` decides what is ours (this build, nothing
 * else); this only sends the signal. A sandbox that forbids `ps` simply yields
 * nothing to kill.
 */
function reapLeftovers() {
  let listing = ''
  try {
    listing = execFileSync('ps', ['-x', '-o', 'pid=,command='], { encoding: 'utf8' })
  } catch {
    return []
  }
  const killed = []
  for (const pid of leftoverTargets(listing)) {
    try {
      process.kill(pid, 'SIGKILL')
      killed.push(pid)
    } catch {
      // Already gone.
    }
  }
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
 * `seed({ userData, folder, fake })` runs before the app starts and may write
 * any file the app reads; whatever it returns comes back as `seed` on the
 * handle. `env` adds to the app's environment.
 */
export async function launchApp({ seed, env = {}, label = 'app', mineru = true, dataDir } = {}) {
  if (!existsSync(OUT))
    throw new Error(`没有找到 ${OUT}，先运行 pnpm e2e:build（out-e2e 是 e2e 专用的构建）`)
  // A run that crashed before its `finally` may have left the previous app
  // alive; it would share the machine (and the fake server's port budget) with
  // this one. Only this run's own build directory is reaped: another worker's
  // e2e app has its own `out-e2e-<name>` and is left alone.
  reapLeftovers()

  const fake = await startFakeModel()
  // Every run gets its own MinerU stand-in: a scenario that imports a paper
  // must never reach the real service, and the address is only honoured under
  // ASIDE_E2E anyway.
  const mineruServer = mineru ? await startFakeMineru() : null
  // DOI and Crossref are stood in by one local server: a reference lookup in a
  // test must never reach doi.org, and the app honours these addresses only
  // under ASIDE_E2E.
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
  const seeded = seed
    ? await seed({ userData, folder, fake, mineru: mineruServer, root })
    : undefined

  let child
  let page
  let consoleLines = []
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
        ...(mineruServer
          ? {
              ASIDE_MINERU_API: `${mineruServer.baseUrl}/api/v4`,
              ASIDE_MINERU_POLL_MS: '40'
            }
          : {}),
        ASIDE_DOI_BASE: doiServer.baseUrl,
        ASIDE_CROSSREF_BASE: doiServer.baseUrl,
        ...env
      }
    })
    page = await child.firstWindow()
    page.on('console', (message) => consoleLines.push(`[${message.type()}] ${message.text()}`))
    page.on('pageerror', (error) => consoleLines.push(`[pageerror] ${error.stack ?? error.message}`))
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
    consoleLines,
    /**
     * Ends this app the way a crash does: SIGKILL to the Electron process, no
     * beforeunload, no final save. The servers go too, so the next launch can
     * bind without fighting them; the data folder is what the scenario keeps.
     */
    async killNow() {
      const proc = child.process()
      const exited = new Promise((resolve) => {
        if (proc.exitCode !== null || proc.signalCode !== null) resolve()
        else proc.once('exit', resolve)
      })
      try {
        if (proc.pid) process.kill(proc.pid, 'SIGKILL')
      } catch {
        // Already gone is the outcome this asked for.
      }
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))])
      await fake.close().catch(() => undefined)
      await mineruServer?.close().catch(() => undefined)
      await doiServer.close().catch(() => undefined)
    },
    /**
     * Closes the app first, then the server: a request in flight while the
     * server dies would report a network error instead of the scenario's own.
     */
    async close() {
      await child.close().catch(() => undefined)
      await fake.close().catch(() => undefined)
      await mineruServer?.close().catch(() => undefined)
      await doiServer.close().catch(() => undefined)
    },
    /** A screenshot into /tmp/aside-e2e/shots, for a failure's evidence. */
    async screenshot(name) {
      mkdirSync(SHOTS, { recursive: true })
      const path = join(SHOTS, `${name.replace(/[^\w.-]+/g, '_')}.png`)
      await page.screenshot({ path }).catch(() => undefined)
      return path
    }
  }
  return handle
}

// --- page helpers ---------------------------------------------------------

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
 * middle column when there is none.
 */
export async function switchTo(page, id) {
  await railRow(page, id).locator('.rail-open').click()
  await page.waitForFunction(
    (sessionId) => {
      const active = document.querySelector('.rail-item.is-active')?.getAttribute('data-session-id')
      if (active !== sessionId) return false
      return Boolean(document.querySelector('.file-head') || document.querySelector('.composer-page'))
    },
    id,
    { timeout: 15000 }
  )
  // A column can be in place while the session file is still being read; the
  // rail row's spinner and the file read are the two slow paths, both short.
  await page.waitForTimeout(150)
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

/** Frames, for work that a scenario must let the page finish (a chip, a wash). */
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
  const deadline = Date.now() + timeout
  for (;;) {
    const text = await clipboardText(app.app)
    if (text && text !== SENTINEL) return text
    if (Date.now() > deadline) throw new Error('剪贴板没有更新：复制事件没有写出内容')
    await page.waitForTimeout(50)
  }
}

/** Whether the given CSS highlight (the jump wash) is currently registered. */
export async function hasJumpWash(page) {
  return page.evaluate(() => Boolean(window.CSS?.highlights?.get('jump-wash')))
}

// --- writing scenarios' small helpers --------------------------------------
//
// The writing scenarios came from a branch whose harness planned every press on
// a debug bridge. These are the same few steps in this harness's own terms:
// Playwright finds the landmark, sends the real pointer input, and the wait is
// on the page (fonts, two frames, a short quiet) rather than on a bridge.

/** Waits until `check` answers truthy; rejects with `what` after the timeout. */
export async function waitUntil(
  check,
  { timeoutMs = 5000, intervalMs = 50, what = 'condition' } = {}
) {
  const started = Date.now()
  let last
  for (;;) {
    try {
      last = await check()
      if (last) return last
    } catch (error) {
      last = error
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`等待「${what}」超时（${timeoutMs}ms），最后一次是：${String(last)}`)
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

/**
 * Waits for the page to be still: fonts settled (briefly, so a slow webfont
 * cannot hold a scenario), two frames painted, and one short quiet beat. The
 * writing scenarios came from a branch whose bridge reported quiet signals;
 * this is the same intent in the harness this repository has.
 */
export async function settle(page, { timeoutMs = 3000 } = {}) {
  await page.evaluate(
    () =>
      Promise.race([
        document.fonts?.ready ?? Promise.resolve(),
        new Promise((resolve) => setTimeout(resolve, 1000))
      ])
  )
  // A spinner is work the page says is still arriving. A stuck one (a failed
  // row keeps none, but a stray one must not hang a scenario) is capped.
  await page
    .waitForFunction(() => !document.querySelector('.spinner'), undefined, { timeout: 3000 })
    .catch(() => undefined)
  // A column folding, a page taking its place: the writing page is laid out by
  // transitions, and a rect read mid-flight is a layout the reader never sees.
  // Only finite animations count; a caret or spinner loop never ends.
  await page
    .waitForFunction(
      () =>
        document.getAnimations().every((animation) => {
          if (animation.playState !== 'running') return true
          const end = animation.effect?.getComputedTiming?.().endTime
          return !Number.isFinite(end)
        }),
      undefined,
      { timeout: 3000 }
    )
    .catch(() => undefined)
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)))
      )
  )
  await page.waitForTimeout(120)
  return { ok: true, waitedMs: 0, pending: [] }
}

/** Clicks a rail entry by its accessible name (文稿, 论文库, …). */
export async function pressRailEntry(page, label) {
  await page.locator(`.rail-entry[aria-label="${label}"]`).click({ timeout: 10000 })
}

/**
 * Brings the rail back when the page folded it.
 *
 * A manuscript needs more middle column than a conversation on a narrow
 * window, so the shell folds the rail and marks it inert; the page head keeps
 * the reader's own unfold button. Pressing it also tells the shell this width
 * was a choice, so the policy does not fold it straight back.
 */
export async function unfoldRail(page) {
  const unfold = page.locator('.page-head .rail-unfold')
  if (!(await unfold.count())) return
  await unfold.first().click({ timeout: 10000 })
  await page.waitForFunction(
    () => {
      const rail = document.querySelector('.rail')
      return Boolean(rail) && !rail.hasAttribute('inert')
    },
    undefined,
    { timeout: 5000 }
  )
  await settle(page)
}

/**
 * Goes to a place the writing scenarios name: the list, or one manuscript by
 * folder. The row is the same door the reader's click takes.
 */
export async function goto(page, place) {
  if (place === 'manuscripts') {
    await pressRailEntry(page, '文稿')
    await page.waitForSelector('.library-sheet', { timeout: 10000 })
    await settle(page)
    return
  }
  if (place && typeof place === 'object' && place.kind === 'manuscript') {
    if (!(await page.locator('.library-sheet').count())) {
      await pressRailEntry(page, '文稿')
      await page.waitForSelector('.library-sheet', { timeout: 10000 })
    }
    const row = page.locator(
      `.manuscript-row[data-manuscript-folder="${place.folder}"] .library-main`
    )
    await row.click({ timeout: 10000 })
    await page.waitForSelector('.we-page', { timeout: 15000 })
    await settle(page)
    return
  }
  throw new Error(`不认识的地方 ${JSON.stringify(place)}`)
}

/** One writing action: click / hover a landmark, optionally a labelled control. */
export async function act(page, spec) {
  if (typeof spec === 'string') {
    const colon = spec.indexOf(':')
    const kind = spec.slice(0, colon)
    const rest = spec.slice(colon + 1).trim()
    if (kind === 'key') return act(page, { kind: 'key', keys: rest })
    if (kind === 'type') {
      await page.keyboard.type(rest)
      await settle(page)
      return { ok: true }
    }
    const marker = ' control='
    const at = rest.indexOf(marker)
    const target = at < 0 ? rest : rest.slice(0, at).trim()
    const control = at < 0 ? undefined : rest.slice(at + marker.length).trim()
    return act(page, { kind, landmark: target, ...(control ? { control } : {}) })
  }
  if (spec.kind === 'key') {
    await page.keyboard.press(spec.keys)
    await settle(page)
    return { ok: true }
  }
  // The rail's entry is inside the column; the writing scenarios name the
  // column itself, so one alias keeps their actions readable.
  const selector = spec.landmark === 'rail' ? '.rail' : `[data-landmark="${spec.landmark}"]`
  const root = page.locator(selector).nth(spec.index ?? 0)
  const target = spec.control
    ? root.locator(
        `[aria-label="${spec.control.replace(/"/g, '\\"')}"], [data-name="${spec.control.replace(/"/g, '\\"')}"]`
      ).first()
    : root
  if (spec.kind === 'hover') await target.hover({ timeout: 10000 })
  else await target.click({ timeout: 10000 })
  await settle(page)
  return { ok: true }
}
