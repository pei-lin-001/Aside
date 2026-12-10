import { mkdir, readFile, readdir, rename, stat, unlink, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { moveJSONFile } from './atomicJson.ts'

/**
 * Deleted conversations wait here instead of disappearing: the reader has one
 * notice's lifetime to undo, and even after that a file stays recoverable by
 * hand for a month. This module is pure filesystem (no Electron) so the move,
 * the restore and the sweep can be tested in a temp folder.
 */

export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
const TRASH_SUFFIX = '.json'
const TRASH_NAME = /^([A-Za-z0-9_-]+)\.(\d+)\.json$/

export function trashDir(userData: string): string {
  return join(userData, 'trash')
}

/** The deletion time is in the name and on the file's mtime; either reads it back. */
export function trashFileName(id: string, deletedAt: number): string {
  return `${id}.${Math.floor(deletedAt)}${TRASH_SUFFIX}`
}

export function parseTrashFileName(name: string): { id: string; deletedAt: number } | null {
  const match = TRASH_NAME.exec(name)
  if (!match) return null
  const deletedAt = Number(match[2])
  if (!Number.isFinite(deletedAt)) return null
  return { id: match[1], deletedAt }
}

/**
 * Moves one session file into the trash. The mtime is set to the deletion time
 * too, so a file copied out and back (or edited by hand) still answers "how old
 * is this" without opening it.
 */
export async function moveToTrash(
  sessionPath: string,
  dir: string,
  id: string,
  now: number
): Promise<string> {
  await mkdir(dir, { recursive: true })
  const target = join(dir, trashFileName(id, now))
  await moveJSONFile(sessionPath, target)
  await utimes(target, now / 1000, now / 1000).catch(() => undefined)
  return target
}

/** Every trashed copy of an id, newest first. */
async function copiesOf(dir: string, id: string): Promise<{ path: string; deletedAt: number }[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  const out: { path: string; deletedAt: number }[] = []
  for (const name of names) {
    const parsed = parseTrashFileName(name)
    if (!parsed || parsed.id !== id) continue
    out.push({ path: join(dir, name), deletedAt: parsed.deletedAt })
  }
  return out.sort((a, b) => b.deletedAt - a.deletedAt)
}

/**
 * Puts the newest trashed copy of `id` back and returns its parsed JSON. Null
 * when the id has no copy left; a copy whose JSON is unreadable stays in the
 * trash rather than being lost by a failed restore.
 */
export async function restoreFromTrash(
  sessionsDir: string,
  dir: string,
  id: string
): Promise<unknown | null> {
  const [newest] = await copiesOf(dir, id)
  if (!newest) return null
  const raw = await readFile(newest.path, 'utf8')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  await mkdir(sessionsDir, { recursive: true })
  await rename(newest.path, join(sessionsDir, `${id}${TRASH_SUFFIX}`))
  return parsed
}

/**
 * Removes trashed files older than the retention. Age is the file's mtime,
 * which `moveToTrash` stamps: a reader (or a test) changing the deletion time
 * is changing exactly what this reads. Returns the ids that were swept.
 */
export async function cleanTrash(
  dir: string,
  now: number,
  maxAge = TRASH_RETENTION_MS
): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  const swept: string[] = []
  for (const name of names) {
    const parsed = parseTrashFileName(name)
    if (!parsed) continue
    const info = await stat(join(dir, name)).catch(() => null)
    if (!info) continue
    if (now - info.mtimeMs <= maxAge) continue
    await unlink(join(dir, name)).catch(() => undefined)
    swept.push(parsed.id)
  }
  return swept
}
