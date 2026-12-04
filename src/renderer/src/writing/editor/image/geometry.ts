/**
 * The arithmetic of the picture's two gestures: scaling by a corner and
 * dropping the whole figure between two blocks.
 *
 * Both live here, apart from the DOM, so they can be read and tested as rules
 * instead of as a pile of pointer events: the e2e proves the gesture reaches
 * these functions, this file proves the numbers they answer.
 */

export interface Size {
  width: number
  height: number
}

/** The narrowest a picture may be scaled to, as a share of the text column. */
export const MIN_COLUMN_SHARE = 0.1

export type Corner = 'nw' | 'ne' | 'sw' | 'se'

export interface ResizeDrag {
  /**
   * The picture's size when the drag began, in the page's own CSS pixels.
   *
   * Not screen pixels: a zoomed page draws the same width larger, and mixing
   * the two is what produced a drag that stored the wrong width (see
   * `zoomFactor`). Everything in one `ResizeDrag` is in the same space — the one
   * the document's `width` is written in.
   */
  start: Size
  /** The corner the reader is holding. */
  corner: Corner
  /** Pointer movement since the press, in the page's own CSS pixels. */
  dx: number
  dy: number
  /** The width of the text column: the largest a picture may become. */
  columnWidth: number
}

/**
 * The size a picture takes while its corner is dragged.
 *
 * The ratio of `start` is kept — a picture stretched out of shape is a mistake,
 * not a choice — so only the width is solved for and the height follows. The
 * corner decides the sign: dragging the right side right widens, the left side
 * right narrows. A corner moves in two directions at once, so the axis the
 * pointer travelled further along wins; without that a slight sideways wobble
 * while dragging down would stop the picture from shrinking.
 *
 * The result is clamped to [10% of the column, the column] and is in whole
 * pixels, because that is what goes into the document and out to Word.
 */
export function resizeImage(drag: ResizeDrag): Size {
  const { start, corner, dx, dy, columnWidth } = drag
  // A picture with no measured height (a broken file) falls back to a square:
  // the drag then still resizes something instead of dividing by zero.
  const ratio = start.height > 0 && start.width > 0 ? start.width / start.height : 1
  const east = corner === 'ne' || corner === 'se'
  const south = corner === 'sw' || corner === 'se'

  const fromX = start.width + (east ? dx : -dx)
  const fromY = (start.height + (south ? dy : -dy)) * ratio
  const proposed = Math.abs(fromX - start.width) >= Math.abs(fromY - start.width) ? fromX : fromY

  const column = columnWidth > 0 ? columnWidth : start.width
  const floor = column * MIN_COLUMN_SHARE
  const width = Math.round(Math.min(Math.max(proposed, floor), column))
  return { width, height: Math.round(width / ratio) }
}

/** The share of the column a picture takes, as the number the chip prints. */
export function scaledPercent(width: number, columnWidth: number): number {
  if (columnWidth <= 0) return 0
  return Math.max(1, Math.round((width / columnWidth) * 100))
}

/**
 * The factor between layout pixels and the pixels on screen: a zoom on the page.
 *
 * The page's zoom (`⌘+` / `⌘-`) scales everything drawn, but not the
 * numbers the document is written in: a stored `width`, an element's own
 * `clientWidth` and the column stay in the page's CSS pixels, while
 * `getBoundingClientRect()` and a pointer's `clientX` answer in screen pixels.
 * The two spaces cannot be mixed — that is what made a +40px drag at 67% store
 * a width 118 smaller, and the same drag at 150% store nothing at all, because
 * the picture was already clamped to the column.
 *
 * Measured from the DOM, never from the zoom's own setting: a `100px` box drawn
 * at 150px is a factor of 1.5, whether the page got there through the `zoom`
 * property or through a `transform`. 1 when nothing is scaled, so every caller
 * can divide by it unconditionally.
 */
export function zoomFactor(rectWidth: number, layoutWidth: number): number {
  if (!(rectWidth > 0) || !(layoutWidth > 0)) return 1
  const factor = rectWidth / layoutWidth
  return Number.isFinite(factor) && factor > 0 ? factor : 1
}

/**
 * One top-level block on screen: its document positions and its box.
 *
 * Only top-level blocks are measured, which is what keeps a drop out of a
 * paragraph's middle and out of a table cell: the seams between these blocks
 * are the only places the list offers.
 */
export interface BlockBox {
  from: number
  to: number
  top: number
  bottom: number
}

export interface DropOptions {
  /** The figure being dragged, so it cannot be dropped onto itself. */
  moving?: { from: number; to: number } | null
}

/**
 * Where a figure dropped at `y` lands, or null when the pointer is over the
 * figure being moved (there is no sensible place to put it there).
 *
 * A block's upper half puts the figure before it, its lower half after it: the
 * seam nearest the pointer, which is what every word processor does and what
 * makes the line under the pointer the line the reader expects.
 */
export function dropPositionAt(
  blocks: readonly BlockBox[],
  y: number,
  options: DropOptions = {}
): number | null {
  if (!blocks.length) return null
  const first = blocks[0]
  const last = blocks[blocks.length - 1]
  let pos: number
  if (y <= first.top) {
    pos = first.from
  } else if (y >= last.bottom) {
    pos = last.to
  } else {
    const block = blocks.find((candidate) => y >= candidate.top && y < candidate.bottom)
    if (!block) return null
    pos = y < block.top + (block.bottom - block.top) / 2 ? block.from : block.to
  }

  const moving = options.moving
  // The figure cannot land on itself, and its own two seamed edges are the same
  // non-move: showing a line there would promise a move that changes nothing.
  if (moving && pos >= moving.from && pos <= moving.to) return null
  return pos
}
