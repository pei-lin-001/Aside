import { AnimatePresence, motion, useReducedMotion, type HTMLMotionProps } from 'motion/react'
import type { ReactNode } from 'react'
import { presenceSpec, type PresenceFrame, type PresenceKind, type Transition } from './motion.ts'

/**
 * The one way a surface enters and leaves.
 *
 * Motion's `AnimatePresence` is what makes a departure possible at all — React
 * unmounts at once, and an exit needs the node to outlive its state. The shapes
 * themselves live in `motion.ts` so tests can read them without a DOM; this
 * file only hands them to Motion.
 *
 * Every number comes from a preset. A component names what kind of change it is
 * making, never how long it should take.
 */

type Side = 'left' | 'right'

/** A preset as Motion's transition object. */
function transitionOf(transition: Transition) {
  return transition.type === 'spring'
    ? {
        type: 'spring' as const,
        visualDuration: transition.visualDuration,
        bounce: transition.bounce
      }
    : { duration: transition.duration, ease: transition.ease }
}

/** A frame as Motion's initial/animate/exit argument. */
function styleOf(frame: PresenceFrame): Record<string, string | number> {
  const style: Record<string, string | number> = {}
  if (frame.opacity !== undefined) style.opacity = frame.opacity
  if (frame.x !== undefined) style.x = frame.x
  if (frame.y !== undefined) style.y = frame.y
  if (frame.scale !== undefined) style.scale = frame.scale
  if (frame.height !== undefined) style.height = frame.height
  return style
}

export interface PresenceProps extends Omit<HTMLMotionProps<'div'>, 'ref'> {
  /** What is on screen. False unmounts it through the exit animation. */
  open: boolean
  /** The kind of change; see `PresenceKind`. */
  kind: PresenceKind
  /** Which edge a panel comes from. */
  side?: Side
  /** The element to render. A div by default. */
  as?: 'div' | 'nav' | 'aside' | 'section' | 'li' | 'header' | 'footer'
  children?: ReactNode
}

/**
 * A surface that enters and leaves with the shared vocabulary.
 *
 * `open` is the only thing a caller decides. Under reduced motion the spec
 * becomes a fade by itself, so no caller checks the setting a second time.
 */
export function Presence({
  open,
  kind,
  side,
  as = 'div',
  children,
  ...rest
}: PresenceProps) {
  const reduced = useReducedMotion() ?? false
  const spec = presenceSpec(kind, { reduced, side })
  const Component = motion[as] as typeof motion.div

  return (
    <AnimatePresence initial={false}>
      {open && (
        <Component
          initial={styleOf(spec.initial)}
          animate={styleOf(spec.animate)}
          exit={styleOf(spec.exit)}
          transition={transitionOf(spec.transition)}
          {...rest}
        >
          {children}
        </Component>
      )}
    </AnimatePresence>
  )
}

/**
 * The same vocabulary for something that stays mounted while it opens and
 * closes — a panel toggled by a class, a row that only changes height.
 *
 * ```tsx
 * <motion.aside {...presence('panel', open, 'right')} className="margin">…
 * ```
 * Spread onto a `motion.*` element: `initial={false}` keeps the first paint
 * from animating, `data-state` lets CSS own whatever is not motion.
 */
export function presence(kind: PresenceKind, open: boolean, side?: Side) {
  const reduced = useReducedMotion() ?? false
  const spec = presenceSpec(kind, { reduced, side })
  return {
    initial: false as const,
    animate: open ? styleOf(spec.animate) : styleOf(spec.exit),
    transition: transitionOf(open ? spec.transition : spec.exitTransition),
    'data-state': open ? 'open' : 'closed'
  }
}
