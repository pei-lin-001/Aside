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
