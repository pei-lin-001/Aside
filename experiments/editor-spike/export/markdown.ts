/**
 * Markdown exporter, Pandoc-flavoured.
 *
 * Pandoc's dialect is the target because it round-trips: `$…$` for math,
 * `[^1]` for footnotes, `[@key]` for citations, `{#id}` attributes on headings,
 * and `![caption](src){#fig-id}` for figures. A Markdown file exported this way
 * can be turned back into a PDF or a Word file by Pandoc without the original
 * application, which is the point of offering it at all.
 *
 * Table captions and figure captions are *above* the object (Pandoc's
 * convention is the opposite of its own HTML output, but its `table` reader
 * looks for a `Table: …` paragraph after the table; a `: caption` prefix is
 * what Pandoc's own writer emits, so that is what is written here).
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { Reference } from '../schema/json.ts'
import { buildPlan, type Block, type Cell, type MarkSet, type Plan, type Run } from './plan.ts'

export interface MarkdownOptions {
  /** Heading style: `atx` (#) or `setext` for levels 1–2 only. */
  headingStyle?: 'atx'
  /** Wrap prose at this column; 0 disables wrapping (Pandoc's default). */
  wrapAt?: number
}

export interface MarkdownResult {
  markdown: string
  plan: Plan
}

export function exportMarkdown(
  doc: PMNode,
  references: Reference[],
  options: MarkdownOptions = {}
): MarkdownResult {
  const plan = buildPlan(doc, references)
  const writer = new MarkdownWriter({ plan, options })
  return { markdown: writer.document(), plan }
}

