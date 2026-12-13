/**
 * The review list's contents: one card per suggestion.
 *
 * The surface it sits in — the dropdown under the bar's 审阅 button — belongs to
 * `formatBar.ts`, which places it; this module only decides what a suggestion
 * looks like and what its two buttons do.
 *
 * One card per *suggestion*, not per mark: a replacement carries an insertion
 * and a deletion that share an id, and showing them as two entries would count
 * one decision twice. The struck text comes first, the new text after it, which
 * is the order the rewrite reads in on the page.
 */
import type { PendingSuggestion } from './commands.ts'

export interface ReviewHandlers {
  resolve(id: string, decision: 'accept' | 'reject'): void
  resolveAll(decision: 'accept' | 'reject'): void
  /** Scrolls the document to the suggestion and selects it. */
  reveal(id: string): void
}

export interface ReviewList {
  element: HTMLElement
  render(suggestions: PendingSuggestion[]): void
  /** How many are pending, for the button's badge. */
  count(): number
}

/** One run of unchanged words beside the change, quiet like body text. */
function contextSpan(text: string): HTMLSpanElement {
  const element = document.createElement('span')
  element.className = 'we-review-context'
  element.textContent = text
  return element
}

/**
 * The text just before and after this suggestion, read from the page itself.
 *
 * The suggestion carries document positions, but this module is handed only the
 * list of suggestions — the editor keeps its document to itself. The rendered
 * marks carry the id (`data-suggestion`), so the words around them can be read
 * from the same DOM the reader is looking at, without a second copy of the text
 * and without touching the editor's own modules.
 */
function contextAround(id: string): { before: string; after: string } {
  // The DOM-free tests build the list with a small document stub; without a
  // page to read from, the card keeps its bare fragments.
  if (typeof document.querySelector !== 'function') return { before: '', after: '' }
  const host = document.querySelector('.we-prose')
  if (!host) return { before: '', after: '' }
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(id)
      : id.replace(/["\\]/g, '\\$&')
  const wanted = new Set(
    [...host.querySelectorAll<HTMLElement>(`[data-suggestion="${escaped}"]`)]
  )
  const first = wanted.values().next().value as HTMLElement | undefined
  const block = first?.closest('p, li, h1, h2, h3, h4, h5, h6, figcaption, td, th') ?? host
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  let full = ''
  let start = -1
  let end = -1
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue ?? ''
    const owner = node.parentElement?.closest('[data-suggestion]')
    if (owner && wanted.has(owner as HTMLElement)) {
      if (start < 0) start = full.length
      end = full.length + value.length
    }
    full += value
  }
  if (start < 0) return { before: '', after: '' }
  const before = full.slice(Math.max(0, start - 10), start).replace(/\s+/g, ' ')
  const after = full.slice(end, end + 10).replace(/\s+/g, ' ')
  return {
    before: `${start > 10 ? '…' : ''}${before}`,
    after: `${after}${end + 10 < full.length ? '…' : ''}`
  }
}

export function createReviewList(handlers: ReviewHandlers): ReviewList {
  const root = document.createElement('div')
  root.className = 'we-review'

  const head = document.createElement('div')
  head.className = 'we-review-head'
  const count = document.createElement('span')
  count.className = 'we-review-count'
  const allAccept = action('全部接受')
  allAccept.classList.add('is-accept')
  allAccept.addEventListener('click', () => handlers.resolveAll('accept'))
  const allReject = action('全部拒绝')
  allReject.classList.add('is-reject')
  allReject.addEventListener('click', () => handlers.resolveAll('reject'))
  head.append(count, allAccept, allReject)

  const list = document.createElement('div')
  list.className = 'we-review-list'

  root.append(head, list)

  let pending = 0

  function action(label: string): HTMLButtonElement {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'we-review-action'
    element.textContent = label
    return element
  }

  const review: ReviewList = {
    element: root,
    count: () => pending,
    render(suggestions) {
      pending = suggestions.length
      root.classList.toggle('is-empty', pending === 0)
      count.textContent = `${pending} 条建议`
      list.replaceChildren()
      for (const suggestion of suggestions) list.append(card(suggestion))
    }
  }

  function card(suggestion: PendingSuggestion): HTMLElement {
    const element = document.createElement('div')
    element.className = 'we-review-card'
    element.dataset.id = suggestion.id

    const body = document.createElement('button')
    body.type = 'button'
    body.className = 'we-review-text'
    body.title = '定位'
    // The words around the change, so a card that reads "新改进" or "," still
    // says which sentence it is about. Ten characters each side is enough to
    // recognise a clause and short enough for the menu's width.
    const context = contextAround(suggestion.id)
    if (context.before) body.append(contextSpan(context.before))
    // Deleted first: the reader sees what goes, then what replaces it.
    if (suggestion.deleted) {
      const removed = document.createElement('span')
      removed.className = 'we-review-removed'
      removed.textContent = suggestion.deleted
      body.append(removed)
    }
    if (suggestion.inserted) {
      const added = document.createElement('span')
      added.className = 'we-review-added'
      added.textContent = suggestion.inserted
      body.append(added)
    }
    if (context.after) body.append(contextSpan(context.after))
    body.addEventListener('click', () => handlers.reveal(suggestion.id))

    // The same two words the small popover over the text uses; a card is wider,
    // so it can carry them instead of the two glyphs.
    const accept = action('接受')
    accept.classList.add('is-accept')
    accept.addEventListener('click', () => handlers.resolve(suggestion.id, 'accept'))
    const reject = action('拒绝')
    reject.classList.add('is-reject')
    reject.addEventListener('click', () => handlers.resolve(suggestion.id, 'reject'))

    const actions = document.createElement('div')
    actions.className = 'we-review-actions'
    actions.append(accept, reject)

    element.append(body, actions)
    return element
  }

  return review
}
