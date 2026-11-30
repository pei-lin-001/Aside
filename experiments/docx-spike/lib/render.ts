/**
 * Render: a reading view built from the paragraph list.
 *
 * Plain HTML, no framework: the spike only needs to answer "can our own
 * paragraph list draw a faithful page", so this file is the smallest thing
 * that shows headings, lists, tables, runs, images, math and footnotes, with a
 * paragraph number gutter.
 */
import type { DocumentModel, ParagraphInfo, RunFormat, ParagraphObject } from './readDocument.ts'
import type { MediaMap } from './media.ts'

export interface RenderOptions {
  /** Paragraph numbers are always on: they are the anchor the UI selects by. */
  numbers?: boolean
  /** r:embed id -> data URI, so figures and their captions stay together. */
  media?: MediaMap
  /** Footnote text, keyed by id. */
  footnotes?: Map<number, string>
}

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Inline HTML for the runs of one paragraph. */
function renderRuns(p: ParagraphInfo): string {
  return p.runs
    .map((run) => {
      // Review state: text deleted by a tracked change is not shown.  Word
      // draws it struck through only in "show markup" mode; the reading view
      // shows the document as it will be once the user accepts our changes.
      if (!run.text || run.deleted) return ''
      const cls: string[] = []
      const style: string[] = []
      const format: RunFormat = run.props
      if (format.bold) cls.push('b')
      if (format.italic) cls.push('i')
      if (format.underline) cls.push('u')
      if (format.strike) cls.push('s')
      if (format.superscript) cls.push('sup')
      if (format.subscript) cls.push('sub')
      if (format.sizeHalfPoints) style.push(`font-size:${(format.sizeHalfPoints / 2).toFixed(1)}pt`)
      if (format.color) style.push(`color:#${format.color}`)
      if (format.font) style.push(`font-family:"${format.font}"`)
      return `<span${cls.length ? ` class="${cls.join(' ')}"` : ''}${style.length ? ` style="${style.join(';')}"` : ''}>${escape(run.text)}</span>`
    })
    .join('')
}

function renderObjects(p: ParagraphInfo, options: RenderOptions): string {
  const out: string[] = []
  for (const object of p.objects) out.push(renderObject(object, options))
  return out.join('')
}

function renderObject(object: ParagraphObject, options: RenderOptions): string {
  switch (object.type) {
    case 'image': {
      const src = object.embed ? options.media?.get(object.embed) : undefined
      if (src) return `<img src="${src}" alt="${escape(object.alt ?? '')}">`
      return `<span class="figure" title="${escape(object.alt || '')}">▣</span>`
    }
    case 'math':
      return `<span class="math" title="${escape(object.text ?? '')}">${escape(fakeMath(object.text ?? ''))}</span>`
    case 'field':
      return `<span class="field" title="${escape(object.instruction ?? '')}">${escape(object.result ?? '')}</span>`
    case 'footnoteRef': {
      const note = options.footnotes?.get(object.id ?? -1)
      return `<sup class="note"${note ? ` title="${escape(note)}"` : ''}>[${object.id}]</sup>`
    }
    case 'endnoteRef':
      return `<sup class="note">[尾注 ${object.id}]</sup>`
    case 'checkbox':
      return `<span class="checkbox">${object.checked ? '☑' : '☐'}</span>`
    case 'embeddedObject':
      return '<span class="figure">▣</span>'
    default:
      return ''
  }
}

/** OMML has no plain-text form; the spike shows the flattened m:t string. */
function fakeMath(text: string): string {
  return text || '⋯'
}

export interface RenderResult {
  html: string
  /** Paragraph number for each element, for click-to-select wiring. */
  index: number[]
}

/**
 * Group paragraphs into blocks: consecutive table-cell paragraphs of the same
 * row become one <tr>, list paragraphs one <ul>/<ol> run, etc.
 */
