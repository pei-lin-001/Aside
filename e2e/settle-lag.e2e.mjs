/**
 * `settle()` returns at most `SETTLE_LAG_FRAMES` frames after the page is quiet
 * (`docs/plan/debug-harness.md` budget table, `docs/plan/gate-selfproof.md` §四.1).
 *
 * The budget was a constant with no reader. This file is the reader: it makes a
 * change whose end is known, counts frames with its own `requestAnimationFrame`
 * ticker (nothing from settle's account is used to time anything), and compares
 * the frame the change was on screen with the frame settle's promise resolved on.
 *
 * Three changes, because they end in three different ways:
 *
 * - `300ms transition`: a CSS transition on a box of ours. It ends when
 *   `transitionend` fires, and "on screen" is the first frame where the box has
 *   no running animation left.
 * - `layout`: the box's width is written inside a frame callback, so that frame
 *   is the one that renders it (`rAF` callbacks run before style and paint).
 * - `400ms setTimeout`: a tracked one-shot timer (≤ `MAX_TRACKED_DELAY`) writes
 *   the box, so settle's `timers` signal is what it has to wait for; "on
 *   screen" is the first frame that reads the new box.
 *
 * The box carries `data-landmark`, which is what settle's layout signal is
 * computed from (`geometrySignature` reads every `[data-landmark]` box), and it
 * is *ours*: no app `ResizeObserver` watches it, so moving it cannot schedule
 * work of the app's own. Its id is deliberately not one of `LANDMARKS`, so
 * `snapshot()` and `audit()` never see it. The decision this file takes — the
 * reference frame is the first frame that *renders* the change, not the task
 * that wrote it — is what "the interface is quiet" means in the budget; both are
 * reported below so the data can be read either way.
 *
 * `ASIDE_SETTLE_NEGATIVE=1` makes settle late on purpose: the test wraps the
 * call with four extra frames before it returns (test side only, nothing in the
 * app changes). The same measurement must then fail with the frame differences
 * in the message — that is the proof this file can catch a late return, and not
 * only a green run.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { launchApp, settle } from './harness.mjs'
import { seedTour } from './tourFixtures.mjs'
import { SETTLE_LAG_FRAMES } from '../src/shared/debug.ts'

const NEGATIVE = process.env.ASIDE_SETTLE_NEGATIVE === '1'
/** Runs per kind: five normal, two in the negative run (both must be red). */
const RUNS = NEGATIVE ? 2 : 5
/** The wrapper's cost: enough that the measurement cannot pass by luck. */
const EXTRA_FRAMES = NEGATIVE ? 4 : 0

const KINDS = [
  ['transition', '300ms 的 CSS transition', 'animations'],
  ['layout', '不带动画的布局变化', 'layout'],
  ['timer', '400ms 的 setTimeout 改 DOM', 'timers']
]

/**
 * One measurement, entirely inside the page.
 *
 * The frame number of a moment is the last frame whose own timestamp is not
 * after it (`document.timeline.currentTime` is the frame's time for the whole
 * frame, so an event fired before the frame's callbacks and settle resolving
 * during them land on the same number — which is what makes the two numbers
 * comparable).
 */
