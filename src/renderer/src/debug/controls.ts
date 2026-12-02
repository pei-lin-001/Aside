/**
 * The controls the audit judges, and the boxes it measures them in.
 *
 * Ported from `e2e/hitTargets.e2e.mjs`, which learned the rules the hard way
 * (12-02): a control is visible when the reader can see it — area, painted (no
 * `display: none`, `visibility: hidden`, or a faded ancestor), and on screen —
 * and the part it is judged in is its box clipped by every scrolling ancestor's
 * scrollport, then by the viewport. A row scrolled half out of a panel has no
 * middle on screen, so its centre is not a point the reader can press and the
 * audit does not pretend it is.
 *
 * The other half of the port is what a control is *called*. `hitTargets` names
 * one by its class, which is exactly what the contract forbids (`target` is a
 * landmark address or `tag[aria-label]`), so the description here is the
 * accessible name first, then `data-name` (HoverNames' own name, which outlives
 * a missing `aria-label` and is what makes a nameless icon button findable in a
 * report), then the visible text.
 */
import { LANDMARKS, type LandmarkId } from '../../../shared/debug'
import { landmarkElements } from './dom'

/**
 * What counts as an actionable control. `hitTargets` scans buttons, links,
 * inputs and `role=button`; `dragRegions` adds `select`, `textarea` and
 * `[tabindex]`. The audit is the union: a press or a drag on any of them is a
 * press the reader can make.
 */
export const ACTIONABLE = 'button, a[href], input, select, textarea, [role="button"], [tabindex]'

/** A box in viewport coordinates; `left/top` are inclusive enough for a centre. */
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ControlEntry {
  element: HTMLElement
  /** The part of the box that is on screen: clipped by scrollers and viewport. */
  visible: Box
  /** The centre of the element's own box, the point `hitTargets` presses. */
  centre: { x: number; y: number }
  /** Whether that centre is inside `visible` (the hit-test point is on screen). */
  centred: boolean
}

/** `hitTargets`' paint rule: opacity is a product, and a half-faded control is not seen. */
export function isPainted(element: Element): boolean {
  const own = style(element)
  if (own.visibility === 'hidden' || own.visibility === 'collapse' || own.pointerEvents === 'none')
    return false
  let opacity = 1
  for (let node: Element | null = element; node; node = node.parentElement) {
    const current = node === element ? own : style(node)
    if (current.display === 'none' || current.contentVisibility === 'hidden') return false
    opacity *= Number(current.opacity)
    if (opacity <= 0.5) return false
  }
  return true
}

function style(element: Element): CSSStyleDeclaration {
  return getComputedStyle(element)
}

/**
 * The visible part of a box, in viewport coordinates, or null when nothing is.
 *
 * Every ancestor with a non-visible overflow clips the box to its scrollport.
 * The viewport clips it too: a control half above the window has only its lower
 * half judged.
 */
export function visiblePart(element: Element): Box | null {
  const rect = element.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return null
  let left = rect.left
  let top = rect.top
  let right = rect.right
  let bottom = rect.bottom
  for (let node = element.parentElement; node && node !== document.documentElement; node = node.parentElement) {
    const current = style(node)
    if (current.overflowX === 'visible' && current.overflowY === 'visible') continue
    const box = node.getBoundingClientRect()
    left = Math.max(left, box.left + node.clientLeft)
    top = Math.max(top, box.top + node.clientTop)
    right = Math.min(right, box.left + node.clientLeft + node.clientWidth)
    bottom = Math.min(bottom, box.top + node.clientTop + node.clientHeight)
  }
  left = Math.max(left, 0)
  top = Math.max(top, 0)
  right = Math.min(right, window.innerWidth)
  bottom = Math.min(bottom, window.innerHeight)
  if (right - left < 1 || bottom - top < 1) return null
  return { left, top, right, bottom }
}

export function centreOf(box: Box): { x: number; y: number } {
  return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }
}

/** The point the pointer is sent to: the centre of the visible part, rounded. */
export function pointOf(element: Element): { x: number; y: number } | null {
  const box = visiblePart(element)
  if (!box) return null
  const centre = centreOf(box)
  return { x: Math.round(centre.x), y: Math.round(centre.y) }
}

