/**
 * `dbg act --os`: the same act, sent by the operating system instead of CDP
 * (docs/plan/debug-harness.md 「系统级真实点击」).
 *
 * Why this layer exists: Playwright's input goes through CDP into the renderer's
 * own event pipeline, so it crosses macOS window-drag regions, `pointer-events:
 * none` covers and anything else the window server would take first. A reader
 * whose button is dead under a drag region is not reproduced by a Playwright
 * click — that is the whole gap this command closes. cliclick posts a real mouse
 * event to the window server, so the press is subject to the same hit-testing
 * the reader's click is.
 *
 * What that costs, and what this file therefore does:
 *
 * - The window must be visible and frontmost for the click to land in it at all,
 *   which means the window appears on the reader's screen and the pointer moves.
 *   Only the lead runs it, at acceptance, after telling the user (the plan says
 *   so). Nothing in the daily harness touches it.
 * - The window may have been hidden (`ASIDE_E2E=1` creates it hidden), so its
 *   visibility is read first and put back in a `finally`: a run that fails
 *   halfway must not leave a window on the screen.
 * - The claim "the click arrived" cannot be read from cliclick: it exits 0 even
 *   when the window server handed the press to the drag region. So the page is
 *   given a capture-phase recorder before the press and asked afterwards what it
 *   saw — `isTrusted`, where, and whether that point is inside the target's box.
 *
 * Everything here is injectable — `exec` is the cliclick call, and the app and
 * page are the harness's — so `tests/dbgOsClick.test.mjs` runs the whole thing
 * against doubles and never touches the mouse or a window.
 */
import { execFile } from 'node:child_process'

/** Homebrew's cliclick. A bare `cliclick` would depend on the calling shell's PATH. */
export const CLICLICK_PATH = '/opt/homebrew/bin/cliclick'

/**
 * How long to wait for the page to report an event, and how often to ask.
 *
 * The deadline is not a guess about how long a click takes: it is the point at
 * which "no event arrived" becomes the answer. Polling the page is how the wait
 * ends as soon as there is something to judge, instead of sleeping a fixed
 * second per act.
 */
export const OS_WAIT_MS = 1000
export const OS_POLL_MS = 25

/**
 * Where the recorder mirrors its events, so a press that reloads the page still
 * leaves evidence (sessionStorage survives a reload within the tab).
 */
const MIRROR_KEY = '__asideOsEvents'

/**
 * Page CSS coordinate → screen coordinate, in points.
 *
 * The window's content area is `webContents`'s origin on screen
 * (`win.getContentBounds()`), so page (0, 0) is its top-left corner. Page
 * coordinates are CSS pixels and `zoomFactor` is how many screen points one CSS
 * pixel currently is, so the sum is `content + css * zoom`.
 *
 * Rounded to whole points, because that is the grid cliclick (and the system's
 * cursor) addresses: it parses integers, and a half point cannot be hit. Round,
 * not floor: the nearest point is at most half a point away in either direction.
 * Screen coordinates are signed — a window on a display left of or above the
 * main one has negative x or y, and nothing here assumes otherwise.
 */
export function screenPoint(contentBounds, at, zoom = 1) {
  const originX = Number(contentBounds?.x)
  const originY = Number(contentBounds?.y)
  if (!Number.isFinite(originX) || !Number.isFinite(originY))
    throw new Error('screenPoint：窗口内容区没有左上角坐标')
  if (!Number.isFinite(at?.x) || !Number.isFinite(at?.y)) throw new Error('screenPoint：页面坐标不是两个数')
  const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
  return { x: Math.round(originX + at.x * factor), y: Math.round(originY + at.y * factor) }
}

/**
 * The cliclick arguments for one act (the argv after the binary).
 *
 * `dc:` is cliclick's double click, which is the reader's own gesture for "this
 * word", and a drag is the three-step `dd:` / `dm:` / `du:` sequence — press,
 * move, release — because a press and a release at the same point is a click.
 */
