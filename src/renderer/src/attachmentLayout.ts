/**
 * How attachments sit on screen: the composer's one row, a sent question's
 * image grid, the name a chip can show, and the step the viewer takes between
 * images. All pure, so the tray, the message and the viewer agree without a
 * DOM and the rules can be tested.
 */

/** The name a 200px chip can show, in half-em columns. */
export const ATTACHMENT_NAME_COLUMNS = 20

/** A sent question's images: one at its own size, or a 2-column tile grid. */
export interface SentImageLayout {
  mode: 'single' | 'grid'
  /** Tiles drawn: the first `tiles` images. */
  tiles: number
  /** Images beyond the tiles, shown as +N on the last one. */
  extra: number
}

export const SENT_GRID_TILES = 4

/**
 * One image keeps its own aspect; two to four become one tile each; a fifth
 * and beyond keeps four tiles and counts the rest on the last.
 */
export function sentImageLayout(count: number): SentImageLayout {
  const total = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  if (total <= 1) return { mode: 'single', tiles: total, extra: 0 }
  if (total <= SENT_GRID_TILES) return { mode: 'grid', tiles: total, extra: 0 }
  return { mode: 'grid', tiles: SENT_GRID_TILES, extra: total - SENT_GRID_TILES }
}

export interface ImageSize {
  width: number
  height: number
}

/**
 * The size one sent image is drawn at: its own aspect inside both caps, never
 * enlarged, rounded to whole pixels. Null when the stored size knows no
 * dimensions (an older ref), where the image is left to its own file.
 */
export function imageBox(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number,
  maxHeight: number
): ImageSize | null {
  if (!(naturalWidth > 0) || !(naturalHeight > 0)) return null
  if (!(maxWidth > 0) || !(maxHeight > 0)) return null
  const scale = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight)
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale))
  }
}

/**
 * The image after one arrow key: left and right wrap around the set, and one
 * image (or none) always stays where it is.
 */
export function stepImage(index: number, delta: number, count: number): number {
  if (!Number.isFinite(count) || count < 2) return 0
  const total = Math.floor(count)
  const at = Number.isFinite(index) ? Math.floor(index) : 0
  const move = Number.isFinite(delta) ? Math.floor(delta) : 0
  return ((at + move) % total + total) % total
}

const ELLIPSIS = '…'

/**
 * A rough display width in half-em columns: a CJK glyph or an emoji takes two,
 * so a mixed name truncates where it looks truncated. It only has to be close
 * enough to keep a chip from overflowing.
 */
function charWidth(code: number): number {
  const wide =
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  return wide ? 2 : 1
}

function widthOf(text: string): number {
  let width = 0
  for (const char of text) width += charWidth(char.codePointAt(0) ?? 0)
  return width
}

/** As many leading characters as fit in the column budget. */
function headOf(text: string, budget: number): string {
  let out = ''
  let used = 0
  for (const char of text) {
    const width = charWidth(char.codePointAt(0) ?? 0)
    if (used + width > budget) break
    out += char
    used += width
  }
  return out
}

/** As many trailing characters as fit in the column budget. */
function tailOf(text: string, budget: number): string {
  const chars = [...text]
  let out = ''
  let used = 0
  for (let index = chars.length - 1; index >= 0; index -= 1) {
    const width = charWidth(chars[index].codePointAt(0) ?? 0)
    if (used + width > budget) break
    out = chars[index] + out
    used += width
  }
  return out
}

/** The suffix a name is recognised by, when it has one worth keeping. */
function extensionOf(name: string): { stem: string; ext: string } | null {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot >= name.length - 1) return null
  const ext = name.slice(dot)
  if (ext.length > 10 || widthOf(ext) > 9) return null
  return { stem: name.slice(0, dot), ext }
}

/**
 * A file name cut in the middle, keeping both ends: the beginning says which
 * file it is, the extension says what it is, and a chip that only showed its
 * first characters would lose both for long names. The extension is kept
 * whole when the budget allows it.
 */
export function middleTruncate(name: string, columns: number): string {
  const text = String(name ?? '')
  const budget = Math.max(0, Math.floor(Number.isFinite(columns) ? columns : 0))
  if (!text) return ''
  if (budget < 1) return ''
  if (widthOf(text) <= budget) return text
  if (budget <= widthOf(ELLIPSIS)) return ELLIPSIS

  const known = extensionOf(text)
  // An extension is kept only when a little of the name still reads beside it.
  const kept = known && widthOf(known.ext) + 3 <= budget ? known : null
  const ext = kept ? kept.ext : ''
  const stem = kept ? kept.stem : text
  const remaining = budget - widthOf(ELLIPSIS) - widthOf(ext)
  const headBudget = Math.ceil(remaining / 2)
  const tailBudget = remaining - headBudget
  return headOf(stem, headBudget) + ELLIPSIS + tailOf(stem, tailBudget) + ext
}
