import type { Note, Session } from './types'

/**
 * Notes are the reader's own words, kept with the conversation but outside its
 * thread tree: `contextMessages` never looks here, so nothing jotted down can
 * reach a model. These helpers are pure so the store and the tests can share
 * the same rules.
 */

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const byTime = (a: Note, b: Note) =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * Anything the file may hold: absent (a conversation saved before notes
 * existed), unreadable, or a list written by hand. Bad entries are dropped
 * rather than repaired, and the list comes back oldest first.
 */
export function normalizeNotes(raw: unknown): Note[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const notes: Note[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const note = entry as Partial<Note>
    const id = typeof note.id === 'string' ? note.id.trim() : ''
    const text = typeof note.text === 'string' ? note.text : ''
    if (!id || seen.has(id) || !text.trim()) continue
    const createdAt = finite(note.createdAt)
      ? note.createdAt
      : finite(note.updatedAt)
        ? note.updatedAt
        : 0
    seen.add(id)
    notes.push({
      id,
      text,
      createdAt,
      updatedAt: finite(note.updatedAt) ? note.updatedAt : createdAt
    })
  }
  return notes.sort(byTime)
}

/** A session as it is read from disk, with its notes in a known shape. */
export function normalizeSessionNotes(session: Session): Session {
  return { ...session, notes: normalizeNotes(session.notes) }
}

export function addNote(notes: Note[] | undefined, note: Note): Note[] {
  return normalizeNotes([...(notes ?? []), note])
}

/** Returns the same list when the note is gone, so callers can skip a save. */
export function editNote(
  notes: Note[] | undefined,
  id: string,
  text: string,
  now: number
): Note[] {
  const list = notes ?? []
  if (!list.some((note) => note.id === id)) return list
  return list.map((note) => (note.id === id ? { ...note, text, updatedAt: now } : note))
}

export function removeNote(notes: Note[] | undefined, id: string): Note[] {
  const list = notes ?? []
  return list.some((note) => note.id === id) ? list.filter((note) => note.id !== id) : list
}

/** A selection as a markdown quote: one `>` line per selected line. */
export function quoteSelection(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n')
  if (lines.length === 1 && !lines[0]) return ''
  return lines.map((line) => (line.trim() ? `> ${line.trimEnd()}` : '>')).join('\n')
}

/**
 * The draft with the selection quoted at its end. Always appending keeps the
 * reader's own words intact wherever the caret happened to be; the two trailing
 * newlines are the empty line the caret belongs on.
 */
export function quoteInto(draft: string, selection: string): string {
  const quote = quoteSelection(selection)
  if (!quote) return draft
  const separator = !draft
    ? ''
    : draft.endsWith('\n\n')
      ? ''
      : draft.endsWith('\n')
        ? '\n'
        : '\n\n'
  return `${draft}${separator}${quote}\n\n`
}

/** A short stamp: the time for today, the date for anything older. */
export function noteStamp(at: number, now = Date.now()): string {
  const date = new Date(at)
  if (!Number.isFinite(at) || Number.isNaN(date.getTime())) return ''
  const today = new Date(now)
  const pad = (value: number) => String(value).padStart(2, '0')
  if (
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  )
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (date.getFullYear() === today.getFullYear())
    return `${date.getMonth() + 1}月${date.getDate()}日`
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}
