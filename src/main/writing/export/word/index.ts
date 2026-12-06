/**
 * Word (.docx) exporter: plan → docx.
 *
 * Everything is expressed with Word's own mechanisms, which is what makes the
 * file usable *after* export — the fidelity bar in docs/plan/writing.md:
 *
 * | Looks like              | Is                                    |
 * |-------------------------|---------------------------------------|
 * | Caption "图 3　…"        | `SEQ 图` field + bookmark             |
 * | "如图 3 所示"            | `REF` field to that bookmark          |
 * | Equations               | OMML (`m:oMath`), editable in Word    |
 * | Footnotes               | real `w:footnote`                     |
 * | Lists                   | `w:numbering`, Word's own list styles |
 * | Bibliography            | citation module text, hanging indent  |
 * | TOC (opt-in)            | `TOC` field, filled from Heading 1–3  |
 *
 * Styling runs through named paragraph styles only (see styles.ts), so the
 * navigation pane, the TOC field and "restyle the whole document in Word"
 * keep working. The numbers are already resolved by plan.ts; this file only
 * turns them into fields, so a wrong number cannot be a Word-only bug.
 */
import {
  AlignmentType,
  BorderStyle,
  Bookmark,
  Document,
  DeletedTextRun,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  InsertedTextRun,
  ImageRun,
  ImportedXmlComponent,
  LevelFormat,
  PageBreak,
  PageNumber,
  Packer,
  Paragraph,
  SimpleField,
  Tab,
  Table,
  TableCell,
  TableLayoutType,
  TableOfContents,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  type FileChild,
  type IRunOptions,
  type ITableBordersOptions,
  type ITableCellBorders,
  type NumberingDefinition,
  type ParagraphChild
} from 'docx'
import { anchorName } from '../../../../shared/writing/citations/index.ts'
import { equationNumber } from '../../../../shared/writing/schema/numbering.ts'
import {
  buildPlan,
  runsText,
  type Block,
  type Cell,
  type MarkSet,
  type Plan,
  type PlanAlign,
  type PlanBlockAlign,
  type Run,
  type Suggestion,
  type TocEntry
} from '../plan.ts'
import type { ExportInput, ExportOutput, Exporter } from '../types.ts'
import { fitImage, loadImage } from './assets.ts'
import { latexToOmml } from './omml.ts'
import {
  A4,
  HEADING_NUMBER_STYLE,
  MARGIN,
  TEXT_WIDTH,
  TWIP_PER_CM,
  characterStyles,
  paragraphStyles,
  resolveStyles,
  textHeightPx,
  textWidthPx,
  type WordStyleOptions
} from './styles.ts'

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface WordExportOptions {
  /**
   * Insert a TOC field after the title.
   *
   * Superseded by the document's own `toc` node: when the author put a table of
   * contents somewhere, that is where it goes, and the old option no longer
   * decides the position. It is kept so a caller that predates the node still
   * gets a list (after the title, the old place); the app itself passes the
   * node and never this flag.
   */
  toc?: boolean
  /** Override any of the style defaults (see STYLE_PRESETS). */
  styles?: Partial<WordStyleOptions>
  /** Document title metadata; the manuscript title wins when present. */
  title?: string
  author?: string
}

export interface WordBuildResult {
  data: Uint8Array
  plan: Plan
  /** SEQ / REF / TOC fields written; Word shows their cached values at once. */
  fields: number
  /** One entry per formula that could not become OMML. */
  mathFailures: string[]
  /** Image `src` values that could not be read from `assets/`. */
  missingImages: string[]
  /** Suggestions on a cross-reference or footnote, output as accepted. */
  suggestionFallbacks: number
  /** Already in Chinese, ready for ExportOutput.warnings. */
  warnings: string[]
}

/** The frozen exporter contract: default options, one `${baseName}.docx`. */
export const exportDocx: Exporter = async (input: ExportInput) => exportWord(input)

export async function exportWord(input: ExportInput, options: WordExportOptions = {}): Promise<ExportOutput> {
  const result = await buildDocx(input, options)
  return {
    files: [{ path: `${input.baseName}.docx`, data: result.data }],
    warnings: result.warnings
  }
}

