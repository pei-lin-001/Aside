import { normalizeExcerpt } from './docExcerpt.ts'
import { normalizeDocRef } from './docRef.ts'
import { isImageMime } from './attachments.ts'
import type { Anchor, AttachmentRef, DocLocator, DocRect, DocRef, MessageManuscript, Session, Thread } from './types'
import type { TextAnchor } from './writing/anchor/index.ts'

// Moved to `docRef.ts` with the key and the label; re-exported because the
// session format is read through this module.
export { normalizeDocRef }

/**
 * The version of the session file structure. It is unrelated to settings' own
 * schema: the two files evolve on their own, and a session file may stay at an
 * older number forever until it is saved again.
 */
export const SESSION_SCHEMA = 4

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

const integer = (value: unknown): value is number => finite(value) && Number.isInteger(value)

/** A rectangle a region locator points at; out-of-range values are not a position. */
function rectOf(value: unknown): DocRect | undefined {
  if (!isRecord(value)) return undefined
  const { x, y, width, height } = value
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return undefined
  if (x < 0 || y < 0 || x > 1 || y > 1) return undefined
  if (!(width > 0) || !(height > 0) || width > 1 || height > 1) return undefined
  if (x + width > 1 || y + height > 1) return undefined
  return { x, y, width, height }
}

/** A page's text locator, trusted field by field like the whole-file one. */
function pdfTextLocator(value: Record<string, unknown>): DocLocator | undefined {
  const { page, start, end, lineStart, lineEnd, text, before, after, docHash } = value
  if (!integer(page) || page < 1) return undefined
  if (!integer(start) || !integer(end) || start < 0 || start >= end) return undefined
  if (!integer(lineStart) || !integer(lineEnd) || lineStart < 1 || lineEnd < lineStart)
    return undefined
  if (!filled(text) || typeof before !== 'string' || typeof after !== 'string') return undefined
  if (typeof docHash !== 'string') return undefined
  return { kind: 'pdfText', page, start, end, lineStart, lineEnd, text, before, after, docHash }
}

/** A rectangle on one PDF page. */
function pdfRegionLocator(value: Record<string, unknown>): DocLocator | undefined {
  const { page, rect, docHash } = value
  if (!integer(page) || page < 1) return undefined
  const box = rectOf(rect)
  if (!box || typeof docHash !== 'string') return undefined
  return { kind: 'pdfRegion', page, rect: box, docHash }
}

/** A passage of a paper's structured text: the block and the offsets in it. */
function paperTextLocator(value: Record<string, unknown>): DocLocator | undefined {
  const { blockId, lang, start, end } = value
  if (!filled(blockId)) return undefined
  if (lang !== 'zh' && lang !== 'en') return undefined
  if (!integer(start) || !integer(end) || start < 0 || start >= end) return undefined
  return { kind: 'paperText', blockId, lang, start, end }
}

/** A rectangle on an image. */
function imageRegionLocator(value: Record<string, unknown>): DocLocator | undefined {
  const { rect, docHash } = value
  const box = rectOf(rect)
  if (!box || typeof docHash !== 'string') return undefined
  return { kind: 'imageRegion', rect: box, docHash }
}

/**
 * The screenshot a region aside was opened on. A capture is dropped on its own:
 * a damaged ref must not cost the thread, its anchor or its messages.
 */
function captureOf(value: unknown): AttachmentRef | undefined {
  if (!isRecord(value)) return undefined
  const { id, kind, mime, size } = value
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) return undefined
  if (kind !== 'image' || typeof mime !== 'string' || !isImageMime(mime)) return undefined
  if (!finite(size) || size < 0) return undefined
  return value as unknown as AttachmentRef
}

/**
 * A manuscript passage's anchor, read defensively. The text is what makes it
 * resolvable at all; the context fields only rank the occurrences, so a file
 * written without them still lands on a passage rather than losing it.
 */
