/**
 * Version history for a manuscript: snapshots on disk and the rules that
 * decide how long they stay.
 *
 * A snapshot is one gzipped JSON file inside `<draft>/.history/`:
 *
 *   <ISO time with colons → dashes>-<reason>.json.gz
 *   { version: 1, at, reason, manuscript: { schemaVersion, doc }, references }
 *
 * `manuscript` is `document.json`'s shape and `references` is
 * `references.json`'s, so a snapshot is exactly what the folder contained at
 * that moment. Images are not copied: `assets/` is content-addressed and never
 * overwritten, so `image.src` in the snapshot still points at the same bytes.
 *
 * Writes are atomic (temp file then rename) and serialised per draft, so two
 * saves at the same moment cannot leave a half-written `.json.gz`. The same
 * content as the newest snapshot is not written again, and every write is
 * followed by `pruneSnapshots`.
 *
 * This module runs in the main process only (Node: crypto, fs, zlib). The
 * comparing of two manuscripts is in `src/shared/writing/diff/`, which the
 * renderer also uses.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { gunzip, gzip } from 'node:zlib'

import {
  parseManuscript,
  SCHEMA_VERSION,
  serializeManuscript,
  type Manuscript,
  type ManuscriptFile,
  type Reference
} from '../../../shared/writing/schema/json.ts'

export type SnapshotReason =
  | 'auto'
  | 'before-suggestions'
  | 'before-import'
  | 'export'
  | 'manual'
  | 'before-restore'

/**
 * What the window may ask for. `before-suggestions` and `export` belong to the
 * rewrite and export flows; this build takes versions on its own saves, before a
 * restore and when a draft arrives.
 */
export type RequestedSnapshotReason = 'auto' | 'before-restore' | 'before-import' | 'manual'

export interface SnapshotMeta {
  /** File name without `.json.gz`. */
  id: string
  /** ISO timestamp. */
  at: string
  reason: SnapshotReason
  /** Body words: Chinese by character, Western text by word. */
  words: number
}

interface SnapshotFile {
  version: 1
  at: string
  reason: SnapshotReason
  manuscript: ManuscriptFile
  references: Reference[]
}

const REASONS: SnapshotReason[] = [
  'auto',
  'before-suggestions',
  'before-import',
  'export',
  'manual',
  'before-restore'
]

const HISTORY_DIR = '.history'
const SUFFIX = '.json.gz'
const VERSION = 1
const DAY_MS = 24 * 60 * 60 * 1000
const AUTO_LIMIT = 200

