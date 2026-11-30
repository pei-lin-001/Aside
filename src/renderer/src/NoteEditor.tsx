import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import {
  EditorSelection,
  EditorState,
  StateEffect,
  StateField,
  type Range
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  WidgetType,
  keymap,
  type DecorationSet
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
import { BlockWidget } from './NoteBlockWidget'
import { applyMark, markAt, type MarkColor, type MarkKind } from './noteMarks'
import { openNoteHref } from './noteLinks'
import { renderMath } from './mathRender'
import {
  computeLivePreview,
  toggleTask,
  type LivePreview,
  type PreviewCell,
  type PreviewMath,
  type PreviewTable,
  type PreviewWidget,
  type TextRange
} from './noteLivePreview'

/** A no-op transaction that rebuilds preview decorations after an IME ends. */
const refreshPreview = StateEffect.define<null>()
/** Whether the editor holds the caret: one without focus reads as a page. */
const previewFocus = StateEffect.define<boolean>()
/** An IME composition is in flight; the preview waits for it to settle. */
const previewComposing = StateEffect.define<boolean>()
/** What the editor draws right now: only those ranges get a widget. */
const previewViewport = StateEffect.define<readonly TextRange[]>()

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

/**
 * Applies a mark to every selection range in one transaction, so one press is
 * one undo step. The ranges are edited back to front: an earlier edit would
 * otherwise move the offsets of the ones after it.
 */
function applyMarks(view: EditorView, kind: MarkKind, color: MarkColor): boolean {
  const text = view.state.doc.toString()
  const ranges = view.state.selection.ranges
  const placed = new Map<number, { from: number; to: number }>()
  let next = text
  const order = ranges.map((_, index) => index).sort((a, b) => ranges[b].from - ranges[a].from)
  for (const index of order) {
    const edit = applyMark(next, ranges[index], kind, color)
    next = edit.text
    placed.set(index, { from: edit.from, to: edit.to })
  }
  if (next === text) return false
  const main = placed.get(view.state.selection.mainIndex) ?? [...placed.values()][0]
  const change = changeBetween(text, next)
  view.dispatch({
    changes: change,
    selection: EditorSelection.single(main.from, main.to),
    scrollIntoView: true,
    userEvent: 'input'
  })
  return true
}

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

class InlineMathWidget extends WidgetType {
  constructor(readonly math: PreviewMath) {
    super()
  }

  eq(other: InlineMathWidget): boolean {
    return other.math.from === this.math.from && other.math.tex === this.math.tex
  }

  toDOM(view: EditorView): HTMLElement {
    const formula = document.createElement('span')
    formula.className = 'cm-note-math'
    fillMath(formula, this.math.tex, this.math.source, false)
    // Clicking a formula asks to edit it, so the widget becomes its source.
    formula.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
      placeCaret(view, this.math.from + 1)
    })
    return formula
  }
}

class DisplayMathWidget extends WidgetType {
  constructor(readonly math: PreviewMath) {
    super()
  }

  eq(other: DisplayMathWidget): boolean {
    return other.math.from === this.math.from && other.math.tex === this.math.tex
  }

  toDOM(view: EditorView): HTMLElement {
    const block = document.createElement('div')
    block.className = 'cm-note-math-block'
    fillMath(block, this.math.tex, this.math.source, true)
    block.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
      placeCaret(view, this.math.from + 2)
    })
    return block
  }
}

class TableWidget extends WidgetType {
  constructor(readonly table: PreviewTable) {
    super()
  }

  eq(other: TableWidget): boolean {
    // The source decides every cell, so an unchanged table keeps its DOM.
    return other.table.from === this.table.from && other.table.source === this.table.source
  }

  toDOM(view: EditorView): HTMLElement {
    const host = document.createElement('div')
    host.className = 'cm-note-table'
    const wrap = document.createElement('div')
    wrap.className = 'table-wrap'
    const table = document.createElement('table')
    const head = document.createElement('thead')
    head.append(this.row(view, this.table.header, 'th'))
    table.append(head)
    if (this.table.rows.length > 0) {
      const body = document.createElement('tbody')
      for (const row of this.table.rows) body.append(this.row(view, row, 'td'))
      table.append(body)
    }
    wrap.append(table)
    host.append(wrap)
    return host
  }

