/**
 * A pasted table, as the editor stores it.
 *
 * A reader copies a range from Excel or a table from Word (or from a web page)
 * and expects a table, not a paragraph full of tabs or a pile of cells with the
 * source's own styling. Two shapes arrive on the clipboard: HTML with a
 * `<table>` in it (Word, web pages, recent Excel), and tab-separated text
 * (older Excel, and many terminals). Both are read into the same intermediate
 * grid here, and the grid is turned into a `table_block` — the first row as the
 * header, merges kept as `colspan`/`rowspan`, everything else dropped.
 *
 * Pure: it parses a string with `hast-util-from-html` and builds ProseMirror
 * nodes, so `tests/writingTable.test.mjs` runs it under node with no editor.
 * The clipboard itself is read in `index.ts`.
 */
import { fromHtml } from 'hast-util-from-html'
import type { Node as PMNode, Schema } from 'prosemirror-model'

import { newId } from '../../../../../shared/writing/schema/schema.ts'

/** One cell before it becomes a node: what it says and how much it covers. */
export interface GridCell {
  header: boolean
  colspan: number
  rowspan: number
  text: string
}

/** A table read from the clipboard: its rows, and a caption if the source had one. */
export interface TableGrid {
  caption: string
  rows: GridCell[][]
}

/**
 * Fewest rows and columns a paste has to have to be read as a table.
 *
 * One row of tab-separated words is a line of text a reader happened to copy
 * from a table, not a table they meant to paste; two rows by two columns is the
 * smallest thing that only reads as a grid.
 */
const MIN_ROWS = 2
const MIN_COLS = 2

/**
 * Cell text: one line, no runs of spaces.
 *
 * Excel copies the cell's displayed text, so a value with padding arrives with
 * it; a Word cell can hold several paragraphs, which become spaces because a
 * cell in this schema can hold them but a paste should not invent the layout of
 * the source document.
 */
function cellText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

/**
 * A tab-separated block, as Excel puts it on the clipboard.
 *
 * Answers null when the text is not shaped like a grid — every non-empty line
 * carries a tab, and there are at least two of them — so a paragraph with a
 * stray tab in it stays a paragraph and goes to the text group's paste.
 */
export function tableFromTsv(text: string): TableGrid | null {
  if (!text) return null
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  // Excel ends a copied range with a newline; an empty last line is not an empty row.
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (lines.length < MIN_ROWS) return null
  if (!lines.every((line) => line.includes('\t'))) return null
  const rows: GridCell[][] = lines.map((line, index) => {
    const cells = line.split('\t')
    if (cells.length < MIN_COLS) return []
    return cells.map((raw) => ({
      header: index === 0,
      colspan: 1,
      rowspan: 1,
      text: cellText(raw)
    }))
  })
  if (rows.some((row) => row.length < MIN_COLS)) return null
  return { caption: '', rows }
}

// --- HTML ------------------------------------------------------------------

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function isElement(node: HastNode, tagName?: string): boolean {
  return node.type === 'element' && (!tagName || node.tagName === tagName)
}

/** The first element with a tag name, depth first, not counting the first's own name. */
function firstElement(node: HastNode, tagName: string): HastNode | null {
  for (const child of node.children ?? []) {
    if (isElement(child, tagName)) return child
    const found = firstElement(child, tagName)
    if (found) return found
  }
  return null
}

/** Elements of one tag name among the children (a table's rows sit under `tbody`). */
function childElements(node: HastNode, tagName: string): HastNode[] {
  return (node.children ?? []).filter((child) => isElement(child, tagName))
}

/**
 * The words of a cell, as one line.
 *
 * A `<br>` and the boundary between two block children both separate words that
 * would otherwise run together ("a<br>b" is two words, not one).
 */
function hastText(node: HastNode): string {
  if (node.type === 'text') return node.value ?? ''
  if (isElement(node, 'br')) return ' '
  if (!isElement(node)) return (node.children ?? []).map(hastText).join('')
  if (node.tagName === 'script' || node.tagName === 'style') return ''
  return (node.children ?? []).map(hastText).join(' ')
}

