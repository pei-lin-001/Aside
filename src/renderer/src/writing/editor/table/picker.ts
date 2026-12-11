/**
 * The size picker behind the toolbar's 表格 button.
 *
 * Word's ribbon asks for a table by size: a small grid comes down under the
 * button, the pointer picks a cell, and the label under it repeats the size as
 * numbers. This is that surface, and it is the only way the editor inserts a
 * table — a fixed 3×3 was the friction the audit found.
 *
 * The grid's arithmetic is `grid.ts`; this file draws it, follows the keyboard
 * and turns a chosen cell into a `table_block` with the caret in its first
 * cell. Placement is `floating.ts`: the panel is anchored to the control that
 * opened it and flips above when the pane has no room below.
 */
import { closeHistory } from 'prosemirror-history'

import type { ExtensionContext } from '../extensions.ts'
import { attachPanel, paneBounds, type Rect } from '../floating.ts'
import { insertTableBlock } from './edits.ts'
import { moveCell, pickerCell, pickerLabel, PICKER_MAX, type PickerCell } from './grid.ts'
import { tableBlockFromGrid } from './paste.ts'

export interface TablePicker {
  open(): void
  close(): void
  destroy(): void
}

/**
 * The controls the grid hangs under.
 *
 * The bar keeps 表格 either on a row of its own or as a row of the 插入 menu. A
 * menu row is the second case: the menu closes behind the press that opens the
 * grid, so the panel hangs under the 插入 trigger that row came from — a box
 * that is still there a moment later — rather than under a row that has gone.
 */
const TABLE_CONTROL = '[aria-label="表格"]'
const INSERT_TRIGGER = '.we-bar [aria-label="插入"]'

/** A control's box, when it is on screen. */
function box(element: Element | null | undefined): Rect | null {
  const rect = element?.getBoundingClientRect()
  return rect && rect.width > 0 && rect.height > 0 ? rect : null
}

