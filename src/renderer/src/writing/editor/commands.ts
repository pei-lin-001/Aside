/**
 * Editing, selection and suggestion commands — everything the editor UI calls.
 *
 * All of it operates on a `EditorState` and returns a `Transaction` (or a
 * command that returns a `Transaction`), so each piece is testable without a
 * DOM: `tests/editor.test.mjs` drives these directly.
 *
 * Suggestion mode is the interesting part. Two rules make it behave like a
 * reviewer's tracked changes rather than a text highlighter:
 *
 * 1. **Typing while recording** inserts the text with `suggestion_insert`, and
 *    — crucially — the *next* keystroke extends the same suggestion instead of
 *    starting a new one, so a typed sentence is one accept/reject decision.
 * 2. **Deleting while recording** never actually removes text: the deleted
 *    range gets `suggestion_delete`, and deleting more extends that mark. The
 *    document content is therefore never lost while a suggestion is pending.
 *
 * Accept/reject operate on a whole `id`, so a replacement (a deletion and an
 * insertion sharing one id) moves in one step, which is what a model-produced
 * "change this sentence" means.
 *
 * Every suggestion command is one undo step (`isolatedStep`): a decision must not
 * merge with the proposal it decides on, or with the typing that follows it.
 * "Accept all" settles the whole batch in one transaction for the same reason.
 */
import { canJoin } from 'prosemirror-transform'
import { Fragment, Mark, type MarkType, Node as PMNode, type NodeType, type ResolvedPos, type Schema } from 'prosemirror-model'
import { EditorState, Plugin, TextSelection, type Selection, type Transaction } from 'prosemirror-state'
import { liftTarget } from 'prosemirror-transform'
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list'
import {
  CellSelection,
  TableMap,
  addColumnAfter,
  addRowAfter,
  deleteTable,
  findTable,
  isInTable,
  mergeCells,
  removeColumn,
  removeRow,
  selectedRect,
  selectionCell,
  splitCell
} from 'prosemirror-tables'
import { newId } from '../../../../shared/writing/schema/schema.ts'
import { startsWithManualNumber } from '../../../../shared/writing/schema/manualNumber.ts'
import { isolatedStep } from './history.ts'

export interface SuggestionOptions {
  /** Who is recorded on new suggestion marks. */
  author: string
  /** ISO 8601; the caller supplies it so tests can pin a value. */
  time: string
}

/** The api the model-facing suggestion endpoint uses. */
export interface SuggestionRequest {
  from: number
  to: number
  /** Replacement text. Empty means "delete this range". */
  text: string
  author?: string
  time?: string
}

// ---------------------------------------------------------------------------
// Suggestion marks
// ---------------------------------------------------------------------------

export function suggestionMark(schema: Schema, kind: 'insert' | 'delete', options: SuggestionOptions, id?: string): Mark {
  return schema.marks[kind === 'insert' ? 'suggestion_insert' : 'suggestion_delete'].create({
    id: id ?? newId('sg'),
    author: options.author,
    time: options.time
  })
}

/**
 * Marks a range as deleted by the given suggestion.
 *
 * A range that is exactly one block (a figure, a table block, a formula, a
 * page break — what a `NodeSelection` on an atom produces) gets a *node* mark:
 * an inline mark cannot sit on a block, and striking the caption's words would
 * leave the picture in place. Every other range is struck inline as before.
 */
export function markDeleted(
  state: EditorState,
  from: number,
  to: number,
  options: SuggestionOptions,
  id?: string
): Transaction {
  const mark = suggestionMark(state.schema, 'delete', options, id)
  let tr = state.tr
  // Remove an existing insertion on the same range first: text cannot be both
  // inserted and deleted by the same reviewer.
  const block = blockAt(state.doc, from, to)
  if (block) {
    tr = tr.removeNodeMark(block.from, state.schema.marks.suggestion_insert)
    return tr.addNodeMark(block.from, mark).setMeta('addToHistory', true)
  }
  tr = tr.removeMark(from, to, state.schema.marks.suggestion_insert)
  tr = tr.addMark(from, to, mark)
  return tr.setMeta('addToHistory', true)
}

/**
 * The block that occupies exactly `from`–`to`, when it is not a textblock.
 *
 * `null` for a text range, and for a range that only covers part of a block:
 * those are struck inside their block, as they always were.
 */
export function blockAt(doc: PMNode, from: number, to: number): { from: number; node: PMNode } | null {
  if (to <= from) return null
  const node = doc.nodeAt(from)
  if (!node || node.nodeSize !== to - from) return null
  if (!node.isBlock || node.isTextblock) return null
  // A click selects the picture, but the *figure* is what the reader means —
  // and the figure is the object with a caption (and the one a mark can
  // describe). The same goes for a table's block.
  const $at = doc.resolve(from)
  const parent = $at.depth > 0 ? $at.parent : null
  if (parent && (parent.type.name === 'figure' || parent.type.name === 'table_block')) {
    return { from: $at.before($at.depth), node: parent }
  }
  return { from, node }
}

/**
 * The `suggestion_delete` mark touching a caret, if any.
 *
 * Both neighbours are checked: after one Backspace the caret sits *before* the
 * struck run, after a Delete it sits after it, and either way the next stroke
 * should extend the same suggestion.
 */
function findSuggestionAt(state: EditorState, pos: number): Mark | undefined {
  const type = state.schema.marks.suggestion_delete
  const from = Math.max(1, pos - 1)
  const to = Math.min(pos + 1, state.doc.content.size)
  let found: Mark | undefined
  state.doc.nodesBetween(from, to, (node) => {
    const mark = node.marks.find((candidate) => candidate.type === type)
    if (mark && !found) found = mark
  })
  return found
}

/**
 * Extends a pending deletion backwards, which is what pressing Backspace
 * repeatedly should do rather than creating one suggestion per character.
 */
