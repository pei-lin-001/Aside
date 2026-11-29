import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { PaperDoc, PaperTranslationEntry, PaperUnit } from '../../shared/paper.ts'
import { cacheKey } from './cache.ts'
import type { GlossaryEntry } from './normalize.ts'
import {
  buildGlossaryMessages,
  buildTranslationMessages,
  formatGlossary,
  glossarySource,
  parseGlossary,
  PROMPT_VERSION,
  relevantGlossary,
  type PromptMessage
} from './prompt.ts'
import { protectText, restoreText, validatePlaceholders } from './protect.ts'
import { localizedCaptionLabel, sanitizeTranslation } from './translateText.ts'

/**
 * The translation pass over one paper.
 *
 * The model is a function, not a client: `translator(messages)` is supplied by
 * the caller, so this module never imports a provider, a key or Electron. What
 * it owns is the bookkeeping that makes the pass resumable: every unit's answer
 * is cached under a content-addressed key, a unit that fails is marked while the
 * rest of the paper goes on, and a finished pass is a list of entries rather
 * than a mutated document, so a caller can persist exactly what changed.
 */

export type Translator = (messages: PromptMessage[], signal?: AbortSignal) => Promise<string>

export interface TranslateOptions {
  doc: PaperDoc
  units: PaperUnit[]
  translator: Translator
  /** Content-addressed cache folder; `null` keeps everything in memory only. */
  cacheDir: string | null
  /** The model these entries are filed under: `provider:model`. */
  cacheModel: string
  signal?: AbortSignal
  /** Called as units settle, in whatever order they settle. */
  onUnit?: (unit: PaperUnit, entry: PaperTranslationEntry) => void
  /** Entries to keep as they are: a resumed pass, or a re-run of only failures. */
  known?: Record<string, PaperTranslationEntry>
  /** Re-translate these even when an entry exists and is not failed. */
  force?: string[]
  concurrency?: number
  log?: (line: string) => void
  /** Attempts per unit and their backoff; a test sets both to run fast. */
  attempts?: number
  retryBaseMs?: number
  /** The clock the backoff waits on, so a disposing service can wake it. */
  sleep?: (ms: number) => Promise<void>
  /**
   * A last opinion on a finished unit, after placeholders validated. Returning
   * a reason marks the unit failed with that reason; used for the table-header
   * and caption shapes a raw string cannot be trusted to keep.
   */
  check?: (unit: PaperUnit, text: string) => string | null
}

export interface TranslationResult {
  entries: Record<string, PaperTranslationEntry>
  tableHeaders: Record<string, string>
  glossary: GlossaryEntry[]
  /** Units this pass attempted and that came out `done`. */
  translated: number
  /** Units served from the cache, the glossary included. */
  cacheHits: number
  glossaryError: string | null
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

async function withRetry<T>(
  fn: () => Promise<T>,
  attempts = 3,
  baseMs = 500,
  wait: (ms: number) => Promise<void> = sleep
): Promise<T> {
  let last: unknown
  for (let index = 0; index < attempts; index += 1) {
    try {
      return await fn()
    } catch (error) {
      last = error
      if (index < attempts - 1) await wait(baseMs * 2 ** index)
    }
  }
  throw last
}

/**
 * A bounded pool that keeps the source order on the way out. Four lanes is the
 * experiment's number: enough that one stalled unit does not hold the pass, few
 * enough that a provider's rate limit is not hit in the first second.
 */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  if (!items.length) return results
  let next = 0
  const lanes = Math.max(1, Math.min(items.length, Math.floor(limit) || 1))
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      for (;;) {
        const index = next
        next += 1
        if (index >= items.length) return
        results[index] = await fn(items[index], index)
      }
    })
  )
  return results
}

export function maxOutputTokens(source: string): number {
  const estimate = Math.ceil(String(source ?? '').length / 4)
  return Math.min(8192, Math.max(256, estimate * 3))
}

function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 80) || 'x'
}

