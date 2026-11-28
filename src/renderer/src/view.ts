import { normalizeDocPath } from '../../shared/docRef.ts'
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

/** Where a step back lands, and what is left of the history. */
export interface BackStep {
  view: View
  /** The conversation to load, when the step is one. */
  sessionId?: string
  stack: ViewEntry[]
}

/** The folder a project-relative file sits in; '' is the project root. */
function folderOf(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? '' : path.slice(0, at)
}

/**
 * What 返回 does from here.
 *
 * With history it is the newest place the reader was. Without it a file steps
 * up to the folder that holds it — a document opened from the rail or at boot
 * has no conversation behind it, but its project page is always one level up.
 * A project page and a conversation have nothing above them; they draw no
 * 返回, so an empty answer here is never a dead button on screen.
 */
export function backStep(view: View, stack: readonly ViewEntry[]): BackStep | undefined {
  const popped = popView(stack)
  if (popped.entry) {
    return {
      view: popped.entry.view,
      ...(popped.entry.sessionId ? { sessionId: popped.entry.sessionId } : {}),
      stack: popped.stack
    }
  }
  if (view.kind !== 'document' || view.doc.kind !== 'file') return undefined
  return {
    view: {
      kind: 'project',
      projectId: view.doc.projectId,
      path: folderOf(normalizeDocPath(view.doc.path))
    },
    stack: []
  }
}