export function renderDocument(model: DocumentModel, options: RenderOptions = {}): RenderResult {
  const numbers: number[] = []
  const out: string[] = []
  const lists: { list: 'ul' | 'ol'; items: string[]; level: number; start: number }[] = []
  const flushLists = (): void => {
    while (lists.length) {
      const run = lists.pop()!
      const tag = run.list
      const start = tag === 'ol' && run.start !== 1 ? ` start="${run.start}"` : ''
      out.push(`<${tag}${start}>${run.items.join('')}</${tag}>`)
    }
  }
  const openList = (list: 'ul' | 'ol', level: number, start: number): void => {
    while (lists.length && lists[lists.length - 1].level > level) {
      const run = lists.pop()!
      const parent = lists[lists.length - 1]
      const html = `<${run.list}${run.list === 'ol' && run.start !== 1 ? ` start="${run.start}"` : ''}>${run.items.join('')}</${run.list}>`
      if (parent) parent.items.push(`<li>${html}</li>`)
      else out.push(html)
    }
    if (!lists.length || lists[lists.length - 1].level < level || lists[lists.length - 1].list !== list) {
      lists.push({ list, items: [], level, start })
    }
  }
  let table: { rows: string[]; row: string[]; rowCount: number; lastCell: string } | null = null
  const flushTable = (): void => {
    if (!table) return
    if (table.row.length) table.rows.push(`<tr>${table.row.join('')}</tr>`)
    out.push(`<table>${table.rows.join('')}</table>`)
    table = null
  }

  for (const p of model.paragraphs) {
    if (p.kind === 'footnote') continue
    if (p.kind === 'tableCell') {
      flushLists()
      if (!table) table = { rows: [], row: [], rowCount: 0, lastCell: '' }
      if (table.row.length && p.table?.row !== table.rowCount) {
        table.rows.push(`<tr>${table.row.join('')}</tr>`)
        table.row = []
      }
      table.rowCount = p.table?.row ?? 0
      const text = renderRuns(p) + renderObjects(p, options)
      const cellKey = `${p.table?.row}:${p.table?.col}`
      if (table.row.length && cellKey === table.lastCell) {
        // A cell with several paragraphs: they share one <td>.
        const last = table.row[table.row.length - 1]
        table.row[table.row.length - 1] = last.replace(/<\/td>$/, `<span class="cell-p">${text || '&nbsp;'}</span></td>`)
      } else {
        table.row.push(`<td data-p="${p.index}">${text || '&nbsp;'}</td>`)
      }
      table.lastCell = cellKey
      numbers.push(p.index)
      continue
    }
    flushTable()
    const inline = renderRuns(p) || ''
    const objects = renderObjects(p, options)
    const content = inline + objects
    if (p.kind === 'list' && p.list) {
      const item = `<li data-p="${p.index}">${content || '&nbsp;'}</li>`
      openList(p.list, p.listLevel, p.listNumber ?? 1)
      lists[lists.length - 1].items.push(item)
      numbers.push(p.index)
      continue
    }
    flushLists()
    if (p.kind === 'heading') {
      const level = Math.min(6, Math.max(1, p.level))
      out.push(`<h${level} data-p="${p.index}">${content || '&nbsp;'}</h${level}>`)
    } else if (p.kind === 'textbox') {
      out.push(`<aside class="textbox" data-p="${p.index}">${content || '&nbsp;'}</aside>`)
    } else {
      out.push(`<p data-p="${p.index}"${p.align ? ` class="align-${escape(p.align)}"` : ''}>${content || '&nbsp;'}</p>`)
    }
    numbers.push(p.index)
  }
  flushLists()
  flushTable()
  const body = out.join('\n')
  const html = options.numbers === false ? body : addGutter(body, numbers)
  return { html, index: numbers }
}

/** A left gutter with the paragraph number, as the reader view would show. */
function addGutter(html: string, numbers: number[]): string {
  // The spike keeps it simple: the number is a data attribute the compare page
  // renders with CSS counters, so the HTML stays clean and selectable.
  void numbers
  return html
}

/** Standalone HTML page for the compare view. */
export interface CompareInput {
  fileName: string
  ours: string
  mammoth: string
  notes: string[]
  /** What mammoth loses, listed under its column. */
  mammothNotes: string[]
  /** Text of every paragraph, for the side summary. */
  paragraphs: ParagraphInfo[]
}