/** A cache file name that cannot escape the folder, whatever the model id holds. */
function cacheFile(cacheDir: string, paperId: string, key: string): string {
  return join(cacheDir, safeSegment(paperId), `${key}.json`)
}

interface CacheEntry {
  key: string
  text: string
  at: string
}

async function readCache(cacheDir: string, paperId: string, key: string): Promise<string | null> {
  try {
    const raw = JSON.parse(await readFile(cacheFile(cacheDir, paperId, key), 'utf8')) as CacheEntry
    return typeof raw?.text === 'string' ? raw.text : null
  } catch {
    return null
  }
}

async function writeCache(
  cacheDir: string,
  paperId: string,
  key: string,
  text: string
): Promise<void> {
  const file = cacheFile(cacheDir, paperId, key)
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(
    temporary,
    JSON.stringify({ key, text, at: new Date().toISOString() } satisfies CacheEntry, null, 2)
  )
  await rename(temporary, file)
}

/**
 * The glossary is one extra call per paper, cached like a unit. A failure here
 * costs consistency of terms, not the paper, so it is recorded and ignored.
 */
async function collectGlossary(
  doc: PaperDoc,
  translator: Translator,
  cacheDir: string | null,
  cacheModel: string,
  signal: AbortSignal | undefined,
  result: TranslationResult,
  attempt: <T>(fn: () => Promise<T>) => Promise<T>
): Promise<GlossaryEntry[]> {
  const source = glossarySource(doc)
  const key = cacheKey({ source, kind: 'glossary', model: cacheModel, promptVersion: PROMPT_VERSION })
  if (cacheDir) {
    const cached = await readCache(cacheDir, doc.paperId, key)
    if (cached) {
      result.cacheHits += 1
      return parseGlossary(cached)
    }
  }
  try {
    const text = await attempt(() => translator(buildGlossaryMessages(doc), signal))
    if (cacheDir) await writeCache(cacheDir, doc.paperId, key, text)
    return parseGlossary(text)
  } catch (error) {
    if (signal?.aborted) return []
    result.glossaryError = error instanceof Error ? error.message : String(error)
    return []
  }
}

/**
 * How a finished unit reaches the page: the label goes back where the reader
 * expects it (`图 3.` for a caption, `I.` for a heading), and the text takes the
 * last shape-check before it is stored.
 */
export function assembleUnitText(unit: PaperUnit, translated: string): string {
  const text = sanitizeTranslation(translated)
  if (unit.kind === 'figure caption' || unit.kind === 'table caption' || unit.kind === 'code caption')
    return [localizedCaptionLabel(unit.label), text].filter(Boolean).join(' ')
  if (unit.kind === 'heading') return [unit.label, text].filter(Boolean).join(' ')
  return text
}

/**
 * One pass over a paper. Units whose entry is already `done` (and not forced)
 * are copied through untouched; everything else is attempted.
 */
