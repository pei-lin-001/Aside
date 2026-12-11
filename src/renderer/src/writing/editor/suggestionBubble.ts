/**
 * The accept/reject buttons that appear over the suggestion the caret is in.
 *
 * This is the thing every word processor's suggestion mode has and a list alone
 * cannot give: the decision next to the words it is about. It is two icon
 * buttons and nothing else — the passage underneath already says what would
 * happen, so a label here would be telling the reader what they can see.
 *
 * It appears when the caret enters a suggestion or the pointer clicks one, and
 * goes away when the caret leaves: a floating pair of buttons that follows the
 * cursor around the page would be in the way of the next sentence being written.
 */
import { ICONS } from '../../icons/icons.ts'
import { attachPanel, paneBounds } from './floating.ts'

export interface SuggestionBubbleHandlers {
  resolve(id: string, decision: 'accept' | 'reject'): void
}

export interface SuggestionBubble {
  element: HTMLElement
  /** Shows the pair over `range`, or hides them when nothing is selected. */
  show(id: string, range: { from: number; to: number }): void
  hide(): void
  /** The id currently shown, if any. */
  current(): string | null
  destroy(): void
}

export function createSuggestionBubble(
  scroller: HTMLElement,
  barBottom: () => number,
  view: () => { coordsAtPos(pos: number): { top: number; bottom: number; left: number; right: number } | null },
  pageRight: () => number,
  handlers: SuggestionBubbleHandlers
): SuggestionBubble {
  const root = document.createElement('div')
  root.className = 'we-bubble'
  root.setAttribute('role', 'toolbar')
  root.hidden = true

  const accept = glyph('check', '接受', 'is-accept')
  const reject = glyph('close', '拒绝', 'is-reject')
  root.append(accept, reject)
  document.body.append(root)

  let id: string | null = null
  let range: { from: number; to: number } | null = null

  /**
   * The band the buttons sit in: the suggestion's own line, ending where the
   * line ends.
   *
   * Anchoring to the *end* of the line rather than to the suggestion's first
   * character is the whole trick. The pair goes in the page margin, and the
   * margin starts where the last character of the line stops — anchoring at the
   * start would put them over the middle of the paragraph, which is exactly
   * what a review control must not do.
   */
  const lineBand = (): { top: number; bottom: number; left: number; right: number } | null => {
    if (!range) return null
    const first = view().coordsAtPos(range.from)
    if (!first) return null
    const last = view().coordsAtPos(range.to) ?? first
    // A range that wraps spans more than one line; the band is the line the
    // selection's end is on, which is the one the buttons are level with.
    const endLine = last.top > first.top + first.bottom - first.top ? last : first
    const top = endLine.top
    const bottom = endLine.bottom
    return { top, bottom, left: endLine.right, right: Math.max(endLine.right, pageRight()) }
  }

  const anchor = attachPanel(root, () => {
    const band = lineBand()
    if (!band) return null
    return {
      top: band.top,
      bottom: band.bottom,
      left: band.left,
      right: band.right,
      width: band.right - band.left,
      height: band.bottom - band.top
    }
  }, () => ({
    // Against the window, not the pane: the buttons hang past the sheet into the
    // desk around the page, which is where a margin note would go. The clamp is
    // what decides whether they fit there at all, so the flip to "above" is
    // taken here, before it can put them over a line.
    bounds: paneBounds(scroller, barBottom()),
    prefer: window.innerWidth - 8 - (pageRight() + 6) >= root.offsetWidth ? 'right' : 'above',
    gap: 6
  }))

  accept.addEventListener('mousedown', (event) => event.preventDefault())
  reject.addEventListener('mousedown', (event) => event.preventDefault())
  accept.addEventListener('click', () => {
    if (id) handlers.resolve(id, 'accept')
  })
  reject.addEventListener('click', () => {
    if (id) handlers.resolve(id, 'reject')
  })

  const bubble: SuggestionBubble = {
    element: root,
    show(nextId, nextRange) {
      if (id === nextId && range && range.from === nextRange.from && range.to === nextRange.to) {
        anchor.reposition()
        return
      }
      id = nextId
      range = nextRange
      anchor.show()
    },
    hide() {
      id = null
      range = null
      anchor.hide()
    },
    current: () => id,
    destroy() {
      anchor.destroy()
      root.remove()
    }
  }
  return bubble
}

function glyph(name: 'check' | 'close', label: string, className: string): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = `we-bubble-button ${className}`
  element.title = label
  element.setAttribute('aria-label', label)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.6')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'we-icon')
  svg.innerHTML = ICONS[name]
  element.append(svg)
  return element
}
