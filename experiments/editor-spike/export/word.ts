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
 * | Bibliography            | citeproc + CSL text                   |
 *
 * Styling runs through built-in style ids only, so the navigation pane, the
 * TOC field and Word's style gallery keep working, and a restyle in Word is one
 * style edit rather than a find-and-replace.
 */
import {
  AlignmentType,
  BorderStyle,
  Bookmark,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  HeadingLevel,
  ImageRun,
  ImportedXmlComponent,
  LevelFormat,
  PageNumber,
  Packer,
  Paragraph,
  SimpleField,
  Tab,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IParagraphStyleOptions,
  type IRunOptions,
  type NumberingDefinition,
  type ParagraphChild
} from 'docx'
import { mml2omml } from 'mathml2omml'
import temml from 'temml'
import type { Node as PMNode } from 'prosemirror-model'
import type { Reference } from '../schema/json.ts'
import { equationNumber } from '../schema/numbering.ts'
import { anchorName, formatCitations } from './csl.ts'
import { fixOmml } from './omml.ts'
import { buildPlan, type Block, type Cell, type MarkSet, type Plan, type Run } from './plan.ts'

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

/** A4 in twips: 210 × 297 mm. */
export const A4 = { width: 11906, height: 16838 }
/** 2.5 cm in twips. */
export const MARGIN = 1417
const TWIP_PER_CM = 567

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

export interface WordStyleOptions {
  /** Chinese body font, by its Latin name (Word does not accept 宋体 here). */
  bodyFontZh: string
  bodyFontLatin: string
  headingFontZh: string
  bodySizePt: number
  headingSizesPt: [number, number, number]
  lineSpacing: number
  /** First-line indent for Chinese body paragraphs, in characters. */
  firstLineIndentChars: number
  lang: 'zh' | 'en'
}

export const DEFAULT_STYLES: WordStyleOptions = {
  bodyFontZh: 'SimSun',
  bodyFontLatin: 'Times New Roman',
  headingFontZh: 'SimHei',
  bodySizePt: 12,
  headingSizesPt: [16, 14, 12],
  lineSpacing: 1.5,
  firstLineIndentChars: 2,
  lang: 'zh'
}

function lineRule(spacing: number): { line: number; lineRule: 'auto' } {
  // Word's "N lines" is 240 × N.
  return { line: Math.round(240 * spacing), lineRule: 'auto' }
}

function font(opt: WordStyleOptions, kind: 'body' | 'heading'): { eastAsia: string; ascii: string; hAnsi: string; hint: string } {
  // `eastAsia` is the one that matters for Chinese: without it Word falls back
  // to the reader's default CJK font, which is the usual reason an exported
  // Chinese document "looks wrong" on someone else's machine.
  return kind === 'body'
    ? { eastAsia: opt.bodyFontZh, ascii: opt.bodyFontLatin, hAnsi: opt.bodyFontLatin, hint: 'eastAsia' }
    : { eastAsia: opt.headingFontZh, ascii: opt.headingFontZh, hAnsi: opt.headingFontZh, hint: 'eastAsia' }
}

/**
 * Style ids that already exist in Word are overridden rather than added, so
 * `styles.xml` keeps the ids the navigation pane, TOC and style gallery look
 * for.
 */