  /** A row of cells with their formulas drawn; a click edits that cell's source. */
  private row(view: EditorView, cells: PreviewCell[], tag: 'th' | 'td'): HTMLElement {
    const row = document.createElement('tr')
    cells.forEach((cell, index) => {
      const node = document.createElement(tag)
      node.style.textAlign = this.table.align[index] ?? 'left'
      let at = 0
      for (const math of cell.math) {
        if (math.from > at) node.append(document.createTextNode(cell.text.slice(at, math.from)))
        const formula = document.createElement('span')
        formula.className = 'cm-note-math'
        fillMath(formula, math.tex, cell.text.slice(math.from, math.to), false)
        node.append(formula)
        at = math.to
      }
      if (at < cell.text.length) node.append(document.createTextNode(cell.text.slice(at)))
      node.addEventListener('mousedown', (event) => {
        event.preventDefault()
        event.stopPropagation()
        placeCaret(view, cell.from)
      })
      row.append(node)
    })
    return row
  }
}

/** Puts the caret into the source a widget stands for, and takes the keyboard. */
function placeCaret(view: EditorView, at: number): void {
  view.dispatch({
    selection: EditorSelection.cursor(Math.min(Math.max(at, 0), view.state.doc.length)),
    scrollIntoView: true,
    userEvent: 'select.pointer'
  })
  view.focus()
}

/**
 * KaTeX reports a formula it cannot parse as markup rather than by throwing
 * (`throwOnError: false`). Such a formula is shown as the source it came from,
 * in the error ink; the same options as the answer's formulas are used.
 */
function fillMath(host: HTMLElement, tex: string, source: string, display: boolean): void {
  const html = renderMath(tex, display)
  if (html.includes('class="katex-error"')) {
    host.classList.add('cm-note-math-error')
    host.textContent = source
    return
  }
  host.innerHTML = html
}

/** Only the ranges the editor draws get a widget; the rest stay source. */
const onScreen = (range: TextRange, viewport: readonly TextRange[]): boolean =>
  viewport.length === 0 ||
  viewport.some((visible) => range.from <= visible.to && visible.from <= range.to)

function decorationsFor(preview: LivePreview, viewport: readonly TextRange[]): DecorationSet {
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
  for (const math of preview.math) {
    if (math.active || !onScreen(math, viewport)) continue
    // A display formula that owns whole lines is drawn by the answer's
    // renderer along with the fences and tables; only one of the two may
    // claim it.
    if (math.kind === 'display' && preview.blocks.some((block) => block.from === math.from))
      continue
    ranges.push(
      math.kind === 'inline'
        ? Decoration.replace({ widget: new InlineMathWidget(math) }).range(math.from, math.to)
        : Decoration.replace({
            widget: new DisplayMathWidget(math),
            block: true
          }).range(math.from, math.to)
    )
  }
  for (const table of preview.tables) {
    if (table.active || !onScreen(table, viewport)) continue
    if (preview.blocks.some((block) => block.from === table.from)) continue
    ranges.push(
      Decoration.replace({ widget: new TableWidget(table), block: true }).range(
        table.from,
        table.to
      )
    )
  }
  // The blocks: one React document each, mounted over the block's lines. An
  // inline paragraph is one too — a tone, a chip and an inline drawing are the
  // answer renderer's, not a markdown mark.
  for (const block of [...preview.blocks, ...preview.inline]) {
    if (!onScreen(block, viewport)) continue
    ranges.push(
      Decoration.replace({
        widget: new BlockWidget(block, `note-${block.kind}-${block.from}`),
        block: true
      }).range(block.from, block.to)
    )
  }

  return Decoration.set(ranges, true)
}

/** What the editor draws: the offsets a block widget is built for. */
const visibleRanges = (view: EditorView): TextRange[] =>
  view.visibleRanges.map((range) => ({ from: range.from, to: range.to }))

const sameRanges = (a: readonly TextRange[], b: readonly TextRange[]): boolean =>
  a.length === b.length &&
  a.every((range, index) => range.from === b[index].from && range.to === b[index].to)

interface PreviewField {
  preview: LivePreview
  focused: boolean
  composing: boolean
  viewport: readonly TextRange[]
  decorations: DecorationSet
}

function buildPreview(state: EditorState, focused: boolean): LivePreview {
  return computeLivePreview(
    state.doc.toString(),
    // An unfocused editor has no visible caret; opening a note reads as the
    // rendered page until the reader clicks into it.
    focused
      ? state.selection.ranges.map((range) => ({ from: range.from, to: range.to }))
      : []
  )
}

/**
 * The preview lives in a state field, not a view plugin: a table or a display
 * formula is a block widget, and CodeMirror only accepts those from a field. It
 * also means the whole markdown is parsed once per transaction, and the field
 * can keep the previous decorations while an IME composition is in flight.
 */
