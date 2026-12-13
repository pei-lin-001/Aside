/**
 * Decorations and node views: what makes the document *look* like a paper while
 * the JSON says only what things are.
 *
 * Everything here is computed from the document on each render, never stored:
 * the figure number, the "(2)" on an equation, the "[1]" citation marker, the
 * "图 3" cross reference text. That is the whole reason a deleted figure
 * renumbers everything — there is nothing to keep in sync.
 *
 * The numbering pass is the expensive part, so `numberingPlugin` caches it and
 * only recomputes when the document changed.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView, type NodeView } from 'prosemirror-view'
import {
  crossRefText,
  equationNumber,
  kindLabel,
  numberDocument,
  type Lang,
  type Numbering
} from '../../../../shared/writing/schema/numbering.ts'
import { startsWithManualCaptionNumber } from '../../../../shared/writing/schema/manualNumber.ts'
import type { Reference } from '../../../../shared/writing/schema/json.ts'
import {
  formatCitations,
  withLocator,
  type FormattedCitation
} from '../../../../shared/writing/citations/index.ts'
import katex from 'katex'
import { newId } from '../../../../shared/writing/schema/schema.ts'
import {
  headingIdsToRepair,
  idsToRepair,
  mayBringHeadingIds,
  mayBringObjectIds,
  type IdRepair
} from './headingIds.ts'

// ---------------------------------------------------------------------------
// Cached numbering
// ---------------------------------------------------------------------------

export interface NumberingState {
  numbering: Numbering
  /** The document this numbering describes; compared by identity. */
  doc: PMNode | null
}

export const numberingKey = new PluginKey<NumberingState>('numbering')

export function numberingPlugin(): Plugin<NumberingState> {
  return new Plugin<NumberingState>({
    key: numberingKey,
    state: {
      init: (_config, state) => ({ numbering: computeNumbering(state), doc: state.doc }),
      apply(tr, previous, _old, newState) {
        if (previous.doc === newState.doc) return previous
        const numbering = computeNumbering(newState)
        return { numbering, doc: newState.doc }
      }
    }
  })
}

export function computeNumbering(state: EditorState): Numbering {
  return numberDocument(state.doc, { headingNumbering: state.doc.attrs.headingNumbering !== false })
}

export function numberingOf(state: EditorState): Numbering {
  return numberingKey.getState(state)?.numbering ?? computeNumbering(state)
}

export function langOf(doc: PMNode): Lang {
  return doc.attrs.lang === 'en' ? 'en' : 'zh'
}

// ---------------------------------------------------------------------------
// Decorations
// ---------------------------------------------------------------------------

export interface DecorationOptions {
  /** Show the "图 3" prefix on a caption. */
  showCaptionNumbers?: boolean
}

/**
 * The position of the footnote the caret is in, or `null`.
 *
 * A note is edited in place, so the note being written has to be visible as one
 * object. `:focus-within` cannot say which one it is: focus sits on the editor
 * root, an ancestor of every note. A class the decoration puts on that one note
 * can, and finding it costs a walk up the ancestors, not a walk of the document.
 */
function caretFootnote(state: EditorState): number | null {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 1; depth -= 1) {
    if ($from.node(depth).type.name !== 'footnote') continue
    return $from.before(depth)
  }
  return null
}

/**
 * The decorations for a document.
 *
 * Widget decorations are used for the things that are *not* in the JSON: the
 * "图 3" prefix and the "(2)" beside an equation. Putting a number in the
 * document would make it impossible to keep right.
 */