export function paragraphStyles(opt: WordStyleOptions): IParagraphStyleOptions[] {
  const body = font(opt, 'body')
  const heading = font(opt, 'heading')
  const firstLine =
    opt.lang === 'zh' ? { firstLine: opt.bodySizePt * 2 * opt.firstLineIndentChars } : undefined
  return [
    {
      id: 'Normal',
      name: 'Normal',
      quickFormat: true,
      run: { font: body, size: opt.bodySizePt * 2 },
      paragraph: {
        spacing: { ...lineRule(opt.lineSpacing), before: 0, after: 0 },
        indent: firstLine,
        alignment: AlignmentType.JUSTIFIED
      }
    },
    {
      id: 'Title',
      name: 'Title',
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font: heading, size: 36, bold: true, color: '000000' },
      paragraph: { alignment: AlignmentType.CENTER, indent: undefined, spacing: { before: 0, after: 360, ...lineRule(opt.lineSpacing) } }
    },
    ...[1, 2, 3].map(
      (level): IParagraphStyleOptions => ({
        id: `Heading${level}`,
        name: `Heading ${level}`,
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: { font: heading, size: opt.headingSizesPt[level - 1] * 2, bold: level <= 2, color: '000000' },
        paragraph: {
          keepNext: true,
          outlineLevel: level,
          indent: undefined,
          spacing: { before: level === 1 ? 360 : 240, after: 120, ...lineRule(opt.lineSpacing) }
        }
      })
    ),
    {
      id: 'Caption',
      name: 'Caption',
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font: body, size: 21, bold: false, italics: false, color: '000000' },
      paragraph: { alignment: AlignmentType.CENTER, indent: undefined, spacing: { before: 60, after: 180, ...lineRule(1) } }
    },
    {
      id: 'TableCaption',
      name: 'Table Caption',
      basedOn: 'Caption',
      next: 'Normal',
      paragraph: { alignment: AlignmentType.CENTER, keepNext: true, indent: undefined, spacing: { before: 180, after: 60, ...lineRule(1) } }
    },
    {
      id: 'Quote',
      name: 'Quote',
      basedOn: 'Normal',
      next: 'Normal',
      run: { font: body, size: opt.bodySizePt * 2 },
      paragraph: {
        indent: { left: 2 * TWIP_PER_CM, right: 2 * TWIP_PER_CM },
        spacing: { before: 120, after: 120, ...lineRule(opt.lineSpacing) }
      }
    },
    {
      id: 'ListParagraph',
      name: 'List Paragraph',
      basedOn: 'Normal',
      quickFormat: true,
      paragraph: { indent: { left: 0.74 * TWIP_PER_CM, hanging: 0.37 * TWIP_PER_CM } }
    },
    {
      id: 'CodeBlock',
      name: 'Code Block',
      basedOn: 'Normal',
      run: { font: { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: opt.bodyFontZh, hint: 'eastAsia' }, size: Math.round(opt.bodySizePt * 2 * 0.85) },
      paragraph: { spacing: { before: 120, after: 120, ...lineRule(1) }, indent: { left: 0.5 * TWIP_PER_CM }, alignment: AlignmentType.LEFT }
    },
    {
      id: 'Bibliography',
      name: 'Bibliography',
      basedOn: 'Normal',
      run: { font: body, size: 21 },
      // GB/T 7714 hangs "[1]" into the margin.
      paragraph: { indent: { left: 0.74 * TWIP_PER_CM, hanging: 0.74 * TWIP_PER_CM }, spacing: { after: 60, ...lineRule(1) } }
    },
    {
      id: 'EquationBlock',
      name: 'Equation Block',
      basedOn: 'Normal',
      paragraph: { indent: undefined, spacing: { before: 120, after: 120, ...lineRule(1) } }
    }
  ]
}

// ---------------------------------------------------------------------------
// Equation → OMML
// ---------------------------------------------------------------------------

/**
 * LaTeX → MathML (temml) → OMML (mathml2omml) → a `docx` XML node.
 *
 * mathml2omml consumes *presentation* MathML, which temml emits directly from
 * the same LaTeX the editor previews with KaTeX. Returns null on a parse
 * failure so the caller can keep the source visible instead of dropping the
 * equation.
 */
/**
 * `ImportedXmlComponent` is a `ParagraphChild` at runtime — `docx` accepts it
 * anywhere a run is accepted and serialises its XML inline — but its declared
 * type is the narrower `XmlComponent`. This alias names that cast once instead
 * of scattering it through the writer.
 */
type Omml = ImportedXmlComponent