/** Build the package and return what the tests and the UI want to know about it. */
export async function buildDocx(input: ExportInput, options: WordExportOptions = {}): Promise<WordBuildResult> {
  // Word is the only output that keeps undecided edits; every other exporter
  // receives an already-accepted plan.
  const plan = buildPlan(input.doc, input.references, { keepSuggestions: true })
  const styles = resolveStyles(plan.lang, options.styles)
  const writer = new WordWriter({ plan, styles, options, assetsDir: input.assetsDir })
  // The children are built first: that is where list definitions, image sizes
  // and failed formulas are discovered, and numbering.xml has to be complete
  // before the Document exists.
  const children = writer.children()
  // Word "repairs" a document body that holds no paragraph; an empty
  // manuscript is not a broken file, it is a document with nothing in it yet.
  if (!children.length) children.push(new Paragraph({}))

  const document = new Document({
    creator: options.author ?? '旁问 · Aside',
    title: options.title ?? (plan.title || input.baseName),
    description: 'Exported from 旁问 · Aside',
    styles: { paragraphStyles: paragraphStyles(styles), characterStyles: characterStyles() },
    numbering: { config: writer.numberingConfig() },
    // Ask Word to refresh fields on open; the cached values are already right,
    // this only helps after the reader edits in Word.
    features: { updateFields: true },
    sections: [
      {
        properties: { page: { size: A4, margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } } },
        footers: { default: new Footer({ children: [pageNumberFooter(styles)] }) },
        children
      }
    ]
  })

  const data = new Uint8Array(await Packer.toBuffer(document))
  const warnings: string[] = []
  if (writer.mathFailures.length) warnings.push(`${writer.mathFailures.length} 条公式未能转换`)
  if (writer.missingImages.length) warnings.push(`${writer.missingImages.length} 张图片未能读取`)
  if (writer.suggestionFallbacks) {
    warnings.push(`${writer.suggestionFallbacks} 处公式或引用上的建议已按接受导出`)
  }
  return {
    data,
    plan,
    fields: writer.fieldCount,
    mathFailures: writer.mathFailures,
    missingImages: writer.missingImages,
    suggestionFallbacks: writer.suggestionFallbacks,
    warnings
  }
}

/** XML attribute text, for the hand-written revision wrapper. */
function escapeAttribute(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// ---------------------------------------------------------------------------
// Page furniture
// ---------------------------------------------------------------------------

function pageNumberFooter(styles: WordStyleOptions): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [
      new TextRun({
        children: [PageNumber.CURRENT],
        font: { ascii: styles.bodyFontLatin, hAnsi: styles.bodyFontLatin },
        size: 21
      })
    ]
  })
}

/** 三线表: a thick rule above and below, a thin one under the header. */
const TABLE_BORDERS: ITableBordersOptions = {
  top: { style: BorderStyle.SINGLE, size: 12, color: '000000' },
  bottom: { style: BorderStyle.SINGLE, size: 12, color: '000000' },
  left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  right: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: 'auto' }
}

const HEADER_CELL_BORDERS: ITableCellBorders = {
  bottom: { style: BorderStyle.SINGLE, size: 6, color: '000000' }
}

/** Hanging-indent tab stop of the bibliography: matches its 0.74 cm indent. */
const BIBLIOGRAPHY_TAB = Math.round(0.74 * TWIP_PER_CM)

/**
 * The author's alignment, or `undefined` for "the style decides".
 *
 * A null paragraph alignment is not left-aligned: the body style justifies
 * Chinese text, and `AlignmentType.LEFT` would ragged-right it instead. Only an
 * explicit choice becomes a `w:jc`.
 */
const WORD_ALIGN: Record<PlanAlign, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED
}

function alignmentOf(align: PlanAlign | null) {
  return align ? WORD_ALIGN[align] : undefined
}

function objectAlignment(align: PlanBlockAlign) {
  return WORD_ALIGN[align]
}

/** The paragraph indents an author set, in Word's hundredths of a character. */
function indentOf(block: { indentFirst: boolean | null; indentLeft: number }): { firstLineChars?: number; firstLine?: number; left?: number } | undefined {
  const first = block.indentFirst === true ? { firstLineChars: 200 } : block.indentFirst === false ? { firstLine: 0 } : {}
  // docx has no `w:leftChars`; `w:left` is in twips. One unit is two hanzi of
  // 12 pt, which is 24 pt = 480 twips — the same width `leftChars="200"` names.
  const left = block.indentLeft > 0 ? { left: block.indentLeft * 480 } : {}
  return block.indentFirst === null && !block.indentLeft ? undefined : { ...first, ...left }
}

