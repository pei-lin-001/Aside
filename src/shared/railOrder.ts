import { orderSessionRows } from './sessionRows.ts'
import type { Project, SessionMeta } from './types'

/** Which rail sections and project groups are unfolded. */
export interface RailFold {
  chats: boolean
  projects: boolean
  /** Project ids whose conversation group is folded. */
  groups: string[]
}

/**
 * The conversations a reader can see in the rail, in the order they are drawn:
 * the loose list (when its section is open), then each project (when the
 * projects section is open and that project is unfolded). Inside every group
 * pinned rows come first, then the rest newest first.
 *
 * The rail renders from the same lists, so ⌥⌘↑/↓ and the eye agree on what
 * "the conversation above this one" means, folded groups included.
 */
export function visibleSessionIds(input: {
  sessions: SessionMeta[]
  projects: Project[]
  fold: RailFold
}): string[] {
  const { projects, fold } = input
  // The same order the rail uses: pinned first, then newest. Filtering that
  // order by group keeps pinned rows at the head of their own group.
  const sessions = orderSessionRows(input.sessions)
  const known = new Set(projects.map((project) => project.id))
  const ids: string[] = []
  if (fold.chats) {
    for (const session of sessions) {
      if (!session.projectId || !known.has(session.projectId)) ids.push(session.id)
    }
  }
  if (fold.projects) {
    const folded = new Set(fold.groups)
    for (const project of projects) {
      if (folded.has(project.id)) continue
      for (const session of sessions) {
        if (session.projectId === project.id) ids.push(session.id)
      }
    }
  }
  return ids
}

/**
 * The next conversation in a visible-order list, or null at either end.
 *
 * A conversation that is not in the list (its group was folded while it was
 * open) has no neighbour to step from: the step enters at the near end.
 */
export function stepSessionId(
  ids: string[],
  currentId: string | null,
  direction: 1 | -1
): string | null {
  if (!ids.length) return null
  const index = currentId ? ids.indexOf(currentId) : -1
  if (index < 0) return direction === 1 ? ids[0] : ids[ids.length - 1]
  const target = index + direction
  if (target < 0 || target >= ids.length) return null
  return ids[target]
}