export function latexToOmml(latex: string): Omml | null {
  try {
    const mathml = temml.renderToString(latex, { throwOnError: true, displayMode: false })
    return ImportedXmlComponent.fromXmlString(fixOmml(String(mml2omml(mathml))))
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export interface WordImage {
  data: Uint8Array
  width: number
  height: number
}

export interface WordExportOptions {
  styles?: Partial<WordStyleOptions>
  /** Load an image by its manuscript-relative src (`assets/x.png`). */
  loadImage?: (src: string) => WordImage | null
  title?: string
  author?: string
}

export interface WordExportResult {
  buffer: Buffer
  /** SEQ / REF fields written; Word shows their cached values immediately. */
  fieldCount: number
  /** LaTeX sources that could not be converted to OMML. */
  failedMath: string[]
  plan: Plan
}

export async function exportWord(
  doc: PMNode,
  references: Reference[],
  options: WordExportOptions = {}
): Promise<WordExportResult> {
  const plan = buildPlan(doc, references)
  const styles: WordStyleOptions = { ...DEFAULT_STYLES, lang: plan.lang, ...options.styles }
  const writer = new WordWriter({ plan, styles, options })

  const document = new Document({
    creator: options.author ?? '旁问 · Aside',
    title: options.title ?? plan.title ?? '文稿',
    description: 'Exported from 旁问 · Aside',
    styles: { paragraphStyles: paragraphStyles(styles) },
    numbering: { config: numberingConfig() },
    // Ask Word to refresh SEQ/REF on open; the cached values are already right,
    // this only helps after the reader edits in Word.
    features: { updateFields: true },
    sections: [
      {
        properties: { page: { size: A4, margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } } },
        footers: { default: new Footer({ children: [pageNumberFooter()] }) },
        children: writer.children()
      }
    ]
  })

  const buffer = await Packer.toBuffer(document)
  return { buffer, fieldCount: writer.fieldCount, failedMath: plan.mathFailures, plan }
}

function pageNumberFooter(): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ children: [PageNumber.CURRENT], font: { ascii: 'Times New Roman', hAnsi: 'Times New Roman' }, size: 21 })]
  })
}

/** Word's own bullet / decimal list definitions, five levels. */
function numberingConfig(): NumberingDefinition[] {
  const indent = (level: number) => ({
    paragraph: { indent: { left: (0.74 + 0.74 * level) * TWIP_PER_CM, hanging: 0.37 * TWIP_PER_CM } }
  })
  return [
    {
      reference: 'manuscript-bullet',
      levels: ['●', '○', '▪', '·', '◦'].map((text, level) => ({
        level,
        format: LevelFormat.BULLET,
        text,
        alignment: AlignmentType.LEFT,
        style: indent(level)
      }))
    },
    {
      reference: 'manuscript-decimal',
      levels: [0, 1, 2, 3, 4].map((level) => ({
        level,
        format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN, LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER][level],
        text: `%${level + 1}.`,
        alignment: AlignmentType.LEFT,
        style: indent(level)
      }))
    }
  ]
}

interface WriterInit {
  plan: Plan
  styles: WordStyleOptions
  options: WordExportOptions
}

class WordWriter {
  fieldCount = 0
  /** One Word numbering instance per ordered list, so each restarts at its start. */
  private instances = new Map<number, number>()

  private readonly init: WriterInit

  constructor(init: WriterInit) {
    this.init = init
  }

  children(): Array<Paragraph | Table> {
    const out: Array<Paragraph | Table> = []
    for (const block of this.init.plan.blocks) out.push(...this.block(block))
    return out
  }

  private block(block: Block): Array<Paragraph | Table> {
    switch (block.kind) {
      case 'title':
        return [new Paragraph({ style: 'Title', children: this.runs(block.runs) })]
      case 'heading':
        return [this.heading(block)]
      case 'paragraph':
        return [this.paragraph(block)]
      case 'code':
        return block.text.split('\n').map(
          (line) =>
            new Paragraph({
              style: 'CodeBlock',
              children: [
                new TextRun({
                  text: line || ' ',
                  font: { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: this.init.styles.bodyFontZh, hint: 'eastAsia' }
                })
              ]
            })
        )
      case 'figure':
        return this.figure(block)
      case 'table':
        return this.table(block)
      case 'equation':
        return [this.equation(block)]
      case 'bibliography':
        // The hanging indent in the Bibliography style lines the body up after
        // "[1]"; no tab stop is needed, and adding one would override the
        // style's own indent with a wider first-line position.
        return block.entries.map(
          (entry) =>
            new Paragraph({
              style: 'Bibliography',
              children: [new TextRun({ text: `${entry.label}\t${entry.text}`.trim() })]
            })
        )
      default:
        return []
    }
  }

