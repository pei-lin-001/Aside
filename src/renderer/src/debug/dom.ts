/**
 * Landmarks as measurements (docs/plan/debug-harness.md §A).
 *
 * A landmark is `data-landmark="<id>"` from `LANDMARKS` in `src/shared/debug.ts`.
 * Tests and snapshots address the interface by these ids and never by class
 * name, so a style change cannot break them; the ids themselves are the lead's
 * contract.
 *
 * Two things are deliberate here:
 *
 * - "Visible" is the reader's word, not the DOM's: a box with area, painted
 *   (no `display: none`, `visibility: hidden` or faded-out ancestor), and
 *   intersecting the viewport. A landmark scrolled out of the pane is on screen
 *   in no sense the reader would recognise.
 * - The content box is the border box less border and padding, which is the box
 *   the alignment rules are about (`ALIGN_GROUPS`): the text inside a paper, not
 *   the paper.
 */
import { LANDMARKS, type LandmarkBox, type LandmarkId, type Rect } from '../../../shared/debug'

/** Every landmark element in the document, in document order. */
export function landmarkElements(id?: LandmarkId): HTMLElement[] {
  const selector = id ? `[data-landmark="${id}"]` : '[data-landmark]'
  return [...document.querySelectorAll<HTMLElement>(selector)]
}

/** The `index`-th element carrying `id`, or null when the page has none. */
export function landmarkAt(id: LandmarkId, index = 0): HTMLElement | null {
  return landmarkElements(id)[index] ?? null
}

/**
 * Half a pixel: layout is measured in fractions here, and a Motion spring's
 * last 0.3px is not a difference the reader can see — but it *is* a difference a
 * strict comparison would report forever (the spring finishes by snapping to its
 * exact target, so a box can sit 0.29px off for a while and then arrive). The
 * snapshot rounds to the precision the design rules use (`ALIGN_GROUPS` allow
 * ±1px), so "the page did not move" means what the reader means by it.
 */
function half(value: number): number {
  return Math.round(value * 2) / 2
}

function round(box: Rect): Rect {
  return { x: half(box.x), y: half(box.y), w: half(box.w), h: half(box.h) }
}

export function rectOf(element: Element): Rect {
  const box = element.getBoundingClientRect()
  return round({ x: box.x, y: box.y, w: box.width, h: box.height })
}

export function contentRectOf(element: Element): Rect {
  const box = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  const left = box.left + parseFloat(style.borderLeftWidth || '0') + parseFloat(style.paddingLeft || '0')
  const right = box.right - parseFloat(style.borderRightWidth || '0') - parseFloat(style.paddingRight || '0')
  const top = box.top + parseFloat(style.borderTopWidth || '0') + parseFloat(style.paddingTop || '0')
  const bottom = box.bottom - parseFloat(style.borderBottomWidth || '0') - parseFloat(style.paddingBottom || '0')
  return round({ x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) })
}

/**
 * Whether a reader can see this box: area, paint, and a place on screen.
 *
 * `inert` is not part of it: a folded rail keeps its box and is still drawn,
 * and a landmark that is drawn belongs in the map a scenario reads. What the
 * reader cannot press is the audit's question, not the map's.
 */
export function isVisible(element: Element): boolean {
  const box = element.getBoundingClientRect()
  if (box.width < 1 || box.height < 1) return false
  if (box.bottom <= 0 || box.right <= 0) return false
  if (box.top >= window.innerHeight || box.left >= window.innerWidth) return false
  for (let node: Element | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.display === 'none') return false
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return false
    if (Number(style.opacity) <= 0.05) return false
  }
  return true
}

/**
 * Whether `selector`'s first element is on screen right now.
 *
 * Presence-mounted surfaces leave the document when they close; the editor's own
 * menus stay mounted and toggle `hidden`. Both are "not open" to a reader, so
 * both are asked here rather than at each caller.
 */
export function visibleBySelector(selector: string): boolean {
  const element = document.querySelector(selector)
  if (!element) return false
  if (element instanceof HTMLElement && element.hidden) return false
  return isVisible(element)
}

