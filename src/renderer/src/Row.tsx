import { motion } from 'motion/react'
import { useRef, type ReactNode } from 'react'
import { SPRING, MOTION, prefersReducedMotion } from './motion.ts'
import { useListSettled } from './PresenceList'

/** `--ease-in` as Motion's tuple form: the same curve, without parsing CSS. */
const EASE_IN = [0.4, 0, 1, 1] as const

/**
 * The layout spring, as Motion's transition object. Read from `SPRING` rather
 * than written again, so a change to `layout` cannot leave a row behind.
 */
const LAYOUT_SPRING = {
  type: 'spring' as const,
  visualDuration: SPRING.layout.visualDuration,
  bounce: SPRING.layout.bounce
}

/**
 * One row of a list, mounted and unmounted by its parent's `AnimatePresence`.
 *
 * `Presence` decides *whether* something is on screen and owns its own
 * `AnimatePresence`, so it cannot itself be a child of one, and nesting the two
 * stops the inner exit from running at all. A list is the other shape: the
 * parent's presence list decides what exists, and each row here says how it
 * leaves. Arrivals do not need Motion at all — the row is new to the document,
 * so a CSS animation is enough, and cannot be suppressed by an `initial={false}`
 * on a list that mounted in the same frame as its first row.
 *
 * The default is a row in a column: height 0 → natural, siblings giving way. A
 * chip in a horizontal tray passes `axis="x"` and closes its width instead.
 *
 * `layout` adds the other half of a list: when a row arrives, leaves or is
 * re-sorted, the rows around it slide to their new places with the layout
 * spring instead of jumping. The rail's conversations and project groups need
 * it because they are sorted by recency; a tray of chips does not, because
 * nothing beside a chip moves when one is added.
 *
 * The row carries its own `.row-in` entrance (`styles.css`): a row in a list
 * that has already settled is arriving, and one in a first render is being
 * restored. Callers write the row's box class and nothing about its motion.
 *
 * The caller's `className` is the row's own box; this component owns both
 * halves of how it comes and goes.
 */
export function Row({
  children,
  className,
  axis = 'y',
  layout = false,
  onClick
}: {
  children?: ReactNode
  className?: string
  /** Which dimension the row closes along when it leaves. */
  axis?: 'x' | 'y'
  /** Track the places of the rows beside this one. Off under reduced motion. */
  layout?: boolean
  onClick?: () => void
}) {
  // Only the exit needs a measured end state: `0` is exact on both axes, so
  // Motion has nothing to read from the DOM and no layout thrash. Reduced
  // motion leaves the opacity fade alone: a row must not collapse its box.
  const calm = prefersReducedMotion()
  const exit = calm
    ? { opacity: 0 }
    : axis === 'x'
      ? { width: 0, opacity: 0 }
      : { height: 0, opacity: 0 }
  // Under reduced motion a neighbour that jumps into place is not motion, it is
  // the result: nothing is tracked, so no row slides.
  const tracked = layout && !prefersReducedMotion()
  // A row in a list that had already settled is arriving; one that mounts in
  // the list's first render is being restored, and forty conversations
  // restored at boot must not play forty entrances. The answer is taken once,
  // at the mount: re-reading it later would start the animation on rows that
  // were already on screen when the list settled.
  const arrived = useRef(useListSettled()).current
  return (
    <motion.div
      className={`${className ?? ''}${arrived ? ' row-in' : ''}`.trim() || undefined}
      // No `initial`: the row is not animating in through Motion (see above).
      // Setting it would also hold the first frame at `animate`, which is what
      // stopped the entrance from being visible at all.
      initial={false}
      animate={{ width: 'auto', height: 'auto', opacity: 1 }}
      exit={exit}
      // A tracked row leaves on the layout spring so the row collapsing and the
      // rows beside it moving are one gesture, with no gap between the two.
      transition={tracked ? LAYOUT_SPRING : { duration: MOTION.panelOut, ease: EASE_IN }}
      // Position only: a row whose width changes (the rail being dragged wider)
      // must reflow, not be scaled — a size layout animation stretches the text.
      layout={tracked ? 'position' : false}
      onClick={onClick}
    >
      {children}
    </motion.div>
  )
}