export function buildDecorations(
  state: EditorState,
  references: Reference[] = [],
  options: DecorationOptions = {}
): DecorationSet {
  const numbering = numberingOf(state)
  const lang = langOf(state.doc)
  // The marker text comes from the citations module, not from a local formatter:
  // the editor and every exporter have to agree on what "[1-3]" looks like, and
  // that module is the one place that decides.
  const citation = formatCitations(references, numbering)
  const decorations: Decoration[] = []
  const caret = caretFootnote(state)
  /** Notes are numbered by position, the way every exporter counts them. */
  let footnoteCount = 0

  state.doc.descendants((node, pos) => {
    switch (node.type.name) {
      case 'figure':
      case 'table_block': {
        const object = numbering.objects.get(String(node.attrs.id))
        if (!object || options.showCaptionNumbers === false) return true
        node.forEach((child, offset) => {
          if (child.type.name !== 'figure_caption' && child.type.name !== 'table_caption') return
          const at = pos + 1 + offset + 1
          const text = child.textContent.trim()
          // An empty caption is a place to write, not a printed "表 1": the
          // number is derived from the words next to it, and a caption with no
          // words has nothing to number yet. A caption that numbers itself
          // ("表 1 研究进度安排") keeps the author's number and gets no second
          // one, the same rule headings follow (`manualNumber.ts`).
          const widget = !text
            ? captionPlaceholder(object.kind === 'figure' ? (lang === 'en' ? 'Figure title' : '图题') : lang === 'en' ? 'Table title' : '表题')
            : startsWithManualCaptionNumber(text)
              ? null
              : captionPrefix(`${kindLabel(object.kind, lang)} ${object.number}`)
          if (!widget) return
          decorations.push(
            Decoration.widget(at, () => widget, {
              side: -1,
              // The prefix is a widget, so it must not interfere with typing.
              ignoreSelection: true
            })
          )
        })
        return true
      }
      case 'math_display': {
        const object = numbering.objects.get(String(node.attrs.id))
        if (!object) return true
        // The number goes on the node itself as an attribute, not as a widget
        // after it: a widget after a block lands *outside* the block's element
        // (and so outside the page), while a node decoration is merged into the
        // element the node view already owns.
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: 'math-display-row',
            'data-equation': equationNumber(object.number)
          })
        )
        return false
      }
      case 'math_inline':
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: 'math-inline-run',
            'data-latex': node.attrs.latex
          })
        )
        return false
      case 'citation': {
        const ids: string[] = node.attrs.ids ?? []
        const text = citationMarker(citation, ids, node.attrs.locator ?? null)
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: 'citation-run',
            'data-marker': text
          })
        )
        return false
      }
      case 'cross_ref': {
        const text = crossRefText(numbering, node.attrs.target ?? null, node.attrs.form ?? 'label', lang)
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: `cross-ref-run${text === '??' ? ' is-broken' : ''}`,
            'data-text': text
          })
        )
        return false
      }
      case 'heading': {
        const object = numbering.objects.get(String(node.attrs.id))
        // An unnumbered heading has nothing to print before its words; the
        // attribute would draw an empty number.
        const number = object?.number && node.attrs.numbered !== false ? object.number : ''
        if (!number) return true
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, { 'data-number': number })
        )
        return true
      }
      case 'toc': {
        // The list is the node's own rendering (see `tocNodeView`), not a
        // decoration: it has to react to every heading and be selectable as a
        // whole, which a node view does and a widget cannot.
        return false
      }
      case 'footnote': {
        // The number is the note's *place* in the text, not its id: a note
        // pasted in from an old document can arrive without an id (or with an
        // id it shares with the note it was copied from), and "the first entry
        // with this id" would then print the same number twice. Positional
        // numbering is also what every exporter counts by.
        footnoteCount += 1
        // The class merges into the node view's own element, so the number is
        // available to CSS as `attr(data-number)` without a per-note DOM write.
        // `is-caret` marks the note the caret is in, which is what draws the
        // faint wash saying "this is the note you are writing".
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            'data-number': String(footnoteCount),
            ...(caret === pos ? { class: 'is-caret' } : {})
          })
        )
        // A citation or an inline formula written inside a note is drawn from
        // its own decoration, so the walk has to enter the note's body.
        return true
      }
      default:
        return true
    }
  })

  // Suggestions: inserted text is tinted, deleted text is struck through. The
  // marks come from the schema, so the CSS can colour them by `data-author`.
  const insert = state.schema.marks.suggestion_insert
  const remove = state.schema.marks.suggestion_delete
  for (const type of [insert, remove]) {
    state.doc.descendants((node, pos) => {
      const mark = node.marks.find((candidate) => candidate.type === type)
      if (!mark) return true
      const deleted = type === remove
      const attrs = {
        class: deleted ? 'suggestion-delete' : 'suggestion-insert',
        'data-suggestion': String(mark.attrs.id ?? ''),
        'data-author': String(mark.attrs.author ?? ''),
        'data-time': String(mark.attrs.time ?? '')
      }
      // A mark on a block (a struck figure, a struck table) cannot become an
      // inline decoration — it wraps nodes, not characters. The block reads as
      // struck through `.we-block-deleted`; the mark's own `toDOM` is not used,
      // because wrapping a block in a `<del>` would build a DOM the browser
      // cannot lay out.
      if (node.isBlock && !node.isTextblock) {
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            ...attrs,
            class: `${attrs.class}${deleted ? ' we-block-deleted' : ' we-block-inserted'}`
          })
        )
        return false
      }
      decorations.push(Decoration.inline(pos, pos + node.nodeSize, attrs))
      return true
    })
  }

  // A deleted paragraph mark: the block that carries `suggestion_join` ends
  // where the next one begins. A widget draws the struck pilcrow at that end —
  // display only, nothing is added to the document.
  const join = state.schema.marks.suggestion_join
  if (join) {
    state.doc.descendants((node, pos) => {
      const mark = node.marks.find((candidate) => candidate.type === join)
      if (!mark || node.isText) return true
      const pilcrow = document.createElement('span')
      pilcrow.className = 'we-join-pilcrow'
      pilcrow.textContent = '¶'
      pilcrow.setAttribute('data-suggestion', String(mark.attrs.id ?? ''))
      pilcrow.setAttribute('data-author', String(mark.attrs.author ?? ''))
      pilcrow.contentEditable = 'false'
      decorations.push(Decoration.widget(pos + node.nodeSize - 1, pilcrow, { side: 1 }))
      return true
    })
  }

  return DecorationSet.create(state.doc, decorations)
}