export function comparePage(input: CompareInput): string {
  const count = input.paragraphs.length
  const headings = input.paragraphs.filter((p) => p.kind === 'heading').length
  const cells = input.paragraphs.filter((p) => p.kind === 'tableCell').length
  const withMath = input.paragraphs.filter((p) => p.hasMath).length
  const withImage = input.paragraphs.filter((p) => p.hasImage).length
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${escape(input.fileName)} · 阅读视图对照</title>
<style>
  :root {
    --paper: #f3f0e8;
    --paper-raise: #fbf9f4;
    --ink: #1d211e;
    --ink-2: #55605a;
    --ink-3: #8a938d;
    --rule: rgba(29,33,30,.08);
    --accent: #1d5e4d;
    --aside: #d95a3a;
    --read: "Songti SC", "Noto Serif SC", serif;
    --ui: "Inter", "PingFang SC", sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: var(--ink); font-family: var(--read); }
  header { position: sticky; top: 0; z-index: 2; display: flex; gap: 24px; align-items: baseline;
           padding: 14px 32px; background: color-mix(in srgb, var(--paper) 88%, transparent);
           backdrop-filter: blur(8px); border-bottom: 1px solid var(--rule); font-family: var(--ui); }
  header h1 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: .02em; }
  header .stat { font-size: 12px; color: var(--ink-2); }
  header .legend { margin-left: auto; font-size: 11px; color: var(--ink-3); }
  main { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background: var(--rule); min-height: calc(100vh - 52px); }
  section { background: var(--paper); padding: 40px 56px 120px; overflow-x: auto; }
  section h2 { font-family: var(--ui); font-size: 12px; font-weight: 600; color: var(--ink-2);
               letter-spacing: .08em; margin: 0 0 28px; position: sticky; top: 52px; background: var(--paper); padding: 8px 0; }
  .page { max-width: 620px; margin: 0 auto; font-size: 15px; line-height: 1.85; }
  .page p { margin: 0 0 .7em; position: relative; }
  .page h1, .page h2, .page h3, .page h4 { font-family: var(--ui); line-height: 1.4; margin: 1.4em 0 .5em; }
  .page h1 { font-size: 22px; } .page h2 { font-size: 18px; } .page h3 { font-size: 16px; } .page h4 { font-size: 15px; }
  .page table { border-collapse: collapse; margin: 1em 0; font-size: 14px; width: 100%; }
  .page td, .page th { border: 1px solid var(--rule); padding: 6px 10px; vertical-align: top; }
  .page ul, .page ol { margin: .3em 0 .9em; padding-left: 1.6em; }
  .page li { margin: .2em 0; }
  .page .textbox { border-left: 2px solid var(--aside); padding: 6px 12px; margin: 1em 0; color: var(--ink-2); background: var(--paper-raise); }
  .page .figure { display: inline-block; padding: 18px 26px; border: 1px dashed var(--rule); color: var(--ink-3); font-family: var(--ui); font-size: 12px; background: var(--paper-raise); }
  .page .math { font-family: "Cambria Math", serif; font-style: italic; }
  .page .field { color: var(--ink-2); background: color-mix(in srgb, var(--accent) 8%, transparent); padding: 0 3px; border-radius: 2px; }
  .page .note { color: var(--accent); font-size: .7em; }
  .page .checkbox { font-family: var(--ui); }
  .page .b { font-weight: 700; } .page .i { font-style: italic; } .page .u { text-decoration: underline; } .page .s { text-decoration: line-through; }
  .page .align-center { text-align: center; } .page .align-right { text-align: right; } .page .align-both { text-align: justify; }
  /* Paragraph numbers, as the aside reader would show them. */
  .page[data-numbers] [data-p]::before { content: attr(data-p); position: absolute; left: -44px; top: .35em;
      font-family: var(--ui); font-size: 10px; color: var(--ink-3); text-align: right; width: 30px; }
  .page[data-numbers] td[data-p]::before, .page[data-numbers] li[data-p]::before { display: none; }
  .notes { font-family: var(--ui); font-size: 12px; color: var(--ink-2); max-width: 620px; margin: 0 auto 32px; }
  .notes li { margin: 4px 0; }
  .mammoth img { max-width: 100%; }
</style>
</head>
<body>
<header>
  <h1>${escape(input.fileName)}</h1>
  <span class="stat">${count} 段 · ${headings} 标题 · ${cells} 单元格 · ${withMath} 公式 · ${withImage} 图片</span>
  <span class="legend">左：自绘段落视图　右：mammoth</span>
</header>
<main>
  <section>
    <h2>自绘 · 段落编号 + 样式</h2>
    <ul class="notes">${input.notes.map((n) => `<li>${escape(n)}</li>`).join('')}</ul>
    <div class="page" data-numbers>${input.ours}</div>
  </section>
  <section>
    <h2>mammoth</h2>
    <div class="page mammoth">${input.mammoth}</div>
  </section>
</main>
</body>
</html>`
}
