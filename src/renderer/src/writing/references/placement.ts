/**
 * Where a reference sheet goes, and how it stays there.
 *
 * Both sheets — the bibliography entry's editor and a citation's locator — are
 * popovers anchored to a *box on the page*, not to a button: their anchor is a
 * row under the paper or a marker in the text. That box is not still. A scroll
 * moves it; the paper's fit-width zoom re-lays the page out and re-anchors the
 * scroller when the window or a column changes width, and it does so a few
 * frames *after* the resize, so a box read once when the press landed can be
 * stale before the sheet has even painted.
 *
 * So each sheet asks for its anchor again, once a frame, and re-places itself
 * only when the box has actually moved. Two consequences are deliberate:
 *
 * - Nothing is a timer. A scroll emits far more events than frames and a reflow
 *   emits none at all, so the frame is the only cadence that covers both
 *   (`editor/floating.ts`'s `attachPanel` follows its anchors the same way).
 * - A sheet is never closed by the page moving under it. It was before
 *   (`closeOnScrollOutside`), and the app's own zoom re-anchoring then closed
 *   the sheet in the same frame it opened at a narrow window.
 *
 * What does close it is the anchor leaving: the row can be deleted, the citation
 * can be undone away, and the page can be scrolled until there is nothing under
 * the sheet to point at. Then the sheet closes through its own close path —
 * `attachPanel` hides a panel whose anchor answers `null` for the same reason.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { computePlacement, type Rect, type Size } from '../editor/floating.ts'

export interface SheetPlacement {
  top: number
  left: number
  /** Only written when the caller capped the sheet's height. */
  maxHeight?: number
  /** The anchor's corner inside the sheet, for the scale-in origin. */
  originX: string
  originY: string
}

export interface SheetAnchorOptions {
  open: boolean
  panel: RefObject<HTMLElement | null>
  /** The box the sheet opened at; the first paint is placed from it. */
  anchor: Rect | null
  /**
   * The same box, read live. `null` means the thing it pointed at is gone.
   * Without it the sheet is placed once and does not follow.
   */
  anchorOf?: () => Rect | null
  /** The sheet's own close path, for an anchor that no longer exists. */
  onLost: () => void
  /** The panel's size before it has been measured. */
  size: Size
  /** Space between the anchor and the sheet. */
  gap: number
  /** Space kept between the sheet and the edge of the window. */
  margin: number
  /** The tallest the sheet may be on this window, in px. Read every frame. */
  cap?: () => number | undefined
  /** The box the sheet opens at when the caller has no anchor at all. */
  fallback: Rect
  /**
   * Anything else that changes the panel's height — a candidate list appearing,
   * a field the entry's type adds. A string so the effect sees one value.
   */
  remeasure?: string
}

/** A move smaller than this is the same placement: no re-render for a hair. */
const SETTLED = 0.5

export function useSheetAnchor({
  open,
  panel,
  anchor,
  anchorOf,
  onLost,
  size,
  gap,
  margin,
  cap,
  fallback,
  remeasure
}: SheetAnchorOptions): SheetPlacement | null {
  const [place, setPlace] = useState<SheetPlacement | null>(null)
  // The props that change identity every render are read through here, so the
  // per-frame measure below is one stable function for the sheet's lifetime.
  const latest = useRef({ anchor, anchorOf, onLost, cap })
  latest.current = { anchor, anchorOf, onLost, cap }

  const measure = useCallback(() => {
    const node = panel.current
    if (!node) return
    const { anchor: opened, anchorOf: live, onLost: lost, cap: ceiling } = latest.current
    const rect = live ? live() : opened
    // Gone, or scrolled out of the window: there is nothing left to point at.
    if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) {
      lost()
      return
    }
    const width = node.offsetWidth || size.width
    const height = node.offsetHeight || size.height
    const maxHeight = ceiling?.()
    const placement = computePlacement(rect, { width, height }, {
      bounds: { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth },
      prefer: 'below',
      align: 'start',
      gap,
      margin,
      ...(maxHeight === undefined ? {} : { maxHeight })
    })
    const next: SheetPlacement = {
      top: placement.top,
      left: placement.left,
      originX: `${Math.round(clamp(rect.left - placement.left, 0, width))}px`,
      originY: `${Math.round(clamp(rect.top - placement.top, 0, Math.max(height, 1)))}px`,
      ...(maxHeight === undefined ? {} : { maxHeight: placement.maxHeight })
    }
    setPlace((current) => (same(current, next) ? current : next))
  }, [panel, size.width, size.height, gap, margin])

  // The opening frame is placed from the layout effect: the sheet must never be
  // painted once at 0,0 and jump into place on the next frame.
  useLayoutEffect(() => {
    if (open) measure()
  }, [open, anchor, measure, remeasure])

  useEffect(() => {
    if (!open) return
    let frame = requestAnimationFrame(function tick() {
      // Scheduled before measuring: a measure that closes the sheet has the
      // cleanup cancel this handle, and nothing ticks once it did.
      frame = requestAnimationFrame(tick)
      measure()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, measure])

  return open ? (place ?? null) : null
}

/** The box a sheet falls back to when its caller has no anchor: the middle. */
export function centreOfWindow(fraction: number): Rect {
  const y = window.innerHeight * fraction
  const x = window.innerWidth / 2
  return { top: y, bottom: y, left: x, right: x, width: 0, height: 0 }
}

/** A selection box (`WritingEditor.boxOf`) as a placement rect. */
export function rectOf(box: { top: number; bottom: number; left: number; right: number }): Rect {
  return {
    top: box.top,
    bottom: box.bottom,
    left: box.left,
    right: box.right,
    width: box.right - box.left,
    height: box.bottom - box.top
  }
}

function same(current: SheetPlacement | null, next: SheetPlacement): boolean {
  if (!current) return false
  return (
    Math.abs(current.top - next.top) < SETTLED &&
    Math.abs(current.left - next.left) < SETTLED &&
    Math.abs((current.maxHeight ?? 0) - (next.maxHeight ?? 0)) < SETTLED &&
    current.originX === next.originX &&
    current.originY === next.originY
  )
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high)
}