/**
 * The marker a citation node shows.
 *
 * `formatCitations` returns the bracket alone (`[4]`); the node's own page
 * locator is appended by `withLocator`, which is the function the exporters use
 * too — the editor must not spell the locator itself, or `[4]42` in the editor
 * and `[4] 42` on paper would disagree.
 *
 * A cluster the module has not seen — a citation whose reference has not loaded
 * yet — falls back to `[?]`, so a broken citation is visible rather than silent.
 */
export function citationMarker(citation: FormattedCitation, ids: string[], locator: string | null): string {
  return withLocator(citation.markers[ids.join(',')] ?? '[?]', locator)
}

function captionPrefix(text: string): HTMLElement {
  const span = document.createElement('span')
  span.className = 'caption-prefix'
  span.textContent = `${text}　`
  span.contentEditable = 'false'
  return span
}

/** "表题" / "图题": what an empty caption says before the words arrive. */
function captionPlaceholder(text: string): HTMLElement {
  const span = document.createElement('span')
  span.className = 'caption-prefix caption-placeholder'
  span.textContent = text
  span.contentEditable = 'false'
  return span
}

export const decorationsKey = new PluginKey<DecorationSet>('decorations')

/**
 * The decoration plugin.
 *
 * `references` is read on every rebuild rather than captured: the shell can add
 * a paper to the library while a citation is on screen, and the marker numbers
 * must follow without the document changing.
 */
export function decorationsPlugin(getReferences: () => Reference[], options: DecorationOptions = {}): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: decorationsKey,
    state: {
      init: (_config, state) => buildDecorations(state, getReferences(), options),
      apply(tr, previous, old, newState) {
        // `references` can change without a transaction (the library picker
        // returns while the document is untouched), so the plugin also
        // recomputes when the caller says so. Only the `is-caret` class reads
        // the selection, and it changes only when the caret enters or leaves a
        // note — a walk up the ancestors — so moving the caret through a long
        // document still does not walk it.
        const forced = tr.getMeta(decorationsKey) === 'refresh'
        if (!tr.docChanged && !forced && caretFootnote(old) === caretFootnote(newState)) return previous
        return buildDecorations(newState, getReferences(), options)
      }
    },
    props: {
      decorations(state) {
        return decorationsKey.getState(state)
      }
    }
  })
}

