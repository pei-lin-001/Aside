import { normalizeExcerpt } from './docExcerpt.ts'
import { normalizeDocRef } from './docRef.ts'
import type { Anchor, DocLocator, DocRef, Session, Thread } from './types'

// Moved to `docRef.ts` with the key and the label; re-exported because the
// session format is read through this module.
export { normalizeDocRef }

/**
 * The version of the session file structure. It is unrelated to settings' own
 * schema: the two files evolve on their own, and a session file may stay at an
 * older number forever until it is saved again.
 */
export const SESSION_SCHEMA = 3

/**
 * A thread as it is written. The in-memory thread knows only its `anchor`; the
 * file also carries this mirror so a build from before anchors can still find
 * the fork point. It is derived on every save and never read back — that is
 * what keeps the two from ever disagreeing.
 */
export interface StoredThread extends Thread {
  /** The fork node when the anchor is a message; null for a file anchor. */
  forkFromNodeId: string | null
}

/** A session as it is written: the in-memory shape plus the anchor mirror. */
export interface StoredSession extends Omit<Session, 'schema' | 'threads'> {
  schema: number
  threads: Record<string, StoredThread>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const filled = (value: unknown): value is string => typeof value === 'string' && value !== ''

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** A text locator, trusted field by field: arithmetic on a missing offset lies. */
function textLocator(value: Record<string, unknown>): DocLocator | undefined {
  const { start, end, lineStart, lineEnd, text, before, after, docHash } = value
  if (!finite(start) || !finite(end) || !finite(lineStart) || !finite(lineEnd)) return undefined
  if (start < 0 || end < start || lineStart < 1 || lineEnd < lineStart) return undefined
  if (!filled(text) || typeof before !== 'string' || typeof after !== 'string') return undefined
  if (typeof docHash !== 'string') return undefined
  return {
    kind: 'text',
    start,
    end,
    lineStart,
    lineEnd,
    text,
    before,
    after,
    docHash
  }
}

/**
 * An anchor read from disk. A locator `kind` this build does not know (a page
 * added by a later stage) is kept as-is: `resolveAnchor()` reports it as lost,
 * and dropping it here would throw away a position a newer build wrote.
 *
 * A file anchor written before anchors carried their file falls back to the
 * session's own `doc`: that is exactly what a stage-2 document session meant,
 * and its asides would otherwise lose their marks and their excerpt lookup.
 * With neither, the anchor is dropped (the thread and its quote stay, and the
 * parent comes whole) rather than guessed at.
 */
function anchorFrom(value: unknown, sessionDoc: DocRef | undefined): Anchor | undefined {
  if (!isRecord(value)) return undefined
  if (value.kind === 'node')
    return filled(value.nodeId) ? { kind: 'node', nodeId: value.nodeId } : undefined
  if (value.kind !== 'doc' || !isRecord(value.locator)) return undefined
  const doc = normalizeDocRef(value.doc) ?? sessionDoc
  if (!doc) return undefined
  const locator = value.locator
  // Three states, and all three mean something: a string cuts the parent there,
  // null says it was empty, and a missing field is a file from before `after`
  // existed and means the parent came whole.
  const after =
    value.after === null
      ? { after: null }
      : filled(value.after)
        ? { after: value.after }
        : {}
  if (locator.kind === 'whole') return { kind: 'doc', doc, locator: { kind: 'whole' }, ...after }
  if (locator.kind === 'text') {
    const text = textLocator(locator)
    return text ? { kind: 'doc', doc, locator: text, ...after } : undefined
  }
  if (!filled(locator.kind)) return undefined
  return { kind: 'doc', doc, locator: locator as unknown as DocLocator, ...after }
}

/**
 * One thread as it lives in memory. A broken anchor falls back to the stored
 * mirror, which is exactly the fork point older files carry; the mirror itself
 * never survives into the in-memory object. A bad excerpt is dropped on its own
 * and the rest of the thread is kept. A value that is not an object is dropped
 * alone — one damaged thread must not cost the whole session.
 */
function normalizeThread(value: unknown, sessionDoc: DocRef | undefined): Thread | undefined {
  if (!isRecord(value)) return undefined
  const { anchor: rawAnchor, forkFromNodeId, excerpt: rawExcerpt, ...rest } = value
  const anchor =
    anchorFrom(rawAnchor, sessionDoc) ??
    (filled(forkFromNodeId) ? { kind: 'node' as const, nodeId: forkFromNodeId } : undefined)
  // An excerpt is the file a file anchor is about; with no file anchor left
  // (a dropped anchor, or one that fell back to a message) there is no file to
  // name, and the first question falls back to the note and the quote.
  const excerpt = anchor?.kind === 'doc' ? normalizeExcerpt(rawExcerpt) : undefined
  return {
    ...(rest as unknown as Thread),
    ...(anchor ? { anchor } : {}),
    ...(excerpt ? { excerpt } : {})
  }
}

/**
 * A session file read into the in-memory shape. Only `schema`, `doc`, the
 * threads' anchors and their excerpts are touched: nodes are passed through
 * untouched, because a rebuilt node would lose `parts`, `processMs`, `timing`,
 * `wire` or `usage` in whichever field the rebuild forgot.
 *
 * Strictness matches `saveSession()`: only a non-object, or one without both
 * maps, is refused. A bad doc or one bad anchor is dropped on its own.
 */
export function normalizeSession(stored: unknown): Session | null {
  if (!isRecord(stored)) return null
  if (!isRecord(stored.nodes) || !isRecord(stored.threads)) return null
  const document = normalizeDocRef(stored.doc)
  const threads: Record<string, Thread> = {}
  for (const [id, value] of Object.entries(stored.threads)) {
    const thread = normalizeThread(value, document)
    if (thread) threads[id] = thread
  }
  const { schema, doc, threads: _threads, ...rest } = stored
  return {
    ...(rest as unknown as Session),
    schema: finite(schema) ? schema : 1,
    threads,
    ...(document ? { doc: document } : {})
  }
}

/**
 * The object a session is saved as. `schema` moves to the current number, each
 * thread writes its anchor and the derived mirror; everything else is written
 * as it is in memory.
 *
 * An invalid doc throws instead of being dropped: silently losing it would
 * leave a legacy session whose asides point at a file it can no longer name.
 */
export function storedSession(session: Session): StoredSession {
  const doc = session.doc === undefined ? undefined : normalizeDocRef(session.doc)
  if (session.doc !== undefined && !doc) throw new Error('会话正文格式无效')
  const threads: Record<string, StoredThread> = {}
  for (const [id, thread] of Object.entries(session.threads)) {
    const anchor = thread.anchor
    threads[id] = {
      ...thread,
      ...(anchor ? { anchor } : {}),
      forkFromNodeId: anchor?.kind === 'node' ? anchor.nodeId : null
    }
  }
  return {
    ...session,
    schema: SESSION_SCHEMA,
    threads,
    ...(doc ? { doc } : {})
  }
}