function historyDir(draftDir: string): string {
  return join(draftDir, HISTORY_DIR)
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Writes a snapshot unless the newest readable one already holds the same
 * manuscript and references. `auto` throttling belongs to the caller.
 */
export function takeSnapshot(
  draftDir: string,
  data: { manuscript: Manuscript; references: Reference[] },
  reason: SnapshotReason
): Promise<SnapshotMeta | null> {
  return enqueue(draftDir, () => takeSnapshotNow(draftDir, data, reason))
}

// ---------------------------------------------------------------------------
// Autosave throttling
// ---------------------------------------------------------------------------

/**
 * How long after an `auto` snapshot the next one may be written.
 *
 * The editor debounces a save by 800 ms, so a reader typing steadily saves
 * every ~1.6 s. Without a floor here every one of those saves would be its own
 * version, and an hour of writing would fill `.history/` with hundreds of
 * near-identical snapshots whose retention policy then has to throw most away.
 * Three minutes keeps a version per real pause in the writing, which is what a
 * reader means by "the version before I rewrote that section".
 */
export const AUTO_SNAPSHOT_INTERVAL = 3 * 60 * 1000

/**
 * Whether an autosave is allowed to write a snapshot now.
 *
 * Pure, so the rule can be read and tested without a disk: `auto` is throttled
 * by `AUTO_SNAPSHOT_INTERVAL` from the newest snapshot of any kind (a restore or
 * an import just took a version of its own, so the auto one would be a copy),
 * and every other reason is always allowed — those are the versions a reader
 * asked for or is about to overwrite.
 *
 * `newestAt` is the newest snapshot's ISO time, or null when the folder has
 * none. A clock that went backwards (a laptop woken with a wrong date) reads as
 * "too soon", which is the safe direction: it can only lose an auto version,
 * never overwrite a kept one.
 */
export function shouldSnapshot(
  reason: SnapshotReason,
  newestAt: string | null,
  now: number,
  interval = AUTO_SNAPSHOT_INTERVAL
): boolean {
  if (reason !== 'auto') return true
  if (!newestAt) return true
  const last = Date.parse(newestAt)
  if (!Number.isFinite(last)) return true
  return now - last >= interval
}

/**
 * Takes an `auto` snapshot only if the throttle allows it.
 *
 * Reads the newest snapshot's time from the listing, which already skips
 * corrupt files; that is one directory read per save, not a decompression. The
 * content comparison inside `takeSnapshot` still runs afterwards, so a save that
 * changed nothing writes nothing even after the interval.
 */
export async function takeAutoSnapshot(
  draftDir: string,
  data: { manuscript: Manuscript; references: Reference[] },
  now: number = Date.now()
): Promise<SnapshotMeta | null> {
  const newest = (await listSnapshots(draftDir))[0]?.at ?? null
  if (!shouldSnapshot('auto', newest, now)) return null
  return takeSnapshot(draftDir, data, 'auto')
}

/** Newest first. Unreadable or corrupt files are skipped, never thrown. */
export async function listSnapshots(draftDir: string): Promise<SnapshotMeta[]> {
  const entries = await scanSnapshots(draftDir, false)
  return entries.map(({ id, at, reason, words }) => ({ id, at, reason, words }))
}

/** One snapshot, parsed back into the same shape the editor saves. */
export async function readSnapshot(
  draftDir: string,
  id: string
): Promise<{ manuscript: Manuscript; references: Reference[] }> {
  const path = snapshotPath(draftDir, id)
  let payload: SnapshotFile
  try {
    payload = await readPayload(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('快照不存在或已被清理')
    throw new Error('快照已损坏')
  }
  const checked = validatePayload(payload)
  if (!checked) throw new Error('快照已损坏')
  try {
    const manuscript = parseManuscript(checked.manuscript, checked.references)
    return { manuscript, references: manuscript.references }
  } catch {
    throw new Error('快照已损坏')
  }
}

/**
 * Applies the retention policy and deletes what falls outside it.
 *
 * - Every snapshot whose reason is not `auto` is kept.
 * - `auto`: younger than 24 h all kept; 24 h–30 days, the last one per UTC day;
 *   older than 30 days, the last one per ISO week (UTC).
 * - At most 200 `auto` snapshots survive; the newest ones win.
 *
 * Names this module did not write are ignored; a corrupt file with a valid
 * name is still housekept. Returns how many files were deleted.
 */
export async function pruneSnapshots(draftDir: string, now: Date = new Date()): Promise<number> {
  // The name carries the time and reason, so pruning never has to decompress
  // a snapshot — and a corrupt file with a valid name is still housekept.
  const entries = await scanNames(draftDir)
  const nowMs = now.getTime()
  const keep = new Set<string>()
  const days = new Set<string>()
  const weeks = new Set<string>()
  let autoKept = 0

  for (const entry of entries) {
    if (entry.reason !== 'auto') {
      keep.add(entry.id)
      continue
    }
    const age = nowMs - Date.parse(entry.at)
    if (age < DAY_MS) {
      keep.add(entry.id)
      autoKept += 1
      continue
    }
    if (age <= 30 * DAY_MS) {
      const day = new Date(entry.at).toISOString().slice(0, 10)
      if (days.has(day)) continue
      days.add(day)
    } else {
      const week = isoWeekKey(new Date(entry.at))
      if (weeks.has(week)) continue
      weeks.add(week)
    }
    keep.add(entry.id)
    autoKept += 1
  }

  if (autoKept > AUTO_LIMIT) {
    let seen = 0
    for (const entry of entries) {
      if (entry.reason !== 'auto' || !keep.has(entry.id)) continue
      seen += 1
      // `entries` is newest first, so everything past the 200th is oldest.
      if (seen > AUTO_LIMIT) keep.delete(entry.id)
    }
  }

  let deleted = 0
  for (const entry of entries) {
    if (keep.has(entry.id)) continue
    try {
      await rm(entry.path, { force: true })
      deleted += 1
    } catch {
      // A file someone else removed is already gone; nothing to report.
    }
  }
  return deleted
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

const queues = new Map<string, Promise<unknown>>()
let tempCounter = 0

/** Serialises every write of one draft, so two saves cannot interleave. */
function enqueue<T>(draftDir: string, operation: () => Promise<T>): Promise<T> {
  const key = resolve(draftDir)
  const previous = queues.get(key) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(operation)
  queues.set(key, next)
  const cleanup = (): void => {
    if (queues.get(key) === next) queues.delete(key)
  }
  void next.then(cleanup, cleanup)
  return next
}

async function takeSnapshotNow(
  draftDir: string,
  data: { manuscript: Manuscript; references: Reference[] },
  reason: SnapshotReason
): Promise<SnapshotMeta | null> {
  if (!REASONS.includes(reason)) throw new Error('未知的快照原因')

  const document = serializeManuscript(data.manuscript).document
  const references = data.references
  const hash = contentHash(document, references)
  const latest = (await scanSnapshots(draftDir, true))[0]
  if (latest?.hash === hash) return null

  const dir = historyDir(draftDir)
  await mkdir(dir, { recursive: true })
  const words = countWords(document.doc)

  let at = new Date()
  let id = snapshotId(at, reason)
  let path = join(dir, `${id}${SUFFIX}`)
  while (await exists(path)) {
    at = new Date(at.getTime() + 1)
    id = snapshotId(at, reason)
    path = join(dir, `${id}${SUFFIX}`)
  }

  const payload: SnapshotFile = { version: VERSION, at: at.toISOString(), reason, manuscript: document, references }
  tempCounter += 1
  const temp = join(dir, `.${id}.${process.pid}.${tempCounter}.tmp`)
  try {
    await writeFile(temp, await gzipBuffer(Buffer.from(JSON.stringify(payload), 'utf8')))
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }

  // Housekeeping must not turn a saved snapshot into a rejected save.
  await pruneSnapshots(draftDir).catch(() => 0)
  return { id, at: at.toISOString(), reason, words }
}

function snapshotId(at: Date, reason: SnapshotReason): string {
  // ISO's colons are not portable in file names; dashes keep the id sortable.
  return `${at.toISOString().replace(/:/g, '-')}-${reason}`
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

interface ScanEntry {
  id: string
  at: string
  reason: SnapshotReason
  words: number
  path: string
  /** Empty unless the caller asked for it. */
  hash: string
}

interface NameEntry {
  id: string
  at: string
  reason: SnapshotReason
  path: string
}

/** Names only: what pruning needs, without reading any snapshot. */
async function scanNames(draftDir: string): Promise<NameEntry[]> {
  const dir = historyDir(draftDir)
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const entries: NameEntry[] = []
  for (const name of names) {
    if (!name.endsWith(SUFFIX)) continue
    const id = name.slice(0, -SUFFIX.length)
    const parsed = parseSnapshotId(id)
    if (!parsed) continue
    entries.push({ id, at: parsed.at, reason: parsed.reason, path: join(dir, name) })
  }
  entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id))
  return entries
}

/**
 * `<ISO time with colons as dashes>-<reason>`. Returns null for a name this
 * module did not write, so pruning never touches foreign files.
 */
function parseSnapshotId(id: string): { at: string; reason: SnapshotReason } | null {
  for (const reason of REASONS) {
    const suffix = `-${reason}`
    if (!id.endsWith(suffix)) continue
    const stamp = id.slice(0, -suffix.length)
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2}(?:\.\d+)?Z)$/.exec(stamp)
    if (!match) continue
    const at = new Date(`${match[1]}:${match[2]}:${match[3]}`)
    if (Number.isFinite(at.getTime())) return { at: at.toISOString(), reason }
  }
  return null
}

