/**
 * The export plan: the shape every exporter walks.
 *
 * Without it, four exporters each re-implement "walk the document, resolve the
 * numbers, format the citations", and they drift — which is exactly the
 * failure mode this spike exists to rule out. Instead:
 *
 *     document.json ──numbering──▶ plan ──▶ Word / Typst / LaTeX / Markdown
 *
 * The plan is *text*, not layout: runs of characters with a few semantic
 * markers, block structure, and every number already resolved to a string. So
 * an exporter never needs to know what a `cross_ref` means, and a numbering
 * bug shows up in all four exports at once instead of one.
 *
 * Costs nothing to keep: it is a plain object, so tests can assert on it.
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { Reference } from '../../../shared/writing/schema/json.ts'
import {
  crossRefText,
  kindLabel,
  numberDocument,
  plainText,
  type Lang,
  type Numbering
} from '../../../shared/writing/schema/numbering.ts'
import { formatCitations, withLocator, type FormattedCitation } from '../../../shared/writing/citations/index.ts'

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

export interface MarkSet {
  strong?: boolean
  em?: boolean
  sup?: boolean
  sub?: boolean
  code?: boolean
  /** Struck through: a suggestion deletion the author has not decided yet. */
  strike?: boolean
  link?: string | null
}

/**
 * An undecided edit carried by an inline node. Word exports these as tracked
 * changes; every other exporter works on a plan where they are already
 * accepted (see `keepSuggestions`), so the field never reaches it by default.
 */
export interface Suggestion {
  kind: 'insert' | 'delete'
  id: string
  author: string
  time: string
}

export type Run =
  | { kind: 'text'; text: string; marks: MarkSet; suggestion?: Suggestion }
  | { kind: 'math'; latex: string; suggestion?: Suggestion }
  /** "[2]" — number cluster; the node's own page locator is appended to this. */
  | { kind: 'citation'; marker: string; keys: string[]; superscript: boolean; suggestion?: Suggestion }
  /** "图 " + a link to the target's number, or just the number. */
  | {
      kind: 'crossref'
      target: string
      form: 'label' | 'number'
      label: string
      number: string
      /**
       * The heading a reference points at has no number (摘要, 参考文献): the
       * run prints its words, because there is no number a field or `\ref`
       * could resolve to.
       */
      unnumbered?: boolean
      /** The target's own words, for the exporters that print text instead of a number. */
      text?: string
      suggestion?: Suggestion
    }
  | { kind: 'footnote'; number: number; blocks: Block[]; suggestion?: Suggestion }

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export interface ImageRef {
  /** Manuscript-relative src, e.g. `assets/pipeline.png`. */
  src: string
  alt: string
  width: number
  height: number
}

export interface Cell {
  colspan: number
  rowspan: number
  header: boolean
  blocks: Block[]
}

/** Text alignment, as the source file's attributes spell it. */
export type PlanAlign = 'justify' | 'left' | 'center' | 'right'
/** The alignment an object block can carry; `justify` is meaningless for one. */
export type PlanBlockAlign = 'center' | 'left' | 'right'

/**
 * What an author chose for one block, or the layout's defaults.
 *
 * `align: null` on a paragraph is "follow the export layout" (justified Chinese
 * body), `indentFirst: null` is the layout's 2-character first line, and
 * `indentLeft` counts units of two hanzi. Objects are centred when they say
 * nothing.
 */
export interface BlockLayout {
  align: PlanAlign | null
  indentFirst: boolean | null
  indentLeft: number
}

const LAYOUT_DEFAULT: BlockLayout = { align: null, indentFirst: null, indentLeft: 0 }

/** Reads the schema's layout attributes, clamping what a hand-edited file can hold. */
function readLayout(node: PMNode): BlockLayout {
  const align = node.attrs.align
  const indentFirst = node.attrs.indentFirst
  return {
    align:
      align === 'justify' || align === 'left' || align === 'center' || align === 'right' ? align : null,
    indentFirst: indentFirst === true ? true : indentFirst === false ? false : null,
    indentLeft: Math.min(4, Math.max(0, Math.round(Number(node.attrs.indentLeft) || 0)))
  }
}

function readBlockAlign(node: PMNode): PlanBlockAlign {
  const align = node.attrs.align
  return align === 'left' || align === 'right' ? align : 'center'
}

