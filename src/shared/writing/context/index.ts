/**
 * The manuscript as a model sees it: Markdown for the selected passage and its
 * surroundings, trimmed to a character budget.
 *
 * A side question about one sentence still needs the sentence's chapter, the
 * formulas and citations around it, and what those citations actually say. This
 * module turns the document into text that needs no schema knowledge on the
 * model's side:
 *
 * - the selection is fenced with `⟦选中⟧ … ⟦/选中⟧`, so the model can quote it
 *   and never confuses it with its neighbours;
 * - the section the selection sits in is always complete, and so is every
 *   paragraph the selection touches — a rewrite suggestion based on half a
 *   paragraph is worse than no suggestion;
 * - the other sections fill the remaining budget, nearest first; a section that
 *   does not fit keeps its heading and one line saying how much was left out;
 * - figures and tables appear as their captions, footnotes as `[^n]` with the
 *   bodies at the end, and the bibliography entries that the included text
 *   actually cites are appended in GB/T 7714 form.
 *
 * Pure TypeScript: no Node, DOM or Electron APIs (prosemirror-model only).
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { Reference } from '../schema/json.ts'
import { formatCitations, withLocator } from '../citations/index.ts'
import {
  captionLine,
  crossRefText,
  kindLabel,
  numberDocument,
  type Lang,
  type Numbering
} from '../schema/numbering.ts'

export interface ManuscriptContext {
  markdown: string
  truncated: boolean
}

export interface ContextOptions {
  /** Characters of rendered text. Default 12000. */
  budgetChars?: number
  /**
   * What the excerpt is for, which decides what is worth sending:
   *
   * - `section` (default): the current chapter in full around the marked
   *   selection, for a rewrite or a question about one passage.
   * - `selection`: only the blocks the selection touches and the headings above
   *   them. Used when the whole manuscript was already given earlier in the
   *   conversation and nothing has changed since.
   * - `document`: the whole manuscript within the budget, with nothing marked —
   *   a question about the draft as a whole rather than about a passage.
   */
  scope?: 'section' | 'selection' | 'document'
}

export const OPEN_MARK = '⟦选中⟧'
export const CLOSE_MARK = '⟦/选中⟧'

const DEFAULT_BUDGET = 12000

