import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { protectText } from './protect.mjs'
import { displayMathHtml, escapeText, renderMathInHtml, renderRich } from './rich.mjs'
import { replaceFirstRow, stripTags, tableHeaderTexts } from './tables.mjs'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** MinerU marks up inline math and citations; render them, escape the rest. */
function inline(source) {
  const parts = protectText(source)
  return renderRich(parts.text, parts.tokens)
}

function imageHref(src) {
  return `images/${basename(src)}`
}

/**
 * A translated block and the English it came from. `<details>` does the
 * toggling natively, so the block itself is the control and the page needs no
 * button, icon or hint. The source is revealed directly below the block.
 */
function sourceBlock(inner, sourceHtml, className = '') {
  const classes = ['block', className].filter(Boolean).join(' ')
  if (!sourceHtml) return `<div class="${classes}">${inner}</div>`
  return `<details class="${classes}"><summary>${inner}</summary><div class="source" lang="en">${sourceHtml}</div></details>`
}

function paragraphBlock(block) {
  const zh = block.zh ?? inline(block.source)
  const source = inline(block.source)
  return sourceBlock(`<span class="para">${zh}</span>`, source === zh ? '' : source, 'para-block')
}

function headingBlock(block) {
  const tag = block.level >= 2 ? 'h3' : 'h2'
  if (block.references) return `<h2 class="section-title references-title">参考文献</h2>`
  const zh = block.zh ?? inline(block.source)
  const source = inline(block.source)
  const heading = `<${tag} class="section-title level-${block.level}">${zh}</${tag}>`
  return sourceBlock(heading, source === zh ? '' : source, `heading-block level-${block.level}`)
}

function captionBlock(captionZh, caption) {
  const zh = captionZh ?? inline(caption)
  const source = inline(caption)
  return sourceBlock(`<span class="caption-text">${zh}</span>`, source === zh ? '' : source, 'caption-block')
}

/** Labels MinerU cut out of the figure: placed back under it at their own x. */
function labelStrip(block) {
  if (!block.labels?.length) return ''
  const size = block.labelSize ? ` style="font-size: ${block.labelSize}cqw"` : ''
  const items = block.labels
    .map((label) => `<span class="figure-label" style="left: ${label.x}%">${escapeText(label.text)}</span>`)
    .join('')
  return `<div class="figure-labels"${size}>${items}</div>`
}

function figureBlock(block) {
  const panels = block.panels.map((panel) => {
    const img = panel.src ? `<img src="${imageHref(panel.src)}" alt="">` : ''
    const label = panel.label ? `<div class="panel-label">${inline(panel.label)}</div>` : ''
    return `<figure class="panel">${img}${label}</figure>`
  }).join('')
  const media = ['figure-media', block.wide ? 'breakout' : ''].filter(Boolean).join(' ')
  const caption = block.caption
    ? `<figcaption>${captionBlock(block.captionZh, block.caption)}</figcaption>`
    : ''
  return `<figure class="figure${block.panels.length > 1 ? ' multipanel' : ''}">
<div class="${media}">
<div class="panels">${panels}</div>
${labelStrip(block)}
</div>
${caption}
</figure>`
}

function tableBlock(paper, block) {
  let html = renderMathInHtml(block.html)
  const replacements = new Map()
  for (const text of tableHeaderTexts(block.html)) {
    const translated = paper.tableHeaders?.get(text)
    if (translated) replacements.set(text, translated)
  }
  if (replacements.size) html = replaceFirstRow(html, replacements)
  html = renderMathInHtml(html)
  const caption = block.caption
    ? `<div class="table-caption">${captionBlock(block.captionZh, block.caption)}</div>`
    : ''
  const wrap = `table-wrap${block.wide ? ' breakout' : ''}`
  return `<div class="table-block">
${caption}
<div class="${wrap}">${html}</div>
</div>`
}

function codeBlock(block) {
  const caption = block.caption
    ? `<div class="code-caption">${captionBlock(block.captionZh, block.caption)}</div>`
    : ''
  return `<div class="code-block">${caption}<pre>${escapeText(block.source)}</pre></div>`
}

function referencesBlock(block) {
  const entries = block.entries.map((entry) => `<p class="reference">${inline(entry)}</p>`).join('\n')
  return `<section class="references">${entries}</section>`
}

