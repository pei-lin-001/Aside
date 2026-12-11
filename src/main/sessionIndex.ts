import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DocRef, Session, SessionMeta, Usage, UsageRecord } from '../shared/types.ts'
import { referencedAttachmentIds } from '../shared/attachments.ts'
import { normalizeDocRef, sessionProjectId } from '../shared/docRef.ts'
import { collectUsageEntries } from '../shared/usageRecords.ts'
import { readJSONFile, writeJSONText } from './atomicJson.ts'
import { mapLimit } from './limited.ts'

/**
 * `sessions/index.json` — the facts the rail, the usage page, the attachment GC
 * and the data page need, so none of them parses every conversation. It is
 * derived data: delete it and the next read rebuilds it from the session files.
 * The file's mtime and size are stored beside each entry, and a cheap readdir +
 * stat pass on every read re-parses only what changed — which is what makes a
 * crash between a session write and an index write harmless.
 */

export const INDEX_FILE = 'index.json'
// Bumped from 1 when entries gained `doc`, and from 2 when they gained
// `pinnedAt`: an entry is re-parsed only when its file's mtime or size changes,
// so an old row would otherwise never grow the field. A new number is one full
// rebuild at start.
export const INDEX_VERSION = 4
/** The suffix a session file carries; the index file itself is not a session. */
const SESSION_SUFFIX = '.json'
const SESSION_ID = /^[A-Za-z0-9_-]+$/
const ATTACHMENT_ID = /^[a-f0-9]{64}$/
const CONCURRENCY = 8

/** One answer's usage without its session id: the entry already names the session. */
export type IndexedUsageRecord = Omit<UsageRecord, 'sessionId'>

export interface IndexedSession {
  id: string
  title: string
  updatedAt: number
  /** Present when pinned; the rail orders pinned rows first. */
  pinnedAt?: number
  projectId?: string
  /** The document this session is an aside about, when it has one. */
  doc?: DocRef
  /** Set on a paper's own conversation, which the rail does not list. */
  paper?: { paperId: string }
  /** Set on a manuscript's own conversation, which the rail does not list either. */
  manuscript?: { projectId: string; folder: string }
  usage?: Usage
  /**
   * Node id → that answer's usage. Keyed by node, not appended, so a retried
   * answer (which replaces its node's usage on disk) replaces this row too.
   */
  usageRecords: Record<string, IndexedUsageRecord>
  /** Content addresses the session's nodes reference, for the GC pass. */
  attachmentIds: string[]
  /** The file these facts were read from. Either changing means "parse again". */
  mtimeMs: number
  size: number
}

interface IndexFile {
  version: number
  sessions: Record<string, IndexedSession>
}

export interface IndexedRead {
  entries: Map<string, IndexedSession>
  /** False when some file could not be read: the GC must not treat it as empty. */
  complete: boolean
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** `{ paper }` when the value names a paper, else undefined; junk drops out. */
function paperOf(raw: unknown): { paper: { paperId: string } } | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const paperId = (raw as Record<string, unknown>).paperId
  return typeof paperId === 'string' && paperId ? { paper: { paperId } } : undefined
}

/** `{ manuscript }` when the value names a manuscript, else undefined. */
function manuscriptOf(
  raw: unknown
): { manuscript: { projectId: string; folder: string } } | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { projectId, folder } = raw as Record<string, unknown>
  return typeof projectId === 'string' && projectId && typeof folder === 'string' && folder
    ? { manuscript: { projectId, folder } }
    : undefined
}