export function cliclickArgs(kind, point, extra = {}) {
  const x = Math.round(Number(point?.x))
  const y = Math.round(Number(point?.y))
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('cliclickArgs：屏幕点不是两个数')
  const at = `${x},${y}`
  switch (kind) {
    case 'hover':
      return [`m:${at}`]
    case 'click':
      return [`c:${at}`]
    case 'selectText':
      return [`dc:${at}`]
    case 'drag': {
      const dx = Number(extra.dx ?? 0)
      const dy = Number(extra.dy ?? 0)
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('cliclickArgs：drag 的位移要写成两个数')
      const to = `${Math.round(x + dx)},${Math.round(y + dy)}`
      return [`dd:${at}`, `dm:${to}`, `du:${to}`]
    }
    case 'key':
      // Not a limitation to work around: a keystroke is the one act a drag
      // region cannot swallow, so Playwright's own key press is already the
      // real evidence. Pretending a mouse click is one would be worse.
      throw new Error('key 不能用 --os：系统级点击只有鼠标，按键请用普通的 act（按键不经过拖窗区）')
    case 'type':
      // Same reason: text arrives through the input path an IME commits with, and
      // nothing on the way from the window server can eat it.
      throw new Error('type 不能用 --os：文字走输入法那条路，请用普通的 act')
    case 'rclick':
      // Not implemented over the system yet: the refusal is deliberate, so a
      // scenario learns it instead of sending the wrong button.
      throw new Error('rclick 还不能用 --os：右键目前只走 CDP（请去掉 --os）')
    default:
      throw new Error(`cliclickArgs：不认识的 act 类型 ${String(kind)}`)
  }
}

/**
 * Which trusted event proves the system's input reached the target.
 *
 * A press is the click's evidence, and the drag's too (where a drag ends is not
 * the target's business — a drag leaves it). A hover has no press at all, so the
 * move that arrived is all a mover can show.
 *
 * `inside` is judged by the target's box, not by element identity: a hover state
 * can re-render the target between the recorder's install and the press, and the
 * same box with a new element in it is still the reader's button. A cover that
 * could take the press itself never reaches this judgement — taking a press means
 * being hit-testable, and `planAct` refuses an act whose point is hit-tested by
 * something else before any input is sent. What reaches here is the other kind of
 * cover, the one the compositor skips and the window server does not; that one
 * leaves no press to mis-attribute.
 */
const EVIDENCE = {
  hover: ['pointermove', 'pointerover'],
  click: ['pointerdown'],
  selectText: ['pointerdown'],
  drag: ['pointerdown']
}

/** Whether the recorder's events say the system's input arrived at the target. */
export function deliveredOf(kind, events) {
  const want = EVIDENCE[kind] ?? []
  return (Array.isArray(events) ? events : []).some(
    (event) => event?.isTrusted === true && event?.inside === true && want.includes(event?.type)
  )
}

/** cliclick as the default `exec`: one process, one answer, a timeout. */
export function cliclickExec(args) {
  return new Promise((resolve, reject) => {
    execFile(CLICLICK_PATH, args, { timeout: 10_000 }, (error, stdout, stderr) => {
      if (!error) return resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
      if (error.code === 'ENOENT')
        return reject(
          new Error(`没有找到 ${CLICLICK_PATH}：先 brew install cliclick（系统级点击只在负责人验收时用）`)
        )
      reject(
        new Error(
          `cliclick 失败（${args.join(' ')}）：${error.message}${String(stderr ?? '').trim() ? `；${String(stderr).trim()}` : ''}`
        )
      )
    })
  })
}

// ---------------------------------------------------------------------------
// The window, in the main process
// ---------------------------------------------------------------------------