export function extendDeletion(state: EditorState, options: SuggestionOptions, direction: 'back' | 'forward'): Transaction | null {
  const { from, to, empty } = state.selection
  if (!empty) {
    // A real selection: delete it as one suggestion.
    return markDeleted(state, from, to, options)
  }
  // `nodeBefore` is the *whole* adjacent text node, which — once a deletion is
  // marked — already contains the struck characters, so marking it again would
  // strike the entire run. One character is taken by offset instead.
  const start = direction === 'back' ? from - 1 : to
  const end = direction === 'back' ? from : to + 1
  if (start < 0 || end > state.doc.content.size) return null
  const $edge = state.doc.resolve(direction === 'back' ? start : to)
  // Only text can be struck through; an atom (a citation, a formula) is deleted
  // for real, which the caller does by falling back to the normal keymap.
  const atStart = state.doc.textBetween(start, Math.min(start + 1, state.doc.content.size))
  if (!atStart || atStart === '\n') return null
  void $edge
  // Reuse the id already present on the neighbouring struck text, so pressing
  // Backspace three times is one suggestion.
  // The id to reuse: whatever suggestion already covers the gap the caret is
  // touching. `rangeHasMark` is used rather than `nodeBefore`/`nodeAfter`
  // because ProseMirror splits text nodes at mark boundaries, so a neighbour can
  // be a single struck character with no other clue.
  const existing = findSuggestionAt(state, from)
  const tr = markDeleted(state, start, end, options, existing?.attrs.id)
  return tr.setSelection(TextSelection.create(tr.doc, start, start))
}

/**
 * Accept or reject every mark sharing `id`.
 *
 * The two marks move together because they share the id: accepting a
 * replacement drops the struck text and clears the mark from the new text;
 * rejecting does the opposite.
 */
export function resolveSuggestion(state: EditorState, id: string, decision: 'accept' | 'reject'): Transaction {
  return resolveSuggestions(state, [id], decision)
}

/**
 * Accept or reject a whole batch of suggestions in one transaction.
 *
 * One transaction, not one per suggestion: "accept all" is one decision the
 * reader made, so it must be one ⌘Z. Positions are collected first and applied
 * from the end backwards, which is what keeps the earlier ones valid while the
 * later ranges are deleted.
 */
export function resolveSuggestions(state: EditorState, ids: string[], decision: 'accept' | 'reject'): Transaction {
  const tr = state.tr
  const struck = state.schema.marks.suggestion_delete
  const inserted = state.schema.marks.suggestion_insert
  const wanted = new Set(ids)
  // The text this decision takes out of the document: struck text on accept,
  // inserted text on reject.
  const goes = decision === 'accept' ? struck : inserted
  const removes = (marks: readonly Mark[]): boolean =>
    marks.some((mark) => mark.type === goes && wanted.has(String(mark.attrs.id)))
  const ranges: Array<{ from: number; to: number; marks: readonly Mark[]; block?: true; node?: true }> = []
  state.doc.descendants((node, pos, parent) => {
    // A block carrying the mark itself (a figure, a table block, a formula):
    // the decision is about the block, so accepting a deletion takes the whole
    // node away and rejecting it takes the mark off. Its children are not
    // visited — the node's own mark is the decision.
    const onNode = node.marks.filter(
      (mark) => (mark.type === struck || mark.type === inserted) && wanted.has(String(mark.attrs.id))
    )
    if (node.isBlock && !node.isTextblock && onNode.length) {
      ranges.push({ from: pos, to: pos + node.nodeSize, marks: onNode, block: true, node: true })
      return false
    }
    // A block whose whole content goes is removed as a block, so no empty
    // paragraph (or empty list) is left behind. The parent keeps at least one
    // child: when all of them would go, the first stays and only its text goes.
    if (node.isBlock && parent && fullyRemoved(node, removes)) {
      const siblingStays = !fullyRemoved(parent, removes)
      if (siblingStays || parent.firstChild !== node) {
        ranges.push({ from: pos, to: pos + node.nodeSize, marks: [], block: true })
        return false
      }
    }
    for (const mark of node.marks) {
      if (!wanted.has(String(mark.attrs.id))) continue
      ranges.push({ from: pos, to: pos + node.nodeSize, marks: node.marks })
    }
    return true
  })
  // Apply from the end backwards, so earlier positions stay valid.
  for (const range of ranges.reverse()) {
    if (range.node) {
      // Accepting a struck block takes it out; rejecting an inserted one does
      // the same. The other decision only takes the mark off the block.
      const goesAway = range.marks.some(
        (mark) => (mark.type === struck && decision === 'accept') || (mark.type === inserted && decision === 'reject')
      )
      if (goesAway) tr.delete(range.from, range.to)
      else for (const mark of range.marks) tr.removeNodeMark(range.from, mark)
      continue
    }
    if (range.block) {
      tr.delete(range.from, range.to)
      continue
    }
    const deletion = range.marks.some((mark) => mark.type === struck)
    const insertion = range.marks.some((mark) => mark.type === inserted)
    if (decision === 'accept') {
      if (deletion) tr.delete(range.from, range.to)
      else if (insertion) tr.removeMark(range.from, range.to, inserted)
    } else {
      if (insertion) tr.delete(range.from, range.to)
      else if (deletion) tr.removeMark(range.from, range.to, struck)
    }
  }
  // Nothing found is not a decision: an empty transaction would still seal the
  // history group for something that did not happen.
  if (!ranges.length) return tr
  // Paragraph marks last: the struck words go first, so the blocks the joins
  // merge are the ones the reader ends up with. Applying from the end keeps the
  // earlier positions valid while later ones move.
  resolveJoins(tr, wanted, decision)
  fillEmptyContainers(tr)
  // The decision is not another edit: without this tag the recording plugin would
  // see the deletion it just made as the reader's writing — accepting a struck
  // figure would re-mark it with a new suggestion instead of taking it away.
  return isolatedStep(tr.setMeta('suggestionSynthetic', true))
}

/**
 * One decision over every pending suggestion, as one transaction.
 *
 * `null` when there is nothing to settle: the caller must not dispatch an empty
 * transaction just to say "全部接受" again, and the ids are read once so a
 * replacement (a deletion and an insertion under one id) counts as one item.
 */
export function resolveAllSuggestions(
  state: EditorState,
  decision: 'accept' | 'reject'
): Transaction | null {
  const ids = pendingSuggestions(state.doc).map((item) => item.id)
  if (!ids.length) return null
  return resolveSuggestions(state, ids, decision)
}

/**
 * Accepts or rejects the paragraph-mark deletions of one decision.
 *
 * Accepting joins the block carrying the mark to the one after it — that is the
 * paragraph mark going away, which is what Word does. Blocks that cannot merge
 * (a heading into a figure, two different list kinds) stay apart: the decision
 * about the words still stands, and `canJoin` is the schema's own answer.
 */
