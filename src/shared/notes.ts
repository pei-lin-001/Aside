import type { Note, NoteSummary } from './types'

/**
 * The reader's notebook: notes of their own, kept beside the conversations
 * rather than inside one. `contextMessages` never looks here, so nothing jotted
 * down can reach a model. Everything in this module is pure so the store, the
 * window and the tests share the same rules.
 */

/** The prefix the first version used for its one unsaved draft per conversation. */
export const DRAFT_PREFIX = 'study-note-draft:'

/** Shown where a note has neither a title nor a first line worth repeating. */
export const UNTITLED = '未命名'

/** Which notebook page is open: this conversation's notes, or every note. */
export type NoteScope = 'session' | 'all'

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/**
 * A time as stored, or null when it is not one a Date can hold.
 *
 * A hand-edited file can carry a finite number outside the Date range, which
 * would throw when the list formats it.
 */
const storedTime = (value: unknown): number | null =>
  finite(value) && !Number.isNaN(new Date(value).getTime()) ? value : null

/**
 * One note as it may come from disk: absent fields, junk, or a hand-edited
 * file. An empty note is allowed — a new note exists before it has words.
 */
export function normalizeNote(raw: unknown): Note | null {
  if (!raw || typeof raw !== 'object') return null
  const entry = raw as Partial<Note>
  const id = typeof entry.id === 'string' ? entry.id.trim() : ''
  if (!id) return null
  const createdAt = storedTime(entry.createdAt) ?? 0
  const updatedAt = storedTime(entry.updatedAt) ?? createdAt
  const sessionId =
    typeof entry.sessionId === 'string' && entry.sessionId.trim()
      ? entry.sessionId.trim()
      : undefined
  return {
    id,
    title: typeof entry.title === 'string' ? entry.title : '',
    text: typeof entry.text === 'string' ? entry.text : '',
    ...(sessionId ? { sessionId } : {}),
    createdAt,
    updatedAt
  }
}

/** What the file may hold; bad entries are dropped rather than repaired. */
export function normalizeNotes(raw: unknown): Note[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const notes: Note[] = []
  for (const entry of raw) {
    const note = normalizeNote(entry)
    if (!note || seen.has(note.id)) continue
    seen.add(note.id)
    notes.push(note)
  }
  return sortNotes(notes)
}

/** Newest writing first; the tie-breaks only matter for equal timestamps. */
function newerFirst(a: { updatedAt: number; createdAt: number; id: string }, b: typeof a): number {
  return (
    b.updatedAt - a.updatedAt ||
    b.createdAt - a.createdAt ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  )
}

export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort(newerFirst)
}

export function sortSummaries(rows: NoteSummary[]): NoteSummary[] {
  return [...rows].sort(newerFirst)
}

/** A note has nothing worth keeping yet: no title and no body. */
export const isEmptyNote = (note: Note): boolean =>
  !note.title.trim() && !note.text.trim()

/**
 * The notes that belong on the open page of the notebook. A note without a
 * source conversation only ever appears under 「全部」, where every note lives.
 */
export function visibleNotes(
  notes: Note[],
  scope: NoteScope,
  sessionId: string | null | undefined,
  query = ''
): Note[] {
  return sortNotes(
    notes.filter((note) => {
      if (scope === 'session' && (!sessionId || note.sessionId !== sessionId)) return false
      return noteMatches(note, query)
    })
  )
}

/** Whether a note's title or body contains the query, case-insensitively. */
export function noteMatches(note: Pick<Note, 'title' | 'text'>, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return `${note.title}\n${note.text}`.toLowerCase().includes(needle)
}

/**
 * The same page filter for a list that carries no bodies: a note without a
 * source conversation only ever appears under 「全部」, where every note lives.
 */
export function visibleNoteRows(
  rows: NoteSummary[],
  scope: NoteScope,
  sessionId: string | null | undefined
): NoteSummary[] {
  return sortSummaries(
    rows.filter(
      (row) => scope !== 'session' || (Boolean(sessionId) && row.sessionId === sessionId)
    )
  )
}

/**
 * One line as it reads in a list: link text without its target, markdown marks
 * off. A note keeps the markdown it was written in; a row of the list is prose,
 * so an `aside://` link must not be printed as its own source.
 */
