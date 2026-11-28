import type { ModelMeta } from '../shared/types'
import { JSONReadError, readJSONFile, writeJSONFile } from './atomicJson.ts'

const CACHE_VERSION = 1
const CACHE_KEY = /^[a-f0-9]{64}$/
const MAX_VALUES = 64
const MAX_VALUE_LENGTH = 128

interface StoredModelMeta extends ModelMeta {
  updatedAt: number
}

interface StoredCapabilityFile {
  version: 1
  entries: Record<string, StoredModelMeta>
}

export interface ModelCapabilityStorage {
  load(): Promise<Record<string, ModelMeta>>
  /** Passing null removes an entry after a definitive "no thinking levels" refresh. */
  save(cacheKey: string, meta: ModelMeta | null): Promise<void>
}

export interface ResolveModelCapabilityOptions {
  /** Bypass both memory and disk, then replace the stored result if the refresh succeeds. */
  refresh?: boolean
}

function normalizeMeta(meta: ModelMeta | null | undefined): ModelMeta | null {
  if (!meta) return null
  const clean: ModelMeta = {}
  if (Array.isArray(meta.values)) {
    const values: string[] = []
    for (const raw of meta.values) {
      if (typeof raw !== 'string') continue
      const value = raw.trim()
      if (!value || value.length > MAX_VALUE_LENGTH || values.includes(value)) continue
      values.push(value)
      if (values.length === MAX_VALUES) break
    }
    if (values.length) clean.values = values
  }
  if (typeof meta.default === 'string' && clean.values?.includes(meta.default))
    clean.default = meta.default
  if (Number.isSafeInteger(meta.contextLength) && (meta.contextLength ?? 0) > 0)
    clean.contextLength = meta.contextLength
  if (typeof meta.vision === 'boolean') clean.vision = meta.vision
  return clean.values || clean.contextLength || clean.vision !== undefined ? clean : null
}

function contextLength(meta: ModelMeta): number | undefined {
  return Number.isSafeInteger(meta.contextLength) && (meta.contextLength ?? 0) > 0
    ? meta.contextLength
    : undefined
}

function contextOnlyMeta(meta: ModelMeta): ModelMeta | null {
  return normalizeMeta({ ...meta, values: undefined })
}

/** A response can confirm the window or vision without saying anything about thinking. */
function mergePartialMeta(previous: ModelMeta | null | undefined, partial: ModelMeta): ModelMeta | null {
  const merged: ModelMeta = previous ? { ...previous } : {}
  const length = contextLength(partial)
  if (length) merged.contextLength = length
  if (typeof partial.vision === 'boolean') merged.vision = partial.vision
  return merged.values || merged.contextLength || merged.vision !== undefined ? merged : null
}

function parseStoredFile(raw: unknown): Record<string, ModelMeta> {
  if (!raw || typeof raw !== 'object') return {}
  const file = raw as Partial<StoredCapabilityFile>
  if (file.version !== CACHE_VERSION || !file.entries || typeof file.entries !== 'object') return {}

  const entries: Record<string, ModelMeta> = {}
  for (const [cacheKey, value] of Object.entries(file.entries)) {
    if (!CACHE_KEY.test(cacheKey) || !value || typeof value !== 'object') continue
    const meta = normalizeMeta(value as ModelMeta)
    if (meta) entries[cacheKey] = meta
  }
  return entries
}

/**
 * On-disk cache for model-declared capabilities. The file contains only a
 * one-way scope hash and explicit level metadata, never a provider URL, model,
 * or credential. Read and write errors are optional data: they degrade to a
 * cache miss while the caller keeps working.
 */
export class JSONModelCapabilityStorage implements ModelCapabilityStorage {
  private entries: Promise<Record<string, ModelMeta>> | null = null
  private writeQueue: Promise<void> = Promise.resolve()
  /** A file we could not read is not an empty file; never overwrite it blind. */
  private readFailed = false
  private readonly path: string
  private readonly onError: (error: unknown) => void

  constructor(
    path: string,
    onError: (error: unknown) => void = () => undefined
  ) {
    this.path = path
    this.onError = onError
  }

  async load(): Promise<Record<string, ModelMeta>> {
    return { ...(await this.loadOnce()) }
  }

