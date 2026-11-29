import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parsePaper } from './parse.mjs'
import { translatePaper, createMockTranslator, createOpenAITranslator } from './translate.mjs'
import { renderPaperHtml } from './render.mjs'
import { printPdf } from './pdf.mjs'
import { collectMetrics, pdfPages, printMetrics } from './metrics.mjs'
import { parsePdfViaMineru } from './mineru.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : fallback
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

async function main() {
  if (process.argv[2] === 'parse') {
    await parseCommand()
    return
  }
  const paperId = option('paper')
  const translatorName = option('translator', 'mock')
  if (!paperId) throw new Error('usage: node src/cli.mjs --paper liang2023 --translator mock|openai')
  if (!['mock', 'openai'].includes(translatorName)) throw new Error(`unknown translator: ${translatorName}`)
  const dataDir = resolve(option('data', join(ROOT, 'data', paperId)))
  const outDir = resolve(option('out', join(ROOT, 'out', paperId)))
  const cacheDir = resolve(option('cache', join(ROOT, '.cache')))
  const paper = await parsePaper(dataDir, paperId)
  const translator = translatorName === 'openai' ? createOpenAITranslator() : createMockTranslator()
  console.log(`[paper] ${paperId}: ${paper.body.length} blocks, ${paper.geometry.columns} columns, ${paper.pageSize.join('×')}pt`)
  const translation = await translatePaper(paper, {
    translator,
    cacheDir,
    log: (line) => console.log(line)
  })
  await mkdir(outDir, { recursive: true })
  const htmlPath = join(outDir, 'translated.html')
  const bilingualPath = join(outDir, 'bilingual.html')
  const pdfPath = join(outDir, 'translated.pdf')
  await writeFile(htmlPath, await renderPaperHtml(paper))
  await writeFile(bilingualPath, await renderPaperHtml(paper, { bilingual: true }))
  console.log(`[render] ${htmlPath}`)
  console.log(`[render] ${bilingualPath}`)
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

main().catch((error) => {
  console.error(`[paper-translate] ${error.message}`)
  process.exitCode = 1
})