// ---------------------------------------------------------------------------
// Node views
// ---------------------------------------------------------------------------

/** KaTeX for both inline and display formulas. */
export function renderMath(latex: string, display: boolean): HTMLElement {
  const holder = document.createElement(display ? 'div' : 'span')
  holder.className = display ? 'math-render is-display' : 'math-render is-inline'
  try {
    holder.innerHTML = katex.renderToString(latex, {
      throwOnError: false,
      displayMode: display,
      output: 'html',
      // The editor's font is the reader's, not KaTeX's own; `inherit` keeps the
      // formula visually part of the paragraph while its metrics stay KaTeX's.
      strict: 'ignore'
    })
  } catch (error) {
    holder.textContent = `$${latex}$`
    holder.classList.add('is-broken')
    holder.title = (error as Error).message
  }
  return holder
}

export type MathEditHandler = (position: number, latex: string, display: boolean) => void

/**
 * A math atom renders with KaTeX and opens the MathLive editor on click.
 *
 * The node itself has no editable content (`atom: true`), so the view is a
 * `NodeView` with an empty `dom` and a `contentDOM`; clicking it is what starts
 * editing, not a caret inside it.
 */
export function mathNodeView(display: boolean, onEdit: MathEditHandler) {
  return (node: PMNode, view: EditorView, getPos: () => number | undefined): NodeView => {
    const dom = document.createElement(display ? 'div' : 'span')
    dom.className = display ? 'math-atom is-display' : 'math-atom is-inline'
    dom.contentEditable = 'false'
    const render = (current: PMNode): void => {
      dom.replaceChildren(renderMath(String(current.attrs.latex ?? ''), display))
    }
    render(node)
    dom.addEventListener('click', (event) => {
      event.preventDefault()
      const pos = getPos()
      if (pos === undefined) return
      onEdit(pos, String(node.attrs.latex ?? ''), display)
    })
    void view
    const nodeView: NodeView = {
      dom,
      update(updated: PMNode) {
        if (updated.type !== node.type) return false
        render(updated)
        return true
      }
    }
    return nodeView
  }
}

/**
 * An image whose `src` goes through the shell before it is loaded.
 *
 * The document stores a path inside the draft's own folder (`assets/3f2a.png`),
 * because that is what every exporter needs; only the renderer knows how to turn
 * that into something the page can load (`aside://draft/…`, a blob URL). Doing
 * the translation here — rather than writing a resolved URL into the document —
 * is what keeps the saved file portable.
 */
export function imageNodeView(resolveSrc: (src: string) => string) {
  return (node: PMNode): NodeView => {
    const dom = document.createElement('img')
    const apply = (current: PMNode): void => {
      const src = String(current.attrs.src ?? '')
      dom.setAttribute('src', src ? resolveSrc(src) : '')
      dom.setAttribute('alt', String(current.attrs.alt ?? ''))
      const width = Number(current.attrs.width ?? 0)
      const height = Number(current.attrs.height ?? 0)
      if (width > 0) dom.setAttribute('width', String(width))
      else dom.removeAttribute('width')
      if (height > 0) dom.setAttribute('height', String(height))
      else dom.removeAttribute('height')
    }
    apply(node)
    return {
      dom,
      update(updated: PMNode) {
        if (updated.type !== node.type) return false
        apply(updated)
        return true
      }
    }
  }
}

/**
 * The table of contents: the headings as they are right now, read-only.
 *
 * A node view rather than a decoration because the list *is* the node's whole
 * appearance. It is `contentEditable = false` — the atom has no content to edit
 * — but selectable: Delete with the node selected removes it, exactly like a
 * figure.
 *
 * The entries are read from the view, and the editor calls the registered
 * `render` on every transaction: a heading typed three pages down changes this
 * list, and the node itself is not touched by that transaction, so relying on
 * ProseMirror's own `update` would leave the list stale.
 *
 * Numbers come from the same `numbering` the exporters run, so a list on screen
 * and a list in the .docx cannot disagree. Page numbers are the one thing
 * missing: they exist only once someone lays the pages out, which is why Word
 * asks to update the field and this surface prints none.
 */
