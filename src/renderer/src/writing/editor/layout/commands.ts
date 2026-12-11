/**
 * Paragraph and block layout commands — the frozen contract the toolbar, the
 * keymap and the exporters import.
 *
 * Three decisions live here, and only these three: text alignment, the
 * first-line indent, and the left indent of a block of body text; plus the
 * alignment of a picture, table or display equation, and the page break. Font,
 * size, colour and line-height are still the export layout's, because a
 * manuscript stores what a thing is (schema.ts, rule 1).
 *
 * A command is written against `EditorState` and returns a `Command`, so the
 * page toolbar, a keyboard shortcut and a test all reach the same code. One
 * transaction per command means one undo step; like the other block commands
 * (`setHeading`, `toggleList`) a layout change applies directly and records no
 * suggestion — an undecided edit is about words, and "this paragraph is centred"
 * is not a word a reviewer can accept or reject on a paragraph that is itself
 * proposed. The format bar shows the command as unavailable while a suggestion
 * is being recorded.
 *
 * Positions come from a walk of the document, not from the selection's anchors,
 * because a selection can start and end in the middle of two paragraphs: every
 * block whose range the selection touches is a target, which is what Word does
 * with a multi-paragraph selection.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state'

export type ParaAlign = 'justify' | 'left' | 'center' | 'right'
export type BlockAlign = 'center' | 'left' | 'right'

/** The paragraph-like blocks that carry alignment and indents. */
const TEXT_BLOCKS = new Set(['paragraph', 'heading', 'title'])
/** The atom blocks that carry an alignment of their own. */
const OBJECT_BLOCKS = new Set(['figure', 'table_block', 'math_display'])

const PARA_ALIGNS = new Set<string>(['justify', 'left', 'center', 'right'])

const paraAlignOf = (value: unknown): ParaAlign | null =>
  typeof value === 'string' && PARA_ALIGNS.has(value) ? (value as ParaAlign) : null

export interface LayoutTarget {
  node: PMNode
  /** Position in front of the node, as `setNodeMarkup` takes it. */
  pos: number
}

/**
 * Every block the selection touches, in document order.
 *
 * A cursor in a paragraph touches that paragraph; a selection from mid-paragraph
 * to mid-paragraph touches both. Blocks inside a list item or a table cell are
 * found too, because `nodesBetween` visits them and the schema lets them carry
 * the same attributes.
 */
export function layoutTargets(state: EditorState): LayoutTarget[] {
  const { from, to } = state.selection
  const out: LayoutTarget[] = []
  const seen = new Set<number>()
  state.doc.nodesBetween(from, to === from ? from : to, (node, pos) => {
    const name = node.type.name
    if (!TEXT_BLOCKS.has(name) && !OBJECT_BLOCKS.has(name)) return true
    // `nodesBetween` reports the blocks that *contain* the range, including a
    // block the caret merely touches at its boundary. Only blocks the selection
    // actually reaches are targets: a caret at the end of one paragraph must not
    // restyle the heading above it.
    const start = pos
    const end = pos + node.nodeSize
    const touches = from === to ? from > start && from < end : from < end && to > start
    if (!touches) return true
    if (seen.has(pos)) return false
    seen.add(pos)
    out.push({ node, pos })
    // An object block holds no text; its children are not targets.
    return !OBJECT_BLOCKS.has(name)
  })
  return out
}

/** The block a caret or selection starts in, for `layoutAt`. */
function blockAtCaret(state: EditorState): LayoutTarget | null {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth)
    const name = node.type.name
    if (TEXT_BLOCKS.has(name) || OBJECT_BLOCKS.has(name)) {
      return { node, pos: depth === 1 ? $from.before(1) : $from.before(depth) }
    }
  }
  // An atom selected as a node (clicking a figure with the selection tool).
  const selected = state.doc.nodeAt(state.selection.from)
  if (selected && OBJECT_BLOCKS.has(selected.type.name)) {
    return { node: selected, pos: state.selection.from }
  }
  return null
}