export async function runTranslation({
  doc,
  units,
  translator,
  cacheDir,
  cacheModel,
  signal,
  onUnit = () => undefined,
  known = {},
  force = [],
  concurrency = 4,
  log = () => undefined,
  check,
  attempts = 3,
  retryBaseMs = 500,
  sleep: wait = sleep
}: TranslateOptions): Promise<TranslationResult> {
  const attempt = <T>(fn: () => Promise<T>): Promise<T> =>
    withRetry(fn, attempts, retryBaseMs, wait)
  const result: TranslationResult = {
    entries: {},
    tableHeaders: {},
    glossary: [],
    translated: 0,
    cacheHits: 0,
    glossaryError: null
  }
  const forced = new Set(force)
  const todo: PaperUnit[] = []
  for (const unit of units) {
    const existing = known[unit.id]
    if (existing?.status === 'done' && existing.text && !forced.has(unit.id)) {
      result.entries[unit.id] = existing
      if (unit.kind === 'table header' && unit.tableHeader)
        result.tableHeaders[unit.tableHeader] = existing.text
      continue
    }
    todo.push(unit)
  }

  result.glossary = await collectGlossary(
    doc,
    translator,
    cacheDir,
    cacheModel,
    signal,
    result,
    attempt
  )

  await mapPool(todo, concurrency, async (unit) => {
    if (signal?.aborted) return undefined
    const protectedSource = protectText(unit.source)
    const key = cacheKey({
      source: unit.source,
      context: unit.context ?? '',
      sectionPath: unit.sectionPath ?? [],
      glossary: formatGlossary(relevantGlossary(result.glossary, unit.source)),
      model: cacheModel,
      kind: unit.kind,
      promptVersion: PROMPT_VERSION
    })
    let translated: string | null = null
    let fromCache = false
    if (cacheDir) {
      const cached = await readCache(cacheDir, doc.paperId, key)
      if (cached) {
        translated = cached
        fromCache = true
        result.cacheHits += 1
      }
    }
    if (translated === null) {
      const messages = buildTranslationMessages({
        source: protectedSource.text,
        glossary: result.glossary,
        sectionPath: unit.sectionPath,
        previous: unit.context,
        strict: false,
        kind: unit.kind
      })
      try {
        translated = await attempt(() => translator(messages, signal))
      } catch (error) {
        if (signal?.aborted) return undefined
        const entry: PaperTranslationEntry = {
          unitId: unit.id,
          text: '',
          status: 'failed',
          error: `request: ${error instanceof Error ? error.message : String(error)}`,
          at: Date.now()
        }
        result.entries[unit.id] = entry
        onUnit(unit, entry)
        return undefined
      }
    }

    let validation = validatePlaceholders(translated, protectedSource.tokens)
    // A miss on a fresh answer is worth one strict retry. A cache entry was only
    // written after it validated, so a miss there means the token set changed.
    if (!validation.ok && !fromCache) {
      const strictMessages = buildTranslationMessages({
        source: protectedSource.text,
        glossary: result.glossary,
        sectionPath: unit.sectionPath,
        previous: unit.context,
        strict: true,
        kind: unit.kind
      })
      try {
        const retried = await attempt(() => translator(strictMessages, signal))
        const retryValidation = validatePlaceholders(retried, protectedSource.tokens)
        if (retryValidation.ok) {
          translated = retried
          validation = retryValidation
        } else {
          validation = retryValidation
        }
      } catch {
        // The first answer stays; its validation is still the failed one.
      }
    }

    if (!validation.ok) {
      const entry: PaperTranslationEntry = {
        unitId: unit.id,
        text: '',
        status: 'failed',
        error: 'placeholders',
        at: Date.now()
      }
      result.entries[unit.id] = entry
      onUnit(unit, entry)
      return undefined
    }

    const text = assembleUnitText(unit, restoreText(translated, protectedSource.tokens))
    const reason = check?.(unit, text) ?? null
    if (reason) {
      const entry: PaperTranslationEntry = {
        unitId: unit.id,
        text,
        status: 'failed',
        error: reason,
        at: Date.now()
      }
      result.entries[unit.id] = entry
      onUnit(unit, entry)
      return undefined
    }

    if (!fromCache && cacheDir) await writeCache(cacheDir, doc.paperId, key, translated)
    const entry: PaperTranslationEntry = { unitId: unit.id, text, status: 'done', at: Date.now() }
    result.entries[unit.id] = entry
    result.translated += 1
    if (unit.kind === 'table header' && unit.tableHeader) result.tableHeaders[unit.tableHeader] = text
    log(`[translate] ${fromCache ? 'cache' : 'call '} ${unit.kind.padEnd(14)} ${unit.id}`)
    onUnit(unit, entry)
    return undefined
  })

  // Units that never ran (an aborted pass) keep whatever they had before.
  for (const unit of units) {
    if (!result.entries[unit.id] && known[unit.id]) result.entries[unit.id] = known[unit.id]
  }
  return result
}
