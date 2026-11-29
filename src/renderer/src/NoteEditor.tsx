import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { EditorSelection, EditorState, StateEffect, type Range } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab
} from '@codemirror/commands'
import {
  deleteMarkupBackward,
  insertNewlineContinueMarkupCommand,
  markdown,
  markdownLanguage
} from '@codemirror/lang-markdown'
import { insertQuote as quoteAt } from '../../shared/notes'
import {
  computeLivePreview,
  toggleTask,
  type LivePreview,
  type PreviewWidget
} from './noteLivePreview'

/** A no-op transaction that rebuilds preview decorations after an IME ends. */
const refreshPreview = StateEffect.define<null>()

const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false })

const wrap = (mark: string) => (view: EditorView): boolean => {
  const changes = view.state.changeByRange((range) => {
    if (range.empty) {
      return {
        changes: { from: range.from, insert: `${mark}${mark}` },
        range: EditorSelection.cursor(range.from + mark.length)
      }
    }
    return {
      changes: [
        { from: range.from, insert: mark },
        { from: range.to, insert: mark }
      ],
      range: EditorSelection.range(range.from + mark.length, range.to + mark.length)
    }
  })
  view.dispatch(view.state.update(changes, { scrollIntoView: true, userEvent: 'input' }))
  return true
}

const bold = wrap('**')
const italic = wrap('*')

/** The browser defaults that would otherwise take ⌘I and Escape away from us. */
const browserKeys = defaultKeymap.filter(
  (binding) => binding.key !== 'Mod-i' && binding.key !== 'Escape'
)

const editorKeys = [
  { key: 'Mod-b', run: bold },
  { key: 'Mod-i', run: italic },
  { key: 'Enter', run: continueMarkup },
  { key: 'Backspace', run: deleteMarkupBackward },
  indentWithTab,
  ...browserKeys,
  ...historyKeymap
]

const editorTheme = EditorView.theme({
  '&': {
    color: 'var(--ink)',
    backgroundColor: 'transparent'
  },
  '.cm-content': {
    padding: '0',
    caretColor: 'var(--ink)',
    fontFamily: 'var(--read)',
    fontSize: 'var(--fs-read)',
    lineHeight: 'var(--reader-leading)'
  },
  '.cm-line': {
    padding: '0'
  },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: 'inherit'
  },
  '&.cm-focused': {
    outline: 'none'
  },
  '.cm-gutters': {
    display: 'none'
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--ink)'
  },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, & .cm-content ::selection': {
    backgroundColor: 'var(--accent-wash)'
  }
})

class MarkerWidget extends WidgetType {
  constructor(
    readonly kind: 'bullet' | 'ordered',
    readonly text: string
  ) {
    super()
  }

  eq(other: MarkerWidget): boolean {
    return this.kind === other.kind && this.text === other.text
  }

  toDOM(): HTMLElement {
    const marker = document.createElement('span')
    marker.className = `cm-note-marker cm-note-${this.kind}`
    marker.setAttribute('aria-hidden', 'true')
    marker.textContent = this.text
    return marker
  }

  // A bullet is still text: clicking it should put the caret on its line.
  ignoreEvent(): boolean {
    return false
  }
}

class TaskWidget extends WidgetType {
  constructor(
    readonly markerFrom: number,
    readonly markerTo: number,
    readonly checked: boolean
  ) {
    super()
  }

  eq(other: TaskWidget): boolean {
    return (
      this.markerFrom === other.markerFrom &&
      this.markerTo === other.markerTo &&
      this.checked === other.checked
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const label = document.createElement('span')
    label.className = 'cm-note-check'
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'cm-note-checkbox'
    box.checked = this.checked
    box.setAttribute('aria-label', '待办')
    // Keep the caret where it was; the checkbox is an action, not a cursor stop.
    box.addEventListener('mousedown', (event) => event.preventDefault())
    box.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      const change = toggleTask(view.state.doc.toString(), this.markerFrom, this.markerTo)
      if (!change) return
      view.dispatch({ changes: change, userEvent: 'input' })
    })
    label.append(box)
    return label
  }
}

