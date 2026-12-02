/**
 * `settle()`: the page is quiet, and here is the proof (docs/plan/debug-harness.md
 * §A, 「静止判定要自证」).
 *
 * Quiet is six signals, all false at once:
 *
 * - `animations`: something is running. Transitions are animations here, so a
 *   panel opening or a row sliding keeps the page busy. An animation that never
 *   ends — a spinner, the streaming caret — is a *state*, not a motion: it says
 *   work is happening, not that the picture is about to change. Including them
 *   would make settle unable to return while a paper parses, and every
 *   scenario's wait would become its timeout.
 * - `requests`: an IPC call, a stream, a save or a document read is in flight.
 *   This is read from the store's own flags, so a run parked in another
 *   conversation counts: its answer is still arriving somewhere.
 * - `layout`: a landmark's box moved. Two frames in a row without a move, which
 *   is what makes a returned snapshot the one a second later would take.
 * - `fonts`: the faces are still loading, so text is about to reflow.
 * - `images`: a visible `<img>` has not decoded, so the page is about to grow.
 * - `timers`: the app scheduled a one-shot timer (≤ 1.5s) that has not run yet,
 *   so a change is coming that no frame can show. This is the signal that makes
 *   the self-proof pass without excluding a single landmark: the jump rail's
 *   700ms stand-down is waited for, not ignored.
 *
 * Polling is `requestAnimationFrame` and nothing else: a timer would answer at a
 * moment unrelated to the frame the reader sees. The call returns on the frame
 * quiet is observed — the second frame of a still layout, which is inside the
 * `SETTLE_LAG_FRAMES` budget in `src/shared/debug.ts`.
 */
import type { SettleResult, SettleSignal } from '../../../shared/debug'
import { useChat } from '../store'
import { geometrySignature } from './dom'
import { drainIpc, record } from './events'
import { pendingTimers } from './timers'

export const DEFAULT_TIMEOUT_MS = 5000

/** The animations that are about to end; an endless one is a state. */
function runningAnimations(): Animation[] {
  const running: Animation[] = []
  for (const animation of document.getAnimations()) {
    if (animation.playState !== 'running') continue
    const timing = animation.effect?.getComputedTiming()
    if (!timing || timing.endTime === Infinity) continue
    running.push(animation)
  }
  return running
}

/**
 * Work the interface is waiting for, from the store's own flags.
 *
 * The paper pipeline's 解析中 is deliberately not one of them: it is a
 * background job measured in minutes, the reader keeps working beside it, and
 * its row is a spinner (a state). A *read* into the view — a document, a
 * manuscript, a directory listing — is, because the place is half-drawn until
 * it lands.
 *
 * Only the in-flight end of a flag counts, never a terminal one that stays on
 * screen: a failed import keeps its placeholder row with the reason on it by
 * design, and a row that has already failed is a state — the reader can sit in
 * front of it for as long as they like — so counting it would make every
 * settle wait out its timeout on a page that is doing nothing.
 */
export function requestsInFlight(): boolean {
  const state = useChat.getState()
  if (!state.ready) return true
  if (Object.keys(state.runs).length > 0) return true
  if (state.manuscriptSave.state === 'saving') return true
  if (state.manuscriptImport && !state.manuscriptImport.error) return true
  if (state.openDoc && state.openDoc.status === 'loading') return true
  if (state.manuscriptDoc && state.manuscriptDoc.status === 'loading') return true
  if (state.openDir && state.openDir.status === 'loading') return true
  return window.api.debug?.ipc ? window.api.debug.ipc.pending() > 0 : false
}

function imagesPending(): boolean {
  for (const image of document.querySelectorAll('img')) {
    if (!image.complete) {
      const box = image.getBoundingClientRect()
      if (box.width > 0 && box.height > 0) return true
    }
  }
  return false
}

/** The signals busy right now, in `SettleSignal` order. */
function busyNow(): SettleSignal[] {
  const busy: SettleSignal[] = []
  if (runningAnimations().length > 0) busy.push('animations')
  if (requestsInFlight()) busy.push('requests')
  if (document.fonts.status !== 'loaded') busy.push('fonts')
  if (imagesPending()) busy.push('images')
  // A timer the app scheduled is a change that has not happened yet: the jump
  // rail standing down, a notice closing, a debounced save being written.
  if (pendingTimers() > 0) busy.push('timers')
  return busy
}

/** The animations in flight, for `snapshot().perf`. */
export function animationsRunning(): number {
  return runningAnimations().length
}

function frame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve))
}

/**
 * The quiet time of each signal `waitedFor` names: the frame it was last seen
 * to stop being busy on.
 *
 * One number per signal is what turns "this cell took 1044 ms" into "fonts went
 * quiet at 988, the animations at 190". A signal that is still busy at the
 * timeout never went quiet; it keeps the call's end, which is the honest answer.
 */
function quietTimes(
  seen: Partial<Record<SettleSignal, number>>,
  waitedFor: SettleSignal[],
  elapsed: number
): Partial<Record<SettleSignal, number>> {
  const out: Partial<Record<SettleSignal, number>> = {}
  for (const signal of waitedFor) out[signal] = seen[signal] ?? elapsed
  return out
}

export async function settle(options?: { timeoutMs?: number }): Promise<SettleResult> {
  const started = performance.now()
  const timeout = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  /** The same clock for every reported moment: one frame, one number. */
  const at = (): number => Math.round((performance.now() - started) * 10) / 10
  let frames = 0
  let waitedFor: SettleSignal[] | null = null
  let signature = geometrySignature()
  let still = 0
  // What the previous frame saw, so this frame can tell that something stopped.
  let wasBusy: SettleSignal[] = []
  let wasMoving = false
  const quietAt: Partial<Record<SettleSignal, number>> = {}

  for (;;) {
    await frame()
    frames += 1
    drainIpc()
    const busy = busyNow()
    const next = geometrySignature()
    const moved = next !== signature
    signature = next
    still = moved ? 0 : still + 1
    if (waitedFor === null) {
      const initial = [...busy]
      if (moved) initial.push('layout')
      waitedFor = initial
    }
    const elapsed = at()
    // A signal went quiet on the first frame it is no longer busy on. A signal
    // that comes back later moves its quiet time forward, which is why this is
    // the *last* time it went quiet.
    for (const signal of wasBusy) if (!busy.includes(signal)) quietAt[signal] = elapsed
    if (wasMoving && !moved) quietAt.layout = elapsed
    wasBusy = busy
    wasMoving = moved
    if (busy.length === 0 && still >= 2) {
      const result: SettleResult = {
        ok: true,
        waitedMs: elapsed,
        frames,
        waitedFor,
        pending: [],
        quietAt: quietTimes(quietAt, waitedFor, elapsed)
      }
      record({ kind: 'settle', t: Date.now(), result })
      return result
    }
    if (elapsed >= timeout) {
      const pending = [...busy]
      if (moved) pending.push('layout')
      const result: SettleResult = {
        ok: false,
        waitedMs: elapsed,
        frames,
        waitedFor,
        pending,
        quietAt: quietTimes(quietAt, waitedFor, elapsed)
      }
      record({ kind: 'settle', t: Date.now(), result })
      return result
    }
  }
}
