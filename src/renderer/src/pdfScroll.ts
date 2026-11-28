/**
 * Where the reader is in a stack of pages, and where to scroll to get back.
 *
 * A page's height changes with the window, the right column and the reading
 * width, so a stored `scrollTop` is not a place: the page number and the
 * fraction inside it are. Both directions live here, pure, so the view and its
 * tests use the same arithmetic.
 */

/** One page in the scroller's own coordinates (CSS px, top-down). */
export interface PageBox {
  top: number
  height: number
}

/** A place in the stack: 1-based page, fraction from its top (0–1). */
export interface PagePlace {
  page: number
  fraction: number
}

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value))

const finite = (value: number, fallback = 0): number =>
  Number.isFinite(value) ? value : fallback

/**
 * The page under the top of the viewport. Before the first page is the first
 * page, past the last is the last, and an empty stack pretends to be page 1 so
 * callers do not need a second branch before the first render.
 */
export function pageAtScroll(input: { scrollTop: number; pages: readonly PageBox[] }): number {
  const pages = input.pages
  if (!pages.length) return 1
  const top = finite(input.scrollTop)
  for (let index = 0; index < pages.length; index += 1) {
    const box = pages[index]
    if (top < finite(box.top) + Math.max(0, finite(box.height))) return index + 1
  }
  return pages.length
}

/** The page and fraction at the top of the viewport. */
export function placeFromScroll(input: {
  scrollTop: number
  pages: readonly PageBox[]
}): PagePlace {
  const pages = input.pages
  if (!pages.length) return { page: 1, fraction: 0 }
  const page = pageAtScroll(input)
  const box = pages[page - 1]
  const height = Math.max(0, finite(box.height))
  if (height === 0) return { page, fraction: 0 }
  const fraction = (finite(input.scrollTop) - finite(box.top)) / height
  return { page, fraction: clamp(fraction, 0, 1) }
}

/**
 * The scroll position that puts `place` back at the top of the viewport. A
 * place whose page disappeared when the document shrank clamps to the last
 * page, and a fractional place keeps its fraction there.
 */
export function scrollForPlace(input: {
  place: PagePlace
  pages: readonly PageBox[]
}): number {
  const pages = input.pages
  if (!pages.length) return 0
  const page = clamp(Math.round(finite(input.place.page, 1)), 1, pages.length)
  const box = pages[page - 1]
  const height = Math.max(0, finite(box.height))
  const fraction = clamp(finite(input.place.fraction), 0, 1)
  return Math.max(0, finite(box.top) + fraction * height)
}
