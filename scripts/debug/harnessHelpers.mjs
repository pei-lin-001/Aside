/**
 * The five helpers every migrated e2e uses, and the `pnpm dbg` session uses
 * (docs/plan/debug-harness.md §B/C, 阶段 3).
 *
 * One implementation, two callers: `e2e/harness.mjs` re-exports them for the
 * scenarios, and `scripts/debug/commands.mjs` runs the same shapes over the
 * socket, so a session and a test cannot drift into two ways of waiting.
 *
 * Why a helper instead of the same four lines in every test:
 *
 * - `settle()` throws only when the page did not go quiet, and the error carries
 *   the pending signals, the quiet time of each signal that was waited for, and
 *   the last 20 events: a failing test explains itself instead of pointing at a
 *   click three steps earlier.
 * - `act()` plans with the bridge, sends *real* pointer input at the coordinate
 *   the plan answered, then settles. A covered target is an error before any
 *   input is sent — Playwright's own click would land through the cover and the
 *   test would report a product that works.
 * - `audit()` treats a frozen list of known product problems (`known`) as
 *   expected and everything else as a failure, so a real violation cannot be
 *   absorbed by a loosened check.
 *
 * The numbers a test cannot see from here—which settle cost what—are kept in a
 * per-page ledger and merged into the record's `settleMs` by
 * `scripts/debug/testHook.mjs`.
 */
import { parseAct, parsePlace } from './args.mjs'

/** The bridge's own presence check, in the page: a string, as `evaluate` needs. */
const BRIDGE = 'typeof window.__asideDebug === "object" && window.__asideDebug !== null'

// ---------------------------------------------------------------------------
// Talking to the bridge
// ---------------------------------------------------------------------------

/**
 * One bridge call, as `{ value }` so a legitimate `undefined` is not confused
 * with a missing bridge. Two failures are named apart: a page without the bridge
 * (a launch that did not set ASIDE_E2E) and a bridge method that threw.
 */
async function bridgeCall(page, method, args = []) {
  let answer
  try {
    answer = await page.evaluate(
      // async + await: settle/goto/act return promises, and a promise nested in
      // the returned object serialises as `{}`; it must resolve in the page.
      async ([name, list]) => {
        const bridge = window.__asideDebug
        if (!bridge || typeof bridge[name] !== 'function') return { missing: true }
        return { value: await bridge[name].apply(bridge, list) }
      },
      [method, args]
    )
  } catch (error) {
    throw new Error(`调试桥的 ${method} 抛了错：${error?.message ?? error}`)
  }
  if (answer?.missing)
    throw new Error(
      `bridge missing: 页面里没有 window.__asideDebug（它只在 ASIDE_E2E / ASIDE_DEBUG 下安装；用 launchApp 启动应用就有）`
    )
  return answer?.value
}

// ---------------------------------------------------------------------------
// settleMs: what the record needs
// ---------------------------------------------------------------------------

/**
 * How long the bridge's settle calls made each page wait, summed.
 *
 * A `WeakMap` keyed by the page, so a closed app leaves nothing behind and two
 * apps under one test keep their own totals. `testHook.mjs` takes the larger of
 * this and what it reads from the event ring (the ring also counts settles a
 * scenario called on the bridge directly; the ledger is what survives a page
 * that closed before the record was written).
 */
const settleLedger = new WeakMap()

function ledgerOf(page) {
  let entry = settleLedger.get(page)
  if (!entry) {
    entry = { ms: 0, calls: 0, by: {}, longest: [] }
    settleLedger.set(page, entry)
  }
  return entry
}

function noteSettle(page, result) {
  if (!page || !result || typeof result.waitedMs !== 'number') return
  const entry = ledgerOf(page)
  entry.ms += result.waitedMs
  entry.calls += 1
  // Where the wait went: the whole call is charged to the signal that went
  // quiet last, which is the one the call was actually waiting on.
  const ms = Math.max(0, Math.round(result.waitedMs))
  const signal = settleCostOf(result)
  if (signal) entry.by[signal] = (entry.by[signal] ?? 0) + ms
  entry.longest.push({ ms, signal, pending: [...(result.pending ?? [])] })
  entry.longest.sort((a, b) => b.ms - a.ms)
  if (entry.longest.length > 3) entry.longest.length = 3
}

/**
 * The signal one settle call paid for: the one with the latest `quietAt`.
 * `null` when no signal was busy (the page was already still; the call cost
 * only settle's own lag frames).
 */