  private heading(block: Extract<Block, { kind: 'heading' }>): Paragraph {
    const heading = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][
      Math.min(Math.max(block.level, 1), 3) - 1
    ]
    const children = this.runs(block.runs)
    // Only the number is bookmarked, so `REF` on a heading yields "2.1".
    if (block.id && block.number) {
      children.unshift(
        new Bookmark({ id: anchorName(block.id), children: [new TextRun({ text: `${block.number}　` })] })
      )
    }
    return new Paragraph({ heading, children })
  }

  private paragraph(block: Extract<Block, { kind: 'paragraph' }>): Paragraph {
    if (block.style === 'quote') {
      return new Paragraph({ style: 'Quote', children: this.runs(block.runs) })
    }
    if (block.style === 'list' && block.list) {
      const reference = block.list.ordered ? 'manuscript-decimal' : 'manuscript-bullet'
      return new Paragraph({
        style: 'ListParagraph',
        numbering: {
          reference,
          level: Math.min(block.list.level, 4),
          // One Word instance per plan list, so a second numbered list restarts
          // at its own start instead of continuing the first.
          instance: block.list.ordered ? this.instanceFor(block.list.listId) : undefined
        },
        children: this.runs(block.runs)
      })
    }
    return new Paragraph({ children: this.runs(block.runs) })
  }

  private instanceFor(listId: number): number {
    const known = this.instances.get(listId)
    if (known !== undefined) return known
    const instance = this.instances.size
    this.instances.set(listId, instance)
    return instance
  }

  private figure(block: Extract<Block, { kind: 'figure' }>): Array<Paragraph | Table> {
    const out: Array<Paragraph | Table> = []
    const image = block.image
    if (image) {
      const loaded = this.init.options.loadImage?.(image.src) ?? null
      const usable = A4.width - 2 * MARGIN
      // The stored width is CSS px at 96 dpi; Word takes points.
      const widthPt = Math.min((Math.min(image.width, 620) * 72) / 96, usable / 20)
      const run = loaded
        ? new ImageRun({
            data: loaded.data,
            transformation: {
              width: Math.round(widthPt),
              height: Math.round((widthPt * loaded.height) / Math.max(loaded.width, 1))
            },
            type: imageType(image.src)
          })
        : new TextRun({ text: `[${image.alt || image.src}]`, italics: true })
      out.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [run] }))
    }
    out.push(new Paragraph({ style: 'Caption', children: this.caption(block.id, block.label, block.number, block.caption) }))
    return out
  }

  private table(block: Extract<Block, { kind: 'table' }>): Array<Paragraph | Table> {
    const usable = A4.width - 2 * MARGIN
    const raw = block.grid.length ? block.grid : [usable]
    const scale = usable / raw.reduce((a, b) => a + b, 0)
    const widths = raw.map((width) => Math.round(width * scale))
    const rows = block.rows.map((row, rowIndex) => {
      let column = 0
      return new TableRow({
        tableHeader: rowIndex < block.headerRows,
        children: row.map((cell) => {
          const width = widths.slice(column, column + cell.colspan).reduce((a, b) => a + b, 0) || widths[0]
          column += cell.colspan
          return this.cell(cell, width)
        })
      })
    })
    const table = new Table({
      rows,
      width: { size: usable, type: WidthType.DXA },
      columnWidths: widths,
      // 三线表: rules at the top, the bottom and under the header only.
      borders: {
        top: { style: BorderStyle.SINGLE, size: 8, color: '000000' },
        bottom: { style: BorderStyle.SINGLE, size: 8, color: '000000' },
        left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        right: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        insideVertical: { style: BorderStyle.NONE, size: 0, color: 'auto' }
      }
    })
    return [
      new Paragraph({ style: 'TableCaption', children: this.caption(block.id, block.label, block.number, block.caption) }),
      table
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
  private cell(cell: Cell, width: number): TableCell {
    return new TableCell({
      children: cell.blocks.length ? this.cellBlocks(cell.blocks) : [new Paragraph({})],
      columnSpan: cell.colspan > 1 ? cell.colspan : undefined,
      rowSpan: cell.rowspan > 1 ? cell.rowspan : undefined,
      width: { size: width, type: WidthType.DXA },
      shading: cell.header ? { fill: 'F2F2F2' } : undefined
    })
  }

  private cellBlocks(blocks: Block[]): Paragraph[] {
    const out: Paragraph[] = []
    for (const block of blocks) {
      for (const item of this.block(block)) {
        // A cell holds paragraphs only; the schema has no nested tables.
        if (item instanceof Paragraph) out.push(item)
      }
    }
    return out
  }

  /**
   * Displayed equation, number flush right: Tab → equation → Tab → "(3)",
   * with a centre tab stop in the middle of the text column, which is Word's
   * own convention for numbered display equations.
   */
  private equation(block: Extract<Block, { kind: 'equation' }>): Paragraph {
    const usable = A4.width - 2 * MARGIN
    const tabStops = [
      { type: 'center' as const, position: Math.round(usable / 2) },
      { type: 'right' as const, position: usable }
    ]
    const omml = latexToOmml(block.latex)
    if (!omml) this.init.plan.mathFailures.push(block.latex)
    const number = new Bookmark({ id: anchorName(block.id), children: [new TextRun({ text: equationNumber(block.number) })] })
    if (!omml) {
      return new Paragraph({
        style: 'EquationBlock',
        tabStops,
        children: [new TextRun({ text: `$${block.latex}$` }), tab(), number]
      })
    }
    return new Paragraph({ style: 'EquationBlock', tabStops, children: [tab(), omml as never, tab(), number] })
  }

  /** "图 " + `SEQ` field + "　" + caption, all inside one bookmark. */
  private caption(id: string, label: string, number: string, caption: Run[]): ParagraphChild[] {
    this.fieldCount += 1
    const children: ParagraphChild[] = [
      new TextRun({ text: `${label} ` }),
      new Bookmark({ id: anchorName(id), children: [new SimpleField(`SEQ ${label} \\* ARABIC`, number)] }),
      new TextRun({ text: '　' }),
      ...this.runs(caption)
    ]
    return children
  }

  /** Plan runs → Word runs. */
  runs(runs: Run[]): ParagraphChild[] {
    const out: ParagraphChild[] = []
    for (const run of runs) {
      switch (run.kind) {
        case 'text': {
          const options = this.runOptions(run.text, run.marks)
          const text = new TextRun(options)
          out.push(
            run.marks.link
              ? new ExternalHyperlink({ link: run.marks.link, children: [new TextRun({ ...options, style: 'Hyperlink' })] })
              : text
          )
          break
        }
        case 'math': {
          const omml = latexToOmml(run.latex)
          if (!omml) this.init.plan.mathFailures.push(run.latex)
          out.push(omml ? (omml as never) : new TextRun({ text: `$${run.latex}$` }))
          break
        }
        case 'citation':
          // GB/T 7714 prints citation markers as a superscript.
          out.push(new TextRun({ text: run.marker, superScript: run.superscript }))
          break
        case 'crossref': {
          this.fieldCount += 1
          // The label is literal text, the number is a field: Word updates it
          // when the object moves. `\h` makes the field a hyperlink in Word.
          if (run.form === 'label' && run.label) {
            out.push(new TextRun({ text: `${run.label} ` }))
          }
          out.push(new SimpleField(`REF ${anchorName(run.target)} \\h`, run.number))
          break
        }
        case 'footnote':
          // The body travels with the reference: that is what makes docx write
          // a real `w:footnote`, and Word numbers them in document order.
          out.push(new FootnoteReferenceRun({ children: this.footnoteParagraphs(run.blocks) }))
          break
        default:
          break
      }
    }
    return out
  }

  private footnoteParagraphs(blocks: Block[]): Paragraph[] {
    const paragraphs: Paragraph[] = []
    for (const block of blocks) {
      if (block.kind === 'paragraph') paragraphs.push(new Paragraph({ children: this.runs(block.runs) }))
      else if (block.kind === 'code') paragraphs.push(new Paragraph({ children: [new TextRun({ text: block.text })] }))
    }
    return paragraphs.length ? paragraphs : [new Paragraph({})]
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
        ? { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: this.init.styles.bodyFontZh, hint: 'eastAsia' }
        : undefined,
      size: marks.code ? Math.round(this.init.styles.bodySizePt * 2 * 0.9) : undefined
    }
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

function imageType(src: string): 'png' | 'jpg' | 'gif' | 'bmp' {
  const ext = src.toLowerCase().split('.').pop() ?? ''
  if (ext === 'jpg' || ext === 'jpeg') return 'jpg'
  if (ext === 'gif') return 'gif'
  if (ext === 'bmp') return 'bmp'
  return 'png'
}

/** The bibliography as lines of text, for tests and previews. */
export function bibliographyLines(plan: Plan): string[] {
  return formatCitations([], plan.numbering).entries.map((entry) => `${entry.label} ${entry.text}`.trim())
}
