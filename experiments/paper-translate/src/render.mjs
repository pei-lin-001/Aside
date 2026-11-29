import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { protectText } from './protect.mjs'
import { displayMathHtml, escapeText, renderMathInHtml, renderRich } from './rich.mjs'
import { replaceFirstRow, stripTags, tableHeaderTexts } from './tables.mjs'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const assetCache = new Map()

async function dataUri(path, mime) {
  if (assetCache.has(path)) return assetCache.get(path)
  const buffer = await readFile(path)
  const value = `data:${mime};base64,${buffer.toString('base64')}`
  assetCache.set(path, value)
  return value
}

function imageMime(path) {
  const ext = extname(path).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.svg') return 'image/svg+xml'
  if (ext === '.webp') return 'image/webp'
  return 'image/jpeg'
}

async function imageSource(paper, relative) {
  if (!relative) return ''
  const path = join(paper.dataDir, relative)
  return dataUri(path, imageMime(path))
}

function inlineSource(source) {
  const parts = protectText(source)
  return renderRich(parts.text, parts.tokens)
}

function inlineSourcePlain(source) {
  return escapeText(String(source ?? ''))
}

function captionHtml(block, bilingual) {
  const zh = block.captionZh ?? inlineSource(block.caption)
  const source = inlineSource(block.caption)
  return {
    zh,
    extra: bilingual && source && source !== zh ? `<div class="bi-source caption-source">${source}</div>` : ''
  }
}


function figureLabel(block, index) {
  const label = block.panels[index]?.label
  return label ? `<div class="panel-label">${inlineSource(label)}</div>` : ''
}

async function renderFigure(paper, block, bilingual) {
  const panels = []
  for (let i = 0; i < block.panels.length; i += 1) {
    const src = await imageSource(paper, block.panels[i].src)
    panels.push(`<figure class="panel">${src ? `<img src="${src}" alt="">` : ''}${figureLabel(block, i)}</figure>`)
  }
  const caption = captionHtml(block, bilingual)
  return `<figure class="figure${block.wide ? ' wide' : ''}${block.panels.length > 1 ? ' multipanel' : ''}">
    <div class="panels">${panels.join('')}</div>
    ${block.caption ? `<figcaption class="caption">${caption.zh}${caption.extra}</figcaption>` : ''}
  </figure>`
}

function renderTable(paper, block, bilingual) {
  let html = renderMathInHtml(block.html)
  const replacements = new Map()
  for (const text of tableHeaderTexts(block.html)) {
    const translated = paper.tableHeaders?.get(text)
    if (translated) replacements.set(text, translated)
  }
  if (replacements.size) html = replaceFirstRow(html, replacements)
  html = renderMathInHtml(html)
  const caption = captionHtml(block, bilingual)
  return `<div class="table-block${block.wide ? ' wide' : ''}">
    ${block.caption ? `<div class="table-caption">${caption.zh}${caption.extra}</div>` : ''}
    <div class="table-wrap">${html}</div>
  </div>`
}

function renderEquation(block) {
  return displayMathHtml(block.latex, block.number)
}

function renderCode(block, bilingual) {
  const caption = block.caption ? `<div class="code-caption">${block.captionZh ?? inlineSource(block.caption)}</div>` : ''
  return `<div class="code-block">${caption}<pre>${inlineSourcePlain(block.source)}</pre></div>`
}

function renderReferences(block) {
  const entries = block.entries.map((entry) => {
    const parts = protectText(entry)
    return `<p class="reference">${renderRich(parts.text, parts.tokens)}</p>`
  }).join('')
  return `<section class="references">${entries}</section>`
}

function renderHeading(block, bilingual) {
  const tag = block.level >= 2 ? 'h3' : 'h2'
  if (block.references) return `<${tag} class="section-title references-title">参考文献</${tag}>`
  const zh = block.zh ?? inlineSource(block.source)
  const source = inlineSource(block.source)
  const extra = bilingual && source !== zh ? `<div class="bi-source heading-source">${source}</div>` : ''
  return `<${tag} class="section-title level-${block.level}">${zh}</${tag}>${extra}`
}

function renderParagraph(block, bilingual) {
  const zh = block.zh ?? inlineSource(block.source)
  const source = bilingual ? `<div class="bi-source">${inlineSource(block.source)}</div>` : ''
  return `<p class="body-paragraph${block.translationFailed ? ' flagged' : ''}">${zh}</p>${source}`
}

function renderBodyBlock(paper, block, bilingual) {
  if (block.type === 'heading') return renderHeading(block, bilingual)
  if (block.type === 'text') return renderParagraph(block, bilingual)
  if (block.type === 'figure') return renderFigure(paper, block, bilingual)
  if (block.type === 'table') return renderTable(paper, block, bilingual)
  if (block.type === 'equation') return renderEquation(block)
  if (block.type === 'code') return renderCode(block, bilingual)
  if (block.type === 'references') return renderReferences(block)
  return ''
}

function isWideBlock(block) {
  return (block.type === 'figure' || block.type === 'table') && block.wide
}

