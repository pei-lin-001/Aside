import { basename, join } from 'node:path'
import type {
  PaperDoc,
  PaperEvent,
  PaperImportResult,
  PaperMeta,
  PaperRecord,
  PaperTranslation,
  PaperUnit
} from '../../shared/paper.ts'
import type { Provider, Settings } from '../../shared/types.ts'
import {
  ImportRejected,
  installMineruZip,
  installSource,
  inspectPdf,
  PaperStore,
  readMineruResult,
  safeId,
  settledEntries,
  type StoredMeta
} from './library.ts'
import {
  downloadZip,
  MineruError,
  mineruBaseUrl,
  pollBatch,
  pollInterval,
  redact,
  startParse
} from './mineru.ts'
import { buildUnits, parseStructure } from './parse.ts'
import { createModelTranslator } from './model.ts'
import {
  afterParse,
  afterTranslation,
  createWaiter,
  failure,
  NO_MINERU_KEY,
  PARSE_CONCURRENCY,
  parseProgress,
  progressOf,
  TranslationBatcher,
  TRANSLATE_CONCURRENCY,
  uploadProgress,
  type Job,
  type Waiter
} from './queue.ts'
import { runTranslation, type Translator } from './translate.ts'

/**
 * The papers pipeline as the main process runs it.
 *
 * This is the only file in `papers/` that knows about Electron's data folder,
 * the settings file and the secret store. Everything it needs for a paper is
 * resolved here and handed to the pure modules as arguments: the parser gets
 * MinerU's JSON, the translator gets a function, the cache gets a folder.
 */

export interface PaperServiceOptions {
  /** `userData`; the library lives under `library/`. */
  userData: string
  /** The live settings, read at the moment a step needs them. */
  settings: () => Promise<Settings>
  /** Emits one event per paper change; the caller throttles the wire. */
  emit: (event: PaperEvent) => void
  /** The MinerU key, decrypted; empty when there is none. */
  mineruKey: () => Promise<string>
  /** Resolves a provider and its key for translation, or throws a readable reason. */
  resolveModel: (
    settings: Settings
  ) => Promise<{ provider: Provider; model: string; apiKey: string } | null>
  /** Injectable for tests: the MinerU API root. */
  mineruBaseUrl?: string
  /** Milliseconds between poll answers; the e2e harness shortens it. */
  pollMs?: number
  fetchImpl?: typeof fetch
  /** Injectable for tests: a translator instead of a real model. */
  translator?: (doc: PaperDoc, units: PaperUnit[]) => Translator
  /** How long a unit's failed call waits before its next attempt. */
  retryBaseMs?: number
  log?: (line: string) => void
}

export class PaperService {
  readonly store: PaperStore
  private readonly running = new Map<string, Job>()
  /** Calls that arrived while this paper's step was still finishing. */
  private readonly pending = new Map<string, (() => void)[]>()
  private parseLane = 0
  private translateLane = 0
  private readonly queue: Job[] = []
  private stopped = false
  private readonly options: PaperServiceOptions
  private readonly log: (line: string) => void
  /** Every wait inside the pipeline, so `dispose()` can end them at once. */
  private readonly waiter: Waiter = createWaiter()

  constructor(options: PaperServiceOptions) {
    this.options = options
    this.log = options.log ?? (() => undefined)
    this.store = new PaperStore(join(options.userData, 'library'))
  }

  private baseUrl(): string {
    return this.options.mineruBaseUrl ?? mineruBaseUrl()
  }

  /** Every paper, newest import first; the index, or a rebuild of it. */
  async list(): Promise<PaperMeta[]> {
    return this.store.list()
  }

  async get(id: string): Promise<PaperRecord | null> {
    if (!isId(id)) return null
    return this.store.readRecord(id)
  }

