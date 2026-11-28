import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Note, NoteSummary } from '../shared/types.ts'
import {
  noteMatches,
  noteSummary,
  normalizeNote,
  sortNotes,
  sortSummaries
} from '../shared/notes.ts'
import { deleteJSONFile, readJSONFile, writeJSONFile } from './atomicJson.ts'
import { mapLimit } from './limited.ts'

/**
 * One file per note, like the conversations: autosave rewrites only the note
 * being written, a file that will not parse is skipped, and the list carries
 * rows rather than bodies so the notebook's first read stays small.
 */

const NOTE_SUFFIX = '.json'
const CONCURRENCY = 8

export function notePath(dir: string, id: string): string {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id))
    throw new Error('笔记 id 格式无效')
  return join(dir, `${id}${NOTE_SUFFIX}`)
}

/** Every note with its body, newest writing first. */
export async function listNotes(dir: string): Promise<Note[]> {
  let files: string[]
  try {
    files = await readdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const notes = await mapLimit(
    files.filter((file) => file.endsWith(NOTE_SUFFIX)),
    CONCURRENCY,
    async (file) => {
      const stored = await readJSONFile<unknown>(join(dir, file), null).catch(() => null)
      const note = normalizeNote(stored)
      // A renamed or restored copy is not a note for this id.
      return note && note.id === file.slice(0, -NOTE_SUFFIX.length) ? note : null
    }
  )
  return sortNotes(notes.filter((note): note is Note => note !== null))
}

/** The rows the notebook lists: two lines and a stamp each, no bodies. */
export async function listNoteSummaries(dir: string): Promise<NoteSummary[]> {
  return sortSummaries((await listNotes(dir)).map(noteSummary))
}

/**
 * One note with its body. A missing file is `null`; a damaged one throws, so
 * the editor can say the read failed instead of pretending the note is gone.
 */
export async function getNote(dir: string, id: string): Promise<Note | null> {
  const stored = await readJSONFile<unknown>(notePath(dir, id), null)
  const note = normalizeNote(stored)
  return note && note.id === id ? note : null
}

/** Rows whose title or body contains the query; the body never leaves main. */
export async function searchNotes(dir: string, query: string): Promise<NoteSummary[]> {
  const needle = query.trim()
  if (!needle) return listNoteSummaries(dir)
  const notes = await listNotes(dir)
  return sortSummaries(notes.filter((note) => noteMatches(note, needle)).map(noteSummary))
}

export async function saveNote(dir: string, note: Note): Promise<void> {
  const clean = normalizeNote(note)
  if (!clean) throw new Error('笔记格式无效')
  await writeJSONFile(notePath(dir, clean.id), clean)
}

export async function deleteNote(dir: string, id: string): Promise<void> {
  await deleteJSONFile(notePath(dir, id))
}