/** Applies one attribute to every paragraph-like block in the selection. */
function applyTextAttr(
  key: 'align' | 'indentFirst' | 'indentLeft',
  pick: (current: LayoutTarget['node']) => unknown
): Command {
  return (state, dispatch) => {
    const targets = layoutTargets(state).filter((target) => TEXT_BLOCKS.has(target.node.type.name))
    if (!targets.length) return false
    const changes = targets
      .map((target) => ({ target, value: pick(target.node) }))
      .filter(({ target, value }) => target.node.attrs[key] !== value)
    if (!changes.length) return false
    if (dispatch) {
      const tr = state.tr
      for (const { target, value } of changes)
        tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, [key]: value })
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

/**
 * Alignment for the selected paragraphs, headings and titles.
 *
 * A selection made only of a figure, table or display equation gets that
 * object's alignment instead; `justify` has no meaning for a block object, so
 * the command refuses rather than silently centring it. `null` puts paragraphs
 * back on the layout's alignment.
 */
export function setParagraphAlign(align: ParaAlign | null): Command {
  return (state, dispatch) => {
    const targets = layoutTargets(state)
    const paragraphs = targets.filter((target) => TEXT_BLOCKS.has(target.node.type.name))
    const objects = targets.filter((target) => OBJECT_BLOCKS.has(target.node.type.name))
    if (!paragraphs.length && !objects.length) return false
    const objectAlign: BlockAlign | null =
      align === null ? 'center' : align === 'justify' ? null : align
    if (objects.length && !objectAlign) return false
    const tr = state.tr
    let changed = false
    for (const target of paragraphs) {
      if (target.node.attrs.align === align) continue
      tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, align })
      changed = true
    }
    for (const target of objects) {
      if (target.node.attrs.align === objectAlign) continue
      tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, align: objectAlign })
      changed = true
    }
    if (!changed) return false
    if (dispatch) dispatch(tr.scrollIntoView())
    return true
  }
}

/** First-line indent on (`true`), off (`false`), or back to the layout (`null`). */
export function setFirstLineIndent(on: boolean | null): Command {
  return applyTextAttr('indentFirst', () => on)
}

/**
 * One step wider (`1`) or narrower (`-1`) left indent, in units of two hanzi,
 * clamped to 0–4. The step is taken from the first target, so a selection that
 * mixes values moves together instead of jumping to the first block's number.
 */
export function changeLeftIndent(delta: 1 | -1): Command {
  return (state, dispatch) => {
    const targets = layoutTargets(state).filter((target) => TEXT_BLOCKS.has(target.node.type.name))
    if (!targets.length) return false
    const current = Math.min(4, Math.max(0, Math.round(Number(targets[0].node.attrs.indentLeft) || 0)))
    const next = Math.min(4, Math.max(0, current + delta))
    if (next === current) return false
    if (dispatch) {
      const tr = state.tr
      for (const target of targets) {
        if (Number(target.node.attrs.indentLeft) === next) continue
        tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, indentLeft: next })
      }
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

/**
 * A page break after the block the caret is in, with the caret moved past it so
 * the next keystroke starts the new page.
 *
 * The break is inserted in the block's own parent: after a paragraph in a list
 * item it splits that item (a page break inside a list is legal), and after a
 * top-level block in the body it starts the next page of the document.
 */
export function insertPageBreak(): Command {
  return (state, dispatch) => {
    const target = blockAtCaret(state)
    if (!target) return false
    const { $from } = state.selection
    if ($from.depth < 1) return false
    const at = target.pos + target.node.nodeSize
    if (at > state.doc.content.size) return false
    if (!dispatch) return true
    const tr = state.tr.insert(at, state.schema.nodes.page_break.create())
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at + 1, tr.doc.content.size))))
    dispatch(tr.scrollIntoView())
    return true
  }
}

export interface LayoutInfo {
  align: ParaAlign | BlockAlign | null
  indentFirst: boolean | null
  indentLeft: number
  block: 'paragraph' | 'heading' | 'figure' | 'table' | 'math' | null
}

/** What the block at the caret is set to, for the toolbar's pressed states. */
export function layoutAt(state: EditorState): LayoutInfo {
  const target = blockAtCaret(state)
  if (!target) return { align: null, indentFirst: null, indentLeft: 0, block: null }
  const name = target.node.type.name
  if (name === 'paragraph' || name === 'heading' || name === 'title') {
    return {
      align: paraAlignOf(target.node.attrs.align),
      indentFirst:
        target.node.attrs.indentFirst === true
          ? true
          : target.node.attrs.indentFirst === false
            ? false
            : null,
      indentLeft: Math.min(4, Math.max(0, Math.round(Number(target.node.attrs.indentLeft) || 0))),
      block: name === 'heading' ? 'heading' : name === 'title' ? 'paragraph' : 'paragraph'
    }
  }
  const block =
    name === 'figure' ? 'figure' : name === 'table_block' ? 'table' : name === 'math_display' ? 'math' : null
  const align = (name === 'figure' || name === 'table_block' || name === 'math_display'
    ? (target.node.attrs.align as BlockAlign)
    : null) ?? 'center'
  return { align, indentFirst: null, indentLeft: 0, block }
}

/**
 * Whether a layout command would change anything, for enabling toolbar buttons
 * without dispatching. `false` from a command already means "nothing to do".
 */
export function canLayout(state: EditorState): boolean {
  return layoutTargets(state).length > 0
}

/** The transaction a command would produce, for tests and for the API layer. */
export function transactionOf(command: Command, state: EditorState): Transaction | null {
  let result: Transaction | null = null
  const applied = command(state, (tr) => {
    result = tr
  })
  return applied ? result : null
}
