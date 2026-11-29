import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export async function pdfPages(path) {
  if (!path) return null
  try {
    const { stdout } = await exec('pdfinfo', [path], { timeout: 15_000 })
    const match = stdout.match(/^Pages:\s+(\d+)/m)
    if (match) return Number(match[1])
  } catch {
    // Fall through to pdfjs when pdfinfo is unavailable.
  }
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const document = await pdfjs.getDocument({ url: path, useWorkerFetch: false, isEvalSupported: false }).promise
    return document.numPages
  } catch {
    return null
  }
}

function countTypes(paper) {
  const out = {}
  for (const block of paper.body) out[block.type] = (out[block.type] ?? 0) + 1
  return out
}

function summarizeFailures(translation) {
  return translation.failures.map((failure) => ({
    id: failure.id,
    kind: failure.kind,
    reason: failure.reason,
    missing: failure.missing ?? [],
    duplicated: failure.duplicated ?? [],
    unexpected: failure.unexpected ?? []
  }))
}

export async function collectMetrics(paper, translation, paths) {
  const figures = paper.body.filter((block) => block.type === 'figure')
  const tables = paper.body.filter((block) => block.type === 'table')
  const [originalPages, baselinePages, oursPages] = await Promise.all([
    pdfPages(paths.originalPdf),
    pdfPages(paths.baselinePdf),
    pdfPages(paths.translatedPdf)
  ])
  const flagged = paper.body
    .filter((block) => block.translationFailed)
    .map((block) => ({ type: block.type, source: block.source?.slice(0, 120) ?? block.caption?.slice(0, 120) ?? '' }))
  return {
    paper: paper.paperId,
    pages: { original: originalPages, baseline: baselinePages, ours: oursPages },
    blocks: {
      in: paper.stats.input,
      out: countTypes(paper)
    },
    placeholders: {
      failures: summarizeFailures(translation),
      count: translation.failures.filter((failure) => failure.reason === 'placeholders').length
    },
    untranslated: {
      flagged,
      failedUnits: translation.failures.length,
      glossaryError: translation.usage.glossaryError
    },
    figures: {
      placed: figures.length,
      orphaned: figures.filter((figure) => figure.orphaned).map((figure) => figure.number),
      wide: figures.filter((figure) => figure.wide).length,
      panels: figures.reduce((sum, figure) => sum + figure.panels.length, 0)
    },
    tables: {
      placed: tables.length,
      orphaned: tables.filter((table) => table.orphaned).map((table) => table.number),
      wide: tables.filter((table) => table.wide).length
    },
    typography: paper.typography,
    geometry: {
      columns: paper.geometry.columns,
      columnWidth: paper.geometry.columnWidth,
      gap: paper.geometry.gap,
      marginLeft: paper.geometry.marginLeft,
      marginRight: paper.geometry.marginRight,
      marginTop: paper.geometry.marginTop,
      marginBottom: paper.geometry.marginBottom
    },
    translation: {
      units: translation.unitCount,
      translated: translation.translatedCount,
      calls: translation.usage.calls,
      cacheHits: translation.usage.cacheHits,
      promptTokens: translation.usage.promptTokens,
      completionTokens: translation.usage.completionTokens,
      glossaryTerms: translation.glossary.length
    }
  }
}

export function printMetrics(metrics) {
  console.log(`\n[metrics] ${metrics.paper}`)
  console.log(`[metrics] pages: original ${metrics.pages.original ?? '?'} / baseline ${metrics.pages.baseline ?? '?'} / ours ${metrics.pages.ours ?? '?'}`)
  console.log(`[metrics] type: ${metrics.typography.bodySize}pt / ${metrics.typography.leading} leading; line box ${metrics.typography.lineBox}, pitch ${metrics.typography.linePitch}; ${metrics.geometry.columns} cols, gap ${metrics.geometry.gap}pt, margins ${metrics.geometry.marginLeft}/${metrics.geometry.marginRight}pt`)
  console.log(`[metrics] blocks in:  ${JSON.stringify(metrics.blocks.in)}`)
  console.log(`[metrics] blocks out: ${JSON.stringify(metrics.blocks.out)}`)
  console.log(`[metrics] placeholder failures: ${metrics.placeholders.count}`)
  for (const failure of metrics.placeholders.failures) {
    console.log(`[metrics]   ${failure.id} (${failure.kind}): ${failure.reason} missing=${failure.missing.join(',') || '-'} duplicated=${failure.duplicated.join(',') || '-'}`)
  }
  console.log(`[metrics] flagged segments: ${metrics.untranslated.flagged.length}`)
  for (const item of metrics.untranslated.flagged) console.log(`[metrics]   ${item.type}: ${item.source}`)
  console.log(`[metrics] figures: placed ${metrics.figures.placed} (${metrics.figures.panels} panels, ${metrics.figures.wide} wide), orphaned ${metrics.figures.orphaned.length ? metrics.figures.orphaned.join(', ') : 'none'}`)
  console.log(`[metrics] tables: placed ${metrics.tables.placed} (${metrics.tables.wide} wide), orphaned ${metrics.tables.orphaned.length ? metrics.tables.orphaned.join(', ') : 'none'}`)
  console.log(`[metrics] translation: ${metrics.translation.translated}/${metrics.translation.units} units, ${metrics.translation.calls} calls, ${metrics.translation.cacheHits} cache hits, ${metrics.translation.promptTokens}+${metrics.translation.completionTokens} tokens, ${metrics.translation.glossaryTerms} glossary terms`)
}
