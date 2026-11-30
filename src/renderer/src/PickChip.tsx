import type { ReactNode } from 'react'
import { Presence } from './Presence'

/**
 * A chip that hangs off a selection — 分支 / 存入笔记 in a reply, 引用 in a file.
 *
 * Two boxes, because two things are going on. The outer one is placed at the
 * selection's end and never moves: a fixed offset is not something a transform
 * can follow, and the chip has to sit exactly under the words the reader
 * selected. The inner one is the chip that scales, so the entrance grows out of
 * the passage and the departure shrinks back into it.
 *
 * The caller holds the last place for the exit's length — the selection is
 * cleared the moment the chip is pressed — which is why `at` may be the place
 * the chip was rather than where it is. The child is whatever the surface is: a
 * lone button, or a row of them.
 */
export function PickChip({
  open,
  at,
  children
}: {
  /** Whether the selection still offers the chip. */
  open: boolean
  /** The selection's end, or the place it was last at while leaving. */
  at: { x: number; y: number } | null
  children: ReactNode
}) {
  return (
    <div className="chip-anchor" style={{ left: at?.x ?? 0, top: at?.y ?? 0 }}>
      {/* The anchor is unmounted with the chip, so every showing is a first
          render: without `initial` the chip would pop in without arriving. */}
      <Presence open={open} kind="pop" className="chip-body" initial>
        {children}
      </Presence>
    </div>
  )
}