export type Block =
  | { kind: 'title'; runs: Run[]; align: PlanAlign | null }
  | { kind: 'page_break' }
  | {
      kind: 'heading'
      level: number
      id: string
      /** Empty for an unnumbered heading (摘要, 参考文献, 致谢). */
      number: string
      /** False when the author switched 编号 off for this heading. */
      numbered: boolean
      runs: Run[]
      align: PlanAlign | null
    }
  | {
      kind: 'toc'
      /** The current headings, with their derived numbers — what Word pre-fills and Markdown prints. */
      entries: TocEntry[]
    }
  | {
      kind: 'paragraph'
      runs: Run[]
      /** `quote` and `code` are the two paragraph styles the plan allows. */
      style: 'body' | 'quote' | 'list'
      align: PlanAlign | null
      indentFirst: boolean | null
      indentLeft: number
      list?: {
        ordered: boolean
        level: number
        index: number
        /** First number of the outermost list this paragraph belongs to. */
        start: number
        /** Stable per list, so exporters can start a new Word/numbering list. */
        listId: number
      }
    }
  | { kind: 'code'; text: string; lang: string }
  | { kind: 'figure'; id: string; number: string; label: string; image: ImageRef | null; caption: Run[]; align: PlanBlockAlign }
  | {
      kind: 'table'
      id: string
      number: string
      label: string
      caption: Run[]
      grid: number[]
      rows: Cell[][]
      headerRows: number
      align: PlanBlockAlign
    }
  | { kind: 'equation'; id: string; number: string; latex: string; align: PlanBlockAlign }
  | { kind: 'bibliography'; entries: Array<{ id: string; label: string; text: string }> }

export interface Plan {
  lang: Lang
  title: string
  blocks: Block[]
  numbering: Numbering
  citation: FormattedCitation
  /** LaTeX sources temml could not parse; empty means every formula exports. */
  mathFailures: string[]
}

/** One line of the table of contents. */
export interface TocEntry {
  /** The heading's printed line: its number, a gap, then its words. */
  text: string
  level: number
  /** The heading's id, for Word's hyperlink and Markdown's anchor. */
  id: string
}

export interface PlanOptions {
  /** Force the reference list to the end even if no such heading exists. */
  appendBibliography?: boolean
  /**
   * Keep undecided suggestions on the runs. Only the Word exporter wants
   * them (as tracked changes); every other output is defined as "accept all",
   * which is also the default, so adding an exporter cannot leak deleted text.
   */
  keepSuggestions?: boolean
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

export function buildPlan(
  doc: PMNode,
  references: Reference[],
  options: PlanOptions = {}
): Plan {
  const lang: Lang = doc.attrs.lang === 'en' ? 'en' : 'zh'
  const numbering = numberDocument(doc, { headingNumbering: doc.attrs.headingNumbering !== false })
  const citation = formatCitations(references, numbering)
  const mathFailures: string[] = []
  const builder = new PlanBuilder({ lang, numbering, citation, mathFailures })

  const blocks: Block[] = []
  let title = ''
  // The table of contents lists the headings that exist *before* the plan inserts
  // the derived bibliography heading: an entry for a heading the author did not
  // write (and that only exists in the export) would be a line in the list with
  // nothing to point at on screen.
  const tocEntries = tocEntriesOf(doc, numbering)
  doc.forEach((child) => {
    if (child.type.name === 'title') {
      title = child.textContent
      // An empty title line is a placeholder on screen, not content: exporting
      // it would leave a blank centred line (and an empty metadata title) in
      // every format. The readers' own file name is what stands in for it.
      if (!title.trim()) return
    }
    blocks.push(...builder.block(child, tocEntries))
  })

  const withBibliography = insertBibliography(blocks, citation, lang, options)
  const accepted = options.keepSuggestions ? withBibliography : acceptAll(withBibliography)
  return { lang, title, blocks: accepted, numbering, citation, mathFailures }
}

interface BuilderInit {
  lang: Lang
  numbering: Numbering
  citation: FormattedCitation
  mathFailures: string[]
}

class PlanBuilder {
  /** Footnote numbers follow document order, including notes in notes. */
  private footnoteCount = 0
  /** One id per distinct list, so exporters can restart numbering per list. */
  private listCount = 0
  private readonly init: BuilderInit

  constructor(init: BuilderInit) {
    this.init = init
  }

