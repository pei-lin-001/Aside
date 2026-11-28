#!/usr/bin/env node
/**
 * Contact sheet for the icon set.
 *
 *   node scripts/icon-sheet.mjs [--out-dir DIR]
 *
 * Writes two self-contained HTML sheets (no network: the one font is
 * embedded), then screenshots each with headless Chrome at 2x and 1x. The main
 * sheet is the review surface for round 1: every icon at 14/16/20 on both paper
 * tones, a 13px Inter line to judge optical weight, the signature marks in
 * vermilion, and a 32px row where the pen itself can be inspected. The second
 * sheet shows only the eight signature icons at 14/16/20/32, with anonymous
 * 14 and 16 strips, so they can be judged without their labels.
 *
 * The default output directory is /tmp/icon-sheet; this sandbox cannot write
 * the job's tmp folder. Pass --out-dir to put the PNGs elsewhere.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ICONS, ICON_NAMES } from '../src/renderer/src/icons/icons.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const args = process.argv.slice(2)
const outFlag = args.indexOf('--out-dir')
const outDir =
  outFlag >= 0 && args[outFlag + 1]
    ? resolve(args[outFlag + 1])
    : '/tmp/icon-sheet'
const htmlPath = join(here, 'icons-sheet.html')

const css = readFileSync(join(root, 'src/renderer/src/styles.css'), 'utf8')

/** The declarations of one top-level block, matched by its opening selector. */
function block(selector) {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`styles.css has no ${selector} block`)
  const open = css.indexOf('{', start)
  let depth = 0
  for (let at = open; at < css.length; at++) {
    if (css[at] === '{') depth++
    else if (css[at] === '}' && --depth === 0) return css.slice(open + 1, at)
  }
  throw new Error(`${selector} is not closed`)
}

function token(source, name) {
  const hit = source.match(new RegExp(`--${name}:\\s*([^;]+);`))
  if (!hit) throw new Error(`missing --${name}`)
  return hit[1].trim()
}

const light = block(':root')
const dark = block(":root[data-theme='dark']")
const palette = {
  lightPaper: token(light, 'paper'),
  darkPaper: token(dark, 'paper'),
  lightInk: token(light, 'ink'),
  darkInk: token(dark, 'ink'),
  lightInk3: token(light, 'ink-3'),
  darkInk3: token(dark, 'ink-3'),
  lightAside: token(light, 'aside-ink'),
  darkAside: token(dark, 'aside-ink')
}

/** Inter is embedded so the 13px comparison is the same face the UI uses. */
const fontFile = join(
  root,
  'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'
)
const font = existsSync(fontFile)
  ? `data:font/woff2;base64,${readFileSync(fontFile).toString('base64')}`
  : ''

