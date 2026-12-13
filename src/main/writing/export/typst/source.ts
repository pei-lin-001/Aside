/**
 * Typst source generator for the PDF export.
 *
 * Typst is the PDF path because it is Apache-2.0, runs in-process (no CLI, no
 * TeX installation on the user's machine) and its output looks like LaTeX.
 *
 * Design decisions worth knowing:
 *
 * - **A counter for every number, never a literal.** `<figure>` and
 *   `math.equation` have Typst counters, so `#figure(...)` carries
 *   `numbering` and the writer never prints a number itself: inserting a
 *   figure cannot desynchronise the PDF.
 * - **Cross references use `#ref`.** The printed text is ours — "图 3" or just
 *   "3", exactly what the other exporters print — but the number stays live and
 *   the result is a link in the PDF, the same semantic level as a Word REF field.
 * - **Images go through `mapShadow`.** The compiler has a virtual filesystem;
 *   bytes never have to be written next to the user's manuscript, and a
 *   `../` in `src` cannot escape anything.
 * - **The bibliography is inlined as text.** The entries are the citation
 *   module's GB/T 7714 output, so the printed list is identical to Word's, and
 *   there is one file to reason about rather than a `#bibliography` whose CSL
 *   subset would differ. The `.bib` file is still exported beside the PDF for
 *   the LaTeX path.
 * - **A formula that cannot be translated falls back to its LaTeX source** and
 *   is counted in `warnings`. Losing the whole document because one formula
 *   used an unsupported command would be the wrong trade.
 */
import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import type { Lang } from '../../../../shared/writing/schema/numbering.ts'
import type { ExportInput } from '../types.ts'
import { TEXT_WIDTH_CM, resolveLayout, type Layout, TYPST_FONTS, TYPST_MONO } from '../layout.ts'
import { bibtex } from '../text/bibtex.ts'
import {
  buildPlan,
  type Block,
  type Cell,
  type MarkSet,
  type Plan,
  type PlanAlign,
  type PlanBlockAlign,
  type Run
} from '../plan.ts'
import { translateMath } from './latexMath.ts'

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

/**
 * Space above/below a heading, in pt.
 *
 * Word's numbers are 18/6 for level 1 and 12/6 below it, but Word puts that
 * space outside a *1.5-spaced* line box, and a Typst block's height is only the
 * font's em box. The values below are Word's plus the measured difference, so
 * the PDF's heading rhythm matches the .docx render (checked against a
 * LibreOffice conversion of the same fixture). They differ per level because a
 * 16pt heading's line box is taller than a 12pt one.
 */
const HEADING_SPACING_PT: Record<1 | 2 | 3, { above: number; below: number }> = {
  1: { above: 32, below: 17.5 },
  2: { above: 25.5, below: 17.5 },
  3: { above: 25.5, below: 17.5 }
}

export interface TypstOptions {
  /** Body size; defaults to the layout's 12pt. */
  bodySizePt?: number
  /** Forces `zh` or `en`; defaults to the document's own attribute. */
  lang?: Lang
}

export interface TypstDocument {
  /** The complete Typst source; self-contained apart from `shadows`. */
  source: string
  plan: Plan
  /** Image bytes, keyed by the root-relative path the source refers to. */
  shadows: Map<string, Uint8Array>
  /** LaTeX sources that could not be translated, in document order. */
  failedMath: string[]
  /** Files the PDF needs beside it (the `.bib`), described by their content. */
  bib: string
}

/**
 * Text width in cm the images are scaled against: the A4 column, 16 cm. Kept
 * in step with the page setup below so an image can never overflow the margin.
 */
const TEXT_WIDTH = TEXT_WIDTH_CM

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

