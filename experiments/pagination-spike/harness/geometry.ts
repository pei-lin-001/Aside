/** The page pitch: how far apart the break widgets actually are, against A4. */
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { open, visit, OUT } from './launch.ts'

mkdirSync(join(OUT, 'shots'), { recursive: true })
const session = await open(1100, 1400)
const { page, errors } = session
try {
  await visit(page, 'doc=long')
  const report = await page.evaluate(() => {
    const spike = window.spike
    const tops = spike.widgetTops()
    const gaps = tops.slice(1).map((top, index) => Math.round(top - tops[index]))
    const sorted = [...gaps].sort((a, b) => a - b)
    return {
      pages: spike.pages(),
      geom: spike.geom(),
      pitches: gaps,
      medianPitch: sorted[Math.floor(sorted.length / 2)],
      minPitch: sorted[0],
      maxPitch: sorted[sorted.length - 1],
      pageRect: spike.pageRect(),
      expected: Math.round(spike.geom().pageHeight)
    }
  })
  const target = await page.evaluate(() => {
    const spike = window.spike
    const pos = spike.breakPositions().find((at) => spike.view.state.doc.resolve(at).parent.type.name === 'paragraph')
    spike.scrollTo(pos, 700)
    return pos
  })
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(OUT, 'shots', '1a-two-pages.png') })
  console.log(JSON.stringify({ report, target }, null, 2))
  writeFileSync(join(OUT, 'geometry.json'), JSON.stringify(report, null, 2))
} finally {
  console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'no page errors')
  await session.close()
}
