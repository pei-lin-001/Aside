import type { Note } from '../../shared/types'

/**
 * The notebook's side of "存入笔记".
 *
 * A passage of the conversation is appended to the note the reader has open,
 * and the sheet is *not* unfolded: the reading goes on, one notice says it
 * worked. That means the sheet has to accept a write from outside its own
 * editor — it has to land what is being typed first, take the new body into the
 * open editor without moving the caret, and know the note in its list changed.
 *
 * Neither of those is the store's business, and the notebook owns its own state,
 * so it hands over this small surface once while it is mounted. Null means the
 * sheet is not on screen: the write still goes to disk, and the next opening
 * reads it.
 */
export interface NoteTarget {
  /** The note the sheet has open, or null while it shows its list. */
  openId(): string | null
  /** Lands what the reader typed but autosave has not written yet. */
  settle(): Promise<void>
  /** Shows an outside write: body in the open editor, row in the list. */
  refresh(note: Note): void
}

let target: NoteTarget | null = null

export function registerNoteTarget(next: NoteTarget | null): void {
  target = next
}

export function currentNoteTarget(): NoteTarget | null {
  return target
}
