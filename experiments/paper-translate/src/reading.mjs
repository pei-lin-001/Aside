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
 * A translated block and the English it came from. The block itself is the
 * control — no button, icon or hint — and the source is clipped to nothing
 * until the block is opened, so the page keeps its reading rhythm.
 */
function blockHtml(inner, sourceHtml, className = '') {
  const classes = ['block', className].filter(Boolean).join(' ')
  if (!sourceHtml) return `<div class="${classes}">${inner}</div>`
  return `<div class="${classes}" tabindex="0" role="button" aria-expanded="false">${inner}<div class="source-wrap" aria-hidden="true"><div class="source" lang="en"><div class="source-text">${sourceHtml}</div></div></div></div>`
}

function paragraphBlock(block) {
  const zh = block.zh ?? inline(block.source)
  const source = inline(block.source)
  return blockHtml(`<span class="para">${zh}</span>`, source === zh ? '' : source, 'para-block')
}

/** I. or A.: hung in the margin on a wide screen, inline on a narrow one. */
const HEADING_NUMBER = /^((?:[IVXLCDM]+\.)|(?:[A-Z]\.)|(?:\d+[.)])|(?:[a-z]\)))\s+/

function headingText(zh) {
  const match = zh.match(HEADING_NUMBER)
  if (!match) return zh
  return `<span class="heading-number">${match[1]}</span><span class="heading-text">${zh.slice(match[0].length)}</span>`
}

function headingBlock(block) {
  if (block.references) {
    return '<div class="heading-block references-heading"><h2 class="section-title references-title">参考文献</h2></div>'
  }
  const tag = block.level >= 2 ? 'h3' : 'h2'
  const zh = block.zh ?? inline(block.source)
  const source = inline(block.source)
  const heading = `<${tag} class="section-title level-${block.level}">${headingText(zh)}</${tag}>`
  return blockHtml(heading, source === zh ? '' : source, `heading-block level-${block.level}`)
}

/** 图 N. / 表 N.: the one part of a caption that stays in ink. */
const CAPTION_LABEL = /^((?:图|表)\s*[A-Za-z0-9IVXLCDM]+[.:]?)\s*/

function captionText(zh) {
  const match = zh.match(CAPTION_LABEL)
  if (!match) return `<span class="caption-text">${zh}</span>`
  const body = zh.slice(match[0].length)
  const label = `<span class="caption-label">${match[1]}</span>`
  return body ? `${label} <span class="caption-text">${body}</span>` : label
}

