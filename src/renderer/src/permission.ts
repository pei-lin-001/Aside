import {
  DEFAULT_PERMISSION_MODE,
  normalizePermissionMode,
  type PermissionMode
} from '../../shared/permissions.ts'
import type { Session, Settings, Thread } from '../../shared/types.ts'
import { threadChain } from './session.ts'

/**
 * Which permission mode a turn runs under.
 *
 * One value per conversation, with the main thread's own choice winning, and a
 * branch following the conversation it lives in (a branch of a thread that set
 * its own mode follows that thread, because that thread *is* the conversation
 * as far as the reader is concerned). The reader's default applies to a
 * conversation that has never had one picked, so an old file needs no
 * migration and a new conversation starts on the settings page's choice.
 *
 * Pure: the composer shows it, the request carries it, and a test reads it.
 */
/**
 * The three values the rule reads, gathered by whoever has them. A composer can
 * subscribe to exactly these three instead of the whole session, which a
 * streamed answer replaces on every frame.
 */
export interface PermissionSource {
  /** The conversation's own choice, if it has one. */
  session?: PermissionMode
  /** The main thread's choice, which the conversation falls back to. */
  main?: PermissionMode
  /** The thread the question is asked in; a branch may differ from the column. */
  thread?: PermissionMode
}

export function permissionFor(input: {
  source: PermissionSource | null | undefined
  settings?: Pick<Settings, 'preferences'> | null
}): PermissionMode {
  const { source, settings } = input
  const fallback = normalizePermissionMode(
    settings?.preferences?.permission ?? DEFAULT_PERMISSION_MODE
  )
  if (!source) return fallback
  // The thread's own choice wins: an aside the reader set to 只读 stays read-only
  // while the column beside it keeps writing.
  if (source.thread) return normalizePermissionMode(source.thread)
  if (source.session) return normalizePermissionMode(source.session)
  if (source.main) return normalizePermissionMode(source.main)
  return fallback
}

/** The three values `permissionFor` reads, taken from a whole session. */
export function permissionSource(
  session: Pick<Session, 'threads' | 'mainThreadId' | 'permission'>,
  threadId: string
): PermissionSource {
  const main = session.threads[session.mainThreadId]
  const thread = session.threads[threadId]
  return {
    ...(session.permission ? { session: session.permission } : {}),
    ...(main?.permission ? { main: main.permission } : {}),
    ...(thread?.permission ? { thread: thread.permission } : {})
  }
}

/** The thread whose choice a mode switch should write: the conversation's own. */
export function permissionTargetThread(
  session: Pick<Session, 'threads' | 'mainThreadId'>,
  threadId: string
): Thread | undefined {
  const thread = session.threads[threadId]
  if (!thread) return undefined
  // A branch stamped its own value only if the reader set one while in it;
  // otherwise the switch belongs to the conversation, so the main column and
  // every other branch see it too.
  const chain = threadChain(session as Session, threadId)
  for (let index = chain.length - 1; index >= 0; index -= 1)
    if (chain[index].permission) return chain[index]
  return session.threads[session.mainThreadId] ?? thread
}