function manuscriptAnchor(value: unknown): TextAnchor | undefined {
  if (!isRecord(value)) return undefined
  if (value.version !== 1) return undefined
  const { exact, prefix, suffix, blockIndex, headingPath } = value
  if (typeof exact !== 'string' || !exact.trim()) return undefined
  if (typeof prefix !== 'string' || typeof suffix !== 'string') return undefined
  if (!integer(blockIndex) || blockIndex < 0) return undefined
  const path = Array.isArray(headingPath) ? headingPath.filter((part) => typeof part === 'string') : []
  return { version: 1, exact, prefix, suffix, blockIndex, headingPath: path as string[] }
}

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
  if (locator.kind === 'manuscriptText') {
    // The anchor is either there or the locator is not: a passage that cannot
    // be found again would put a mark on the wrong sentence.
    const anchor = manuscriptAnchor(locator.anchor)
    return anchor ? { kind: 'doc', doc, locator: { kind: 'manuscriptText', anchor }, ...after } : undefined
  }
  if (locator.kind === 'text') {
    const text = textLocator(locator)
    return text ? { kind: 'doc', doc, locator: text, ...after } : undefined
  }
  if (locator.kind === 'pdfText') {
    const text = pdfTextLocator(locator)
    return text ? { kind: 'doc', doc, locator: text, ...after } : undefined
  }
  if (locator.kind === 'pdfRegion') {
    const region = pdfRegionLocator(locator)
    return region ? { kind: 'doc', doc, locator: region, ...after } : undefined
  }
  if (locator.kind === 'imageRegion') {
    const region = imageRegionLocator(locator)
    return region ? { kind: 'doc', doc, locator: region, ...after } : undefined
  }
  if (locator.kind === 'paperText') {
    const passage = paperTextLocator(locator)
    return passage ? { kind: 'doc', doc, locator: passage, ...after } : undefined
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
  const {
    anchor: rawAnchor,
    forkFromNodeId,
    excerpt: rawExcerpt,
    capture: rawCapture,
    ...rest
  } = value
  const anchor =
    anchorFrom(rawAnchor, sessionDoc) ??
    (filled(forkFromNodeId) ? { kind: 'node' as const, nodeId: forkFromNodeId } : undefined)
  // An excerpt is the file a file anchor is about; with no file anchor left
  // (a dropped anchor, or one that fell back to a message) there is no file to
  // name, and the first question falls back to the note and the quote.
  const excerpt = anchor?.kind === 'doc' ? normalizeExcerpt(rawExcerpt) : undefined
  const capture = captureOf(rawCapture)
  return {
    ...(rest as unknown as Thread),
    ...(anchor ? { anchor } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(capture ? { capture } : {})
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
  const {
    schema,
    doc,
    threads: _threads,
    paper: rawPaper,
    pinnedAt: rawPinnedAt,
    renamed: rawRenamed,
    ...rest
  } = stored
  const paper = paperOf(rawPaper)
  // Absent in every file written before pinning existed: that reads as
  // unpinned. A damaged stamp is dropped alone, like the other bad fields.
  const pinnedAt = finite(rawPinnedAt) ? rawPinnedAt : undefined
  const renamed = rawRenamed === true ? true : undefined
  return {
    ...(rest as unknown as Session),
    schema: finite(schema) ? schema : 1,
    nodes: nodesOf(stored.nodes),
    threads,
    ...(renamed ? { renamed } : {}),
    ...(pinnedAt !== undefined ? { pinnedAt } : {}),
    ...(document ? { doc: document } : {}),
    ...(paper ? { paper } : {})
  }
}

/**
 * The messages, with one field read defensively.
 *
 * Everything else in a node is passed through untouched — a rebuild would lose
 * whichever field it forgot, and the map itself keeps its identity so a caller
 * can still compare it. Only a manuscript value that is not one is dropped: it
 * is new enough that an older or hand-edited file may hold anything there, and
 * `nodeMessages` reads `.text` directly.
 */
function nodesOf(value: Record<string, unknown>): Session['nodes'] {
  const nodes = value as unknown as Session['nodes']
  let repaired: Session['nodes'] | null = null
  for (const [id, raw] of Object.entries(value)) {
    if (!isRecord(raw)) continue
    if (raw.manuscript === undefined || manuscriptOf(raw.manuscript)) continue
    repaired ??= { ...nodes }
    const { manuscript: _bad, ...rest } = raw
    repaired[id] = rest as unknown as Session['nodes'][string]
  }
  return repaired ?? nodes
}

/** One question's manuscript material, or undefined when it is not one. */
function manuscriptOf(value: unknown): MessageManuscript | undefined {
  if (!isRecord(value)) return undefined
  const { folder, title, mode, text, signature } = value
  if (!filled(folder) || typeof title !== 'string' || typeof text !== 'string') return undefined
  if (mode !== 'full' && mode !== 'selection') return undefined
  if (typeof signature !== 'string') return undefined
  return { folder, title, mode, text, signature }
}

/**
 * The paper a conversation belongs to. Older files have no field at all; a
 * hand-edited one with a bad id loses the link rather than the conversation.
 */
function paperOf(value: unknown): { paperId: string } | undefined {
  if (!isRecord(value)) return undefined
  return filled(value.paperId) ? { paperId: value.paperId } : undefined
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
  const { paper: rawPaper, ...rest } = session
  const paper = paperOf(rawPaper)
  return {
    ...rest,
    schema: SESSION_SCHEMA,
    threads,
    ...(doc ? { doc } : {}),
    ...(paper ? { paper } : {})
  }
}
