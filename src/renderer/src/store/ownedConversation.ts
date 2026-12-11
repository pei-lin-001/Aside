import type { Session, SessionMeta } from '../../../shared/types'

/**
 * A document's own conversation — pure decisions, kept under `store/` only
 * because that is the folder this task owns. Nothing here imports zustand,
 * `window.api` or another slice: the store's switches, the boot and
 * `tests/ownedConversation.test.mjs` ask the same questions and must get the
 * same answers.
 *
 * A paper and a manuscript each own exactly one conversation. It is listed with
 * its document, in that document's page, and never in the rail or under a
 * project — a manuscript's conversation keeps `projectId` (a question about the
 * draft still sees its project's files) but it is not that project's
 * conversation. Two papers, or two manuscripts, read in a row are two
 * conversations; leaving a document and coming back is the same one. Until the
 * reader asks something in it, it exists only on screen: nothing is written, so
 * the rail and the disk stay as they were.
 */

/** What owns a conversation. */
export type ConversationOwner =
  | { kind: 'paper'; paperId: string }
  | { kind: 'manuscript'; projectId: string; folder: string }

/** A conversation as the store and the index carry it. */
type Owned = Pick<Session, 'paper' | 'manuscript'> | Pick<SessionMeta, 'paper' | 'manuscript'>

/** The document a conversation belongs to, or undefined for every other kind. */
export function ownerOf(session: Owned): ConversationOwner | undefined {
  const paperId = session.paper?.paperId
  if (paperId) return { kind: 'paper', paperId }
  const projectId = session.manuscript?.projectId
  const folder = session.manuscript?.folder
  // A hand-edited file can hold half an address; half an address owns nothing.
  return projectId && folder ? { kind: 'manuscript', projectId, folder } : undefined
}

/** The paper a conversation belongs to; undefined for every other kind. */
export function paperOf(session: Owned): string | undefined {
  const owner = ownerOf(session)
  return owner?.kind === 'paper' ? owner.paperId : undefined
}

/** The manuscript a conversation belongs to, by the address its folder has. */
export function manuscriptOf(
  session: Owned
): { projectId: string; folder: string } | undefined {
  const owner = ownerOf(session)
  return owner?.kind === 'manuscript'
    ? { projectId: owner.projectId, folder: owner.folder }
    : undefined
}

/** One listed conversation that is this paper's. */
export function sessionOfPaper(
  metas: readonly SessionMeta[],
  paperId: string
): SessionMeta | undefined {
  return metas.find((meta) => paperOf(meta) === paperId)
}

/** One listed conversation that is this manuscript's. */
export function sessionOfManuscript(
  metas: readonly SessionMeta[],
  ref: { projectId: string; folder: string }
): SessionMeta | undefined {
  return metas.find((meta) => {
    const own = manuscriptOf(meta)
    return own?.projectId === ref.projectId && own.folder === ref.folder
  })
}

/**
 * The conversations the rail may list. A document's conversation is listed with
 * its document, so neither the loose list nor any project owns it. Settings and
 * the notebook still count every conversation: they ask about the disk, not
 * about the rail.
 */
export function listedSessions<T extends Pick<SessionMeta, 'paper' | 'manuscript'>>(
  metas: readonly T[]
): T[] {
  return metas.filter((meta) => !ownerOf(meta))
}

/** What the store remembers, for the two answers below. */
export interface OwnerReturnState {
  session: Pick<Session, 'id' | 'paper' | 'manuscript'> | null
  /** The ordinary conversation a document took the screen from; never a document's. */
  ownerReturn: { id: string } | null
}

/**
 * The conversation to come back to when the document leaves the screen, or
 * null when the one on screen is not a document's: the reader is already where
 * they would go.
 */
export function returnFrom(state: OwnerReturnState): { id: string } | null {
  if (!state.session || !ownerOf(state.session)) return null
  return state.ownerReturn
}

/**
 * The conversation a document takes the screen from: the one on screen, unless
 * that one is itself a document's — a paper opened from a manuscript comes back
 * to the conversation both of them left, never to the manuscript's.
 */
export function returnTarget(state: OwnerReturnState): { id: string } | null {
  const current = state.session
  if (!current) return null
  return ownerOf(current) ? returnFrom(state) : { id: current.id }
}
