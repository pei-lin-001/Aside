/**
 * Where a floating panel goes.
 *
 * One function for every overlay the editor owns — the cross-reference list,
 * the review dropdown, the accept/reject popover over a suggestion, the formula
 * panel — so that flipping at an edge, clamping to the pane and keeping the gap
 * to its anchor are decided in one place instead of four.
 *
 * The arithmetic is separated from the DOM: `computePlacement` takes rectangles
 * and returns a box, so flipping and clamping can be tested without a browser.
 * `attachPanel` is the thin part that measures the real element and puts it
 * there, and `followPanel` keeps it there while the sheet scrolls or the window
 * changes size.
 *
 * Two coordinates are in play and must not be mixed up: the anchor comes from
 * `getBoundingClientRect` (viewport), and the panel is `position: fixed`, so
 * everything here is in viewport coordinates. Panels are attached to `body`
 * rather than to the sheet precisely so that scrolling the paper does not drag
 * them along — `followPanel` moves them only when their anchor actually moved.
 */

export interface Rect {
  top: number
  bottom: number
  left: number
  right: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

export interface Bounds {
  top: number
  bottom: number
  left: number
  right: number
}

export interface PlacementOptions {
  /** The space the panel may occupy: the visible pane, below the bar. */
  bounds: Bounds
  /** The side to try first. */
  prefer?: 'below' | 'above' | 'right'
  /** Which edge of the anchor the panel lines up with. */
  align?: 'start' | 'end'
  /** Distance between anchor and panel. */
  gap?: number
  /** Distance kept between the panel and the edge of the bounds. */
  margin?: number
  /** A height the panel may not exceed whatever room there is. */
  maxHeight?: number
  /**
   * A box the panel must not cover — the line being edited.
   *
   * A formula panel placed below its formula is right until the author is
   * typing in the paragraph underneath: then below hides the line the words
   * arrive on, and the other side is the only correct one.
   */
  avoid?: Rect
}

export interface Placement {
  top: number
  left: number
  side: 'below' | 'above' | 'right'
  /**
   * The height the panel may use on that side.
   *
   * A panel taller than the room is *scrolled*, not moved off screen: a review
   * list with forty entries still has to be reachable.
   */
  maxHeight: number
}

const DEFAULT_GAP = 6
const DEFAULT_MARGIN = 8

export function computePlacement(anchor: Rect, size: Size, options: PlacementOptions): Placement {
  const gap = options.gap ?? DEFAULT_GAP
  const margin = options.margin ?? DEFAULT_MARGIN
  const { bounds } = options
  const align = options.align ?? 'start'
  const prefer = options.prefer ?? 'below'

  const belowRoom = bounds.bottom - margin - (anchor.bottom + gap)
  const aboveRoom = anchor.top - gap - (bounds.top + margin)
  const cap = options.maxHeight ?? Number.POSITIVE_INFINITY

  // Beside the anchor, for the case the vertical sides cannot serve: a 25-tall
  // pair of buttons over a line of prose either covers that line or the one
  // above it, so when the caller asks for `right` it goes in the margin. There
  // is no horizontal flip — the other side of the anchor is the text.
  if (prefer === 'right') {
    const left = clamp(
      anchor.right + gap,
      bounds.left + margin,
      Math.max(bounds.left + margin, bounds.right - margin - size.width)
    )
    const top = clamp(anchor.top, bounds.top + margin, Math.max(bounds.top + margin, bounds.bottom - margin - size.height))
    return {
      top: Math.round(top),
      left: Math.round(left),
      side: 'right',
      maxHeight: Math.floor(Math.max(0, Math.min(bounds.bottom - margin - top, cap)))
    }
  }

  // Below is preferred whenever it fits; otherwise flip to the side that does,
  // and when neither does, take the roomier one and let the panel scroll.
  //
  // "Fits" means the panel's full height, or — when the caller capped it — the
  // cap. A menu that may be 400 tall and wants to be 900 belongs below as long
  // as there is room for those 400; treating it as "does not fit" would flip a
  // scrolling list above its anchor for no reason.
  const targetHeight = Math.min(size.height, cap)
  // A side "fits" when the panel's full height (or its cap) has room *and* the
  // panel would not sit over the line being edited.
  const coversAvoid = (candidate: 'below' | 'above'): boolean => {
    const avoid = options.avoid
    if (!avoid) return false
    const top = candidate === 'below' ? anchor.bottom + gap : anchor.top - gap - targetHeight
    return top < avoid.bottom && top + targetHeight > avoid.top
  }
  const fitsOn = (candidate: 'below' | 'above'): boolean =>
    targetHeight <= (candidate === 'below' ? belowRoom : aboveRoom) && !coversAvoid(candidate)

  let side: 'below' | 'above' = prefer
  if (!fitsOn(prefer)) {
    const other = prefer === 'below' ? 'above' : 'below'
    if (fitsOn(other)) {
      side = other
    } else if (coversAvoid(prefer) !== coversAvoid(other)) {
      // Neither side has room for the whole panel, but one of them leaves the
      // caret's line readable: that side wins, and the panel scrolls there.
      side = coversAvoid(prefer) ? other : prefer
    } else {
      side = belowRoom >= aboveRoom ? 'below' : 'above'
    }
  }

  const room = side === 'below' ? belowRoom : aboveRoom
  const maxHeight = Math.max(0, Math.min(room, cap))
  const height = Math.min(size.height, maxHeight)

  const top = side === 'below' ? anchor.bottom + gap : anchor.top - gap - height

  // Horizontal: line up with one edge of the anchor, then pull the panel back
  // inside the bounds so it never hangs over the pane's edge.
  const wanted = align === 'end' ? anchor.right - size.width : anchor.left
  const left = clamp(wanted, bounds.left + margin, Math.max(bounds.left + margin, bounds.right - margin - size.width))

  return { top: Math.round(top), left: Math.round(left), side, maxHeight: Math.floor(maxHeight) }
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high)
}

