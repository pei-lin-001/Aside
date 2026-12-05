/**
 * The table's rows in the right-click menu.
 *
 * The menu surface belongs to the navigation group; what it draws is asked for
 * here, at the position the reader pressed. A press inside a table offers the
 * eight edits Word offers — insert above/below/left/right, delete a row, a
 * column, the table, merge and split cells — and each one that cannot run at
 * that press comes back disabled, so the menu never offers a command that would
 * do nothing: 合并 needs several cells, 拆分 a merged one. 删除行 / 删除列 are
 * never disabled by a table of one row or one column: there they delete the
 * table, the way Word does (the same command the toolbar runs, from
 * `commands.ts`).
 *
 * The rows act on the editor they were built from: they are made by the one
 * editor that owns the table, so they run on `ctx.view()` rather than on a view
 * handed in later (which may be another editor, or none).
 */
import { closeHistory } from 'prosemirror-history'
import { TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  cellAround,
  findTable,
  mergeCells,
  splitCell
} from 'prosemirror-tables'

import { deleteColumnOrTable, deleteRowOrTable, deleteTableCommand } from '../commands.ts'

import type { ContextMenuGroup, ContextMenuItem, ExtensionContext } from '../extensions.ts'

type Command = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean

/** A command's transaction, or null when the command cannot run here. */
function run(state: EditorState, command: Command): Transaction | null {
  let result: Transaction | null = null
  command(state, (tr) => {
    result = tr
  })
  return result
}

/**
 * The state a row acts on: the current one when its selection is already in the
 * table that was pressed, else one whose selection is the pressed cell.
 *
 * This is what makes a right-click behave the way a right-click should: the
 * commands act on the cell under the pointer, and a whole-row selection the
 * reader already made is not thrown away by pressing inside it.
 */
function baseState(state: EditorState, pos: number): EditorState | null {
  if (pos < 0 || pos > state.doc.content.size) return null
  const $pos = state.doc.resolve(pos)
  const cell = cellAround($pos)
  if (!cell) return null
  const table = findTable($pos)
  const selected = findTable(state.selection.$from)
  if (table && selected && table.pos === selected.pos) return state
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, cell.pos + 2)))
}

export function tableMenu(ctx: ExtensionContext, view: EditorView, pos: number): ContextMenuGroup[] {
  void view
  const base = baseState(ctx.view().state, pos)
  if (!base) return []

  const row = (id: string, label: string, command: Command): ContextMenuItem => ({
    id,
    label,
    disabled: run(base, command) === null,
    run: () => {
      const current = baseState(ctx.view().state, pos)
      if (!current) return
      const transaction = run(current, command)
      if (!transaction) return
      // One menu row, one undo: history would otherwise merge two edits that
      // touch neighbouring ranges (a deleted column and the row before it).
      ctx.view().dispatch(closeHistory(transaction))
      ctx.view().focus()
    }
  })

  const items: ContextMenuItem[] = [
    row('table-row-before', '上方插入行', addRowBefore),
    row('table-row-after', '下方插入行', addRowAfter),
    row('table-column-before', '左侧插入列', addColumnBefore),
    row('table-column-after', '右侧插入列', addColumnAfter),
    row('table-row-delete', '删除行', deleteRowOrTable),
    row('table-column-delete', '删除列', deleteColumnOrTable),
    row('table-cell-merge', '合并单元格', mergeCells),
    row('table-cell-split', '拆分单元格', splitCell),
    row('table-delete', '删除表格', deleteTableCommand)
  ]
  return [{ id: 'table', items }]
}
