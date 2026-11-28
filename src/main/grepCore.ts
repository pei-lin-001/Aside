import { readFile, stat } from 'node:fs/promises'
import { walkFiles } from './fileWalk.ts'
import { decodeBytes } from './textEncoding.ts'

/** How much of one grep hit line is shown, keeping the match in view. */
export const MAX_HIT_CHARS = 200

/** A pattern the reader can understand, or a sentence the model can act on. */
export function compileGrep(pattern: string): RegExp {
  try {
    return new RegExp(pattern, 'i')
  } catch {
    throw new Error('这个正则写不出来，换个简单点的。')
  }
}

/** One hit line at a readable width, never cut away from the match itself. */
export function grepLine(line: string, matchAt: number, max = MAX_HIT_CHARS): string {
  const clean = line.replace(/\r$/, '')
  if (clean.length <= max) return clean.trim()
  const start = Math.max(0, matchAt - 40)
  const window = clean.slice(start, start + max)
  return `${start > 0 ? '…' : ''}${window}${start + max < clean.length ? '…' : ''}`
}

export interface GrepJob {
  root: string
  from: string
  pattern: string
  /** Only files whose project-relative path contains this text. */
  glob?: string
  maxHits: number
  maxFiles: number
  maxHitChars?: number
  maxFileBytes?: number
}

export interface GrepWalkOptions extends GrepJob {
  /** One already formatted `path:line:text` per hit. */
  onHit: (text: string) => void
  /** Checked between entries; lets the caller stop for a deadline or a stop. */
  stopped?: () => boolean
}

export interface GrepWalkSummary {
  visited: number
  cappedByFiles: boolean
  cappedByHits: boolean
  stopped: boolean
  hits: number
}

/**
 * The whole search, in one place so the worker and its test run the same code:
 * walk files, decode text (UTF-8, GB18030, UTF-16), test every line, report
 * hits as they are found. It never follows symlinks and never leaves the root.
 */
export async function grepWalk(options: GrepWalkOptions): Promise<GrepWalkSummary> {
  const test = compileGrep(options.pattern)
  const maxHitChars = options.maxHitChars ?? MAX_HIT_CHARS
  const maxFileBytes = options.maxFileBytes ?? 1_000_000
  let hits = 0
  let cappedByHits = false

  const summary = await walkFiles({
    root: options.root,
    from: options.from,
    maxFiles: options.maxFiles,
    stopped: options.stopped,
    onFile: async (full, rel) => {
      if (options.glob && !rel.includes(options.glob)) return
      const info = await stat(full).catch(() => null)
      if (!info || info.size > maxFileBytes) return
      const decoded = decodeBytes(await readFile(full).catch(() => Buffer.alloc(0)))
      if (!decoded) return
      const lines = decoded.text.split('\n')
      for (let index = 0; index < lines.length; index += 1) {
        const found = test.exec(lines[index])
        if (!found) continue
        hits += 1
        options.onHit(`${rel}:${index + 1}:${grepLine(lines[index], found.index, maxHitChars)}`)
        if (hits >= options.maxHits) {
          cappedByHits = true
          return false
        }
      }
    }
  })

  return {
    visited: summary.visited,
    cappedByFiles: summary.capped,
    cappedByHits,
    stopped: summary.stopped,
    hits
  }
}