  /**
   * Imports the given PDFs. A file is inventoried before anything is written, so
   * a refused one leaves no folder behind; a file already in the library is
   * returned as it is, without a second job.
   */
  async import(paths: string[]): Promise<PaperImportResult[]> {
    const results: PaperImportResult[] = []
    for (const path of paths) {
      const inspection = await inspectPdf(path).catch((error: unknown) => {
        if (error instanceof ImportRejected) throw error
        throw new ImportRejected('unreadable', '文件读不了')
      })
      const existing = await this.store.readMeta(inspection.paperId).catch(() => null)
      if (existing) {
        results.push({ paperId: existing.id, created: false })
        // A duplicate import is also a chance to resume a paper left mid-parse
        // by a crash: the reader visibly asked for it again.
        if (existing.status === 'parsing' || existing.status === 'translating')
          this.enqueue(existing.id, existing.status === 'parsing' ? 'parse' : 'translate')
        continue
      }
      await installSource(this.store, path, inspection.paperId)
      const meta: StoredMeta = {
        id: inspection.paperId,
        title: '',
        // Kept for the row's first minutes: MinerU is slow, and an id is not a
        // name. `afterParse` sets the real title over it.
        fileName: basename(path),
        authors: [],
        year: null,
        status: 'parsing',
        progress: uploadProgress(),
        projectIds: [],
        addedAt: Date.now(),
        job: { step: 'parse' }
      }
      await this.store.writeMeta(meta)
      this.emitMeta(meta)
      this.enqueue(meta.id, 'parse')
      results.push({ paperId: meta.id, created: true })
    }
    return results
  }

  /** Resumes a failed paper from the step that failed, or continues a stopped one. */
  async retry(id: string): Promise<void> {
    const stored = await this.store.readMeta(safeId(id))
    if (!stored) throw new Error('论文不在了')
    const step = stored.job?.step ?? (stored.status === 'translating' ? 'translate' : 'parse')
    const resumed: StoredMeta = {
      ...stored,
      status: step === 'translate' ? 'translating' : 'parsing',
      error: undefined,
      job: { ...stored.job, step }
    }
    await this.store.writeMeta(resumed)
    this.emitMeta(resumed)
    this.enqueue(resumed.id, step)
  }

  /** Re-runs one unit. The paper stays `ready` however this ends. */
  async retryBlock(id: string, blockId: string): Promise<void> {
    const stored = await this.store.readMeta(safeId(id))
    if (!stored) throw new Error('论文不在了')
    const translation = await this.store.readTranslation(stored.id)
    const entry = translation.blocks[blockId]
    if (!entry) return
    // A retry of one block is a translation job that only has that block to do.
    this.enqueue(stored.id, 'translate', { blockIds: [blockId] })
  }

  async delete(id: string): Promise<void> {
    const stored = await this.store.readMeta(safeId(id)).catch(() => null)
    this.cancel(stored?.id ?? id)
    await this.store.delete(safeId(id))
    this.options.emit({ type: 'removed', paperId: id })
  }

  async setProjects(id: string, projectIds: string[]): Promise<void> {
    const stored = await this.store.readMeta(safeId(id))
    if (!stored) throw new Error('论文不在了')
    const next = [...new Set(projectIds.filter((value) => typeof value === 'string' && value))]
    const updated: StoredMeta = { ...stored, projectIds: next }
    await this.store.writeMeta(updated)
    this.emitMeta(updated)
  }

  /**
   * What a restart has to pick up. Papers that were parsing or translating
   * continue; failed ones wait for the reader's retry, because a missing key
   * would otherwise fail them again on every launch.
   */
  async resume(): Promise<void> {
    const papers = await this.store.paperIds()
    for (const id of papers) {
      const stored = await this.store.readMeta(id).catch(() => null)
      if (!stored) continue
      if (stored.status === 'parsing') this.enqueue(id, 'parse')
      else if (stored.status === 'translating') this.enqueue(id, 'translate')
    }
  }