function decorationsFor(view: EditorView): DecorationSet {
  const text = view.state.doc.toString()
  const preview: LivePreview = computeLivePreview(
    text,
    // An unfocused editor has no visible caret; opening a note reads as the
    // rendered page until the reader clicks into it.
    view.hasFocus
      ? view.state.selection.ranges.map((range) => ({ from: range.from, to: range.to }))
      : []
  )
  const ranges: Range<Decoration>[] = []

  for (const range of preview.hidden)
    if (range.to > range.from) ranges.push(Decoration.replace({}).range(range.from, range.to))
  for (const range of preview.dimmed)
    ranges.push(Decoration.mark({ class: 'cm-note-mark' }).range(range.from, range.to))
  for (const mark of preview.marks)
    ranges.push(Decoration.mark({ class: mark.className }).range(mark.from, mark.to))
  for (const line of preview.lines)
    ranges.push(Decoration.line({ class: line.className }).range(line.from))
  for (const widget of preview.widgets) {
    const replacement: PreviewWidget = widget
    if (replacement.kind === 'task')
      ranges.push(
        Decoration.replace({
          widget: new TaskWidget(
            replacement.markerFrom ?? replacement.from,
            replacement.markerTo ?? replacement.from,
            Boolean(replacement.checked)
          )
        }).range(replacement.from, replacement.to)
      )
    else
      ranges.push(
        Decoration.replace({
          widget: new MarkerWidget(replacement.kind, replacement.text)
        }).range(replacement.from, replacement.to)
      )
  }
  for (const link of preview.links)
    ranges.push(
      Decoration.mark({
        class: 'cm-note-link',
        attributes: { 'data-href': link.href }
      }).range(link.from, link.to)
    )

  return Decoration.set(ranges, true)
}

const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = decorationsFor(view)
    }

    update(update: ViewUpdate) {
      const refresh = update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(refreshPreview))
      )
      if (update.docChanged || update.selectionSet) {
        if (update.view.composing) {
          // IME composition changes the document several times before the
          // final text settles. Mapping the old marks keeps the caret and the
          // visible text still; compositionend rebuilds them once.
          this.decorations = this.decorations.map(update.changes)
          return
        }
        this.decorations = decorationsFor(update.view)
      } else if (refresh && !update.view.composing) {
        this.decorations = decorationsFor(update.view)
      }
    }
  },
  { decorations: (value) => value.decorations }
)

/** The small, exact change that turns `before` into `after`. */
function changeBetween(
  before: string,
  after: string
): { from: number; to: number; insert: string } {
  let from = 0
  const shared = Math.min(before.length, after.length)
  while (from < shared && before[from] === after[from]) from++
  let beforeTo = before.length
  let afterTo = after.length
  while (
    beforeTo > from &&
    afterTo > from &&
    before[beforeTo - 1] === after[afterTo - 1]
  ) {
    beforeTo--
    afterTo--
  }
  return { from, to: beforeTo, insert: after.slice(from, afterTo) }
}

export interface NoteEditorHandle {
  focus(): void
  /** Inserts a carried-in quote through the view's own transaction. */
  insertQuote(passage: string): ReturnType<typeof quoteAt> | null
}

interface NoteEditorProps {
  noteId: string
  text: string
  /** The remembered caret, or null for `0` (a note opened but not typed in). */
  initialCaret: number | null
  /** Set when a new note or a carried-in quote should take the keyboard. */
  focusAt: number | null
  onText: (text: string) => void
  onCaret: (offset: number) => void
  onBlur: () => void
  onFocused: () => void
  editorRef: RefObject<NoteEditorHandle | null>
}

/**
 * The note's markdown surface: one live document, never a separate preview.
 * The view is made once and kept; only a note switch replaces its state, and
 * an external quote is the one other change that arrives as a transaction.
 */
