/**
 * 动效的唯一来源。
 *
 * Everything on screen that moves is described here once: the ten durations,
 * the four spring curves, and the named presets the UI asks for. CSS reads the
 * same numbers through the generated `:root` block (`scripts/motionTokens.mjs`),
 * React reads them through `Presence.tsx`. No second copy, no per-site
 * invention — a component that wants motion names a preset and stops there.
 *
 * Pure: no DOM, no React, importable by tests.
 */

export interface SpringParams {
  /** Seconds the motion reads as taking; the rest is the settling tail. */
  visualDuration: number
  /** 0 = critically damped. The product never bounces. */
  bounce: number
}

/** The four springs. One feel — smooth, no overshoot — only the length varies. */
export const SPRING = {
  quick: { visualDuration: 0.18, bounce: 0 },
  pop: { visualDuration: 0.22, bounce: 0 },
  layout: { visualDuration: 0.3, bounce: 0 },
  panel: { visualDuration: 0.36, bounce: 0 }
} as const satisfies Record<string, SpringParams>

export type SpringName = keyof typeof SPRING

/**
 * Every duration on screen, in seconds. The `--motion-*` variables are these
 * values verbatim; `--motion-instant` is colour and hover only, where motion
 * would read as lag rather than as movement.
 */
export const MOTION = {
  instant: 0.1,
  quick: 0.18,
  popIn: 0.22,
  popOut: 0.14,
  layout: 0.3,
  panelIn: 0.36,
  panelOut: 0.24,
  content: 0.16,
  washHold: 1.2,
  washFade: 0.8,
  spin: 0.8,
  pulse: 1.4,
  blink: 1
} as const

/** CSS spelling of a duration in `MOTION`: 0.3 -> "0.3s". */
export function cssTime(seconds: number): string {
  return `${Number(seconds.toFixed(4))}s`
}

// ---------------------------------------------------------------------------
// Spring solver — ported from experiments/style-tiles/tiles.js
// ---------------------------------------------------------------------------

/**
 * A damped oscillator sampled into a progress curve.
 *
 * `visualDuration` is the time the motion should read as taking; `bounce` is
 * how far it overshoots (0 = critically damped). Unit mass, so stiffness is ω²
 * and damping is 2ζω. Closed form: exact for a linear spring, no per-frame
 * stepping. The last sample is forced to 1 so a parked element never twitches.
 */
export function springProgress(
  visualDuration: number,
  bounce: number,
  samples = 64
): { points: { t: number; p: number }[]; duration: number } {
  const zeta = 1 - Math.min(Math.max(bounce, 0), 0.5)
  const omega = (2 * Math.PI) / visualDuration
  // Let a bouncy spring finish its overshoot; a flat one needs no tail.
  const span = visualDuration * (bounce > 0 ? 1.6 : 1.15)
  const points: { t: number; p: number }[] = []
  for (let i = 0; i <= samples; i += 1) {
    const t = (i / samples) * span
    let x: number
    if (zeta >= 0.999) {
      x = (1 + omega * t) * Math.exp(-omega * t)
    } else {
      const wd = omega * Math.sqrt(1 - zeta * zeta)
      x = Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t))
    }
    points.push({ t, p: 1 - x })
  }
  points[points.length - 1].p = 1
  return { points, duration: span }
}

/** A CSS `linear()` easing string from the same solver, for `--ease-spring-*`. */
export function linearEasing(visualDuration: number, bounce: number): string {
  const { points } = springProgress(visualDuration, bounce, 24)
  const total = points[points.length - 1].t
  const stops = points.map(
    ({ t, p }) => `${p.toFixed(4)} ${((t / total) * 100).toFixed(1)}%`
  )
  return `linear(${stops.join(', ')})`
}

/** The static eases: out for entrances and state, in for exits. */
export const EASE = {
  out: 'cubic-bezier(0.32, 0.72, 0, 1)',
  in: 'cubic-bezier(0.4, 0, 1, 1)'
} as const

// ---------------------------------------------------------------------------
// Presets — what a component names instead of a number
// ---------------------------------------------------------------------------

export interface SpringTransition {
  type: 'spring'
  visualDuration: number
  bounce: number
}

export interface TweenTransition {
  type: 'tween'
  duration: number
  ease: 'easeIn' | 'easeOut'
}

export type Transition = SpringTransition | TweenTransition

function spring(name: SpringName): SpringTransition {
  const params = SPRING[name]
  return { type: 'spring', visualDuration: params.visualDuration, bounce: params.bounce }
}

function tween(duration: number, ease: 'easeIn' | 'easeOut'): TweenTransition {
  return { type: 'tween', duration, ease }
}

export interface Preset {
  in: Transition
  out: Transition
}

/**
 * quick   hover lifts, chevrons, switches — state answering a pointer
 * pop     overlays (menus, chips, dialogs) and new content
 * layout  a row opening or closing, where geometry is the point
 * panel   side panels sliding in and away
 * content text and media swapping in place — opacity only
 */