function resolveJoins(tr: Transaction, wanted: Set<string>, decision: 'accept' | 'reject'): void {
  const type = tr.doc.type.schema.marks.suggestion_join
  if (!type) return
  const found: Array<{ pos: number; mark: Mark }> = []
  tr.doc.descendants((node, pos) => {
    const mark = node.marks.find((candidate) => candidate.type === type && wanted.has(String(candidate.attrs.id)))
    if (mark) found.push({ pos, mark })
    return true
  })
  for (const { pos, mark } of found.reverse()) {
    const node = tr.doc.nodeAt(pos)
    if (!node) continue
    if (decision === 'reject') {
      tr.removeNodeMark(pos, mark)
      continue
    }
    const at = pos + node.nodeSize
    // The mark comes off before the join: joining keeps the first block's
    // marks, so leaving it on would hand the merged paragraph a paragraph mark
    // that no longer exists.
    tr.removeNodeMark(pos, mark)
    if (canJoin(tr.doc, at)) tr.join(at)
  }
}

/**
 * Puts a default block back into every container a decision emptied.
 *
 * Deleting the only paragraph of a footnote, or the last block of a document,
 * is a legitimate press — but a document, a note or a list item with nothing in
 * it is not a document the schema can write, so the removal is repaired with the
 * block the container would have put there itself.
 */
function fillEmptyContainers(tr: Transaction): void {
  // Collect first, insert from the end: a repair changes the positions of every
  // container after it, and walking a document while inserting into it would
  // repair the wrong places when a decision emptied more than one.
  const empty: Array<{ pos: number; type: NodeType }> = []
  tr.doc.descendants((node, pos) => {
    if (node.isTextblock || node.isLeaf || node.childCount > 0) return true
    const type = node.type.contentMatch.defaultType
    if (!type || !node.type.validContent(Fragment.from(type.create()))) return true
    empty.push({ pos, type })
    return true
  })
  for (const { pos, type } of empty.reverse()) tr.insert(pos + 1, type.create())
}

/** True when every piece of inline content under `node` is taken out by the decision. */
function fullyRemoved(node: PMNode, removes: (marks: readonly Mark[]) => boolean): boolean {
  if (!node.childCount) return false
  let all = true
  node.forEach((child) => {
    if (!all) return
    if (node.isTextblock) all = removes(child.marks)
    else all = fullyRemoved(child, removes)
  })
  return all
}

export interface PendingSuggestion {
  id: string
  author: string
  time: string
  /** Text that would disappear if accepted. */
  deleted: string
  /** Text that would appear if accepted. */
  inserted: string
  from: number
  to: number
}

/** All pending suggestions, grouped by id, in document order. */
export function pendingSuggestions(doc: PMNode): PendingSuggestion[] {
  // Asked more than once per transaction (the bar's badge, the review list, the
  // popover over the caret) and once per keystroke. A document node is
  // immutable, so the answer belongs to the node, not to the call.
  const cached = pendingCache.get(doc)
  if (cached) return cached
  const found = computePending(doc)
  pendingCache.set(doc, found)
  return found
}

/**
 * What a struck or inserted *block* is called in the review list.
 *
 * A block has no text of its own, and 「deleted: (empty)」 is not a decision
 * anyone can read: the caption is what tells two figures apart, so it travels
 * with the label.
 */
function blockLabel(node: PMNode): string {
  const caption = (name: string): string => {
    let text = ''
    node.forEach((child) => {
      if (child.type.name === name) text = child.textContent
    })
    return text
  }
  switch (node.type.name) {
    case 'figure':
      return `[图] ${caption('figure_caption')}`.trim()
    case 'table_block':
      return `[表] ${caption('table_caption')}`.trim()
    case 'math_display':
      return '[公式]'
    case 'toc':
      return '[目录]'
    case 'page_break':
      return '[分页]'
    case 'bullet_list':
    case 'ordered_list':
      return node.textContent
    default:
      return `[${node.type.name}]${node.textContent ? ` ${node.textContent}` : ''}`
  }
}

/** One walk per document node: see `pendingSuggestions`. */
const pendingCache = new WeakMap<PMNode, PendingSuggestion[]>()

function computePending(doc: PMNode): PendingSuggestion[] {
  const found = new Map<string, PendingSuggestion>()
  doc.descendants((node, pos) => {
    for (const mark of node.marks) {
      if (
        mark.type.name !== 'suggestion_delete' &&
        mark.type.name !== 'suggestion_insert' &&
        mark.type.name !== 'suggestion_join'
      )
        continue
      const id = String(mark.attrs.id ?? '')
      if (!id) continue
      const entry = found.get(id) ?? {
        id,
        author: String(mark.attrs.author ?? ''),
        time: String(mark.attrs.time ?? ''),
        deleted: '',
        inserted: '',
        from: pos,
        to: pos + node.nodeSize
      }
      // A paragraph mark is part of the deletion it travels with, never a
      // suggestion of its own: it adds no words to the entry.
      // A block carries its suggestion on itself: it has no `text`, so the
      // review list and the bubble read a name for it instead — 「[图] 图一」.
      const text =
        mark.type.name === 'suggestion_join' ? '' : node.isText ? node.text ?? '' : node.isBlock ? blockLabel(node) : ''
      if (mark.type.name === 'suggestion_delete') entry.deleted += text
      else if (mark.type.name === 'suggestion_insert') entry.inserted += text
      entry.from = Math.min(entry.from, pos)
      entry.to = Math.max(entry.to, pos + node.nodeSize)
      found.set(id, entry)
    }
    return true
  })
  return [...found.values()].sort((a, b) => a.from - b.from)
}

/**
 * The API the model's proposals go through: replace a range with new text,
 * recording both sides as one suggestion.
 *
 * Returns null when the range does not describe an editable text range — a
 * proposal must never destroy structure it does not understand.
 */