async function scanSnapshots(draftDir: string, withHash: boolean): Promise<ScanEntry[]> {
  const dir = historyDir(draftDir)
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }

  const entries: ScanEntry[] = []
  for (const name of names) {
    if (!name.endsWith(SUFFIX)) continue
    const id = name.slice(0, -SUFFIX.length)
    if (!validId(id)) continue
    const path = join(dir, name)
    try {
      const payload = await readPayload(path)
      const checked = validatePayload(payload)
      if (!checked) continue
      entries.push({
        id,
        at: checked.at,
        reason: checked.reason,
        words: countWords(checked.manuscript.doc),
        path,
        hash: withHash ? contentHash(checked.manuscript, checked.references) : ''
      })
    } catch {
      // A corrupt snapshot is invisible to the list; `readSnapshot` reports it.
    }
  }
  entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id))
  return entries
}

interface CheckedPayload {
  at: string
  reason: SnapshotReason
  manuscript: ManuscriptFile
  references: unknown[]
}

function validatePayload(value: unknown): CheckedPayload | null {
  if (!value || typeof value !== 'object') return null
  const payload = value as Record<string, unknown>
  if (payload.version !== VERSION) return null
  if (typeof payload.at !== 'string' || !Number.isFinite(Date.parse(payload.at))) return null
  if (!isReason(payload.reason)) return null
  if (!payload.manuscript || typeof payload.manuscript !== 'object') return null
  const manuscript = payload.manuscript as Record<string, unknown>
  if (manuscript.schemaVersion !== SCHEMA_VERSION) return null
  if (!manuscript.doc || typeof manuscript.doc !== 'object') return null
  if (!Array.isArray(payload.references)) return null
  return {
    at: payload.at,
    reason: payload.reason,
    manuscript: payload.manuscript as ManuscriptFile,
    references: payload.references
  }
}

