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
