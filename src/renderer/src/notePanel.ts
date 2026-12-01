import { useSyncExternalStore } from 'react'
import type { NoteScope } from '../../shared/notes'

/**
 * The notebook's side of the rail's 笔记 entry.
 *
 * The sheet owns its own state — whether it is unfolded, which page it shows,
 * which note is open — and it is a floating surface, not a document of the
 * middle column. A navigation entry therefore asks it to unfold, the same way
 * 存入笔记 hands it a write through `noteTarget`; nothing here is application
 * state, and the sheet keeps deciding what it shows.
 */

export interface NotePanelControl {
  /** Whether the sheet is unfolded. */
  open(): boolean
  /** The page the sheet is showing: this conversation's notes, or every note. */
  scope(): NoteScope
  /** Unfolds the sheet on one page, leaving any open note for its list. */
  show(scope: NoteScope): void
  fold(): void
}

let control: NotePanelControl | null = null
let count = 0
/** Bumped on every change the rail has to see; `useSyncExternalStore` needs one. */
let version = 0
const listeners = new Set<() => void>()

function emit(): void {
  version += 1
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function registerNotePanel(next: NotePanelControl | null): void {
  control = next
  emit()
}

/** Called by the sheet when it opens, folds, or changes page. */
export function notePanelChanged(): void {
  emit()
}

/** The rail's count: how many notes the notebook holds, whatever the scope. */
export function setNoteCount(next: number): void {
  const value = Number.isFinite(next) && next > 0 ? Math.floor(next) : 0
  if (value === count) return
  count = value
  emit()
}

export function useNoteCount(): number {
  return useSyncExternalStore(
    subscribe,
    () => count,
    () => count
  )
}

/** Whether the sheet is unfolded on the given page. */
export function notesShown(scope: NoteScope = 'all'): boolean {
  return Boolean(control?.open() && control.scope() === scope)
}

/** The entry's own state, re-read on every notebook change. */
export function useNotesShown(scope: NoteScope = 'all'): boolean {
  return useSyncExternalStore(
    subscribe,
    () => notesShown(scope),
    () => false
  )
}

/**
 * The 笔记 entry: open the sheet on 全部, and on a second press while it is
 * already there, fold it.
 */
export function toggleNotes(scope: NoteScope = 'all'): void {
  if (!control) return
  if (control.open() && control.scope() === scope) control.fold()
  else control.show(scope)
}

/** Counts are data other surfaces read; a change must reach them. */
export const notePanelVersion = (): number => version
