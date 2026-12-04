/**
 * `planAct(act)`: where the driver should put the pointer, checked before it
 * gets there (docs/plan/debug-harness.md §A, 「操作走读者的路」).
 *
 * The bridge sends no input itself. It resolves the act's landmark (and index,
 * and the `aria-label`ed control inside it) to the centre of the box's visible
 * part, asks the compositor what is under that point, and hands the driver a
 * coordinate — or a violation when something else would take the press. A
 * Playwright locator click lands on the element no matter what covers it, which
 * is why S5 needs this: the reader's failure is usually not the element, it is
 * the layer over it.
 *
 * A target below the fold is scrolled to the middle of its scroller first. The
 * first round of workers hit 「没有可见的部分」 seven times on landmarks that existed
 * and only needed reaching — a reader scrolls to a picture before pressing it,
 * and so does this. The error now means what it says: still nothing visible after
 * the scroll.
 *
 * `selectText` and `drag` answer their *start* point; the driver adds the drag's
 * dx/dy. `key` and `type` have no pointer at all, so they answer where the
 * pointer would be if it were needed (the focused control, else the window's
 * middle) and check nothing.
 */
import type { Act, Violation } from '../../../shared/debug'
import { landmarkElements } from './dom'
import { record } from './events'
import { currentPlace } from './snapshot'
import { pointOf, targetOf, visiblePart } from './controls'

/** The acts that name an element on the page. */
type PointerAct = Exclude<Act, { kind: 'key' } | { kind: 'type' }>

/** The element an act names: the landmark, or the labelled control inside it. */
function resolveTarget(act: PointerAct): HTMLElement {
  const index = act.index ?? 0
  const root = landmarkElements(act.landmark)[index]
  if (!root) throw new Error(`planAct：页面上没有 ${act.landmark}[${index}]`)
  const control = act.kind === 'hover' || act.kind === 'click' || act.kind === 'rclick' ? act.control : undefined
  if (!control) return root
  const found = root.querySelector<HTMLElement>(`[aria-label="${control.replace(/["\\]/g, '\\$&')}"]`)
  if (!found) throw new Error(`planAct：${act.landmark}[${index}] 里没有 aria-label="${control}" 的控件`)
  return found
}

/**
 * Bring the element to the middle of its scroller without the page's glide.
 *
 * `.we-scroll` sets `scroll-behavior: smooth` for the reader's own scrolls, so a
 * plain `scrollIntoView` would be an animation: the point read in the same frame
 * belongs to where the element *was*, and the press lands on the words it was
 * scrolled away from. The scrollers are switched to `auto` for exactly the length
 * of the scroll — the same trick `nav/zoom.ts` uses to re-anchor a zoomed page.
 */
function scrollIntoMiddle(element: Element): void {
  const smooth: HTMLElement[] = []
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (getComputedStyle(node).scrollBehavior !== 'auto') smooth.push(node)
  }
  const saved = smooth.map((node) => node.style.scrollBehavior)
  for (const node of smooth) node.style.scrollBehavior = 'auto'
  try {
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  } finally {
    smooth.forEach((node, index) => {
      node.style.scrollBehavior = saved[index]
    })
  }
}

function describe(act: Act): string {
  if (act.kind === 'key') return `键 ${act.keys}`
  if (act.kind === 'type') return `输入「${act.text}」`
  return `${act.kind} ${act.landmark}${act.index === undefined ? '' : `[${act.index}]`}`
}

export function planAct(act: Act): { at: { x: number; y: number }; violation?: Violation } {
  if (act.kind === 'key' || act.kind === 'type') {
    const focused =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? pointOf(document.activeElement)
        : null
    const at = focused ?? {
      x: Math.round(window.innerWidth / 2),
      y: Math.round(window.innerHeight / 2)
    }
    record({ kind: 'act', t: Date.now(), act, ok: true })
    return { at }
  }

  const element = resolveTarget(act)
  if (!visiblePart(element)) scrollIntoMiddle(element)
  const at = pointOf(element)
  if (!at) throw new Error(`planAct：${describe(act)} 没有可见的部分`)
  const hit = document.elementFromPoint(at.x, at.y)
  // An SVG glyph inside the target is the target: the press lands on it.
  const ok = Boolean(hit && (hit === element || element.contains(hit)))
  record({ kind: 'act', t: Date.now(), act, ok })
  if (ok) return { at }
  return {
    at,
    violation: {
      check: 'hit',
      place: currentPlace(),
      target: targetOf(element),
      at,
      measured: `计划点 (${at.x}, ${at.y}) 命中了 ${hit ? targetOf(hit) : '（画布）'}`,
      expected: '中心点命中目标自身，没有别的元素盖在上面'
    }
  }
}