export function manuscriptContext(
  doc: PMNode,
  references: Reference[],
  range: { from: number; to: number },
  options: ContextOptions = {}
): ManuscriptContext {
  const budget = Math.max(0, options.budgetChars ?? DEFAULT_BUDGET)
  const from = Math.min(range.from, range.to)
  const to = Math.max(range.from, range.to)
  const lang: Lang = doc.attrs.lang === 'en' ? 'en' : 'zh'
  const numbering = numberDocument(doc, { headingNumbering: doc.attrs.headingNumbering !== false })
  const citation = formatCitations(references, numbering)

  const blocks = renderBlocks(doc, { numbering, citation, lang })

  // Which section each block belongs to, and which blocks the selection needs.
  const currentBlock = blocks.findIndex((block) => block.start <= from && from <= block.end)
  const currentSection = currentBlock >= 0 ? blocks[currentBlock].section : (blocks[0]?.section ?? '')
  const sections = new Map<string, number[]>()
  blocks.forEach((block, index) => {
    const list = sections.get(block.section) ?? []
    list.push(index)
    sections.set(block.section, list)
  })

  // A section's heading chain lives in its key, so keeping "A\0B" also means
  // keeping "A" — a subsection printed without its parent heading reads as a
  // fragment of the wrong chapter.
  const ancestorsOf = (section: string): string[] => {
    const parts = section ? section.split('\u0000') : []
    const out: string[] = []
    for (let i = 1; i <= parts.length; i += 1) out.push(parts.slice(0, i).join('\u0000'))
    return out
  }

  // The current chapter in full, plus every paragraph the selection touches.
  // A block's range is [start, end): a heading at the selection's start is not
  // part of it, and the block just before the selection must not be pulled in.
  const scope = options.scope ?? 'section'
  const required = new Set<number>()
  const requiredSections = new Set(ancestorsOf(currentSection))
  blocks.forEach((block, index) => {
    if (scope === 'document') {
      required.add(index)
      return
    }
    if (scope === 'section' && requiredSections.has(block.section)) required.add(index)
    if (block.start < to && block.end > from) required.add(index)
    if (from === to && block.start <= from && from < block.end) required.add(index)
    // The headings the passage hangs under: a paragraph printed without its
    // chapter reads as a fragment of the wrong one, and that costs 20 characters.
    if (scope === 'selection' && block.heading && requiredSections.has(block.section)) required.add(index)
  })
  if (!required.size) for (let index = 0; index < blocks.length; index += 1) required.add(index)

  const chosen = new Set<number>(required)
  const stubs = new Map<string, number>()
  let used = sumLength(blocks, required)
  let truncated = used > budget

  // Nearest sections first — the one after, then the one before, outwards — so
  // a small budget buys the neighbourhood, not the first chapter of the paper.
  // `selection` adds nothing: the reader's message said the rest was given.
  for (const section of scope === 'selection' ? [] : sectionsInOrder([...sections.keys()], currentSection)) {
    if (section === currentSection) continue
    const indexes = sections.get(section) ?? []
    if (!indexes.length) continue
    // Sections already paid for by an ancestor are free.
    const missing = indexes.filter((index) => !chosen.has(index))
    if (!missing.length) continue
    const length = sumLength(blocks, missing)
    if (used + length <= budget) {
      for (const index of missing) chosen.add(index)
      used += length
      continue
    }
    truncated = true
    // A chapter's heading is kept even when its body is cut: the stub line
    // underneath it is the only thing that tells the model a chapter exists.
    const head = indexes[0]
    const headingBlock = blocks[head].heading ? head : -1
    if (headingBlock >= 0 && !chosen.has(headingBlock)) chosen.add(headingBlock)
    const body = missing
      .filter((index) => index !== headingBlock)
      .reduce((sum, index) => sum + blocks[index].chars, 0)
    if (body > 0) stubs.set(section, body)
  }

  // Document order: a model reading chapters out of sequence would have to
  // rebuild the structure itself, which is what the budget was saved for.
  const parts: string[] = []
  const cited = new Set<string>()
  const footnotes: Array<{ number: number; text: string }> = []
  let opened = false
  let closed = false
  const stubbed = new Set<string>()

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (!chosen.has(index)) {
      // The stub goes under the chapter's heading. That heading may itself have
      // been dropped (a deep subsection), in which case the stub stands alone.
      if (stubs.has(block.section) && !stubbed.has(block.section)) {
        const head = sections.get(block.section)![0]
        if (!chosen.has(head)) parts.push(`${blocks[head].raw.trimEnd()}\n\n`)
        parts.push(`${stubLine(stubs.get(block.section)!)}\n\n`)
        stubbed.add(block.section)
      }
      continue
    }
    const marked: { text: string; opened: boolean; closed: boolean } =
      scope === 'document'
        ? { text: block.raw, opened: false, closed: false }
        : withMarkers(block, from, to, !opened, !closed)
    // Both marks are inserted once for the whole output: the block that holds
    // `from` opens, the block that holds `to` closes, and a block between them
    // writes neither.
    opened = opened || marked.opened
    closed = closed || marked.closed
    parts.push(`${marked.text.trimEnd()}\n\n`)
    for (const id of block.cited) cited.add(id)
    for (const note of block.footnotes) {
      if (!footnotes.some((entry) => entry.number === note.number)) footnotes.push(note)
    }
  }

  let body = parts.join('').trimEnd()
  if (scope !== 'document') {
    // A block whose caption was trimmed away gives its mark an offset past the
    // end; pull it back so the fence never floats onto a neighbouring line.
    body = body.replace(/\n*⟦选中⟧\n*(\n|$)/g, OPEN_MARK).replace(/^\n*⟦\/选中⟧/, CLOSE_MARK)
    if (opened && !closed) {
      body += CLOSE_MARK
    } else if (!opened) {
      // The selection fell outside everything that survived: still mark it, so
      // the model cannot mistake the whole excerpt for the selection.
      body = `${OPEN_MARK}${body}${CLOSE_MARK}`
    }
  }

  const notes = footnotes.length
    ? `\n\n${footnotes
        .sort((a, b) => a.number - b.number)
        .map((note) => `[^${note.number}]: ${note.text}`)
        .join('\n')}`
    : ''
  const withNotes = `${body}${notes}`
  // A manuscript that already has its own reference chapter gets the entries
  // under that heading; otherwise the list brings its own.
  const hasHeading = /^#{1,3}\s*(参考文献|references|bibliography)\s*$/im.test(withNotes)
  const tail = bibliographyTail(citation, cited, lang, !hasHeading)
  return { markdown: `${withNotes}${tail}`.trim(), truncated }
}