export function tocNodeView(register: (render: () => void) => () => void) {
  return (_node: PMNode, view: EditorView): NodeView => {
    const dom = document.createElement('div')
    dom.className = 'toc-atom'
    dom.contentEditable = 'false'
    /** The list as last drawn; typing in a paragraph cannot change it. */
    let drawn = ''
    const render = (): void => {
      const state = view.state
      const numbering = numberingOf(state)
      const en = langOf(state.doc) === 'en'
      const entries: Array<{ level: number; text: string }> = []
      state.doc.forEach((block) => {
        if (block.type.name !== 'heading') return
        const id = String(block.attrs.id ?? '')
        const number = numbering.objects.get(id)?.number ?? ''
        // An unnumbered heading (摘要, 致谢) is still a section: the list shows
        // its words, with no number in front.
        entries.push({ level: Number(block.attrs.level ?? 1), text: block.textContent })
        if (number) entries[entries.length - 1].text = `${number}\u3000${entries[entries.length - 1].text}`
      })
      // The editor calls this on every transaction, and every keystroke in the
      // body rebuilds a list that did not change: one comparison instead of
      // twenty-four new elements, per character typed.
      const signature = `${en}\u0002${entries.map((entry) => `${entry.level}\u0000${entry.text}`).join('\u0001')}`
      if (signature === drawn) return
      drawn = signature
      const label = document.createElement('div')
      label.className = 'toc-label'
      label.textContent = en ? 'Contents' : '目录'
      if (!entries.length) {
        // A state, in the shape every empty list in the app has: what is
        // absent, one line, in the quiet tone.
        const empty = document.createElement('div')
        empty.className = 'toc-empty'
        empty.textContent = en ? 'No headings' : '暂无标题'
        dom.replaceChildren(label, empty)
        return
      }
      const list = document.createElement('ol')
      list.className = 'toc-list'
      for (const entry of entries) {
        const item = document.createElement('li')
        item.className = 'toc-entry'
        item.style.setProperty('--toc-level', String(Math.max(1, entry.level)))
        item.textContent = entry.text
        list.append(item)
      }
      dom.replaceChildren(label, list)
    }
    render()
    const off = register(render)
    return {
      dom,
      update(updated: PMNode) {
        if (updated.type.name !== 'toc') return false
        render()
        return true
      },
      destroy: off
    }
  }
}

/**
 * A footnote is written where it sits.
 *
 * The note body stays visible, small and quiet, right after its number — so the
 * author writes the note in the sentence it belongs to instead of opening a
 * dialog and losing the thread. `display: none` is deliberately not used: the
 * body is the node's contentDOM, and hiding it would leave ProseMirror mapping
 * a caret into an invisible element.
 *
 * The number itself is a decoration (`data-number`), so it follows an insertion
 * or deletion of an earlier note without the note being touched.
 */
