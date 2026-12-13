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
import { EditorState, NodeSelection, TextSelection, type Selection, type Transaction } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { dropCursor } from 'prosemirror-dropcursor'
import { gapCursor } from 'prosemirror-gapcursor'
import { closeHistory, history } from 'prosemirror-history'
import { tableEditing } from 'prosemirror-tables'

import { newId, manuscriptSchema as schema } from '../../../../shared/writing/schema/schema.ts'
import type { Manuscript, Reference } from '../../../../shared/writing/schema/json.ts'
import { kindLabel, numberDocument } from '../../../../shared/writing/schema/numbering.ts'
import { formatCitations } from '../../../../shared/writing/citations/index.ts'

import {
  readOnlyPlugin,
  type CitationInfo,
  type CreateWritingEditor,
  type SelectionBox,
  type WritingEditor,
  type WritingEditorOptions
} from './api.ts'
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
  resolveAllSuggestions,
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
  footnoteIdsPlugin,
  footnoteNodeView,
  imageNodeView,
  headingIdsPlugin,
  mathNodeView,
  numberingOf,
  numberingPlugin,
  tocNodeView
} from './decorations.ts'
import { recordingKey, recordingPlugin, suggestTransaction } from './recording.ts'
import { beginComposition, compositionPlugin, finishComposition as finishCompositionTransaction } from './composition.ts'
import { createFormatBar, type BarAction, type TableAction } from './formatBar.ts'
import { createReviewList } from './review.ts'
import { createSuggestionBubble } from './suggestionBubble.ts'
import { buildBibliography, renderBibliography } from './bibliography.ts'
import { closeMathPanel, openMathPanel } from './mathPanel.ts'
import type { Rect } from './floating.ts'
import { measureImage } from './measureImage.ts'
import { layoutAt } from './layout/commands.ts'
import { mergeExtensions, type ExtensionContext } from './extensions.ts'
import { imageExtension } from './image/index.ts'
import { tableExtension } from './table/index.ts'
import { textExtension } from './text/index.ts'
import { navExtension } from './nav/index.ts'
import { paginationExtension } from './pagination/index.ts'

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
  sheet.setAttribute('data-landmark', 'sheet')
  const page = document.createElement('div')
  page.className = 'we-page'
  const docHost = document.createElement('div')
  docHost.className = 'we-doc'
  docHost.setAttribute('data-landmark', 'sheet-text')
  const bibHost = document.createElement('div')
  bibHost.className = 'we-bib'
  page.append(docHost, bibHost)
  sheet.append(page)
  scroller.append(sheet)

  // Settling all of them is one decision, so it is one undo step: the ids are
  // read once and resolved by a single transaction, instead of one dispatch
  // per suggestion. The review list and the status row both come through here.
  const settleAll = (decision: 'accept' | 'reject'): void => {
    const transaction = resolveAllSuggestions(view.state, decision)
    if (!transaction) return
    apply(transaction)
    view.focus()
    refresh()
  }

  const review = createReviewList({
    resolve: (id, decision) => {
      apply(resolveSuggestion(view.state, id, decision))
      view.focus()
    },
    resolveAll: settleAll,
    reveal: (id) => reveal(id)
  })

  root.append(scroller)
  options.mount.replaceChildren(root)

  // --- the feature groups --------------------------------------------------
  //
  // Images, tables, text and paste, navigation and menus, pagination each add
  // their own plugins, node views, toolbar items and menu rows through this
  // context instead of editing this file (see `extensions.ts`). It is handed out
  // before the view exists, because the view is built *from* what the groups
  // return; `view()` is how they read the view afterwards. The order is fixed:
  // an image's key binding is asked before a table's, and both before the
  // base keymap's.
  let editorView: EditorView | null = null
  // Who wants to hear a selection action asked from a menu row; the layer over
  // the page subscribes through `onSelectionAction`.
  const selectionListeners = new Set<(kind: 'rewrite') => void>()
  const context: ExtensionContext = {
    schema,
    options,
    root,
    scroller,
    view(): EditorView {
      if (!editorView) {
        throw new Error(
          'ctx.view() was read before the editor was built: an extension may only ask for the view once creation has returned'
        )
      }
      return editorView
    },
    contextMenuAt(pos: number, target: HTMLElement) {
      return extensions.contextMenu(context.view(), pos, target)
    },
    selectionAction(kind: 'rewrite') {
      // The row was offered while the reader had words selected; the press that
      // dismisses the chip collapses the DOM selection, so the passage is read
      // from the editor, and an empty one asks for nothing.
      if (context.view().state.selection.empty) return
      for (const listener of selectionListeners) listener(kind)
    }
  }
  const extensions = mergeExtensions([
    imageExtension(context),
    tableExtension(context),
    textExtension(context),
    navExtension(context),
    paginationExtension(context)
  ])

  const state = EditorState.create({
    // A page always ends where a caret can stand: a document whose last block
    // is a table (or a figure, or an equation) gets the empty paragraph every
    // word processor keeps there, so clicking below it works.
    doc: endingWithParagraph(options.manuscript.doc, schema),
    plugins: [
      // Input rules first: `# ` has to become a heading before Enter splits it.
      manuscriptInputRules(schema),
      // A group's own keys are read after the input rules and before the base
      // keymap, so a group can claim a key the manuscript already uses.
      ...extensions.plugins,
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
      // A pasted or moved footnote gets an id of its own.
      footnoteIdsPlugin(),
      // A heading the author numbered by hand keeps its own number and no other.
      manualNumberingPlugin(),
      trailingParagraphPlugin(schema),
      recordingPlugin({ on: false, author: '模型', time: new Date().toISOString() }),
      // A page opened to be read takes no edit, whoever dispatches it.
      ...(options.editable === false ? [readOnlyPlugin()] : []),
      // Page geometry is drawn over the finished layout, so it is asked last.
      ...extensions.latePlugins
    ]
  })

  // Set by the `toc` node view; called from `refresh()` so the list follows the
  // headings rather than the node.
  const tocRenders = new Set<() => void>()

  const view = new EditorView(docHost, {
    state,
    editable: () => options.editable !== false,
    dispatchTransaction(transaction: Transaction) {
      if (destroyed) return
      // Recording rewrites deletions *before* they run: the words stay on the
      // page, struck through, so ⌘X, a dragged selection and a selection that
      // crosses a paragraph boundary are recorded like Backspace is. A
      // transaction that deletes nothing comes back unchanged.
      const record = recordingKey.getState(view.state)
      const next = record?.on ? suggestTransaction(view.state, transaction, record.suggestion) : transaction
      view.updateState(view.state.apply(next))
      if (next.docChanged) options.onChange({ doc: view.state.doc, references })
      // Only what a keystroke can change is rebuilt for one: the bibliography
      // and the review list are documents of their own, and re-creating them on
      // every caret move is the largest avoidable cost of typing in a long
      // manuscript.
      refresh(next.docChanged)
    },
    attributes: { class: 'we-prose', spellcheck: 'false', role: 'textbox', 'aria-multiline': 'true' },
    // ⌘↓ is the document's end, and the end is a place like any other: it goes
    // through the same jump as a contents row or a quote, so the last block is
    // laid out and left in view instead of by however much the browser's own
    // move decides to scroll.
    handleKeyDown: (currentView, event) => {
      if (!event.metaKey || event.altKey || event.shiftKey || event.key !== 'ArrowDown') return false
      // An input method owns the key while it is composing.
      if (currentView.composing) return false
      event.preventDefault()
      const size = currentView.state.doc.content.size
      jumpTo(TextSelection.near(currentView.state.doc.resolve(size)).from, (transaction) =>
        transaction.setSelection(
          TextSelection.near(transaction.doc.resolve(transaction.doc.content.size))
        )
      )
      return true
    },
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
      }),
      // A group's node view wins over the editor's own for the same node name.
      ...extensions.nodeViews
    }
  })

  // The groups can read the view from here on; the ones that were built before
  // it existed only ever got a throw from `ctx.view()`.
  editorView = view

  // --- presses on the table of contents and citations ----------------------
  //
  // A press on a citation marker is announced, not taken: ProseMirror still
  // places the caret or the node selection it would have placed, and a drag
  // that starts on the marker stays a selection. `click` fires after mouseup,
  // so a drag never reaches this listener. A table-of-contents row is different:
  // it is an atom of the page, so the press is the jump.
  docHost.addEventListener('click', (event) => {
    const target = event.target as Element | null
    // A row is a way to its section; the 目录 label is the atom's own surface,
    // and a press there selects the block (the reader deletes a list from its
    // label, not from one of its entries).
    const entry = target?.closest('.toc-entry')
    if (entry instanceof HTMLElement) {
      event.preventDefault()
      const at = tocTarget(entry)
      if (at !== null) {
        jumpTo(at, (transaction) =>
          transaction.setSelection(TextSelection.near(transaction.doc.resolve(at)))
        )
      }
      return
    }
    const open = options.onOpenCitation
    if (!open) return
    const marker = target?.closest('.citation-run')
    if (!(marker instanceof HTMLElement)) return
    const hit = citationAt(marker)
    if (hit) open(hit, marker.getBoundingClientRect())
  })

  // The bibliography is below the page and outside `.we-prose`, so its presses
  // do not go through ProseMirror at all. The row carries the id (`data-id`,
  // drawn by `bibliography.ts`) and turns Enter and Space into a click itself;
  // this is the one place a press becomes `onOpenReference`.
  function openReferenceEntry(event: Event): void {
    const open = options.onOpenReference
    if (!open) return
    const item = (event.target as Element | null)?.closest('.we-bib-item')
    if (!(item instanceof HTMLElement)) return
    const index = bibItems.indexOf(item)
    const id = item.dataset.id || (index < 0 ? undefined : bibIds[index])
    if (id) open(id, item.getBoundingClientRect())
  }
  bibHost.addEventListener('click', openReferenceEntry)

  /**
   * The document position just inside the heading a contents row names.
   *
   * The node view that draws the list (`decorations.ts`) writes a heading id
   * when it has one, so a row that carries id data is resolved by id; the rows
   * are otherwise the document's headings in order, which is how the list is
   * built, so the n-th row is the n-th heading.
   */
  function tocTarget(entry: HTMLElement): number | null {
    const headings: Array<{ id: string; pos: number }> = []
    view.state.doc.forEach((node, offset) => {
      if (node.type.name === 'heading') headings.push({ id: String(node.attrs.id ?? ''), pos: offset })
    })
    const id = entry.dataset.headingId ?? entry.getAttribute('data-id')
    if (id) {
      const byId = headings.find((heading) => heading.id === id)
      if (byId) return byId.pos + 1
    }
    const rows = [...docHost.querySelectorAll<HTMLElement>('.toc-entry')]
    const index = rows.indexOf(entry)
    const heading = index < 0 ? undefined : headings[index]
    return heading ? heading.pos + 1 : null
  }

  /**
   * The citation node a marker element draws.
   *
   * The element belongs to the node, so `posAtDOM` answers the position before
   * it; the ±1 checks are for the side ProseMirror picks for an inline atom at
   * a line boundary. A class left on an element whose node was deleted finds
   * nothing, and the press is ignored.
   */
  function citationAt(element: HTMLElement): CitationInfo | null {
    let before: number
    try {
      before = view.posAtDOM(element, 0)
    } catch {
      return null
    }
    for (const pos of [before, before - 1, before + 1]) {
      if (pos < 0 || pos > view.state.doc.content.size) continue
      const node = view.state.doc.nodeAt(pos)
      if (node?.type.name !== 'citation') continue
      return { pos, ids: [...(node.attrs.ids ?? [])], locator: node.attrs.locator ?? null }
    }
    return null
  }

  const bar = createFormatBar({
    onAction: (action) => runAction(action),
    // The groups are asked first: one that takes an item over gets no default.
    barActions: (action) => extensions.barAction(action, view),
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
  /** The entries the list below the page was drawn from, in the same order. */
  let bibIds: string[] = []
  /** The drawn rows, paired with `bibIds` to name the entry a press landed on. */
  let bibItems: HTMLElement[] = []

  function renderBib(): void {
    const numbering = numberingOf(view.state)
    const citation = formatCitations(references, numbering)
    const model = buildBibliography(citation, references)
    renderBibliography(bibHost, model)
    // `renderBibliography` only draws the model, and an entry's id is not on
    // screen; keeping the drawn rows here names a pressed entry without asking
    // the renderer to carry an id for the DOM.
    bibItems = [...bibHost.querySelectorAll<HTMLElement>('.we-bib-item')]
    bibIds = model.entries.map((entry) => entry.id)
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
      layout: layoutAt(view.state),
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
   * Whether the caret is in the manuscript's title.
   *
   * A title holds words, not objects: a table, a figure or a citation inserted
   * there would either be refused by the schema or become a block the author
   * cannot number or move. The bar offers those commands everywhere else, so on
   * the title line they are disabled rather than silently doing nothing.
   */
  const inTitle = (): boolean => onTitle(view.state)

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
    // Any mark of this decision, on text or on a block: a struck figure keeps
    // its suggestion on the node, and a card that did nothing when pressed
    // would be a dead control in the review list.
    view.state.doc.descendants((node, pos) => {
      if (found >= 0) return false
      if (node.marks.some((mark) => mark.type.name.startsWith('suggestion_') && mark.attrs.id === id)) {
        found = pos
        return false
      }
      return true
    })
    if (found < 0) return
    jumpTo(found, (transaction) => {
      const node = transaction.doc.nodeAt(found)
      // A block's suggestion is on the node itself: select the object, not a
      // caret in its caption.
      if (node && node.isBlock && !node.isTextblock) {
        return transaction.setSelection(NodeSelection.create(transaction.doc, found))
      }
      return transaction.setSelection(TextSelection.near(transaction.doc.resolve(found)))
    })
  }

  // --- actions -------------------------------------------------------------
  /** Insertions that would land inside the title line. */
  const INLINE_ACTIONS: ReadonlySet<BarAction> = new Set([
    'footnote',
    'cite',
    'cross-ref',
    'formula'
  ])

  function runAction(action: BarAction): void {
    // The buttons are already disabled on the title; this is the same rule for
    // a path that does not go through them.
    if (inTitle() && INLINE_ACTIONS.has(action)) return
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
        openMath(null, '', true, true)
        break
      case 'formula-inline':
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
    // One toolbar press, one undo: a table inserted and then edited by the
    // toolbar's own 加一列 / 删一列 within `history`'s group delay would otherwise
    // undo as one step, taking the insertion with the edit. The right-click menu
    // closes the group the same way (`table/menus.ts`).
    const transaction = commands[action](view.state)
    apply(transaction ? closeHistory(transaction) : null)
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
  /**
   * Replaces one library entry in place.
   *
   * The document is unchanged, but the marker numbers, the cross-reference
   * labels and the bibliography under the page all derive from this list, so
   * the decorations are rebuilt and the shell is told even though `doc` is the
   * same object: its autosave has to write the new references.json.
   */
  function updateReference(reference: Reference): void {
    const at = references.findIndex((item) => item.id === reference.id)
    if (at < 0) return
    references = references.slice()
    references[at] = reference
    view.dispatch(view.state.tr.setMeta(decorationsKey, 'refresh'))
    refresh()
    options.onChange({ doc: view.state.doc, references })
  }

  function addReference(reference: Reference): void {
    if (references.some((item) => item.id === reference.id)) {
      updateReference(reference)
      return
    }
    references = [...references, reference]
    // Nothing cites it yet, so no marker changes; the library list under the
    // page and the next citation's numbering do read this list, and the
    // decorations are what refresh them.
    view.dispatch(view.state.tr.setMeta(decorationsKey, 'refresh'))
    refresh()
    options.onChange({ doc: view.state.doc, references })
  }

  /**
   * Sets the locator of one citation, as an ordinary undoable transaction.
   *
   * An empty locator is stored as null, so "no locator" has one representation
   * in the document (the schema's own default) instead of two that render the
   * same.
   */
  function setCitationLocator(pos: number, locator: string | null): void {
    const node = view.state.doc.nodeAt(pos)
    if (!node || node.type.name !== 'citation') return
    const next = locator === null || locator === '' ? null : locator
    if ((node.attrs.locator ?? null) === next) return
    // Sealed on both sides: a page number typed right after inserting the
    // citation is its own step, so ⌘Z takes back the page and leaves the
    // citation standing, instead of removing both in one go.
    const transaction = closeHistory(
      view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, locator: next })
    )
    view.dispatch(closeHistory(transaction))
  }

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

  // --- jumps ---------------------------------------------------------------
  /**
   * The top-level block whose words sit at `position`.
   *
   * ProseMirror knows the DOM for a position; walking up from it to a direct
   * child of `.we-prose` gives the block a jump scrolls to and measures, rather
   * than a line box inside it.
   */
  function blockAt(position: number): HTMLElement | null {
    let node: Node
    try {
      node = view.domAtPos(position, 1).node
    } catch {
      return null
    }
    let element = node.nodeType === 3 ? node.parentElement : (node as HTMLElement | null)
    if (!element || element === view.dom || !view.dom.contains(element)) return null
    while (element.parentElement && element.parentElement !== view.dom) element = element.parentElement
    return element.parentElement === view.dom ? element : null
  }

  /**
   * Writes the scroll position directly, standing aside from the sheet's own
   * `scroll-behavior: smooth`: a jump is a destination, and an animation would
   * make every correction read a position that has not arrived yet.
   */
  function scrollSheetTo(top: number): void {
    const behavior = scroller.style.scrollBehavior
    scroller.style.scrollBehavior = 'auto'
    scroller.scrollTop = top
    scroller.style.scrollBehavior = behavior
  }

  /**
   * Scrolls the block at `position` to the middle of the pane, then runs `done`.
   *
   * The correction loop is what keeps the jump exact: every frame re-reads the
   * target's real box and the sheet's scroll position, and stops when the two
   * agree. Scrolling changes what is painted and can move a block by a pixel or
   * two (a formula finishing, an image decoding), so the loop leaves only when
   * the box is still. A target near either end cannot be centred, so the loop
   * also stops once the scroll position is at its bound and the block is at
   * least in the viewport.
   */
  function scrollToBlock(position: number, done: () => void): void {
    const limit = 8
    let frames = 0
    const step = (): void => {
      const block = blockAt(position)
      if (!block) {
        done()
        return
      }
      const pane = scroller.getBoundingClientRect()
      const rect = block.getBoundingClientRect()
      const delta = rect.top + rect.height / 2 - (pane.top + pane.height / 2)
      const visible = rect.bottom > pane.top && rect.top < pane.bottom
      const before = scroller.scrollTop
      const bound = scroller.scrollHeight - scroller.clientHeight
      const top = Math.max(0, Math.min(before + delta, bound))
      if (Math.abs(delta) <= 1 || frames >= limit || (visible && top === before)) {
        done()
        return
      }
      frames += 1
      scrollSheetTo(top)
      requestAnimationFrame(step)
    }
    step()
  }

  /**
   * The one way the page jumps to a passage: scroll the target block to the
   * middle of the pane, then put the selection on it — in that order.
   *
   * Selecting first hands the scroll to ProseMirror, which asks for the
   * selection's coordinates before the block has been laid out; the page then
   * lands wherever that estimate happens to be. Scrolling and measuring first
   * makes the destination the block itself, and the selection is placed on
   * words that are already on screen.
   */
  function jumpTo(position: number, select: (transaction: Transaction) => Transaction): void {
    scrollToBlock(position, () => {
      view.dispatch(select(view.state.tr))
      view.focus()
    })
  }

  function seek(from: number, to: number): void {
    const size = view.state.doc.content.size
    const start = Math.min(Math.max(from, 1), size)
    const end = Math.min(Math.max(to, start), size)
    jumpTo(start, (transaction) =>
      transaction.setSelection(TextSelection.create(transaction.doc, start, end))
    )
  }

  // --- teardown ------------------------------------------------------------
  function destroy(): void {
    destroyed = true
    window.removeEventListener('blur', finishComposition)
    // The panel and its document listeners are not part of the view; the view
    // only knows the DOM it built.
    closeMathPanel()
    bar.destroy()
    // The groups own surfaces of their own (an outline panel, a menu), so they
    // let go while the DOM they were given is still there to be cleaned up.
    extensions.destroy()
    selectionListeners.clear()
    view.destroy()
    options.mount.replaceChildren()
  }

  refresh()

  // The page opens with the caret on its first line: a blank sheet with no
  // caret reads as a picture of a page rather than a document to write in.
  // A manuscript that already has a title opens ready to be continued — the
  // caret goes to the first line of body text, because the title is done and
  // typing there would silently rename the manuscript. An untitled page keeps
  // the caret on the title line, which is where a name is given.
  // After `refresh()`, because a selection transaction refreshes the bar.
  view.dispatch(view.state.tr.setSelection(firstCaret(view.state.doc)))
  view.focus()

  /** Where a fresh page puts the caret: below a finished title, else on it. */
  function firstCaret(doc: EditorState['doc']): Selection {
    const first = doc.firstChild
    if (first && first.type.name === 'title' && first.textContent.trim()) {
      // The first text block after the title: a table of contents may sit
      // between them, and a caret *in* the contents would be a caret on a
      // derived list rather than on the page's own words.
      let after = first.nodeSize
      while (after < doc.content.size) {
        const node = doc.nodeAt(after)
        if (!node) break
        if (node.isTextblock) return TextSelection.near(doc.resolve(after + 1), 1)
        after += node.nodeSize
      }
    }
    return TextSelection.atStart(doc)
  }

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

  const handle: WritingEditor = {
    pendingSuggestionCount,
    resolveAllSuggestions: settleAll,
    // The rows the groups offer for a press at `pos`: navigation and menus owns
    // the surface that draws them, the position is read here.
    contextMenuAt: (pos: number, target: HTMLElement) => extensions.contextMenu(view, pos, target),
    onSelectionAction: (listener: (kind: 'rewrite') => void) => {
      selectionListeners.add(listener)
      return () => {
        selectionListeners.delete(listener)
      }
    },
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
    updateReference,
    addReference,
    setCitationLocator,
    suggest: (from: number, to: number, text: string) => {
      const transaction = suggestReplacement(view.state, { from, to, text, ...suggestion() })
      if (!transaction) return
      apply(transaction)
      refresh()
    }
  }
  // The harness (ASIDE_E2E) gets the same handle the shell holds, so a scenario
  // can drive an interface the shell has no control for yet — the reference
  // edits arrive before the picker does. In the app `api.e2e` does not exist
  // and this is one property read.
  const e2e = (window as unknown as { api?: { e2e?: unknown } }).api?.e2e
  if (e2e) {
    (window as unknown as { __asideWritingEditor?: WritingEditor }).__asideWritingEditor = handle
    // The menu rows are the app's only callers of `selectionAction`, and the
    // menu is one group's surface; a scenario that means "the reader pressed
    // 改写 in the menu" asks the same door rather than a second one.
    ;(
      window as unknown as { __asideSelectionAction?: (kind: 'rewrite') => void }
    ).__asideSelectionAction = (kind: 'rewrite') => {
      if (!destroyed) context.selectionAction(kind)
    }
  }
  return handle
}