export function generateTypst(input: ExportInput, options: TypstOptions = {}): TypstDocument {
  const plan = buildPlan(input.doc, input.references)
  const layout = resolveLayout(options.lang ?? plan.lang)
  const shadows = new Map<string, Uint8Array>()
  const writer = new TypstWriter({ plan, layout, options, shadows, assetsDir: input.assetsDir })
  const body = writer.blocks(plan.blocks)
  return {
    source: `${writer.prelude()}\n${body}\n`,
    plan,
    shadows,
    failedMath: writer.failedMath,
    bib: bibtex(input.references)
  }
}

interface WriterInit {
  plan: Plan
  layout: Layout
  options: TypstOptions
  shadows: Map<string, Uint8Array>
  assetsDir: string
}

class TypstWriter {
  private readonly init: WriterInit
  /** LaTeX of every formula whose translation would not compile. */
  readonly failedMath: string[] = []
  private imageCount = 0

  constructor(init: WriterInit) {
    this.init = init
  }

  private get plan(): Plan {
    return this.init.plan
  }

  private get layout(): Layout {
    return this.init.layout
  }

  private get lang(): Lang {
    return this.init.layout.lang
  }

  private get size(): number {
    return this.init.options.bodySizePt ?? this.layout.bodySizePt
  }

  /**
   * The document's setup: page, fonts, spacing, headings, captions, maths,
   * tables, footnotes, lists. Everything that is *not* document content lives
   * here so the body stays readable and a style change happens in one place.
   */
  prelude(): string {
    const size = this.size
    const [h1, h2, h3] = this.layout.headingSizesPt
    const leading = this.leading()
    // The Latin face first, the Chinese face second: Typst falls through per
    // glyph, which is what makes one `#set text` cover mixed text.
    const body = stack(TYPST_FONTS[this.layout.fonts.body])
    const heading = stack(TYPST_FONTS[this.layout.fonts.heading])
    const zh = this.lang === 'zh'
    const numbered = this.plan.blocks.some((block) => block.kind === 'heading' && block.number)
    return [
      '// Generated by 旁问 · Aside — do not edit; edit the manuscript instead.',
      `#set document(title: ${literal(this.plan.title || '文稿')})`,
      `#set page(`,
      `  paper: "a4",`,
      `  margin: ${this.layout.marginCm}cm,`,
      `  numbering: "1",`,
      `  number-align: ${this.layout.pageNumber},`,
      `)`,
      `#set text(`,
      `  font: ${body},`,
      `  size: ${size}pt,`,
      `  lang: "${zh ? 'zh' : 'en'}",`,
      `  region: "cn",`,
      `)`,
      `#set par(`,
      `  justify: true,`,
      // Typst's default (Knuth-Plass) breaker will "compress" a Chinese line to
      // fit one more character: it takes the blank out of full-width punctuation,
      // and a comma then advances 6.62pt instead of 12pt, which prints it like a
      // Latin comma with a space after it. Word never does that — it breaks the
      // line earlier, where Chinese allows, and justifies the result by letter
      // spacing alone. `justification-limits` does not reach this (measured:
      // `spacing: (min: 100%)`, `tracking: (min: 0pt, max: 0pt)` and both together
      // leave the squeeze intact, as do `text.spacing`, `cjk-latin-spacing` and
      // `costs`); the greedy breaker is the one setting that removes it, and it
      // still breaks only where Chinese allows a break. English keeps the
      // optimiser: it has no full-width punctuation to squeeze and its rag is the
      // better for it.
      zh ? `  linebreaks: "simple",` : '',
      `  leading: ${leading.toFixed(3)}em,`,
      // Word's Normal style is 1.5 lines with zero space before/after, so two
      // paragraphs sit exactly one line apart. Typst adds `spacing` on top of
      // the baseline gap, so it equals `leading` here; anything larger would be
      // a layout the .docx does not have.
      `  spacing: ${leading.toFixed(3)}em,`,
      this.layout.firstLineIndentChars > 0
        ? `  first-line-indent: (amount: ${this.layout.firstLineIndentChars}em, all: true),`
        : '',
      `)`,
      `#set heading(`,
      `  numbering: ${numbered ? '"1.1.1"' : 'none'},`,
      `  supplement: none,`,
      `)`,
      `#show heading: set text(font: ${heading}, weight: "${this.layout.headingBold ? 'bold' : 'regular'}")`,
      `#show heading: it => { set par(first-line-indent: 0em, spacing: 0em); it }`,
      `#show heading.where(level: 1): set text(size: ${h1}pt)`,
      `#show heading.where(level: 2): set text(size: ${h2}pt)`,
      `#show heading.where(level: 3): set text(size: ${h3}pt)`,
      // See HEADING_SPACING_PT: Word's 18/6 and 12/6 plus the line-box gap.
      ...[1, 2, 3].map(
        (level) =>
          `#show heading.where(level: ${level}): set block(above: ${HEADING_SPACING_PT[level as 1 | 2 | 3].above}pt, below: ${HEADING_SPACING_PT[level as 1 | 2 | 3].below}pt)`
      ),
      `#set math.equation(numbering: "(1)")`,
      `#show math.equation.where(block: true): set block(above: 0.8em, below: 0.8em)`,
      `#set figure(gap: 0.6em, supplement: [${zh ? '图' : 'Figure'}])`,
      // A table is a figure of kind table, so it needs its own supplement:
      // without it a table caption reads 图 2 instead of 表 1. Typst keeps one
      // counter per kind, so 表 1 and 图 2 are independent, as they should be.
      `#show figure.where(kind: table): set figure(supplement: [${zh ? '表' : 'Table'}])`,
      // Word's caption separator is an ideographic space in Chinese and a
      // period + space in English; the plan's samples read that way in the .docx.
      `#set figure.caption(separator: [${zh ? '　' : '. '}])`,
      // A figure that breaks across a page leaves its caption behind, so figures
      // are atomic — except a table, which must continue onto the next page with
      // its header row (the whole reason `table.header` exists). `breakable:
      // false` on a long table silently truncates it instead.
      `#show figure: set block(breakable: false)`,
      `#show figure.where(kind: table): set block(breakable: true)`,
      // A table's continuation needs its own top rule and never a gap at a page
      // boundary; the header repeats anyway.
      `#show figure.where(kind: table): set figure(gap: 0.8em)`,
      // Word and Chinese journals put a table's caption above it, and Word's
      // `Table Caption` style adds 9pt before it (3pt after).
      `#show figure.where(kind: table): set figure.caption(position: top)`,
      `#show figure.where(kind: table): set block(above: 9pt)`,
      `#show figure.caption: set text(size: ${(size - 1.5).toFixed(1)}pt)`,
      // 三线表: a rule above, one under the header row, one below the last row.
      // Typst calls the stroke function per cell edge and reports y == -1 for
      // the bottom edge; the check is written as a plain function so it is one
      // line of generated source.
      `#let sanxian(x, y) = {`,
      // Word's border sizes are in eighths of a point: 12 → 1.5pt (top and
      // bottom), 6 → 0.75pt (under the header).
      `  if y == 0 { (top: 1.5pt) } else if y == 1 { (top: 0.75pt) } else if y < 0 { (bottom: 1.5pt) } else { none }`,
      `}`,
      // The vertical inset is what makes a cell a Word row: `TableText` is
      // single-spaced with 2pt above and below, so a one-line row is ~20.5pt
      // (measured on the .docx render); 0.49em of padding reproduces it.
      `#set table(stroke: sanxian, inset: (x: 0.5em, y: 0.49em))`,
      // Word's `Table Text` style: no first-line indent (which the body has),
      // single spacing, and 2pt above/below each cell's paragraph. Typst's
      // `spacing` is *in addition to* the line box, so the paragraph gap Word
      // calls 4pt has to include `leading` here.
      `#show table.cell: it => { set par(first-line-indent: 0em, leading: 0.43em, spacing: 0.43em + 4pt); it }`,
      `#set footnote.entry(separator: line(length: 30%, stroke: 0.5pt))`,
      `#set footnote.entry(gap: 0.35em, indent: 1em)`,
      // Word's List Paragraph style has no space before/after, so items sit one
      // full line apart — the item's text, not just its baseline skip.
      // Word's lists hang 0.74 cm (21pt at 12pt) off the margin, and each level
      // adds the same step: marker at the margin, text at 21pt, the next level's
      // marker at 21pt and its text at 42pt. `indent` is where the mark starts,
      // `body-indent` the gap to the text.
      `#set list(indent: 0em, body-indent: 1.4em, spacing: ${leading.toFixed(3)}em)`,
      `#set enum(indent: 0em, body-indent: 1.4em, spacing: ${leading.toFixed(3)}em)`,
      `#set quote(block: true)`,
      // Typst's block quote has no `indent`; the inset is what indents it.
      `#show quote.where(block: true): set block(inset: (left: 2em, right: 2em))`,
      `#set raw(theme: none)`,
      `#show raw: set text(font: ${stack(TYPST_MONO)}, size: ${(size - 1.5).toFixed(1)}pt)`,
      `#show link: set text(fill: rgb("#2a5c8a"))`
    ]
      .filter((line) => line !== '')
      .join('\n')
  }