function captionBlock(captionZh, caption) {
  const zh = captionZh ?? inline(caption)
  const source = inline(caption)
  return blockHtml(captionText(zh), source === zh ? '' : source, 'caption-block')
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
  const entries = block.entries.map((entry) => `<p class="reference" lang="en">${inline(entry)}</p>`).join('\n')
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
  const title = blockHtml(`<h1 class="paper-title">${titleZh}</h1>`, inline(paper.title) === titleZh ? '' : inline(paper.title), 'title-block')
  const authors = paper.authors.map((author) => `<div class="author-line">${inline(author)}</div>`).join('')
  const abstract = paper.abstract
    ? blockHtml(
        `<span class="abstract-body"><span class="label">摘要——</span>${paper.abstractZh ?? inline(paper.abstract)}</span>`,
        paper.abstractZh ? inline(paper.abstract) : '',
        'abstract-block'
      )
    : ''
  const index = paper.indexTerms
    ? blockHtml(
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
  const entries = paper.footnotes.map((line) => `<p class="footnote" lang="en">${inline(line)}</p>`).join('')
  return `<section class="footnotes"><h2 class="footnotes-title">脚注</h2>${entries}</section>`
}

/**
 * A continuous reading page: one column, no pages and no columns to balance,
 * so the reading order of the parsed paper is the order on screen.
 *
 * The translation is serif; the apparatus — authors, captions, tables,
 * references, numbers — is sans, so the two read apart at a glance. The one
 * flourish is the source reveal: the English folds out under an accent rule.
 * Every colour is a token in :root; nothing below it names a colour.
 */
const STYLES = `
:root {
  color-scheme: light dark;

  --paper: #ffffff;
  --ink: #1b1f24;
  --ink-2: #5f6670;
  --rule: #e3e5e8;
  --accent: #1d5e4d;

  /* A figure is a photographed sheet of paper: its white and its own labels
     stay as printed, in both schemes. */
  --figure-bg: #ffffff;
  --figure-ink: #1b1f24;

  --serif: 'Charter', 'Iowan Old Style', 'Source Serif 4', Georgia, 'Songti SC',
    'Source Han Serif SC', 'Noto Serif CJK SC', serif;
  --sans: -apple-system, 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC',
    system-ui, sans-serif;
  --mono: ui-monospace, 'SF Mono', Menlo, monospace;

  --col: 36em;
  --pad: clamp(20px, 5vw, 56px);
  --fs-body: 17px;
}

@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --paper: #16181b;
    --ink: #e6e8ea;
    --ink-2: #9aa1a9;
    --rule: #2c3036;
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
  font-family: var(--serif);
  font-size: var(--fs-body);
  line-height: 1.85;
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

/* --- one block and its English ------------------------------------------- */

.block { position: relative; margin: 0; }
.block[tabindex] { cursor: pointer; }
.block[tabindex]:focus { outline: none; }

/* Asking for the English is the only thing the page highlights: a thin bar in
   the gutter, faint on hover, solid while the block is open or focused. */
.block[tabindex]::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -14px;
  width: 2px;
  border-radius: 1px;
  background: var(--accent);
  opacity: 0;
  transition: opacity 120ms ease;
}

.block[tabindex]:hover::before { opacity: 0.4; }
.block[tabindex]:focus-visible::before,
.block[tabindex][aria-expanded='true']::before { opacity: 1; }

.source-wrap {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows 160ms ease, opacity 160ms ease;
}

.block[aria-expanded='true'] .source-wrap { grid-template-rows: 1fr; opacity: 1; }

/* The grid item is the clipping box; it takes no padding of its own, or a
   closed block would still show that padding below the translation. */
.source { min-height: 0; overflow: hidden; }

.source-text {
  margin: 0;
  padding: 0.5em 0 0.9em;
  color: var(--ink-2);
  font-family: var(--serif);
  font-size: 15px;
  line-height: 1.65;
  hyphens: auto;
  overflow-wrap: break-word;
}

@media (prefers-reduced-motion: reduce) {
  .source-wrap { transition: none; }
}

/* --- front matter -------------------------------------------------------- */

.front { margin: 0; }
.paper-title { margin: 0; font-size: 30px; line-height: 1.35; font-weight: 600; text-wrap: balance; }

/* Authors are apparatus: sans and quiet, then a rule that separates the head
   of the paper from its abstract. */
.authors {
  margin: 1.1em 0 1.6em;
  padding-bottom: 1.6em;
  border-bottom: 1px solid var(--rule);
  color: var(--ink-2);
  font-family: var(--sans);
  font-size: 14.5px;
  line-height: 1.6;
}
.author-line + .author-line { margin-top: 0.15em; }

.abstract-block { margin-top: 0; }
.abstract-body { display: block; font-size: 15.5px; line-height: 1.8; }
.index-block { margin-top: 0.9em; }
.index-body { display: block; font-size: 15.5px; line-height: 1.8; }
.label { color: var(--ink); font-weight: 600; }
.cite { color: var(--accent); text-decoration: none; }
.front-meta {
  margin-top: 1.1em;
  color: var(--ink-2);
  font-family: var(--sans);
  font-size: 12.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

/* --- body ---------------------------------------------------------------- */

.para-block { margin: 0 0 0.9em; }
.para { display: block; }

.heading-block { margin: 2.6em 0 0.8em; }
.heading-block.level-2 { margin-top: 1.8em; }
.section-title { margin: 0; font-size: 21px; line-height: 1.5; font-weight: 600; }
.section-title.level-2 { font-size: 17.5px; line-height: 1.55; }
.heading-number { margin-right: 0.35em; color: var(--ink-2); }

/* On a wide screen the numbers hang in the margin, so the heading text lines
   up with the body text under it. */
@media (min-width: 1100px) {
  .heading-number {
    position: absolute;
    top: 0;
    right: calc(100% + 0.6em);
    margin: 0;
  }
}

.references-title { margin: 0; }
.references {
  margin: 0;
  color: var(--ink-2);
  font-family: var(--sans);
  font-size: 14px;
  line-height: 1.6;
}
.reference {
  margin: 0 0 0.45em;
  padding-inline-start: 1.9em;
  text-indent: -1.9em;
  overflow-wrap: anywhere;
}

/* --- figures ------------------------------------------------------------- */

.figure { margin: 2em 0; }

/* The image sits on its own paper: invisible on a white page, a white card in
   the dark scheme, where an image on the night would look pasted on. */
.figure-media {
  position: relative;
  container-type: inline-size;
  background: var(--figure-bg);
}

/* One line tall, flush with the image: the strip of cut-off labels and the
   image read as one sheet, and the image's rounded corners land on white. */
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
.panel-label {
  margin-top: 0.3em;
  color: var(--ink-2);
  font-family: var(--sans);
  font-size: 12.5px;
  line-height: 1.45;
  text-align: center;
}

.figure figcaption { margin-top: 0.8em; }

.caption-block {
  color: var(--ink-2);
  font-family: var(--sans);
  font-size: 14px;
  line-height: 1.65;
}
.caption-label { color: var(--ink); font-weight: 600; }

/* A figure or table whose source spans both columns may use the room beside
   the text column, up to 760px, and stays centred on it. */
.breakout {
  width: min(calc(100vw - var(--pad) * 2), 760px);
  margin-inline: calc(50% - min(calc(100vw - var(--pad) * 2), 760px) / 2);
}

/* A white card in the dark scheme: padding keeps the image off the card's edge
   and the rounded corner belongs to the paper, not to the photograph. */
@media (prefers-color-scheme: dark) {
  .figure-media { padding: 12px; border-radius: 6px; }
}

/* --- math ---------------------------------------------------------------- */

/* KaTeX sets its own 1.21em, which reads as a jump beside 17px text: inline
   maths stays a whisker above the text it sits in, a display equation still
   reads as display, and table maths keeps the table's own size. */
.katex { font-size: 1.05em; }
.katex-display .katex { font-size: 1.1em; }
table .katex { font-size: 1em; }

/* --- tables -------------------------------------------------------------- */

.table-block { margin: 2em 0; }
.table-caption { margin: 0 0 0.7em; }
.table-wrap { overflow-x: auto; overscroll-behavior-x: contain; }

table {
  width: max-content;
  min-width: 100%;
  border-collapse: collapse;
  font-family: var(--sans);
  font-size: 13.5px;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
}

table th, table td {
  padding: 6px 10px;
  font-weight: 400;
  text-align: center;
  vertical-align: middle;
  overflow-wrap: break-word;
}

table tr:first-child > th,
table tr:first-child > td {
  border-top: 1.5px solid var(--ink);
  border-bottom: 0.75px solid var(--ink);
  font-weight: 600;
}

table tr:last-child > th,
table tr:last-child > td { border-bottom: 1.5px solid var(--ink); }

/* --- display math -------------------------------------------------------- */

.equation {
  display: flex;
  align-items: center;
  gap: 0.75em;
  margin: 1.6em 0;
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
  font-family: var(--sans);
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
}

/* --- code ---------------------------------------------------------------- */

.code-block { margin: 2em 0; }
.code-caption { margin-bottom: 0.7em; }
.code-block pre {
  margin: 0;
  padding: 0 0 0 14px;
  border-left: 2px solid var(--rule);
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* --- back matter --------------------------------------------------------- */

.footnotes {
  margin-top: 3em;
  padding-top: 1.4em;
  border-top: 1px solid var(--rule);
  color: var(--ink-2);
  font-family: var(--sans);
  font-size: 13.5px;
  line-height: 1.6;
}
.footnotes-title { margin: 0 0 0.7em; color: var(--ink); font-size: 1em; font-weight: 600; }
.footnote { margin: 0 0 0.35em; }

/* --- narrow screens ------------------------------------------------------ */

@media (max-width: 600px) {
  body { font-size: 16px; line-height: 1.8; }
  .paper-title { font-size: 24px; }
  .section-title { font-size: 19px; }
  .section-title.level-2 { font-size: 16.5px; }
  .block[tabindex]::before { left: -10px; }
  /* The column already is the viewport here; nothing needs to break out. */
  .breakout { width: auto; margin-inline: 0; }
}
`

// The whole block is the control: click, Enter or Space opens the English
// under it, and a selection being made never counts as a click on the block.
const SCRIPT = `
const setOpen = (block, open) => {
  block.setAttribute('aria-expanded', String(open));
  const source = block.querySelector('.source-wrap');
  if (source) source.setAttribute('aria-hidden', String(!open));
};
const control = (node) => (node instanceof Element ? node.closest('.block[tabindex]') : null);
addEventListener('click', (event) => {
  const block = control(event.target);
  if (!block) return;
  const selection = getSelection();
  if (selection && !selection.isCollapsed) return;
  setOpen(block, block.getAttribute('aria-expanded') !== 'true');
});
addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const block = control(event.target);
  if (!block) return;
  event.preventDefault();
  setOpen(block, block.getAttribute('aria-expanded') !== 'true');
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
