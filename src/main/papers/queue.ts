import type {
  PaperEvent,
  PaperMeta,
  PaperProgress,
  PaperStatus,
  PaperTranslationEntry
} from '../../shared/paper.ts'
import type { StoredMeta } from './library.ts'
import { metaOf } from './library.ts'
import type { BatchOutcome } from './mineru.ts'
import { pagesOf } from './mineru.ts'
import type { TranslationResult } from './translate.ts'

/**
 * The pipeline's own state, as a value.
 *
 * Two lanes matter and they are different: at most two papers parse at once
 * (MinerU is the slow, remote part) and exactly one translates (a translation
 * pass is many model calls and one paper's worth of a provider's patience).
 * Everything here is pure so the schedules can be tested without a clock, a
 * file or a network.
 */

export const PARSE_CONCURRENCY = 2
export const TRANSLATE_CONCURRENCY = 1

/**
 * A sleep that wakes up when told to. The pipeline has to be stoppable: a quit,
 * or a test that disposes the service, must not sit on a backoff timer or a
 * poll interval that nothing is waiting for any more.
 */
export interface Waiter {
  sleep(ms: number, signal?: AbortSignal): Promise<void>
  /** Resolves every waiting sleep now, so nothing is left on the event loop. */
  wake(): void
}

export function createWaiter(): Waiter {
  const waiting = new Set<() => void>()
  let woke = false
  return {
    sleep(ms, signal) {
      if (woke || signal?.aborted || ms <= 0) return Promise.resolve()
      return new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          waiting.delete(done)
          resolve()
        }, ms)
        const done = () => {
          clearTimeout(timer)
          waiting.delete(done)
          resolve()
        }
        waiting.add(done)
        signal?.addEventListener('abort', done, { once: true })
      })
    },
    wake() {
      woke = true
      for (const resolve of [...waiting]) resolve()
      waiting.clear()
    }
  }
}

export type JobStep = 'parse' | 'translate'

/** A paper waiting for, or inside, the pipeline. */
export interface Job {
  id: string
  step: JobStep
  /** Resolved from the settings when the job starts, not when it is queued. */
  model: string
  /** Set when the paper is only being retried (one block, or a failed pass). */
  blockIds?: string[]
  /** The abort handle of the running step. */
  controller?: AbortController
}

/** The units a job retries: a block retry translates only those. */
export function forcedUnits(job: Job): string[] | undefined {
  return job.blockIds?.length ? job.blockIds : undefined
}

/**
 * The step a paper needs next. `ready` needs nothing, and a failure resumes
 * from the step that failed — which is the one recorded on the job, because the
 * status alone cannot say whether MinerU or the model gave up.
 */
export function stepFor(meta: StoredMeta): JobStep | null {
  if (meta.status === 'parsing') return 'parse'
  if (meta.status === 'translating') return 'translate'
  if (meta.status === 'failed') return meta.job?.step ?? 'parse'
  return null
}

/** The status a resumed meta starts in, before its step reports anything. */
export function resumeStatus(stored: StoredMeta): PaperMeta {
  const meta = metaOf(stored)
  if (meta.status === 'ready') return meta
  // A failed paper resumes from the step it failed in, so the row shows that
  // step again instead of the failure it is leaving behind.
  if (meta.status === 'failed') {
    const step = stored.job?.step ?? 'parse'
    return { ...meta, status: step === 'translate' ? 'translating' : 'parsing', error: undefined }
  }
  return meta
}

export function progressOf(
  stage: PaperProgress['stage'],
  done: number,
  total?: number
): PaperProgress {
  return total && total > 0 ? { stage, done, total } : { stage, done }
}

/** MinerU's page count, folded into the row's progress. */
export function parseProgress(outcome: BatchOutcome): PaperProgress {
  const pages = pagesOf(outcome)
  return progressOf('parse', pages.done, pages.total)
}

