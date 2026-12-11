import { AnimatePresence, motion } from 'motion/react'
import type { ReactNode } from 'react'

type InspectorProps = {
  open: boolean
  heading: string
  count?: string
  reducedMotion?: boolean
  children: ReactNode
}

/** The side plate that holds branches or notes. Plain surface; only its controls are glass. */
export function Inspector({ open, heading, count, reducedMotion, children }: InspectorProps) {
  const transition = reducedMotion
    ? { duration: 0.15 }
    : { type: 'spring' as const, duration: 0.38, bounce: 0.12 }

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.aside
          key="inspector"
          className="plate plate--side inspector"
          initial={reducedMotion ? { opacity: 0 } : { x: 24, opacity: 0 }}
          animate={reducedMotion ? { opacity: 1 } : { x: 0, opacity: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { x: 24, opacity: 0 }}
          transition={transition}
        >
          <div className="inspector-head">
            <span className="inspector-title">{heading}</span>
            {count && <span className="inspector-count">{count}</span>}
          </div>
          {children}
        </motion.aside>
      )}
    </AnimatePresence>
  )
}

export default Inspector