const previewField = StateField.define<PreviewField>({
  create(state) {
    const preview = buildPreview(state, false)
    return {
      preview,
      focused: false,
      composing: false,
      viewport: [],
      decorations: decorationsFor(preview, [])
    }
  },
  update(value, transaction) {
    let focused = value.focused
    let composing = value.composing
    let viewport = value.viewport
    let viewportChanged = false
    let refresh = false
    for (const effect of transaction.effects) {
      if (effect.is(previewFocus)) focused = effect.value
      else if (effect.is(previewComposing)) composing = effect.value
      else if (effect.is(previewViewport)) {
        viewport = effect.value
        viewportChanged = true
      } else if (effect.is(refreshPreview)) refresh = true
    }
    if (transaction.docChanged)
      viewport = viewport.map((range) => ({
        from: transaction.changes.mapPos(range.from, 1),
        to: transaction.changes.mapPos(range.to, -1)
      }))
    if (composing && !refresh) {
      // A composition changes the document several times before the text
      // settles; rebuilding around it would move the words under the IME. The
      // `compositionend` handler refreshes the preview once.
      if (!transaction.docChanged)
        return { ...value, focused, composing, viewport }
      return {
        ...value,
        focused,
        composing,
        viewport,
        decorations: value.decorations.map(transaction.changes)
      }
    }
    const previewChanged =
      transaction.docChanged ||
      transaction.selection !== undefined ||
      refresh ||
      focused !== value.focused
    const preview = previewChanged ? buildPreview(transaction.state, focused) : value.preview
    if (!previewChanged && !viewportChanged)
      return { ...value, focused, composing, viewport }
    return {
      preview,
      focused,
      composing,
      viewport,
      decorations: decorationsFor(preview, viewport)
    }
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations)
})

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
  /** Applies or lifts a highlighter/ink mark on the current selection. */
  mark(kind: MarkKind, color: MarkColor): void
  /** The kind and colour under the caret, for the format bar's pressed states. */
  markHere(): { kind: MarkKind; color: MarkColor } | null
  /** Where the selection is now, in the note's source and on screen. */
  selection(): {
    from: number
    to: number
    empty: boolean
    /** The selection's end box, in viewport coordinates. */
    box: { left: number; top: number; bottom: number } | null
    /** The first and last selected line box: what the format bar keeps clear of. */
    top: number | null
    bottom: number | null
  } | null
}

interface NoteEditorProps {
  noteId: string
  text: string
  /** The remembered caret, or null for `0` (a note opened but not typed in). */
  initialCaret: number | null
  /** Set when a new note or a carried-in quote should take the keyboard. */
  focusAt: number | null
  /** The reader's last highlighter colour; ⌘⇧H uses it. */
  highlight: MarkColor
  onText: (text: string) => void
  onCaret: (offset: number) => void
  onBlur: () => void
  onFocused: () => void
  /** The selection moved or the document changed: the bar re-reads it. */
  onSelection?: () => void
  /** ⌘⇧H: one mark, from inside the editor's own keymap. */
  onHighlight?: () => void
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
  highlight = 'yellow',
  onSelection,
  onHighlight,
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
  const onSelectionRef = useRef(onSelection)
  const onHighlightRef = useRef(onHighlight)
  const highlightRef = useRef(highlight)

  textRef.current = text
  initialCaretRef.current = initialCaret
  onTextRef.current = onText
  onCaretRef.current = onCaret
  onBlurRef.current = onBlur
  onFocusedRef.current = onFocused
  onSelectionRef.current = onSelection
  onHighlightRef.current = onHighlight
  highlightRef.current = highlight