export function footnoteNodeView() {
  // The factory shape is what `nodeViews` wants: (node, view, getPos) => NodeView.
  return (node: PMNode): NodeView => {
    const dom = document.createElement('span')
    dom.className = 'footnote-node'
    const body = document.createElement('span')
    body.className = 'footnote-body'
    dom.append(body)
    return {
      dom,
      contentDOM: body,
      update(updated: PMNode) {
        return updated.type === node.type
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Object ids
// ---------------------------------------------------------------------------

interface IdRepairState {
  /** The ids the document at the end of this transaction still needs. */
  repairs: IdRepair[]
}

/**
 * A plugin that hands out ids after the fact, on one rule.
 *
 * Both id rules have the same shape — find what needs a name, write it outside
 * the undo history — and the same reason for keeping the walk out of the typing
 * path, so the shape is written once here and the two rules differ only in what
 * they look for and in the steps that can bring such a node in.
 *
 * What is expensive is the walk, not the repair: a fifty-page manuscript holds
 * three thousand blocks, and this runs after every keystroke. So a transaction
 * is only looked at when its steps could have carried in a node that needs a
 * name, and a document that arrives with names missing (an old file) is walked
 * once when it is opened — `init` — rather than on every character typed into
 * it.
 */
function idRepairPlugin(
  key: PluginKey<IdRepairState>,
  find: (doc: PMNode) => IdRepair[],
  mayBring: (tr: Transaction) => boolean
): Plugin<IdRepairState> {
  return new Plugin<IdRepairState>({
    key,
    state: {
      init: (_config, state) => ({ repairs: find(state.doc) }),
      apply(tr, previous, _oldState, newState) {
        if (!tr.docChanged) return previous
        // The repair's own transaction: it is what makes the document clean.
        if (tr.getMeta(key)) return { repairs: [] }
        // Nothing to finish and nothing brought in: the ids are as they were.
        if (!previous.repairs.length && !mayBring(tr)) return previous
        // The positions of an earlier walk are stale after this edit, and a
        // half-repaired document must not be left that way.
        return { repairs: find(newState.doc) }
      }
    },
    appendTransaction(transactions, _oldState, newState) {
      if (transactions.some((tr) => tr.getMeta(key))) return null
      const repairs = key.getState(newState)?.repairs ?? []
      if (!repairs.length) return null
      const tr = newState.tr
      // The positions come from a walk of the *new* document, so no mapping is
      // needed; applying from the end keeps them valid.
      for (const { pos, id } of [...repairs].sort((a, b) => b.pos - a.pos)) {
        tr.setNodeMarkup(pos, undefined, { ...newState.doc.nodeAt(pos)?.attrs, id })
      }
      // The author did not make this edit: ⌘Z on a paste should take the pasted
      // thing away, not rename it first.
      tr.setMeta('addToHistory', false)
      tr.setMeta(key, 'repaired')
      return tr
    }
  })
}

// ---------------------------------------------------------------------------
// Object ids
// ---------------------------------------------------------------------------

export const footnoteIdsKey = new PluginKey<IdRepairState>('footnoteIds')

/**
 * Gives every object an id of its own, the moment it has none or repeats one.
 *
 * A note copied out of this editor and pasted back arrives with no id (the id
 * is not written to the DOM, so the clipboard cannot carry it), and a note that
 * was moved as a doc slice can arrive still wearing the id it had. A footnote's
 * number is positional, so neither breaks the rendering — but an id is what the
 * AI context and the history diff name a note by, and two of them sharing one
 * is a document `validate` reports. Repairing it here keeps one rule in one
 * place instead of asking every paste path to remember.
 *
 * Figures, tables and display equations are the same problem with a sharper
 * edge: their id is what prints their number and what a `cross_ref` points at,
 * and `validate` refuses to save a manuscript where one of them has none. They
 * are repaired by the same pass because the rule is the same one — an object
 * arriving from elsewhere needs a name that is not already taken.
 */
export function footnoteIdsPlugin(): Plugin<IdRepairState> {
  return idRepairPlugin(
    footnoteIdsKey,
    (doc) => idsToRepair(doc, (prefix) => newId(prefix)),
    mayBringObjectIds
  )
}

// ---------------------------------------------------------------------------
// Heading ids
// ---------------------------------------------------------------------------

export const headingIdKey = new PluginKey<IdRepairState>('headingIds')

/**
 * Gives a heading an id as soon as it exists, and keeps one id to one heading.
 *
 * The first rule is why the plugin exists: a heading typed with `# ` can be
 * cross-referenced immediately. The second is a guard against the ways a
 * document gets two of the same name — a pasted section, a drop, a redo — where
 * `validate` counts the repeat as an error and the manuscript stops saving.
 *
 * Order decides which one keeps the name: the first heading in the document does,
 * because that is the section a `cross_ref` made before the copy appeared points
 * at.
 */
export function headingIdsPlugin(): Plugin<IdRepairState> {
  return idRepairPlugin(
    headingIdKey,
    (doc) => headingIdsToRepair(doc, (prefix) => newId(prefix)),
    mayBringHeadingIds
  )
}