  save(cacheKey: string, meta: ModelMeta | null): Promise<void> {
    const operation = this.writeQueue.catch(() => undefined).then(async () => {
      const current = await this.loadOnce()
      if (this.readFailed) return
      const next = { ...current }
      const clean = normalizeMeta(meta)
      if (clean) next[cacheKey] = clean
      else if (meta === null) delete next[cacheKey]
      else return

      const stored: StoredCapabilityFile = {
        version: CACHE_VERSION,
        entries: Object.fromEntries(
          Object.entries(next).map(([key, value]) => [
            key,
            { ...value, updatedAt: Date.now() }
          ])
        )
      }
      await writeJSONFile(this.path, stored, 0o600)
      this.entries = Promise.resolve(next)
    })
    this.writeQueue = operation.then(
      () => undefined,
      () => undefined
    )
    return operation
  }

  private loadOnce(): Promise<Record<string, ModelMeta>> {
    if (!this.entries) {
      this.entries = readJSONFile<unknown>(this.path, null)
        .then(parseStoredFile)
        .catch((error) => {
          // Junk bytes get repaired by the next successful probe; a file we were
          // not allowed to read may still hold every other provider's entries.
          this.readFailed = !(error instanceof JSONReadError && error.kind === 'corrupt')
          this.onError(error)
          return {}
        })
    }
    return this.entries
  }
}

/**
 * In-memory layer shared by the app, backed by the optional persistent store.
 * Only a probe that returns explicit values is stored. Thrown failures preserve
 * any previous successful result. A partial contextLength response merges with
 * confirmed levels; an explicit no-thinking result is cached only for this
 * process and is not written to disk.
 */
export class ModelCapabilityCache {
  private readonly cache = new Map<string, ModelMeta | null>()
  private readonly pending = new Map<string, Promise<ModelMeta | null>>()
  private loaded: Promise<void> | null = null
  private readonly storage?: ModelCapabilityStorage
  private readonly onPersistenceError: (error: unknown) => void

  constructor(
    storage?: ModelCapabilityStorage,
    onPersistenceError: (error: unknown) => void = () => undefined
  ) {
    this.storage = storage
    this.onPersistenceError = onPersistenceError
  }

  async resolve(
    cacheKey: string,
    probe: () => Promise<ModelMeta | null>,
    options: ResolveModelCapabilityOptions = {}
  ): Promise<ModelMeta | null> {
    await this.load()

    const refresh = options.refresh === true
    if (!refresh && this.cache.has(cacheKey)) return this.cache.get(cacheKey) ?? null

    const existing = this.pending.get(cacheKey)
    if (existing) {
      if (!refresh) return existing
      await existing.catch(() => undefined)
    }

    const request = this.run(cacheKey, probe, refresh)
    this.pending.set(cacheKey, request)
    try {
      return await request
    } finally {
      if (this.pending.get(cacheKey) === request) this.pending.delete(cacheKey)
    }
  }

  private async load(): Promise<void> {
    if (!this.storage) return
    if (!this.loaded)
      this.loaded = this.storage
        .load()
        .then((entries) => {
          for (const [key, meta] of Object.entries(entries)) {
            if (!this.cache.has(key)) this.cache.set(key, normalizeMeta(meta))
          }
        })
        .catch((error) => {
          this.onPersistenceError(error)
        })
    await this.loaded
  }

  private async run(
    cacheKey: string,
    probe: () => Promise<ModelMeta | null>,
    refresh: boolean
  ): Promise<ModelMeta | null> {
    const previous = this.cache.get(cacheKey)
    const meta = await probe()

    if (meta === null) {
      this.cache.set(cacheKey, null)
      if (refresh) await this.persist(cacheKey, null)
      return null
    }

    if (Array.isArray(meta.values)) {
      const clean = normalizeMeta(meta)
      if (clean?.values) {
        this.cache.set(cacheKey, clean)
        await this.persist(cacheKey, clean)
        return clean
      }

      // An explicit empty values array means "thinking is unsupported". Keep
      // any independently confirmed window or vision, but never the old levels.
      const cleared = contextOnlyMeta(meta)
      this.cache.set(cacheKey, cleared)
      if (refresh) await this.persist(cacheKey, null)
      return cleared
    }

    // Some Ollama responses publish only the window and the model's modalities.
    // That is partial truth, not evidence that discovered thinking levels vanished.
    const merged = mergePartialMeta(previous, meta)
    if (!merged) throw new Error('模型能力探测没有返回可用信息。')
    this.cache.set(cacheKey, merged)
    const cleanMerged = normalizeMeta(merged)
    if (cleanMerged) await this.persist(cacheKey, cleanMerged)
    return merged
  }

  private async persist(cacheKey: string, meta: ModelMeta | null) {
    if (!this.storage) return
    try {
      await this.storage.save(cacheKey, meta)
    } catch (error) {
      // Persistence is an optimisation. The current result remains usable and
      // will simply be probed again after a restart if this write failed.
      this.onPersistenceError(error)
    }
  }
}