function plainLine(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<(?:https?|aside):\/\/[^>]*>/gi, '')
    .replace(/(?:https?|aside):\/\/\S+/gi, '')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/(^|[\s（(])\*([^*\n]+)\*(?=$|[\s）)。，,])/g, '$1$2')
    .replace(/(^|[\s（(])_([^_\n]+)_(?=$|[\s）)。，,])/g, '$1$2')
    .replace(/\\([\\`*_{}\[\]()#+\-.!>])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The words on a note's first visible line, with the markdown marks that only
 * mean something once it is typeset removed. Fences carry no words, and so does
 * neither form of the reader's own marks: a highlight is its words, not its
 * tag (see `renderer/src/noteMarks.ts` for the format itself).
 */
function plainLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/<\/?(?:mark|span)\b[^>]*>/gi, '')
    .replace(/==([^=\n]+)==/g, '$1')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('```') && !line.startsWith('~~~'))
    .map((line) => plainLine(line).replace(/^[>#*+\-\s]+/, '').trim())
    .filter(Boolean)
}

function clipped(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

const HEADING_MAX = 80
const PREVIEW_MAX = 120

/** A row's title: the reader's own, or the first line they wrote. */
export function noteHeading(note: Note): string {
  const title = note.title.replace(/\s+/g, ' ').trim()
  if (title) return clipped(title, HEADING_MAX)
  const [first] = plainLines(note.text)
  return first ? clipped(first, HEADING_MAX) : UNTITLED
}

/**
 * The one quiet line under the title. When the title is the note's own, the
 * body starts from its first line; when the first line stands in for a title,
 * the preview starts after it rather than repeating it.
 */
export function notePreview(note: Note): string {
  const lines = plainLines(note.text)
  if (!lines.length) return ''
  const titled = Boolean(note.title.replace(/\s+/g, ' ').trim())
  return clipped((titled ? lines : lines.slice(1)).join(' '), PREVIEW_MAX)
}

/**
 * One list row's two lines, computed wherever the note was read: the main
 * process sends this instead of the body, and the open editor updates its own
 * row from the note it already has.
 */
export function noteSummary(note: Note): NoteSummary {
  return {
    id: note.id,
    heading: noteHeading(note),
    preview: notePreview(note),
    ...(note.sessionId ? { sessionId: note.sessionId } : {}),
    createdAt: note.createdAt,
    updatedAt: note.updatedAt
  }
}

/**
 * How long ago a note was written, in the words a person uses: today by the
 * minute, yesterday by name, older by date.
 */
export function relativeStamp(at: number, now = Date.now()): string {
  const date = new Date(at)
  if (!finite(at) || Number.isNaN(date.getTime())) return ''
  const diff = Math.max(0, now - at)
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(diff / 3_600_000)
  if (hours < 24) return `${hours} 小时前`

  const today = new Date(now)
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  // Rounded, not floored: a clock change must not turn "yesterday" into "2 天前".
  const days = Math.round((midnight - day) / 86_400_000)
  if (days <= 1) return '昨天'
  if (days < 7) return `${days} 天前`
  if (date.getFullYear() === today.getFullYear())
    return `${date.getMonth() + 1}月${date.getDate()}日`
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

/** A selection as a markdown quote: one `>` line per selected line. */
export function quoteSelection(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n')
  if (lines.length === 1 && !lines[0]) return ''
  return lines.map((line) => (line.trim() ? `> ${line.trimEnd()}` : '>')).join('\n')
}

export interface QuoteInsertion {
  text: string
  /** Where the caret goes: after the quote, on the blank line it opens. */
  caret: number
}

/**
 * The selection quoted at the caret. A quote is a paragraph of its own, so it
 * takes a blank line on either side; the caret lands after it, ready for the
 * reader's own sentence.
 */
export function insertQuote(text: string, selection: string, caret: number): QuoteInsertion {
  const quote = quoteSelection(selection)
  const at = Math.min(
    Math.max(Number.isFinite(caret) ? Math.floor(caret) : text.length, 0),
    text.length
  )
  if (!quote) return { text, caret: at }
  const before = text.slice(0, at)
  const after = text.slice(at)
  const lead = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const insertion = `${lead}${quote}\n\n`
  return { text: `${before}${insertion}${after}`, caret: before.length + insertion.length }
}

/**
 * Notes written by the first version into a session file: no title, and the
 * conversation is the source. Empty entries are dropped — they were already
 * hidden there, and there is nothing to carry over.
 */
export function sessionNotes(raw: unknown, sessionId: string): Note[] {
  if (!Array.isArray(raw)) return []
  return normalizeNotes(
    raw
      .map((entry): Note | null => {
        const note = normalizeNote(entry)
        if (!note || !note.text.trim()) return null
        return { ...note, title: '', sessionId }
      })
      .filter((note): note is Note => note !== null)
  )
}

/** A non-empty draft of the first version, turned into a real note. */
export function noteFromDraft(
  text: string,
  sessionId: string,
  now: number,
  id: string
): Note | null {
  if (!id || !text.trim()) return null
  return {
    id,
    title: '',
    text,
    ...(sessionId ? { sessionId } : {}),
    createdAt: now,
    updatedAt: now
  }
}

/** The conversation a draft key belonged to, or null for any other key. */
export function parseDraftKey(key: string): string | null {
  if (!key.startsWith(DRAFT_PREFIX)) return null
  const sessionId = key.slice(DRAFT_PREFIX.length).trim()
  return sessionId || null
}
