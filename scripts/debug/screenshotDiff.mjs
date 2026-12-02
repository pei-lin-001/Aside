/**
 * Screenshot comparison for `dbg tour --baseline`.
 *
 * PNGs are compared with `pngjs` + `pixelmatch` when the tree already has them;
 * nothing is installed for this. When they are absent the comparison says so and
 * falls back to what is there: the raw screenshot bytes. That fallback can only
 * tell "identical" from "different" — PNG compression moves every byte of the
 * file when one pixel moves — and the report repeats that caveat rather than
 * pretending a percentage.
 */
import { readFile } from 'node:fs/promises'

let decoder = null
let pixelmatch = null
let probed = false

async function probe() {
  if (probed) return
  probed = true
  try {
    decoder = await import('pngjs')
  } catch {
    decoder = null
  }
  try {
    pixelmatch = (await import('pixelmatch')).default ?? null
  } catch {
    pixelmatch = null
  }
}

/** Which comparison this tree can do, for the report to name. */
export async function diffMethod() {
  await probe()
  return decoder && pixelmatch ? 'pixels' : 'bytes'
}

/**
 * How different two screenshots are: `ratio` is the fraction of pixels that
 * changed (0–1), and `method` says how it was measured.
 */
export async function diffScreenshots(beforePath, afterPath) {
  await probe()
  const before = await readFile(beforePath)
  const after = await readFile(afterPath)
  if (before.equals(after)) return { ratio: 0, method: decoder && pixelmatch ? 'pixels' : 'bytes' }
  if (decoder && pixelmatch) {
    const a = decoder.PNG.sync.read(before)
    const b = decoder.PNG.sync.read(after)
    if (a.width !== b.width || a.height !== b.height) return { ratio: 1, method: 'pixels', sizeChanged: true }
    const changed = pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.1 })
    return { ratio: changed / (a.width * a.height), method: 'pixels' }
  }
  return { ratio: 1, method: 'bytes' }
}
