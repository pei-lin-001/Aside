/**
 * Typst source generator (and PDF compiler) for the manuscript.
 *
 * Typst is the PDF path because it is Apache-2.0, runs in-process (no CLI, no
 * TeX installation on the user's machine) and its output looks like LaTeX.
 *
 * Design decisions worth knowing:
 *
 * - **Counter for numbering, not our own.** `<figure>` and `math.equation` have
 *   Typst counters, so `#figure(...)` carries `numbering` and the exporter
 *   never prints a number itself. That means inserting a figure in Word (or in
 *   any future editor) cannot desynchronise the PDF.
 * - **Cross references use `@label`.** Typst resolves them to "图 1" through
 *   `ref`/`figure` supplements, so a cross reference is a link in the PDF, not
 *   text — the same semantic level as a Word REF field.
 * - **Images go through `mapShadow`.** The compiler has a virtual filesystem;
 *   bytes never have to be written next to the user's manuscript.
 * - **No `#include` of the user's files** and no `sys.inputs`: the generated
 *   source is self-contained apart from the bibliography, which is inlined as
 *   BibTeX text so there is exactly one file to reason about.
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { Reference } from '../schema/json.ts'
import { bibtex } from './bibtex.ts'
import { buildPlan, type Block, type Cell, type MarkSet, type Plan, type Run } from './plan.ts'
import { typstMath } from './latexMath.ts'
import { typstMath as translateMath } from './latexMath.ts'

// ---------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------

export interface TypstFonts {
  /** Font stack for body text, most specific first. */
  body: string[]
  /** Font stack for headings. */
  heading: string[]
  /** Monospace for code. */
  mono: string[]
  /**
   * Font files to embed, for the packaged app. Empty means "use whatever the
   * system has", which is what the spike measures.
   */
  files?: Array<{ path: string; data: Uint8Array }>
  /** Extra directories the compiler should scan. */
  dirs?: string[]
}

/**
 * The macOS system fonts, in the fallback order that gives a correct result
 * for mixed Chinese/English text: Songti for Chinese, Times for Latin (Typst
 * falls through per glyph), Heiti for headings.
 *
 * For a shipped app these names are not enough — see the font report in
 * `out/fonts.md`; Songti.ttc is a macOS-only TTC that cannot be redistributed.
 */
export const MACOS_FONTS: TypstFonts = {
  body: ['Songti SC', 'Times New Roman', 'PingFang SC'],
  heading: ['Heiti SC', 'Songti SC', 'Times New Roman'],
  mono: ['Menlo', 'Consolas', 'PingFang SC'],
  dirs: ['/System/Library/Fonts/Supplemental', '/System/Library/Fonts']
}