export function createTablePicker(ctx: ExtensionContext): TablePicker {
  const panel = document.createElement('div')
  panel.className = 'we-table-picker'
  // One of the app's overlays, like the menus: the debug bridge names a floating
  // surface by this landmark, and the size grid is one.
  panel.dataset.landmark = 'popover'
  panel.hidden = true

  const grid = document.createElement('div')
  grid.className = 'we-table-picker-grid'
  grid.setAttribute('role', 'grid')
  grid.setAttribute('aria-label', '插入表格')
  grid.tabIndex = -1

  const label = document.createElement('div')
  label.className = 'we-table-picker-size'

  const cells: HTMLElement[][] = []
  for (let row = 1; row <= PICKER_MAX; row += 1) {
    const line: HTMLElement[] = []
    for (let col = 1; col <= PICKER_MAX; col += 1) {
      const cell = document.createElement('div')
      cell.className = 'we-table-picker-cell'
      cell.setAttribute('role', 'gridcell')
      // The size the cell stands for, which is also how a press on it is named.
      cell.setAttribute('aria-label', pickerLabel(pickerCell(row, col)))
      cell.dataset.row = String(row)
      cell.dataset.col = String(col)
      cell.addEventListener('mouseenter', () => point(pickerCell(row, col)))
      cell.addEventListener('mousedown', (event) => {
        // The press chooses; the document keeps its selection.
        event.preventDefault()
        commit(pickerCell(row, col))
      })
      grid.append(cell)
      line.push(cell)
    }
    cells.push(line)
  }

  panel.append(grid, label)
  document.body.append(panel)

  /** The cell the pointer or the keys are on; 1×1 before either has moved. */
  let current: PickerCell = pickerCell(1, 1)
  let open = false

  const attached = attachPanel(panel, anchor, () => ({
    bounds: paneBounds(ctx.scroller, barBottom(), 8),
    prefer: 'below',
    align: 'start',
    gap: 6
  }))

  /**
   * The control's box: the panel lines up under the thing that asked for it.
   *
   * When neither control is on screen — the bar has folded that group into 更多,
   * or has not been laid out yet — the picker opens at the caret instead:
   * anywhere on the page is better than a panel at the window's corner.
   */
  function anchor(): Rect | null {
    const table = document.querySelector<HTMLElement>(TABLE_CONTROL)
    const onRow = table && !table.closest('[role="menu"]') ? box(table) : null
    if (onRow) return onRow
    const trigger = box(document.querySelector<HTMLElement>(INSERT_TRIGGER))
    if (trigger) return trigger
    const view = ctx.view()
    const coords = view.coordsAtPos(view.state.selection.from)
    return coords ? { ...coords, width: 0, height: coords.bottom - coords.top } : null
  }

  /** The bar is the pane's top edge for anything that floats over the sheet. */
  function barBottom(): number {
    const bar = ctx.root.querySelector<HTMLElement>('.we-bar')
    return bar ? bar.getBoundingClientRect().bottom : ctx.scroller.getBoundingClientRect().top
  }

  /** Draws the highlight and the numbers for one cell. */
  function point(cell: PickerCell): void {
    current = cell
    label.textContent = pickerLabel(current)
    cells.forEach((line, row) =>
      line.forEach((element, col) => {
        element.classList.toggle('is-on', row < current.row && col < current.col)
        element.classList.toggle(
          'is-edge',
          (row === current.row - 1 && col < current.col) || (col === current.col - 1 && row < current.row)
        )
      })
    )
  }

  /**
   * Inserts the table the cell names: the row and the column under it, with the
   * caret in the first cell, so the next words the author types land in the
   * table rather than in the paragraph after it (the audit's complaint).
   */
  function commit(cell: PickerCell): void {
    const view = ctx.view()
    const block = tableBlockFromGrid(
      {
        caption: '',
        rows: Array.from({ length: cell.row }, (_, row) =>
          Array.from({ length: cell.col }, (_, col) => ({
            header: row === 0,
            colspan: 1,
            rowspan: 1,
            text: ''
          }))
        )
      },
      ctx.schema
    )
    const transaction = insertTableBlock(view.state, block)
    if (transaction) view.dispatch(transaction)
    // The table and the words typed into it are two undos: history would fold the
    // typing into the insertion, because it lands inside what was just inserted.
    view.dispatch(closeHistory(view.state.tr))
    view.focus()
    close()
  }

  function onKeyDown(event: KeyboardEvent): void {
    switch (event.key) {
      case 'ArrowUp':
        point(moveCell(current, -1, 0))
        break
      case 'ArrowDown':
        point(moveCell(current, 1, 0))
        break
      case 'ArrowLeft':
        point(moveCell(current, 0, -1))
        break
      case 'ArrowRight':
        point(moveCell(current, 0, 1))
        break
      case 'Enter':
      case ' ':
        commit(current)
        break
      case 'Escape':
        close()
        break
      case 'Tab':
        // The grid is the whole surface: Tab would leave it for the page behind.
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  /** A press anywhere else is the author leaving: the panel closes, nothing is inserted. */
  function onOutsidePress(event: Event): void {
    const target = event.target as Node | null
    if (!open || !target) return
    if (panel.contains(target)) return
    close()
  }

  function show(): void {
    if (open) return
    open = true
    point(pickerCell(1, 1))
    attached.show()
    grid.focus({ preventScroll: true })
    document.addEventListener('pointerdown', onOutsidePress, true)
  }

  function close(): void {
    if (!open) return
    open = false
    attached.hide()
    document.removeEventListener('pointerdown', onOutsidePress, true)
    // Focus goes back to the page the picker was opened from, so the keys keep
    // going where the author expects.
    if (panel.contains(document.activeElement)) ctx.view().focus()
  }

  grid.addEventListener('keydown', onKeyDown)
  point(current)

  return {
    open: show,
    close,
    destroy() {
      close()
      attached.destroy()
      grid.removeEventListener('keydown', onKeyDown)
      panel.remove()
    }
  }
}
