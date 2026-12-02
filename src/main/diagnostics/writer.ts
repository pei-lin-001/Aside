/**
 * The file end of the diagnostics log (docs/plan/debug-harness.md §D): one
 * JSONL file per day under `userData/diagnostics`, the folder kept under
 * `maxTotalMb` by deleting its oldest days, and a write path that never
 * reaches the app.
 *
 * Writes are buffered and asynchronous because a log that costs a disk round
 * trip per entry would show up in the thing it is measuring. Everything a quit
 * cannot await is flushed synchronously on the way out instead.
 *
 * Nothing in this file imports Electron: the tests drive it against a temp
 * folder, which is the only way to prove the rotation and the cap.
 */
import { appendFileSync, mkdirSync } from 'node:fs'
import { appendFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DiagEntry } from '../../shared/debug.ts'

/** The only file names this writer owns; anything else in the folder is left alone. */
const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/

/** The file one entry belongs in: the reader's own day, so a day is one file. */
export function dayFile(t: number): string {
  const at = new Date(t)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}.jsonl`
}

export interface DiagFile {
  name: string
  size: number
}

/**
 * Which files to delete so the folder comes back under `maxBytes`, oldest day
 * first. `keep` is the file being written right now: the reader's problem is
 * history, never the entry that just happened, so today's file is never
 * deleted even when it alone is over the cap.
 */
export function planRotation(files: DiagFile[], maxBytes: number, keep = ''): string[] {
  const dated = files
    .filter((file) => DAY_FILE.test(file.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  let total = dated.reduce((sum, file) => sum + file.size, 0)
  const doomed: string[] = []
  for (const file of dated) {
    if (total <= maxBytes) break
    if (file.name === keep) break
    doomed.push(file.name)
    total -= file.size
  }
  return doomed
}

export interface DiagWriterOptions {
  dir: string
  /** The folder's total size after which the oldest days go; 20 MB in the app. */
  maxTotalMb?: number
  /** How long entries are held before one write reaches the disk. */
  flushDelayMs?: number
  /** How often the folder's size is checked; 0 checks after every write. */
  rotateEveryMs?: number
  now?: () => number
}

export interface DiagWriter {
  append(entry: DiagEntry): void
  /** Writes what is buffered and resolves when it is on the disk. */
  flush(): Promise<void>
  /** The last chance on the way out, where no promise can be awaited. */
  flushSync(): void
}

/**
 * A buffered writer. A failure to write is swallowed in every path: the log is
 * a diagnostic, and an error while diagnosing must never become the error the
 * reader sees.
 */
export function createDiagWriter(options: DiagWriterOptions): DiagWriter {
  const { dir } = options
  const maxBytes = Math.round((options.maxTotalMb ?? 20) * 1024 * 1024)
  const flushDelayMs = options.flushDelayMs ?? 500
  const rotateEveryMs = options.rotateEveryMs ?? 60_000
  const now = options.now ?? Date.now

  /**
   * The lines waiting for the disk, grouped by the file they belong to: a day
   * can roll over while lines are still buffered, and yesterday's entries must
   * not land in today's file.
   */
  let batches: Array<{ file: string; lines: string[] }> = []
  let timer: ReturnType<typeof setTimeout> | null = null
  /** Serialises writes; `flush()` resolves when this settles. */
  let chain: Promise<void> = Promise.resolve()
  let lastRotation = 0

  async function rotate(current: string): Promise<void> {
    const at = now()
    if (at - lastRotation < rotateEveryMs) return
    lastRotation = at
    try {
      const files: DiagFile[] = []
      for (const name of await readdir(dir)) {
        if (!DAY_FILE.test(name)) continue
        const info = await stat(join(dir, name)).catch(() => null)
        if (info?.isFile()) files.push({ name, size: info.size })
      }
      for (const name of planRotation(files, maxBytes, current))
        await rm(join(dir, name), { force: true }).catch(() => undefined)
    } catch {
      // A folder that cannot be read is not a reason to fail a log write.
    }
  }

  async function writePending(): Promise<void> {
    while (batches.length) {
      const batch = batches.shift()!
      let written = false
      try {
        await mkdir(dir, { recursive: true })
        await appendFile(join(dir, batch.file), batch.lines.join(''))
        written = true
      } catch {
        // Swallowed on purpose: see the doc comment.
      }
      if (written) await rotate(batch.file)
    }
  }

  function schedule(): void {
    if (flushDelayMs <= 0) {
      void flush()
      return
    }
    timer ??= setTimeout(() => {
      timer = null
      void flush()
    }, flushDelayMs)
  }

  function flush(): Promise<void> {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    chain = chain.then(writePending, writePending)
    return chain
  }

  function flushSync(): void {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (!batches.length) return
    const left = batches
    batches = []
    for (const batch of left) {
      try {
        mkdirSync(dir, { recursive: true })
        // Appended after whatever an in-flight async write is appending: lines
        // carry their own `t`, so a pair out of order is still readable, and
        // the alternative — no flush at all on a quit — would lose the last
        // entries.
        appendFileSync(join(dir, batch.file), batch.lines.join(''))
      } catch {
        // Swallowed on purpose: see the doc comment.
      }
    }
  }

  return {
    append(entry) {
      const next = dayFile(now())
      const last = batches.at(-1)
      if (last && last.file === next) last.lines.push(`${JSON.stringify(entry)}\n`)
      else batches.push({ file: next, lines: [`${JSON.stringify(entry)}\n`] })
      schedule()
    },
    flush,
    flushSync
  }
}
