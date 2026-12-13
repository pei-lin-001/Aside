/**
 * Markdown exporter, Pandoc-flavoured.
 *
 * Pandoc's dialect is the target because it round-trips: `$…$` for math,
 * `[^1]` for footnotes, `[@key]` for citations, `{#id}` attributes on headings,
 * and `![caption](src){#fig-id}` for figures. A file exported this way can be
 * turned back into a PDF or a Word file by Pandoc without the original
 * application, which is the point of offering it at all.
 *
 * Two decisions that are easy to get wrong:
 *
 * - **The bibliography is a plain numbered list, not `[@key]` entries.** A
 *   bracketed key would make Pandoc resolve it as a citation and *regenerate*
 *   the list, dropping the GB/T 7714 formatting the file was exported with. A
 *   reader who runs `pandoc --citeproc` on this file must also pass
 *   `-M suppress-bibliography=true`, or Pandoc appends a second list.
 * - **The caption goes above a figure and below a table.** Pandoc's own writer
 *   emits `: caption` after a table (its table *reader* looks for it there) and
 *   an image's alt text *is* the caption for a lone image. Following both is
 *   what makes a re-import produce one caption and not two.
 */
import type { Reference } from '../../../../shared/writing/schema/json.ts'
import type { Lang } from '../../../../shared/writing/schema/numbering.ts'
import { readAsset } from '../assets.ts'
import { resolveLayout, type Layout } from '../layout.ts'
import { buildPlan, type Block, type Cell, type MarkSet, type Plan, type Run } from '../plan.ts'
import type { ExportFile, Exporter } from '../types.ts'

export interface MarkdownOptions {
  /** Forces `zh` or `en`; defaults to the document's own attribute. */
  lang?: Lang
}

export interface MarkdownSource {
  markdown: string
  plan: Plan
}

export function generateMarkdown(
  input: { doc: Parameters<typeof buildPlan>[0]; references: Reference[] },
  options: MarkdownOptions = {}
): MarkdownSource {
  const plan = buildPlan(input.doc, input.references)
  const layout = resolveLayout(options.lang ?? plan.lang)
  const writer = new MarkdownWriter({ plan, layout })
  return { markdown: writer.document(), plan }
}

interface WriterInit {
  plan: Plan
  layout: Layout
}

class MarkdownWriter {
  private readonly init: WriterInit
  private readonly footnotes: Array<{ number: number; text: string }> = []

  constructor(init: WriterInit) {
    this.init = init
  }

  private get plan(): Plan {
    return this.init.plan
  }

  document(): string {
    const parts: string[] = []
    // A YAML metadata block is what Pandoc reads as document metadata; the
    // title is in it rather than as an H1, or applying `title` would print two.
    parts.push('---')
    // An empty title line is a placeholder, not metadata: a `title: ""` would
    // make Pandoc print an empty title block.
    if (this.plan.title.trim()) parts.push(`title: "${this.plan.title.replace(/"/g, '\\"')}"`)
    parts.push(`lang: ${this.plan.lang === 'zh' ? 'zh-CN' : 'en-US'}`)
    parts.push('---')
    parts.push('')
    parts.push(this.blocks(this.plan.blocks))
    if (this.footnotes.length) {
      parts.push('')
      for (const note of this.footnotes) parts.push(`[^${note.number}]: ${note.text.replace(/\n+/g, ' ').trim()}`)
    }
    return parts.join('\n').replace(/\n{3,}/g, '\n\n') + '\n'
  }