const svg = (name, px) =>
  `<svg width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
  `stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`

const cell = (name) => `
  <figure class="cell">
    <figcaption>${name}</figcaption>
    <div class="sizes">${[14, 16, 20].map((px) => `<span class="slot" title="${px}px">${svg(name, px)}</span>`).join('')}</div>
  </figure>`

const grid = () => `<div class="grid">${ICON_NAMES.map(cell).join('')}</div>`

const textRow = () => `
  <div class="text-row">
    ${ICON_NAMES.map((name) => `<span class="text-item">${svg(name, 16)}<span>${name}</span></span>`).join('')}
  </div>`

const SIGNATURE = ['fork', 'branch-tree', 'inherit', 'note', 'process', 'think', 'move-main', 'quote']
const COMPARE = ['fork', 'move-main', 'inherit', 'note', 'export', 'file', 'edit']
const signatureRow = (aside) => `
  <div class="signature-row">
    ${SIGNATURE.map(
      (name) =>
        `<span class="sig" style="color:${aside}">${svg(name, 20)}${svg(name, 16)}<em>${name}</em></span>`
    ).join('')}
  </div>`

const shapeRow = () => `<div class="shape-grid">${ICON_NAMES.map((name) => `<span class="shape">${svg(name, 32)}<em>${name}</em></span>`).join('')}</div>`

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>旁问 · 图标一览</title>
<style>
${font ? `@font-face { font-family: Inter; src: url(${font}) format('woff2'); font-weight: 100 900; font-display: block; }` : ''}
:root {
  --ui: Inter, "PingFang SC", "Noto Sans SC", sans-serif;
  --mono: "SF Mono", "JetBrains Mono", Menlo, monospace;
  --light-paper: ${palette.lightPaper};
  --dark-paper: ${palette.darkPaper};
  --light-ink: ${palette.lightInk};
  --dark-ink: ${palette.darkInk};
  --light-ink-3: ${palette.lightInk3};
  --dark-ink-3: ${palette.darkInk3};
  --light-aside: ${palette.lightAside};
  --dark-aside: ${palette.darkAside};
}
* { box-sizing: border-box; }
html, body { margin: 0; }
body { width: 1280px; background: var(--light-paper); font-family: var(--ui); }
header.sheet-head { padding: 26px 34px 20px; background: var(--light-paper); color: var(--light-ink); }
header.sheet-head h1 { margin: 0; font-size: 22px; font-weight: 600; letter-spacing: .01em; }
header.sheet-head p { margin: 6px 0 0; font-size: 12px; color: var(--light-ink-3); }
header.sheet-head code { font-family: var(--mono); font-size: 11px; }
section.theme { padding: 22px 34px 30px; }
section.light { background: var(--light-paper); color: var(--light-ink); }
section.dark { background: var(--dark-paper); color: var(--dark-ink); }
.theme-label { display: flex; align-items: baseline; gap: 10px; margin: 0 0 14px; font-size: 12px; font-weight: 500; letter-spacing: .08em; text-transform: uppercase; }
.theme-label span { font-size: 10px; font-weight: 400; letter-spacing: .04em; text-transform: none; opacity: .55; font-family: var(--mono); }
.grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px 10px; }
.cell { margin: 0; padding: 8px 6px 9px; border-radius: 6px; }
.cell figcaption { font-family: var(--mono); font-size: 9.5px; line-height: 1; opacity: .58; margin-bottom: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sizes { display: flex; align-items: center; gap: 15px; height: 20px; }
.slot { display: inline-flex; align-items: center; justify-content: center; }
.slot svg { display: block; }
.light .cell:nth-child(odd), .dark .cell:nth-child(odd) { background: color-mix(in srgb, currentColor 3.5%, transparent); }
.text-row { display: flex; flex-wrap: wrap; gap: 8px 22px; padding: 16px 0 4px; border-top: 1px solid color-mix(in srgb, currentColor 9%, transparent); margin-top: 18px; }
.text-item { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; line-height: 16px; font-weight: 400; }
.text-item svg { flex: none; }
.text-note { margin: 12px 0 0; font-size: 10px; opacity: .5; font-family: var(--mono); }
.signature-row { display: flex; flex-wrap: wrap; gap: 22px; padding: 14px 0 2px; border-top: 1px solid color-mix(in srgb, currentColor 9%, transparent); margin-top: 16px; }
.sig { display: inline-flex; align-items: center; gap: 9px; }
.sig em { font-style: normal; font-family: var(--mono); font-size: 9.5px; opacity: .7; }
section.shapes { padding: 22px 34px 34px; background: var(--light-paper); color: var(--light-ink); border-top: 1px solid color-mix(in srgb, currentColor 9%, transparent); }
.shape-grid { display: grid; grid-template-columns: repeat(8, 1fr); gap: 10px 8px; }
.shape { display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 10px 4px 8px; border-radius: 6px; background: color-mix(in srgb, currentColor 3.5%, transparent); }
.shape em { font-style: normal; font-family: var(--mono); font-size: 9px; opacity: .5; }
</style>
</head>
<body>
<header class="sheet-head">
  <h1>旁问 · 图标</h1>
  <p>24 grid · <code>stroke 1.6</code> · round caps and joins · 14 / 16 / 20 · currentColor</p>
</header>

<section class="theme light">
  <h2 class="theme-label">纸 <span>${palette.lightPaper}</span></h2>
  ${grid()}
  <div class="text-row">${textRow()}</div>
  <p class="text-note">16px icons beside 13px / 400 Inter</p>
  <h2 class="theme-label" style="margin-top:22px">签名图标 · 朱 <span>${palette.lightAside}</span></h2>
  ${signatureRow(palette.lightAside)}
</section>

<section class="theme dark">
  <h2 class="theme-label">夜纸 <span>${palette.darkPaper}</span></h2>
  ${grid()}
  <div class="text-row">${textRow()}</div>
  <p class="text-note">16px icons beside 13px / 400 Inter</p>
  <h2 class="theme-label" style="margin-top:22px">签名图标 · 朱 <span>${palette.darkAside}</span></h2>
  ${signatureRow(palette.darkAside)}
</section>

<section class="shapes">
  <h2 class="theme-label">32 px · 看笔 <span>shape check</span></h2>
  ${shapeRow()}
</section>
</body>
</html>`