/**
 * A column-spanning element in the middle of one large multicol container
 * makes Chrome lay out everything after it as a single full-width column in
 * paged media. Splitting the body into independent column-flow segments keeps
 * the two-column body after every wide figure/table.
 */
async function renderColumnFlows(paper, blocks, bilingual) {
  let html = ''
  let flow = ''
  const flush = () => {
    if (!flow) return
    html += `<div class="column-flow">${flow}</div>`
    flow = ''
  }
  for (const block of blocks) {
    const rendered = await renderBodyBlock(paper, block, bilingual)
    if (isWideBlock(block)) {
      flush()
      html += rendered
    } else {
      flow += rendered
    }
  }
  flush()
  return html
}

function frontMatter(paper, bilingual) {
  const title = paper.titleZh ?? inlineSource(paper.title)
  const titleSource = bilingual ? `<div class="bi-source title-source">${inlineSource(paper.title)}</div>` : ''
  const authors = paper.authors.map((author) => `<div class="author-line">${inlineSource(author)}</div>`).join('')
  const mastheadWide = paper.titleWide || paper.authorsWide
  const abstractSource = paper.abstract ? (bilingual ? `<div class="bi-source abstract-source">${inlineSource(paper.abstract)}</div>` : '') : ''
  const index = paper.indexTerms
    ? `<div class="index-terms wide"><span class="label">关键词——</span>${paper.indexTermsZh ?? inlineSource(paper.indexTerms)}${bilingual ? `<div class="bi-source">${inlineSource(paper.indexTerms)}</div>` : ''}</div>`
    : ''
  const meta = paper.meta.length
    ? paper.meta.map((line) => `<div class="front-meta">${inlineSource(line)}</div>`).join('')
    : ''
  return `<header class="masthead${mastheadWide ? ' wide' : ''}">
    <h1 class="paper-title">${title}</h1>${titleSource}
    <div class="authors">${authors}</div>
  </header>
  ${paper.abstract ? `<section class="abstract wide"><p class="abstract-body"><span class="abstract-label">摘要——</span>${paper.abstractZh ?? inlineSource(paper.abstract)}</p>${abstractSource}</section>` : ''}
  ${index}
  ${meta}`
}

function footnotes(paper) {
  if (!paper.footnotes.length) return ''
  const entries = paper.footnotes.map((line) => `<p class="footnote">${inlineSource(line)}</p>`).join('')
  return `<section class="footnotes wide"><h2 class="footnotes-title">脚注</h2>${entries}</section>`
}