function sumLength(blocks: RenderedBlock[], indexes: Iterable<number>): number {
  let sum = 0
  for (const index of indexes) sum += blocks[index].length
  return sum
}

/**
 * `本节省略 N 字` — the only sentence this module writes about itself, and it
 * reports a number rather than explaining what happened.
 */
function stubLine(chars: number): string {
  return `…（本节省略 ${chars} 字）`
}

// ---------------------------------------------------------------------------
// Blocks, in document order
// ---------------------------------------------------------------------------

interface RenderedBlock {
  /** Heading chain, innermost last; blocks without a chapter share `""`. */
  section: string
  /** Document positions the block covers, for the required-content rule. */
  start: number
  end: number
  /** Markdown without the selection marks. */
  raw: string
  /** Budget cost: the raw text plus the two marks this block may carry. */
  length: number
  /** Visible characters, which is what "本节省略 N 字" counts. */
  chars: number
  /** True for the heading that opens a section: it is kept even when cut. */
  heading: boolean
  /** Document position → offset inside `raw`, so marks land where the reader put them. */
  points: Array<{ pos: number; offset: number }>
  cited: string[]
  footnotes: Array<{ number: number; text: string }>
}

interface RenderContext {
  numbering: Numbering
  citation: ReturnType<typeof formatCitations>
  lang: Lang
}

function renderBlocks(doc: PMNode, context: RenderContext): RenderedBlock[] {
  const blocks: RenderedBlock[] = []
  const chain: string[] = []

  doc.forEach((node, offset) => {
    // The table of contents is a placeholder the exports expand; it has no
    // text of its own, so in a context the model reads it would be an empty
    // paragraph between two sections. It is skipped whole — including as a
    // target for the selection marks.
    if (node.type.name === 'toc') return
    if (node.type.name === 'heading') {
      const level = Math.min(Math.max(Number(node.attrs.level) || 1, 1), 3)
      chain.length = Math.min(chain.length, level - 1)
      chain[level - 1] = node.textContent
    }
    const block: BlockState = { out: new Out(), cited: new Set(), footnotes: [] }
    renderNode(node, offset, block, context)
    const raw = block.out.text().trimEnd()
    blocks.push({
      section: chain.filter(Boolean).join('\u0000'),
      start: offset,
      end: offset + node.nodeSize,
      raw,
      length: raw.length + OPEN_MARK.length + CLOSE_MARK.length + 2,
      chars: visibleLength(raw),
      heading: node.type.name === 'heading',
      points: block.out.points(),
      cited: [...block.cited],
      footnotes: block.footnotes
    })
  })
  return blocks
}

interface BlockState {
  out: Out
  cited: Set<string>
  footnotes: Array<{ number: number; text: string }>
}

/** Builds one block's text and remembers where each document position landed. */
class Out {
  private readonly parts: string[] = []
  private length = 0
  private readonly marks: Array<{ pos: number; offset: number }> = []