export function settleCostOf(result) {
  let signal = null
  let last = -Infinity
  for (const [name, at] of Object.entries(result?.quietAt ?? {})) {
    if (typeof at !== 'number' || !Number.isFinite(at)) continue
    if (at > last) {
      signal = name
      last = at
    }
  }
  return signal
}

/** One page's settle costs, as the record's `settleMs/settleCalls/settleBy/settleTop`. */
export function settleStatsOf(page) {
  const entry = settleLedger.get(page)
  if (!entry) return { settleMs: 0, settleCalls: 0, settleBy: {}, settleTop: [] }
  return {
    settleMs: Math.round(entry.ms),
    settleCalls: entry.calls,
    settleBy: { ...entry.by },
    settleTop: entry.longest.map((call) => ({ ...call, pending: [...call.pending] }))
  }
}

/** Several pages' stats (a test with more than one app) as one: sums add, top 3 of the union. */
export function mergeSettleStats(parts = []) {
  const out = { settleMs: 0, settleCalls: 0, settleBy: {}, settleTop: [] }
  for (const part of parts) {
    if (!part) continue
    out.settleMs += Number(part.settleMs) || 0
    out.settleCalls += Number(part.settleCalls) || 0
    for (const [name, ms] of Object.entries(part.settleBy ?? {}))
      out.settleBy[name] = (out.settleBy[name] ?? 0) + (Number(ms) || 0)
    out.settleTop.push(...(part.settleTop ?? []))
  }
  out.settleMs = Math.round(out.settleMs)
  out.settleTop.sort((a, b) => b.ms - a.ms)
  if (out.settleTop.length > 3) out.settleTop.length = 3
  return out
}

/** The settle total for one page, as the record's `settleMs`. */
export function settleMsOf(page) {
  return Math.round(settleLedger.get(page)?.ms ?? 0)
}

/** How many settles this page has been through (a test that waited at all). */
export function settleCallsOf(page) {
  return settleLedger.get(page)?.calls ?? 0
}

/** Forget a page's ledger; called by the harness when the app closes. */
export function forgetSettle(page) {
  settleLedger.delete(page)
}

// ---------------------------------------------------------------------------
// settle / goto
// ---------------------------------------------------------------------------

/** One event as a line of a failure report: time, kind, then the detail. */
export function describeEvent(event) {
  const at = new Date(event.t).toISOString().slice(11, 23)
  const rest = { ...event }
  delete rest.t
  delete rest.kind
  let detail
  if (event.kind === 'ipc') detail = `${rest.channel} ${rest.ms}ms ${rest.ok ? 'ok' : '失败'}`
  else if (event.kind === 'action') detail = rest.name
  else if (event.kind === 'error') {
    const stack = String(rest.stack ?? '')
      .split('\n')
      .slice(0, 3)
      .join(' / ')
    detail = `${rest.source}: ${rest.message}${stack ? `（${stack}）` : ''}`
  } else if (event.kind === 'settle')
    detail = `${rest.result?.waitedMs}ms ${rest.result?.ok ? '停稳' : '未停稳'}`
  else if (event.kind === 'act') detail = `${rest.act?.kind} ${rest.act?.landmark ?? rest.act?.keys ?? ''} ${rest.ok ? 'ok' : '被挡住'}`
  else detail = JSON.stringify(rest)
  return `${at} ${event.kind} ${detail}`
}

/**
 * The error a `settle` that did not go quiet produces: what was still moving,
 * when each signal it did wait for last went quiet, and the last 20 events.
 *
 * A timeout is the one failure where the test's own stack says nothing useful
 * (it points at the wait), so the scene travels in the message.
 */
export async function settleFailure(page, result, { timeoutMs } = {}) {
  const events = await bridgeCall(page, 'events').catch(() => null)
  const tail = Array.isArray(events) ? events.slice(-20).map(describeEvent) : []
  const quiet = Object.entries(result.quietAt ?? {}).map(([signal, ms]) => `${signal} ${ms}ms`)
  return new Error(
    [
      `settle 没有等到界面静止：${result.waitedMs}ms${timeoutMs === undefined ? '' : `（上限 ${timeoutMs}ms）`}`,
      `pending：${result.pending?.join('、') || '（空）'}`,
      `quietAt：${quiet.join('、') || '（无）'}`,
      `最近 ${tail.length} 条事件：`,
      ...tail.map((line) => `  ${line}`)
    ].join('\n')
  )
}

/** Throws unless the bridge's answer says the page is quiet; returns it. */
export async function checkSettled(page, result, { timeoutMs } = {}) {
  noteSettle(page, result)
  if (!result || result.ok !== true) throw await settleFailure(page, result ?? {}, { timeoutMs })
  return result
}