  block(node: PMNode, tocEntries: TocEntry[] = []): Block[] {
    switch (node.type.name) {
      case 'title':
        return [{ kind: 'title', runs: this.inline(node), align: readLayout(node).align }]
      case 'toc':
        return [{ kind: 'toc', entries: tocEntries }]
      case 'heading': {
        const object = this.init.numbering.objects.get(String(node.attrs.id))
        return [
          {
            kind: 'heading',
            level: Math.min(Math.max(Number(node.attrs.level) || 1, 1), 3),
            id: String(node.attrs.id ?? ''),
            number: object?.number ?? '',
            numbered: node.attrs.numbered !== false,
            runs: this.inline(node),
            align: readLayout(node).align
          }
        ]
      }
      case 'paragraph': {
        const layout = readLayout(node)
        return [{ kind: 'paragraph', runs: this.inline(node), style: 'body', ...layout }]
      }
      case 'page_break':
        return [{ kind: 'page_break' }]
      case 'blockquote': {
        const out: Block[] = []
        node.forEach((child) =>
          out.push({ kind: 'paragraph', runs: this.inline(child), style: 'quote', ...LAYOUT_DEFAULT })
        )
        return out
      }
      case 'bullet_list':
      case 'ordered_list':
        return this.list(node, 0)
      case 'code_block':
        return [{ kind: 'code', text: node.textContent, lang: String(node.attrs.lang ?? '') }]
      case 'figure': {
        const object = this.init.numbering.objects.get(String(node.attrs.id))
        let image: ImageRef | null = null
        let caption: Run[] = []
        node.forEach((child) => {
          if (child.type.name === 'image') {
            image = {
              src: String(child.attrs.src ?? ''),
              alt: String(child.attrs.alt ?? ''),
              width: Number(child.attrs.width) || 480,
              height: Number(child.attrs.height) || 240
            }
          }
          if (child.type.name === 'figure_caption') caption = this.inline(child)
        })
        return [
          {
            kind: 'figure',
            id: String(node.attrs.id ?? ''),
            number: object?.number ?? '?',
            label: kindLabel('figure', this.init.lang),
            image,
            caption,
            align: readBlockAlign(node)
          }
        ]
      }
      case 'table_block': {
        const object = this.init.numbering.objects.get(String(node.attrs.id))
        let caption: Run[] = []
        let rows: Cell[][] = []
        let grid: number[] = []
        node.forEach((child) => {
          if (child.type.name === 'table_caption') caption = this.inline(child)
          if (child.type.name === 'table') {
            // A stored grid wins (the table worker writes one when a column is
            // dragged); otherwise the cells' own widths, then an even split.
            grid =
              (child.attrs.grid as number[] | null) ??
              gridFromColwidths(child) ??
              deriveGrid(child)
            rows = []
            child.forEach((row) => {
              const cells: Cell[] = []
              row.forEach((cell) => {
                cells.push({
                  colspan: Math.max(1, Number(cell.attrs.colspan) || 1),
                  rowspan: Math.max(1, Number(cell.attrs.rowspan) || 1),
                  header: cell.type.name === 'table_header',
                  blocks: this.blocksOf(cell)
                })
              })
              rows.push(cells)
            })
          }
        })
        // Every leading row made only of header cells repeats on each page (a
        // table may have a multi-row header), and the first body row ends it.
        let headerRows = 0
        while (headerRows < rows.length && rows[headerRows].length > 0 && rows[headerRows].every((cell) => cell.header)) {
          headerRows += 1
        }
        return [
          {
            kind: 'table',
            id: String(node.attrs.id ?? ''),
            number: object?.number ?? '?',
            label: kindLabel('table', this.init.lang),
            caption,
            grid,
            rows,
            headerRows,
            align: readBlockAlign(node)
          }
        ]
      }
      case 'math_display': {
        const object = this.init.numbering.objects.get(String(node.attrs.id))
        return [
          {
            kind: 'equation',
            id: String(node.attrs.id ?? ''),
            number: object?.number ?? '?',
            latex: String(node.attrs.latex ?? ''),
            align: readBlockAlign(node)
          }
        ]
      }
      default:
        return node.isTextblock
          ? [{ kind: 'paragraph', runs: this.inline(node), style: 'body', ...readLayout(node) }]
          : []
    }
  }

