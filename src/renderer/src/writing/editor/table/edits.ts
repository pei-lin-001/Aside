/**
 * The two edits the edges of a table offer: a row below the last one, a column
 * after the last one.
 *
 * Word reaches both from the pointer hanging at the table's bottom or right
 * edge, and the row also from Tab in the last cell. They are the same two
 * commands prosemirror-tables already has, asked from the end of the table
 * rather than from wherever the caret happens to be, and each leaves the caret
 * somewhere useful: a new row is where the author keeps typing, a new column is
 * empty so the caret stays on the words it was on.
 *
 * Each edit is closed on its own (`closeHistory`): adding a row and then a
 * column is two undos, not one. History groups edits that touch neighbouring
 * ranges, which is what makes typing one step and would make these two one as
 * well.
 *
 * Pure (documents and transactions only), so `tests/writingTable.test.mjs` can
 * check the rows, columns and caret without a browser.
 */
import { closeHistory } from 'prosemirror-history'
import type { Node as PMNode } from 'prosemirror-model'
import { TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import { addColumnAfter, addRowAfter, findTable, TableMap } from 'prosemirror-tables'
import { objectPosition } from '../commands.ts'

/** A command's transaction, or null when the command cannot run here. */
function applyCommand(
  state: EditorState,
  command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean
): Transaction | null {
  let result: Transaction | null = null
  command(state, (tr) => {
    result = tr
  })
  return result
}

/** Where a caret can stand inside the first cell of the table's last row. */
function lastRowTextStart(tablePos: number, table: PMNode): number {
  let offset = 0
  for (let index = 0; index < table.childCount - 1; index += 1) offset += table.child(index).nodeSize
  // Table content start, the last row, its first cell, that cell's paragraph.
  return tablePos + 1 + offset + 3
}

/**
 * A row after the last one, with the caret in the first cell of the new row.
 *
 * The row is added from a caret inside the last row's first cell so that
 * prosemirror-tables inserts on the side that keeps merges intact; where the
 * selection was before does not matter, the command is about the table's end.
 */
export function appendRowAtEnd(state: EditorState): Transaction | null {
  const found = findTable(state.selection.$from)
  if (!found || found.node.childCount === 0) return null
  const base = state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, lastRowTextStart(found.pos, found.node)))
  )
  const transaction = applyCommand(base, addRowAfter)
  if (!transaction) return null
  // After the insert the caret belongs in the row that was just made, which is
  // now the last one.
  const table = transaction.doc.nodeAt(found.pos)
  if (table) {
    const at = lastRowTextStart(found.pos, table)
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(at), 1))
  }
  return transaction.scrollIntoView()
}

/**
 * A column after the last one, with the caret left where it was.
 *
 * A new column has nothing in it to type into, so taking the caret there would
 * lose the author's place; the words they were in have only moved sideways.
 */
export function appendColumnAtEnd(state: EditorState): Transaction | null {
  const found = findTable(state.selection.$from)
  if (!found) return null
  const map = TableMap.get(found.node)
  if (!map.width) return null
  // The cell at the top of the last column: a column is added after the column
  // its own cell covers.
  const cell = found.pos + 1 + map.map[map.width - 1]
  const caret = state.selection.from
  const base = state.apply(state.tr.setSelection(TextSelection.create(state.doc, cell + 2)))
  const transaction = applyCommand(base, addColumnAfter)
  if (!transaction) return null
  transaction.setSelection(
    TextSelection.near(transaction.doc.resolve(transaction.mapping.map(caret, 1)), 1)
  )
  return closeHistory(transaction.scrollIntoView())
}

/**
 * The table around a document position, for the pointer-driven edits: a table
 * element is reached from its DOM, and the document is what the commands need.
 */
export function tablePositionAt(state: EditorState, pos: number): number | null {
  if (pos < 0 || pos > state.doc.content.size) return null
  const found = findTable(state.doc.resolve(pos))
  return found ? found.pos : null
}

/** The document position of the table node the caret (or a cell) is in. */
export function caretTablePosition(state: EditorState): number | null {
  const found = findTable(state.selection.$from)
  return found ? found.pos : null
}

/**
 * Where the table goes once the selection is gone.
 *
 * Inside a table — or with no selection at all — the object rule decides: a
 * table is never put inside another table, so from a cell it goes after the
 * outermost one, and from a list item it goes into that item, after the
 * paragraph (Word does both).
 *
 * A selection is the one case where the table changes the paragraph it was made
 * in: Word deletes what was selected, splits the paragraph there and puts the
 * table between the two halves, so the words after the selection read *below*
 * the table instead of above it. The caller has already deleted the selection,
 * so the caret is where the selection started.
 */
function tablePosition(transaction: Transaction, block: PMNode, replacing: boolean): number {
  const { $from } = transaction.selection
  if (!replacing || findTable($from) !== null || !$from.parent.inlineContent) {
    return objectPosition(transaction, block.type, { outsideTable: true })
  }
  const depth = $from.depth
  const parent = $from.node(depth - 1)
  const index = $from.index(depth - 1)
  // Nothing before the caret in this block means nothing to keep above the
  // table; putting the block in front of the paragraph leaves no empty one
  // behind. A list item is the exception (`paragraph block*` wants a paragraph
  // first), where `canReplaceWith` says no and the paragraph is split as usual.
  if ($from.parentOffset === 0 && parent.canReplaceWith(index, index, block.type)) {
    return $from.before(depth)
  }
  // The split adds the first half's closing token and the second's opening one,
  // so the first half still ends one position past the split point.
  transaction.split($from.pos)
  return $from.pos + 1
}

/**
 * Inserts a `table_block` after the block the caret is in, with the caret in its
 * first cell.
 *
 * The table goes after the paragraph rather than inside it: a block cannot live
 * mid-sentence, and the audit's complaint was the opposite mistake — the caret
 * being left *after* the table, so the author's next words landed in a new
 * paragraph instead of in A1. A selection is replaced by the table, the rest of
 * its paragraph left below it (`tablePosition`).
 */
export function insertTableBlock(state: EditorState, block: PMNode): Transaction | null {
  const transaction = state.tr
  const replacing = !state.selection.empty
  if (replacing) transaction.deleteSelection()
  const at = tablePosition(transaction, block, replacing)
  transaction.insert(at, block).scrollIntoView()
  // table_block, its caption, the table, the first row, the first cell, its
  // paragraph — the next position is where the words start.
  const caption = block.firstChild ? block.firstChild.nodeSize : 0
  const caret = at + 1 + caption + 1 + 1 + 1 + 1
  if (caret > transaction.doc.content.size) return transaction
  return closeHistory(transaction.setSelection(TextSelection.create(transaction.doc, caret)))
}
