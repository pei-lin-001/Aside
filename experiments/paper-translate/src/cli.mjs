import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parsePaper } from './parse.mjs'
import {
  cacheModelId,
  createMockTranslator,
  createOpenAITranslator,
  loadCachedPaper,
  translatePaper
} from './translate.mjs'
import { renderPaperHtml } from './render.mjs'
import { writeReadingPage } from './reading.mjs'
import { printPdf } from './pdf.mjs'
import { collectMetrics, pdfPages, printMetrics } from './metrics.mjs'
import { parsePdfViaMineru } from './mineru.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : fallback
}

function flag(name) {
  return process.argv.includes(`--${name}`)
}

async function findPdf(dataDir, suffix) {
  const names = await readdir(dataDir)
  const name = names.find((entry) => entry.endsWith(suffix))
  return name ? join(dataDir, name) : null
}

async function findSourcePdf(dataDir) {
  const names = await readdir(dataDir)
  const pdfs = names.filter((entry) => entry.toLowerCase().endsWith('.pdf'))
  const origin = pdfs.find((entry) => entry.endsWith('_origin.pdf'))
  if (origin) return join(dataDir, origin)
  const source = pdfs.find((entry) => !entry.startsWith('baseline.') && !entry.endsWith('translated.pdf'))
  return source ? join(dataDir, source) : null
}

function paths() {
  const paperId = option('paper')
  if (!paperId) throw new Error('usage: node src/cli.mjs [render] --paper <name> [--model <name>] [--pdf]')
  return {
    paperId,
    dataDir: resolve(option('data', join(ROOT, 'data', paperId))),
    outDir: resolve(option('out', join(ROOT, 'out', paperId))),
    cacheDir: resolve(option('cache', join(ROOT, '.cache')))
  }
}

/** The model whose cache entries a rebuild reads; empty means "the known list". */
function cacheModels() {
  const name = option('model') ?? process.env.TRANSLATE_MODEL
  return name ? [cacheModelId(name)] : undefined
}

async function writeIndex(paper, outDir) {
  const { indexPath, images, fonts } = await writeReadingPage(paper, outDir)
  console.log(`[render] ${indexPath} (${images} images, ${fonts} font files)`)
}

/**
 * The paginated two-column PDF stays available, but only on request: it is no
 * longer what the pipeline produces by default.
 */
async function writePdfs(paper, translation, { dataDir, outDir }) {
  const htmlPath = join(outDir, 'translated.html')
  const pdfPath = join(outDir, 'translated.pdf')
  await writeFile(htmlPath, await renderPaperHtml(paper))
  await printPdf(htmlPath, pdfPath)
  console.log(`[render] ${pdfPath}`)
  const metrics = await collectMetrics(paper, translation, {
    originalPdf: await findSourcePdf(dataDir),
    baselinePdf: await findPdf(dataDir, 'baseline.zh-CN.mono.pdf'),
    translatedPdf: pdfPath
  })
  printMetrics(metrics)
  await writeFile(join(outDir, 'metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`)
}

async function parseCommand() {
  const paperId = option('paper')
  const pdf = option('pdf')
  if (!paperId || !pdf) throw new Error('usage: node src/cli.mjs parse --pdf <path> --paper <name>')
  const pdfPath = resolve(pdf)
  const dataDir = resolve(option('data', join(ROOT, 'data', paperId)))
  const info = await stat(pdfPath)
  if (info.size > 200 * 1024 * 1024) throw new Error('PDF is larger than the 200 MB MinerU limit')
  const pages = await pdfPages(pdfPath)
  if (pages && pages > 200) throw new Error(`PDF has ${pages} pages; MinerU accepts at most 200`)
  if (!process.env.MINERU_API_KEY) throw new Error('MINERU_API_KEY is required for parse')
  console.log(`[parse] uploading ${pdfPath} as ${paperId}${pages ? ` (${pages} pages)` : ''}`)
  const result = await parsePdfViaMineru({
    pdfPath,
    paperId,
    dataDir,
    token: process.env.MINERU_API_KEY
  })
  console.log(`[parse] data: ${result.dataDir}`)
  console.log(`[parse] content: ${result.contentList}`)
  console.log(`[parse] layout: ${result.layout}`)
  return result
}

/**
 * Rebuild the reading page from the cache alone: no translator is created here,
 * so a cache miss ends the run instead of sending a request.
 */
async function renderCommand() {
  const { paperId, dataDir, outDir, cacheDir } = paths()
  const paper = await parsePaper(dataDir, paperId)
  console.log(`[paper] ${paperId}: ${paper.body.length} blocks, ${paper.geometry.columns} columns, ${paper.pageSize.join('×')}pt`)
  const loaded = await loadCachedPaper(paper, { cacheDir, models: cacheModels() })
  console.log(`[cache] ${loaded.model}: ${loaded.cacheHits}/${loaded.units + 1} entries, glossary ${loaded.glossary.length} terms`)
  await mkdir(outDir, { recursive: true })
  await writeIndex(paper, outDir)
  if (!flag('pdf')) return
  await writePdfs(paper, {
    glossary: loaded.glossary,
    usage: { calls: 0, cacheHits: loaded.cacheHits, promptTokens: 0, completionTokens: 0, glossaryError: null },
    failures: [],
    unitCount: loaded.units,
    translatedCount: loaded.units,
    sourceUnits: []
  }, { dataDir, outDir })
}

async function translateCommand() {
  const { paperId, dataDir, outDir, cacheDir } = paths()
  const translatorName = option('translator', 'mock')
  if (!['mock', 'openai'].includes(translatorName)) throw new Error(`unknown translator: ${translatorName}`)
  const paper = await parsePaper(dataDir, paperId)
  const translator = translatorName === 'openai' ? createOpenAITranslator() : createMockTranslator()
  console.log(`[paper] ${paperId}: ${paper.body.length} blocks, ${paper.geometry.columns} columns, ${paper.pageSize.join('×')}pt`)
  const translation = await translatePaper(paper, {
    translator,
    cacheDir,
    log: (line) => console.log(line)
  })
  await mkdir(outDir, { recursive: true })
  await writeIndex(paper, outDir)
  if (flag('pdf')) await writePdfs(paper, translation, { dataDir, outDir })
}

async function main() {
  if (process.argv[2] === 'parse') {
    await parseCommand()
    return
  }
  if (process.argv[2] === 'render') {
    await renderCommand()
    return
  }
  await translateCommand()
}

main().catch((error) => {
  console.error(`[paper-translate] ${error.message}`)
  process.exitCode = 1
})
