/**
 * The writing editor: a paper sheet over the manuscript schema.
 *
 * `createWritingEditor` is the whole public face (see `api.ts`, which is frozen).
 * This file only assembles: it owns the ProseMirror view, the format bar above
 * the sheet, the review surface for suggestions, the formula panel and the
 * bibliography under the text. Everything worth testing lives in `commands.ts`,
 * `keymap.ts`, `recording.ts`, `composition.ts`, `decorations.ts` and
 * `bibliography.ts`, which the tests drive without a DOM.
 *
 * Two details the shell has to know, written here because this is where they
 * happen:
 *
 * - `onChange` fires once per *applied* transaction that changed the document,
 *   synchronously, with the whole manuscript. That includes the transactions the
 *   editor's own plugins append (the suggestion marks of a typed run, a heading
 *   id being assigned): the shell sees one call per user action, not one per
 *   keystroke, and the last one always describes the document it would get from
 *   `getManuscript()`. It does not fire for selection moves, nor for the state
 *   the editor was created with. The editor does not batch; the shell debounces.
 * - `destroy()` is synchronous and final. Nothing is pending at that point, so
 *   there is nothing to flush — but a `suggest()` in the same tick as
 *   `destroy()` is lost, so the shell should take the last `onChange` (or call
 *   `getManuscript()`) before tearing the editor down.
 */
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { dropCursor } from 'prosemirror-dropcursor'
import { gapCursor } from 'prosemirror-gapcursor'
import { history } from 'prosemirror-history'
import { tableEditing } from 'prosemirror-tables'

import { newId, manuscriptSchema as schema } from '../../../../shared/writing/schema/schema.ts'
import type { Manuscript } from '../../../../shared/writing/schema/json.ts'
import { kindLabel, numberDocument } from '../../../../shared/writing/schema/numbering.ts'
import { formatCitations } from '../../../../shared/writing/citations/index.ts'

import type { CreateWritingEditor, SelectionBox, WritingEditor, WritingEditorOptions } from './api.ts'
import type { SuggestionStep } from '../../../../shared/writing/rewrite/index.ts'
import { landSteps } from '../rewriteLanding.ts'
import './editor.css'
import { sheetStyle } from '../pageLayout.ts'
import {
  inTable,
  insertCitation,
  insertCrossRef,
  insertDisplayMath,
  insertFigure,
  insertFootnote,
  insertInlineMath,
  insertTable,
  isMarkActive,
  pendingSuggestions,
  resolveSuggestion,
  resolveSuggestions,
  setHeading,
  suggestReplacement,
  tableCommands,
  toggleBlockquote,
  toggleList,
  toggleMark,
  type PendingSuggestion,
  type SuggestionOptions,
  currentHeading,
  endingWithParagraph,
  hasToc,
  insertToc,
  setHeadingNumbered,
  manualNumberingPlugin,
  setTitle,
  titleNode,
  trailingParagraphPlugin
} from './commands.ts'
import { suggestionHistoryPlugin } from './history.ts'
import { base, manuscriptInputRules, manuscriptKeymap } from './keymap.ts'
import {
  decorationsKey,
  decorationsPlugin,
  footnoteNodeView,
  imageNodeView,
  headingIdsPlugin,
  mathNodeView,
  numberingOf,
  numberingPlugin,
  tocNodeView
} from './decorations.ts'
import { recordingKey, recordingPlugin } from './recording.ts'
import { beginComposition, compositionPlugin, finishComposition as finishCompositionTransaction } from './composition.ts'
import { createFormatBar, type BarAction, type TableAction } from './formatBar.ts'
import { createReviewList } from './review.ts'
import { createSuggestionBubble } from './suggestionBubble.ts'
import { buildBibliography, renderBibliography } from './bibliography.ts'
import { closeMathPanel, openMathPanel } from './mathPanel.ts'
import type { Rect } from './floating.ts'
import { measureImage } from './measureImage.ts'