export function suggestReplacement(state: EditorState, request: SuggestionRequest): Transaction | null {
  const { from, to } = request
  if (from < 0 || to > state.doc.content.size || from > to) return null
  const $from = state.doc.resolve(from)
  const $to = state.doc.resolve(to)
  if (!$from.parent.isTextblock || !$to.parent.isTextblock) return null
  // One text block, always. A range that crossed a paragraph boundary would be
  // applied by `insertText` as a replacement of the boundary itself — that is,
  // it would silently merge two paragraphs, which no reviewer asked for.
  if ($from.parent !== $to.parent) return null
  const id = newId('sg')
  const options: SuggestionOptions = {
    author: request.author ?? '模型',
    time: request.time ?? new Date().toISOString()
  }
  let tr = state.tr
  // Existing inserts of the same author in the range are replaced, not stacked.
  tr = tr.removeMark(from, to, state.schema.marks.suggestion_insert)
  if (!request.text) {
    // A deletion only: the text stays where it is, struck through.
    if (to > from) tr = tr.addMark(from, to, suggestionMark(state.schema, 'delete', options, id))
    tr = tr.setMeta('suggestionSynthetic', true)
    return isolatedStep(tr).scrollIntoView()
  }
  // A replacement inserts the new text *before* the old and strikes the old, so
  // both halves stay visible until the author decides — the new sentence first,
  // then what it replaces, which is how a reviewer reads a rewrite.
  // `replaceWith` cannot be used: it deletes first, which loses the mark it was
  // meant to add.
  const insertMark = suggestionMark(state.schema, 'insert', options, id)
  tr = tr.insertText(request.text, from)
  tr = tr.addMark(from, from + request.text.length, insertMark)
  if (to > from) tr = tr.addMark(from + request.text.length, to + request.text.length, suggestionMark(state.schema, 'delete', options, id))
  // This transaction already decided which suggestion the new text belongs to.
  // Without the flag the recording plugin sees a ReplaceStep and tags the
  // inserted half with a *fresh* id, which turns one replacement into two
  // independent suggestions — one that inserts, one that deletes.
  tr = tr.setMeta('suggestionSynthetic', true)
  // One proposal is one undo step: ⌘Z after `suggest()` must take the whole
  // suggestion away, not merge it with the typing it interrupted.
  return isolatedStep(tr).scrollIntoView()
}

// ---------------------------------------------------------------------------
// Character formatting
// ---------------------------------------------------------------------------

/**
 * The mark that occupies the same slot as `name`, if it has one.
 *
 * 上标 and 下标 are two ways of writing the same thing — a raised or a lowered
 * character — so a character can carry one of them, never both. The schema does
 * not say so (`excludes` would also change what a pasted document parses to),
 * so the toggle is where the rule lives.
 */
const OPPOSITE: Record<string, string | undefined> = { sup: 'sub', sub: 'sup' }

/**
 * True when every inline node in `from`–`to` carries `type`.
 *
 * `rangeHasMark` answers the other question — is the mark *anywhere* in the
 * range — which is what the toolbar's pressed state wants and the opposite of
 * what a toggle wants: Word applies a mark to a mixed selection and only takes
 * it away from one that already has it everywhere.
 */
function rangeIsAllMarked(doc: PMNode, from: number, to: number, type: MarkType): boolean {
  let seen = false
  let all = true
  doc.nodesBetween(from, to, (node) => {
    if (!node.isText && !node.isInline) return true
    seen = true
    if (!node.marks.some((mark) => mark.type === type)) all = false
    return true
  })
  return seen && all
}

export function toggleMark(state: EditorState, name: string): Transaction | null {
  const type = state.schema.marks[name]
  if (!type) return null
  const oppositeName = OPPOSITE[name]
  const opposite = oppositeName ? state.schema.marks[oppositeName] : undefined
  const { from, to, empty } = state.selection
  if (empty) {
    // A collapsed cursor stores the stored mark for the *next* character; that
    // is ProseMirror's `storedMarks`, not a mark on nothing.
    const has = state.storedMarks?.some((mark) => mark.type === type)
    if (has) return state.tr.removeStoredMark(type)
    let tr = state.tr
    // The same one-slot rule, for the characters about to be typed.
    if (opposite) tr = tr.removeStoredMark(opposite)
    return tr.addStoredMark(type.create())
  }
  // One unformatted character and the whole selection takes the mark; only a
  // selection that is already formatted everywhere loses it.
  if (rangeIsAllMarked(state.doc, from, to, type)) return state.tr.removeMark(from, to, type)
  let tr = state.tr
  // Adding 上标 to text that is 下标 moves it out of that slot in one press.
  if (opposite) tr = tr.removeMark(from, to, opposite)
  return tr.addMark(from, to, type.create())
}

export function isMarkActive(state: EditorState, name: string): boolean {
  const type = state.schema.marks[name]
  if (!type) return false
  const { from, to, empty } = state.selection
  if (empty) {
    return Boolean(state.storedMarks?.some((mark) => mark.type === type)) ||
      Boolean(state.doc.resolve(from).marks().some((mark) => mark.type === type))
  }
  return state.doc.rangeHasMark(from, to, type)
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

/** The block node containing the cursor, and its position. */
export function currentBlock(state: EditorState): { node: PMNode; pos: number } | null {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth)
    if (node.isTextblock && node.type.name !== 'figure_caption' && node.type.name !== 'table_caption') {
      return { node, pos: $from.before(depth) }
    }
    if (node.type.name === 'figure_caption' || node.type.name === 'table_caption') {
      return { node, pos: $from.before(depth) }
    }
  }
  return null
}

/**
 * Sets a heading level, or turns the heading back into a paragraph.
 *
 * The id is created here, once, and kept across level changes: a cross
 * reference points at the section, not at its depth.
 *
 * A style applies to the whole selection, not only to the block the caret is
 * in — Word's rule, and the reason a reader who selects three paragraphs and
 * picks 标题 1 expects three headings. Only top-level body blocks (paragraphs
 * and headings) are in scope: the manuscript's title, a list item (whose first
 * child has to stay a paragraph) and a table answer to their own rules, so a
 * caret in one of those keeps the single-block behaviour below.
 *
 * The manuscript's title is one of the styles in the same menu: picking 正文 on
 * it makes it an ordinary paragraph (and the document then has no title, which
 * is a shape old manuscripts have), and picking a heading level makes it that
 * heading. `setTitle` is the other direction, for a manuscript written before
 * the title node existed.
 */