export const LINUX_FONTS: TypstFonts = {
  body: ['Noto Serif CJK SC', 'Noto Serif SC', 'Times New Roman'],
  heading: ['Noto Sans CJK SC', 'Noto Sans SC', 'Times New Roman'],
  mono: ['DejaVu Sans Mono', 'Noto Sans Mono CJK SC'],
  dirs: ['/usr/share/fonts', '/usr/local/share/fonts']
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface TypstOptions {
  fonts?: TypstFonts
  /** Text width in cm the images are scaled against. Defaults to A4 − 5 cm. */
  textWidthCm?: number
  /** Date for reproducibility in tests. */
  bodySizePt?: number
  lineLeading?: number
}

const DEFAULT_TEXT_WIDTH_CM = 16

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

export interface TypstSource {
  source: string
  plan: Plan
  /** Virtual files to hand to `mapShadow`, keyed by their path in the source. */
  shadows: Map<string, Uint8Array>
}

export function generateTypst(
  doc: PMNode,
  references: Reference[],
  options: TypstOptions = {}
): TypstSource {
  const plan = buildPlan(doc, references)
  const fonts = options.fonts ?? MACOS_FONTS
  const shadows = new Map<string, Uint8Array>()
  const writer = new TypstWriter({ plan, fonts, options, shadows: shadows })
  const body = writer.blocks(plan.blocks, 0)
  const prelude = writer.prelude()
  return { source: `${prelude}\n${body}\n`, plan, shadows }
}

interface WriterInit {
  plan: Plan
  fonts: TypstFonts
  options: TypstOptions
  shadows: Map<string, Uint8Array>
}

class TypstWriter {
  private readonly init: WriterInit
  private imageCounter = 0
  private readonly textWidthCm: number

  constructor(init: WriterInit) {
    this.init = init
    this.textWidthCm = init.options.textWidthCm ?? DEFAULT_TEXT_WIDTH_CM
  }

  private get plan(): Plan {
    return this.init.plan
  }

  private get lang(): 'zh' | 'en' {
    return this.plan.lang
  }

  prelude(): string {
    const { fonts, options } = this.init
    const lang = this.lang
    const size = options.bodySizePt ?? 12
    const leading = options.lineLeading ?? 0.85
    // `emoji` in the stack keeps a stray emoji from aborting the compile; Typst
    // warns about a missing glyph but cannot fall back to the system emoji font
    // by name on every platform.
    const stack = (list: string[]) => `(${list.map((name) => `"${name}"`).join(', ')})`
    return `// Generated by 旁问 · Aside — do not edit; edit the manuscript instead.
#set document(title: ${quote(this.plan.title || '文稿')})
#set page(paper: "a4", margin: 2.5cm, numbering: "1", number-align: center)
#set text(font: ${stack(fonts.body)}, size: ${size}pt, lang: "${lang === 'en' ? 'en' : 'zh'}", region: "cn")
#set par(
  justify: true,
  leading: ${leading}em,
  spacing: ${(leading + 0.6).toFixed(2)}em,
  ${lang === 'zh' ? 'first-line-indent: (amount: 2em, all: true),' : ''}
)
#set align(start)
#set heading(
  numbering: ${this.plan.blocks.some((block) => block.kind === 'heading' && block.number) ? '"1.1.1"' : 'none'},
  supplement: none,
)
#show heading: set text(font: ${stack(fonts.heading)}, weight: "bold")
#show heading: it => { set par(first-line-indent: 0em); it }
#show heading.where(level: 1): set text(size: ${size + 4}pt)
#show heading.where(level: 2): set text(size: ${size + 2}pt)
#show heading.where(level: 3): set text(size: ${size}pt)
#show heading: set block(above: 1.4em, below: 0.8em)
#set math.equation(numbering: "(1)")
#show math.equation.where(block: true): set block(above: 0.8em, below: 0.8em)
#set figure(gap: 0.6em, supplement: [${this.lang === 'en' ? 'Figure' : '图'}])
// A table is a figure of kind table, so it needs its own supplement: without
// it a table caption reads 图 2 instead of 表 1. Typst keeps one counter per
// kind, so 表 1 and 图 2 are independent, as they should be.
#show figure.where(kind: table): set figure(supplement: [${this.lang === 'en' ? 'Table' : '表'}])
#set figure.caption(separator: [　])
#show figure: set block(breakable: false)
// Rule above, one under the header row, one below the last row. Typst calls
// the stroke function per cell edge and reports y == -1 for the bottom edge.
#let sanxian(x, y) = {
  if y == 0 { (top: 0.9pt) } else if y == 1 { (top: 0.6pt) } else if y < 0 { (bottom: 0.9pt) } else { none }
}
#set table(stroke: sanxian, inset: (x: 0.5em, y: 0.35em))
// Word and Chinese journals put a table's caption above it.
#show figure.where(kind: table): set figure.caption(position: top)
#show figure.caption: set text(size: ${size - 1.5}pt)
#set footnote.entry(separator: line(length: 30%, stroke: 0.5pt))
#set footnote.entry(gap: 0.35em)
#set footnote.entry(indent: 1em)
#set list(indent: 1.4em, body-indent: 0.6em)
#set enum(indent: 1.4em, body-indent: 0.6em)
#set quote(block: true)
#show quote.where(block: true): set block(inset: (left: 2em, right: 2em))
#set raw(theme: none)
#show raw: set text(font: ${stack(fonts.mono)}, size: ${size - 1.5}pt)
#show link: set text(fill: rgb("#2a5c8a"))
`
  }

  blocks(blocks: Block[], listDepth: number): string {
    const out: string[] = []
    let previousKind = ''
    for (const block of blocks) {
      const text = this.block(block, listDepth)
      if (!text) continue
      // Typst needs a blank line between two paragraph-ish blocks or they join.
      if (out.length && !SEPARATOR_FREE.has(block.kind) && previousKind) out.push('')
      out.push(text)
      previousKind = block.kind
    }
    return out.join('\n')
  }

  private block(block: Block, listDepth: number): string {
    switch (block.kind) {
      case 'title':
        return `#align(center)[#text(size: 18pt, weight: "bold")[${this.runs(block.runs)}]]`
      case 'heading': {
        const level = Math.min(Math.max(block.level, 1), 3)
        return `${'='.repeat(level)} ${this.runs(block.runs)}${block.id ? ` <${label(block.id)}>` : ''}`
      }
      case 'paragraph': {
        if (block.style === 'quote') return `#quote[${this.runs(block.runs)}]`
        if (block.style === 'list' && block.list) {
          // Lists use Typst's own markers; start values are rare enough that
          // they are handled by a `#set enum(start: n)` on the first item.
          const marker = block.list.ordered ? '+' : '-'
          const indent = '  '.repeat(block.list.level)
          const start = block.list.ordered && block.list.index === 1 && block.list.start !== 1 ? `#set enum(start: ${block.list.start})\n${indent}` : ''
          return `${start}${indent}${marker} ${this.runs(block.runs)}`
        }
        return this.runs(block.runs)
      }
      case 'code':
        // A fenced block keeps the text literal, so a `#` or `$` in code cannot
        // become Typst markup.
        return `#block(fill: luma(246), inset: 8pt, radius: 2pt, width: 100%)[\n\`\`\`\n${block.text}\n\`\`\`\n]`
      case 'equation': {
        const latex = translateMath(block.latex)
        return `$ ${latex} $ <${label(block.id)}>`
      }
      case 'figure': {
        const image = block.image
        const path = image ? this.shadowImage(image.src, image) : null
        const width = image ? this.imageWidth(image.width) : '8cm'
        // An uncaptioned figure still needs a number: a document may refer to
        // "figure 2" without one, and Word writes the SEQ field regardless.
        // Typst drops the supplement entirely for `caption: none`, so an empty
        // caption is used instead, which keeps the counter and the number.
        const caption = `caption: [${this.runs(block.caption)}]`
        const body = path ? `image("${path}", width: ${width})` : `[${escapeText(image?.alt || '')}]`
        return `#figure(\n  ${body},\n  ${caption},\n) <${label(block.id)}>`
      }
      case 'table':
        return this.table(block)
      case 'bibliography':
        return this.bibliography(block.entries)
      default:
        return ''
    }
  }

  private table(block: Extract<Block, { kind: 'table' }>): string {
    const columns = block.grid.length || Math.max(1, ...block.rows.map((row) => row.reduce((n, cell) => n + cell.colspan, 0)))
    const track = `(${Array.from({ length: columns }, () => '1fr').join(', ')})`
    const lines: string[] = []
    // Header rows use `table.header`, which repeats on a page break.
    const headerRows = block.rows.slice(0, block.headerRows)
    const bodyRows = block.rows.slice(block.headerRows)
    if (headerRows.length) {
      lines.push(`  table.header(${headerRows.flatMap((row) => row.map((cell) => this.cell(cell))).join(', ')}),`)
    }
    for (const row of bodyRows) lines.push(`  ${row.map((cell) => this.cell(cell)).join(', ')},`)
    return `#figure(\n  kind: table,\n  table(\n    columns: ${track},\n${lines.join('\n')}\n  ),\n  caption: [${this.runs(block.caption)}],\n) <${label(block.id)}>`
  }

  private cell(cell: Cell): string {
    const parts: string[] = []
    if (cell.colspan > 1) parts.push(`colspan: ${cell.colspan}`)
    if (cell.rowspan > 1) parts.push(`rowspan: ${cell.rowspan}`)
    if (cell.header) parts.push('fill: luma(242)')
    const content = this.blocks(cell.blocks, 0) || ''
    return parts.length ? `table.cell(${parts.join(', ')})[${content}]` : `[${content}]`
  }

  private bibliography(entries: Array<{ id: string; label: string; text: string }>): string {
    // The entries come from CSL and are already formatted, so they are written
    // as literal text with a hanging indent rather than re-run through Typst's
    // own CSL engine (whose CSL subset differs from citeproc's).
    if (!entries.length) return ''
    // Entries are passed as *string literals*, not content blocks: CSL output is
    // full of `//`, `[C]` and `#`, all of which are markup or comments inside
    // `[…]`, and a bibliography is plain text anyway.
    const items = entries.map((entry) => `- #text(size: 10.5pt, ${stringLiteral(`${entry.label} ${entry.text}`)})`).join('\n')
    return `#set par(first-line-indent: 0em)\n#set list(indent: 0em, body-indent: 0.6em, marker: none, spacing: 0.35em)\n${items}\n#set list(indent: 1.4em, body-indent: 0.6em)\n#set par(first-line-indent: (amount: 2em, all: true))`
  }

  private shadowImage(src: string, image: { width: number; height: number }): string | null {
    const loader = imageLoader
    if (!loader) return null
    const data = loader(src)
    if (!data) return null
    this.imageCounter += 1
    const name = `__image${this.imageCounter}.${extensionOf(src)}`
    // `mapShadow` is keyed by the *absolute* path the compiler would have
    // searched on disk; the caller joins it with the workspace directory. The
    // source refers to the root-relative `/name`, so the generated document does
    // not depend on the compiler's working directory.
    this.init.shadows.set(name, data)
    return `/${name}`
  }

  private imageWidth(px: number): string {
    // The manuscript stores CSS pixels; Typst wants a length.
    const cm = (px * 2.54) / 96
    return `${Math.min(cm, this.textWidthCm).toFixed(2)}cm`
  }

  /** Inline content: runs, math, cross references, footnotes. */
  runs(runs: Run[]): string {
    const out: string[] = []
    for (const run of runs) {
      switch (run.kind) {
        case 'text':
          out.push(this.text(run.text, run.marks))
          break
        case 'math':
          out.push(`$${translateMath(run.latex)}$`)
          break
        case 'citation':
          // Same marker citeproc produced for Word and LaTeX, so the numbers
          // can never disagree between exports.
          // The same baseline-shift as `sup`: `#super` shrinks brackets to a
          // dot when the run contains CJK, and a citation is always adjacent to it.
          out.push(
            run.superscript
              ? `#text(baseline: -0.42em, size: 0.72em)[${escapeText(run.marker)}]`
              : escapeText(run.marker)
          )
          break
        case 'crossref': {
          // Same text as every other exporter — "图 3" or "3" — built here
          // rather than through Typst's `@label`, because Typst's supplement
          // for a heading is "节" but a `cross_ref` may want a bare number, and
          // the four exports must read identically. `#ref` keeps the number
          // live and makes it a link.
          // The label is ours, not Typst's: `#ref` prints only the number, so
          // "图 3" and "3" both come out exactly as `crossRefText` decided.
          const text = run.form === 'label' ? `${run.label} ` : ''
          out.push(`${escapeText(text)}#ref(<${label(run.target)}>, supplement: none)`)
          break
        }
        case 'footnote':
          out.push(`#footnote[${this.blocks(run.blocks, 0)}]`)
          break
        default:
          break
      }
    }
    return out.join('')
  }

  private text(text: string, marks: MarkSet): string {
    let out = this.escapeInline(text)
    if (marks.code) out = `#raw("${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}")`
    if (marks.strong) out = `*${out}*`
    if (marks.em) out = `_${out}_`
    // `#super`/`#sub` collapse to a near-invisible dot when the content is CJK
    // (they use typographic script sizing, which Songti/Han fonts do not carry).
    // A baseline shift plus an explicit size renders both scripts correctly.
    if (marks.sup) out = `#text(baseline: -0.42em, size: 0.72em)[${out}]`
    if (marks.sub) out = `#text(baseline: 0.22em, size: 0.72em)[${out}]`
    if (marks.strike) out = `#strike[${out}]`
    if (marks.link) out = `#link("${marks.link}")[${out}]`
    return out
  }

  private escapeInline(text: string): string {
    return escapeText(text)
  }
}

/**
 * Images are resolved through a module-level hook so the writer stays free of
 * Node APIs (`fs`) and the same generator runs in a renderer or a test.
 */
let imageLoader: ((src: string) => Uint8Array | null) | null = null

export function setImageLoader(loader: ((src: string) => Uint8Array | null) | null): void {
  imageLoader = loader
}

const SEPARATOR_FREE = new Set(['heading', 'equation'])

// ---------------------------------------------------------------------------
// Escaping
// ---------------------------------------------------------------------------

/**
 * Typst markup characters. Getting this wrong in a Chinese sentence is easy
 * (`#` in a heading, `$` in a formula discussion, `@` in a citation), and the
 * failure mode is a compile error, so every run of text goes through here.
 */
export function escapeText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/([#*_$@<>\[\]`])/g, '\\$1')
    .replace(/^([-=+])/gm, '\\$1')
    .replace(/\u00a0/g, '~')
}

/** A Typst string literal: only backslash and quote are special inside one. */
export function stringLiteral(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** `quote()` for a Typst string literal. */
function quote(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** A Typst label: the manuscript id, made safe for `@` references. */
export function label(id: string): string {
  return `m_${id.replace(/[^A-Za-z0-9_-]/g, '_')}`
}

function extensionOf(src: string): string {
  const ext = src.toLowerCase().split('.').pop() ?? 'png'
  return /^(png|jpg|jpeg|gif|svg)$/.test(ext) ? ext : 'png'
}

export { bibtex, typstMath }