  private blocksOf(parent: PMNode): Block[] {
    const out: Block[] = []
    parent.forEach((child) => out.push(...this.block(child)))
    return out
  }

  private list(node: PMNode, level: number, parent?: { start: number; listId: number }): Block[] {
    const ordered = node.type.name === 'ordered_list'
    const start = ordered ? Number(node.attrs.order) || 1 : 1
    const listId = parent?.listId ?? (this.listCount += 1)
    const out: Block[] = []
    let index = 0
    node.forEach((item) => {
      index += 1
      let first = true
      item.forEach((child) => {
        if (child.type.name === 'bullet_list' || child.type.name === 'ordered_list') {
          // A nested list is its own list for numbering purposes, but shares
          // the outer list's id so exporters can group the whole tree.
          out.push(...this.list(child, level + 1, { start, listId }))
          return
        }
        if (child.type.name === 'paragraph' && first) {
          out.push({
            kind: 'paragraph',
            runs: this.inline(child),
            style: 'list',
            list: { ordered, level, index, start, listId },
            // A list item's indents are the list's own; the block's attributes
            // would fight the numbering. Alignment still follows the author.
            align: readLayout(child).align,
            indentFirst: null,
            indentLeft: 0
          })
          first = false
          return
        }
        out.push(...this.block(child))
        first = false
      })
    })
    return out
  }