  /**
   * Stops every running step and wakes every wait. After this the service does
   * nothing more: no timer is left for a quit (or a test) to wait on, and no
   * step writes a status the reader did not cause.
   */
  dispose(): void {
    this.stopped = true
    for (const job of [...this.running.values(), ...this.queue]) job.controller?.abort()
    this.queue.length = 0
    this.waiter.wake()
  }

  /**
   * A paper is in the middle of its step until everything that step writes has
   * landed — including the bookkeeping in its `finally`. A request that arrives
   * in between (the row reads `ready` on an event, and the reader clicks 重译
   * that block in the same moment) used to be dropped, and the click did
   * nothing. So it waits in `after` and is queued the moment the step is done.
   */
  private enqueue(id: string, step: Job['step'], extra: { blockIds?: string[] } = {}): void {
    if (this.stopped) return
    if (this.running.has(id)) {
      this.after(id, () => this.enqueue(id, step, extra))
      return
    }
    if (this.queue.some((job) => job.id === id && job.step === step)) return
    this.queue.push({ id, step, model: '', ...extra })
    this.pump()
  }

  /** Runs once the paper's current step has fully finished (or if there is none). */
  private after(id: string, callback: () => void): void {
    const waiting = this.pending.get(id)
    if (waiting) waiting.push(callback)
    else this.pending.set(id, [callback])
  }

  /** The step just ended: release the paper and let whatever waited for it run. */
  private release(id: string): void {
    this.running.delete(id)
    const waiting = this.pending.get(id)
    if (!waiting) return
    this.pending.delete(id)
    for (const callback of waiting) callback()
  }

  private cancel(id: string): void {
    const job = this.running.get(id)
    job?.controller?.abort()
    // A queued or waiting retry is cancelled with it, not run after the stop.
    this.pending.delete(id)
    for (let i = this.queue.length - 1; i >= 0; i -= 1)
      if (this.queue[i].id === id) this.queue.splice(i, 1)
  }

  private pump(): void {
    if (this.stopped) return
    for (let i = 0; i < this.queue.length; i += 1) {
      const job = this.queue[i]
      if (job.step === 'parse' && this.parseLane < PARSE_CONCURRENCY) {
        this.queue.splice(i, 1)
        i -= 1
        this.parseLane += 1
        void this.runParse(job)
          .then((finished) => {
            // A parse that produced a structure hands the paper to the other
            // lane; the running slot is still held here, so it is queued after.
            if (finished && !this.stopped)
              this.queue.push({ id: job.id, step: 'translate', model: '' })
          })
          .finally(() => {
            this.parseLane -= 1
            this.pump()
          })
        continue
      }
      if (job.step === 'translate' && this.translateLane < TRANSLATE_CONCURRENCY) {
        this.queue.splice(i, 1)
        i -= 1
        this.translateLane += 1
        void this.runTranslate(job).finally(() => {
          this.translateLane -= 1
          this.pump()
        })
      }
    }
  }

  // --- parse --------------------------------------------------------------

