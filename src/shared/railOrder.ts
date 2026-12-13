import { groupRailChats } from './railGroups.ts'
import { orderSessionRows } from './sessionRows.ts'
import type { Project, SessionMeta } from './types'

/** Which rail sections and project/day groups are unfolded. */
export interface RailFold {
  projects: boolean
  /** Project ids whose conversation group is folded. */
  groups: string[]
  /** Day groups (`today`, `yesterday`, `week`, `older`, `pinned`) that are folded. */
  days: string[]
}

/**
 * The conversations a reader can see in the rail, in the order they are drawn:
 * each project (when the projects section is open and that project is
 * unfolded), then the loose conversations in their day groups. Inside every
 * group pinned rows come first, then the rest newest first.
 *
 * The rail renders from the same lists, so ⌥⌘↑/↓ and the eye agree on what
 * "the conversation above this one" means, folded groups included.
 */
export function visibleSessionIds(input: {
  sessions: SessionMeta[]
  projects: Project[]
  fold: RailFold
  /** The reader's clock; a test pins it so a day boundary is not the wall's. */
  now?: number
}): string[] {
  const { projects, fold, now = Date.now() } = input
  // The same order the rail uses: pinned first, then newest. Filtering that
  // order by group keeps pinned rows at the head of their own group.
  const sessions = orderSessionRows(input.sessions)
  const known = new Set(projects.map((project) => project.id))
  const ids: string[] = []
  if (fold.projects) {
    const folded = new Set(fold.groups)
    for (const project of projects) {
      if (folded.has(project.id)) continue
      for (const session of sessions) {
        if (session.projectId === project.id) ids.push(session.id)
      }
    }
  }
  const foldedDays = new Set(fold.days)
  const loose: SessionMeta[] = []
  for (const session of sessions) {
    if (!session.projectId || !known.has(session.projectId)) loose.push(session)
  }
  const groups = groupRailChats(loose, now)
  for (const group of groups) {
    if (foldedDays.has(group.key)) continue
    for (const session of group.rows) ids.push(session.id)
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