/** `:disabled`, or the ARIA spelling of it: drawn, but pressing does nothing. */
export function isDisabled(element: HTMLElement): boolean {
  return element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true'
}

/** A control inside an `inert` subtree is out of the reader's reach by design. */
export function isInert(element: Element): boolean {
  return Boolean(element.closest('[inert]'))
}

/**
 * The painted, on-screen controls inside `root`, in document order.
 *
 * The scan is the one `hitTargets` makes, minus its scrim handling (the caller
 * decides what surface is being judged, because a page and a popover over it
 * are two different questions).
 */
export function controlsIn(root: ParentNode): ControlEntry[] {
  const out: ControlEntry[] = []
  for (const element of root.querySelectorAll<HTMLElement>(ACTIONABLE)) {
    if (isInert(element)) continue
    if (!isPainted(element)) continue
    const rect = element.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const visible = visiblePart(element)
    if (!visible) continue
    const centre = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    out.push({
      element,
      visible,
      centre,
      centred:
        centre.x >= visible.left &&
        centre.x <= visible.right &&
        centre.y >= visible.top &&
        centre.y <= visible.bottom
    })
  }
  return out
}

/** An element as a scenario names it: `tag[aria-label]`, else `tag[data-name]`, else its text. */
export function describeControl(element: Element | null): string {
  if (!element) return '（画布）'
  const tag = element.tagName.toLowerCase()
  const label = (element.getAttribute('aria-label') ?? '').trim()
  if (label) return `${tag}[aria-label="${label}"]`
  const name = (element.getAttribute('data-name') ?? '').trim()
  if (name) return `${tag}[data-name="${name}"]`
  const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
  return text ? `${tag}「${text}」` : tag
}

/**
 * A control's address for a violation: its landmark, then itself.
 *
 * The landmark is what the contract asks a test to address things by, and the
 * second half is what a reader of the report needs to find the button. A
 * control outside every landmark is just itself — which is the `unregistered`
 * violation's own point.
 */
export function targetOf(element: Element): string {
  const owner = element.closest<HTMLElement>('[data-landmark]')
  const self = describeControl(element)
  if (!owner) return self
  const id = owner.dataset.landmark as LandmarkId | undefined
  if (!id || !(id in LANDMARKS)) return self
  const index = landmarkElements(id).indexOf(owner)
  return `${index > 0 ? `${id}[${index}]` : id} › ${self}`
}

/** The landmark and index an element sits in, as a report needs it. */
export function ownerAddress(element: Element): { id: LandmarkId; index: number } | null {
  const owner = element.closest<HTMLElement>('[data-landmark]')
  const id = owner?.dataset.landmark as LandmarkId | undefined
  if (!owner || !id || !(id in LANDMARKS)) return null
  return { id, index: landmarkElements(id).indexOf(owner) }
}

/** `landmark[3]` for an element inside a landmark, else null. */
export function ownerTarget(element: Element): string | null {
  const owner = ownerAddress(element)
  if (!owner) return null
  return owner.index > 0 ? `${owner.id}[${owner.index}]` : owner.id
}

/**
 * Whether the element has text of its own (not only in descendants).
 *
 * The truncation check reads the element whose own words are cut: a wrapper
 * around a clipped label reports the same `scrollWidth` and would be the second
 * violation for one bug.
 */
export function hasOwnText(element: Element): boolean {
  for (const node of element.childNodes) {
    if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim()) return true
  }
  return false
}

/** Whether the element has no element children: a leaf that shows its text itself. */
export function isTextLeaf(element: Element): boolean {
  return element.childElementCount === 0 && (element.textContent ?? '').trim().length > 0
}

/** A visible element's box, for the landmarks the occlusion check compares. */
export function boxOf(element: Element): Box {
  const rect = element.getBoundingClientRect()
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
}

/** The overlap of two boxes, or null when they do not touch (more than 1px). */
export function overlapOf(a: Box, b: Box): Box | null {
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  const right = Math.min(a.right, b.right)
  const bottom = Math.min(a.bottom, b.bottom)
  if (right - left <= 1 || bottom - top <= 1) return null
  return { left, top, right, bottom }
}
