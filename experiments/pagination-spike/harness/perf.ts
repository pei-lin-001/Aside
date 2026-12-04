/**
 * The numbers: full pagination, per-keystroke repagination, first paint.
 *
 *   (vite, port 5231) node --experimental-strip-types experiments/pagination-spike/harness/perf.ts
 *
 * Writes `experiments/pagination-spike/out/perf.json`.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { open, visit, OUT } from './launch.ts'

mkdirSync(OUT, { recursive: true })

interface Run {
  query: string
  pages: number
  blocks: number
  firstPaintMs: number
  firstPassMs: number
  steadyPassMs: number
  dispatchMs: number
  keys: number
  median: number
  p95: number
  max: number
  mean: number
  phases: Record<string, number>
  breakdownSample: unknown
}

const rows: Run[] = []
const session = await open(1100, 1000)
const { page, errors } = session

try {
  for (const query of ['doc=long', 'doc=long&repeat=2', 'doc=zh-proposal']) {
    await visit(page, query)
    const setup = await page.evaluate(() => {
      const spike = window.spike
      const doc = spike.view.state.doc
      const mid = Math.floor(doc.content.size / 2)
      spike.caret(mid)
      spike.scrollTo(mid, 400)
      return {
        pages: spike.pages(),
        blocks: doc.childCount,
        paintedMs: spike.paintedMs,
        firstPass: spike.times()[0] ?? 0
      }
    })
    await page.waitForTimeout(400)
    const dispatch = await page.evaluate(() => window.spike.dispatchCost())
    // One pass with nothing changed: clear, lay the whole column out, decide,
    // apply. This is what a repagination costs at its worst.
    const steady = await page.evaluate(() => window.spike.measure())
    const before = await page.evaluate(() => window.spike.times().length)

    for (let index = 0; index < 100; index += 1) {
      await page.keyboard.type('字')
      await page.waitForTimeout(24)
    }
    await page.waitForTimeout(600)
    const measured = await page.evaluate((from) => {
      const times = window.spike.times().slice(from)
      const runs = window.spike.breakdown().slice(-times.length)
      return { times, runs }
    }, before)

    const sorted = [...measured.times].sort((a, b) => a - b)
    const mean = measured.times.reduce((sum, value) => sum + value, 0) / Math.max(1, measured.times.length)
    const phases = { clear: 0, layout: 0, decide: 0, apply: 0 }
    for (const run of measured.runs) {
      phases.clear += run.clear / run.total
      phases.layout += run.layout / run.total
      phases.decide += run.decide / run.total
      phases.apply += run.apply / run.total
    }
    const count = Math.max(1, measured.runs.length)
    rows.push({
      query,
      pages: setup.pages,
      blocks: setup.blocks,
      firstPaintMs: setup.paintedMs,
      firstPassMs: setup.firstPass,
      steadyPassMs: steady,
      dispatchMs: dispatch.apply,
      keys: measured.times.length,
      median: sorted[Math.floor(sorted.length / 2)] ?? NaN,
      p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? NaN,
      max: sorted[sorted.length - 1] ?? NaN,
      mean,
      phases: {
        clear: (phases.clear / count) * 100,
        layout: (phases.layout / count) * 100,
        decide: (phases.decide / count) * 100,
        apply: (phases.apply / count) * 100
      },
      breakdownSample: measured.runs[Math.floor(measured.runs.length / 2)] ?? null
    })
    console.log(JSON.stringify(rows[rows.length - 1]))
  }
} finally {
  writeFileSync(join(OUT, 'perf.json'), JSON.stringify(rows, null, 2))
  console.log(errors.length ? `page errors:\n  ${errors.join('\n  ')}` : 'no page errors')
  await session.close()
}
