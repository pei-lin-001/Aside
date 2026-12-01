import { normalizeDocPath } from '../../shared/docRef.ts'
import type { DocRef } from '../../shared/types.ts'
import type { KeyValue } from './recentFiles.ts'

/** A file of a project; the only document kind this module remembers. */
export type ProjectFile = Extract<DocRef, { kind: 'file' }>

/** The project → its last open file, as UI state; never part of a session. */
export const LAST_FILE_KEY = 'study:last-files'

type Stored = Record<string, string>

/** Whatever is in storage, reduced to the shape this module writes. */
function read(store: KeyValue): Stored {
  let value: unknown
  try {
    const raw = store.getItem(LAST_FILE_KEY)
    if (!raw) return {}
    value = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const stored: Stored = {}
  for (const [projectId, path] of Object.entries(value as Record<string, unknown>)) {
    if (typeof path !== 'string' || path === '') continue
    stored[projectId] = normalizeDocPath(path)
  }
  return stored
}

function write(store: KeyValue, stored: Stored): void {
  try {
    store.setItem(LAST_FILE_KEY, JSON.stringify(stored))
  } catch {
    // A full or private-mode storage costs the reader the memory, not the file.
  }
}

/** The file last open in a project; an unknown project has none. */
export function lastFileOf(store: KeyValue, projectId: string): string | undefined {
  return projectId ? read(store)[projectId] : undefined
}

/** Remembers one project's file; a different file replaces the old one. */
export function rememberLastFile(store: KeyValue, projectId: string, path: string): void {
  if (!projectId) return
  const target = normalizeDocPath(path)
  if (!target) return
  const stored = read(store)
  if (stored[projectId] === target) return
  stored[projectId] = target
  write(store, stored)
}

/** Drops a project's file, for an explicit close or a project that is gone. */
export function forgetLastFile(store: KeyValue, projectId: string): void {
  if (!projectId) return
  const stored = read(store)
  if (!(projectId in stored)) return
  delete stored[projectId]
  write(store, stored)
}

export interface FileSwitchInput {
  /** What the middle column shows before the switch. */
  // 文稿 is a document of the middle column too, but it is not a file of the
  // project: switching conversations leaves it alone exactly like the library.
  view:
    | { kind: 'conversation' }
    | { kind: 'file'; doc: DocRef }
    | { kind: 'library' }
    | { kind: 'manuscripts' }
    | { kind: 'manuscript'; doc: unknown }
  /** The project the conversation being opened belongs to; undefined for a plain one. */
  projectId: string | undefined
  /** The file that project last had open, if one is remembered. */
  lastFile: ProjectFile | undefined
  /** The rail's file popover; null when it is shut. */
  browser: { projectId: string } | null
}

export interface FileSwitch {
  /** Keep the open file, close it, or open the project's remembered one. */
  file: 'keep' | 'close' | { restore: ProjectFile }
  /** A popover may only stay over a conversation in its own project. */
  browser: 'keep' | 'close'
}

/**
 * What survives a switch from one conversation to another.
 *
 * The open file belongs to its project, not to one conversation: moving inside
 * that project leaves the file (and its place) untouched, while leaving the
 * project closes it. Arriving in a project opens the file it last had, unless
 * that file is already the one on screen.
 */
export function fileAfterSwitch(input: FileSwitchInput): FileSwitch {
  const open = input.view.kind === 'file' ? input.view.doc : undefined
  const sameProject = open?.kind === 'file' && open.projectId === input.projectId
  const remembered = input.lastFile
  const restore =
    !sameProject && remembered && remembered.projectId === input.projectId
      ? remembered
      : undefined
  return {
    file: sameProject ? 'keep' : restore ? { restore } : 'close',
    browser: input.browser?.projectId === input.projectId ? 'keep' : 'close'
  }
}