function styles(paper) {
  const g = paper.geometry
  return `
@page { size: ${paper.pageSize[0]}pt ${paper.pageSize[1]}pt; margin: ${g.marginTop}pt ${g.marginRight}pt ${g.marginBottom}pt ${g.marginLeft}pt; }
* { box-sizing: border-box; }
html { background: #fff; }
body {
  margin: 0;
  color: #171717;
  background: #fff;
  font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", serif;
  font-size: ${paper.typography.bodySize}pt;
  line-height: ${paper.typography.leading};
  text-autospace: normal;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.paper { }
.column-flow { column-count: ${g.columns}; column-gap: ${g.gap}pt; column-fill: balance; }
.masthead { text-align: center; margin: 0 0 11pt; break-after: avoid; }
.paper-title { margin: 0 0 7pt; font-size: 17pt; line-height: 1.28; font-weight: 600; }
.author-line { font-size: ${paper.typography.bodySize}pt; line-height: 1.5; }
.authors { margin: 0 auto; max-width: 92%; }
.abstract { margin: 0 0 10pt; break-inside: avoid; }
.abstract-label { font-weight: 600; }
.abstract-body { margin: 0; text-align: justify; text-justify: auto; line-break: strict; text-autospace: normal; }
.index-terms { margin: 0 0 8pt; font-size: 9.5pt; line-height: 1.5; text-autospace: normal; }
.index-terms .label { font-weight: 600; }
.front-meta { margin: 0 0 6pt; font-size: 8pt; color: #555; overflow-wrap: anywhere; }
.body-paragraph { margin: 0 0 4.6pt; text-indent: 2em; text-align: justify; text-justify: auto; line-break: strict; text-autospace: normal; overflow-wrap: break-word; }
.body-paragraph.flagged { background: #fff6f0; }
.section-title { margin: 9pt 0 4pt; font-size: 11.2pt; line-height: 1.4; font-weight: 600; break-after: avoid; }
.section-title.level-2 { font-size: 10.6pt; margin-top: 7pt; }
.references-title { margin-top: 11pt; }
.references { margin: 0; }
.reference { margin: 0 0 2.2pt; padding-left: 1.35em; text-indent: -1.35em; font-size: 8pt; line-height: 1.4; text-align: left; overflow-wrap: anywhere; }
.figure { margin: 8pt 0 10pt; break-inside: avoid; }
.panels { display: grid; grid-template-columns: repeat(auto-fit, minmax(92pt, 1fr)); gap: 3pt 5pt; align-items: start; }
.figure.wide .panels { grid-template-columns: repeat(auto-fit, minmax(112pt, 1fr)); }
.panel { margin: 0; min-width: 0; }
.panel img { display: block; width: 100%; height: auto; }
.figure.wide:not(.multipanel) .panel img { width: auto; max-width: 100%; max-height: 550pt; margin: 0 auto; }
.panel-label { margin-top: 2pt; font-size: 7.4pt; line-height: 1.25; text-align: center; color: #555; }
.caption { margin-top: 4pt; font-size: 8pt; line-height: 1.42; text-align: left; text-justify: auto; text-autospace: normal; }
.table-block { margin: 8pt 0 10pt; break-inside: avoid; }
.table-caption { margin: 0 0 4pt; font-size: 8pt; line-height: 1.4; text-align: left; text-justify: auto; text-autospace: normal; }
.table-wrap { width: 100%; overflow: hidden; }
table { width: 100%; border-collapse: collapse; border-spacing: 0; font-family: "Noto Serif SC", "Times New Roman", serif; font-size: 7.1pt; line-height: 1.28; table-layout: auto; }
table td, table th { padding: 1.4pt 2.1pt; border: 0; vertical-align: middle; text-align: center; overflow-wrap: break-word; }
table tr:first-child td, table tr:first-child th { border-top: 1.1pt solid #171717; border-bottom: 0.55pt solid #171717; font-weight: 600; }
table tr:last-child td, table tr:last-child th { border-bottom: 1.1pt solid #171717; }
table .katex { font-size: 1em; }
.equation { display: flex; align-items: center; gap: 7pt; margin: 7pt 0; break-inside: avoid; }
.equation-body { flex: 1; min-width: 0; text-align: center; }
.equation-number { flex: 0 0 2.3em; text-align: right; font-size: 8.4pt; }
.code-block { margin: 8pt 0 10pt; padding: 6pt 7pt; background: #f5f3ee; break-inside: avoid; }
.code-caption { margin-bottom: 4pt; font-size: 8pt; font-weight: 600; }
.code-block pre { margin: 0; font-family: "SFMono-Regular", "Menlo", "Consolas", monospace; font-size: 7.1pt; line-height: 1.4; white-space: pre-wrap; overflow-wrap: anywhere; }
.cite { font-size: 0.9em; color: #444; }
.footnotes { margin-top: 12pt; column-span: all; font-size: 7.4pt; line-height: 1.4; color: #555; }
.footnotes-title { margin: 0 0 4pt; font-size: 8.4pt; font-weight: 600; color: #333; }
.footnote { margin: 0 0 2pt; }
.bi-source { font-family: "Noto Serif SC", "Times New Roman", serif; font-size: 7.7pt; line-height: 1.42; color: #666; margin: 1pt 0 5pt; text-indent: 0; text-align: left; }
.title-source { text-align: center; margin-top: -3pt; }
.heading-source { margin-top: -1pt; }
.caption-source { margin-top: 2pt; font-size: 7.4pt; }
.abstract-source { margin-top: 3pt; }
.bilingual .bi-source { display: block; }
`
}

async function embedFonts() {
  const noto400 = await dataUri(join(ROOT, 'node_modules/@fontsource/noto-serif-sc/files/noto-serif-sc-chinese-simplified-400-normal.woff2'), 'font/woff2')
  const noto600 = await dataUri(join(ROOT, 'node_modules/@fontsource/noto-serif-sc/files/noto-serif-sc-chinese-simplified-600-normal.woff2'), 'font/woff2')
  const katexPath = join(ROOT, 'node_modules/katex/dist/katex.min.css')
  let katexCss = await readFile(katexPath, 'utf8')
  const katexFontDir = join(ROOT, 'node_modules/katex/dist/fonts')
  const fonts = new Map()
  for (const match of katexCss.matchAll(/url\(fonts\/([^)]+)\)/g)) {
    if (!fonts.has(match[1])) {
      const mime = match[1].endsWith('.woff2') ? 'font/woff2' : match[1].endsWith('.woff') ? 'font/woff' : 'font/ttf'
      fonts.set(match[1], await dataUri(join(katexFontDir, match[1]), mime))
    }
  }
  katexCss = katexCss.replace(/url\(fonts\/([^)]+)\)/g, (_, file) => `url(${fonts.get(file)})`)
  return `
@font-face { font-family: "Noto Serif SC"; font-style: normal; font-weight: 400; font-display: block; src: url(${noto400}) format("woff2"); }
@font-face { font-family: "Noto Serif SC"; font-style: normal; font-weight: 600; font-display: block; src: url(${noto600}) format("woff2"); }
${katexCss}
`
}

export async function renderPaperHtml(paper, { bilingual = false } = {}) {
  const fonts = await embedFonts()
  const body = []
  body.push(frontMatter(paper, bilingual))
  body.push(await renderColumnFlows(paper, paper.body, bilingual))
  body.push(footnotes(paper))
  const title = paper.titleZh ? stripTags(paper.titleZh) : paper.title
  return `<!doctype html>
<html lang="zh-CN" class="${bilingual ? 'bilingual' : ''}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(title)}</title>
<style>${styles(paper)}${fonts}</style>
</head>
<body>
<main class="paper">
${body.join('\n')}
</main>
</body>
</html>
`
}