async function readPayload(path: string): Promise<SnapshotFile> {
  const bytes = await readFile(path)
  const json = await gunzipBuffer(bytes)
  return JSON.parse(json.toString('utf8')) as SnapshotFile
}

function snapshotPath(draftDir: string, id: string): string {
  if (!validId(id)) throw new Error('无效的快照编号')
  const dir = historyDir(draftDir)
  const path = join(dir, `${id}${SUFFIX}`)
  if (!resolve(path).startsWith(`${resolve(dir)}${sep}`)) throw new Error('无效的快照编号')
  return path
}

/** Only a plain file name inside `.history/`; no separators, no `..`. */
function validId(id: string): boolean {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 200 &&
    id !== '.' &&
    id !== '..' &&
    !id.startsWith('.') &&
    !id.includes('/') &&
    !id.includes('\\') &&
    !id.includes('\0')
  )
}

function isReason(value: unknown): value is SnapshotReason {
  return typeof value === 'string' && (REASONS as string[]).includes(value)
}

// ---------------------------------------------------------------------------
// Hashing and word count
// ---------------------------------------------------------------------------

/**
 * The same manuscript with references' keys in a different order is the same
 * content; the hash must say so. Only the manuscript bytes and references are
 * hashed — the timestamp and reason are metadata, not content.
 */
function contentHash(manuscript: ManuscriptFile, references: unknown[]): string {
  return createHash('sha256').update(canonicalJson({ manuscript, references })).digest('hex')
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const text = JSON.stringify(value)
    return text === undefined ? 'null' : text
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

const TEXT_BLOCKS = new Set(['paragraph', 'heading', 'title', 'figure_caption', 'table_caption', 'code_block'])

/**
 * Chinese by character, Western text by word. Punctuation and whitespace do
 * not count. The state is kept across a text block's inline nodes, so a word
 * split by a bold mark is still one word; a new block resets it.
 */
function countWords(doc: unknown): number {
  let words = 0

  const countText = (node: { type?: string; text?: string; content?: unknown[] }): void => {
    let inWord = false
    const visit = (current: unknown): void => {
      if (!current || typeof current !== 'object') return
      const item = current as { type?: string; text?: string; content?: unknown[] }
      if (item.type === 'text' && typeof item.text === 'string') {
        for (const char of item.text) {
          if (isCJK(char)) {
            words += 1
            inWord = false
          } else if (/[\p{L}\p{M}\p{N}]/u.test(char)) {
            if (!inWord) {
              words += 1
              inWord = true
            }
          } else {
            inWord = false
          }
        }
        return
      }
      if (Array.isArray(item.content)) for (const child of item.content) visit(child)
    }
    visit(node)
  }

  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const item = node as { type?: string; content?: unknown[] }
    if (item.type && TEXT_BLOCKS.has(item.type)) {
      countText(item as { type?: string; text?: string; content?: unknown[] })
      return
    }
    if (Array.isArray(item.content)) for (const child of item.content) visit(child)
  }

  visit(doc)
  return words
}

function isCJK(char: string): boolean {
  return /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/.test(char)
}

function isoWeekKey(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const weekday = day.getUTCDay() || 7
  day.setUTCDate(day.getUTCDate() + 4 - weekday)
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((day.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7)
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------
// zlib, promisified
// ---------------------------------------------------------------------------

function gzipBuffer(data: Buffer): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    gzip(data, (error, result) => (error ? reject(error) : resolvePromise(result)))
  })
}

function gunzipBuffer(data: Buffer): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    gunzip(data, (error, result) => (error ? reject(error) : resolvePromise(result)))
  })
}
