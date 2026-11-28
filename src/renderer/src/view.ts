import type { DocRef, Session } from '../../shared/types'
import type { View, ViewEntry } from './store/types'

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

/** How far back the reader can go; older steps fall off the bottom. */
export const VIEW_STACK_MAX = 20

/** One step further in: the view being left joins the history. */
export function pushView(stack: readonly ViewEntry[], entry: ViewEntry): ViewEntry[] {
  return [...stack, entry].slice(-VIEW_STACK_MAX)
}

/**
 * One step back: the newest place the reader was, and the history without it.
 * An empty stack has nowhere to go, so the caller stays where it is.
 */
export function popView(stack: readonly ViewEntry[]): {
  entry: ViewEntry | undefined
  stack: ViewEntry[]
} {
  if (!stack.length) return { entry: undefined, stack: [] }
  return { entry: stack[stack.length - 1], stack: stack.slice(0, -1) }
}