const signatureHtmlPath = join(here, 'icons-signature.html')
const signatureHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>旁问 · 签名图标</title>
<style>
${font ? `@font-face { font-family: Inter; src: url(${font}) format('woff2'); font-weight: 100 900; font-display: block; }` : ''}
:root {
  --ui: Inter, "PingFang SC", "Noto Sans SC", sans-serif;
  --mono: "SF Mono", "JetBrains Mono", Menlo, monospace;
  --light-paper: ${palette.lightPaper};
  --dark-paper: ${palette.darkPaper};
  --light-ink: ${palette.lightInk};
  --dark-ink: ${palette.darkInk};
  --light-ink-3: ${palette.lightInk3};
  --dark-ink-3: ${palette.darkInk3};
}
* { box-sizing: border-box; }
html, body { margin: 0; }
body { width: 1280px; background: var(--dark-paper); font-family: var(--ui); }
header.sheet-head { padding: 26px 34px 20px; background: var(--light-paper); color: var(--light-ink); }
header.sheet-head h1 { margin: 0; font-size: 22px; font-weight: 600; }
header.sheet-head p { margin: 6px 0 0; font-size: 12px; color: var(--light-ink-3); }
section.theme { padding: 22px 34px 30px; }
section.light { background: var(--light-paper); color: var(--light-ink); }
section.dark { background: var(--dark-paper); color: var(--dark-ink); }
.theme-label { display: flex; align-items: baseline; gap: 10px; margin: 0 0 16px; font-size: 12px; font-weight: 500; letter-spacing: .08em; text-transform: uppercase; }
.theme-label span { font-size: 10px; font-weight: 400; letter-spacing: .04em; text-transform: none; opacity: .55; font-family: var(--mono); }
.blind { display: flex; align-items: center; gap: 34px; padding: 8px 0 14px; border-bottom: 1px solid color-mix(in srgb, currentColor 9%, transparent); }
.blind > span { width: 40px; font-family: var(--mono); font-size: 10px; opacity: .5; }
.blind svg { display: block; }
.table { margin-top: 10px; }
.sig-row { display: grid; grid-template-columns: 150px repeat(4, 76px) 1fr; align-items: center; min-height: 48px; padding: 4px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 7%, transparent); }
.sig-row:last-child { border-bottom: 0; }
.sig-row.head { min-height: 22px; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
.sig-row.head span { font-family: var(--mono); font-size: 9px; opacity: .5; }
.sig-name { font-family: var(--mono); font-size: 11px; opacity: .8; }
.sig-cell { display: flex; align-items: center; }
.sig-cell svg { display: block; }
.compare { display: flex; flex-wrap: wrap; gap: 10px 20px; padding: 8px 0 14px; border-bottom: 1px solid color-mix(in srgb, currentColor 9%, transparent); }
.compare-item { display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 104px; }
.compare-item em { font-style: normal; font-family: var(--mono); font-size: 9px; opacity: .55; }
.compare-pair { display: flex; align-items: center; gap: 15px; height: 20px; }
.compare-pair svg { display: block; }
</style>
</head>
<body>
<header class="sheet-head">
  <h1>旁问 · 签名图标</h1>
  <p>fork · branch-tree · inherit · note · process · think · move-main · quote · 14 / 16 / 20 / 32</p>
</header>
${['light', 'dark']
  .map(
    (theme) => `<section class="theme ${theme}">
  <h2 class="theme-label">${theme === 'light' ? '纸' : '夜纸'} <span>${theme === 'light' ? palette.lightPaper : palette.darkPaper}</span></h2>
  <div class="blind"><span>14</span>${SIGNATURE.map((name) => svg(name, 14)).join('')}</div>
  <div class="blind"><span>16</span>${SIGNATURE.map((name) => svg(name, 16)).join('')}</div>
  <h2 class="theme-label" style="margin-top:18px;margin-bottom:4px">对照 · 14 / 16 <span>fork · move-main · inherit · note · export · file · edit</span></h2>
  <div class="compare">${COMPARE.map((name) => `<span class="compare-item"><span class="compare-pair">${svg(name, 14)}${svg(name, 16)}</span><em>${name}</em></span>`).join('')}</div>
  <div class="table">
    <div class="sig-row head"><span>name</span><span>14</span><span>16</span><span>20</span><span>32</span><span></span></div>
    ${SIGNATURE.map(
      (name) =>
        `<div class="sig-row"><span class="sig-name">${name}</span>${[14, 16, 20, 32]
          .map((px) => `<span class="sig-cell">${svg(name, px)}</span>`)
          .join('')}<span></span></div>`
    ).join('')}
  </div>
</section>`
  )
  .join('\n')}
</body>
</html>`

writeFileSync(signatureHtmlPath, signatureHtml)
console.log(`wrote ${signatureHtmlPath} (${SIGNATURE.length} signature icons)`)

mkdirSync(outDir, { recursive: true })
writeFileSync(htmlPath, html)
console.log(`wrote ${htmlPath} (${ICON_NAMES.length} icons)`)

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const shots = [
  { html: htmlPath, scale: 2, path: join(outDir, 'icons-sheet@2x.png'), height: 2240 },
  { html: htmlPath, scale: 1, path: join(outDir, 'icons-sheet@1x.png'), height: 2240 },
  { html: signatureHtmlPath, scale: 2, path: join(outDir, 'icons-signature@2x.png'), height: 1500 },
  { html: signatureHtmlPath, scale: 1, path: join(outDir, 'icons-signature@1x.png'), height: 1500 }
]

for (const shot of shots) {
  execFileSync(
    chrome,
    [
      '--headless',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      '--run-all-compositor-stages-before-draw',
      '--virtual-time-budget=4000',
      `--user-data-dir=/tmp/pi-icon-sheet-${shot.scale}-${shot.html === signatureHtmlPath ? 'sig' : 'all'}`,
      `--force-device-scale-factor=${shot.scale}`,
      `--window-size=1280,${shot.height}`,
      `--screenshot=${shot.path}`,
      `file://${shot.html}`
    ],
    { stdio: 'inherit' }
  )
  console.log(`wrote ${shot.path}`)
}