/**
 * Wait until the page is quiet (`settle(page, { timeoutMs })`).
 *
 * Throws only when the bridge says `ok: false`, and then with the scene in the
 * message (see `settleFailure`). Returns the `SettleResult`, whose `waitedFor`
 * and `quietAt` say what the wait actually cost — the number to look at when a
 * migrated file got slower instead of faster.
 */
export async function settle(page, { timeoutMs } = {}) {
  const result = await bridgeCall(page, 'settle', timeoutMs === undefined ? [] : [{ timeoutMs }])
  return checkSettled(page, result, { timeoutMs })
}

/**
 * `waitUntil(check, { timeoutMs, intervalMs, what })`: poll a condition that
 * lives outside the page (a file on disk, a main-process log line, a record
 * another process wrote) until it returns something truthy, and return that.
 *
 * This is the replacement for "sleep, then assume the debounce/save landed":
 * the page looks still while a debounce is pending, so `settle` cannot see it;
 * the fact is the file. On timeout it throws with `what` and the last value
 * seen, so a failure says what never happened instead of "timed out".
 */
export async function waitUntil(check, { timeoutMs = 5000, intervalMs = 50, what = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs
  let last
  let lastError
  for (;;) {
    try {
      last = await check()
      lastError = undefined
      if (last) return last
    } catch (error) {
      lastError = error
    }
    if (Date.now() >= deadline) {
      const seen = lastError ? `error: ${lastError.message ?? lastError}` : `last value: ${JSON.stringify(last)?.slice(0, 200)}`
      throw new Error(`waitUntil: ${what} not true within ${timeoutMs}ms (${seen})`)
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs)) // poll interval, not a fixed wait
  }
}

/**
 * A `Place` object as is, or a shorthand that needs no lookup in the seed:
 * `settings:阅读`, `library`, `manuscripts`, `notes:all`. Places named by a
 * title (`conversation:…`, `paper:…`) need the seed's ids; pass the object
 * (`{ kind: 'paper', paperId }`) — the dbg CLI is what resolves titles.
 */
function placeOf(place) {
  if (place && typeof place === 'object' && typeof place.kind === 'string') return place
  const parsed = parsePlace(place)
  if ('ref' in parsed || parsed.kind === 'projectFile')
    throw new Error(`goto 的简写 ${place} 需要 id：传 Place 对象，例如 { kind: '${parsed.kind}', … }`)
  return parsed
}

/**
 * `goto(page, place, state?)`: the bridge's `goto`, then the same quiet check
 * `settle` makes. Returns the `SettleResult`.
 */
export async function goto(page, place, state) {
  const result = await bridgeCall(page, 'goto', [placeOf(place), state ?? { kind: 'rest' }])
  return checkSettled(page, result)
}

// ---------------------------------------------------------------------------
// act
// ---------------------------------------------------------------------------

const STEPS = 8

/** A human name for a planned action, for messages. */
export function describeAct(action) {
  if (!action) return '（无动作）'
  if (action.kind === 'key') return `按键 ${action.keys}`
  const at = `${action.landmark}${action.index === undefined ? '' : `[${action.index}]`}`
  const control = action.control ? ` control=${action.control}` : ''
  if (action.kind === 'drag') return `拖动 ${at} by ${action.dx},${action.dy}`
  return `${action.kind} ${at}${control}`
}

/** One violation as a line: check, target, measured, expected. */
export function describeViolation(violation) {
  return `[${violation.check}] ${violation.target}：实测 ${violation.measured}，期望 ${violation.expected}`
}

/**
 * The first line of a landmark's own text, in viewport coordinates: where a
 * selectText drag starts and ends.
 *
 * A selection is a drag across words, and the landmark's centre is usually the
 * middle of a paragraph — dragging from there selects half of it and proves
 * nothing about the pipeline. The first text line is where a reader starts.
 * Answers null when the landmark has no text of its own on screen, and the
 * caller then falls back to the plan's coordinate.
 */
async function textLineSpan(page, action) {
  try {
    return await page.evaluate(
      ({ landmark, index }) => {
        const root = [...document.querySelectorAll(`[data-landmark="${landmark}"]`)][index ?? 0]
        if (!root) return null
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent || !node.textContent.trim()) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          const line = [...range.getClientRects()].find((rect) => rect.width >= 8 && rect.height >= 4)
          if (!line) continue
          const y = Math.round(line.top + line.height / 2)
          const from = { x: Math.round(line.left + 2), y }
          const to = { x: Math.round(line.right - 2), y }
          if (to.x - from.x < 8) continue
          return { from, to }
        }
        return null
      },
      { landmark: action.landmark, index: action.index ?? 0 }
    )
  } catch {
    return null
  }
}

