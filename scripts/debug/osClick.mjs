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

// ---------------------------------------------------------------------------
// Dragging a selection, through the operating system
// ---------------------------------------------------------------------------

/**
 * The recorder `osDrag` installs (see `installDrag`).
 *
 * `osAct`'s recorder watches pointer events because it is about a *press*
 * landing on a target. A drag of selected text is a different question: the
 * browser starts a native drag from the selection (or refuses to), and the
 * answer lives in `dragstart` / `dragover` / `drop`, which the pointer events
 * never mention. Both are recorded, so "the press arrived but no drag ever
 * started" and "a drag started but nothing accepted it" are told apart.
 */

/**
 * The cliclick arguments for one drag from `from` to `to` (screen points).
 *
 * `dd:` presses, `dm:` moves with the button down, `du:` releases. One `dm:` is
 * not a drag — the browser needs to see the pointer travel while the button is
 * held — so the path is walked in `steps` moves of equal size, each one
 * separated by `waitMs` (`-w` on the first argument), which is the same order of
 * magnitude as a hand moving a few pixels per event. A modifier is held with
 * `kd:` before the press and let go with `ku:` after the release, so ⌥ copies
 * instead of moving (the platform's own rule for dragging a selection).
 */
export function osDragArgs(from, to, { modifiers = [], steps = 6, waitMs = 30 } = {}) {
  const x = Math.round(Number(from?.x))
  const y = Math.round(Number(from?.y))
  const tx = Math.round(Number(to?.x))
  const ty = Math.round(Number(to?.y))
  if (![x, y, tx, ty].every(Number.isFinite)) throw new Error('osDragArgs：起点和终点要是两对屏幕坐标')
  const count = Math.max(1, Math.round(Number(steps) || 1))
  const args = ['-w', String(Math.max(0, Math.round(Number(waitMs) || 0)))]
  const held = Array.isArray(modifiers) ? modifiers.map((name) => String(name).toLowerCase()) : []
  for (const name of held) args.push(`kd:${name}`)
  args.push(`dd:${x},${y}`)
  for (let step = 1; step <= count; step += 1) {
    const px = Math.round(x + ((tx - x) * step) / count)
    const py = Math.round(y + ((ty - y) * step) / count)
    args.push(`dm:${px},${py}`)
  }
  args.push(`du:${tx},${ty}`)
  for (const name of held.slice().reverse()) args.push(`ku:${name}`)
  return args
}

/**
 * What the recorder saw during a drag, and whether that is a delivered one.
 *
 * Delivered means the system's own press was let go in the page: a trusted
 * `mousedown` and a trusted `mouseup`. Whether a drag *started* is a separate
 * fact, reported as `dragging` — a page can be perfectly reachable and still
 * refuse to drag its selection, and that is the difference this call exists to
 * see.
 */
export function dragSummary(events, { from, to } = {}) {
  const rows = Array.isArray(events) ? events : []
  const trusted = (type) => rows.some((event) => event?.type === type && event?.isTrusted === true)
  const near = (point, event) => {
    if (!point || !event) return false
    return Math.abs(Number(event.x) - Number(point.x)) <= 2 && Math.abs(Number(event.y) - Number(point.y)) <= 2
  }
  return {
    delivered: trusted('mousedown') && trusted('mouseup'),
    dragging: trusted('dragstart'),
    dropped: trusted('drop'),
    ended: trusted('dragend'),
    startedAt: rows.find((event) => event?.type === 'mousedown'),
    released: [...rows].reverse().find((event) => event?.type === 'mouseup'),
    movedTo: rows.some((event) => event?.type === 'mousemove' && near(to, event)),
    leftFrom: rows.some((event) => event?.type === 'mousedown' && (!from || near(from, event)))
  }
}