  /** Word's 1.5 line spacing, as Typst's `leading` (a fraction of the size). */
  private leading(): number {
    return 0.85 * this.layout.lineSpacing
  }

  /**
   * The counter value the next numbered heading must see, after an unnumbered
   * one.
   *
   * The plan already holds the number the next section prints — `1.2` after an
   * unnumbered heading inside section 1 — so instead of stepping the counter
   * backwards (which a `context` block inside a `show` rule cannot do safely
   * when the value is 0), Typst is simply told what the counter is. The value
   * is the one the plan computed, and the body and the list stay in step with
   * Word, LaTeX and Markdown by construction.
   */
  private counterAfter(block: Extract<Block, { kind: 'heading' }>): string | null {
    const next = this.nextNumberedHeading(block)
    if (!next?.number) return null
    // The value *before* that heading steps, not its own: Typst increments the
    // counter at the heading and prints the result, so restoring "1" in front of
    // a section numbered 1 would print 2. Measured, not assumed — the first
    // version of this line did exactly that.
    const parts = next.number.split('.').map((part) => Number(part) || 0)
    parts[parts.length - 1] = Math.max(0, parts[parts.length - 1] - 1)
    return `#counter(heading).update((${parts.join(', ')},))`
  }

  /** The first numbered heading after this one, from the plan's own block list. */
  private nextNumberedHeading(block: Extract<Block, { kind: 'heading' }>): { number: string } | null {
    const at = this.init.plan.blocks.indexOf(block)
    for (const candidate of this.init.plan.blocks.slice(at + 1)) {
      if (candidate.kind === 'heading' && candidate.numbered && candidate.number) return candidate
    }
    return null
  }

