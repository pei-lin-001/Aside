import { createRoot, type Root } from 'react-dom/client'
import { EditorView, WidgetType } from '@codemirror/view'
import { EditorSelection } from '@codemirror/state'
import { MarkdownView } from './Markdown'
import type { PreviewBlock } from './noteLivePreview'

/**
 * A block of a note drawn by the answer's own renderer.
 *
 * The note stays one markdown document, but a fence, a table or a display
 * formula is not something CodeMirror can typeset. This widget mounts one
 * React root over the block's lines and hands it the block's source: the same
 * `MarkdownView` an answer uses, so figures, widgets, highlighted code, tables
 * and formulas look the way they look in the conversation. Moving the caret
 * onto the block shows its source again — the block is simply not drawn then.
 */

/**
 * The note's stored marks as classes the prose pass keeps.
 *
 * A note writes `<mark data-c="yellow">`, which is portable HTML for anywhere
 * else. Inside the answer renderer `data-*` is stripped from model-written
 * markup (the security boundary), and a class is the one hook prose keeps, so
 * the block's source is translated to `note-hl-*` / `note-fg-*` on the way in.
 * The stored note is untouched.
 */
function proseMarks(source: string): string {
  return source
    .replace(/<mark\s+data-c="([a-z]+)"\s*>/gi, (_hit, color: string) =>
      `<mark class="note-hl-${color}">`
    )
    .replace(/<span\s+data-c="([a-z]+)"\s*>/gi, (_hit, color: string) =>
      `<span class="note-fg-${color}">`
    )
    .replace(/==([^=\n]+)==/g, '<mark class="note-hl-yellow">$1</mark>')
}

/** What a click on the block's plain text means: edit the block. */
function editBlock(view: EditorView, at: number): void {
  view.dispatch({
    selection: EditorSelection.cursor(Math.min(Math.max(at, 0), view.state.doc.length)),
    scrollIntoView: true,
    userEvent: 'select.pointer'
  })
  view.focus()
}

/** Targets that keep their own action: a link, a control, a running figure. */
const OWNS_PRESS =
  'a, button, input, select, textarea, label, summary, iframe, audio, video, [data-var], [data-fig], canvas, .katex'

export class BlockWidget extends WidgetType {
  private root: Root | null = null
  private observer: ResizeObserver | null = null

  constructor(
    readonly block: PreviewBlock,
    readonly scope: string
  ) {
    super()
  }

  eq(other: BlockWidget): boolean {
    // The source decides everything inside; an unchanged block keeps its DOM,
    // which is what lets a running widget (a slider, a canvas) keep its state
    // while the reader types elsewhere in the note.
    return (
      other.block.from === this.block.from &&
      other.block.source === this.block.source &&
      other.block.kind === this.block.kind
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const host = document.createElement('div')
    host.className = `cm-note-block is-${this.block.kind}`
    const mount = document.createElement('div')
    host.append(mount)
    this.root = createRoot(mount)
    this.root.render(<MarkdownView content={proseMarks(this.block.source)} scope={this.scope} />)
    // React paints after `toDOM` returns, and a formula, a table or a figure
    // settles a frame or two later still. CodeMirror measured an empty box on
    // insertion, so every size the block takes has to be reported back or the
    // lines around it keep the height it had when it was empty.
    this.observer = new ResizeObserver(() => view.requestMeasure())
    this.observer.observe(host)
    host.addEventListener('mousedown', (event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest(OWNS_PRESS)) return
      event.preventDefault()
      event.stopPropagation()
      editBlock(view, this.block.from + 1)
    })
    return host
  }

  destroy(): void {
    this.observer?.disconnect()
    this.observer = null
    const root = this.root
    this.root = null
    // Unmount after the DOM is gone: a widget that is being removed must not
    // render into a detached node.
    if (root) queueMicrotask(() => root.unmount())
  }
}