  /** Resolves true when the paper now has a structure and can be translated. */
  private async runParse(job: Job): Promise<boolean> {
    const id = job.id
    const stored = await this.store.readMeta(id).catch(() => null)
    if (!stored) return false
    const controller = new AbortController()
    this.running.set(id, { ...job, controller })
    try {
      const token = await this.options.mineruKey()
      if (!token) throw new MineruError(NO_MINERU_KEY, 'auth')
      // A batch id on disk means the upload already happened: continue asking
      // about that batch rather than uploading the PDF a second time.
      let batchId = stored.job?.batchId
      if (!batchId) {
        const started = await startParse({
          pdfPath: this.store.sourcePath(id),
          paperId: id,
          token,
          ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
          baseUrl: this.baseUrl()
        })
        batchId = started.batchId
        // Written before the wait: a quit while polling must not lose the batch.
        await this.mutate(id, (current) => ({
          ...current,
          job: { ...current.job, step: 'parse', batchId }
        }))
      }
      const outcome = await pollBatch(batchId, {
        token,
        ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
        baseUrl: this.baseUrl(),
        intervalMs: this.options.pollMs ?? pollInterval(),
        sleep: (ms) => this.waiter.sleep(ms, controller.signal),
        signal: controller.signal,
        onProgress: (progress) => {
          void this.progress(id, parseProgress(progress))
        }
      })
      // A poll that answers `done` in the same tick as a quit must not carry the
      // step on: the zip download and install write into the library the next
      // launch is already using, and two installs of one paper collide.
      if (controller.signal.aborted) return false
      const zip = await downloadZip(outcome.result!.full_zip_url!, {
        ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
        token
      })
      if (controller.signal.aborted) return false
      await installMineruZip(this.store, id, zip)
      const mineru = await readMineruResult(this.store, id)
      if (!mineru) throw new Error('MinerU 结果不完整')
      await this.progress(id, progressOf('structure', 0))
      const { doc, units } = parseStructure({
        paperId: id,
        contentList: mineru.contentList,
        layout: mineru.layout
      })
      await this.store.writeDoc(doc)
      await this.mutate(id, (current) => ({
        ...afterParse(current, doc.front.title, doc.front.authors),
        job: { step: 'translate', units: units.length }
      }))
      return true
    } catch (error) {
      if (controller.signal.aborted) return false
      await this.fail(stored, 'parse', error)
      return false
    } finally {
      this.release(id)
    }
  }

  // --- translate ----------------------------------------------------------

  private async runTranslate(job: Job): Promise<void> {
    const id = job.id
    const stored = await this.store.readMeta(id).catch(() => null)
    if (!stored) return
    const controller = new AbortController()
    this.running.set(id, { ...job, controller })
    const batcher = new TranslationBatcher((entries, tableHeaders) => {
      this.options.emit({
        type: 'translation',
        paperId: id,
        entries,
        ...(Object.keys(tableHeaders).length ? { tableHeaders } : {})
      })
    })
    try {
      const doc = await this.store.readDoc(id)
      if (!doc) {
        // The structure is gone (a crash between the two writes): parse again.
        await this.fail(stored, 'parse', '正文没有生成')
        return
      }
      const units = unitsOf(doc)
      const settings = await this.options.settings()
      if (controller.signal.aborted) return
      const resolved = await this.options.resolveModel(settings)
      if (!resolved) throw new Error('没有可用的翻译模型')
      const translator =
        this.options.translator?.(doc, units) ??
        createModelTranslator({
          provider: resolved.provider,
          model: resolved.model,
          apiKey: resolved.apiKey,
          cacheModel: `${resolved.provider.id}:${resolved.model}`,
          log: this.log
        })
      const translation = await this.store.readTranslation(id)
      const known = settledEntries(translation)
      // `progress` on the row is the reader's only sign of how far a translation
      // has come, and it is written on the same queue as the failure so it can
      // never overwrite the failure that came after it.
      let done = Object.values(known).filter((entry) => entry.status === 'done').length
      void this.progress(id, progressOf('translate', done, units.length))
      const result = await runTranslation({
        doc,
        units,
        translator,
        cacheDir: join(this.store.paperDir(id), 'cache'),
        cacheModel: `${resolved.provider.id}:${resolved.model}`,
        signal: controller.signal,
        known,
        force: job.blockIds,
        sleep: (ms) => this.waiter.sleep(ms),
        ...(this.options.retryBaseMs !== undefined ? { retryBaseMs: this.options.retryBaseMs } : {}),
        onUnit: (unit, entry) => {
          batcher.push(
            entry,
            unit.kind === 'table header' && unit.tableHeader
              ? { source: unit.tableHeader, text: entry.text }
              : undefined
          )
          if (entry.status === 'done') {
            done += 1
            if (done % 4 === 0) void this.progress(id, progressOf('translate', done, units.length))
          }
        },
        log: this.log
      })
      batcher.flush()
      if (controller.signal.aborted) return
      const merged: PaperTranslation = {
        paperId: id,
        blocks: { ...translation.blocks, ...result.entries },
        tableHeaders: { ...translation.tableHeaders, ...result.tableHeaders },
        model: `${resolved.provider.id}:${resolved.model}`
      }
      if (controller.signal.aborted) return
      await this.store.writeTranslation(merged)
      await this.mutate(id, (current) => ({
        ...afterTranslation(current, result, units.length),
        job: { step: 'translate', units: units.length }
      }))
    } catch (error) {
      batcher.flush()
      if (controller.signal.aborted) return
      await this.fail(stored, 'translate', error)
    } finally {
      this.release(id)
    }
  }