interface WriterInit {
  plan: Plan
  options: MarkdownOptions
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
    // A YAML metadata block is what Pandoc actually reads as document metadata;
    // the title is also written as text so the file reads correctly without it.
    parts.push('---')
    parts.push(`title: "${this.plan.title.replace(/"/g, '\\"')}"`)
    parts.push(`lang: ${this.plan.lang === 'zh' ? 'zh-CN' : 'en-US'}`)
    parts.push('---')
    parts.push('')
    parts.push(this.blocks(this.plan.blocks))
    if (this.footnotes.length) {
      parts.push('')
      for (const note of this.footnotes) {
        parts.push(`[^${note.number}]: ${note.text.replace(/\n+/g, ' ').trim()}`)
      }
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
        // marker is the nesting level.
        const lines: string[] = []
        let number = block.list.start
        while (index < blocks.length) {
          const current = blocks[index]
          // A different list — a bullet list right after an ordered one, say —
          // has to start a new block: Markdown decides the list type from its
          // first marker and cannot switch mid-list.
          if (!(current.kind === 'paragraph' && current.style === 'list' && current.list)) break
          if (current.list.listId !== block.list.listId) break
          const marker = current.list.ordered ? `${number}.` : '-'
          lines.push(`${'  '.repeat(current.list.level)}${marker} ${this.runs(current.runs)}`)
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
        const number = block.number ? `${block.number} ` : ''
        return `${'#'.repeat(level)} ${number}${this.runs(block.runs)}${block.id ? ` {#${mdId(block.id)}}` : ''}`
      }
      case 'paragraph':
        return block.style === 'quote' ? `> ${this.runs(block.runs)}` : this.runs(block.runs)
      case 'code':
        return ['```' + block.lang, block.text, '```'].join('\n')
      case 'equation':
        // Pandoc's only way to anchor a display formula is an empty bracketed
        // span after it: `$$…$$ []{#id}`. `$$…$$ {#id}` parses as literal text.
        return `$$\n${block.latex}\n$$${block.id ? ` []{#${mdId(block.id)}}` : ''}`
      case 'figure': {
        const image = block.image
        const caption = this.runs(block.caption)
        const alt = image?.alt || caption
        // Pandoc's implicit-figure rule: an image alone in its paragraph *is* a
        // figure, and its caption comes from the image's title/label.
        // An image alone in its paragraph becomes a Pandoc `Figure`; the alt
        // text is the caption (Pandoc fills `figcaption` from it), and the id
        // goes on the image so `[图 1](#id)` links to the figure.
        //
        // The alt text is *plain*: a link or emphasis inside `![…]` is printed
        // literally by every Markdown reader, so a caption's cross reference is
        // flattened to its text first.
        // Without an explicit width Pandoc's LaTeX writer stretches the image
        // to the text width *and* keeps its aspect ratio from the file, which
        // makes a wide banner fill half a page. The manuscript's stored width
        // is what Word and Typst use, so it is what Markdown asks for too.
        const width = image ? ` width=${(((Math.min(image.width, 620) * 2.54) / 96)).toFixed(1)}cm` : ''
        return `![${escapeMd(plainCaption(caption, alt))}](${image?.src ?? ''})${block.id ? `{#${mdId(block.id)}${width}}` : `{${width.trim()}}`}`
      }
      case 'table':
        return this.table(block)
      case 'bibliography':
        // A plain numbered list, not `[@key]` entries: bracketed keys would make
        // Pandoc resolve them as citations and *regenerate* the list, dropping
        // the CSL formatting the file was exported with. The text is citeproc's
        // already, and the `#id` anchor keeps cross references working.
        //
        // A reader who runs `pandoc --citeproc` on this file must also pass
        // `-M suppress-bibliography=true`, or Pandoc appends a second list.
        //
        // No `{#id}` on the items: Pandoc only reads the attribute syntax on
        // headings and images, so it would be printed as literal text. Nothing
        // cross-references a bibliography entry anyway — `cross_ref` targets
        // figures, tables, equations and headings.
        return block.entries.map((entry) => `1. ${escapeMd(entry.text)}`).join('\n')
      default:
        return ''
    }
  }

  private table(block: Extract<Block, { kind: 'table' }>): string {
    const lines: string[] = []
    // Merged cells cannot be expressed in a pipe table; the first cell's text
    // is kept and the skipped positions are written empty, which is what Pandoc
    // itself does when it reads a .docx with merges.
    const columns = Math.max(1, ...block.rows.map((row) => row.reduce((n, cell) => n + cell.colspan, 0)))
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
    for (const row of rendered.slice(1)) {
      lines.push(`| ${row.map((cell) => cell || ' ').join(' | ')} |`)
    }
    // The caption goes *after* the table, as a `: caption` block: that is the
    // form Pandoc's own writer emits and the only one its table reader
    // recognises. `{#id}` after the caption is literal text, so the anchor is
    // a bracketed span inside it — the same trick as a display equation.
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
        // Pandoc citation syntax: the keys, not the printed marker, so a
        // reader can re-render with a different CSL style.
        return run.keys.length
          ? `${run.keys.map((key) => `[@${key}]`).join(' ')}`
          : escapeMd(run.marker)
      case 'crossref':
        // An internal link to the object's anchor: clicking it in a Markdown
        // reader jumps to the figure, which is the same idea as a Word REF.
        // The sample sentences already spell "如图"; the label would read
        // "图 图 1". Exports must agree, so the label is drawn from the plan —
        // but only for an object kind that needs one.
        return run.form === 'label'
          ? `${run.label} [${run.number}](#${mdId(run.target)})`.replace(/^ /, '')
          : `[${run.number}](#${mdId(run.target)})`
      case 'footnote': {
        // Collected at the end: Pandoc requires the definition outside any
        // block that might be indented (a list, a quote, a table cell).
        this.footnotes.push({ number: run.number, text: this.blocks(run.blocks) })
        return `[^${run.number}]`
      }
      default:
        return ''
    }
  }

  private text(text: string, marks: MarkSet): string {
    let out = escapeMd(text)
    if (marks.code) out = `\`${text.replace(/`/g, '\\`')}\``
    if (marks.strong) out = `**${out}**`
    if (marks.em) out = `*${out}*`
    // Pandoc has no superscript/subscript marker in CommonMark; its extension
    // uses `^…^` and `~…~`.
    if (marks.sup) out = `^${out}^`
    if (marks.sub) out = `~${out}~`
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

/** Markdown's own syntax characters. */
export function escapeMd(text: string): string {
  return text.replace(/([\\`*_[\]<>#|])/g, '\\$1').replace(/^(\d+)\./gm, '$1\\.').replace(/^([-+])/gm, '\\$1')
}

/** Anchors: lowercase, no punctuation — what Markdown readers generate. */
export function mdId(id: string): string {
  return `m-${id.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`
}
