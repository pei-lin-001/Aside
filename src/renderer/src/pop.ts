/**
 * The two motion behaviours that are neither an entrance nor a departure.
 *
 * `Presence` owns anything that mounts, is animated and unmounts, and it owns
 * the numbers. What is left over is the small print around it:
 *
 * - a surface whose own state is cleared the instant it is dismissed still
 *   needs what it was showing for the length of its departure — a chip its
 *   place, a notice its words, an error its message;
 * - a label that changes in place and has to crossfade rather than blink.
 *
 * Pure apart from timers, and every duration comes from `motion.ts`.
 */
import { useEffect, useState } from 'react'
import { MOTION } from './motion.ts'

/**
 * How long a departure lasts, in milliseconds.
 *
 * Under reduced motion every variant fades, and the calm block gives a fade
 * `--motion-content` rather than the pop's shorter exit: the caller that keeps
 * a node alive has to outlive whichever one is playing. The setting is read at
 * the moment of the close, so flipping it mid-session is answered correctly.
 */
export function exitMs(reduced: boolean): number {
  return (reduced ? MOTION.content : MOTION.popOut) * 1000
}

/**
 * The value a surface was last given, kept for `holdMs` after it goes null.
 *
 * A chip or a name is rendered from state that is cleared the moment it is
 * dismissed; without the last value the departing node would lose its words (or
 * its coordinates) and jump while it fades out.
 */
export function useHeld<T>(value: T | null | undefined, holdMs: number): T | null {
  const [held, setHeld] = useState<T | null>(value ?? null)

  useEffect(() => {
    if (value !== null && value !== undefined) {
      setHeld(value)
      return
    }
    const timer = window.setTimeout(() => setHeld(null), Math.max(0, holdMs))
    return () => window.clearTimeout(timer)
  }, [value, holdMs])

  return value ?? held
}

/**
 * A word that changes in place: the value now, and the one it replaced for as
 * long as the crossfade runs. Both are rendered for that window, stacked, so
 * the control is never briefly empty.
 */
export function useSwap<T>(value: T, holdMs: number): { now: T; before: T | null } {
  const [state, setState] = useState<{ now: T; before: T | null }>({ now: value, before: null })

  useEffect(() => {
    let timer = 0
    setState((current) => {
      if (current.now === value) return current
      timer = window.setTimeout(
        () => setState({ now: value, before: null }),
        Math.max(0, holdMs)
      )
      return { now: value, before: current.now }
    })
    return () => window.clearTimeout(timer)
  }, [value, holdMs])

  return state
}