  // --- persistence --------------------------------------------------------

  private emitMeta(meta: StoredMeta | PaperMeta): void {
    const { job: _job, ...visible } = meta as StoredMeta
    this.options.emit({ type: 'meta', paperId: visible.id, meta: visible })
  }

  /**
   * Every meta write for one paper goes through its own queue, and a queued
   * change is applied to whatever the meta is when it runs — not to a copy
   * taken earlier. Without both, a progress report that lands after a failure
   * would write `parsing` back over `failed`, and the row would never show the
   * reason it stopped.
   */
  private metaQueue = new Map<string, Promise<void>>()

  private mutate(id: string, change: (meta: StoredMeta) => StoredMeta | null): Promise<void> {
    const previous = this.metaQueue.get(id) ?? Promise.resolve()
    const operation = previous
      .catch(() => undefined)
      .then(async () => {
        // A disposed service writes nothing: a step that was still in flight
        // when the app quit must not land on top of the next launch's state.
        if (this.stopped) return
        const current = await this.store.readMeta(id).catch(() => null)
        if (!current) return
        const next = change(current)
        if (!next) return
        await this.store.writeMeta(next)
        this.emitMeta(next)
      })
    this.metaQueue.set(id, operation)
    void operation.then(
      () => {
        if (this.metaQueue.get(id) === operation) this.metaQueue.delete(id)
      },
      () => {
        if (this.metaQueue.get(id) === operation) this.metaQueue.delete(id)
      }
    )
    return operation
  }


  private progress(id: string, progress: PaperMeta['progress']): Promise<void> {
    if (!progress) return Promise.resolve()
    return this.mutate(id, (current) => ({ ...current, progress }))
  }

  /** A failed step: the reason is redacted and kept out of the key's reach. */
  private async fail(_stored: StoredMeta, step: 'parse' | 'translate', error: unknown): Promise<void> {
    const secret = await this.options.mineruKey().catch(() => '')
    const raw = error instanceof Error ? error.message : String(error)
    const reason = redact(raw, secret).slice(0, 300) || '未知原因'
    await this.mutate(_stored.id, (current) => {
      const next = failure(current, step, reason)
      // A MinerU batch that failed cannot be asked again: the retry uploads the
      // PDF afresh. Only a batch that is still running is worth continuing.
      return step === 'parse' ? { ...next, job: { step: 'parse' } } : next
    })
  }
}

function isId(id: unknown): boolean {
  return typeof id === 'string' && /^[a-f0-9]{16}$/.test(id)
}

/** The units a stored doc produces; the doc is the only authority. */
function unitsOf(doc: PaperDoc): PaperUnit[] {
  return buildUnits(doc)
}

/**
 * Which provider and model translate papers: the settings choice, or the main
 * preset's model. Pure — the key is resolved by the caller, which is the only
 * layer that may touch Electron's secret store.
 */
export function translationTarget(
  settings: Settings
): { provider: Provider; model: string } | null {
  const chosen = settings.paperTranslateModel
  const preset = settings.presets.find((item) => item.id === settings.mainPresetId)
  const providerId = chosen?.providerId || preset?.providerId || ''
  const model = chosen?.model || preset?.model || ''
  if (!providerId || !model) return null
  const provider = settings.providers.find((item) => item.id === providerId)
  return provider ? { provider, model } : null
}