  write(text: string): void {
    if (!text) return
    this.parts.push(text)
    this.length += text.length
  }

  point(pos: number): void {
    this.marks.push({ pos, offset: this.length })
  }

  text(): string {
    return this.parts.join('')
  }

  points(): Array<{ pos: number; offset: number }> {
    return this.marks
  }

  /** Offset in `text()` of a document position. */
  offsetOf(pos: number): number {
    let low = 0
    let high = this.marks.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (this.marks[mid].pos < pos) low = mid + 1
      else high = mid
    }
    return low < this.marks.length ? this.marks[low].offset : this.length
  }
}

/**
 * Insert the selection marks into one block. A mark whose position belongs to a
 * block that the budget dropped is carried to the next kept block, so a
 * selection spanning several blocks still opens once and closes once.
 */
function withMarkers(
  block: RenderedBlock,
  from: number,
  to: number,
  canOpen: boolean,
  canClose: boolean
): { text: string; opened: boolean; closed: boolean } {
  let text = block.raw
  let opened = false
  let closed = false
  const inserts: Array<{ at: number; text: string; open: boolean }> = []

  const openAt = canOpen && block.start <= from && from <= block.end ? offsetIn(block, from) : -1
  // A range that ends at a block's end maps past the blank line after it; the
  // mark belongs to the word it closes, not to the paragraph break.
  const closeAt =
    canClose && block.start <= to && to <= block.end ? endOfText(block, offsetIn(block, to)) : -1
  if (openAt >= 0) {
    inserts.push({ at: openAt, text: OPEN_MARK, open: true })
    opened = true
  }
  if (closeAt >= 0) {
    // A collapsed selection has both marks at one offset, and a block's end can
    // sit before its own start when the block begins with a heading marker:
    // the close never moves in front of the open.
    inserts.push({ at: Math.max(closeAt, openAt), text: CLOSE_MARK, open: false })
    closed = true
  }
  // Insert from the back. At the same offset the close mark goes in first, so
  // a collapsed selection ends up as `⟦选中⟧⟦/选中⟧`, never reversed.
  inserts.sort((a, b) => b.at - a.at || Number(a.open) - Number(b.open))
  for (const insert of inserts) {
    const at = Math.min(Math.max(insert.at, 0), text.length)
    text = `${text.slice(0, at)}${insert.text}${text.slice(at)}`
  }
  return { text, opened, closed }
}

/** Backs an offset up over trailing whitespace, so a mark hugs the last word. */
function endOfText(block: RenderedBlock, offset: number): number {
  let at = Math.min(offset, block.raw.length)
  while (at > 0 && /\s/.test(block.raw[at - 1])) at -= 1
  return at
}

function offsetIn(block: RenderedBlock, pos: number): number {
  const points = block.points
  let low = 0
  let high = points.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (points[mid].pos < pos) low = mid + 1
    else high = mid
  }
  const offset = low < points.length ? points[low].offset : block.raw.length
  return Math.min(offset, block.raw.length)
}

function visibleLength(markdown: string): number {
  return (markdown.match(/[\p{L}\p{N}]/gu) ?? []).length
}

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

const BLOCK_SEPARATOR = '\n\n'