function renderBlock(paper, block) {
  if (block.type === 'heading') return headingBlock(block)
  if (block.type === 'text') return paragraphBlock(block)
  if (block.type === 'figure') return figureBlock(block)
  if (block.type === 'table') return tableBlock(paper, block)
  if (block.type === 'equation') return displayMathHtml(block.latex, block.number)
  if (block.type === 'code') return codeBlock(block)
  if (block.type === 'references') return referencesBlock(block)
  return ''
}

function frontMatter(paper) {
  const titleZh = paper.titleZh ?? inline(paper.title)
  const title = sourceBlock(`<h1 class="paper-title">${titleZh}</h1>`, inline(paper.title) === titleZh ? '' : inline(paper.title), 'title-block')
  const authors = paper.authors.map((author) => `<div class="author-line">${inline(author)}</div>`).join('')
  const abstract = paper.abstract
    ? sourceBlock(
        `<span class="abstract-body"><span class="label">摘要——</span>${paper.abstractZh ?? inline(paper.abstract)}</span>`,
        paper.abstractZh ? inline(paper.abstract) : '',
        'abstract-block'
      )
    : ''
  const index = paper.indexTerms
    ? sourceBlock(
        `<span class="index-body"><span class="label">关键词——</span>${paper.indexTermsZh ?? inline(paper.indexTerms)}</span>`,
        paper.indexTermsZh ? inline(paper.indexTerms) : '',
        'index-block'
      )
    : ''
  const meta = paper.meta.map((line) => `<div class="front-meta">${escapeText(line)}</div>`).join('')
  return `<header class="front">
${title}
<div class="authors">${authors}</div>
${abstract}
${index}
${meta}
</header>`
}

function footnotes(paper) {
  if (!paper.footnotes.length) return ''
  const entries = paper.footnotes.map((line) => `<p class="footnote">${inline(line)}</p>`).join('')
  return `<section class="footnotes"><h2 class="footnotes-title">脚注</h2>${entries}</section>`
}

/**
 * A continuous reading page: one column, no pages and no columns to balance,
 * so the reading order of the parsed paper is the order on screen.
 *
 * Colours and type follow src/renderer/src/styles.css (纸 · 墨 · 朱): the page
 * is paper and ink, and the accent is only a focus ring.
 */