/** One landmark's box as the snapshot carries it. */
export function boxOf(element: HTMLElement, id: LandmarkId, index: number): LandmarkBox {
  const box: LandmarkBox = {
    id,
    index,
    border: rectOf(element),
    content: contentRectOf(element)
  }
  const name = nameOf(element)
  if (name) box.name = name
  const scroll = scrollOf(element)
  if (scroll) box.scroll = scroll
  return box
}

/** The accessible name, else the visible text, trimmed to 80 characters. */
export function nameOf(element: Element): string {
  const label = element.getAttribute('aria-label') ?? ''
  const text = label || element.textContent || ''
  return text.replace(/\s+/g, ' ').trim().slice(0, 80)
}

/** Scroll offsets and extents, for the landmarks that scroll. */
function scrollOf(element: HTMLElement): LandmarkBox['scroll'] {
  const scrollsY = element.scrollHeight > element.clientHeight + 1
  const scrollsX = element.scrollWidth > element.clientWidth + 1
  const style = getComputedStyle(element)
  const canScroll = style.overflowY !== 'visible' || style.overflowX !== 'visible'
  if (!scrollsY && !scrollsX && !canScroll) return undefined
  return {
    top: element.scrollTop,
    left: element.scrollLeft,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight
  }
}

/**
 * Every visible landmark, with its index among the landmarks of its own id.
 *
 * The index is the address a scenario uses (`library-row[2]`), so it is counted
 * over every element carrying that id — visible or not — or a row scrolled out
 * of view would renumber the ones below it.
 */
export function visibleLandmarks(): LandmarkBox[] {
  const counters = new Map<LandmarkId, number>()
  const out: LandmarkBox[] = []
  for (const element of landmarkElements()) {
    const id = element.dataset.landmark as LandmarkId | undefined
    if (!id || !(id in LANDMARKS)) continue
    const index = counters.get(id) ?? 0
    counters.set(id, index + 1)
    if (!isVisible(element)) continue
    out.push(boxOf(element, id, index))
  }
  return out
}

/**
 * A landmark's box signature, in hundredths of a pixel.
 *
 * The precision is the whole point. A Motion spring whose property is animated
 * from JavaScript is not in `document.getAnimations()`, so "nothing is moving"
 * is read off the boxes — and the tail of a spring moves by 0.02px a frame for
 * a third of a second before it snaps to its target. Rounded to half a pixel
 * that tail looks still, `settle` returns, and a snapshot taken a second later
 * has moved by the amount the spring had left (0.29px on the right column,
 * measured). Hundredths are below anything that renders, and above the steps the
 * tail actually takes, which is what makes the two-frame rule mean "stopped".
 */
const PRECISION = 100

export function geometrySignature(): string {
  const parts: string[] = []
  for (const element of landmarkElements()) {
    if (!isVisible(element)) continue
    const id = element.dataset.landmark ?? ''
    const box = element.getBoundingClientRect()
    parts.push(
      `${id}@${Math.round(box.x * PRECISION)},${Math.round(box.y * PRECISION)},${Math.round(box.width * PRECISION)},${Math.round(box.height * PRECISION)}`
    )
  }
  return parts.join('|')
}

/** `data-landmark[3]` for an element inside a landmark, else null. */
export function landmarkAddress(element: Element | null): string | null {
  const owner = element?.closest<HTMLElement>('[data-landmark]')
  if (!owner) return null
  const id = owner.dataset.landmark as LandmarkId | undefined
  if (!id) return null
  const index = landmarkElements(id).indexOf(owner)
  return index > 0 ? `${id}[${index}]` : id
}

/** A control as a scenario names it: its tag, its name, its landmark. */
export function describeElement(element: Element | null): string {
  if (!element) return '（画布）'
  const name = (element.getAttribute('aria-label') || element.getAttribute('data-name') || element.textContent || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
  const tag = element.tagName.toLowerCase()
  const where = landmarkAddress(element)
  const self = `${tag}${name ? `「${name}」` : ''}`
  return where ? `${where} › ${self}` : self
}