/** The entry a saved session produces, computed from the object already in hand. */
export function indexEntry(
  session: Session,
  file: { mtimeMs: number; size: number }
): IndexedSession {
  const usageRecords: Record<string, IndexedUsageRecord> = {}
  for (const { nodeId, record } of collectUsageEntries(session)) {
    const { sessionId: _session, ...rest } = record
    usageRecords[nodeId] = rest
  }
  // A file document carries its project, so the project cascade finds these
  // sessions without the renderer having to copy the id onto them.
  const projectId = sessionProjectId(session)
  // Validated even though `saveSession()` already refuses a bad doc: this also
  // runs over hand-edited files in `reconcile()`, before any read-back.
  const doc = normalizeDocRef(session.doc)
  return {
    id: session.id,
    title: typeof session.title === 'string' ? session.title : '',
    updatedAt: finite(session.updatedAt) ? session.updatedAt : 0,
    ...(finite(session.pinnedAt) ? { pinnedAt: session.pinnedAt } : {}),
    ...(projectId ? { projectId } : {}),
    ...(doc ? { doc } : {}),
    ...(paperOf(session.paper) ?? {}),
    ...(manuscriptOf(session.manuscript) ?? {}),
    ...(session.usage ? { usage: session.usage } : {}),
    usageRecords,
    attachmentIds: [...referencedAttachmentIds(session)],
    mtimeMs: file.mtimeMs,
    size: file.size
  }
}

/** What `session:list` returns, from the entry instead of the file. */
export function sessionMeta(entry: IndexedSession): SessionMeta {
  return {
    id: entry.id,
    title: entry.title,
    updatedAt: entry.updatedAt,
    ...(entry.pinnedAt !== undefined ? { pinnedAt: entry.pinnedAt } : {}),
    ...(entry.projectId ? { projectId: entry.projectId } : {}),
    ...(entry.doc ? { doc: entry.doc } : {}),
    ...(entry.paper ? { paper: entry.paper } : {}),
    ...(entry.manuscript ? { manuscript: entry.manuscript } : {}),
    ...(entry.usage ? { usage: entry.usage } : {})
  }
}

/** The entry's answers as the usage page reads them, session id put back. */
export function entryUsage(entry: IndexedSession): UsageRecord[] {
  const out: UsageRecord[] = []
  for (const record of Object.values(entry.usageRecords)) {
    out.push({ ...record, sessionId: entry.id })
  }
  return out
}

function cleanRecord(raw: unknown): IndexedUsageRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (!finite(value.at)) return null
  const record: IndexedUsageRecord = { at: value.at }
  if (typeof value.model === 'string') record.model = value.model
  if (typeof value.providerId === 'string') record.providerId = value.providerId
  if (typeof value.presetId === 'string') record.presetId = value.presetId
  if (finite(value.input)) record.input = value.input
  if (finite(value.output)) record.output = value.output
  if (finite(value.cached)) record.cached = value.cached
  if (finite(value.cacheWrite)) record.cacheWrite = value.cacheWrite
  return record
}

