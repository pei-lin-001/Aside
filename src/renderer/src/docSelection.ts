/**
 * The DOM half of "where in the file did the reader select".
 *
 * `docSource` turns rendered spans and boundaries into file offsets; this
 * module is what reads a rendered document into those spans and what turns a
 * `Range`'s two ends into boundaries. Kept apart from the pure resolver so the
 * offset rules can be tested without a DOM.
 *
 * Every element carrying `data-src` counts, not only a `span`: inline code, the
 * `code` of a fence and the fence's own figure are elements too, and a text
 * node inside any of them has to resolve to it. An element inside a figure
 * carries none, so a selection in figure markup walks up to the whole fence,
 * which is the passage it points at.
 */

import type { Boundary, SourceSpan } from './docSource.ts'

/** The `[data-src]` elements of one document, in reading order. */
export function sourceElements(root: ParentNode): Element[] {
  // A text node's own element never carries `data-src`: the spans are written on
  // the construct, and the walk up from a selection finds it.
  return Array.from(root.querySelectorAll('[data-src]'))
}

/** One element's range, as the resolver reads it. */
export function spanOf(element: Element): SourceSpan {
  const [start, end] = (element.getAttribute('data-src') ?? '').split(':').map(Number)
  return {
    value: element.textContent ?? '',
    // A range that will not parse contributes nothing: it resolves to an empty
    // selection rather than to a wrong offset.
    start: Number.isFinite(start) && start >= 0 ? start : 0,
    end: Number.isFinite(end) && end >= 0 ? end : 0
  }
}

/** The spans of one document; `elements` lets a caller scan the DOM once. */
export function spansFromDom(
  root: ParentNode,
  elements: readonly Element[] = sourceElements(root)
): SourceSpan[] {
  return elements.map(spanOf)
}

/**
 * How many characters of the element's rendered text lie before a point.
 *
 * Only an exact span uses this, and an exact span holds plain text: labels a
 * snapshot element carries around it (a fence's language, KaTeX's two copies)
 * shift the number, but that number is not used for those.
 */
function lengthBefore(element: Element, node: Node, offset: number): number {
  const range = element.ownerDocument.createRange()
  range.selectNodeContents(element)
  try {
    range.setEnd(node, offset)
  } catch {
    // The point is not inside this element; its start is the closest answer.
    return 0
  }
  return range.toString().length
}

/**
 * One end of a `Range` as a boundary: the nearest element with a range above
 * it — a newline `rehype-raw` inserted and an aside `mark` have none of their
 * own — and the character offset inside that element's text.
 */
export function boundaryOf(
  elements: readonly Element[],
  node: Node,
  offset: number
): Boundary | null {
  const index = new Map<Element, number>()
  elements.forEach((element, at) => index.set(element, at))
  let element: Element | null = node instanceof Element ? node : node.parentElement
  while (element && !index.has(element)) element = element.parentElement
  if (!element) return null
  return { index: index.get(element)!, offset: lengthBefore(element, node, offset) }
}