  const stateFor = (value: string, caret: number | null): EditorState => {
    const at = Math.min(Math.max(caret ?? 0, 0), value.length)
    return EditorState.create({
      doc: value,
      selection: EditorSelection.cursor(at),
      extensions: [
        markdown({ base: markdownLanguage, addKeymap: false, completeHTMLTags: false }),
        history(),
        keymap.of([
          // ⌘⇧H 马克笔: the reader's last highlighter colour.
          {
            key: 'Mod-Shift-h',
            run: (view) => {
              const request = onHighlightRef.current
              if (request) {
                request()
                return true
              }
              return applyMarks(view, 'highlight', highlightRef.current as MarkColor)
            }
          },
          ...editorKeys
        ]),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          'aria-label': '笔记正文',
          spellcheck: 'false'
        }),
        editorTheme,
        previewField,
        EditorView.domEventHandlers({
          focus: (_event, view) => {
            view.dispatch({ effects: previewFocus.of(true) })
            return false
          },
          blur: (_event, view) => {
            onBlurRef.current()
            queueMicrotask(() => {
              if (view.dom.isConnected)
                view.dispatch({ effects: previewFocus.of(false) })
            })
            return false
          },
          mousedown: (event) => {
            if (event.button !== 0) return false
            const target = event.target
            if (!(target instanceof HTMLElement)) return false
            const link = target.closest<HTMLElement>('[data-href]')
            const href = link?.dataset.href
            if (!href) return false
            // noteAppend：worker main — a note's link back to an answer stays in
            // the window, so a plain click follows it. Every other address
            // leaves for the system browser, which a modifier asks for.
            if (openNoteHref(href)) {
              event.preventDefault()
              return true
            }
            if (!(event.metaKey || event.ctrlKey)) return false
            event.preventDefault()
            window.api.openLink(href)
            return true
          },
          compositionstart: (_event, view) => {
            // The preview maps its ranges through the composition instead of
            // reparsing them, so the text under the IME stays where it is.
            view.dispatch({ effects: previewComposing.of(true) })
            return false
          },
          compositionend: (_event, view) => {
            // A composition that ends without another document change still
            // deserves the settled decorations.
            queueMicrotask(() => {
              if (view.dom.isConnected)
                view.dispatch({
                  effects: [previewComposing.of(false), refreshPreview.of(null)]
                })
            })
            return false
          }
        }),
        EditorView.updateListener.of((update) => {
          const field = update.state.field(previewField)
          if (field.composing && !update.view.compositionStarted) {
            // A lost compositionend would otherwise leave the preview frozen;
            // CodeMirror knows the composition is over even when we missed it.
            update.view.dispatch({
              effects: [previewComposing.of(false), refreshPreview.of(null)]
            })
            return
          }
          // Scrolling and resizing move what is drawn; the block widgets follow
          // it in a second transaction rather than being built for the whole
          // note at once.
          const ranges = visibleRanges(update.view)
          if (sameRanges(ranges, field.viewport)) return
          update.view.dispatch({ effects: previewViewport.of(ranges) })
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onTextRef.current(update.state.doc.toString())
          if (update.selectionSet) {
            const head = update.state.selection.main.head
            caretRef.current = head
            onCaretRef.current(head)
          }
          // The format bar follows the selection and the words under it.
          if (update.selectionSet || update.docChanged) onSelectionRef.current?.()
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
    // The state is made without a view: focus decides whether the caret's
    // line shows its source, and the viewport decides which widgets exist.
    view.dispatch({
      effects: [previewFocus.of(view.hasFocus), previewViewport.of(visibleRanges(view))]
    })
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
    view.dispatch({
      effects: [previewFocus.of(view.hasFocus), previewViewport.of(visibleRanges(view))]
    })
  }, [noteId])

  // noteAppend：worker main — the body can also change from outside the view
  // (「存入笔记」 appends to the note that is open). The change is applied as the
  // smallest edit and the selection is mapped through it, so the caret stays on
  // the word the reader was typing and the scroller does not jump.
  useEffect(() => {
    if (idRef.current !== noteId) return
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (text === current) return
    const change = changeBetween(current, text)
    if (change.from === change.to && !change.insert) return
    const transaction = view.state.update({ changes: change, userEvent: 'input' })
    view.dispatch({ ...transaction, selection: view.state.selection.map(transaction.changes) })
  }, [text, noteId])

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
      },
      mark: (kind, color) => {
        const view = viewRef.current
        if (view) applyMarks(view, kind, color)
      },
      markHere: () => {
        const view = viewRef.current
        if (!view) return null
        const hit = markAt(view.state.doc.toString(), view.state.selection.main)
        return hit ? { kind: hit.kind, color: hit.color } : null
      },
      selection: () => {
        const view = viewRef.current
        if (!view) return null
        const range = view.state.selection.main
        // `coordsAtPos` knows a line even while the caret itself is not drawn:
        // CodeMirror hides the cursor as soon as a selection exists.
        const box = range.empty ? null : view.coordsAtPos(range.to)
        const start = range.empty ? null : view.coordsAtPos(range.from)
        const end = box
        return {
          from: range.from,
          to: range.to,
          empty: range.empty,
          box: box ? { left: box.left, top: box.top, bottom: box.bottom } : null,
          top: start && end ? Math.min(start.top, end.top) : null,
          bottom: start && end ? Math.max(start.bottom, end.bottom) : null
        }
      }
    }
    return () => {
      editorRef.current = null
    }
  }, [editorRef])

  return <div className="note-editor" ref={hostRef} />
}