/** The real input for a planned action, sent at the coordinate the plan answered. */
async function sendInput(page, action, at) {
  if (action.kind === 'key') {
    await page.keyboard.press(action.keys)
    return
  }
  if (action.kind === 'hover') {
    await page.mouse.move(at.x, at.y)
    return
  }
  if (action.kind === 'click') {
    await page.mouse.click(at.x, at.y)
    return
  }
  if (action.kind === 'drag') {
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.move(at.x + action.dx, at.y + action.dy, { steps: Math.max(5, STEPS) })
    await page.mouse.up()
    return
  }
  // selectText: across the landmark's first text line, which is what a reader
  // does; the plan's point only proved the landmark is reachable.
  const span = await textLineSpan(page, action)
  const from = span?.from ?? at
  const to = span?.to ?? { x: at.x + 80, y: at.y }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: Math.max(5, STEPS) })
  await page.mouse.up()
}

/**
 * `act(page, spec)`: hover / click / selectText / drag / key, the reader's way.
 *
 * `spec` is an `Act` from `src/shared/debug.ts`, or the shorthand `pnpm dbg`
 * accepts (`'hover:rail-row[1]'`, `'click:page-head control=导出'`). The flow is
 * the plan's: `planAct` → on a violation throw with the violation and send
 * nothing → otherwise send real input at `at` → `settle`. Returns `ActResult`.
 */
export async function act(page, spec) {
  const action = typeof spec === 'string' ? parseAct(spec) : spec
  if (!action || typeof action !== 'object') throw new Error(`act 需要一个动作或一个简写，收到 ${String(spec)}`)
  const plan = await bridgeCall(page, 'planAct', [action])
  if (plan?.violation)
    throw new Error(`act ${describeAct(action)} 没有发送输入：${describeViolation(plan.violation)}`)
  const at = plan?.at
  if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y))
    throw new Error(`act ${describeAct(action)}：planAct 没有给出坐标，没有发送任何输入`)
  await sendInput(page, action, at)
  const settled = await settle(page)
  return { ok: true, settle: settled }
}

// ---------------------------------------------------------------------------
// speedMotion
// ---------------------------------------------------------------------------

/**
 * The CDP session a page's animation rate is set on, one per page.
 *
 * Per page, so two apps under one test do not share a rate. Cached because the
 * rate is a property of the session, not of the call: setting it twice would
 * only reopen the same target. It survives a reload — measured on 2026-12-03 on
 * this app, `page.reload()` kept the rate and the left rail's unfold still took
 * 55 ms instead of 380 — so nothing here listens for `load`.
 */
const animationSessions = new WeakMap()

/** The session for this page, with the Animation domain already enabled. */
async function animationSession(page) {
  const cached = animationSessions.get(page)
  if (cached) return cached
  const context = page.context?.()
  if (!context || typeof context.newCDPSession !== 'function')
    throw new Error('speedMotion 需要一个 Playwright 页面（page.context().newCDPSession 不存在）')
  const session = await context.newCDPSession(page)
  await session.send('Animation.enable')
  animationSessions.set(page, session)
  return session
}

/**
 * The bridge's half of the speed-up, reported as `'on' | 'off' | 'unavailable'`.
 *
 * Motion's springs run on the main thread — the right column writes its margin
 * as an inline style every frame — so no CDP playback rate reaches them. The
 * bridge is where that half belongs (`window.__asideDebug.instantMotion(on)`);
 * until it exists, a test gets the CSS/WAAPI half and this says so instead of
 * pretending the whole page is fast.
 */
async function instantMotion(page, on) {
  return page.evaluate(async (enabled) => {
    const bridge = window.__asideDebug
    if (!bridge || typeof bridge.instantMotion !== 'function') return 'unavailable'
    await bridge.instantMotion(enabled)
    return enabled ? 'on' : 'off'
  }, on)
}

