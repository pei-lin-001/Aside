/**
 * Where the format bar stops folding.
 *
 * The bar is one row: it never wraps. The groups that are allowed to leave it do
 * so in a fixed order, right to left, and they come back in the reverse order.
 * Which of them is on the row is a function of the room the row has, so it is
 * answered here, without a DOM, and the bar only applies the answer.
 *
 * The order is the whole decision. 样式 and 加粗 斜体 never leave — they are what
 * an author reaches for on every sentence. Everything else has a place in the
 * order, and the two the audit asked for (插入 and 对齐) are last, so a row that
 * is merely narrow (500px of room, which is what a 900 or 1280 window leaves)
 * keeps all of them. Below that — a 900 window with the left column unfolded by
 * hand, 280px of room — the order continues: 对齐, then 插入, the most used of
 * the two.
 *
 * 建议模式 / 审阅 and 更多 are not in this file's answer at all: they are the
 * row's right segment (`formatBar.ts`), the mode switches and the menu that holds
 * whatever left. The right segment never folds — a mode the reader can only reach
 * through a menu is a mode they do not know is on — and it is the thing the
 * head's last control lines up with.
 *
 * The numbers are widths the bar measured, not the ones written here: `total`
 * is the row with every part on it, `more` is what the 更多 button costs once
 * anything has left. Both are handed in, so a stylesheet change needs no change
 * in this file.
 */

/** The parts of the row that may leave, in the order they leave it. */
export const FOLD_ORDER = ['list', 'indent', 'mark-sub', 'mark-sup', 'table', 'align', 'insert'] as const

export type FoldId = (typeof FOLD_ORDER)[number]

/** The same parts in the order they sit on the row, for the 更多 menu's rows. */
export const ROW_ORDER: readonly FoldId[] = [
  'mark-sup',
  'mark-sub',
  'align',
  'indent',
  'list',
  'insert',
  'table'
]

export interface FoldPart {
  id: FoldId
  /** How much of the row this part takes, separator included, in px. */
  width: number
}

export interface FoldInput {
  /** The room the row has between its paddings, in px. */
  available: number
  /** The row's width with every part on it, in px. */
  total: number
  /** The parts that may leave, in row order. */
  parts: readonly FoldPart[]
  /** What the 更多 button costs the row once anything has left it, in px. */
  more: number
  /**
   * Extra room a part must find before it comes back, in px.
   *
   * A badge, a disabled control or a longer style label moves the row by one or
   * two pixels; without this, a part sitting exactly on the boundary would
   * cross between the row and 更多 on every keystroke. The bar passes it only
   * while something is folded — that is the direction that needs guarding — so
   * a row that never folded hides using exactly the room it has.
   */
  reserve?: number
}

/** The ids that leave the row, in the order they leave it. */
export function foldedParts({ available, total, parts, more, reserve = 0 }: FoldInput): FoldId[] {
  if (total + reserve <= available) return []
  // 更多 is on the row from the first part that leaves, so its own width comes
  // out of the budget before anything else is measured against it.
  const budget = available - more
  const widthOf = new Map(parts.map((part) => [part.id, part.width]))
  const hidden: FoldId[] = []
  let running = total
  for (const id of FOLD_ORDER) {
    const width = widthOf.get(id)
    if (width === undefined) continue
    if (running + reserve <= budget) break
    hidden.push(id)
    running -= width
  }
  return hidden
}
