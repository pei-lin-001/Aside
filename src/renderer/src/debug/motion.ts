/**
 * `instantMotion(on)`: Motion's main-thread springs, skipped (docs/plan/debug-harness.md
 * §A, 「加速」).
 *
 * Chrome's `Animation.setPlaybackRate` — the harness's other half, `speedMotion`
 * — reaches CSS transitions, CSS animations and WAAPI. It does not reach
 * Motion's springs: a `motion.div` writes `marginRight` as an inline style every
 * frame, with no `Animation` object anywhere, and the right column's open is one
 * of those. That is where most of a writing scenario's settle time goes.
 *
 * Motion's own switch for it is `MotionGlobalConfig.instantAnimations`, the one
 * `useInstantTransition` uses: with it on, a value jumps to its final keyframe
 * instead of springing (`motion-dom`'s `animateValue` sets `shouldSkip` and
 * applies the last keyframe at once).
 *
 * Imported from `motion/react` on purpose: every component in the app imports
 * its motion from there (`Presence.tsx` and the rest), so this is the same
 * module instance — and the same config object — the springs read. Importing
 * `motion-utils` directly would be the same object today and a second copy the
 * day the bundler resolves it twice.
 *
 * Only the debug bridge loads this file (see `index.ts`); the reader's app never
 * runs it.
 */
import { MotionGlobalConfig } from 'motion/react'

/**
 * Where the switch outlives a reload.
 *
 * A reload is a new document and `MotionGlobalConfig` is a module-level object,
 * so the value would come back unset — while the CDP half of `speedMotion` lives
 * on the session and does survive. Without this key, every reload would quietly
 * drop the main-thread half and leave the rest of the scenario at normal speed,
 * which is exactly the kind of 「sometimes slow」 nobody can read from a run.
 *
 * The bridge is the only writer and the only reader: `install()` puts the value
 * back, so a scenario that waits for `window.__asideDebug` after its reload is
 * also waiting for the switch. `localStorage` belongs to the profile, and every
 * harness launch gets a throwaway one.
 */
const KEY = 'aside:debug:instant-motion'

/**
 * Skip Motion's main-thread animations (`on`) or animate them again; returns
 * whether they are instant *now*, read back rather than echoed: a value Motion
 * refused would otherwise be reported as done.
 */
export function instantMotion(on: boolean): boolean {
  MotionGlobalConfig.instantAnimations = on === true
  const now = MotionGlobalConfig.instantAnimations === true
  try {
    if (now) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    // Storage denied still gets the switch for this document; it just does not
    // outlive a reload. Not worth failing the call over.
  }
  return now
}

/** Put back the switch the previous document left on. Called from `install()`. */
export function restoreInstantMotion(): void {
  let on = false
  try {
    on = localStorage.getItem(KEY) === '1'
  } catch {
    on = false
  }
  if (on) MotionGlobalConfig.instantAnimations = true
}