const STYLES = `
:root {
  color-scheme: light dark;

  --paper: #f3f0e8;
  --paper-raise: #fbf9f4;
  --ink: #1d211e;
  --ink-2: #454c46;
  --ink-3: #5f695e;
  --rule: #d9d2c2;
  --accent: #1d5e4d;
  /* A three-line table needs a rule the page can still show; it is ink thinned
     towards paper, so both schemes keep the same weight. */
  --rule-strong: color-mix(in srgb, var(--ink) 42%, var(--paper));

  /* A figure is a photographed sheet of paper: its white and its own labels
     stay as they were printed, in both schemes. */
  --figure-bg: #fff;
  --figure-ink: #1d211e;

  --read: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB',
    'Segoe UI', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans CJK SC',
    'Source Han Sans SC', system-ui, sans-serif;
  --mono: 'SF Mono', ui-monospace, 'JetBrains Mono', Menlo, Consolas, monospace;
  /* The face a figure's own labels are set in, used to put a cut-off label row
     back under the image. */
  --serif: 'Times New Roman', Times, 'Songti SC', 'Noto Serif SC', serif;

  --col: 40em;
  --pad: clamp(24px, 5vw, 56px);
  --fs-body: 17px;
  --leading: 1.8;
}

@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --paper: #1d1c19;
    --paper-raise: #272622;
    --ink: #e7e3d8;
    --ink-2: #bdb7aa;
    --ink-3: #969084;
    --rule: #3a3832;
    --accent: #7db8a1;
  }
}

*, *::before, *::after { box-sizing: border-box; }

html {
  background: var(--paper);
  -webkit-text-size-adjust: 100%;
  /* A wide figure is sized against the viewport; the page itself never scrolls
     sideways, while a wide table scrolls inside its own box. */
  overflow-x: clip;
}

body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--read);
  font-size: var(--fs-body);
  line-height: var(--leading);
  /* Left-aligned CJK keeps its natural spacing next to long Latin words such as
     Bi-3DQRNN; justifying a narrow column stretches the spaces instead. */
  text-align: start;
  text-autospace: normal;
  overflow-wrap: break-word;
  -webkit-font-smoothing: antialiased;
}

.page {
  max-width: calc(var(--col) + var(--pad) * 2);
  margin: 0 auto;
  padding: 3.4em var(--pad) 6em;
}

/* --- one block and its English source ------------------------------------ */

.block { margin: 0; }

.block > summary {
  display: block;
  cursor: pointer;
  list-style: none;
}

.block > summary::-webkit-details-marker { display: none; }
.block > summary::marker { content: ''; }

.block > summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
  border-radius: 3px;
}

.source {
  margin: 0.5em 0 0.9em;
  padding-inline-start: 0.9em;
  border-inline-start: 2px solid var(--rule);
  color: var(--ink-3);
  font-size: 0.86em;
  line-height: 1.62;
  overflow-wrap: break-word;
}

/* --- front matter -------------------------------------------------------- */

.front { margin: 0 0 2em; }
.paper-title { margin: 0; font-size: 1.72em; line-height: 1.32; font-weight: 600; }
.authors { margin-top: 0.9em; color: var(--ink-2); font-size: 0.94em; line-height: 1.6; }
.author-line + .author-line { margin-top: 0.15em; }
.abstract-block { margin-top: 1.9em; }
.abstract-body { display: block; }
.index-block { margin-top: 1.1em; }
.index-body { display: block; color: var(--ink-2); font-size: 0.94em; }
.front-meta { margin-top: 0.8em; color: var(--ink-3); font-size: 0.8em; overflow-wrap: anywhere; }
.label { color: var(--ink); font-weight: 600; }
.cite { color: var(--ink-2); }

/* --- body ---------------------------------------------------------------- */

.para-block { margin: 0 0 0.9em; }
.para { display: block; }

.heading-block { margin: 2.5em 0 0.85em; }
.heading-block.level-2 { margin-top: 1.9em; }
.section-title { margin: 0; font-size: 1.18em; line-height: 1.45; font-weight: 600; }
.section-title.level-2 { font-size: 1.06em; }

.references-title { margin: 2.6em 0 0.9em; }
.references { margin: 0; color: var(--ink-2); font-size: 0.82em; line-height: 1.65; }
.reference { margin: 0 0 0.55em; padding-inline-start: 1.6em; text-indent: -1.6em; overflow-wrap: anywhere; }

/* --- figures ------------------------------------------------------------- */

.figure { margin: 1.9em 0; }

/* The strip of labels belongs to the image, so it shares the image's box. */
.figure-media { position: relative; container-type: inline-size; }

/* One line tall, flush with the image, on the figure's own paper: the strip and
   the image read as one card, and the image's rounded corners land on white. */
.figure-labels {
  position: relative;
  height: 1.2em;
  background: var(--figure-bg);
  border-radius: 0 0 4px 4px;
  color: var(--figure-ink);
  font-family: var(--serif);
  /* The label row's line box as a share of the figure width; the strip carries
     its figure's measured size inline and so scales with the image. */
  font-size: 3cqw;
  line-height: 1.2;
}

.figure-label { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }

.panels {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 0.8em 0.9em;
  align-items: start;
}

.figure.wide .panels { grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); }
.figure:not(.multipanel) .panels { grid-template-columns: minmax(0, 1fr); }

.panel { margin: 0; min-width: 0; max-width: 100%; }
.panel img { display: block; max-width: 100%; height: auto; margin: 0 auto; border-radius: 4px; }
.figure.multipanel .panel img { width: 100%; }
.panel-label { margin-top: 0.3em; color: var(--ink-3); font-size: 0.78em; line-height: 1.4; text-align: center; }

.figure figcaption { margin-top: 0.75em; }
.caption-text { display: block; color: var(--ink-2); font-size: 0.88em; line-height: 1.6; }
.caption-block .source { font-size: 0.84em; }

/* A figure or table whose source spans both columns may use the room beside
   the text column, up to 960px, and stays centred on it. */
.breakout {
  width: min(calc(100vw - var(--pad) * 2), 960px);
  margin-inline: calc(50% - min(calc(100vw - var(--pad) * 2), 960px) / 2);
}

/* --- tables -------------------------------------------------------------- */

.table-block { margin: 1.9em 0; }
.table-caption { margin: 0 0 0.6em; }
.table-wrap { overflow-x: auto; overscroll-behavior-x: contain; }

table {
  width: max-content;
  min-width: 100%;
  border-collapse: collapse;
  font-size: 0.85em;
  line-height: 1.5;
}

table th, table td {
  padding: 0.4em 0.7em;
  font-weight: 400;
  text-align: center;
  vertical-align: middle;
  overflow-wrap: break-word;
}

table tr:first-child > th,
table tr:first-child > td {
  border-top: 1.5px solid var(--rule-strong);
  border-bottom: 1px solid var(--rule-strong);
  font-weight: 600;
}

table tr:last-child > th,
table tr:last-child > td { border-bottom: 1.5px solid var(--rule-strong); }

table .katex { font-size: 1em; }

/* --- display math -------------------------------------------------------- */

.equation {
  display: flex;
  align-items: center;
  gap: 0.55em;
  margin: 1.5em 0;
}

.equation-body {
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  text-align: center;
}

.equation-body .katex-display { margin: 0; }

.equation-number {
  flex: 0 0 auto;
  color: var(--ink-2);
  font-size: 0.9em;
  font-variant-numeric: tabular-nums;
}

/* --- code ---------------------------------------------------------------- */

.code-block { margin: 1.7em 0; }
.code-caption { margin-bottom: 0.6em; }
.code-block pre {
  margin: 0;
  padding: 0.95em 1.1em;
  background: var(--paper-raise);
  border-radius: 6px;
  font-family: var(--mono);
  font-size: 0.8em;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* --- back matter --------------------------------------------------------- */

.footnotes {
  margin-top: 3em;
  padding-top: 1.3em;
  border-top: 1px solid var(--rule);
  color: var(--ink-3);
  font-size: 0.82em;
  line-height: 1.6;
}

.footnotes-title { margin: 0 0 0.7em; color: var(--ink-2); font-size: 1em; font-weight: 600; }
.footnote { margin: 0 0 0.35em; }

`