function renderNode(node: PMNode, offset: number, block: BlockState, context: RenderContext): void {
  const { out } = block
  switch (node.type.name) {
    case 'title':
      out.write('# ')
      renderInline(node, offset, block, context)
      out.write(BLOCK_SEPARATOR)
      return
    case 'heading': {
      const level = Math.min(Math.max(Number(node.attrs.level) || 1, 1), 3)
      const object = context.numbering.objects.get(String(node.attrs.id ?? ''))
      // `numbered: false` (摘要, 参考文献) takes no number and prints none: the
      // numbering pass already leaves `number` empty, so only the heading whose
      // attribute says it counts may print one.
      const number = object?.number && node.attrs.numbered !== false ? `${object.number} ` : ''
      out.write(`${'#'.repeat(level + 1)} ${number}`)
      renderInline(node, offset, block, context)
      out.write(BLOCK_SEPARATOR)
      return
    }
    case 'paragraph':
      renderInline(node, offset, block, context)
      out.write(BLOCK_SEPARATOR)
      return
    case 'blockquote': {
      const inner: BlockState = { out: new Out(), cited: block.cited, footnotes: block.footnotes }
      node.forEach((child, childOffset) => renderNode(child, offset + 1 + childOffset, inner, context))
      const quoted = inner.out
        .text()
        .trimEnd()
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n')
      out.write(`${quoted}${BLOCK_SEPARATOR}`)
      return
    }
    case 'bullet_list':
    case 'ordered_list': {
      let number = node.type.name === 'ordered_list' ? Math.max(1, Number(node.attrs.order) || 1) : 0
      node.forEach((item, itemOffset) => {
        const marker = node.type.name === 'ordered_list' ? `${number}. ` : '- '
        number += 1
        const inner: BlockState = { out: new Out(), cited: block.cited, footnotes: block.footnotes }
        item.forEach((child, childOffset) =>
          renderNode(child, offset + 1 + itemOffset + 1 + childOffset, inner, context)
        )
        const lines = inner.out.text().trimEnd().split('\n')
        lines.forEach((line, index) => {
          out.write(index === 0 ? `${marker}${line}\n` : `${' '.repeat(marker.length)}${line}\n`)
        })
      })
      out.write('\n')
      return
    }
    case 'code_block': {
      const lang = String(node.attrs.lang ?? '')
      out.write(`\`\`\`${lang}\n`)
      out.point(offset + 1)
      out.write(node.textContent)
      out.write(`\n\`\`\`${BLOCK_SEPARATOR}`)
      return
    }
    case 'math_display': {
      const latex = String(node.attrs.latex ?? '')
      out.point(offset)
      const object = context.numbering.objects.get(String(node.attrs.id ?? ''))
      const number = object?.number ? ` (${object.number})` : ''
      out.write(`$$${latex}$$${number}${BLOCK_SEPARATOR}`)
      return
    }
    case 'figure': {
      const object = context.numbering.objects.get(String(node.attrs.id ?? ''))
      out.point(offset)
      out.write(object ? captionHeading(context.numbering, object, context.lang) : `${kindLabel('figure', context.lang)} ?`)
      writeCaption(node, 'figure_caption', offset, block, context)
      out.write(BLOCK_SEPARATOR)
      return
    }
    case 'table_block': {
      const object = context.numbering.objects.get(String(node.attrs.id ?? ''))
      const caption = object
        ? captionHeading(context.numbering, object, context.lang)
        : `${kindLabel('table', context.lang)} ?`
      // The caption text is what a reader sees, so its marks must not land in
      // front of the derived `表 1` label. The label is written without a
      // position; the caption's first character gets one.
      out.write(caption)
      writeCaption(node, 'table_caption', offset, block, context)
      out.write(BLOCK_SEPARATOR)
      node.forEach((child, childOffset) => {
        if (child.type.name === 'table') renderTable(child, offset + 1 + childOffset, block, context)
      })
      return
    }
    case 'table':
    case 'table_row':
    case 'table_cell':
    case 'table_header':
    case 'table_caption':
    case 'figure_caption':
    case 'image':
      // Written by their block; a cell is reached through `renderTable`, which
      // is the only caller that has the grid to size it against.
      return
    default:
      // Anything else keeps its text; nothing may disappear from a context the
      // model is asked to rewrite.
      renderInline(node, offset, block, context)
      out.write(BLOCK_SEPARATOR)
  }
}

/** `图 3　` / `表 2　`: the part of a caption line the document derives. */
function captionHeading(
  numbering: ReturnType<typeof numberDocument>,
  object: Parameters<typeof captionLine>[1],
  lang: Lang
): string {
  const label = kindLabel(object.kind, lang)
  const head = object.number ? `${label} ${object.number}` : label
  return object.text ? `${head}\u3000` : head
}