async function measure(page, kind) {
  return page.evaluate(
    async ({ kind, extraFrames }) => {
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
      const TARGET = 200
      const TIMER_MS = 400

      const frames = []
      let running = true
      let begun = false
      let seen = null
      let event = null
      let applyNow = null
      let transitionRan = false

      // A box of ours, a landmark to the layout signature and to nothing else.
      const probe = document.createElement('div')
      probe.dataset.landmark = 'settle-lag-probe'
      probe.style.cssText =
        'position:fixed;left:0;top:0;width:10px;height:10px;pointer-events:none;background:transparent;z-index:0'
      if (kind === 'transition') probe.style.transition = 'width 300ms linear'
      document.body.appendChild(probe)
      // Commit the starting box before anything is measured.
      probe.getBoundingClientRect()

      const width = () => Math.round(probe.getBoundingClientRect().width)
      const animating = () => probe.getAnimations().some((animation) => animation.playState === 'running')
      // "On screen": the frame the reader sees the change in.
      const changeSeen = () => {
        if (kind !== 'transition') return width() >= TARGET
        if (animating()) {
          transitionRan = true
          return false
        }
        // A transition too short for any frame to see it running is still a
        // change: `transitionend` is then the frame it landed on.
        return transitionRan || event !== null
      }

      const tick = () => {
        const now = document.timeline.currentTime
        frames.push(now)
        if (applyNow) {
          const apply = applyNow
          applyNow = null
          apply()
        }
        if (begun && seen === null && changeSeen()) seen = now
        if (running) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      // One frame so the ticker is registered ahead of settle's own callback in
      // every frame that follows (callbacks run in registration order).
      await nextFrame()

      if (kind === 'layout') {
        applyNow = () => {
          probe.style.width = `${TARGET}px`
          event = document.timeline.currentTime
        }
      } else if (kind === 'transition') {
        probe.addEventListener(
          'transitionend',
          () => {
            event = document.timeline.currentTime
          },
          { once: true }
        )
        probe.style.width = `${TARGET}px`
      } else {
        setTimeout(() => {
          probe.style.width = `${TARGET}px`
          event = document.timeline.currentTime
        }, TIMER_MS)
      }
      begun = true

      const result = await window.__asideDebug.settle()
      let returned = document.timeline.currentTime
      // The negative wrapper: test side only, and inside the page because the
      // moment that matters is the frame it answers on.
      for (let index = 0; index < extraFrames; index += 1) {
        await nextFrame()
        returned = document.timeline.currentTime
      }
      running = false
      probe.remove()

      const frameOf = (moment) => {
        if (moment === null) return null
        let at = 0
        for (let index = 0; index < frames.length; index += 1) if (frames[index] <= moment) at = index
        return at
      }
      const seenFrame = frameOf(seen)
      const returnFrame = frameOf(returned)
      return {
        ok: result.ok,
        waitedMs: result.waitedMs,
        frames: result.frames,
        waitedFor: Array.isArray(result.waitedFor) ? result.waitedFor : [],
        eventFrame: frameOf(event),
        seenFrame,
        returnFrame,
        // Frames from the one that put the change on screen to the one settle
        // answered on. A negative number means settle answered before the change
        // was visible — an early return, the failure this also has to catch.
        lag: seenFrame === null || returnFrame === null ? null : returnFrame - seenFrame
      }
    },
    { kind, extraFrames: EXTRA_FRAMES }
  )
}

/** One run as a line of the failure report. */
function describeRun(index, run) {
  const event = run.eventFrame === null ? '无' : `事件帧 ${run.eventFrame}`
  const seen = run.seenFrame === null ? '无' : `可见帧 ${run.seenFrame}`
  const waited = run.waitedFor.length ? run.waitedFor.join('、') : '（空）'
  return `  第 ${index + 1} 次：${seen}、${event} → 返回帧 ${run.returnFrame}，帧差 ${run.lag}；settle 自报 ${run.frames} 帧 / ${run.waitedMs}ms，waitedFor ${waited}`
}

test(
  'settle 在界面静止之后最多 SETTLE_LAG_FRAMES 帧返回（独立计帧）',
  { timeout: 300_000 },
  async (t) => {
    const app = await launchApp({ seed: seedTour, label: 'settle-lag', motion: 'real' })
    t.after(() => app.close())
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 30_000 })
    await page.waitForFunction(() => Boolean(window.__asideDebug), undefined, { timeout: 20_000 })
    // Every measurement starts from a quiet page, so a slow first paint is not
    // counted as settle's lag.
    await settle(page)

    for (const [kind, label, signal] of KINDS) {
      await t.test(`${label}：变化上屏到 settle 返回 ≤ ${SETTLE_LAG_FRAMES} 帧`, async () => {
        const runs = []
        for (let index = 0; index < RUNS; index += 1) runs.push(await measure(page, kind))

        const notQuiet = runs.filter((run) => run.ok !== true)
        assert.deepEqual(
          notQuiet.map((run) => run.waitedMs),
          [],
          `${label}：settle 没有停稳（${notQuiet.map((run) => `${run.waitedMs}ms`).join('、')}），这一轮不能用来量帧差\n${runs
            .map((run, index) => describeRun(index, run))
            .join('\n')}`
        )

        const late = runs.filter((run) => run.lag === null || run.lag > SETTLE_LAG_FRAMES)
        const early = runs.filter((run) => run.lag !== null && run.lag < 0)
        assert.ok(
          late.length === 0 && early.length === 0,
          [
            `${label}：${RUNS} 次里 ${late.length} 次迟于 ${SETTLE_LAG_FRAMES} 帧（预算 SETTLE_LAG_FRAMES）、${early.length} 次早于变化上屏`,
            `  帧差：${runs.map((run) => run.lag).join('、')}`,
            ...runs.map((run, index) => describeRun(index, run))
          ].join('\n')
        )
        // The change has to have been seen for a frame difference to mean
        // anything: an unmeasured run must not pass as a fast one.
        assert.ok(
          runs.every((run) => run.seenFrame !== null),
          `${label}：有 ${runs.filter((run) => run.seenFrame === null).length} 次没有看到变化上屏\n${runs
            .map((run, index) => describeRun(index, run))
            .join('\n')}`
        )
        // And settle has to have noticed it: a change that never enters one of
        // settle's signals would be timed as a quiet page.
        assert.ok(
          runs.every((run) => run.waitedFor.includes(signal)),
          `${label}：settle 的 waitedFor 里没有 ${signal}，这次变化没有被它看见\n${runs
            .map((run, index) => describeRun(index, run))
            .join('\n')}`
        )
        console.log(`${label}：帧差 ${runs.map((run) => run.lag).join('、')}（预算 ${SETTLE_LAG_FRAMES} 帧）`)
      })
    }
  }
)
