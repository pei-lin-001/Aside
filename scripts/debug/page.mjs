/**
 * The theme and the window size through the app's own paths, plus the standing
 * session's memory of the last `goto` (docs/plan/debug-harness.md §B).
 *
 * Why the memory exists: on this app a theme change is a settings write and a
 * page reload, and §四 rule 7 says a reload lands in a plain conversation. So a
 * matrix (`--widths … --themes light,dark`) would answer its second cell from a
 * different place than its first, and the report would look like the interface
 * had lost the place. It did — from the page's point of view the place is gone.
 *
 * The rule the session follows, therefore:
 *
 * - the last `goto` (place + state) is remembered;
 * - after any reload (a theme switch, `dbg reload`, an explicit one) the session
 *   re-gotos that place before answering;
 * - `snapshot` / `audit` / `goto`-less matrix cells act on the remembered place,
 *   re-goto'd into every cell that changed the theme, and settled after a resize;
 * - a matrix puts the original size and theme back when it is done (the CLI
 *   does that through `size` and `theme`), so the next command starts where this
 *   one began.
 *
 * Nothing here waits a fixed time: the theme is the painted `data-theme` and the
 * size is the page's own `innerWidth`/`innerHeight`.
 */
import { setWindowSize, waitForApp } from '../../e2e/harness.mjs'

/** The bridge's own presence check, in the page: a string, as `evaluate` needs. */
const BRIDGE = 'typeof window.__asideDebug === "object" && window.__asideDebug !== null'

/** The theme the page is painted in. */
export const paintedTheme = (page) =>
  page.evaluate(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'))

/** The window's content size, as the page lays it out. */
export const paintedSize = (page) =>
  page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }))

export function createSession({ page }) {
  let bridgeKnown = null
  /** The last `goto`: the place a reload, and a cell without one, returns to. */
  let last = null

  async function bridgePresent() {
    if (bridgeKnown === true) return true
    try {
      bridgeKnown = await page.evaluate(BRIDGE)
    } catch {
      bridgeKnown = false
    }
    return bridgeKnown
  }

  async function needBridge() {
    if (!(await bridgePresent())) throw new Error('bridge missing')
  }

  /** `window.__asideDebug.<name>(...args)`; the bridge is the only caller. */
  async function viaBridge(name, ...args) {
    await needBridge()
    return page.evaluate(
      ([method, list]) => {
        const bridge = window.__asideDebug
        const fn = bridge?.[method]
        if (typeof fn !== 'function') throw new Error(`bridge missing: ${method}`)
        return fn.apply(bridge, list)
      },
      [name, args]
    )
  }

  /**
   * The page's own stillness, when the bridge is there. Not every command needs
   * it (a snapshot does), so a missing bridge is `null` here rather than a throw.
   */
  async function settle(options) {
    if (!(await bridgePresent())) return null
    return viaBridge('settle', options)
  }

  /** `settle()`, as a thrown error when the page never went quiet. */
  async function quiet(what = '操作') {
    const result = await settle()
    if (result && result.ok === false) {
      throw new Error(
        `${what}之后界面在 ${result.waitedMs}ms 内没有静止：pending ${result.pending.join('、') || '（空）'}`
      )
    }
    return result
  }

  /**
   * After a reload the page is a new document: no bridge for a moment, and — the
   * reason this function exists — the place is the plain conversation a fresh
   * boot lands in. The remembered place is walked again here, so the next
   * command answers from where the last `goto` went.
   */
  async function restorePlace({ timeoutMs = 20_000 } = {}) {
    if (!last) return null
    bridgeKnown = null
    await page.waitForFunction(BRIDGE, undefined, { timeout: timeoutMs }).catch(() => undefined)
    if (!(await bridgePresent())) return null
    const result = await viaBridge('goto', last.place, last.state ?? { kind: 'rest' })
    if (result && result.ok === false)
      throw new Error(
        `重新进入 ${last.place.kind} 之后界面没有静止：pending ${result.pending.join('、') || '（空）'}`
      )
    return { place: last.place, state: last.state ?? { kind: 'rest' }, settle: result }
  }

  /**
   * `goto`, remembered. The theme write and reload this place may have needed
   * are the command layer's business (`theme()`), not this one's.
   */
  async function goto(place, state) {
    await needBridge()
    const result = await viaBridge('goto', place, state ?? { kind: 'rest' })
    if (result && result.ok === false)
      throw new Error(`goto 之后界面没有静止：pending ${result.pending.join('、') || '（空）'}`)
    last = { place, state: state ?? { kind: 'rest' } }
    return result
  }

  /**
   * The theme through the app's own path: the settings file, written by the same
   * `saveSettings` the settings page calls, and read back the way a restart
   * reads it. The store only reads the preference at boot, so a flip costs one
   * page reload — never a relaunch, which would lose the seed's whole profile.
   *
   * A reload loses the place (§四 rule 7), so the remembered one is walked again
   * before this answers: the caller asked for a page in a theme, not for a blank
   * conversation.
   */
  async function setTheme(theme) {
    const before = await paintedTheme(page)
    if (before === theme) return { theme, painted: before, reloaded: false, restored: null }
    await page.evaluate(async (next) => {
      const settings = await window.api.getSettings()
      await window.api.saveSettings({
        ...settings,
        preferences: { ...(settings.preferences ?? {}), theme: next }
      })
    }, theme)
    await page.reload()
    await waitForApp(page)
    await page.waitForFunction((next) => document.documentElement.dataset.theme === next, theme, {
      timeout: 10_000
    })
    const now = await paintedTheme(page)
    if (now !== theme) throw new Error(`主题没有切到 ${theme}，页面现在是 ${now}`)
    const restored = await restorePlace()
    return { theme, painted: now, reloaded: true, restored }
  }

  /**
   * Rebuild the bundle and reload the page, not the app, then return to the
   * remembered place.
   *
   * electron-vite's own `build` has no renderer-only mode (its API exposes
   * `rendererOnly` for `createServer` only), so this runs the whole build: it is
   * 2 seconds warm, and a stale renderer silently reporting old behaviour is
   * exactly what this command exists to prevent.
   */
  async function reload(ensureBuild) {
    const built = ensureBuild({ quiet: true })
    const started = Date.now()
    await page.reload()
    await waitForApp(page)
    // The new bundle may or may not have the bridge; wait for it rather than
    // remembering the old page's answer.
    bridgeKnown = null
    await page.waitForFunction(BRIDGE, undefined, { timeout: 5000 }).catch(() => undefined)
    const restored = await restorePlace({ timeoutMs: 5000 })
    return {
      built: built.built,
      buildMs: built.ms,
      reloadMs: Date.now() - started,
      restored: restored?.place ?? null
    }
  }

  /**
   * `size`: one resize, then the page's own stillness. A resize relayouts every
   * column, so a measurement taken before the frame after it belongs to the old
   * width — the one thing a matrix must not report.
   */
  async function resize(w, h) {
    await setWindowSize(page, w, h)
    const actual = await paintedSize(page)
    const quiet = await settle()
    return { ...actual, settle: quiet }
  }

  return {
    page,
    viaBridge,
    needBridge,
    settle,
    quiet,
    goto,
    setTheme,
    reload,
    resize,
    bridgePresent
  }
}