/**
 * `speedMotion(page, rate)`: play the page's motion at `rate` (`1` restores).
 *
 * Same code path, same final state, less waiting: Chrome's own
 * `Animation.setPlaybackRate` runs CSS transitions, CSS animations and WAAPI
 * animations faster without touching a single line of the app. It is for the
 * scenarios whose subject is not the animation; a file that asserts a frame or
 * a duration keeps `rate = 1`.
 *
 * What it does **not** speed up, and a test must not assume otherwise:
 *
 * - Motion's main-thread springs. The right column's entrance is `marginRight`
 *   written as an inline style every frame, not an `Animation` object, so its
 *   settle is unchanged (measured: 765 ms at rate 1 and at rate 10; only the
 *   accelerated `quietAt.animations` drops, 611 ms → 274 ms, while `layout`
 *   stays at ~720 ms). Its opacity spring *is* WAAPI and does speed up.
 * - JS timers. A `setTimeout` the app scheduled runs at real time, which is
 *   right: `settle` waits for a change that has not happened yet, not for
 *   motion. The left rail's fold therefore stops at ~135 ms (a timer), not at
 *   the ~40 ms its animations take.
 *
 * Measured on this app at `rate = 10` (two runs each): the left rail's unfold
 * 380 ms → 56 ms, its fold 255 ms → 46–139 ms (the 139 ms is a JS timer that
 * happened to be pending, the 46 ms is the same fold with none), and
 * `quietAt.animations` 364 ms → 40 ms for both. Returning the `motion` verdict
 * is how a caller can tell whether it got the bridge half as well.
 */
export async function speedMotion(page, rate = 1) {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0)
    throw new Error(`speedMotion 的速率要是正数，收到 ${String(rate)}`)
  const apply = async (session) => session.send('Animation.setPlaybackRate', { playbackRate: rate })
  let session = await animationSession(page)
  try {
    await apply(session)
  } catch {
    // A renderer that was replaced leaves the old session detached; a fresh one
    // is the same call from the caller's side.
    animationSessions.delete(page)
    session = await animationSession(page)
    await apply(session)
  }
  return { playbackRate: rate, cdp: 'ok', motion: await instantMotion(page, rate > 1) }
}

// ---------------------------------------------------------------------------
// snapshot / audit
// ---------------------------------------------------------------------------

/** `snapshot(page)`: the window as one object (`Snapshot` in the contract). */
export async function snapshot(page) {
  return bridgeCall(page, 'snapshot')
}

/**
 * A target's structure: the address with the label each step carries removed.
 *
 * `rail-row[1] › button「为什么不能直接双三次3 小时前」` is the structure
 * `rail-row[1] › button`, and `page-head › span[aria-label="历史"]` keeps its
 * attributes because they are the address of that control, not a name that can
 * be retyped. The bracketed part is the only place a label lives (see
 * `targetOf` in `src/renderer/src/debug/controls.ts`).
 *
 * A rail row's label is its title *and* its relative stamp, and the stamp is
 * a clock: a `known` entry that carried it would go red on its own minutes
 * after a slow machine, or at local midnight. The structure is what a row is;
 * the label is evidence for the reader.
 */
export function targetStructure(target) {
  return String(target ?? '')
    .replace(/「[^」]*」/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Whether a violation is one of the frozen product problems: same place, same
 * check, and the same structure (`targetStructure`). Exact, not prefix — a
 * `rail-row` entry must not absorb `rail-row[1]`, and `rail-row[1]` must not
 * absorb `rail-row[10]`.
 *
 * The same rule `e2e/audit-selfcheck.e2e.mjs` uses, so a `KNOWN` list can be
 * moved to another scenario without changing meaning.
 */
export function isKnownViolation(violation, known = []) {
  const structure = targetStructure(violation?.target)
  return known.some(
    (entry) =>
      entry.place === violation?.place &&
      entry.check === violation?.check &&
      targetStructure(entry.target) === structure
  )
}

/** The violations a `known` list does not excuse (all of them without a list). */
export function unexpectedViolations(violations, known = []) {
  return known && known.length ? violations.filter((violation) => !isKnownViolation(violation, known)) : violations
}

/**
 * `audit(page, { checks, known })`: the built-in checks, with `known` excused.
 *
 * Throws when a violation is not in `known` — a list of `{ place, check,
 * target }`, matched by `isKnownViolation`. With no `known`, every violation
 * fails the call: an audit nothing may fail is not an audit. Returns the
 * violations the page did report (so a caller can log the known ones).
 */
export async function audit(page, { checks, known } = {}) {
  const violations = await bridgeCall(page, 'audit', checks ? [{ checks }] : [])
  if (!Array.isArray(violations)) throw new Error('audit 没有返回违例列表')
  const unexpected = unexpectedViolations(violations, known)
  if (unexpected.length) {
    const lines = unexpected.map((violation) => `  ${describeViolation(violation)}`).join('\n')
    throw new Error(
      `audit 报出了 ${unexpected.length} 处不在 known 里的违例（共 ${violations.length} 处）：\n${lines}`
    )
  }
  return violations
}

/** Whether the page has the bridge (`false` for a page without ASIDE_E2E). */
export async function hasBridge(page) {
  try {
    return Boolean(await page.evaluate(BRIDGE))
  } catch {
    return false
  }
}