  private blocks(blocks: Block[]): string {
    const out: string[] = []
    let index = 0
    while (index < blocks.length) {
      const block = blocks[index]
      if (block.kind === 'paragraph' && block.style === 'list' && block.list) {
        // Consecutive list paragraphs form one list; the indentation of the
        // marker is the nesting level. A different list id starts a new block,
        // because Markdown decides the list type from its first marker.
        const lines: string[] = []
        let number = block.list.start
        while (index < blocks.length) {
          const current = blocks[index]
          if (!(current.kind === 'paragraph' && current.style === 'list' && current.list)) break
          if (current.list.listId !== block.list.listId) break
          lines.push(`${'  '.repeat(current.list.level)}${current.list.ordered ? `${number}.` : '-'} ${this.runs(current.runs)}`)
          if (current.list.ordered) number += 1
          index += 1
        }
        out.push(lines.join('\n'))
        continue
      }
      const text = this.block(block)
      if (text) out.push(text)
      index += 1
    }
    return out.join('\n\n')
  }

  private block(block: Block): string {
    switch (block.kind) {
      case 'title':
        // The title is in the metadata block; repeating it as an H1 would make
        // two titles once Pandoc applies `title`.
        return ''
      case 'heading': {
        const level = Math.min(Math.max(block.level, 1), 3)
        // Pandoc numbers nothing on its own, so a numbered heading carries the
        // plan's number as text; a cross reference then reads "1.1". An
        // unnumbered heading is `.unnumbered`, Pandoc's own marker (`{-}` is its
        // shorthand), so a reader that renders with `--number-sections` still
        // leaves 摘要 out — and the source says the omission is deliberate.
        const number = block.number ? `${block.number} ` : ''
        const attributes = [block.id ? `#${mdId(block.id)}` : '', block.numbered ? '' : '.unnumbered'].filter(Boolean)
        const suffix = attributes.length ? ` {${attributes.join(' ')}}` : ''
        return `${'#'.repeat(level)} ${number}${this.runs(block.runs)}${suffix}`
      }
      case 'toc':
        // A plain list of links, in the numbering the headings print. Pandoc
        // has no `\tableofcontents` for Markdown: `--toc` is a flag of the
        // conversion, not of the file, so the list is written out.
        return block.entries.map((entry) => `${'  '.repeat(entry.level - 1)}- [${escapeMd(entry.text)}](#${mdId(entry.id)})`).join('\n')
      case 'paragraph':
        // Markdown has no alignment or indent of its own. Pandoc's `custom-style`
        // would carry them into Word only and print as literal text everywhere
        // else, so they are left to the reader's stylesheet.
        return block.style === 'quote' ? `> ${this.runs(block.runs)}` : this.runs(block.runs)
      case 'page_break':
        // A comment is the only page break plain Markdown keeps: Pandoc drops
        // HTML comments from every output, while `\newpage` would print as text
        // in Word and `---` would draw a rule. The blank line around it is the
        // break, as close as the format gets.
        return '<!-- page break -->'
      case 'code':
        return ['```' + block.lang, block.text, '```'].join('\n')
      case 'equation':
        // Pandoc's only way to anchor a display formula is an empty bracketed
        // span after it: `$$…$$ []{#id}`. `$$…$$ {#id}` parses as literal text.
        return `$$\n${block.latex}\n$$${block.id ? ` []{#${mdId(block.id)}}` : ''}`
      case 'figure':
        return this.figure(block)
      case 'table':
        return this.table(block)
      case 'bibliography':
        // A plain numbered list. No `{#id}` on the items: Pandoc reads the
        // attribute syntax on headings and images only, so it would be printed
        // as literal text, and nothing cross-references a bibliography entry.
        return block.entries
          .map((entry, index) => `${index + 1}. ${escapeMd(`${entry.label} ${entry.text}`)}`)
          .join('\n')
      default:
        return ''
    }
  }

  private figure(block: Extract<Block, { kind: 'figure' }>): string {
    const image = block.image
    const caption = this.runs(block.caption)
    const alt = image?.alt || caption
    // Pandoc's implicit-figure rule: an image alone in its paragraph *is* a
    // figure, and its caption comes from the alt text. The alt is *plain*: a
    // link or emphasis inside `![…]` is printed literally by every reader, so
    // the caption is flattened first.
    //
    // The width is explicit because Pandoc's LaTeX writer otherwise stretches
    // the image to the text width and keeps the aspect ratio from the file,
    // which makes a wide banner fill half a page. The manuscript's stored width
    // is what Word and Typst use, so Markdown asks for the same.
    const width = image ? ` width=${(((Math.min(image.width, 620) * 2.54) / 96)).toFixed(1)}cm` : ''
    const attributes = `{#${mdId(block.id)}${width}}`
    return `![${escapeMd(plainCaption(caption, alt))}](${image?.src ?? ''})${block.id ? attributes : `{${width.trim()}}`}`
  }

  private table(block: Extract<Block, { kind: 'table' }>): string {
    const lines: string[] = []
    // Merged cells cannot be expressed in a pipe table; the first cell's text is
    // kept and the skipped positions are written empty, which is what Pandoc
    // itself does when it reads a .docx with merges.
    const columns = Math.max(1, ...block.rows.map((row) => row.reduce((count, cell) => count + cell.colspan, 0)))
    const covered: boolean[][] = block.rows.map(() => Array<boolean>(columns).fill(false))
    const rendered = block.rows.map((row, rowIndex) => {
      const cells: string[] = []
      let column = 0
      for (const cell of row) {
        while (column < columns && covered[rowIndex][column]) {
          cells.push('')
          column += 1
        }
        cells.push(this.cellText(cell))
        // A pipe table has no colspan: the merged cell keeps the first column
        // and the ones it covers are written empty. Leaving them out would shift
        // every later cell one column left and silently drop the last one.
        for (let dc = 1; dc < cell.colspan; dc += 1) cells.push('')
        for (let dr = 0; dr < cell.rowspan; dr += 1) {
          const target = rowIndex + dr
          if (target >= block.rows.length) continue
          for (let dc = 0; dc < cell.colspan; dc += 1) covered[target][column + dc] = true
        }
        column += cell.colspan
      }
      while (column < columns) {
        cells.push('')
        column += 1
      }
      return cells
    })
    const header = rendered[0] ?? []
    lines.push(`| ${header.map((cell) => cell || ' ').join(' | ')} |`)
    lines.push(`| ${header.map(() => '---').join(' | ')} |`)
    for (const row of rendered.slice(1)) lines.push(`| ${row.map((cell) => cell || ' ').join(' | ')} |`)
    // The caption goes *after* the table, as a `: caption` block: that is the
    // form Pandoc's own writer emits and the only one its table reader
    // recognises. `{#id}` after the caption is literal text, so the anchor is a
    // bracketed span inside it — the same trick as a display equation.
    lines.push('', `: ${this.runs(block.caption)}${block.id ? ` []{#${mdId(block.id)}}` : ''}`)
    return lines.join('\n')
  }

  private cellText(cell: Cell): string {
    const paragraphs = cell.blocks.filter(
      (block): block is Extract<Block, { kind: 'paragraph' }> => block.kind === 'paragraph'
    )
    return paragraphs
      .map((paragraph) => this.runs(paragraph.runs))
      .join('<br>')
      .replace(/\|/g, '\\|')
      .replace(/\n/g, ' ')
  }

  /** Inline content. */
  runs(runs: Run[]): string {
    return runs.map((run) => this.run(run)).join('')
  }

  private run(run: Run): string {
    switch (run.kind) {
      case 'text':
        return this.text(run.text, run.marks)
      case 'math':
        return `$${run.latex}$`
      case 'citation':
        // Pandoc citation syntax: the keys, not the printed marker, so a reader
        // can re-render with a different CSL style. A cluster with a page
        // locator keeps it: `[@key, p. 3]` is what Pandoc reads.
        return run.keys.length ? run.keys.map((key) => `[@${key}]`).join(' ') : escapeMd(run.marker)
      case 'crossref': {
        // An internal link to the object's anchor: clicking it jumps to the
        // figure, the same idea as a Word REF field. The label comes from the
        // plan for the same reason as everywhere else — the four exports must
        // read identically — but the samples already spell "如图", so only a
        // heading (whose sentence does not) gets one.
        // A heading with no number is linked by its words: there is no number
        // to print, and "见 摘要" is what the author wrote the reference for.
        if (run.unnumbered) return `[${escapeMd(run.text ?? '')}](#${mdId(run.target)})`
        return run.form === 'label' ? `${run.label} [${run.number}](#${mdId(run.target)})` : `[${run.number}](#${mdId(run.target)})`
      }
      case 'footnote':
        // Collected at the end: Pandoc requires the definition outside any block
        // that might be indented (a list, a quote, a table cell).
        if (!this.footnotes.some((note) => note.number === run.number)) {
          this.footnotes.push({ number: run.number, text: this.blocks(run.blocks) })
        }
        return `[^${run.number}]`
      default:
        return ''
    }
  }

  private text(text: string, marks: MarkSet): string {
    let out = escapeMd(text)
    if (marks.code) out = `\`${text.replace(/`/g, '\\`')}\``
    if (marks.strong) out = `**${out}**`
    if (marks.em) out = `*${out}*`
    // Pandoc's superscript/subscript extensions: `^…^` and `~…~`. A space inside
    // would end the span, so it is written as a backslash-space.
    if (marks.sup) out = `^${out.replace(/ /g, '\\ ')}^`
    if (marks.sub) out = `~${out.replace(/ /g, '\\ ')}~`
    if (marks.strike) out = `~~${out}~~`
    if (marks.link) out = `[${out}](${marks.link})`
    return out
  }
}

/** A caption as plain text: no links, no emphasis, no inline math markers. */
function plainCaption(caption: string, fallback: string): string {
  const flat = caption
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~^]/g, '')
    .replace(/\$/g, '')
    .trim()
  return flat || fallback
}

