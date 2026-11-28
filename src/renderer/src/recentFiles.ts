/**
 * The files each project was read most recently, for the rail popover's 最近
 * row and ⌘P's first list.
 *
 * This is where the reader went, not conversation data: it lives in
 * localStorage, keyed by project, and never enters a session file or an IPC
 * call. The storage is injected so the rules can be tested against a Map.
 */

export interface KeyValue {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const RECENT_KEY = 'study:recent-files'
/** One project's history; the popover shows the newest six of them. */
export const RECENT_MAX = 8

type Stored = Record<string, string[]>

/** Whatever is in storage, reduced to the shape this module writes. */
function read(store: KeyValue): Stored {
  let value: unknown
  try {
    const raw = store.getItem(RECENT_KEY)
    if (!raw) return {}
    value = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const stored: Stored = {}
  for (const [projectId, paths] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(paths)) continue
    stored[projectId] = paths.filter(
      (path): path is string => typeof path === 'string' && path !== ''
    )
  }
  return stored
}

/** The project's files, newest first; an unknown project has none. */
export function recentOf(store: KeyValue, projectId: string): string[] {
  return [...(read(store)[projectId] ?? [])]
}

/**
 * Moves a file to the front of its project's history. Opening it twice leaves
 * one row, and the oldest beyond RECENT_MAX falls off: this is a way back, not
 * an index.
 */
export function rememberFile(store: KeyValue, projectId: string, path: string): void {
  if (!projectId || !path) return
  const all = read(store)
  const next = [path, ...(all[projectId] ?? []).filter((item) => item !== path)].slice(
    0,
    RECENT_MAX
  )
  all[projectId] = next
  try {
    store.setItem(RECENT_KEY, JSON.stringify(all))
  } catch {
    // A full or private-mode storage costs the reader the list, not the file.
  }
}
