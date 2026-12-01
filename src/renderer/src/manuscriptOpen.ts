import { sessionProjectId } from '../../shared/docRef.ts'
import type { Session, SessionMeta } from '../../shared/types'

/**
 * Which conversation the window shows beside a manuscript.
 *
 * 文稿 is a place of the middle column, like the library: a reader who clicks a
 * manuscript in the list has not asked about the conversation that happens to
 * be open, so the click must not depend on it. The manuscript's project decides
 * instead — the conversation already there, that project's most recent one, or
 * a new one when the project has none yet.
 *
 * Pure: the store hands over the session, the rail's list and its own actions,
 * so every branch is exercised without an Electron window.
 */

/** A conversation as the rail knows it: enough to place it in a project. */
type KnownSession = Pick<SessionMeta, 'id' | 'projectId' | 'doc' | 'updatedAt'>

/** What the window has to do before the manuscript can take the column. */
export type ProjectMove =
  /** The open conversation already belongs to the manuscript's project. */
  | { kind: 'keep' }
  /** Show this conversation of the project. */
  | { kind: 'open'; id: string }
  /** Start a conversation in the project; it has none. */
  | { kind: 'new' }

export interface ProjectInput {
  /** The conversation on screen, if any. */
  session: Pick<Session, 'projectId' | 'doc'> | null | undefined
  /** The manuscript's project. */
  projectId: string
  /** Every conversation on disk, as the rail lists them. */
  conversations: readonly KnownSession[]
}

export function conversationForProject(input: ProjectInput): ProjectMove {
  if (input.session && sessionProjectId(input.session) === input.projectId)
    return { kind: 'keep' }
  // The rail's order is newest first, but the rule here is recency itself: a
  // caller that hands over another order still gets the latest conversation.
  let newest: KnownSession | undefined
  for (const session of input.conversations) {
    if (sessionProjectId(session) !== input.projectId) continue
    if (!newest || session.updatedAt > newest.updatedAt) newest = session
  }
  return newest ? { kind: 'open', id: newest.id } : { kind: 'new' }
}

/** The store actions a move needs; the store owns the real ones. */
export interface ProjectActions {
  /** Shows a conversation; false when its file could not be read. */
  open(id: string): Promise<boolean>
  /** Starts a conversation in a project. */
  start(projectId: string): Promise<void>
}

/**
 * Makes the window show a conversation of `input.projectId`.
 *
 * A conversation that cannot be opened (its file was deleted, say) falls back
 * to a new one in the project: the manuscript is opened either way, and reading
 * it beside another project's conversation is the one thing this exists to
 * prevent.
 */
export async function followProject(
  input: ProjectInput,
  actions: ProjectActions
): Promise<ProjectMove> {
  const move = conversationForProject(input)
  if (move.kind === 'keep') return move
  if (move.kind === 'open' && (await actions.open(move.id))) return move
  await actions.start(input.projectId)
  return { kind: 'new' }
}