export const createWritingEditor: CreateWritingEditor = (options: WritingEditorOptions): WritingEditor => {
  let references = options.manuscript.references
  let recording = false
  let destroyed = false
  const suggestion = (): SuggestionOptions => ({ author: '模型', time: new Date().toISOString() })

  // --- the sheet -----------------------------------------------------------
  const root = document.createElement('div')
  root.className = 'we'
  // The sheet's geometry comes from `pageLayout.ts`, the same numbers the
  // exporters print; the manuscript head above reads the same variables.
  for (const [name, value] of Object.entries(sheetStyle())) root.style.setProperty(name, value)

  const scroller = document.createElement('div')
  scroller.className = 'we-scroll'
  const sheet = document.createElement('div')
  sheet.className = 'we-sheet'
  const page = document.createElement('div')
  page.className = 'we-page'
  const docHost = document.createElement('div')
  docHost.className = 'we-doc'
  const bibHost = document.createElement('div')
  bibHost.className = 'we-bib'
  page.append(docHost, bibHost)
  sheet.append(page)
  scroller.append(sheet)

  const review = createReviewList({
    resolve: (id, decision) => {
      apply(resolveSuggestion(view.state, id, decision))
      view.focus()
    },
    resolveAll: (decision) => {
      // Settling all of them is one decision, so it is one undo step: the ids
      // are read once and resolved by a single transaction, instead of one
      // dispatch per suggestion.
      const ids = pendingSuggestions(view.state.doc).map((item) => item.id)
      if (!ids.length) return
      apply(resolveSuggestions(view.state, ids, decision))
      view.focus()
      refresh()
    },
    reveal: (id) => reveal(id)
  })

  root.append(scroller)
  options.mount.replaceChildren(root)

  const state = EditorState.create({
    // A page always ends where a caret can stand: a document whose last block
    // is a table (or a figure, or an equation) gets the empty paragraph every
    // word processor keeps there, so clicking below it works.
    doc: endingWithParagraph(options.manuscript.doc, schema),
    plugins: [
      // Input rules first: `# ` has to become a heading before Enter splits it.
      manuscriptInputRules(schema),
      manuscriptKeymap(schema, { isRecording: () => recording, suggestion }),
      base(),
      compositionPlugin(),
      dropCursor({ color: '#4d667f', width: 2 }),
      gapCursor(),
      tableEditing(),
      history(),
      // Seals a suggestion decision against the edit that follows it, so ⌘Z
      // returns to the pending state instead of taking both away together.
      suggestionHistoryPlugin(),
      numberingPlugin(),
      decorationsPlugin(() => references),
      headingIdsPlugin(),
      // A heading the author numbered by hand keeps its own number and no other.
      manualNumberingPlugin(),
      trailingParagraphPlugin(schema),
      recordingPlugin({ on: false, author: '模型', time: new Date().toISOString() })
    ]
  })

  // Set by the `toc` node view; called from `refresh()` so the list follows the
  // headings rather than the node.
  const tocRenders = new Set<() => void>()

  const view = new EditorView(docHost, {
    state,
    dispatchTransaction(transaction: Transaction) {
      if (destroyed) return
      view.updateState(view.state.apply(transaction))
      if (transaction.docChanged) options.onChange({ doc: view.state.doc, references })
      // Only what a keystroke can change is rebuilt for one: the bibliography
      // and the review list are documents of their own, and re-creating them on
      // every caret move is the largest avoidable cost of typing in a long
      // manuscript.
      refresh(transaction.docChanged)
    },
    attributes: { class: 'we-prose', spellcheck: 'false', role: 'textbox', 'aria-multiline': 'true' },
    // A property, not a DOM listener the view owns: the bubble is the editor's
    // own surface and its lifetime is the editor's.
    handleClick: (currentView, _position, event) => {
      const target = event.target as HTMLElement | null
      const marked = target?.closest?.('.suggestion-insert, .suggestion-delete')
      if (!marked) return false
      const position = currentView.posAtDOM(marked, 0)
      const hit = pendingSuggestions(currentView.state.doc).find(
        (item) => position >= item.from && position <= item.to
      )
      if (hit) bubble.show(hit.id, { from: hit.from, to: hit.to })
      return false
    },
    handlePaste: (currentView, event) => pasteImages(currentView, event),
    handleDrop: (currentView, event) => dropImage(currentView, event),
    handleDOMEvents: {
      compositionstart: () => {
        view.dispatch(beginComposition(view.state))
        // Not prevented: the input method needs the default behaviour.
        return false
      },
      compositionend: () => {
        finishComposition()
        return false
      },
      // Some paths end a composition without `compositionend` — a synthetic
      // input source, a cancel that only clears the provisional text. The first
      // ordinary input afterwards proves the input method is no longer in
      // charge, so the flag is cleared there instead of being left on (which
      // would silently stop recording for the rest of the session).
      input: (_view, event) => {
        if (!(event as InputEvent).isComposing) finishComposition()
        return false
      }
    },
    nodeViews: {
      math_inline: mathNodeView(false, (position, latex) => openMath(position, latex, false)),
      math_display: mathNodeView(true, (position, latex) => openMath(position, latex, true)),
      footnote: footnoteNodeView(),
      image: imageNodeView((src) => options.assetUrl(src)),
      // The entries are re-read on every transaction: a heading typed anywhere
      // else changes this list without touching the node.
      toc: tocNodeView((render) => {
        tocRenders.add(render)
        return () => tocRenders.delete(render)
      })
    }
  })

  const bar = createFormatBar({
    onAction: (action) => runAction(action),
    onHeading: (level) => {
      apply(setHeading(view.state, level as 0 | 1 | 2 | 3))
      view.focus()
    },
    onTitle: () => {
      apply(setTitle(view.state))
      view.focus()
    },
    onHeadingNumbered: (numbered) => {
      apply(setHeadingNumbered(view.state, numbered))
      view.focus()
    },
    onTable: (action) => runTable(action),
    scroller,
    review
  })
  // A child of the scroller, not a band above it: the bar keeps the paper's
  // width and sticks to the top while the sheet scrolls under it.
  scroller.prepend(bar.element)

  // The pair of buttons that sits over the suggestion the caret is in. It is a
  // sibling of the bar, not a child: it floats over the page and must not be
  // clipped by the bar's row.
  const bubble = createSuggestionBubble(
    scroller,
    () => bar.element.getBoundingClientRect().bottom,
    () => ({
      coordsAtPos: (pos: number) => {
        try {
          return view.coordsAtPos(pos)
        } catch {
          return null
        }
      }
    }),
    // The sheet's right edge: the buttons sit in the margin past it, level with
    // the line they belong to.
    () => page.getBoundingClientRect().right,
    { resolve: (id, decision) => apply(resolveSuggestion(view.state, id, decision)) }
  )
  root.append(bubble.element)

  // A composition can end without a DOM event (a window losing focus mid-typing,
  // some platforms' behaviour with hardware IMEs). Leaving the flag on would
  // silently stop suggestion recording, so it is cleared on blur too.
  window.addEventListener('blur', finishComposition)

  function finishComposition(): void {
    // One code path for both ways a composition ends, so the IME's result is
    // never handled two different ways depending on which event arrived first.
    view.dispatch(finishCompositionTransaction(view.state, recording ? suggestion() : null))
  }

  // --- bibliography --------------------------------------------------------
  function renderBib(): void {
    const numbering = numberingOf(view.state)
    const citation = formatCitations(references, numbering)
    renderBibliography(bibHost, buildBibliography(citation))
  }

  // --- chrome --------------------------------------------------------------
  /** What the review list was last told, so an unchanged set costs nothing. */
  let reviewed: string | null = null

  /**
   * Brings the editor's chrome in step with the document and the caret.
   *
   * `derived` marks the work that can only differ when the *text* changed: the
   * review list and the bibliography under the sheet. A selection-only
   * transaction (arrow keys, a click, a word selected to rewrite) still needs
   * the bar, the heading numbers and the suggestion popover, and nothing else.
   */
  function refresh(derived = true): void {
    if (destroyed) return
    const pending = pendingSuggestions(view.state.doc)
    bar.setState({
      marks: {
        bold: isMarkActive(view.state, 'strong'),
        italic: isMarkActive(view.state, 'em'),
        sup: isMarkActive(view.state, 'sup'),
        sub: isMarkActive(view.state, 'sub'),
        code: isMarkActive(view.state, 'code')
      },
      heading: headingLevel(view.state),
      onTitle: onTitle(view.state),
      canSetTitle: canSetTitle(view.state),
      onHeading: currentHeading(view.state) !== null,
      headingNumbered: currentHeading(view.state)?.attrs.numbered !== false,
      hasToc: hasToc(view.state.doc),
      recording,
      canCite: Boolean(options.pickReference),
      pendingSuggestions: pending.length
    })
    bar.setTableVisible(inTable(view.state))
    for (const render of tocRenders) render()
    updateBubble(pending)
    if (!derived) return
    // Only when the list it draws actually changed: typing next to a suggestion
    // leaves it identical, and rebuilding a card per character is churn.
    const key = pending.map((item) => `${item.id}\u0000${item.deleted}\u0000${item.inserted}`).join('\u0001')
    if (key !== reviewed || reviewed === null) {
      reviewed = key
      review.render(pending)
    }
    renderBib()
  }

  /**
   * Shows the accept/reject pair over the suggestion the caret is in.
   *
   * Only a caret *inside* one: a selection that merely touches a suggestion is
   * about to be replaced by typing, and putting two buttons in the way of that
   * is the opposite of helpful. This is why the check is on the position, not
   * on the selection's range.
   */
  function updateBubble(pending: PendingSuggestion[]): void {
    if (!pending.length) {
      bubble.hide()
      return
    }
    const { from } = view.state.selection
    const hit = pending.find((item) => from >= item.from && from <= item.to)
    if (!hit) {
      bubble.hide()
      return
    }
    bubble.show(hit.id, { from: hit.from, to: hit.to })
  }

  function apply(transaction: Transaction | null): void {
    if (!transaction) return
    view.dispatch(transaction)
  }

  /** The caret is on the title line, which the style button names 标题. */
  function onTitle(current: EditorState): boolean {
    const { $from } = current.selection
    return $from.depth === 1 && $from.index(0) === 0 && $from.parent.type.name === 'title'
  }

  /**
   * The first block can become the title: a paragraph at the very start, in a
   * document that has no title yet. Computed here, once, from the same rule the
   * command applies — the menu must not offer an action that would do nothing.
   */
  function canSetTitle(current: EditorState): boolean {
    if (titleNode(current.doc)) return false
    const first = current.doc.firstChild
    if (!first || first.type.name !== 'paragraph') return false
    const { $from } = current.selection
    return $from.depth === 1 && $from.index(0) === 0
  }

  function headingLevel(current: EditorState): number {
    const { $from } = current.selection
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const node = $from.node(depth)
      if (node.type.name === 'heading') return Number(node.attrs.level)
      if (node.isTextblock) return 0
    }
    return 0
  }

  function reveal(id: string): void {
    let found = -1
    view.state.doc.descendants((node, pos) => {
      if (found >= 0) return false
      if (node.isText && node.marks.some((mark) => mark.attrs.id === id)) {
        found = pos
        return false
      }
      return true
    })
    if (found < 0) return
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(found))).scrollIntoView())
    view.focus()
  }

  // --- actions -------------------------------------------------------------
  function runAction(action: BarAction): void {
    switch (action) {
      case 'bold':
        apply(toggleMark(view.state, 'strong'))
        break
      case 'italic':
        apply(toggleMark(view.state, 'em'))
        break
      case 'sup':
        apply(toggleMark(view.state, 'sup'))
        break
      case 'sub':
        apply(toggleMark(view.state, 'sub'))
        break
      case 'code':
        apply(toggleMark(view.state, 'code'))
        break
      case 'list-bullet':
        toggleList(view.state, false, (tr) => view.dispatch(tr))
        break
      case 'list-ordered':
        toggleList(view.state, true, (tr) => view.dispatch(tr))
        break
      case 'blockquote':
        toggleBlockquote(view.state, (tr) => view.dispatch(tr))
        break
      case 'table':
        apply(insertTable(view.state))
        break
      case 'image':
        void pickImage()
        break
      case 'formula':
        openMath(null, '', false, true)
        break
      case 'footnote':
        apply(insertFootnote(view.state))
        break
      case 'cite':
        void insertReference()
        return
      case 'cross-ref':
        openCrossRefs()
        return
      case 'toc':
        apply(insertToc(view.state))
        break
      case 'suggest':
        setRecording(!recording)
        return
    }
    view.focus()
  }

  function runTable(action: TableAction): void {
    const commands: Record<TableAction, (current: EditorState) => Transaction | null> = {
      'row-add': tableCommands.addRow,
      'row-remove': tableCommands.deleteRow,
      'column-add': tableCommands.addColumn,
      'column-remove': tableCommands.deleteColumn,
      'cell-merge': tableCommands.merge,
      'cell-split': tableCommands.split,
      delete: tableCommands.deleteTable
    }
    apply(commands[action](view.state))
    view.focus()
  }

  function setRecording(on: boolean): void {
    recording = on
    view.dispatch(view.state.tr.setMeta(recordingKey, { on, suggestion: suggestion(), openId: null, openEnd: null }))
    refresh()
  }

  // --- cross references ----------------------------------------------------
  function openCrossRefs(): void {
    const numbering = numberDocument(view.state.doc)
    const lang = view.state.doc.attrs.lang === 'en' ? 'en' : 'zh'
    // Only numbered objects: a heading in a document without heading numbers has
    // nothing to point at, and an entry that reads "节" alone is not a reference.
    const entries = [...numbering.objects.values()]
      .filter((object) => object.number)
      .map((object) => ({
        id: object.id,
        label: object.text
          ? `${kindLabel(object.kind, lang)} ${object.number}　${object.text}`
          : `${kindLabel(object.kind, lang)} ${object.number}`
      }))
    bar.openCrossRefs(entries, (id) => {
      apply(insertCrossRef(view.state, id))
      view.focus()
    })
  }

  // --- references ----------------------------------------------------------
  async function insertReference(): Promise<void> {
    if (!options.pickReference) return
    // The selection the reader means is the one they had when they pressed the
    // button. The picker is a dialog: its search field takes the keyboard, and
    // whatever the editor's selection does while it is open must not move where
    // the citation lands.
    const span = { from: view.state.selection.from, to: view.state.selection.to }
    const reference = await options.pickReference()
    if (!reference || destroyed) return
    if (!references.some((item) => item.id === reference.id)) references = [...references, reference]
    const current = view.state
    const size = current.doc.content.size
    const from = Math.min(span.from, size)
    const to = Math.min(Math.max(span.to, from), size)
    const aimed = current.apply(current.tr.setSelection(TextSelection.create(current.doc, from, to)))
    apply(insertCitation(aimed, [reference.id]))
    // The marker numbers depend on which references exist, so the decorations
    // are told to rebuild even though only the document changed here.
    view.dispatch(view.state.tr.setMeta(decorationsKey, 'refresh'))
    view.focus()
    refresh()
  }

  // --- images --------------------------------------------------------------
  async function pickImage(): Promise<void> {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (file) void insertImageFile(file)
    })
    input.click()
  }

  function pasteImages(currentView: EditorView, event: ClipboardEvent): boolean {
    const files = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith('image/'))
    if (!files.length) return false
    event.preventDefault()
    for (const file of files) void insertImageFile(file)
    return true
  }

  function dropImage(currentView: EditorView, event: DragEvent): boolean {
    const files = [...(event.dataTransfer?.files ?? [])].filter((file) => file.type.startsWith('image/'))
    if (!files.length) return false
    event.preventDefault()
    const position = currentView.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
    for (const file of files) void insertImageFile(file, position)
    return true
  }

  /**
   * Stores the file through the shell, then inserts a figure.
   *
   * The asset `src` comes from `saveAsset`, so the document only ever names a
   * file inside the draft's own folder. The decoded size is kept because every
   * exporter scales the picture against it, and a width of 0 makes Word guess.
   */
  async function insertImageFile(file: File, at?: number): Promise<void> {
    const [src, size] = await Promise.all([options.saveAsset(file), measureImage(file)])
    if (destroyed) return
    if (at !== undefined) {
      const position = Math.min(Math.max(at, 1), view.state.doc.content.size)
      view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(position))))
    }
    apply(insertFigure(view.state, { src, alt: file.name.replace(/\.[^.]+$/, ''), ...size }))
    view.focus()
  }

  // --- math ----------------------------------------------------------------
  /**
   * Opens the formula panel on one node.
   *
   * With `create`, the node is inserted first and the panel then edits it: the
   * position is known exactly, so a formula can never be typed into a document
   * that has no place for it.
   */
  function openMath(position: number | null, latex: string, display: boolean, create = false): void {
    let editing = position
    if (create || editing === null) {
      if (display) {
        const id = newId('e')
        apply(insertDisplayMath(view.state, '', id))
        editing = findById(id)
      } else {
        // `replaceSelectionWith` puts the node at the caret it replaced.
        const caret = view.state.selection.from
        apply(insertInlineMath(view.state, ''))
        editing = caret
      }
    }
    if (editing === null) return
    const target = editing
    void openMathPanel({
      latex,
      display,
      onChange: (next) => {
        const node = view.state.doc.nodeAt(target)
        if (!node) return
        view.dispatch(view.state.tr.setNodeMarkup(target, undefined, { ...node.attrs, latex: next }))
      },
      onClose: () => {
        endMathEditing(target)
        view.focus()
      },
      // The node's own on-screen box, re-read on every placement: the panel has
      // to follow the formula when the page scrolls under it.
      anchor: () => nodeRect(target),
      // The line the caret is on: when the author types in the paragraph under
      // the formula, the panel goes above instead of covering it.
      caret: caretLine,
      scroller,
      topLimit: () => bar.element.getBoundingClientRect().bottom
    })
  }

  /**
   * The rectangle of the formula node at `position`.
   *
   * The document position is mapped to its DOM node first, because a formula
   * taller than its line (a matrix, an integral) has a box of its own and the
   * caret's line box would put the panel over the equation.
   */
  function nodeRect(position: number): Rect | null {
    const dom = view.nodeDOM(position)
    if (dom instanceof HTMLElement) {
      const rect = dom.getBoundingClientRect()
      if (rect.height > 0) {
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height }
      }
    }
    const coords = view.coordsAtPos(position)
    return coords
      ? { ...coords, width: coords.right - coords.left, height: coords.bottom - coords.top }
      : null
  }

  /**
   * The line the caret is on, in viewport coordinates.
   *
   * Not the selection's anchor node but the box the line occupies: a panel is
   * allowed to sit beside a formula, never on the line whose words are being
   * typed.
   */
  function caretLine(): Rect | null {
    const coords = view.coordsAtPos(view.state.selection.head)
    return coords
      ? { ...coords, width: coords.right - coords.left, height: coords.bottom - coords.top }
      : null
  }

  /** A formula left empty is a mistake, not an empty atom: take the node out. */
  function endMathEditing(position: number): void {
    const node = view.state.doc.nodeAt(position)
    if (!node || !String(node.attrs.latex ?? '').trim()) {
      if (node) view.dispatch(view.state.tr.delete(position, position + node.nodeSize))
      return
    }
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(position + node.nodeSize))))
  }

  function findById(id: unknown): number | null {
    let found: number | null = null
    view.state.doc.descendants((node, pos) => {
      if (found !== null) return false
      if (node.attrs.id === id) {
        found = pos
        return false
      }
      return true
    })
    return found
  }

  // --- rewrite and quotes --------------------------------------------------
  /**
   * The place on screen of a document range, in viewport coordinates.
   *
   * The box of the range's *last* line: the chip hangs under the end of the
   * words it acts on, which is also where the reader's eye is after selecting.
   * Asked live rather than cached, because scrolling or a figure finishing its
   * layout moves the words without the document changing.
   */
  function boxOf(from: number, to: number): SelectionBox | null {
    const size = view.state.doc.content.size
    if (from < 0 || to > size || from > to) return null
    const end = view.coordsAtPos(to)
    const start = view.coordsAtPos(from)
    if (!end || !start) return null
    if (end.bottom - end.top <= 0) return null
    return { top: start.top, bottom: end.bottom, right: end.right, left: start.left }
  }

  function land(steps: SuggestionStep[]): number {
    const landing = landSteps(view.state, steps, { author: '模型', time: new Date().toISOString() })
    if (!landing.count) return 0
    apply(landing.transaction)
    refresh()
    return landing.count
  }

  function seek(from: number, to: number): void {
    const size = view.state.doc.content.size
    const start = Math.min(Math.max(from, 1), size)
    const end = Math.min(Math.max(to, start), size)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start, end)).scrollIntoView())
    view.focus()
  }

  // --- teardown ------------------------------------------------------------
  function destroy(): void {
    destroyed = true
    window.removeEventListener('blur', finishComposition)
    // The panel and its document listeners are not part of the view; the view
    // only knows the DOM it built.
    closeMathPanel()
    bar.destroy()
    view.destroy()
    options.mount.replaceChildren()
  }

  refresh()

  // The page opens with the caret at its first line: a blank sheet with no
  // caret reads as a picture of a page rather than a document to write in.
  // After `refresh()`, because a selection transaction refreshes the bar.
  view.dispatch(view.state.tr.setSelection(TextSelection.atStart(view.state.doc)))
  view.focus()

  /**
   * The number of suggestions the document is holding.
   *
   * The 审阅 badge, the review list and the chip over the passage must print one
   * number, and the document is the only place that number lives: a chip that
   * counts what a reply *wrote* keeps saying "4 处建议" after three of them were
   * accepted. `land()` applies its batch before it returns, so the number is
   * already the post-landing one when the caller asks right after it.
   */
  const pendingSuggestionCount = (): number => pendingSuggestions(view.state.doc).length

  return {
    pendingSuggestionCount,
    // The list the toolbar button owns, for the export menu's 先审阅: one list at
    // one place, reached from two doors.
    openReview: () => bar.openReview(),
    destroy,
    focus: () => view.focus(),
    getManuscript: (): Manuscript => ({ doc: view.state.doc, references }),
    selection: () => {
      const { from, to, empty } = view.state.selection
      if (empty) return null
      return { from, to, text: view.state.doc.textBetween(from, to, '\n') }
    },
    boxOf,
    selectionBox: () => {
      const { from, to, empty } = view.state.selection
      return empty ? null : boxOf(from, to)
    },
    land,
    seek,
    suggest: (from: number, to: number, text: string) => {
      const transaction = suggestReplacement(view.state, { from, to, text, ...suggestion() })
      if (!transaction) return
      apply(transaction)
      refresh()
    }
  }
}
