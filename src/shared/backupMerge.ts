import { normalizeNote } from './notes.ts'
import { normalizeSession } from './sessionSchema.ts'
import type { Note, Project, Session } from './types.ts'

/**
 * Reading a backup back into the library.
 *
 * The file the settings page exports is the only shape this accepts: the app
 * marker, an optional version, then whole sessions, notes and projects as the
 * app writes them. Anything else is refused as a whole — a half-imported
 * backup is worse than a refused one.
 */

export const BACKUP_APP = '旁问'
/** The export format's own number. Sessions carry their separate schema. */
export const BACKUP_VERSION = 1

export interface Backup {
  version: number
  sessions: Session[]
  notes: Note[]
  projects: Project[]
}

export type BackupRead = { ok: true; backup: Backup } | { ok: false; error: string }

const SESSION_ID = /^[A-Za-z0-9_-]+$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const failed = (error: string): BackupRead => ({ ok: false, error })

function sessionOf(value: unknown): Session | null {
  if (!isRecord(value)) return null
  const id = value.id
  if (typeof id !== 'string' || !SESSION_ID.test(id) || id === 'index') return null
  if (typeof value.title !== 'string') return null
  if (!finite(value.createdAt) || !finite(value.updatedAt)) return null
  if (!isRecord(value.nodes) || !isRecord(value.threads)) return null
  const main = value.mainThreadId
  if (typeof main !== 'string' || !isRecord(value.threads[main])) return null
  // Every node this app writes has these fields; a file missing them is not an
  // export, even when `normalizeSession` could paper over it.
  for (const [key, node] of Object.entries(value.nodes)) {
    if (!isRecord(node) || node.id !== key) return null
    if (node.role !== 'user' && node.role !== 'assistant') return null
    if (typeof node.content !== 'string') return null
  }
  const session = normalizeSession(value)
  if (!session || session.id !== id) return null
  for (const thread of Object.values(session.threads)) {
    for (const nodeId of thread.nodeIds) if (!isRecord(value.nodes[nodeId])) return null
  }
  return session
}

function noteOf(value: unknown): Note | null {
  if (!isRecord(value)) return null
  if (typeof value.id !== 'string' || !SESSION_ID.test(value.id)) return null
  if (typeof value.title !== 'string' || typeof value.text !== 'string') return null
  if (!finite(value.createdAt) || !finite(value.updatedAt)) return null
  const note = normalizeNote(value)
  return note && note.id === value.id ? note : null
}

function projectOf(value: unknown): Project | null {
  if (!isRecord(value)) return null
  if (typeof value.id !== 'string' || !SESSION_ID.test(value.id)) return null
  if (typeof value.name !== 'string' || !value.name.trim()) return null
  // The folder need not exist on this machine; a path that is not absolute
  // was not written by this app.
  if (typeof value.root !== 'string' || !value.root.startsWith('/')) return null
  if (!finite(value.createdAt)) return null
  return { id: value.id, name: value.name, root: value.root, createdAt: value.createdAt }
}

function listOf<T>(raw: unknown, read: (value: unknown) => T | null): T[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const out: T[] = []
  for (const value of raw) {
    const item = read(value)
    if (!item) return null
    out.push(item)
  }
  return out
}

/**
 * Validates a parsed backup file. A missing `version` reads as 1: the first
 * exports had no number, and they were exactly this shape. A newer number is
 * refused rather than partially understood.
 */
export function parseBackup(raw: unknown): BackupRead {
  if (!isRecord(raw)) return failed('备份文件不是 JSON 对象')
  if (raw.app !== BACKUP_APP) return failed('不是旁问的备份文件')
  const version = raw.version === undefined ? 1 : raw.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return failed('备份版本无效')
  if (version > BACKUP_VERSION) return failed('备份来自更新版本的旁问')
  const sessions = listOf(raw.sessions, sessionOf)
  if (!sessions) return failed('备份里的对话格式无效')
  const notes = listOf(raw.notes, noteOf)
  if (!notes) return failed('备份里的笔记格式无效')
  const projects = listOf(raw.projects, projectOf)
  if (!projects) return failed('备份里的项目格式无效')
  return { ok: true, backup: { version, sessions, notes, projects } }
}

export interface MergePlan<T> {
  add: T[]
  /** Entries whose id was already present, counting duplicates inside the file. */
  skipped: number
}

/**
 * Ids already in the library are left alone; so is a second copy of the same
 * id inside one backup (first one wins). Nothing is ever overwritten.
 */
export function mergeById<T extends { id: string }>(
  incoming: readonly T[],
  existing: Iterable<string>
): MergePlan<T> {
  const have = new Set(existing)
  const add: T[] = []
  let skipped = 0
  for (const item of incoming) {
    if (have.has(item.id)) {
      skipped += 1
      continue
    }
    have.add(item.id)
    add.push(item)
  }
  return { add, skipped }
}
