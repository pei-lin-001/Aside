/**
 * Quick look: open one fixture, print the pagination stats, save a picture.
 *
 *   node --experimental-strip-types experiments/pagination-spike/harness/probe.mjs doc=long
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { open, visit, OUT } from './launch.ts'

const query = process.argv[2] ?? 'doc=zh-proposal'
mkdirSync(join(OUT, 'shots'), { recursive: true })

const session = await open()
try {
  await visit(session.page, query)
  const stats = await session.page.evaluate(() => {
    const spike = window.spike
    return {
      geom: spike.geom(),
      pages: spike.pages(),
      runs: spike.runs(),
      paintedMs: spike.paintedMs,
      breaks: spike.breaks(),
      widgetTops: spike.widgetTops(),
      pageRect: spike.pageRect()
    }
  })
  console.log(JSON.stringify(stats, null, 2))
  const file = join(OUT, 'shots', `probe-${query.replace(/[^a-z0-9]+/gi, '-')}.png`)
  await session.page.screenshot({ path: file })
  console.log('shot', file)
} finally {
  console.log(session.errors.length ? `page errors:\n  ${session.errors.join('\n  ')}` : 'no page errors')
  await session.close()
}