export function setHeading(state: EditorState, level: number | 0, options: { id?: string } = {}): Transaction | null {
  const block = currentBlock(state)
  if (!block) return null
  const { node, pos } = block
  const { $from, from, to } = state.selection
  if (
    $from.depth === 1 &&
    from !== to &&
    (node.type.name === 'paragraph' || node.type.name === 'heading')
  ) {
    return setHeadingAcrossSelection(state, level, options)
  }
  const tr = state.tr
  if (node.type.name === 'title') {
    if (level === 0) {
      tr.setBlockType(pos, pos + node.nodeSize, state.schema.nodes.paragraph)
      return tr
    }
    tr.setBlockType(pos, pos + node.nodeSize, state.schema.nodes.heading, {
      level,
      id: options.id ?? newId('h'),
      numbered: true
    })
    return tr
  }
  if (level === 0) {
    if (node.type.name !== 'heading') return null
    tr.setBlockType(pos, pos + node.nodeSize, state.schema.nodes.paragraph)
    return tr
  }
  if (node.type.name === 'heading') {
    const attrs = { ...node.attrs, level }
    tr.setNodeMarkup(pos, node.type, attrs)
  } else {
    tr.setBlockType(pos, pos + node.nodeSize, state.schema.nodes.heading, {
      level,
      id: options.id ?? newId('h'),
      numbered: true
    })
  }
  return tr
}

/**
 * The multi-block half of `setHeading`: every top-level paragraph and heading
 * the selection touches.
 *
 * The caret's own block always counts, even when the selection only reaches
 * its edge — a selection that starts at the very end of a paragraph is still a
 * selection the reader made in it.
 */
function setHeadingAcrossSelection(
  state: EditorState,
  level: number | 0,
  options: { id?: string }
): Transaction | null {
  const { $from, from, to } = state.selection
  const caretBlock = $from.before(1)
  const tr = state.tr
  let changed = false
  state.doc.forEach((child, offset) => {
    if (child.type.name !== 'paragraph' && child.type.name !== 'heading') return
    // `offset` is the position before the block; its content runs from one
    // past it to one short of its end.
    const start = offset + 1
    const end = offset + child.nodeSize - 1
    if (offset !== caretBlock && !(start < to && end > from)) return
    if (level === 0) {
      // 正文 leaves paragraphs alone; only headings have something to lose.
      if (child.type.name !== 'heading') return
      tr.setBlockType(offset, offset + child.nodeSize, state.schema.nodes.paragraph)
      changed = true
      return
    }
    if (child.type.name === 'heading') {
      tr.setNodeMarkup(offset, child.type, { ...child.attrs, level })
    } else {
      // The id is per section: `options.id` belongs to the block the reader
      // invoked the command from, the rest are new sections of their own.
      const id = offset === caretBlock && options.id ? options.id : newId('h')
      tr.setBlockType(offset, offset + child.nodeSize, state.schema.nodes.heading, {
        level,
        id,
        numbered: true
      })
    }
    changed = true
  })
  return changed ? tr : null
}

/** The document's title node, if it has one. */
export function titleNode(doc: PMNode): PMNode | null {
  const first = doc.firstChild
  return first && first.type.name === 'title' ? first : null
}

/**
 * The first block becomes the manuscript's title — the way in for a manuscript
 * written before the title node existed.
 *
 * Only a paragraph, and only when the document has no title: a heading has an
 * id other objects may point at, and turning it into a title would leave those
 * references pointing at nothing.
 */
export function setTitle(state: EditorState): Transaction | null {
  if (titleNode(state.doc)) return null
  const first = state.doc.firstChild
  if (!first || first.type.name !== 'paragraph') return null
  const { $from } = state.selection
  // The caret has to be in that first block: the menu offers the item only
  // there, and a command that acted on a different block than the one the
  // reader is typing in would be a surprise.
  if ($from.depth !== 1 || $from.index(0) !== 0) return null
  const tr = state.tr
  // A document needs a block besides its title, and the title is not one. While
  // `title` was a member of the `block` group, turning the manuscript's only line
  // into its title was enough; now it would leave `[title]`, which the schema
  // refuses — and `setBlockType` drops a step that does not fit, so the reader's
  // click did nothing at all. The empty line under the title is put back in the
  // same transaction, which is also why one ⌘Z takes the whole change back.
  if (state.doc.childCount === 1) tr.insert(first.nodeSize, state.schema.nodes.paragraph.create())
  // The first block starts at 0, not at 1: `setBlockType` takes the range
  // around the block, the same way `currentBlock` reports it.
  tr.setBlockType(0, first.nodeSize, state.schema.nodes.title)
  // The words did not move, so the caret keeps the offset it had — inside the
  // title now.
  return tr.setSelection(TextSelection.create(tr.doc, 1 + $from.parentOffset))
}

/** The heading at the caret, when the caret is in one. */
export function currentHeading(state: EditorState): PMNode | null {
  const block = currentBlock(state)
  return block && block.node.type.name === 'heading' ? block.node : null
}

/**
 * 编号 on a heading: off is 摘要, 参考文献, 致谢 — sections that stand outside the
 * count. The flag is an attribute, so switching it back renumbers the rest.
 */
export function setHeadingNumbered(state: EditorState, numbered: boolean): Transaction | null {
  const heading = currentHeading(state)
  if (!heading) return null
  const block = currentBlock(state)
  if (!block) return null
  return state.tr.setNodeMarkup(block.pos, heading.type, { ...heading.attrs, numbered })
}

/** True when the document already has its table of contents. */
export function hasToc(doc: PMNode): boolean {
  let found = false
  doc.forEach((child) => {
    if (child.type.name === 'toc') found = true
  })
  return found
}

/**
 * Inserts the table of contents after the block the caret is in.
 *
 * One per document, so an existing one means no transaction: the menu disables
 * the item, and a second entry point cannot make a second list. It is an atom
 * that holds nothing, so the transaction only ever adds a marker.
 */
export function insertToc(state: EditorState): Transaction | null {
  if (hasToc(state.doc)) return null
  const at = topLevelObjectPosition(state)
  const tr = state.tr.insert(at, state.schema.nodes.toc.create())
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at + 1, tr.doc.content.size))))
  return tr.scrollIntoView()
}

/** Wraps the selection in a bullet/ordered list, or lifts it out of one. */
export function toggleList(state: EditorState, ordered: boolean, dispatch?: (tr: Transaction) => void): boolean {
  const type = state.schema.nodes[ordered ? 'ordered_list' : 'bullet_list']
  const listItem = state.schema.nodes.list_item
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type === type) return liftListItem(listItem)(state, dispatch)
  }
  return wrapInList(type)(state, dispatch)
}