  inline(parent: PMNode): Run[] {
    const out: Run[] = []
    parent.forEach((node) => {
      if (node.isText) {
        out.push({ kind: 'text', text: node.text ?? '', marks: readMarks(node), suggestion: readSuggestion(node) })
        return
      }
      switch (node.type.name) {
        case 'math_inline':
          out.push({ kind: 'math', latex: String(node.attrs.latex ?? ''), suggestion: readSuggestion(node) })
          break
        case 'citation': {
          const key = (node.attrs.ids as string[]).join(',')
          // Markers are keyed by ids only, so the same cluster cited twice with
          // different pages stays one key; the locator is appended per node and
          // must not be cached with the marker.
          const base = this.init.citation.markers[key] ?? '[?]'
          const locator = typeof node.attrs.locator === 'string' ? node.attrs.locator : null
          out.push({
            kind: 'citation',
            marker: withLocator(base, locator),
            keys: (node.attrs.ids as string[]) ?? [],
            superscript: isSuperscriptStyle(base),
            suggestion: readSuggestion(node)
          })
          break
        }
        case 'cross_ref': {
          const target = String(node.attrs.target ?? '')
          const form = node.attrs.form === 'number' ? 'number' : 'label'
          const object = this.init.numbering.objects.get(target)
          out.push({
            kind: 'crossref',
            target,
            form,
            label: object ? kindLabel(object.kind, this.init.lang) : '',
            number:
              crossRefText(this.init.numbering, target, 'number', this.init.lang) === '??'
                ? '??'
                : (object?.number ?? '??'),
            ...(object && !object.number
              ? { unnumbered: true, text: crossRefText(this.init.numbering, target, 'label', this.init.lang) }
              : {}),
            suggestion: readSuggestion(node)
          })
          break
        }
        case 'footnote': {
          this.footnoteCount += 1
          out.push({
            kind: 'footnote',
            number: this.footnoteCount,
            blocks: this.blocksOf(node),
            suggestion: readSuggestion(node)
          })
          break
        }
        default:
          break
      }
    })
    return out
  }
}

/** The undecided edit on a node, if it carries one. */
function readSuggestion(node: PMNode): Suggestion | undefined {
  for (const mark of node.marks) {
    if (mark.type.name !== 'suggestion_insert' && mark.type.name !== 'suggestion_delete') continue
    return {
      kind: mark.type.name === 'suggestion_insert' ? 'insert' : 'delete',
      id: String(mark.attrs.id ?? ''),
      author: String(mark.attrs.author ?? ''),
      time: String(mark.attrs.time ?? '')
    }
  }
  return undefined
}

function readMarks(node: PMNode): MarkSet {
  const marks: MarkSet = {}
  for (const mark of node.marks) {
    switch (mark.type.name) {
      case 'strong':
        marks.strong = true
        break
      case 'em':
        marks.em = true
        break
      case 'sup':
        marks.sup = true
        break
      case 'sub':
        marks.sub = true
        break
      case 'code':
        marks.code = true
        break
      case 'suggestion_delete':
        // Only an *undecided* deletion is struck; see the Word exporter's note.
        marks.strike = true
        break
      case 'link':
        marks.link = String(mark.attrs.href ?? '')
        break
      default:
        break
    }
  }
  return marks
}

/**
 * "Accept all" on the plan: insertion text stays (without the marker), deletion
 * text goes away. Used for every exporter except Word, so the default plan can
 * never hand a deleted sentence to Typst or Markdown.
 */
function acceptAll(blocks: Block[]): Block[] {
  return blocks.map((block) => {
    switch (block.kind) {
      case 'title':
      case 'heading':
      case 'paragraph':
        return { ...block, runs: acceptRuns(block.runs) }
      case 'toc':
        // The entries are the headings' own text; a heading whose words carried
        // an undecided suggestion reads as accepted here for the same reason it
        // does in the heading itself.
        return block
      case 'figure':
        return { ...block, caption: acceptRuns(block.caption) }
      case 'table':
        return {
          ...block,
          caption: acceptRuns(block.caption),
          rows: block.rows.map((row) => row.map((cell) => ({ ...cell, blocks: acceptAll(cell.blocks) })))
        }
      default:
        return block
    }
  })
}

function acceptRuns(runs: Run[]): Run[] {
  if (!runs.some((run) => run.suggestion)) return runs
  const out: Run[] = []
  for (const run of runs) {
    if (run.suggestion?.kind === 'delete') continue
    out.push(run.suggestion ? { ...run, suggestion: undefined } : run)
  }
  return out
}

/**
 * The headings the table of contents lists, in document order — the same
 * numbering the body prints, so an entry can never disagree with its heading.
 *
 * Footnote bodies are not walked: a heading cannot live inside one, and a list
 * entry read out of a note would point at a line that is not on the page.
 */
export function tocEntriesOf(doc: PMNode, numbering: Numbering): TocEntry[] {
  const entries: TocEntry[] = []
  doc.descendants((node) => {
    if (node.type.name === 'footnote') return false
    if (node.type.name !== 'heading') return true
    const level = Math.min(Math.max(Number(node.attrs.level) || 1, 1), 3)
    const object = node.attrs.id ? numbering.objects.get(String(node.attrs.id)) : undefined
    const number = object?.number ?? ''
    const text = plainText(node)
    entries.push({
      // The form Word prints in its own TOC: the number, a gap, then the
      // heading's words. An unnumbered heading is just its words.
      text: number ? `${number}\u3000${text}` : text,
      level,
      id: String(node.attrs.id ?? '')
    })
    return true
  })
  return entries
}

/** GB/T 7714 numbers citations as a superscript; other CSL styles don't. */
function isSuperscriptStyle(marker: string): boolean {
  return /^\[[0-9]/.test(marker) || /^[0-9]/.test(marker)
}

function deriveGrid(table: PMNode): number[] {
  // `rowsLeft[c]` is how many rows below the current one column `c` is still
  // occupied by a cell whose rowspan started above. It is rebuilt per row: a
  // column released at the end of one row must be free again at the next, or a
  // 5-row, 4-column table ends up with 16 grid columns and four cells per row —
  // which is the shape Word repairs or drops on open (audit item 18).
  let rowsLeft: number[] = []
  let columns = 0
  table.forEach((row) => {
    let column = 0
    const next: number[] = []
    row.forEach((cell) => {
      const colspan = Math.max(1, Number(cell.attrs.colspan) || 1)
      const rowspan = Math.max(1, Number(cell.attrs.rowspan) || 1)
      while ((rowsLeft[column] ?? 0) > 0) {
        next[column] = rowsLeft[column] - 1
        column += 1
      }
      for (let span = 0; span < colspan; span += 1) {
        next[column + span] = Math.max(next[column + span] ?? 0, rowspan - 1)
        rowsLeft[column + span] = 0
      }
      column += colspan
      columns = Math.max(columns, column)
    })
    // Columns a cell above still covers, past the last cell of this row.
    for (let c = 0; c < rowsLeft.length; c += 1)
      if ((rowsLeft[c] ?? 0) > 0 && next[c] === undefined) next[c] = rowsLeft[c] - 1
    rowsLeft = next
  })
  return Array.from({ length: columns }, () => Math.floor(9350 / Math.max(1, columns)))
}

/**
 * The column widths the table worker stored on its cells, in CSS pixels.
 *
 * prosemirror-tables writes a dragged width as `colwidth` on every cell of that
 * column (a merged cell holds one entry per column it spans). The first row
 * describes every column, so it is the one read; a table where any cell in it
 * lacks a width has no usable grid and the caller falls back to an even split.
 */
function gridFromColwidths(table: PMNode): number[] | null {
  const widths: number[] = []
  let first = true
  let complete = true
  table.forEach((row) => {
    if (!first) return
    first = false
    row.forEach((cell) => {
      const list = cell.attrs.colwidth
      if (!Array.isArray(list) || !list.length) {
        complete = false
        return
      }
      for (const value of list) {
        const width = Number(value)
        if (!Number.isFinite(width) || width <= 0) complete = false
        else widths.push(width)
      }
    })
  })
  return complete && widths.length ? widths : null
}

// ---------------------------------------------------------------------------
// Bibliography placement
// ---------------------------------------------------------------------------

const REFERENCE_TITLES = ['参考文献', 'references', 'bibliography', '参考资料']

/**
 * Where the reference list goes.
 *
 * The manuscript carries a plain heading "参考文献" (the author wrote it); the
 * entries themselves are not in the document, because they are derived from
 * the citations. So the exporters insert the list right after that heading, and
 * append it at the end when the author forgot the heading. Either way the
 * entries are never stored, which is what stops them from disagreeing with the
 * citations.
 */
function insertBibliography(
  blocks: Block[],
  citation: FormattedCitation,
  lang: Lang,
  options: PlanOptions
): Block[] {
  const entries = citation.entries.map(({ id, label, text }) => ({ id, label, text }))
  const marker: Block = { kind: 'bibliography', entries }
  const headingIndex = blocks.findIndex(
    (block) => block.kind === 'heading' && REFERENCE_TITLES.includes(normalize(block.runs))
  )
  if (headingIndex >= 0) {
    const at = headingIndex + 1
    return [...blocks.slice(0, at), marker, ...blocks.slice(at)]
  }
  if (!entries.length) return blocks
  if (options.appendBibliography === false) return blocks
  const heading: Block = {
    kind: 'heading',
    level: 1,
    id: 'bibliography',
    number: '',
    // The derived reference heading is a section outside the count, like the
    // one the author writes for themselves: numbering it would print 6 参考文献
    // in a document whose author switched numbering off by hand.
    numbered: false,
    runs: [{ kind: 'text', text: lang === 'en' ? 'References' : '参考文献', marks: {} }],
    align: null
  }
  return [...blocks, heading, marker]
}

export function normalize(runs: Run[]): string {
  return runs
    .map((run) => (run.kind === 'text' ? run.text : run.kind === 'citation' ? run.marker : ''))
    .join('')
    .trim()
    .toLowerCase()
}

// ---------------------------------------------------------------------------
// Small helpers exporters share
// ---------------------------------------------------------------------------

export function runsText(runs: Run[]): string {
  return runs
    .map((run) => {
      switch (run.kind) {
        case 'text':
          return run.text
        case 'math':
          return `$${run.latex}$`
        case 'citation':
          return run.marker
        case 'crossref':
          return run.form === 'label' ? `${run.label} ${run.number}`.trim() : run.number
        case 'footnote':
          return `[${run.number}]`
        default:
          return ''
      }
    })
    .join('')
}

/** All footnotes in document order, each with its number. */
export function footnotes(blocks: Block[]): Array<{ number: number; blocks: Block[] }> {
  const out: Array<{ number: number; blocks: Block[] }> = []
  const walkRuns = (runs: Run[]) => {
    for (const run of runs) {
      if (run.kind === 'footnote') {
        out.push({ number: run.number, blocks: run.blocks })
        walk(run.blocks)
      }
    }
  }
  const walk = (list: Block[]) => {
    for (const block of list) {
      switch (block.kind) {
        case 'title':
        case 'heading':
        case 'paragraph':
          walkRuns(block.runs)
          break
        case 'figure':
          walkRuns(block.caption)
          break
        case 'table':
          walkRuns(block.caption)
          for (const row of block.rows) for (const cell of row) walk(cell.blocks)
          break
        default:
          break
      }
    }
  }
  walk(blocks)
  return out.sort((a, b) => a.number - b.number)
}
