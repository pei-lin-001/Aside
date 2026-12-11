/**
 * The table group (`docs/plan/writing-native.md`, 四): column widths by drag,
 * the plus signs that add a row or a column, whole-row and whole-column
 * selection, the three-line table, pasted spreadsheet tables.
 *
 * This is the group's only entry point: the editor hands it the context and
 * takes back the hooks it returns, so the group never edits the editor's own
 * assembly (`../index.ts`). What lives where:
 *
 * - `grid.ts`, `paste.ts`, `widths.ts`, `edits.ts` — the arithmetic, without a
 *   browser: the picker's size, a clipboard table as nodes, the width cap, the
 *   two edge edits and the caret a fresh table leaves. `tests/writingTable.test.mjs`.
 * - `picker.ts` — the 8×8 size grid under the toolbar's 表格 button.
 * - `chrome.ts` — the column grips, the two plus signs, the edge selection, and
 *   the `TableView` subclass that carries `data-landmark="we-table"`.
 * - `menus.ts` — the rows the right-click menu shows inside a table.
 *
 * `columnResizing` comes before `tableEditing` in the editor's plugin list
 * because this array does: the editor puts the groups' plugins before it, which
 * is also why a key this group claims is read before the base keymap's.
 */
import { closeHistory } from 'prosemirror-history'
import { Plugin, type EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { columnResizing, goToNextCell, isInTable } from 'prosemirror-tables'

import type { EditorExtension, ExtensionContext } from '../extensions.ts'
import { ownCopy } from '../text/paste.ts'
import { ManuscriptTableView, tableChromePlugin } from './chrome.ts'
import { appendRowAtEnd, insertTableBlock } from './edits.ts'
import { createTablePicker } from './picker.ts'
import { tableMenu } from './menus.ts'
import { tableBlockFromGrid, tableFromClipboard } from './paste.ts'
import { capTableWidths, MIN_COLUMN_WIDTH } from './widths.ts'
import './table.css'

/**
 * Keeps the sum of the columns inside the measure.
 *
 * A drag can leave a table wider than the text column, and the table block then
 * scrolls sideways instead of staying on the paper. The width the cap is against
 * is read from the page itself (its box minus its padding, which is what
 * `pageLayout.ts` set), on every update, so a narrow window caps earlier.
 */
function widthCapPlugin(ctx: ExtensionContext): Plugin {
  let available = 0

  function measure(): void {
    const page = ctx.root.querySelector<HTMLElement>('.we-page')
    if (!page) return
    const style = getComputedStyle(page)
    const width =
      page.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
    available = width > 0 ? width : 0
  }

  return new Plugin({
    view() {
      measure()
      return { update: measure }
    },
    appendTransaction(transactions, _old, state) {
      if (!available) return null
      if (!transactions.some((transaction) => transaction.docChanged)) return null
      return capTableWidths(state, available)
    }
  })
}

/**
 * 粘贴 a spreadsheet or a Word table as a table block.
 *
 * HTML wins over text because it is the only flavour that carries merges. A
 * paste *into* a cell is left to prosemirror-tables, whose paste inserts the
 * cells into the table around them; anything without a table goes on to the
 * text group untouched.
 *
 * A copy from this editor is left alone as well, for the same reason the text
 * group leaves it alone: its HTML is ProseMirror's own slice (`data-pm-slice`),
 * with the blocks around the table, the caption, the id and the marks already
 * in it. Reading it as a grid would keep the cells and drop everything else —
 * a paragraph, a figure and a table copied together arrived as the table only
 * (measured in `e2e/writing-dragcopy.e2e.mjs`).
 */
function pastePlugin(ctx: ExtensionContext): Plugin {
  return new Plugin({
    props: {
      handlePaste(view: EditorView, event: ClipboardEvent) {
        const data = event.clipboardData
        if (!data) return false
        if (isInTable(view.state)) return false
        const html = data.getData('text/html')
        if (ownCopy(html)) return false
        const grid = tableFromClipboard(html, data.getData('text/plain'))
        if (!grid) return false
        const transaction = insertTableBlock(view.state, tableBlockFromGrid(grid, ctx.schema))
        if (!transaction) return false
        event.preventDefault()
        // A pasted table is one undo, and the words typed into it after that are
        // another: history would otherwise fold the typing into the paste.
        view.dispatch(closeHistory(transaction))
        view.dispatch(closeHistory(view.state.tr))
        return true
      }
    }
  })
}

/**
 * Tab in the last cell adds a row, as every word processor does.
 *
 * Everywhere else Tab keeps its meaning from prosemirror-tables (the next cell),
 * so this claims the key only when there is no next cell at all.
 */
function tabPlugin(): Plugin {
  return new Plugin({
    props: {
      handleKeyDown(view: EditorView, event: KeyboardEvent): boolean
      {
        if (event.key !== 'Tab' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false
        // An input method owns the keyboard while it is composing.
        if (view.composing) return false
        if (!isInTable(view.state as EditorState)) return false
        if (goToNextCell(1)(view.state)) return false
        const transaction = appendRowAtEnd(view.state)
        if (!transaction) return false
        view.dispatch(transaction)
        return true
      }
    }
  })
}

export function tableExtension(ctx: ExtensionContext): EditorExtension {
  const picker = createTablePicker(ctx)
  return {
    plugins: [
      tableChromePlugin(ctx),
      columnResizing({ View: ManuscriptTableView, cellMinWidth: MIN_COLUMN_WIDTH }),
      widthCapPlugin(ctx),
      pastePlugin(ctx),
      tabPlugin()
    ],
    nodeViews: {
      // `columnResizing` would install the same view through its own plugin, but
      // the editor's node views are read first; this is where the landmark and
      // the cell-relative box come from.
      table: (node) => new ManuscriptTableView(node, MIN_COLUMN_WIDTH)
    },
    barActions: {
      // One table, sized by the reader: the picker replaces the fixed 3×3.
      table: () => {
        picker.open()
        return true
      }
    },
    contextMenu: (view, pos) => tableMenu(ctx, view, pos),
    destroy: () => picker.destroy()
  }
}
