import type { DocRef, Session } from '../../shared/types'
import type { View } from './store/types'

/**
 * What the main column shows for a session: its document when it carries one,
 * the conversation otherwise.
 *
 * The `id` half anchors this to a session (and keeps TypeScript from accepting
 * any object); `doc` is the half `Session` gains in the next step, so the open
 * path only has to start carrying it.
 */
export function viewFor(session: Pick<Session, 'id'> & { doc?: DocRef }): View {
  return session.doc ? { kind: 'document', doc: session.doc } : { kind: 'conversation' }
}
