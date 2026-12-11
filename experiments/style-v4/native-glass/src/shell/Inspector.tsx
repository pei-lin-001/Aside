import { ChevronLeftIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { AnimatePresence, motion } from 'motion/react'
import type { ReactNode } from 'react'

type InspectorProps = {
  open: boolean
  heading: string
  count?: string
  reducedMotion?: boolean
  /** Detail views: the arrow returns to the list. Optional; other screens keep the old header. */
  onBack?: () => void
  children: ReactNode
}

/** The side plate that holds branches or notes. Plain surface; only its controls are glass. */
export function Inspector({ open, heading, count, reducedMotion, onBack, children }: InspectorProps) {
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
            {onBack && (
              <button type="button" className="icon-button" aria-label="返回分支列表" onClick={onBack}>
                <HugeiconsIcon icon={ChevronLeftIcon} />
              </button>
            )}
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