export function NoteEditor({
  noteId,
  text,
  initialCaret,
  focusAt,
  onText,
  onCaret,
  onBlur,
  onFocused,
  editorRef
}: NoteEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const idRef = useRef(noteId)
  const textRef = useRef(text)
  const caretRef = useRef<number | null>(initialCaret)
  const initialCaretRef = useRef(initialCaret)
  const onTextRef = useRef(onText)
  const onCaretRef = useRef(onCaret)
  const onBlurRef = useRef(onBlur)
  const onFocusedRef = useRef(onFocused)

  textRef.current = text
  initialCaretRef.current = initialCaret
  onTextRef.current = onText
  onCaretRef.current = onCaret
  onBlurRef.current = onBlur
  onFocusedRef.current = onFocused

  const stateFor = (value: string, caret: number | null): EditorState => {
    const at = Math.min(Math.max(caret ?? 0, 0), value.length)
    return EditorState.create({
      doc: value,
      selection: EditorSelection.cursor(at),
      extensions: [
        markdown({ base: markdownLanguage, addKeymap: false, completeHTMLTags: false }),
        history(),
        keymap.of(editorKeys),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          'aria-label': '笔记正文',
          spellcheck: 'false'
        }),
        editorTheme,
        livePreview,
        EditorView.domEventHandlers({
          focus: (_event, view) => {
            view.dispatch({ effects: refreshPreview.of(null) })
            return false
          },
          blur: (_event, view) => {
            onBlurRef.current()
            queueMicrotask(() => {
              if (view.dom.isConnected)
                view.dispatch({ effects: refreshPreview.of(null) })
            })
            return false
          },
          mousedown: (event) => {
            if (!(event.metaKey || event.ctrlKey) || event.button !== 0) return false
            const target = event.target
            if (!(target instanceof HTMLElement)) return false
            const link = target.closest<HTMLElement>('[data-href]')
            const href = link?.dataset.href
            if (!href) return false
            event.preventDefault()
            window.api.openLink(href)
            return true
          },
          compositionend: (_event, view) => {
            // A composition that ends without another document change still
            // deserves the settled decorations.
            queueMicrotask(() => {
              if (view.dom.isConnected)
                view.dispatch({ effects: refreshPreview.of(null) })
            })
            return false
          }
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onTextRef.current(update.state.doc.toString())
          if (update.selectionSet) {
            const head = update.state.selection.main.head
            caretRef.current = head
            onCaretRef.current(head)
          }
        })
      ]
    })
  }

  // One view for the card's whole life. Rebuilding it on each keystroke would
  // lose the composition state, the selection and the undo history.
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = new EditorView({
      state: stateFor(textRef.current, caretRef.current),
      parent: host
    })
    viewRef.current = view
    // Reader fonts can arrive after the first layout; a second measure keeps
    // the caret and selection boxes on the lines once the face has settled.
    void document.fonts?.ready.then(() => {
      if (viewRef.current === view) view.requestMeasure()
    })
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // The state is deliberately built from the first note only; later notes
    // replace it below without replacing the view.
  }, [])

  // A different note gets a fresh state: its own undo history must not be able
  // to carry the previous note's words back.
  useEffect(() => {
    if (idRef.current === noteId) return
    idRef.current = noteId
    const view = viewRef.current
    if (!view) return
    caretRef.current = initialCaretRef.current
    view.setState(stateFor(textRef.current, caretRef.current))
  }, [noteId])

  useEffect(() => {
    if (focusAt === null) return
    const view = viewRef.current
    if (!view) return
    const at = Math.min(Math.max(focusAt, 0), view.state.doc.length)
    view.dispatch({
      selection: EditorSelection.cursor(at),
      effects: EditorView.scrollIntoView(at, { y: 'nearest' })
    })
    view.focus()
    onFocusedRef.current()
  }, [focusAt, noteId])

  useLayoutEffect(() => {
    editorRef.current = {
      focus: () => {
        viewRef.current?.focus()
      },
      insertQuote: (passage: string) => {
        const view = viewRef.current
        if (!view) return null
        const current = view.state.doc.toString()
        const caret = view.hasFocus
          ? view.state.selection.main.head
          : (caretRef.current ?? current.length)
        const inserted = quoteAt(current, passage, caret)
        if (inserted.text === current) return inserted
        view.dispatch({
          changes: changeBetween(current, inserted.text),
          selection: EditorSelection.cursor(inserted.caret),
          effects: EditorView.scrollIntoView(inserted.caret, { y: 'nearest' }),
          userEvent: 'input'
        })
        caretRef.current = inserted.caret
        view.focus()
        return inserted
      }
    }
    return () => {
      editorRef.current = null
    }
  }, [editorRef])

  return <div className="note-editor" ref={hostRef} />
}