/**
 * Toggles a blockquote around the current block(s).
 *
 * `wrapIn` handles the wrap and the range bookkeeping; lifting back out uses
 * `liftTarget`, which only works from a range, so the resolved position is
 * widened to one first.
 */
export function toggleBlockquote(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const quote = state.schema.nodes.blockquote
  const { $from, $to } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type !== quote) continue
    const range = $from.blockRange($to)
    const target = range ? liftTarget(range) : null
    if (target === null) return false
    if (dispatch) dispatch(state.tr.lift(range as NonNullable<typeof range>, target).scrollIntoView())
    return true
  }
  const range = $from.blockRange($to)
  if (!range) return false
  if (dispatch) dispatch(state.tr.wrap(range, [{ type: quote }]).scrollIntoView())
  return true
}

/** Splits the current list item on Enter. */
export function splitItem(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  return splitListItem(state.schema.nodes.list_item)(state, dispatch)
}

/** Tab / Shift-Tab inside a list: nest or lift one item. */
export function sinkOrLiftItem(state: EditorState, direction: 'in' | 'out', dispatch?: (tr: Transaction) => void): boolean {
  const listItem = state.schema.nodes.list_item
  return direction === 'in' ? sinkListItem(listItem)(state, dispatch) : liftListItem(listItem)(state, dispatch)
}

// ---------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------

/** The two things a position is read from, so a transaction can be asked too. */
type PositionSource = { doc: PMNode; selection: Selection }

/**
 * Where a block-sized object goes: after the block the caret is in, inside the
 * nearest ancestor that can hold one.
 *
 * Inserting *at* the caret would put a figure inside the paragraph the reader
 * typed in, which the schema rejects — and would make the editor throw in the
 * middle of a paste.
 *
 * The walk is what makes a cell a place objects can go: `table_cell` and
 * `list_item` hold `paragraph block*`, so a figure inserted while the caret is
 * in one belongs to that cell or item, after the paragraph — Word puts it
 * there, and dropping it after the whole table (what `$from.after(1)` did) put
 * it where the author was not looking. A blockquote holds paragraphs only, so
 * the walk keeps climbing past it to the document.
 *
 * `outsideTable` is for the table itself: this editor does not nest tables, so
 * a table inserted from inside one goes after the outermost table instead.
 */
export function objectPosition(
  source: PositionSource,
  type: NodeType,
  options: { outsideTable?: boolean } = {}
): number {
  const { $from } = source.selection
  let depth = $from.depth
  if (options.outsideTable) {
    for (let candidate = depth; candidate > 0; candidate -= 1) {
      if ($from.node(candidate).type.name !== 'table_block') continue
      depth = candidate
      break
    }
  }
  // The nearest ancestor that accepts a block after the block we are in. A
  // cell or a list item does; a paragraph, a caption or a blockquote does not.
  for (let candidate = depth; candidate >= 1; candidate -= 1) {
    const parent = $from.node(candidate - 1)
    const index = $from.indexAfter(candidate - 1)
    if (parent.canReplaceWith(index, index, type)) return $from.after(candidate)
  }
  return source.doc.content.size
}

/**
 * The old, document-level position: after the top-level block the caret is in.
 *
 * The table of contents is the one object that stays there. It is a field over
 * the whole document, and putting one inside a table cell or a list item is
 * not what Word's 引用 → 目录 does.
 */
function topLevelObjectPosition(state: EditorState): number {
  const { $from } = state.selection
  return $from.depth >= 1 ? $from.after(1) : state.doc.content.size
}

export function insertFigure(state: EditorState, image: { src: string; alt: string; width: number; height: number }, id = newId('f')): Transaction {
  const figure = state.schema.nodes.figure.create({ id }, [
    state.schema.nodes.image.create(image),
    state.schema.nodes.figure_caption.create(null)
  ])
  return state.tr.insert(objectPosition(state, figure.type), figure).scrollIntoView()
}

export function insertTable(state: EditorState, rows = 3, columns = 3, id = newId('t')): Transaction {
  const { schema } = state
  const cell = (header: boolean): PMNode =>
    (header ? schema.nodes.table_header : schema.nodes.table_cell).createAndFill(null, [
      schema.nodes.paragraph.create()
    ]) as PMNode
  const tableRows: PMNode[] = []
  for (let r = 0; r < rows; r += 1) {
    const cells: PMNode[] = []
    for (let c = 0; c < columns; c += 1) cells.push(cell(r === 0))
    tableRows.push(schema.nodes.table_row.create(null, cells))
  }
  const block = schema.nodes.table_block.create({ id }, [
    schema.nodes.table_caption.create(),
    schema.nodes.table.create(null, tableRows)
  ])
  return state.tr.insert(objectPosition(state, block.type, { outsideTable: true }), block).scrollIntoView()
}

export function insertDisplayMath(state: EditorState, latex = '', id = newId('e')): Transaction {
  const node = state.schema.nodes.math_display.create({ id, latex })
  return state.tr.insert(objectPosition(state, node.type), node).scrollIntoView()
}

export function insertInlineMath(state: EditorState, latex = ''): Transaction {
  return state.tr.replaceSelectionWith(state.schema.nodes.math_inline.create({ latex })).scrollIntoView()
}

/** Inserts a footnote at the cursor and puts the caret inside it. */
export function insertFootnote(state: EditorState, text = ''): Transaction {
  const { schema } = state
  const node = schema.nodes.footnote.create({ id: newId('fn') }, [
    schema.nodes.paragraph.create(null, text ? [schema.text(text)] : [])
  ])
  // A selection is not the note's to eat: the marker belongs at the end of what
  // was selected, and the words stay, which is what Word does and what the
  // author meant by selecting them first.
  const at = state.selection.to
  const tr = state.tr.insert(at, node)
  // The footnote body starts right after the opening token.
  const inside = at + 2
  tr.setSelection(TextSelection.near(tr.doc.resolve(inside)))
  return tr.scrollIntoView()
}

export function insertCitation(state: EditorState, ids: string[], locator: string | null = null): Transaction {
  const node = state.schema.nodes.citation.create({ ids, locator, label: locator ? 'page' : null, prefix: null, suffix: null })
  return state.tr.replaceSelectionWith(node).scrollIntoView()
}

export function insertCrossRef(state: EditorState, target: string, form: 'label' | 'number' = 'label'): Transaction {
  const node = state.schema.nodes.cross_ref.create({ target, form })
  return state.tr.replaceSelectionWith(node).scrollIntoView()
}

