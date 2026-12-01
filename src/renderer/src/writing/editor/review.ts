/**
 * The review surface: one card per pending suggestion, with accept and reject.
 *
 * It floats over the sheet's lower right rather than taking a column of its own,
 * because the writing view already lives in a narrow middle pane — a permanent
 * second column would squeeze the page for the 90% of the time there is nothing
 * to review. It appears only while something is pending.
 *
 * Cards show the two halves of a suggestion as text, not as an explanation:
 * struck-through what would go, marked what would come. The header carries the
 * count and the two bulk actions.
 */
import type { PendingSuggestion } from './commands.ts'

export interface ReviewHandlers {
  resolve(id: string, decision: 'accept' | 'reject'): void
  resolveAll(decision: 'accept' | 'reject'): void
  /** Scrolls the document to the suggestion. */
  reveal(id: string): void
}

export interface ReviewPanel {
  element: HTMLElement
  render(suggestions: PendingSuggestion[]): void
}

export function createReviewPanel(handlers: ReviewHandlers): ReviewPanel {
  const root = document.createElement('div')
  root.className = 'we-review'

  const head = document.createElement('div')
  head.className = 'we-review-head'
  const count = document.createElement('span')
  count.className = 'we-review-count'
  const allAccept = action('接受全部')
  const allReject = action('拒绝全部')
  allAccept.addEventListener('click', () => handlers.resolveAll('accept'))
  allReject.addEventListener('click', () => handlers.resolveAll('reject'))
  head.append(count, allAccept, allReject)

  const list = document.createElement('div')
  list.className = 'we-review-list'

  root.append(head, list)

  function action(label: string): HTMLButtonElement {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'we-review-action'
    element.textContent = label
    return element
  }

  const panel: ReviewPanel = {
    element: root,
    render(suggestions) {
      root.classList.toggle('is-visible', suggestions.length > 0)
      count.textContent = `${suggestions.length} 条建议`
      list.replaceChildren()
      for (const suggestion of suggestions) {
        list.append(card(suggestion))
      }
    }
  }

  function card(suggestion: PendingSuggestion): HTMLElement {
    const element = document.createElement('div')
    element.className = 'we-review-card'

    const body = document.createElement('button')
    body.type = 'button'
    body.className = 'we-review-text'
    body.title = '定位'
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

  return panel
}