/** Where a job starts: the parse lane reports `upload`, not `parse`. */
export function uploadProgress(): PaperProgress {
  return progressOf('upload', 0)
}

/**
 * The status a finished parse leaves. Translation starts from `translating`,
 * and the caller switches it to `ready` when the pass ends.
 */
export function afterParse(meta: PaperMeta, title: string, authors: string[]): PaperMeta {
  return {
    ...meta,
    status: 'translating',
    title: title || meta.title,
    authors: authors.length ? authors : meta.authors,
    progress: progressOf('translate', 0)
  }
}

/**
 * The status after a pass. A single failed unit does not fail the paper: the
 * paper is readable and the block says so, which is exactly the milestone's
 * rule. Only the step itself failing (no key, MinerU, no model) fails it.
 */
export function afterTranslation(
  meta: PaperMeta,
  result: Pick<TranslationResult, 'entries' | 'translated'>,
  units: number
): PaperMeta {
  const entries = Object.values(result.entries)
  const failed = entries.filter((entry) => entry.status === 'failed').length
  const done = entries.filter((entry) => entry.status === 'done').length
  const pending = Math.max(0, units - done - failed)
  return {
    ...meta,
    status: 'ready',
    progress: progressOf('translate', done, units),
    failedUnits: failed || undefined,
    pendingUnits: pending || undefined
  }
}

/** A block's translation, as the window receives it: always whole entries. */
export function entryOf(entry: PaperTranslationEntry): PaperTranslationEntry {
  return { ...entry }
}

/** The event a meta change produces, for the window. */
export function metaEvent(meta: PaperMeta): PaperEvent {
  return { type: 'meta', paperId: meta.id, meta }
}

/**
 * Batches unit results for the wire. A pass settles units in the order lanes
 * finish, which for a long paper is several per second; the window needs the
 * text, not the traffic, so entries are collected and handed over once per
 * `windowMs`. `flush()` is called when the pass ends so nothing waits for a
 * timer that has nothing left to send.
 */
export class TranslationBatcher {
  private pending: Record<string, PaperTranslationEntry> = {}
  private headers: Record<string, string> = {}
  private timer: ReturnType<typeof setTimeout> | null = null

  private readonly send: (
    entries: Record<string, PaperTranslationEntry>,
    headers: Record<string, string>
  ) => void
  private readonly windowMs: number

  constructor(
    send: (entries: Record<string, PaperTranslationEntry>, headers: Record<string, string>) => void,
    windowMs = 300
  ) {
    this.send = send
    this.windowMs = windowMs
  }

  push(entry: PaperTranslationEntry, tableHeader?: { source: string; text: string }): void {
    this.pending[entry.unitId] = entryOf(entry)
    if (tableHeader) this.headers[tableHeader.source] = tableHeader.text
    this.timer ??= setTimeout(() => this.flush(), this.windowMs)
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const entries = this.pending
    const headers = this.headers
    this.pending = {}
    this.headers = {}
    if (Object.keys(entries).length || Object.keys(headers).length) this.send(entries, headers)
  }

  /** Drops what is buffered: a pass that was stopped has nothing to report. */
  cancel(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.pending = {}
    this.headers = {}
  }
}

/**
 * Which papers a restart has to touch. `parsing` and `translating` continue
 * where they were; `failed` is left alone until the reader asks for a retry —
 * a broken key would otherwise make every launch fail the same paper again.
 */
export function resumable(papers: StoredMeta[]): StoredMeta[] {
  return papers.filter((meta) => meta.status === 'parsing' || meta.status === 'translating')
}

/** Fixed reason for a missing MinerU key; the milestone pins this string. */
export const NO_MINERU_KEY = '没有 MinerU key'

/** The status a step's failure leaves, and with which step it should resume. */
export function failure(meta: StoredMeta, step: JobStep, error: string): StoredMeta {
  const status: PaperStatus = 'failed'
  return { ...meta, status, error, job: { ...meta.job, step } }
}