/** A stored entry, trusted only as far as its shape is known; junk drops out. */
function cleanEntry(id: string, raw: unknown): IndexedSession | null {
  if (!SESSION_ID.test(id) || !raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (value.id !== id) return null
  if (typeof value.title !== 'string') return null
  if (!finite(value.updatedAt) || !finite(value.mtimeMs) || !finite(value.size)) return null
  if (!value.usageRecords || typeof value.usageRecords !== 'object') return null
  if (!Array.isArray(value.attachmentIds)) return null
  const usageRecords: Record<string, IndexedUsageRecord> = {}
  for (const [nodeId, record] of Object.entries(value.usageRecords)) {
    const clean = cleanRecord(record)
    if (clean && nodeId) usageRecords[nodeId] = clean
  }
  // A damaged doc is dropped alone: the rest of the row is still the list's.
  const doc = normalizeDocRef(value.doc)
  return {
    id,
    title: value.title,
    updatedAt: value.updatedAt,
    ...(finite(value.pinnedAt) ? { pinnedAt: value.pinnedAt } : {}),
    ...(typeof value.projectId === 'string' && value.projectId
      ? { projectId: value.projectId }
      : {}),
    ...(doc ? { doc } : {}),
    ...(paperOf(value.paper) ?? {}),
    ...(manuscriptOf(value.manuscript) ?? {}),
    ...(value.usage && typeof value.usage === 'object' ? { usage: value.usage as Usage } : {}),
    usageRecords,
    attachmentIds: value.attachmentIds.filter(
      (item): item is string => typeof item === 'string' && ATTACHMENT_ID.test(item)
    ),
    mtimeMs: value.mtimeMs,
    size: value.size
  }
}

/** A stored index, or null when its version or shape means "rebuild me". */
export function readIndexFile(stored: unknown): Map<string, IndexedSession> | null {
  if (!stored || typeof stored !== 'object') return null
  const file = stored as IndexFile
  if (file.version !== INDEX_VERSION) return null
  if (!file.sessions || typeof file.sessions !== 'object' || Array.isArray(file.sessions))
    return null
  const entries = new Map<string, IndexedSession>()
  for (const [id, raw] of Object.entries(file.sessions)) {
    const entry = cleanEntry(id, raw)
    if (entry) entries.set(id, entry)
  }
  return entries
}

/**
 * One userData/sessions folder, read through the index. Safe to call from
 * anywhere in main: every operation runs against the same in-memory map, disk
 * writes are serialised, and a read reconciles first so a stale or missing
 * index only ever costs a re-parse.
 */
export class SessionIndexer {
  private readonly dir: string
  private readonly path: string
  private entries = new Map<string, IndexedSession>()
  private opening: Promise<void> | null = null
  private reconciling: Promise<IndexedRead> | null = null
  private writes: Promise<void> = Promise.resolve()
  private dirty = false
  /** Serialised entries by id: one save replaces one entry, not the whole file. */
  private cached = new Map<string, { entry: IndexedSession; text: string }>()
  /** Files parsed and found not to be sessions (a renamed or restored copy). */
  private foreign = new Map<string, { mtimeMs: number; size: number }>()
  /** How many session files this instance has parsed, for the benchmark. */
  parses = 0
  /** How many times the index file was written, for the benchmark. */
  writeCount = 0

  constructor(dir: string) {
    this.dir = dir
    this.path = join(dir, INDEX_FILE)
  }

  /** The entries as they stand after checking every file on disk. */
  load(): Promise<IndexedRead> {
    this.reconciling ??= this.reconcile().finally(() => {
      this.reconciling = null
    })
    return this.reconciling
  }

  /**
   * After a session file was written by this process. Deliberately does not
   * reconcile: the caller just wrote this file, and parsing every other one
   * because of it would make each save cost a folder scan. The next read
   * checks all files as usual.
   */
  async saved(session: Session): Promise<void> {
    await this.open()
    const info = await stat(join(this.dir, `${session.id}${SESSION_SUFFIX}`)).catch(() => null)
    if (info) this.entries.set(session.id, indexEntry(session, info))
    // The file is the truth: a delete that already ran must not be undone.
    else if (!this.entries.delete(session.id)) return
    this.dirty = true
    await this.write()
  }

  /** After a session file was deleted by this process. */
  async deleted(id: string): Promise<void> {
    await this.deletedMany([id])
  }

  /** One update and one index write for a bulk delete. */
  async deletedMany(ids: string[]): Promise<void> {
    await this.open()
    let changed = false
    for (const id of ids) {
      changed = this.entries.delete(id) || changed
      this.foreign.delete(`${id}${SESSION_SUFFIX}`)
    }
    if (!changed) return
    this.dirty = true
    await this.write()
  }

  /**
   * Reads the index file once, without touching the session files. A save may
   * land while a reconcile is scanning (main is single-threaded but the awaits
   * interleave); the next read's stat pass heals whichever entry is older.
   */
  private open(): Promise<void> {
    this.opening ??= (async () => {
      const stored = await readJSONFile<unknown>(this.path, null).catch(() => null)
      const loaded = readIndexFile(stored)
      if (loaded) {
        this.entries = loaded
        this.cached.clear()
      }
      // Missing, corrupt, half-written or another version: the next reconcile
      // rebuilds every entry and its write replaces the file.
      else this.dirty = true
    })()
    return this.opening
  }

  private async reconcile(): Promise<IndexedRead> {
    await this.open()

    let names: string[]
    try {
      names = (await readdir(this.dir)).filter(
        (name) => name.endsWith(SESSION_SUFFIX) && name !== INDEX_FILE
      )
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      if (this.entries.size) {
        this.entries.clear()
        this.dirty = true
      }
      await this.write()
      return { entries: this.entries, complete: true }
    }

    const files = await mapLimit(names, CONCURRENCY, async (name) => {
      const id = name.slice(0, -SESSION_SUFFIX.length)
      const info = await stat(join(this.dir, name)).then(
        (value) => ({ value, missing: false }),
        (error: NodeJS.ErrnoException) => ({ value: null, missing: error.code === 'ENOENT' })
      )
      return { name, id, info: info.value, missing: info.missing }
    })

    let complete = true
    const seen = new Set<string>()
    const present = new Set<string>()
    const stale: { name: string; id: string; mtimeMs: number; size: number }[] = []
    for (const file of files) {
      if (!file.info) {
        // A file that vanished between readdir and stat is gone; one we cannot
        // look at keeps its old entry and keeps the GC from deleting anything.
        if (file.missing) continue
        seen.add(file.id)
        complete = false
        continue
      }
      seen.add(file.id)
      present.add(file.name)
      const entry = this.entries.get(file.id)
      if (entry && entry.mtimeMs === file.info.mtimeMs && entry.size === file.info.size) continue
      const foreign = this.foreign.get(file.name)
      if (foreign && foreign.mtimeMs === file.info.mtimeMs && foreign.size === file.info.size)
        continue
      stale.push({ name: file.name, id: file.id, mtimeMs: file.info.mtimeMs, size: file.info.size })
    }

    for (const id of [...this.entries.keys()]) {
      if (seen.has(id)) continue
      this.entries.delete(id)
      this.dirty = true
    }
    for (const name of [...this.foreign.keys()]) if (!present.has(name)) this.foreign.delete(name)

    const parsed = await mapLimit(stale, CONCURRENCY, async (file) => {
      this.parses += 1
      try {
        const session = await readJSONFile<Session | null>(join(this.dir, file.name), null)
        if (!session || typeof session !== 'object' || session.id !== file.id)
          return { ...file, kind: 'foreign' as const }
        return { ...file, kind: 'session' as const, session }
      } catch {
        return { ...file, kind: 'failed' as const }
      }
    })

    for (const file of parsed) {
      if (file.kind === 'session') {
        this.entries.set(file.id, indexEntry(file.session, file))
        this.foreign.delete(file.name)
        this.dirty = true
      } else if (file.kind === 'foreign') {
        this.foreign.set(file.name, { mtimeMs: file.mtimeMs, size: file.size })
        if (this.entries.delete(file.id)) this.dirty = true
      } else {
        // Unreadable now: keep an older entry (it may still be right) and never
        // let the GC read "no attachments" out of a file it could not read.
        complete = false
      }
    }

    await this.write()
    return { entries: this.entries, complete }
  }

  /**
   * Writes the map as it stands. A failure is not surfaced: the index is
   * derived data and the next read reconciles from the files anyway, so a
   * failed housekeeping write must never fail a save.
   */
  private write(): Promise<void> {
    if (!this.dirty) return Promise.resolve()
    this.dirty = false
    // Entries are replaced, never mutated, so a cached string stays current
    // for its object. One save re-serialises one entry; the rest of a 0.6 MB
    // index is reused instead of stringified again.
    const parts: string[] = []
    for (const [id, entry] of this.entries) {
      const cached = this.cached.get(id)
      const text = cached?.entry === entry ? cached.text : JSON.stringify(entry)
      if (cached?.entry !== entry) this.cached.set(id, { entry, text })
      parts.push(`${JSON.stringify(id)}:${text}`)
    }
    for (const id of [...this.cached.keys()]) if (!this.entries.has(id)) this.cached.delete(id)
    // Compact, and the same bytes JSON.stringify would write: machine-read data.
    const text = `{"version":${INDEX_VERSION},"sessions":{${parts.join(',')}}}`
    const run = this.writes.catch(() => undefined).then(async () => {
      try {
        await writeJSONText(this.path, text)
        this.writeCount += 1
      } catch {
        this.dirty = true
      }
    })
    this.writes = run
    return run
  }
}