/**
 * The caption's own text, drawn with its document positions registered, so a
 * selection inside a caption gets its marks around the words it selected.
 */
function writeCaption(
  block: PMNode,
  type: 'figure_caption' | 'table_caption',
  offset: number,
  state: BlockState,
  context: RenderContext
): void {
  block.forEach((child, childOffset) => {
    // `renderInline` takes the parent's own position, and a caption's content
    // starts one position after the caption itself.
    if (child.type.name === type) renderInline(child, offset + 1 + childOffset, state, context)
  })
}

/**
 * A GFM pipe table under the caption `table_block` already wrote.
 *
 * The grid is expanded: a cell with `colspan` 2 occupies two columns and the
 * second one is left empty, and a `rowspan` leaves the covered cells empty in
 * the rows below. That is exactly what a Markdown reader shows, so a model that
 * copies a row still sees the same shape the reader does.
 */
function renderTable(node: PMNode, offset: number, block: BlockState, context: RenderContext): void {
  const { out } = block
  const rows: PMNode[] = []
  node.forEach((row) => rows.push(row))
  if (!rows.length) return

  const columns = Math.max(
    1,
    ...rows.map((row) => {
      let width = 0
      row.forEach((cell) => {
        width += Math.max(1, Number(cell.attrs.colspan) || 1)
      })
      return width
    })
  )

  const covered: boolean[][] = rows.map(() => Array<boolean>(columns).fill(false))
  const lines: string[] = []

  rows.forEach((row, rowIndex) => {
    const cells: string[] = []
    let column = 0
    let running = offset + 1
    // The grid's own start is a real position too (between the caption and the
    // first cell), and it is where a selection of the table begins.
    if (rowIndex === 0) out.point(offset)
    row.forEach((cell) => {
      const cellPosition = running
      running += cell.nodeSize
      while (column < columns && covered[rowIndex][column]) {
        cells.push('')
        column += 1
      }
      const inner: BlockState = { out: new Out(), cited: block.cited, footnotes: block.footnotes }
      inner.out.point(cellPosition)
      cell.forEach((childNode, childOffset) =>
        renderInline(childNode, cellPosition + 1 + childOffset, inner, context)
      )
      const text = inner.out.text().trim().replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')
      cells.push(text)
      const colspan = Math.max(1, Number(cell.attrs.colspan) || 1)
      const rowspan = Math.max(1, Number(cell.attrs.rowspan) || 1)
      for (let dr = 0; dr < rowspan; dr += 1) {
        const target = rowIndex + dr
        if (target >= rows.length) continue
        covered[target] ??= Array<boolean>(columns).fill(false)
        for (let dc = 0; dc < colspan; dc += 1) {
          if (column + dc < columns) covered[target][column + dc] = true
        }
      }
      // The covered columns of this same row are printed as empty cells below.
      for (let dc = 1; dc < colspan; dc += 1) cells.push('')
      column += colspan
    })
    while (column < columns) {
      cells.push('')
      column += 1
    }
    lines.push(`| ${cells.join(' | ')} |`)
    if (rowIndex === 0) lines.push(`| ${Array.from({ length: columns }, () => '---').join(' | ')} |`)
  })

  out.write(`${lines.join('\n')}${BLOCK_SEPARATOR}`)
}

