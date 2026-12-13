import type { DocLocator } from '../../shared/types'
import { pageRangeOf, buildPdfTextLocator, type PageText, type PagePoint } from './pdfText'

/**
 * The bridge between a PDF page's rendered text layer and a passage locator.
 *
 * pdf.js lays one span per text item; `buildPageText` concatenates those same
 * items in the same order. A DOM selection's two ends therefore resolve to an
 * item index and an offset inside that item, and `buildPdfTextLocator` writes
 * the locator the jump code already understands. Keeping the registration in a
 * WeakMap means the layer owns its lifetime: cancelling a render drops the page
 * from the map with the element.
 */

export interface PdfPassage {
  locator: Extract<DocLocator, { kind: 'pdfText' }>
  /** The page-text slice, which is what the quote stores and shows. */
  text: string
  page: number
}

interface LayerRegistration {
  page: number
  pageText: PageText
  divs: readonly HTMLElement[]
}

const layers = new WeakMap<Element, LayerRegistration>()
/** The mounted layer per page, for find hits that arrive before a page is on screen. */
const pageLayers = new Map<number, Element>()

export function registerPdfLayer(layer: Element, registration: LayerRegistration): void {
  layers.set(layer, registration)
  pageLayers.set(registration.page, layer)
}

export function releasePdfLayer(layer: Element): void {
  const registration = layers.get(layer)
  if (registration && pageLayers.get(registration.page) === layer)
    pageLayers.delete(registration.page)
  layers.delete(layer)
}

function layerOf(node: Node): { element: Element; layer: LayerRegistration } | null {
  let element = node instanceof Element ? node : node.parentElement
  while (element) {
    const layer = layers.get(element)
    if (layer) return { element, layer }
    element = element.parentElement
  }
  return null
}

/**
 * One end of a range as an item index and an offset inside that item.
 *
 * Most selections end in a text node inside one span. A drag that starts or
 * ends between spans reports the layer (or a marked-content group) and a child
 * index instead; that point is the next span's first character or the previous
 * span's last one, never a guessed average.
 */
function pointOf(node: Node, offset: number, layer: LayerRegistration): PagePoint | null {
  const index = layer.divs.findIndex((div) => div.contains(node))
  if (index >= 0) {
    const div = layer.divs[index]
    const range = document.createRange()
    range.selectNodeContents(div)
    try {
      range.setEnd(node, offset)
    } catch {
      return null
    }
    const width = layer.pageText.items[index]?.length ?? 0
    return { item: index, offset: Math.max(0, Math.min(range.toString().length, width)) }
  }

  if (!(node instanceof Element)) return null
  const next = node.childNodes[offset]
  const nextIndex = next
    ? layer.divs.findIndex((div) => div === next || div.contains(next))
    : -1
  if (nextIndex >= 0) return { item: nextIndex, offset: 0 }
  const previous = offset > 0 ? node.childNodes[offset - 1] : null
  const previousIndex = previous
    ? layer.divs.findIndex((div) => div === previous || div.contains(previous))
    : -1
  if (previousIndex >= 0)
    return { item: previousIndex, offset: layer.pageText.items[previousIndex]?.length ?? 0 }
  return null
}

/** The first text node a TextLayer span holds; its span is otherwise empty. */
function textNodeOf(div: HTMLElement | undefined): Text | null {
  if (!div) return null
  const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT)
  return walker.nextNode() as Text | null
}

/** A page-text offset as the item and in-item offset the layer's spans use. */
function pointAtText(
  pageText: PageText,
  offset: number
): { item: number; offset: number } | null {
  if (!pageText.items.length) return null
  const target = Math.max(0, Math.min(Number.isFinite(offset) ? offset : 0, pageText.text.length))
  let item = 0
  for (let index = 0; index < pageText.items.length; index += 1) {
    if (pageText.starts[index] <= target) item = index
    else break
  }
  const length = pageText.items[item].length
  return { item, offset: Math.max(0, Math.min(target - pageText.starts[item], length)) }
}

/**
 * A Range for a hit in the full-text index, once that page's text layer is on
 * screen. The index and the layer read the same `buildPageText` items, so an
 * offset in the index is the same offset in the layer; a page with no layer
 * yet has no Range and the caller waits for the page to mount.
 */
export function rangeOfPageText(page: number, start: number, end: number): Range | null {
  const element = pageLayers.get(page)
  const layer = element ? layers.get(element) : undefined
  if (!layer) return null
  const from = pointAtText(layer.pageText, start)
  const to = pointAtText(layer.pageText, end)
  if (!from || !to) return null
  const fromNode = textNodeOf(layer.divs[from.item])
  const toNode = textNodeOf(layer.divs[to.item])
  if (!fromNode || !toNode) return null
  const range = document.createRange()
  try {
    range.setStart(fromNode, Math.min(from.offset, fromNode.nodeValue?.length ?? 0))
    range.setEnd(toNode, Math.min(to.offset, toNode.nodeValue?.length ?? 0))
  } catch {
    return null
  }
  return range
}

/**
 * The passage a live DOM range covers, or null when it crosses a page edge.
 *
 * A locator names one page, so a selection spanning two pages has no single
 * honest answer. Both ends must sit in the same page's text layer; a smaller
 * selection inside either page quotes as usual.
 */
export function pickPdfPassage(range: Range, docHash: string): PdfPassage | null {
  const from = layerOf(range.startContainer)
  const to = layerOf(range.endContainer)
  if (!from || !to || from.element !== to.element) return null
  const start = pointOf(range.startContainer, range.startOffset, from.layer)
  const end = pointOf(range.endContainer, range.endOffset, from.layer)
  if (!start || !end) return null
  const span = pageRangeOf({ start, end, pageText: from.layer.pageText })
  if (!span) return null
  const locator = buildPdfTextLocator({
    page: from.layer.page,
    pageText: from.layer.pageText,
    start: span.start,
    end: span.end,
    docHash
  })
  if (locator.kind !== 'pdfText') return null
  return { locator, text: locator.text, page: from.layer.page }
}