// Selecting a passage must not open the block under the cursor.
const SCRIPT = `
addEventListener('click', (event) => {
  const summary = event.target instanceof Element ? event.target.closest('summary') : null;
  if (!summary) return;
  const selection = getSelection();
  if (selection && !selection.isCollapsed) event.preventDefault();
});
`

export function readingPageHtml(paper) {
  const body = paper.body.map((block) => renderBlock(paper, block)).filter(Boolean).join('\n')
  const title = stripTags(paper.titleZh ?? paper.title) || paper.title
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(title)}</title>
<link rel="stylesheet" href="katex/katex.min.css">
<style>${STYLES}</style>
</head>
<body>
<main class="page">
${frontMatter(paper)}
<article class="body">
${body}
</article>
${footnotes(paper)}
</main>
<script>${SCRIPT}</script>
</body>
</html>
`
}

/** Every image a page refers to, copied next to the page under images/. */
async function copyImages(paper, outDir) {
  const sources = new Set()
  for (const block of paper.body) {
    if (block.type !== 'figure') continue
    for (const panel of block.panels) {
      if (panel.src) sources.add(panel.src)
    }
  }
  await mkdir(join(outDir, 'images'), { recursive: true })
  for (const source of sources) {
    await copyFile(join(paper.dataDir, source), join(outDir, 'images', basename(source)))
  }
  return sources.size
}

/**
 * KaTeX ships its faces as woff2, woff and ttf in one src list. Every target
 * (Chrome, Electron) reads woff2, so only those files are copied next to the
 * stylesheet that links them.
 */
async function copyKatex(outDir) {
  const dist = join(ROOT, 'node_modules/katex/dist')
  const katexDir = join(outDir, 'katex')
  await mkdir(join(katexDir, 'fonts'), { recursive: true })
  const css = await readFile(join(dist, 'katex.min.css'), 'utf8')
  await writeFile(join(katexDir, 'katex.min.css'), css)
  const fonts = new Set()
  for (const match of css.matchAll(/url\(['"]?fonts\/([^)'"]+\.woff2)['"]?\)/g)) fonts.add(match[1])
  for (const font of fonts) {
    await copyFile(join(dist, 'fonts', font), join(katexDir, 'fonts', font))
  }
  return fonts.size
}

/** Write index.html plus the images and the KaTeX stylesheet it links. */
export async function writeReadingPage(paper, outDir) {
  await mkdir(outDir, { recursive: true })
  const images = await copyImages(paper, outDir)
  const fonts = await copyKatex(outDir)
  const indexPath = join(outDir, 'index.html')
  await writeFile(indexPath, readingPageHtml(paper))
  return { indexPath, images, fonts }
}