function renderInline(node: PMNode, offset: number, block: BlockState, context: RenderContext): void {
  const { out } = block
  node.forEach((child, childOffset) => {
    const position = offset + 1 + childOffset
    if (child.isText) {
      const marks = marksOf(child)
      const value = child.text ?? ''
      if (marks.open) {
        out.point(position)
        out.write(marks.open)
      }
      for (let i = 0; i < value.length; i += 1) {
        out.point(position + i)
        out.write(value[i])
      }
      if (marks.close) out.write(marks.close)
      return
    }
    switch (child.type.name) {
      case 'math_inline':
        out.point(position)
        out.write(`$${String(child.attrs.latex ?? '')}$`)
        return
      case 'citation': {
        out.point(position)
        const ids = (child.attrs.ids as string[] | undefined) ?? []
        const marker = context.citation.markers[ids.join(',')] ?? '[?]'
        const locator = typeof child.attrs.locator === 'string' ? child.attrs.locator : null
        const prefix = typeof child.attrs.prefix === 'string' ? child.attrs.prefix : ''
        const suffix = typeof child.attrs.suffix === 'string' ? child.attrs.suffix : ''
        if (prefix) out.write(prefix)
        out.write(withLocator(marker, locator))
        if (suffix) out.write(suffix)
        for (const id of ids) block.cited.add(id)
        return
      }
      case 'cross_ref': {
        out.point(position)
        const target = child.attrs.target ? String(child.attrs.target) : null
        const form = child.attrs.form === 'number' ? 'number' : 'label'
        out.write(crossRefText(context.numbering, target, form, context.lang))
        return
      }
      case 'footnote': {
        out.point(position)
        const id = String(child.attrs.id ?? '')
        const known = context.numbering.footnotes.find((entry) => entry.id === id)
        const number = known?.number ?? block.footnotes.length + 1
        out.write(`[^${number}]`)
        if (!block.footnotes.some((entry) => entry.number === number)) {
          block.footnotes.push({ number, text: footnoteText(child, context) })
        }
        return
      }
      case 'image':
        return
      default:
        renderInline(child, position - 1, block, context)
    }
  })
}

/** A footnote's own prose, formulas included, on one line. */
function footnoteText(node: PMNode, context: RenderContext): string {
  const lines: string[] = []
  node.forEach((child) => {
    const inner: BlockState = { out: new Out(), cited: new Set(), footnotes: [] }
    renderInline(child, -1, inner, context)
    const text = inner.out.text().trim()
    if (text) lines.push(text)
  })
  return lines.join(' ')
}

/** The Markdown markers for a text run's marks, outermost first. */
function marksOf(node: PMNode): { open: string; close: string } {
  const names = new Set(node.marks.map((mark) => mark.type.name))
  let open = ''
  let close = ''
  if (names.has('strong')) {
    open += '**'
    close = `**${close}`
  }
  if (names.has('em')) {
    open += '*'
    close = `*${close}`
  }
  if (names.has('code')) {
    open += '`'
    close = `\`${close}`
  }
  if (names.has('sup')) {
    open += '<sup>'
    close = `</sup>${close}`
  }
  if (names.has('sub')) {
    open += '<sub>'
    close = `</sub>${close}`
  }
  return { open, close }
}

// ---------------------------------------------------------------------------
// Budget and tails
// ---------------------------------------------------------------------------

/**
 * Sections nearest to the current one first: after it, then before it, then one
 * further out on either side. Distance, not document position, decides what the
 * budget pays for.
 */
function sectionsInOrder(sections: string[], current: string): string[] {
  const index = sections.indexOf(current)
  if (sections.length <= 1) return [...sections]
  const start = index < 0 ? 0 : index
  const order: string[] = [sections[start]]
  for (let distance = 1; distance < sections.length; distance += 1) {
    const after = sections[start + distance]
    const before = sections[start - distance]
    if (after !== undefined) order.push(after)
    if (before !== undefined) order.push(before)
  }
  return order
}

function bibliographyTail(
  citation: ReturnType<typeof formatCitations>,
  cited: Set<string>,
  lang: Lang,
  heading: boolean
): string {
  const entries = citation.entries.filter((entry) => cited.has(entry.id))
  if (!entries.length) return ''
  const title = heading ? `## ${lang === 'zh' ? '参考文献' : 'References'}\n\n` : ''
  return `\n\n${title}${entries.map((entry) => `${entry.label} ${entry.text}`).join('\n')}`
}