/**
 * Show and focus the window, and say how it was so it can be put back.
 *
 * `setAlwaysOnTop` is not decoration: the click goes wherever the pointer is on
 * the reader's whole screen, so a window that is merely focused — with anything
 * else raised in front of it — would send the press into the user's own app. The
 * window is raised for the length of one press and restored with everything
 * else.
 */
function reveal({ app, BrowserWindow }) {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) throw new Error('osAct：没有窗口可以点')
  const wasVisible = win.isVisible()
  // Read before raising: this is what `restore` puts back.
  const wasOnTop = win.isAlwaysOnTop()
  if (!wasVisible) win.show()
  win.focus()
  app.focus({ steal: true })
  win.setAlwaysOnTop(true)
  return {
    wasVisible,
    wasOnTop,
    contentBounds: win.getContentBounds(),
    zoom: win.webContents.getZoomFactor()
  }
}

/**
 * Put the window back: off the top, and hidden again if it was hidden.
 *
 * `app.hide()` is on macOS only (`process.platform` inside the app's own
 * process, not the CLI's). It matters: a hidden window keeps focus, and the
 * reader would then be typing into an app they cannot see.
 */
function restore({ app, BrowserWindow }, state) {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return
  win.setAlwaysOnTop(Boolean(state?.wasOnTop))
  if (state?.wasVisible) return
  win.hide()
  try {
    if (process.platform === 'darwin') app.hide()
  } catch {
    // Hiding the app is a courtesy; a platform without it keeps the window hidden.
  }
}

// ---------------------------------------------------------------------------
// The recorder, in the page
// ---------------------------------------------------------------------------

/**
 * Install the one-shot recorder. Runs in the page: no imports, no closures.
 *
 * The target is whatever the plan's point hit at install time — the same element
 * `planAct` hit-checked, since both ask the compositor about the same point — and
 * its box is frozen here so the judgement does not move under the press.
 *
 * Capture phase, because a handler further down may `stopPropagation` on its way
 * up and the press would then be invisible to a bubble-phase listener. Trusted
 * events are what prove the system sent them; the flag is recorded, not
 * filtered, so "an untrusted event arrived" is visible in the answer instead of
 * looking like silence.
 */
function install({ key, at }) {
  const target = document.elementFromPoint(at.x, at.y)
  const rect = target?.getBoundingClientRect() ?? null
  const describe = (element) => {
    if (!element) return '（空）'
    if (element === document) return 'document'
    const tag = String(element.tagName ?? '').toLowerCase()
    const classes = [...(element.classList ?? [])]
      .map((name) => `.${name}`)
      .join('')
    const landmark = element.closest?.('[data-landmark]')?.getAttribute('data-landmark')
    const name = String(element.getAttribute?.('aria-label') || element.textContent || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 40)
    return `${tag}${classes}${landmark ? `（地标 ${landmark}）` : ''}${name ? `「${name}」` : ''}`
  }
  const state = {
    at,
    rect: rect ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } : null,
    events: [],
    handlers: []
  }
  // A press on a button that reloads the page would otherwise leave nothing to
  // read: the document (and the recorder on it) is gone by the time we ask.
  const save = () => {
    try {
      sessionStorage.setItem(key, JSON.stringify(state.events))
    } catch {
      // A page that forbids storage is not a reason to fail the act.
    }
  }
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'click']) {
    const handler = (event) => {
      if (type === 'pointermove' && state.events.filter((row) => row.type === 'pointermove').length >= 4)
        return
      const x = Math.round(event.clientX)
      const y = Math.round(event.clientY)
      // One point of slack: the point was rounded to whole screen points and the
      // cursor lands on that grid, so a press on a hairline border can be half a
      // point outside the box it is meant for.
      const inside =
        state.rect !== null &&
        x >= state.rect.left - 1 &&
        x <= state.rect.right + 1 &&
        y >= state.rect.top - 1 &&
        y <= state.rect.bottom + 1
      state.events.push({
        type,
        isTrusted: event.isTrusted === true,
        x,
        y,
        inside,
        on: describe(event.target)
      })
      if (type !== 'pointermove') save()
    }
    document.addEventListener(type, handler, true)
    state.handlers.push([type, handler])
  }
  try {
    sessionStorage.removeItem(key)
  } catch {
    // Same as above: storage is a convenience, not the evidence.
  }
  window.__asideOsRecorder = state
  return { target: describe(target), box: state.rect }
}

