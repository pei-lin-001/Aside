import { AnimatePresence, motion, type HTMLMotionProps } from 'motion/react'
import { useEffect, useState, type ReactNode, type Ref } from 'react'
import {
  prefersReducedMotion,
  presenceSpec,
  type PresenceFrame,
  type PresenceKind,
  type Transition
} from './motion.ts'

/**
 * The reader's setting, live.
 *
 * Motion's own hook reads the media query once, at the first render of the app,
 * and its `useState` never asks again — so a surface opened after the setting
 * was changed mid-session would still scale and slide. This is the same query,
 * subscribed: the media query fires on every change, and one state update is
 * all a surface needs to be asked again.
 */
function useReduced(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(query.matches)
    query.addEventListener('change', onChange)
    onChange()
    return () => query.removeEventListener('change', onChange)
  }, [])
  return reduced
}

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
type Axis = 'x' | 'y'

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
  if (frame.width !== undefined) style.width = frame.width
  if (frame.marginRight !== undefined) style.marginRight = frame.marginRight
  if (frame.pointerEvents !== undefined) style.pointerEvents = frame.pointerEvents
  return style
}

export interface PresenceProps extends Omit<HTMLMotionProps<'div'>, 'ref'> {
  /** What is on screen. False unmounts it through the exit animation. */
  open: boolean
  /** The kind of change; see `PresenceKind`. */
  kind: PresenceKind
  /** Which edge a panel comes from. */
  side?: Side
  /** Which dimension a `collapse` opens along. Default `y`. */
  axis?: Axis
  /**
   * A panel's resting width, in px. Given, the panel keeps its own width and
   * gives back the space it takes through a negative margin, so the column
   * beside it narrows and widens with the panel instead of snapping at one end.
   */
  gutter?: number
  /**
   * Whether the first frame is the entrance's starting shape.
   *
   * False is right for a `Presence` that is always mounted and only switches
   * `open`: the surface was already on screen, and a page that animates itself
   * on load is noise. A caller that unmounts the whole `Presence` while closed
   * — a portal that only exists while its state does — must pass `true`, or
   * `AnimatePresence` treats the reopening as a first render and skips the
   * entrance, leaving the surface with a departure and no arrival.
   */
  initial?: boolean
  /** The element to render. A div by default. */
  as?: 'div' | 'nav' | 'aside' | 'section' | 'li' | 'header' | 'footer'
  /**
   * The animated element itself, not a wrapper: a surface that asks whether a
   * press landed inside it has to hold the node that is on screen.
   */
  ref?: Ref<HTMLDivElement>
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
  axis = 'y',
  gutter,
  initial = false,
  as = 'div',
  ref,
  children,
  ...rest
}: PresenceProps) {
  const reduced = useReduced()
  const spec = presenceSpec(kind, { reduced, side, axis, ...(gutter !== undefined ? { gutter } : {}) })
  const Component = motion[as] as typeof motion.div

  return (
    <AnimatePresence initial={initial}>
      {open && (
        <Component
          ref={ref}
          initial={styleOf(spec.initial)}
          animate={styleOf(spec.animate)}
          // The departure has its own transition (`motion.ts` gives every
          // preset a shorter, plainer one for leaving). Handing `transition` to
          // the element alone would animate the exit on the entrance's spring:
          // a visualDuration of 0.36 s settles in about 0.65 s, and that is the
          // 762 ms the right column took to leave — 650 ms of spring plus the
          // press. With this, a panel's departure is the 0.24 s tween it was
          // written as, and it unmounts when the reader saw it go.
          exit={{ ...styleOf(spec.exit), transition: transitionOf(spec.exitTransition) }}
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
 * <motion.aside {...presence('panel', open, { side: 'right' })} className="margin">…
 * ```
 * Spread onto a `motion.*` element: `initial={false}` keeps the first paint
 * from animating, `data-state` lets CSS own whatever is not motion.
 */
export function presence(
  kind: PresenceKind,
  open: boolean,
  { side, axis = 'y', gutter }: { side?: Side; axis?: Axis; gutter?: number } = {}
) {
  const reduced = useReduced()
  const spec = presenceSpec(kind, {
    reduced,
    side,
    axis,
    ...(gutter !== undefined ? { gutter } : {})
  })
  return {
    initial: false as const,
    animate: open ? styleOf(spec.animate) : styleOf(spec.exit),
    transition: transitionOf(open ? spec.transition : spec.exitTransition),
    'data-state': open ? 'open' : 'closed'
  }
}