  // --- blocks --------------------------------------------------------------

  blocks(blocks: Block[]): string {
    const out: string[] = []
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index]
      // A short list that straddles a page leaves its last item alone on the
      // next one (thesis.docx's 3-item 进度安排 did exactly that). Typst breaks
      // lists by default; a block that cannot break keeps up to four items on
      // one page, while longer lists stay breakable so they are never pushed
      // wholesale onto the next page.
      if (isListParagraph(block)) {
        let end = index
        while (end + 1 < blocks.length && isListParagraph(blocks[end + 1])) end += 1
        const run = blocks.slice(index, end + 1)
        const items = run.filter(
          (entry) => entry.kind === 'paragraph' && entry.list?.level === 0
        ).length
        const body = run
          .map((entry) => this.block(entry))
          .filter(Boolean)
          .join('\n\n')
        if (body) out.push(items > 0 && items <= 4 ? `#block(breakable: false)[\n${body}\n]` : body)
        out.push('')
        index = end
        continue
      }
      const text = this.block(block)
      if (!text) continue
      out.push(text)
      // Two paragraph-ish blocks with no blank line between them join into one
      // paragraph; a list item and its continuation, on the other hand, must
      // stay adjacent.
      if (!SEPARATOR_FREE.has(block.kind)) out.push('')
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n')
  }

  private block(block: Block): string {
    switch (block.kind) {
      case 'title':
        return `#align(${block.align ?? 'center'})[#text(size: ${this.layout.titleSizePt}pt, weight: "bold")[${this.runs(block.runs)}]]`
      case 'heading': {
        const level = Math.min(Math.max(block.level, 1), 3)
        const marks = block.id ? ` <${label(block.id)}>` : ''
        // Typst prints the number itself when the heading is numbered, so the
        // plan's own number must not be written again. An unnumbered heading
        // takes `numbering: none` and is followed by the counter the *next*
        // numbered heading must see — Typst steps `heading` before it looks at
        // `numbering`, so without that line a skipped 摘要 would leave every
        // section after it one too high.
        if (!block.numbered) {
          const restore = this.counterAfter(block)
          const head = `#heading(numbering: none, level: ${level})[${this.runs(block.runs)}]${marks}`
          const laid = this.alignText(block.align, restore ? `${head}\n${restore}` : head)
          return laid
        }
        return this.alignText(block.align, `${'='.repeat(level)} ${this.runs(block.runs)}${marks}`)
      }
      case 'toc':
        // Front matter starts a page of its own, as Word's TOC field does; the
        // break is `weak`, so an outline as the document's very first block does
        // not leave a blank page before it. Depth 3 is every level the schema
        // has, and the heading is the outline's own localised one (目录).
        return '#pagebreak(weak: true)\n#outline(depth: 3)'
      case 'paragraph':
        return this.paragraph(block)
      case 'page_break':
        // A hard break of its own; unlike the TOC's `weak` break it leaves a
        // blank page if the author puts one at a page boundary, which is what
        // "start a new page here" means.
        return '#pagebreak()'
      case 'code':
        // A fenced block keeps the text literal, so a `#` or `$` in code cannot
        // become Typst markup.
        return `#block(fill: luma(246), inset: 8pt, radius: 2pt, width: 100%)[\n\`\`\`${block.lang}\n${block.text}\n\`\`\`\n]`
      case 'equation':
        return this.equation(block)
      case 'figure':
        return this.figure(block)
      case 'table':
        return this.table(block)
      case 'bibliography':
        return this.bibliography(block.entries)
      default:
        return ''
    }
  }

  /**
   * The author's alignment as a scoped set rule.
   *
   * `#set` inside a content block is scoped to that block, so an explicit left
   * alignment on one paragraph does not leak to the next. A single newline
   * after the rule is markup whitespace, not a paragraph break.
   */
  private alignText(align: PlanAlign | null, inner: string, defaultAlign: PlanAlign | null = null): string {
    const chosen = align ?? defaultAlign
    if (!chosen || chosen === 'justify') return inner
    return `#align(${chosen})[${inner}]`
  }

  private paragraph(block: Extract<Block, { kind: 'paragraph' }>): string {
    if (block.style === 'quote') return this.alignText(block.align, `#quote[${this.runs(block.runs)}]`)
    if (block.style === 'list' && block.list) {
      const marker = block.list.ordered ? '+' : '-'
      const indent = '  '.repeat(block.list.level)
      // Lists restart per list id; Typst's `enum(start:)` is a set rule, so it
      // is emitted once, on the first item of the outer list.
      const start =
        block.list.ordered && block.list.index === 1 && block.list.start !== 1
          ? `#set enum(start: ${block.list.start})\n${indent}`
          : ''
      return this.alignText(block.align, `${start}${indent}${marker} ${this.runs(block.runs)}`)
    }
    let body = this.runs(block.runs)
    if (block.indentFirst !== null) {
      // The length form indents the first line only; the layout's own rule
      // applies the document default (2 characters) to the whole body.
      body = `#set par(first-line-indent: ${block.indentFirst ? '2em' : '0em'})\n${body}`
    }
    if (block.indentLeft > 0) body = `#pad(left: ${block.indentLeft * 2}em)[${body}]`
    return this.alignText(block.align, body)
  }

  /**
   * A display equation with its number at the right margin.
   *
   * Typst numbers an equation from its own counter, so the plan's number is not
   * printed; the label is what a `cross_ref` points at.
   */
  private equation(block: Extract<Block, { kind: 'equation' }>): string {
    const math = this.math(block.latex)
    const suffix = block.id ? ` <${label(block.id)}>` : ''
    // A formula Typst cannot express is printed as its own source, inside the
    // same `$ … $` so it keeps the counter, the number and the label a
    // cross-reference points at. (A block with a label is not referenceable:
    // "cannot reference block".)
    const equation = math.failed
      ? `$ #text(${literal(block.latex)}) $${suffix}`
      : `$ ${math.source} $${suffix}`
    return this.alignObject(block.align, equation)
  }

  /** Wraps a block object in its alignment; centred is Typst's own default. */
  private alignObject(align: PlanBlockAlign, inner: string): string {
    return align === 'center' ? inner : `#align(${align})[${inner}]`
  }

  private figure(block: Extract<Block, { kind: 'figure' }>): string {
    const image = block.image
    const path = image ? this.shadowImage(image.src) : null
    const width = image ? this.imageWidth(image) : '8cm'
    // An uncaptioned figure still needs a number: a document may refer to
    // "figure 2" without one, and Word writes the SEQ field regardless. Typst
    // drops the supplement entirely for `caption: none`, so an empty caption is
    // used instead, which keeps the counter and the number.
    const body = path
      ? `image(${literal(path)}, width: ${width})`
      : `block(fill: luma(244), inset: 1.2em, radius: 2pt)[${escapeText(image?.alt || '')}]`
    const figure = `#figure(\n  ${body},\n  caption: [${this.runs(block.caption)}],\n)${block.id ? ` <${label(block.id)}>` : ''}`
    return this.alignObject(block.align, figure)
  }

  private table(block: Extract<Block, { kind: 'table' }>): string {
    const columns =
      block.grid.length ||
      Math.max(1, ...block.rows.map((row) => row.reduce((count, cell) => count + cell.colspan, 0)))
    const track = `(${Array.from({ length: columns }, () => '1fr').join(', ')})`
    const lines: string[] = []
    // Header rows use `table.header`, which repeats on every page a long table
    // spans — the one thing a manuscript table needs across a page break.
    const headerRows = block.rows.slice(0, block.headerRows)
    const bodyRows = block.rows.slice(block.headerRows)
    if (headerRows.length) {
      const cells = headerRows.map((row) => row.map((cell) => this.cell(cell)).join(', ')).join(',\n    ')
      lines.push(`    table.header(\n      ${cells},\n    ),`)
    }
    for (const row of bodyRows) lines.push(`    ${row.map((cell) => this.cell(cell)).join(', ')},`)
    const figure = `#figure(\n  kind: table,\n  table(\n    columns: ${track},\n${lines.join('\n')}\n  ),\n  caption: [${this.runs(block.caption)}],\n)${block.id ? ` <${label(block.id)}>` : ''}`
    return this.alignObject(block.align, figure)
  }

  private cell(cell: Cell): string {
    const parts: string[] = []
    if (cell.colspan > 1) parts.push(`colspan: ${cell.colspan}`)
    if (cell.rowspan > 1) parts.push(`rowspan: ${cell.rowspan}`)
    // Word's header cells are not shaded — they carry a bottom rule, which the
    // `sanxian` stroke already draws — so no fill here either.
    // A page break inside a table cell is valid in Word but not in Typst
    // ("cannot be used inside a table"); a cell's own breaks are dropped with
    // the pagination the manuscript does not have anyway.
    const content = this.blocks(cell.blocks.filter((block) => block.kind !== 'page_break'))
    return parts.length ? `table.cell(${parts.join(', ')})[${content}]` : `[${content}]`
  }

  /**
   * The reference list, in the citation module's order and formatting.
   *
   * A two-column grid rather than a list: GB/T 7714 hangs the label into the
   * margin (Word's `Bibliography` style is `left: 0.74 cm, hanging: 0.74 cm`),
   * and a grid column is that hanging line. A Typst list would print its own
   * marker as well as the label.
   *
   * Each entry is a *string literal*: CSL output is full of `//`, `[C]` and
   * `#`, every one of which is markup or a comment inside `[…]`.
   */
  private bibliography(entries: Array<{ id: string; label: string; text: string }>): string {
    if (!entries.length) return ''
    const size = (this.size - 1.5).toFixed(1)
    const cells = entries.flatMap((entry) => [
      `  [#text(${literal(entry.label)})], [#text(${literal(entry.text)})],`
    ])
    return [
      `#set text(size: ${size}pt)`,
      // Word's `Bibliography` style is single-spaced (line rule 240) with 3pt
      // between entries, unlike the 1.5-spaced body. Typst's pitch is the font's
      // em box (0.729em, see `leading()`) plus `leading`, so single spacing is
      // 1.16em of pitch → 0.43em of leading.
      '#set par(first-line-indent: 0em, spacing: 0em, leading: 0.43em)',
      '#grid(',
      '  columns: (0.74cm, 1fr),',
      '  column-gutter: 0pt,',
      '  row-gutter: 3pt,',
      '  align: (left, left),',
      ...cells,
      ')',
      // The prelude's body settings come back after the list.
      `#set text(size: ${this.size}pt)`,
      `#set par(first-line-indent: (amount: 2em, all: true), leading: ${this.leading().toFixed(3)}em)`
    ].join('\n')
  }

  // --- images --------------------------------------------------------------

  private shadowImage(src: string): string | null {
    const data = loadAsset(this.init.assetsDir, src)
    if (!data) return null
    this.imageCount += 1
    const name = `__image${this.imageCount}.${extensionOf(src)}`
    // `mapShadow` is keyed by the *absolute* path the compiler would have
    // searched on disk; the source refers to the root-relative `/name`, so the
    // generated document does not depend on the compiler's working directory.
    this.init.shadows.set(name, data)
    return `/${name}`
  }

  /** The stored width in CSS pixels, converted to cm and clamped to the column. */
  private imageWidth(image: { width: number; height: number }): string {
    const cm = (image.width * 2.54) / 96
    return `${Math.min(cm, TEXT_WIDTH).toFixed(2)}cm`
  }

  // --- inline --------------------------------------------------------------

  /** Inline content: runs, math, cross references, footnotes. */
  runs(runs: Run[]): string {
    const out: string[] = []
    for (const run of runs) {
      switch (run.kind) {
        case 'text':
          out.push(this.text(run.text, run.marks))
          break
        case 'math': {
          const math = this.math(run.latex)
          out.push(math.failed ? `$${literal(run.latex)}$` : `$${math.source}$`)
          break
        }
        case 'citation':
          // The same marker the citation module produced for Word and LaTeX, so
          // the numbers cannot disagree between exports. `#super` shrinks
          // brackets to a dot next to CJK (it uses typographic script sizing,
          // which the Han faces do not carry), hence the baseline shift.
          out.push(
            run.superscript
              ? `#text(baseline: -0.42em, size: 0.72em)[${escapeText(run.marker)}]`
              : escapeText(run.marker)
          )
          break
        case 'crossref': {
          // A target that no longer exists (a deleted figure, a deleted heading)
          // is the plan's "??" — Word and LaTeX print the same. `#ref` to a
          // label that is not in the document aborts the whole compile
          // ("label does not exist"), which would lose the entire PDF to one
          // reference, so the placeholder is printed as text instead.
          if (run.number === '??') {
            out.push(escapeText('??'))
            break
          }
          // `#ref` prints only the number, so the label ("图 3" or "3") is our
          // own text: the four exports must read identically, and the samples
          // already spell "如图" themselves.
          const text = run.form === 'label' ? `${run.label} ` : ''
          out.push(`${escapeText(text)}#ref(<${label(run.target)}>, supplement: none)`)
          break
        }
        case 'footnote':
          out.push(`#footnote[${this.blocks(run.blocks)}]`)
          break
        default:
          break
      }
    }
    return out.join('')
  }

  /**
   * One formula. A translation Typst would reject becomes literal LaTeX on the
   * page, and the caller reports it: a visible `\weird` is a bug report, an
   * aborted export is a lost document.
   */
  private math(latex: string): { source: string; failed: boolean } {
    const translated = translateMath(latex)
    if (translated.problem) {
      this.failedMath.push(latex)
      return { source: escapeText(latex), failed: true }
    }
    return { source: translated.source, failed: false }
  }

  private text(text: string, marks: MarkSet): string {
    let out = escapeText(text)
    if (marks.code) out = `#raw(${literal(text)})`
    if (marks.strong) out = `*${out}*`
    if (marks.em) out = `_${out}_`
    if (marks.sup) out = `#text(baseline: -0.42em, size: 0.72em)[${out}]`
    if (marks.sub) out = `#text(baseline: 0.22em, size: 0.72em)[${out}]`
    if (marks.strike) out = `#strike[${out}]`
    if (marks.link) out = `#link(${literal(marks.link)})[${out}]`
    return out
  }
}