// ---------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------

interface ListDefinition {
  ordered: boolean
  /** First number per level, from the manuscript's `order` attribute. */
  starts: Map<number, number>
}

/** Word's own bullet / decimal list definitions, five levels deep. */
function bulletLevels(): NumberingDefinition['levels'] {
  return ['●', '○', '▪', '·', '◦'].map((text, level) => ({
    level,
    format: LevelFormat.BULLET,
    text,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: listIndent(level) } }
  }))
}

function orderedLevels(starts: Map<number, number>): NumberingDefinition['levels'] {
  const formats = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN, LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER]
  return [0, 1, 2, 3, 4].map((level) => ({
    level,
    format: formats[level],
    text: `%${level + 1}.`,
    start: starts.get(level) ?? 1,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: listIndent(level) } }
  }))
}

function listIndent(level: number): { left: number; hanging: number } {
  // The hanging width has to fit the marker itself: "3." is wider than the
  // 0.37 cm the old indent allowed, so its tab collapsed and the text came out
  // glued to the number. 0.74 cm holds two digits and keeps levels aligned.
  const step = Math.round(0.74 * TWIP_PER_CM)
  return { left: step * (level + 1), hanging: step }
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

type ParagraphBlock = Extract<Block, { kind: 'paragraph' }>
type InlineChild = ParagraphChild | ImportedXmlComponent
type BlockChild = Paragraph | Table | TableOfContents

interface WriterInit {
  plan: Plan
  styles: WordStyleOptions
  options: WordExportOptions
  assetsDir: string
}

class WordWriter {
  fieldCount = 0
  mathFailures: string[] = []
  missingImages: string[] = []
  /** Suggestions on runs that cannot carry a Word revision (see `runs`). */
  suggestionFallbacks = 0
  /** One Word revision id per logical suggestion, shared by a replacement pair. */
  private readonly revisionIds = new Map<string, number>()
  private nextRevisionId = 1
  /** Revisions without a time all get the export's own timestamp. */
  private readonly exportTime = new Date().toISOString()
  /** Bookmark names that exist, so a REF to a deleted object degrades to text. */
  private readonly bookmarks = new Set<string>()
  /** One Word numbering definition per manuscript list (and per list kind). */
  private readonly lists = new Map<string, ListDefinition>()
  private readonly init: WriterInit

  constructor(init: WriterInit) {
    this.init = init
    this.collectBookmarks(init.plan.blocks)
  }

  numberingConfig(): NumberingDefinition[] {
    return [...this.lists.entries()].map(([reference, definition]) => ({
      reference,
      levels: definition.ordered ? orderedLevels(definition.starts) : bulletLevels()
    }))
  }

  children(): FileChild[] {
    const out: FileChild[] = []
    let tocDone = false
    for (const block of this.init.plan.blocks) {
      // `options.toc` is the pre-node way of asking for a list; the document's
      // own `toc` node is the one the author placed. Either way there is at
      // most one, and the option only fills in when the document has none.
      if (!tocDone && this.init.options.toc && !this.hasTocNode() && block.kind !== 'title') {
        out.push(...this.toc(block.kind === 'toc' ? block.entries : this.headingEntries()))
        tocDone = true
      }
      out.push(...this.block(block))
    }
    if (this.init.options.toc && !tocDone && !this.hasTocNode()) out.push(...this.toc(this.headingEntries()))
    return out
  }

  private hasTocNode(): boolean {
    return this.init.plan.blocks.some((block) => block.kind === 'toc')
  }

  /** The entries a list needs when it is the option, not the node, that asked. */
  private headingEntries(): TocEntry[] {
    return this.init.plan.blocks.flatMap((block) =>
      block.kind === 'heading'
        ? [
            {
              text: block.number ? `${block.number}\u3000${runsText(block.runs)}` : runsText(block.runs),
              level: block.level,
              id: block.id
            }
          ]
        : []
    )
  }

  private block(block: Block): BlockChild[] {
    switch (block.kind) {
      case 'title':
        return [new Paragraph({ style: 'Title', alignment: alignmentOf(block.align), children: this.runs(block.runs) })]
      case 'page_break':
        // The break is a paragraph of its own with one page break run: the next
        // block starts the new page, and the paragraph itself adds no line.
        return [new Paragraph({ children: [new PageBreak()] })]
      case 'heading':
        return [this.heading(block)]
      case 'paragraph':
        return [this.paragraph(block)]
      case 'code':
        return this.code(block.text)
      case 'figure':
        return this.figure(block)
      case 'table':
        return this.table(block)
      case 'equation':
        return [this.equation(block)]
      case 'toc':
        return this.toc(block.entries)
      case 'bibliography':
        return this.bibliography(block.entries)
      default:
        return []
    }
  }

  // --- headings and text ---------------------------------------------------

  private heading(block: Extract<Block, { kind: 'heading' }>): Paragraph {
    const level = Math.min(Math.max(block.level, 1), 3)
    const children = this.runs(block.runs)
    // Only the number is bookmarked, so `REF` on a heading yields "2.1". An
    // unnumbered heading still gets an (empty) bookmark: a REF to a missing
    // name prints "Error! Reference source not found." in Word, and a heading
    // whose numbering is switched off is not an error.
    if (block.id) {
      if (block.number) {
        // The ideographic gap sits outside the bookmark so a REF yields just
        // the number, without the spacing the heading needs. Both runs carry
        // the marker style: the number and its gap are not the heading's words,
        // and the importer drops them again instead of folding them into it.
        children.unshift(
          new Bookmark({
            id: anchorName(block.id),
            children: [new TextRun({ text: block.number, style: HEADING_NUMBER_STYLE })]
          }),
          new TextRun({ text: '　', style: HEADING_NUMBER_STYLE })
        )
      } else {
        children.unshift(new Bookmark({ id: anchorName(block.id), children: [] }))
      }
    }
    return new Paragraph({ style: `Heading${level}`, alignment: alignmentOf(block.align), children })
  }

  private paragraph(block: ParagraphBlock): Paragraph {
    if (block.style === 'quote') {
      return new Paragraph({ style: 'Quote', children: this.runs(block.runs) })
    }
    if (block.style === 'list' && block.list) {
      return new Paragraph({
        style: 'ListParagraph',
        numbering: { reference: this.definitionFor(block.list), level: Math.min(block.list.level, 4) },
        children: this.runs(block.runs)
      })
    }
    return new Paragraph({
      alignment: alignmentOf(block.align),
      indent: indentOf(block),
      children: this.runs(block.runs)
    })
  }

  private definitionFor(list: NonNullable<ParagraphBlock['list']>): string {
    const reference = `manuscript-${list.listId}-${list.ordered ? 'ordered' : 'bullet'}`
    let definition = this.lists.get(reference)
    if (!definition) {
      definition = { ordered: list.ordered, starts: new Map() }
      this.lists.set(reference, definition)
    }
    if (!definition.starts.has(list.level)) definition.starts.set(list.level, list.start)
    return reference
  }

  private code(text: string): Paragraph[] {
    return text.split('\n').map(
      (line) =>
        new Paragraph({
          style: 'CodeBlock',
          children: [
            new TextRun({
              text: line || ' ',
              font: { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: this.init.styles.bodyFontEastAsia, hint: 'eastAsia' }
            })
          ]
        })
    )
  }

  // --- figures -------------------------------------------------------------

  private figure(block: Extract<Block, { kind: 'figure' }>): BlockChild[] {
    const out: BlockChild[] = []
    const image = block.image
    if (image) {
      const loaded = loadImage(this.init.assetsDir, image.src)
      if (loaded) {
        const placement = fitImage({
          naturalWidth: loaded.width,
          naturalHeight: loaded.height,
          requestedWidth: image.width,
          maxWidth: textWidthPx(),
          maxHeight: textHeightPx()
        })
        out.push(
          new Paragraph({
            alignment: objectAlignment(block.align),
            // The picture and its caption are one object; don't split them.
            keepNext: true,
            children: [
              new ImageRun({
                type: loaded.kind,
                data: loaded.data,
                transformation: { width: placement.width, height: placement.height },
                altText: { name: image.alt || image.src, description: image.alt || undefined }
              })
            ]
          })
        )
      } else {
        this.missingImages.push(image.src)
        out.push(
          new Paragraph({
            alignment: objectAlignment(block.align),
            children: [new TextRun({ text: image.alt || image.src, italics: true })]
          })
        )
      }
    }
    out.push(
      new Paragraph({
        style: 'Caption',
        children: this.caption(block.id, block.label, block.number, block.caption) as unknown as ParagraphChild[]
      })
    )
    return out
  }

  /** "图 " + `SEQ` field + gap + caption text, with the number bookmarked. */
  private caption(id: string, label: string, number: string, caption: Run[]): InlineChild[] {
    this.fieldCount += 1
    const seq = new SimpleField(`SEQ ${label} \\* ARABIC`, number)
    const children: InlineChild[] = [new TextRun({ text: `${label} ` }), ...this.bookmarked(id, [seq])]
    children.push(new TextRun({ text: this.init.plan.lang === 'en' ? '. ' : '　' }))
    children.push(...this.runs(caption))
    return children
  }

  // --- tables --------------------------------------------------------------

  private table(block: Extract<Block, { kind: 'table' }>): BlockChild[] {
    const raw = block.grid.length ? block.grid : [TEXT_WIDTH]
    const scale = TEXT_WIDTH / raw.reduce((sum, width) => sum + width, 0)
    const widths = raw.map((width) => Math.round(width * scale))
    const rows = block.rows.map((row, rowIndex) => {
      let column = 0
      const cells = row.map((cell) => {
        const width = widths.slice(column, column + cell.colspan).reduce((sum, value) => sum + value, 0) || widths[0]
        column += cell.colspan
        return this.cell(cell, width, rowIndex < block.headerRows)
      })
      return new TableRow({
        // Header rows repeat on every page; no row is ever cut in half by a
        // page break, which is what the plan promised for long tables.
        tableHeader: rowIndex < block.headerRows,
        cantSplit: true,
        children: cells
      })
    })
    return [
      new Paragraph({
        style: 'TableCaption',
        children: this.caption(block.id, block.label, block.number, block.caption) as unknown as ParagraphChild[]
      }),
      new Table({
        rows,
        alignment: objectAlignment(block.align),
        width: { size: TEXT_WIDTH, type: WidthType.DXA },
        columnWidths: widths,
        layout: TableLayoutType.FIXED,
        borders: TABLE_BORDERS
      })
    ]
  }

  /**
   * Merged cells.
   *
   * prosemirror-tables stores a vertical merge as one cell with `rowspan > 1`
   * and fewer cells in the rows below. `docx` writes the `vMerge continue`
   * cells itself from `rowSpan`, so the rows below are emitted as stored — no
   * placeholder cells, which would otherwise shift the merge one column right.
   */
  private cell(cell: Cell, width: number, header: boolean): TableCell {
    return new TableCell({
      children: cell.blocks.length ? this.cellBlocks(cell.blocks) : [new Paragraph({ style: 'TableText' })],
      columnSpan: cell.colspan > 1 ? cell.colspan : undefined,
      rowSpan: cell.rowspan > 1 ? cell.rowspan : undefined,
      width: { size: width, type: WidthType.DXA },
      borders: header ? HEADER_CELL_BORDERS : undefined,
      verticalAlign: header ? VerticalAlign.CENTER : undefined
    })
  }

  private cellBlocks(blocks: Block[]): Array<Paragraph | Table> {
    const out: Array<Paragraph | Table> = []
    for (const block of blocks) {
      if (block.kind === 'paragraph') {
        out.push(new Paragraph({ style: 'TableText', children: this.runs(block.runs) }))
        continue
      }
      // A cell can hold any block; equations, code and figures all reduce to
      // paragraphs, so only nested tables survive as tables here. A table of
      // contents cannot be one of them: Word has no TOC field inside a cell,
      // and its position is the document's, not a cell's.
      if (block.kind === 'toc') continue
      for (const child of this.block(block)) if (child instanceof Paragraph || child instanceof Table) out.push(child)
    }
    return out.length ? out : [new Paragraph({ style: 'TableText' })]
  }

  // --- equations -----------------------------------------------------------

  /**
   * Displayed equation, number flush right: Tab → equation → Tab → "(3)",
   * with a centre tab stop in the middle of the text column — Word's own
   * convention for numbered display equations.
   *
   * The number is a `SEQ` field (cached with the plan's number) inside its
   * parentheses: in Word, inserting an equation above renumbers the rest when
   * fields are updated, and every `REF` to it follows.
   */
  private equation(block: Extract<Block, { kind: 'equation' }>): Paragraph {
    const tabStops = [
      { type: 'center' as const, position: Math.round(TEXT_WIDTH / 2) },
      { type: 'right' as const, position: TEXT_WIDTH }
    ]
    const omml = this.omml(block.latex)
    this.fieldCount += 1
    const label = this.init.plan.lang === 'en' ? 'Equation' : '式'
    const seq = new SimpleField(`SEQ ${label} \\* ARABIC`, block.number)
    const number = this.bookmarked(block.id, [new TextRun({ text: '(' }), seq, new TextRun({ text: ')' })])
    if (!omml) {
      return new Paragraph({
        style: 'EquationBlock',
        tabStops,
        children: [new TextRun({ text: `$${block.latex}$` }), tab(), ...number] as unknown as ParagraphChild[]
      })
    }
    return new Paragraph({
      style: 'EquationBlock',
      tabStops,
      children: [tab(), ImportedXmlComponent.fromXmlString(omml), tab(), ...number] as unknown as ParagraphChild[]
    })
  }

  /** LaTeX → OMML XML, remembering every source that fails. */
  private omml(latex: string): string | null {
    const xml = latexToOmml(latex)
    if (!xml) {
      this.mathFailures.push(latex)
      return null
    }
    return xml
  }

  // --- bibliography --------------------------------------------------------

  private bibliography(entries: Array<{ id: string; label: string; text: string }>): Paragraph[] {
    return entries.map(
      (entry) =>
        new Paragraph({
          style: 'Bibliography',
          // The style hangs the label into the margin; the tab stop is where
          // that hanging line starts, so "[1]" and the entry line up.
          tabStops: [{ type: 'left', position: BIBLIOGRAPHY_TAB }],
          children: entry.label
            ? [new TextRun({ text: entry.label }), tab(), new TextRun({ text: entry.text })]
            : [new TextRun({ text: entry.text })]
        })
    )
  }

  // --- inline runs ---------------------------------------------------------

  /** Plan runs → Word runs. */
  runs(runs: Run[]): ParagraphChild[] {
    const out: ParagraphChild[] = []
    for (const run of runs) {
      switch (run.kind) {
        case 'text': {
          if (!run.text) break
          const children = this.textRuns(run.text, run.marks, run.suggestion)
          if (run.marks.link) out.push(new ExternalHyperlink({ link: run.marks.link, children }))
          else out.push(...children)
          break
        }
        case 'math': {
          const omml = this.omml(run.latex)
          if (!omml) {
            // The LaTeX fallback is plain text, so it can still be tracked.
            out.push(run.suggestion ? this.revisionRun(run.suggestion, { text: `$${run.latex}$` }) : new TextRun({ text: `$${run.latex}$` }))
            break
          }
          out.push(
            run.suggestion
              ? (this.revisionComponent(run.suggestion, omml) as unknown as ParagraphChild)
              : (ImportedXmlComponent.fromXmlString(omml) as unknown as ParagraphChild)
          )
          break
        }
        case 'citation': {
          // GB/T 7714 prints citation markers as a superscript.
          const options: IRunOptions = { text: run.marker, superScript: run.superscript || undefined }
          out.push(run.suggestion ? this.revisionRun(run.suggestion, options) : new TextRun(options))
          break
        }
        case 'crossref': {
          if (run.suggestion) this.suggestionFallbacks += 1
          // A heading with no number has no bookmark to point at, so the run is
          // its words — the same text the other three exporters print.
          if (run.unnumbered) {
            out.push(new TextRun({ text: run.text ?? '' }))
            break
          }
          // The label is literal text, the number is a field: Word updates it
          // when the object moves. `\h` makes the field a hyperlink in Word.
          if (run.form === 'label' && run.label) out.push(new TextRun({ text: `${run.label} ` }))
          const name = anchorName(run.target)
          if (this.bookmarks.has(name)) {
            this.fieldCount += 1
            // Cached value = what the bookmark holds, so the number reads the
            // same before and after Word refreshes the field: an equation's
            // bookmark is "(2)", a figure's SEQ is "2".
            const object = this.init.plan.numbering.objects.get(run.target)
            const cached = object?.kind === 'equation' ? equationNumber(run.number) : run.number
            out.push(new SimpleField(`REF ${name} \\h`, cached))
          } else {
            // A reference to an object that no longer exists stays readable
            // instead of becoming Word's "Error! Reference source not found.".
            out.push(new TextRun({ text: run.number }))
          }
          break
        }
        case 'footnote':
          // The body travels with the reference: that is what makes docx write
          // a real `w:footnote`, and Word numbers them in document order.
          if (run.suggestion) this.suggestionFallbacks += 1
          out.push(new FootnoteReferenceRun({ children: this.footnoteParagraphs(run.blocks) }))
          break
        default:
          break
      }
    }
    return out
  }

  /**
   * One text run's worth of Word runs.
   *
   * A literal tab cannot stay inside `w:t`: Word reads it as one more character
   * of the text, not as a tab stop, so a pasted-in column of text collapses.
   * Each `\t` becomes a `w:tab`, which is what Word's own writer produces for
   * the Tab key.
   */
  private textRuns(text: string, marks: MarkSet, suggestion?: Suggestion): ParagraphChild[] {
    const options = this.runOptions(text, marks)
    // The hyperlink style is the link's look; a revision run keeps its own.
    const styled: IRunOptions = marks.link && !suggestion ? { ...options, style: 'Hyperlink' } : options
    const out: ParagraphChild[] = []
    for (const [index, part] of text.split('\t').entries()) {
      if (index > 0) {
        const tabRun: IRunOptions = { children: [new Tab()] }
        out.push(suggestion ? this.revisionRun(suggestion, tabRun) : tab())
      }
      if (!part) continue
      const piece: IRunOptions = { ...styled, text: part }
      out.push(suggestion ? this.revisionRun(suggestion, piece) : new TextRun(piece))
    }
    return out
  }

  private footnoteParagraphs(blocks: Block[]): Paragraph[] {
    const paragraphs: Paragraph[] = []
    for (const block of blocks) {
      if (block.kind === 'paragraph') paragraphs.push(new Paragraph({ style: 'FootnoteText', children: this.runs(block.runs) }))
      else if (block.kind === 'code')
        paragraphs.push(new Paragraph({ style: 'FootnoteText', children: [new TextRun({ text: block.text })] }))
    }
    return paragraphs.length ? paragraphs : [new Paragraph({ style: 'FootnoteText' })]
  }

  /**
   * One text run's properties.
   *
   * Suggestion marks are *resolved*, not exported as Word revisions: an
   * insertion reads as normal text, and an undecided deletion is struck
   * through. Writing `w:ins`/`w:del` would make Word offer to "accept" edits
   * the author never accepted, which is a worse lie than losing the colour.
   */
  private runOptions(text: string, marks: MarkSet): IRunOptions {
    // `IRunOptions` marks every field `readonly`, so the object is built in one
    // go rather than assigned field by field.
    return {
      text,
      bold: marks.strong || undefined,
      italics: marks.em || undefined,
      superScript: marks.sup || undefined,
      subScript: marks.sub || undefined,
      strike: marks.strike || undefined,
      font: marks.code
        ? { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: this.init.styles.bodyFontEastAsia, hint: 'eastAsia' }
        : undefined,
      size: marks.code ? Math.round(this.init.styles.bodySizePt * 2 * 0.9) : undefined
    }
  }

  /** A text run wrapped in Word's own tracked insertion or deletion. */
  private revisionRun(suggestion: Suggestion, options: IRunOptions): ParagraphChild {
    // `w:del` already shows its text struck through; the plan's `strike` comes
    // from the same mark and would only duplicate Word's own formatting.
    const { strike: _strike, ...rest } = options
    const changed = { ...rest, ...this.revisionAttrs(suggestion) }
    return suggestion.kind === 'insert' ? new InsertedTextRun(changed) : new DeletedTextRun(changed)
  }

  /**
   * An equation is not a run, so it cannot go through InsertedTextRun: OMML is
   * wrapped by hand. `w:ins`/`w:del` allow math directly (CT_RunTrackChange),
   * while a run around `m:oMath` would not be valid WordprocessingML.
   */
  private revisionComponent(suggestion: Suggestion, inner: string): ImportedXmlComponent {
    const { id, author, date } = this.revisionAttrs(suggestion)
    const tag = suggestion.kind === 'insert' ? 'w:ins' : 'w:del'
    return ImportedXmlComponent.fromXmlString(
      `<${tag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
        `w:id="${id}" w:author="${escapeAttribute(author)}" w:date="${escapeAttribute(date)}">${inner}</${tag}>`
    )
  }

  /**
   * The Word id of one logical suggestion. Word groups a replacement's `w:del`
   * and `w:ins` when they share it, so the map is keyed by the manuscript id
   * rather than by the run.
   */
  private revisionAttrs(suggestion: Suggestion): { id: number; author: string; date: string } {
    const key = suggestion.id.trim() || `${suggestion.kind}\u0000${suggestion.author}\u0000${suggestion.time}`
    let id = this.revisionIds.get(key)
    if (!id) {
      id = this.nextRevisionId
      this.nextRevisionId += 1
      this.revisionIds.set(key, id)
    }
    return { id, author: suggestion.author || '旁问', date: suggestion.time || this.exportTime }
  }

  // --- table of contents ---------------------------------------------------

  /**
   * The list of headings, at the place the document put it.
   *
   * A real `TOC` field over Heading 1–3, so Word's navigation pane and F9 both
   * work; the entries are pre-filled from the plan's numbering, so the list
   * reads correctly before Word has updated anything (and in a viewer that
   * never does). The page numbers stay blank until Word counts them — no
   * exporter can know them.
   */
  private toc(entries: TocEntry[]): BlockChild[] {
    this.fieldCount += 1
    const title = this.init.plan.lang === 'en' ? 'Contents' : '目录'
    return [
      // The TOC is front matter, so it starts on its own page; the heading is
      // a TOC Heading, not a Heading, so the list does not contain itself.
      new Paragraph({ style: 'TOCHeading', pageBreakBefore: true, children: [new TextRun({ text: title })] }),
      new TableOfContents('Table of Contents', {
        hyperlink: true,
        headingStyleRange: '1-3',
        beginDirty: true,
        cachedEntries: entries.map((entry) => ({
          title: entry.text,
          level: entry.level,
          ...(entry.id ? { href: anchorName(entry.id) } : {})
        })),
        stylesWithLevels: []
      }),
      new Paragraph({ children: [new PageBreak()] })
    ]
  }

  // --- bookkeeping ---------------------------------------------------------

  /** Wrap runs in a bookmark, when the object has an id and can be referenced. */
  private bookmarked(id: string, children: InlineChild[]): InlineChild[] {
    if (!id) return children
    return [new Bookmark({ id: anchorName(id), children: children as ParagraphChild[] })]
  }

  /**
   * Every bookmark the writer will emit, collected before any REF is written.
   * Without this pre-pass a cross-reference to a deleted figure would become a
   * field pointing at nothing, which Word renders as an error message.
   */
  private collectBookmarks(blocks: Block[]): void {
    const walkRuns = (runs: Run[]): void => {
      for (const run of runs) if (run.kind === 'footnote') walkBlocks(run.blocks)
    }
    const walkBlocks = (list: Block[]): void => {
      for (const block of list) {
        if ('id' in block && block.id) this.bookmarks.add(anchorName(block.id))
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
            for (const row of block.rows) for (const cell of row) walkBlocks(cell.blocks)
            break
          default:
            break
        }
      }
    }
    walkBlocks(blocks)
  }
}

/**
 * A tab character as a *run*, not a bare `w:tab` child of the paragraph.
 * Both forms are valid OOXML, but Word's own writer puts them in runs and
 * LibreOffice's importer only honours the run form — with a bare element the
 * equation number ends up glued to the equation.
 */
function tab(): TextRun {
  return new TextRun({ children: [new Tab()] })
}
