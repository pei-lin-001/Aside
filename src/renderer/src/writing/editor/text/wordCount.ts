/**
 * The word count in the editor's bottom-right corner.
 *
 * It is a status line, not a floating chip: a 24px strip under the scroll pane,
 * right-aligned with the sheet, so it never covers a line of prose. The number
 * is quiet — `--ink-3`, the smallest type rank — and reads `3,402 字`, or
 * `128 / 3,402 字` while text is selected, which is the pair Word and Pages
 * show.
 *
 * **Typing never pays for the count.** A keystroke only marks the number stale;
 * the walk over the whole document runs 300 ms after the hand stops, on a
 * fifty-page manuscript the difference between a free keystroke and a ~2 ms tax
 * on every one of them. A selection-only change is different: it keeps the last
 * total and counts just the range, which is cheap even on the longest selection.
 *
 * The rules are in `count.ts` (pure, tested); this file wires them to the view.
 */
import { Plugin } from 'prosemirror-state'
import type { EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

import type { ExtensionContext } from '../extensions.ts'
import { countRange, countWords } from './count.ts'

/**
 * How long the hand has to be still before the whole document is counted.
 *
 * The same pause as the pagination group's layout pass is too short here: the
 * count is not something the reader reads between two words. 300 ms is long
 * enough that a sentence typed at speed is counted once, short enough that the
 * number has settled before the eye gets there.
 */
export const WORD_COUNT_DELAY_MS = 300

/** Thousands, so a five-digit count is one glance instead of five digits. */
function format(number: number): string {
  return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export interface WordCount {
  element: HTMLElement
  attach(view: EditorView): void
  /** Called by the plugin on every editor update, with the state before it. */
  update(view: EditorView, previous: EditorState): void
  destroy(): void
}

export function createWordCount(ctx: ExtensionContext): WordCount {
  let view: EditorView | null = null
  let total = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const element = document.createElement('div')
  element.className = 'we-word-count'
  element.dataset.landmark = 'we-word-count'
  ctx.root.append(element)

  function render(): void {
    if (!view) return
    const { from, to, empty } = view.state.selection
    const text = empty
      ? `${format(total)} 字`
      : `${format(countRange(view.state.doc, from, to))} / ${format(total)} 字`
    if (element.textContent !== text) element.textContent = text
  }

  function measure(): void {
    if (!view) return
    total = countWords(view.state.doc)
    render()
  }

  function schedule(): void {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      measure()
    }, WORD_COUNT_DELAY_MS)
  }

  return {
    element,
    attach(editorView) {
      view = editorView
      // The initial count is not on a keystroke's path: it is the page opening.
      total = countWords(editorView.state.doc)
      render()
    },
    update(editorView, previous) {
      const documentChanged = editorView.state.doc !== previous.doc
      const selectionChanged = editorView.state.selection !== previous.selection
      if (!documentChanged && !selectionChanged) return
      if (documentChanged) {
        schedule()
        return
      }
      // Selection only: the total is still true, and counting the range reads
      // the words the reader chose, not the whole paper.
      render()
    },
    destroy() {
      if (timer) clearTimeout(timer)
      timer = null
      element.remove()
    }
  }
}

/** Wires the label to the view; it is created before the view exists. */
export function wordCountPlugin(count: WordCount): Plugin {
  return new Plugin({
    view(editorView) {
      count.attach(editorView)
      return {
        update(view, previous) {
          count.update(view, previous)
        }
      }
    }
  })
}
