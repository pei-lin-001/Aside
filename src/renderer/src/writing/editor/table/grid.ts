/**
 * The insert-table grid picker's arithmetic.
 *
 * Word's ribbon button asks for a size by pointing at a cell of a small grid:
 * the row and the column under the pointer are the size, and the label under
 * the grid repeats them as numbers. The pointer, the arrow keys and the label
 * all speak about one cell, so the cell is the state, and moving it, clamping it
 * and printing it are the three things this module decides — the DOM that draws
 * it is `picker.ts`.
 *
 * Pure: no DOM, no view. `tests/writingTable.test.mjs` drives it.
 */

/** The largest grid the picker offers, in both directions (as Word). */
export const PICKER_MAX = 8

/** The cell the pointer or the arrow keys are on, 1-based in both directions. */
export interface PickerCell {
  row: number
  col: number
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high)
}

/** A cell inside the grid, whatever a pointer or a key asked for. */
export function pickerCell(row: number, col: number): PickerCell {
  return { row: clamp(Math.round(row), 1, PICKER_MAX), col: clamp(Math.round(col), 1, PICKER_MAX) }
}

/**
 * The cell an arrow key moves to.
 *
 * A step that would leave the grid stops at its edge rather than wrapping: the
 * picker is a size, and a ↑ from the first row that jumped to the eighth would
 * silently change the size the author had reached.
 */
export function moveCell(cell: PickerCell, deltaRow: number, deltaCol: number): PickerCell {
  return pickerCell(cell.row + deltaRow, cell.col + deltaCol)
}

/**
 * What the label under the grid reads: rows first, then columns, in the
 * document's own numerals — `4 × 3` is four rows and three columns, which is
 * what an inserted table of that size has.
 */
export function pickerLabel(cell: PickerCell): string {
  return `${cell.row} × ${cell.col}`
}