/** Replaces the LaTeX of the selected formula, or inserts a new one. */
export function setMathLatex(state: EditorState, latex: string): Transaction | null {
  const { from, to } = state.selection
  const node = state.doc.nodeAt(from)
  if (node && (node.type.name === 'math_inline' || node.type.name === 'math_display')) {
    return state.tr.setNodeMarkup(from, undefined, { ...node.attrs, latex }).scrollIntoView()
  }
  if (from !== to) return null
  return insertInlineMath(state, latex)
}

// ---------------------------------------------------------------------------
// A document always ends where a caret can stand
// ---------------------------------------------------------------------------

/**
 * The blocks that hold no text of their own.
 *
 * A table, a figure, a display equation and the table of contents are the only
 * ones: their children are a grid, a picture, a formula, a list drawn from the
 * headings. A caret cannot be put after one of them, and clicked below the last
 * of them ProseMirror has nowhere to go.
 */
const OBJECT_BLOCKS = new Set(['table_block', 'figure', 'math_display', 'toc'])

/**
 * True when the last block is one a caret cannot sit after.
 *
 * A list or a quote is not one of them: its last paragraph takes the caret, and
 * Enter there starts the next item or lifts out — the trailing paragraph is what
 * a page keeps after an object, not after every block.
 */
function needsTrailingBlock(doc: PMNode): boolean {
  const last = doc.lastChild
  return Boolean(last) && OBJECT_BLOCKS.has(last!.type.name)
}

/** The document with an empty paragraph at the end when it needs one. */
export function endingWithParagraph(doc: PMNode, schema: Schema): PMNode {
  if (!needsTrailingBlock(doc)) return doc
  return doc.copy(doc.content.addToEnd(schema.nodes.paragraph.create()))
}

/**
 * Keeps the trailing paragraph through editing.
 *
 * `appendTransaction` rather than a key handler: a table inserted from the
 * menu, a figure dropped on the last line and a document opened with a table
 * at its end are the same problem, and only the transaction stream sees all of
 * them. It is not part of the undo history: the paragraph is the page's own
 * floor, not an edit the reader made.
 */
export function trailingParagraphPlugin(schema: Schema): Plugin {
  return new Plugin({
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((transaction) => transaction.docChanged)) return null
      if (!needsTrailingBlock(state.doc)) return null
      const transaction = state.tr.insert(
        state.doc.content.size,
        schema.nodes.paragraph.create()
      )
      transaction.setMeta('addToHistory', false)
      return transaction
    }
  })
}

/**
 * Headings that number themselves.
 *
 * The number in front of a heading is derived (`numbering.ts`), so a heading
 * whose own text starts with 第一章 / 1.1 / 一、 would be printed with a second
 * number in front of the first: 「1 第一章 绪论」, 「1.1 1.1 国内外研究现状」.
 * A hand-numbered heading is stored unnumbered the moment it is typed or pasted,
 * which leaves the author's own number as the only one on the page.
 *
 * An appended transaction rather than an input rule: the text arrives keystroke
 * by keystroke, so there is no single moment to hook, and a pasted Markdown
 * heading never passes an input rule at all.
 */
export function handNumberedHeadings(
  doc: PMNode
): Array<{ pos: number; id: unknown; text: string }> {
  const found: Array<{ pos: number; id: unknown; text: string }> = []
  doc.descendants((node, pos) => {
    if (
      node.type.name === 'heading' &&
      node.attrs.numbered !== false &&
      startsWithManualNumber(node.textContent)
    ) {
      found.push({ pos, id: node.attrs.id, text: node.textContent })
    }
    return true
  })
  return found
}

/** What each heading said before the transaction, by id. */
function headingTexts(doc: PMNode): Map<unknown, string> {
  const texts = new Map<unknown, string>()
  doc.forEach((node) => {
    if (node.type.name === 'heading' && node.attrs.id) texts.set(node.attrs.id, node.textContent)
  })
  return texts
}

export function manualNumberingPlugin(): Plugin {
  return new Plugin({
    appendTransaction(transactions, oldState, state) {
      if (!transactions.some((transaction) => transaction.docChanged)) return null
      // Only a heading whose *words* changed is re-judged: switching 编号 back on
      // in the format bar is the author's decision and keeps its effect until
      // the text itself is edited again.
      const before = headingTexts(oldState.doc)
      const found = handNumberedHeadings(state.doc).filter(
        ({ id, text }) => before.get(id) !== text
      )
      if (!found.length) return null
      const transaction = state.tr
      // The positions come from a walk of the new document, so no mapping is
      // needed; applying from the end keeps them valid.
      for (const { pos } of found.reverse()) {
        const node = state.doc.nodeAt(pos)
        transaction.setNodeMarkup(pos, undefined, { ...node?.attrs, numbered: false })
      }
      transaction.setMeta('addToHistory', false)
      return transaction
    }
  })
}

// ---------------------------------------------------------------------------
// Table commands
// ---------------------------------------------------------------------------

/**
 * Deletes the whole `table_block`: the caption, the table, the block.
 *
 * `prosemirror-tables`' own `deleteTable` deletes the table *node* and lets the
 * change fit, which in this schema (`table_block: 'table_caption table'`) fits a
 * new empty table back in — 删除表格 cleared the cells and left the block. The
 * reader asked for the table to be gone, caption and all, so the block goes; the
 * document is then repaired with one empty paragraph when nothing is left, and
 * the caret lands on the nearest text where the block was.
 */
export function deleteTableBlock(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const $from = state.selection.$from
  const found = findTable($from)
  if (!found) return false
  let blockDepth = -1
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth) !== found.node) continue
    if ($from.node(depth - 1).type.name === 'table_block') blockDepth = depth - 1
    break
  }
  // A table that is not inside a `table_block` is not this command's to delete.
  if (blockDepth < 0) return false
  if (!dispatch) return true
  const start = $from.before(blockDepth)
  const end = start + $from.node(blockDepth).nodeSize
  const tr = state.tr.delete(start, end)
  if (tr.doc.childCount === 0) tr.insert(0, state.schema.nodes.paragraph.create())
  const landing = Math.max(1, Math.min(start, tr.doc.content.size - 1))
  tr.setSelection(TextSelection.near(tr.doc.resolve(landing), -1))
  dispatch(tr.scrollIntoView())
  return true
}