function span(properties: Record<string, unknown> | undefined, name: string): number {
  const raw = properties?.[name]
  const value = Number(typeof raw === 'string' ? raw.trim() : raw)
  return Number.isFinite(value) && value > 1 ? Math.floor(value) : 1
}

/**
 * The first `<table>` in pasted HTML, read as a grid.
 *
 * Merges are kept by skipping the slots a previous cell already covers: Word
 * and Excel write one element per merge start and nothing in the slots it
 * covers, so a row's element count is not the row's column count. A cell that
 * claims more rows than the source has (a truncated copy) is cut to the rows
 * that exist — the schema wants a rectangular grid, and a span past the end
 * would leave the last rows short.
 */
export function tableFromHtml(html: string): TableGrid | null {
  if (!html || !/<table[\s>]/i.test(html)) return null
  const tree = fromHtml(html) as HastNode
  const table = firstElement(tree, 'table')
  if (!table) return null
  const captionNode = childElements(table, 'caption')[0]
  const caption = captionNode ? cellText(hastText(captionNode)) : ''

  const rows: HastNode[] = []
  const collectRows = (node: HastNode): void => {
    for (const child of node.children ?? []) {
      if (isElement(child, 'tr')) rows.push(child)
      else if (isElement(child, 'thead') || isElement(child, 'tbody') || isElement(child, 'tfoot')) collectRows(child)
    }
  }
  collectRows(table)
  if (rows.length < MIN_ROWS) return null

  const grid: GridCell[][] = []
  /** For each column, the last row index a vertical merge still covers. */
  const covered: number[] = []
  rows.forEach((rowNode, rowIndex) => {
    const cells: GridCell[] = []
    let column = 0
    for (const cellNode of (rowNode.children ?? []).filter(
      (child) => isElement(child, 'td') || isElement(child, 'th')
    )) {
      // Skip over slots a rowspan from an earlier row still covers.
      while (covered[column] !== undefined && covered[column] >= rowIndex) column += 1
      const colspan = span(cellNode.properties, 'colSpan')
      const rowspan = Math.min(span(cellNode.properties, 'rowSpan'), rows.length - rowIndex)
      const text = cellText(hastText(cellNode))
      cells.push({ header: rowIndex === 0 || cellNode.tagName === 'th', colspan, rowspan, text })
      for (let offset = 0; offset < colspan; offset += 1) covered[column + offset] = rowIndex + rowspan - 1
      column += colspan
    }
    if (cells.length) grid.push(cells)
  })
  if (grid.length < MIN_ROWS) return null
  if (grid[0].length < MIN_COLS) return null
  return { caption, rows: grid }
}

/** The grid from a clipboard event's two flavours, HTML first (it keeps merges). */
export function tableFromClipboard(html: string, text: string): TableGrid | null {
  return tableFromHtml(html) ?? tableFromTsv(text)
}

/**
 * The `table_block` node for a grid.
 *
 * The caption is empty unless the source had one: a pasted table that invented
 * a caption would be numbered as its own object with a line of text nobody
 * wrote. `grid` (the exporter's own width list, in twips) is left unset so the
 * export falls back to even columns rather than to widths in screen pixels.
 */
export function tableBlockFromGrid(grid: TableGrid, schema: Schema, id = newId('t')): PMNode {
  const cell = (item: GridCell): PMNode => {
    const paragraph = schema.nodes.paragraph.create(null, item.text ? schema.text(item.text) : [])
    return (item.header ? schema.nodes.table_header : schema.nodes.table_cell).create(
      { colspan: item.colspan, rowspan: item.rowspan, colwidth: null },
      [paragraph]
    )
  }
  const rows = grid.rows.map((cells) => schema.nodes.table_row.create(null, cells.map(cell)))
  const table = schema.nodes.table.create(null, rows)
  const caption = schema.nodes.table_caption.create(
    null,
    grid.caption ? [schema.text(grid.caption)] : []
  )
  return schema.nodes.table_block.create({ id }, [caption, table])
}