export const PRESETS = {
  quick: { in: spring('quick'), out: spring('quick') },
  pop: { in: spring('pop'), out: tween(MOTION.popOut, 'easeIn') },
  layout: { in: spring('layout'), out: spring('layout') },
  panel: { in: spring('panel'), out: tween(MOTION.panelOut, 'easeIn') },
  // Every overlay exit uses the same short tween: the entrance may have its
  // own shape, but leaving always takes `popOut`.
  content: { in: tween(MOTION.content, 'easeOut'), out: tween(MOTION.popOut, 'easeIn') }
} as const satisfies Record<string, Preset>

export type PresetName = keyof typeof PRESETS

// ---------------------------------------------------------------------------
// Presence — the shapes `Presence.tsx` animates between
// ---------------------------------------------------------------------------

export type PresenceKind = 'pop' | 'panel' | 'rise' | 'collapse' | 'fade'

export interface PresenceFrame {
  opacity?: number
  x?: number
  y?: number
  scale?: number
  height?: number | 'auto'
  width?: number | 'auto'
  /** Negative while a panel is away, 0 while it is there: what the column beside it gives way by. */
  marginRight?: number
  /** Not animatable: applied at once, so a leaving surface stops taking clicks. */
  pointerEvents?: 'none' | 'auto'
}

export interface PresenceSpec {
  initial: PresenceFrame
  animate: PresenceFrame
  exit: PresenceFrame
  transition: Transition
  exitTransition: Transition
}

export interface PresenceOptions {
  /** Which edge a panel slides from. Default `right`. */
  side?: 'left' | 'right'
  /**
   * Which dimension a `collapse` opens along. A row in a column opens its
   * height; a chip in a tray opens its width, so the siblings beside it give
   * way instead of jumping.
   */
  axis?: 'x' | 'y'
  /**
   * A panel's resting width, in px. Given, the panel keeps its own width and
   * gives back the space it takes through a negative margin, so the column
   * beside it narrows for the whole entrance and widens for the whole exit
   * instead of snapping at one end.
   */
  gutter?: number
  /** Reduced motion collapses every variant to a fade. */
  reduced?: boolean
}

/** How far a panel travels, in px. Small on purpose: the sheet is already there. */
export const PANEL_SHIFT = 12
/** How far new content rises, in px. */
const RISE_SHIFT = 6

/**
 * The shape each kind of change takes. Under reduced motion every kind becomes
 * the same thing: opacity, `--motion-content`, nothing else moves.
 */
export function presenceSpec(
  kind: PresenceKind,
  options: PresenceOptions = {}
): PresenceSpec {
  if (options.reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0, pointerEvents: 'none' },
      transition: PRESETS.content.in,
      exitTransition: PRESETS.content.out
    }
  }
  const side = options.side === 'left' ? -1 : 1
  const content = PRESETS.content
  switch (kind) {
    case 'pop':
      return {
        initial: { opacity: 0, scale: 0.96 },
        animate: { opacity: 1, scale: 1 },
        exit: { opacity: 0, scale: 0.98, pointerEvents: 'none' },
        transition: PRESETS.pop.in,
        exitTransition: PRESETS.pop.out
      }
    case 'panel': {
      // A panel that knows the space it takes hands that space back through a
      // negative margin: the column it pushed aside is pushed for the whole
      // entrance and let go for the whole exit. The panel itself is clipped by
      // the shell, so it slides in from its own edge.
      if (options.gutter) {
        return {
          initial: { opacity: 0, marginRight: -options.gutter },
          animate: { opacity: 1, marginRight: 0 },
          exit: { opacity: 0, marginRight: -options.gutter, pointerEvents: 'none' },
          transition: PRESETS.panel.in,
          exitTransition: PRESETS.panel.out
        }
      }
      return {
        initial: { opacity: 0, x: side * PANEL_SHIFT },
        animate: { opacity: 1, x: 0 },
        exit: { opacity: 0, x: side * PANEL_SHIFT, pointerEvents: 'none' },
        transition: PRESETS.panel.in,
        exitTransition: PRESETS.panel.out
      }
    }
    case 'rise':
      // New content wears the overlay's timing: same 0.22 s spring, 6 px up.
      return {
        initial: { opacity: 0, y: RISE_SHIFT },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, pointerEvents: 'none' },
        transition: PRESETS.pop.in,
        exitTransition: PRESETS.pop.out
      }
    case 'collapse': {
      const shut: PresenceFrame = options.axis === 'x' ? { width: 0 } : { height: 0 }
      const opened: PresenceFrame = options.axis === 'x' ? { width: 'auto' } : { height: 'auto' }
      return {
        initial: { opacity: 0, ...shut },
        animate: { opacity: 1, ...opened },
        exit: { opacity: 0, ...shut, pointerEvents: 'none' },
        transition: PRESETS.layout.in,
        exitTransition: PRESETS.layout.out
      }
    }
    case 'fade':
      return {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0, pointerEvents: 'none' },
        transition: content.in,
        exitTransition: content.out
      }
  }
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

/** The user's setting; false where `matchMedia` does not exist (tests, main). */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}