/**
 * The rows (or columns) a 删除行 / 删除列 acts on, or null outside a table.
 *
 * `prosemirror-tables`' own `deleteRow` / `deleteColumn` delete
 * `selectedRect(state)`, and for a caret inside a merged cell that rectangle is
 * the whole merge: a cell spanning two rows made 删除行 delete both rows, a cell
 * spanning two columns made 删除列 delete both columns — with their neighbours'
 * words and all (the table audit's findings 4 and 5). Word deletes the line the
 * reader pointed at and lets the merge shrink: one row for a caret, the bounding
 * rectangle for a cell selection — which is exactly what is drawn as selected,
 * so what disappears is what the reader saw highlighted.
 *
 * `from` / `to` are in the table's own grid (`to` exclusive), `size` is the
 * table's height or width, so a range covering all of it is the "delete the
 * whole table" case the caller already handles.
 */
interface TableLines {
  rect: ReturnType<typeof selectedRect>
  from: number
  to: number
  size: number
}

/** The index of the row a document position stands in, counted in table rows. */
function rowAt($pos: ResolvedPos): number | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.spec.tableRole === 'row') return $pos.index(depth - 1)
  }
  return null
}

function tableLines(state: EditorState, axis: 'row' | 'column'): TableLines | null {
  if (!isInTable(state)) return null
  const rect = selectedRect(state)
  const map = rect.map
  const size = axis === 'row' ? map.height : map.width
  if (state.selection instanceof CellSelection) {
    return axis === 'row'
      ? { rect, from: rect.top, to: rect.bottom, size }
      : { rect, from: rect.left, to: rect.right, size }
  }
  // A caret points at the line it is drawn on, not at every line its cell
  // covers: that difference is the whole fix.
  if (axis === 'row') {
    const row = rowAt(state.selection.$head)
    return row === null ? null : { rect, from: row, to: row + 1, size }
  }
  // A column is the one the caret's own cell starts in; a merged cell keeps
  // its words and gives up one column, which is what `removeColumn` does with
  // the span.
  const cell = selectionCell(state)
  const column = map.colCount(cell.pos - rect.tableStart)
  return { rect, from: column, to: column + 1, size }
}

/**
 * Deletes exactly the rows (columns) `tableLines` named, one at a time from the
 * end so the positions of the earlier ones stay valid.
 *
 * The library's per-line primitives already do the merge arithmetic the reader
 * expects — a span crossing the deleted line loses one row/column, a cell whose
 * own start line goes is copied into the next one — so only the range is ours.
 */
function deleteLines(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, axis: 'row' | 'column', lines: TableLines): boolean {
  if (!dispatch) return true
  const remove = axis === 'row' ? removeRow : removeColumn
  const transaction = state.tr
  for (let index = lines.to - 1; ; index -= 1) {
    remove(transaction, lines.rect, index)
    if (index === lines.from) break
    // Every removal moved what is under it, so the next one needs the table as
    // it now stands (the same loop `deleteRow` / `deleteColumn` run).
    const table = transaction.doc.nodeAt(lines.rect.tableStart - 1)
    if (!table) throw new RangeError('No table found')
    lines.rect.table = table
    lines.rect.map = TableMap.get(table)
  }
  dispatch(transaction.scrollIntoView())
  return true
}

/** 删除表格: the whole block, caption included. */
export function deleteTableCommand(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  return deleteTableBlock(state, dispatch) || deleteTable(state, dispatch)
}

/** 删除列: the column, or the table when it is the last one. */
export function deleteColumnOrTable(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const lines = tableLines(state, 'column')
  if (!lines) return false
  if (lines.from === 0 && lines.to >= lines.size) return deleteTableCommand(state, dispatch)
  return deleteLines(state, dispatch, 'column', lines)
}

/** 删除行: the row, or the table when it is the last one. */
export function deleteRowOrTable(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const lines = tableLines(state, 'row')
  if (!lines) return false
  if (lines.from === 0 && lines.to >= lines.size) return deleteTableCommand(state, dispatch)
  return deleteLines(state, dispatch, 'row', lines)
}

export const tableCommands = {
  addRow: (state: EditorState) => runTableCommand(state, addRowAfter),
  addColumn: (state: EditorState) => runTableCommand(state, addColumnAfter),
  deleteRow: (state: EditorState) => runTableCommand(state, deleteRowOrTable),
  deleteColumn: (state: EditorState) => runTableCommand(state, deleteColumnOrTable),
  deleteTable: (state: EditorState) => runTableCommand(state, deleteTableCommand),
  merge: (state: EditorState) => runTableCommand(state, mergeCells),
  split: (state: EditorState) => runTableCommand(state, splitCell)
}

function runTableCommand(state: EditorState, command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean): Transaction | null {
  let result: Transaction | null = null
  const handled = command(state, (tr) => {
    result = tr
  })
  return handled ? result : null
}

// ---------------------------------------------------------------------------
// Paste / drop of images
// ---------------------------------------------------------------------------

/**
 * Converts a data-URL image into a figure, for pasting and dropping.
 *
 * Width and height come from the caller (the browser decodes the image before
 * this runs) so the schema stores real dimensions — the exporters scale against
 * them, and a width of 0 would make Word guess.
 */
export function figureFromImage(src: string, alt: string, width: number, height: number): { type: string; attrs: Record<string, unknown>; content: unknown[] } {
  return {
    type: 'figure',
    attrs: { id: newId('f') },
    content: [
      { type: 'image', attrs: { src, alt, width, height } },
      { type: 'figure_caption', content: [] }
    ]
  }
}

/** True when the caret sits in a table cell (the table menu is enabled). */
export function inTable(state: EditorState): boolean {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const role = $from.node(depth).type.spec.tableRole
    if (role === 'cell' || role === 'header_cell') return true
  }
  return false
}

/** A consecutive run of suggestions sharing an author, for the "accept all" action. */
export function suggestionsByAuthor(doc: PMNode): Map<string, PendingSuggestion[]> {
  const byAuthor = new Map<string, PendingSuggestion[]>()
  for (const suggestion of pendingSuggestions(doc)) {
    const list = byAuthor.get(suggestion.author) ?? []
    list.push(suggestion)
    byAuthor.set(suggestion.author, list)
  }
  return byAuthor
}


