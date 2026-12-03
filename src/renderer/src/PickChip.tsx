import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Presence } from './Presence'

/**
 * The paper a chip belongs to, when it hangs off a selection in a document.
 * A reply has no paper of its own, so its chip may overhang the column; a
 * document's chip may not: the paper's right edge is the end of the page.
 */
const SHEETS = '.file-sheet, .we-page'
/** How far inside the paper's own edge a chip has to stay. */
const SHEET_GAP = 8

/**
 * The sheet under the place the chip was put, if there is one.
 *
 * Read through `elementsFromPoint` rather than from a range, because the chip
 * is placed from a point the caller keeps (the selection is gone by the time
 * the chip leaves) and because the chip itself is the topmost box at that
 * point: everything inside the anchor is stepped over.
 */
function sheetAt(point: { x: number; y: number }, chip: Element): Element | null {
  for (const element of document.elementsFromPoint(point.x, point.y)) {
    if (chip.contains(element)) continue
    return element.closest(SHEETS)
  }
  return null
}

/**
 * A chip that hangs off a selection — 分支 / 存入笔记 in a reply, 引用 in a file.
 *
 * Two boxes, because two things are going on. The outer one is placed at the
 * selection's end: a fixed offset is not something a transform can follow, and
 * the chip has to sit under the words the reader selected. The inner one is the
 * chip that scales, so the entrance grows out of the passage and the departure
 * shrinks back into it.
 *
 * The outer box also keeps the chip on its own page. Placed at the selection's
 * end, a chip near the paper's right edge used to straddle that edge, half on
 * the page and half on the desk. It is now measured where it lands and moved
 * left as far as the paper allows — its right edge stays one gap inside the
 * paper — so a chip that does not fit is drawn beside the passage instead of
 * across the page's edge.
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
  const anchor = useRef<HTMLDivElement>(null)
  // The place the measure moved the chip to; null while `at` already fits.
  const [shift, setShift] = useState<{ left: number } | null>(null)

  useLayoutEffect(() => {
    const node = anchor.current
    if (!node || !at) {
      setShift(null)
      return
    }
    const sheet = sheetAt(at, node)
    if (!sheet) {
      setShift(null)
      return
    }
    // The anchor's own rect, not the chip's: the entrance is a scale on the
    // child, which a rect read off the child would report as a narrower chip,
    // and the anchor's width is the layout width in sub-pixel precision.
    const paper = sheet.getBoundingClientRect()
    const inside = paper.right - SHEET_GAP
    const width = node.getBoundingClientRect().width
    const left = Math.max(paper.left + SHEET_GAP, Math.min(at.x, inside - width))
    // Placed before the first paint, so the chip is never seen crossing the
    // edge and then jumping back in.
    setShift(left === at.x ? null : { left })
  }, [at, open])

  return (
    <div
      ref={anchor}
      className="chip-anchor"
      // The selection's own listeners read this, not the class: a press on
      // anything inside the chip is a press on the chip, whichever button it is.
      data-chip=""
      style={{ left: shift?.left ?? at?.x ?? 0, top: at?.y ?? 0 }}
    >
      {/* The anchor is unmounted with the chip, so every showing is a first
          render: without `initial` the chip would pop in without arriving. */}
      <Presence open={open} kind="pop" className="chip-body" initial data-landmark="popover">
        {children}
      </Presence>
    </div>
  )
}