/** What the recorder (or, after a reload, its mirror) saw. In the page. */
function read(key) {
  const live = window.__asideOsRecorder?.events
  if (Array.isArray(live) && live.length > 0) return live
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (Array.isArray(saved) && saved.length > 0) return saved
  } catch {
    // Unreadable mirror: an empty list is the honest answer.
  }
  return []
}

/** Take the recorder off the document. In the page; safe when it is not there. */
function remove(key) {
  const state = window.__asideOsRecorder
  if (state && Array.isArray(state.handlers)) {
    for (const [type, handler] of state.handlers) document.removeEventListener(type, handler, true)
  }
  delete window.__asideOsRecorder
  try {
    sessionStorage.removeItem(key)
  } catch {
    // Nothing to clean up.
  }
  return true
}

// ---------------------------------------------------------------------------

/** A poll interval, not a wait for a condition: the condition is the page's. */
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Poll the recorder until the evidence is in, or the deadline says it is not. */
async function waitForDelivery(page, kind, { waitMs, pollMs }) {
  const started = Date.now()
  for (;;) {
    const events = await page.evaluate(read, MIRROR_KEY)
    if (deliveredOf(kind, events) || Date.now() - started >= waitMs)
      return { events: Array.isArray(events) ? events : [], waitedMs: Date.now() - started }
    await pause(pollMs)
  }
}

/**
 * One act, through the operating system.
 *
 * Order matters: reveal the window, work out the screen point, refuse a kind
 * cliclick cannot send (before anything moves), install the recorder, then
 * click. The recorder goes on before the press — a recorder installed after it
 * would be asked about a moment nobody was watching.
 *
 * `exec(args)` is the whole outside world: the real cliclick by default, a spy in
 * the tests. `app` is a `launchApp` handle (its `.app.evaluate` is what reads the
 * window from the main process); `page` is that handle's page.
 */
export async function osAct({
  app,
  page,
  plan,
  act,
  exec = cliclickExec,
  waitMs = OS_WAIT_MS,
  pollMs = OS_POLL_MS
}) {
  const at = plan?.at
  if (!Number.isFinite(at?.x) || !Number.isFinite(at?.y))
    throw new Error('osAct：plan 没有给出页面坐标，没有发送任何输入')
  if (typeof app?.app?.evaluate !== 'function')
    throw new Error('osAct：需要一个 launchApp 的句柄（app.app.evaluate 读窗口位置）')
  const shown = await app.app.evaluate(reveal)
  try {
    const point = screenPoint(shown.contentBounds, at, shown.zoom)
    // Refuses a kind the system cannot send, before the pointer moves and before
    // the recorder goes on: an act that cannot be sent is a caller's mistake.
    const args = cliclickArgs(act.kind, point, act)
    const recorder = await page.evaluate(install, { key: MIRROR_KEY, at: { x: at.x, y: at.y } })
    await exec(args)
    const waited = await waitForDelivery(page, act.kind, { waitMs, pollMs })
    return {
      delivered: deliveredOf(act.kind, waited.events),
      events: waited.events,
      point,
      cssPoint: { x: at.x, y: at.y },
      args,
      target: recorder?.target ?? null,
      box: recorder?.box ?? null,
      waitedMs: waited.waitedMs
    }
  } finally {
    await page.evaluate(remove, MIRROR_KEY).catch(() => undefined)
    await app.app.evaluate(restore, shown).catch(() => undefined)
  }
}