/** Blocks that must not be followed by a blank line. */
const SEPARATOR_FREE = new Set(['heading', 'equation'])

/** One rendered list item: a paragraph the plan marked as living in a list. */
function isListParagraph(block: Block): block is Extract<Block, { kind: 'paragraph' }> {
  return block.kind === 'paragraph' && block.style === 'list' && block.list !== null
}

// ---------------------------------------------------------------------------
// Assets and escaping
// ---------------------------------------------------------------------------

/**
 * Reads one manuscript image. `src` is relative to the draft folder and the
 * caller hands us `assets/`, so the prefix is dropped; anything resolving
 * outside `assetsDir` is refused rather than read, because a manuscript file is
 * user data and `../..` in it must not become a file read.
 */
function loadAsset(assetsDir: string, src: string): Uint8Array | null {
  try {
    const root = resolve(assetsDir)
    const relative = src.replace(/^\.?[\\/]?(assets[\\/])?/, '')
    const path = resolve(root, relative)
    if (path !== root && !path.startsWith(root + sep)) return null
    return new Uint8Array(readFileSync(path))
  } catch {
    return null
  }
}

/**
 * Typst markup characters. Getting this wrong in a Chinese sentence is easy
 * (`#` in a heading, `$` in a sentence about formulas, `@` in an email), and
 * the failure mode is a compile error, so every run of text goes through here.
 */
export function escapeText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/([#*_$@<>\[\]`])/g, '\\$1')
    .replace(/^([-=+])/gm, '\\$1')
    .replace(/\u00a0/g, '~')
}

/** A Typst string literal: only backslash and quote are special inside one. */
export function literal(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** A Typst label: the manuscript id, made safe for `#ref`/`@`. */
export function label(id: string): string {
  return `m_${id.replace(/[^A-Za-z0-9_-]/g, '_')}`
}

function stack(families: string[]): string {
  return `(${families.map((family) => literal(family)).join(', ')})`
}

function extensionOf(src: string): string {
  const ext = src.toLowerCase().split('.').pop() ?? 'png'
  return /^(png|jpg|jpeg|gif|svg)$/.test(ext) ? ext : 'png'
}