/** The recorder for `osDrag`, in the page: capture phase, trusted flags kept. */
function installDrag(key) {
  const state = { events: [], handlers: [] }
  for (const type of ['mousedown', 'pointerdown', 'mousemove', 'dragstart', 'dragover', 'drop', 'mouseup', 'dragend', 'pointerup']) {
    const handler = (event) => {
      // `mousemove` is the noisy one: a handful is evidence of travel, a hundred
      // is a list nobody reads.
      if (type === 'mousemove' && state.events.filter((row) => row.type === 'mousemove').length >= 12) return
      // Whether the press landed inside the *selection* is ProseMirror's own
      // `mightDrag` question: a press outside the selected words starts a new
      // selection in every editor, so a drag that never begins there is not a
      // bug. Read here, at press time, because the selection moves with the press.
      const insideSelection = (() => {
        if (type !== 'mousedown' && type !== 'pointerdown') return null
        const range = getSelection()?.rangeCount ? getSelection().getRangeAt(0) : null
        if (!range) return false
        const x = event.clientX
        const y = event.clientY
        return [...range.getClientRects()].some(
          (rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
        )
      })()
      const row = {
        type,
        isTrusted: event.isTrusted === true,
        x: Math.round(event.clientX ?? 0),
        y: Math.round(event.clientY ?? 0),
        buttons: event.buttons ?? null,
        insideSelection,
        types: event.dataTransfer ? [...event.dataTransfer.types] : null,
        on: (() => {
          const element = event.target
          if (!element) return '（空）'
          if (element === document) return 'document'
          const tag = String(element.tagName ?? '').toLowerCase()
          const landmark = element.closest?.('[data-landmark]')?.getAttribute('data-landmark')
          return `${tag}${landmark ? `（地标 ${landmark}）` : ''}`
        })()
      }
      state.events.push(row)
      // `defaultPrevented` is only final after the event has been through every
      // listener, so it is read on the window's bubble phase and written back
      // onto the row that captured it.
      if (type === 'mousedown' || type === 'pointerdown') {
        const late = (lateEvent) => {
          if (lateEvent !== event) return
          row.defaultPrevented = lateEvent.defaultPrevented === true
          window.removeEventListener(lateEvent.type, late)
        }
        window.addEventListener(type, late)
      }
    }
    document.addEventListener(type, handler, true)
    state.handlers.push([type, handler])
  }
  window.__asideOsDrag = state
  return true
}

function readDrag() {
  return window.__asideOsDrag?.events ?? []
}

function removeDrag() {
  const state = window.__asideOsDrag
  if (state) for (const [type, handler] of state.handlers) document.removeEventListener(type, handler, true)
  delete window.__asideOsDrag
  return true
}

/**
 * One drag, from a page point to another, sent by the operating system.
 *
 * The same shape as `osAct` — reveal, convert, record, send, judge, restore —
 * because the risk is the same one: a hidden window, a zoomed page, a point that
 * rounds to the wrong pixel. What is different is the question. A press proves a
 * click arrived; a drag of selected text also has to be *started* by the browser
 * and *accepted* by something on the way, so the recorder keeps `dragstart`,
 * `dragover` and `drop` as well, and the answer says which of them happened.
 *
 * `modifiers` are held for the whole gesture (`['alt']` copies instead of
 * moving), because that is how the platform tells the two apart.
 *
 * A drag of selected *text* must be set up in the same visible stretch, with a
 * real mouse too (`osShow`, then a `dc:` double-click, then this): a selection
 * made by script while the window was hidden is not the one a reader makes, and
 * Chromium treats the next press as the start of a new selection instead of a
 * drag. Without that, this call reports a delivered press and no `dragstart`,
 * which looks like a product bug and is not one.
 */
export async function osDrag({
  app,
  page,
  from,
  to,
  modifiers = [],
  exec = cliclickExec,
  steps = 6,
  waitMs = 30,
  pressPauseMs = 0,
  settleMs = 250
}) {
  if (!Number.isFinite(from?.x) || !Number.isFinite(from?.y))
    throw new Error('osDrag：起点不是页面坐标')
  if (!Number.isFinite(to?.x) || !Number.isFinite(to?.y)) throw new Error('osDrag：终点不是页面坐标')
  if (typeof app?.app?.evaluate !== 'function')
    throw new Error('osDrag：需要一个 launchApp 的句柄（app.app.evaluate 读窗口位置）')
  const shown = await app.app.evaluate(reveal)
  try {
    const pointFrom = screenPoint(shown.contentBounds, from, shown.zoom)
    const pointTo = screenPoint(shown.contentBounds, to, shown.zoom)
    const args = osDragArgs(pointFrom, pointTo, { modifiers, steps, waitMs })
    await page.evaluate(installDrag, null)
    // `-w` is only read at the start of a cliclick invocation, so a pause
    // between the press and the first move is a second invocation: `dd` leaves
    // the button down, the next call carries it away.
    const pressAt = args.findIndex((arg) => arg.startsWith('dd:'))
    const settle = Math.max(0, Math.round(Number(pressPauseMs) || 0))
    if (settle > 0 && pressAt >= 0) {
      await exec(args.slice(0, pressAt + 1))
      await pause(settle)
      await exec(args.slice(pressAt + 1))
    } else {
      await exec(args)
    }
    // The release is the last thing cliclick sends; a drag the page still has to
    // finish (a drop handler, a transaction) gets one poll interval to land.
    if (settleMs > 0) await pause(settleMs)
    const events = await page.evaluate(readDrag)
    return {
      ...dragSummary(events, { from, to }),
      events: Array.isArray(events) ? events : [],
      from: pointFrom,
      to: pointTo,
      args
    }
  } finally {
    await page.evaluate(removeDrag).catch(() => undefined)
    await app.app.evaluate(restore, shown).catch(() => undefined)
  }
}

/**
 * The window, shown and left that way.
 *
 * A drag of selected text cannot be measured in one call: the selection has to
 * be made by a real mouse too, and a selection made while the window was hidden
 * is not the one a reader makes. So the caller shows the window, selects with a
 * real click, drags, and puts the window back through `restore()` — in a
 * `finally`, because a window left on the user's screen is the one failure this
 * harness must never have.
 */
export async function osShow(app) {
  if (typeof app?.app?.evaluate !== 'function')
    throw new Error('osShow：需要一个 launchApp 的句柄（app.app.evaluate 读窗口位置）')
  const shown = await app.app.evaluate(reveal)
  let done = false
  return {
    contentBounds: shown.contentBounds,
    zoom: shown.zoom,
    async restore() {
      if (done) return
      done = true
      await app.app.evaluate(restore, shown).catch(() => undefined)
    }
  }
}