/**
 * Markdown's own syntax characters. `$` is one of them: a body with "$5 美元"
 * (or any two lone dollars) would otherwise open an inline formula. Formulas
 * are emitted by the node branches, never through here, so escaping it cannot
 * touch a real `$…$`.
 */
export function escapeMd(text: string): string {
  return text
    .replace(/([\\`*_[\]<>#|$])/g, '\\$1')
    .replace(/^(\d+)\./gm, '$1\\.')
    .replace(/^([-+])/gm, '\\$1')
}

/** Anchors: lowercase, no punctuation — what Markdown readers generate. */
export function mdId(id: string): string {
  return `m-${id.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`
}

// ---------------------------------------------------------------------------
// The exporter
// ---------------------------------------------------------------------------

/**
 * Writes the `.md` and the images it refers to.
 *
 * `assets/…` paths are kept as they are: the exporter writes the bytes at that
 * relative path, so the file reads correctly as soon as it is opened, and a
 * `pandoc --resource-path=.` finds the figures without editing the document.
 */
export const exportMarkdown: Exporter = async (input) => {
  const generated = generateMarkdown(input)
  const files: ExportFile[] = [
    { path: `${input.baseName}.md`, data: new TextEncoder().encode(generated.markdown) }
  ]
  for (const src of referencedImages(generated.plan)) {
    const asset = readAsset(input.assetsDir, src)
    if (asset && !files.some((file) => file.path === asset.path)) files.push(asset)
  }
  return { files, warnings: [] }
}

/** Images the plan refers to, in document order and without duplicates. */
function referencedImages(plan: Plan): string[] {
  const out = new Set<string>()
  const walk = (blocks: Block[]) => {
    for (const block of blocks) {
      if (block.kind === 'figure' && block.image) out.add(block.image.src)
      if (block.kind === 'table') for (const row of block.rows) for (const cell of row) walk(cell.blocks)
    }
  }
  walk(plan.blocks)
  return [...out]
}
