import type { Session } from './types'

/** The longest title a reader may give a conversation, in characters. */
export const SESSION_TITLE_MAX = 100

/**
 * A title as the reader typed it: trimmed, and never empty. Null means the
 * input changes nothing, so an empty or whitespace-only title leaves the old
 * one alone. Code points, not UTF-16 units: a caption emoji must not be cut in
 * half by the cap.
 */
export function readerTitle(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const trimmed = input.trim()
  if (!trimmed) return null
  return Array.from(trimmed).slice(0, SESSION_TITLE_MAX).join('')
}

/**
 * The session after the reader renamed it. `renamed` is the on-disk marker the
 * title-model reply checks when it lands: a reader's title always wins, even
 * against a request that was already in flight. `named` also goes up so no
 * later turn starts another naming request for it.
 */
export function readerRename(session: Session, input: unknown): Session | null {
  const title = readerTitle(input)
  if (title === null) return null
  return { ...session, title, named: true, renamed: true }
}

/**
 * The session after a model title arrives, or null when that title must be
 * dropped. This check runs at apply time, not at request time: the reader may
 * have renamed the conversation while the request was in flight.
 */
export function modelTitle(session: Session, input: unknown): Session | null {
  if (session.renamed) return null
  const title = readerTitle(input)
  return title === null ? null : { ...session, title }
}

/**
 * The session after a pin or unpin. Neither touches `updatedAt`: pinning is not
 * writing, and the list must not jump because of it.
 */
export function pinSession(session: Session, pinned: boolean, now = Date.now()): Session {
  if (pinned) {
    if (session.pinnedAt !== undefined) return session
    return { ...session, pinnedAt: now }
  }
  if (session.pinnedAt === undefined) return session
  const { pinnedAt: _pinned, ...rest } = session
  return rest
}

/**
 * The rail's order: pinned rows first, then everything else, both parts newest
 * `updatedAt` first. Stable for equal stamps, so rows sharing a millisecond do
 * not shuffle. This is the only ordering the rail may use; `listSessions()`
 * already returns this order, and filtering it by project keeps it.
 */
export function orderSessionRows<T extends { updatedAt: number; pinnedAt?: number }>(
  rows: readonly T[]
): T[] {
  return [...rows].sort((a, b) => {
    const pinned = (b.pinnedAt !== undefined ? 1 : 0) - (a.pinnedAt !== undefined ? 1 : 0)
    return pinned || b.updatedAt - a.updatedAt
  })
}

/**
 * The session after the reader moved it to a project (or out of every project).
 * Only `projectId` changes: the move is not writing, so `updatedAt` keeps its
 * place in time, and a pin stays a pin. Moving to the project it is already in
 * changes nothing.
 */
export function moveSessionProject(session: Session, projectId: string | null | undefined): Session {
  const next = typeof projectId === 'string' && projectId !== '' ? projectId : undefined
  if (session.projectId === next) return session
  if (next === undefined) {
    const { projectId: _project, ...rest } = session
    return rest
  }
  return { ...session, projectId: next }
}

/** One line of the 移到项目 submenu: a project, or the way out of the current one. */
export type MoveTarget =
  | { kind: 'project'; id: string; name: string }
  | { kind: 'out' }

/**
 * What the submenu offers. The current project is not listed; a conversation
 * already inside one gets 移出项目 after the others. A project id that is no
 * longer in `projects` reads as no project (the rail already falls that row
 * back to 对话), so every project is offered and there is nothing to move out
 * of. No projects and no current project means no submenu at all.
 */
export function moveTargets(
  projects: readonly { id: string; name: string }[],
  currentProjectId: string | undefined
): MoveTarget[] {
  const inside = currentProjectId !== undefined && projects.some((project) => project.id === currentProjectId)
  return [
    ...projects
      .filter((project) => project.id !== currentProjectId)
      .map((project): MoveTarget => ({ kind: 'project', id: project.id, name: project.name })),
    ...(inside ? ([{ kind: 'out' }] as MoveTarget[]) : [])
  ]
}
