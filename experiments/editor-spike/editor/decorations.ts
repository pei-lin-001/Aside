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
import { Node as PMNode, type Schema } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView, type NodeView } from 'prosemirror-view'
import {
  citationClusterText,
  crossRefText,
  equationNumber,
  kindLabel,
  numberDocument,
  type Lang,
  type Numbering
} from '../schema/numbering.ts'
import katex from 'katex'
import { newId } from '../schema/schema.ts'
import { assignHeadingIds } from './keys.ts'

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
  /** Highlight the caret's footnote so its body can be edited in place. */
  expandFootnote?: boolean
}

/**
 * The decorations for a document.
 *
 * Widget decorations are used for the things that are *not* in the JSON: the
 * "图 3" prefix and the "(2)" beside an equation. Putting a number in the
 * document would make it impossible to keep right.
 */
export function buildDecorations(state: EditorState, options: DecorationOptions = {}): DecorationSet {
  const numbering = numberingOf(state)
  const lang = langOf(state.doc)
  const decorations: Decoration[] = []

  state.doc.descendants((node, pos) => {
    switch (node.type.name) {
      case 'figure':
      case 'table_block': {
        const object = numbering.objects.get(String(node.attrs.id))
        if (!object || options.showCaptionNumbers === false) return true
        node.forEach((child, offset) => {
          if (child.type.name !== 'figure_caption' && child.type.name !== 'table_caption') return
          const at = pos + 1 + offset + 1
          decorations.push(
            Decoration.widget(at, () => captionPrefix(`${kindLabel(object.kind, lang)} ${object.number}`), {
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
        const text = citationClusterText(numbering, ids, node.attrs.locator ?? null)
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
        if (!object || !object.number) return true
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, { 'data-number': object.number })
        )
        return true
      }
      case 'footnote': {
        const entry = numbering.footnotes.find((note) => note.id === node.attrs.id)
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: 'footnote-mark',
            'data-number': String(entry?.number ?? '?')
          })
        )
        return false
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
      decorations.push(
        Decoration.inline(pos, pos + node.nodeSize, {
          class: type === insert ? 'suggestion-insert' : 'suggestion-delete',
          'data-suggestion': String(mark.attrs.id ?? ''),
          'data-author': String(mark.attrs.author ?? ''),
          'data-time': String(mark.attrs.time ?? '')
        })
      )
      return true
    })
  }

  return DecorationSet.create(state.doc, decorations)
}

function captionPrefix(text: string): HTMLElement {
  const span = document.createElement('span')
  span.className = 'caption-prefix'
  span.textContent = `${text}　`
  span.contentEditable = 'false'
  return span
}

export const decorationsKey = new PluginKey<DecorationSet>('decorations')

export function decorationsPlugin(options: DecorationOptions = {}): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: decorationsKey,
    state: {
      init: (_config, state) => buildDecorations(state, options),
      apply(tr, previous, _old, newState) {
        if (!tr.docChanged && !tr.selectionSet) return previous
        return buildDecorations(newState, options)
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
 * A footnote shows its body only when the caret is inside it.
 *
 * Collapsed, it is the superscript number; focused, it is an inline box so the
 * author writes the note where it belongs instead of in a dialog.
 */
export function footnoteNodeView(schema: Schema) {
  void schema
  return (node: PMNode, view: EditorView, getPos: () => number | undefined) => {
    const dom = document.createElement('span')
    dom.className = 'footnote-node'
    const mark = document.createElement('sup')
    mark.className = 'footnote-ref'
    mark.contentEditable = 'false'
    const body = document.createElement('span')
    body.className = 'footnote-body'
    dom.append(mark, body)
    const sync = (current: PMNode): void => {
      const pos = getPos() ?? 0
      const { from, to } = view.state.selection
      const inside = from > pos && from <= pos + current.nodeSize
      dom.classList.toggle('is-open', inside)
      mark.textContent = ''
      mark.append(citationNumberSpan(String(current.attrs.id ?? '')))
      body.contentEditable = 'true'
    }
    sync(node)
    const nodeView: NodeView = {
      dom,
      contentDOM: body,
      update(updated: PMNode) {
        if (updated.type !== node.type) return false
        sync(updated)
        return true
      },
      selectNode() {
        dom.classList.add('is-selected')
      },
      deselectNode() {
        dom.classList.remove('is-selected')
      }
    }
    return nodeView
  }
}

function citationNumberSpan(id: string): HTMLElement {
  const span = document.createElement('span')
  span.dataset.footnoteId = id
  span.className = 'footnote-number'
  return span
}

// ---------------------------------------------------------------------------
// Heading ids
// ---------------------------------------------------------------------------

/**
 * Gives headings typed with `# ` an id as soon as they exist, so they can be
 * cross-referenced immediately.
 */
export const headingIdKey = new PluginKey('headingIds')

export function headingIdsPlugin(): Plugin {
  return new Plugin({
    key: headingIdKey,
    appendTransaction(transactions, _oldState, newState) {
      if (!transactions.some((tr) => tr.docChanged)) return null
      const missing = assignHeadingIds(newState.schema, newState.doc, () => newId('h'))
      if (!missing.length) return null
      const tr = newState.tr
      // The positions come from a walk of the *new* document, so no mapping is
      // needed; applying from the end keeps them valid.
      for (const { pos, id } of missing.reverse()) {
        tr.setNodeMarkup(pos, undefined, { ...newState.doc.nodeAt(pos)?.attrs, id })
      }
      tr.setMeta('addToHistory', false)
      return tr
    }
  })
}