/**
 * The pane the editor's panels live in: the scroll area, minus the bar above it.
 *
 * Handing this to every placement is what keeps a dropdown from sliding under
 * the format bar or off the bottom of the window.
 */
export function paneBounds(scroller: HTMLElement, topLimit: number, margin = 8): Bounds {
  const rect = scroller.getBoundingClientRect()
  return {
    top: Math.max(topLimit, rect.top) + margin,
    bottom: Math.min(window.innerHeight, rect.bottom) - margin,
    left: rect.left + margin,
    right: Math.min(window.innerWidth, rect.right) - margin
  }
}

/** A zero-width anchor at a point, for a caret or a dragged-over range. */
export function pointRect(x: number, y: number): Rect {
  return { top: y, bottom: y, left: x, right: x, width: 0, height: 0 }
}

export interface AttachedPanel {
  /** Puts the panel where it belongs and shows it. */
  show(): void
  /** Re-places it, e.g. after its content changed height. */
  reposition(): void
  /** Hides it and stops following the anchor. */
  hide(): void
  /** Hides it for good, removing every listener it installed. */
  destroy(): void
}

/**
 * Keeps a `position: fixed` panel pinned to its anchor.
 *
 * `anchor` is asked for a rect each time rather than being given one, because
 * the formula panel has to follow its node as the page scrolls, and a stored
 * rect would leave it behind.
 */
export function attachPanel(
  panel: HTMLElement,
  anchor: () => Rect | null,
  options: PlacementOptions | (() => PlacementOptions)
): AttachedPanel {
  let visible = false
  let frame = 0

  const place = (): void => {
    const rect = anchor()
    if (!rect) {
      hide()
      return
    }
    const current = typeof options === 'function' ? options() : options
    const size = { width: panel.offsetWidth, height: panel.offsetHeight }
    const placement = computePlacement(rect, size, { ...current, bounds: current.bounds })
    panel.dataset.side = placement.side
    panel.style.maxHeight = `${placement.maxHeight}px`
    panel.style.top = `${placement.top}px`
    panel.style.left = `${placement.left}px`
    // A panel taller than its room scrolls inside itself; the cap has to be the
    // visible part, not the content height it was measured with.
    panel.style.overflowY = size.height > placement.maxHeight ? 'auto' : ''
  }

  const onViewportChange = (): void => {
    if (!visible) return
    // One placement per frame: a scroll emits far more events than frames.
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (visible) place()
    })
  }

  function show(): void {
    visible = true
    panel.hidden = false
    place()
    window.addEventListener('scroll', onViewportChange, true)
    window.addEventListener('resize', onViewportChange)
  }

  function hide(): void {
    if (!visible) return
    visible = false
    panel.hidden = true
    window.removeEventListener('scroll', onViewportChange, true)
    window.removeEventListener('resize', onViewportChange)
  }

  return {
    show,
    reposition: () => visible && place(),
    hide,
    destroy() {
      hide()
      if (frame) cancelAnimationFrame(frame)
    }
  }
}
