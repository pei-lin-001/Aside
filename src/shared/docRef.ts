import type { DocRef, Session, SessionMeta } from './types'

const filled = (value: unknown): value is string => typeof value === 'string' && value !== ''

/**
 * A `DocRef` read from disk, or undefined when it is not one. The three known
 * kinds keep their fields as the reader wrote them: `docKey()` does the path
 * normalization, not this. Unknown kinds are dropped like any other bad value,
 * because nobody can say what they point at.
 */
export function normalizeDocRef(value: unknown): DocRef | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const doc = value as Record<string, unknown>
  switch (doc.kind) {
    case 'file':
      return filled(doc.projectId) && filled(doc.path)
        ? { kind: 'file', projectId: doc.projectId, path: doc.path }
        : undefined
    case 'paper':
      return filled(doc.paperId) ? { kind: 'paper', paperId: doc.paperId } : undefined
    case 'draft':
      return filled(doc.draftId) ? { kind: 'draft', draftId: doc.draftId } : undefined
    default:
      return undefined
  }
}

/**
 * A path as the key sees it. A leading `./`, doubled slashes and a trailing
 * slash are spelling, not location, so they are the only things folded away.
 * Case and Unicode are left alone: a case-sensitive volume has two files where
 * macOS would fold them, and the path is the reader's own text.
 */
export function normalizeDocPath(path: string): string {
  // Merging first makes `.//a` the same as `a`; stripping first would leave the
  // slash behind.
  let out = path.replace(/\/{2,}/g, '/')
  while (out.startsWith('./')) out = out.slice(2)
  return out.replace(/\/+$/, '')
}

/** The one key a document is found by; one document, one session. */
export function docKey(doc: DocRef): string {
  switch (doc.kind) {
    case 'file':
      return `file:${doc.projectId}:${normalizeDocPath(doc.path)}`
    case 'paper':
      return `paper:${doc.paperId}`
    case 'draft':
      return `draft:${doc.draftId}`
  }
}

/**
 * The name a document session is titled with. A file gives its name without
 * the last extension; a paper or a draft has no title in its ref yet, so its
 * id is the only thing that says which document it is.
 */
export function docLabel(doc: DocRef): string {
  if (doc.kind === 'paper') return doc.paperId
  if (doc.kind === 'draft') return doc.draftId
  const path = normalizeDocPath(doc.path)
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  // A leading dot starts a hidden name, not an extension: `.env` stays `.env`.
  return dot > 0 ? name.slice(0, dot) : name
}

/**
 * The folder a conversation's tools run in. A file document sits inside a
 * project, and that project is the root; a plain conversation names its own.
 * The doc wins when both are set: the tools and the file have to agree. A
 * field that is not a non-empty string counts as absent, because the index also
 * asks this of a hand-edited session file.
 */
export function sessionProjectId(
  session: Pick<Session, 'projectId' | 'doc'>
): string | undefined {
  const doc = session.doc
  if (doc?.kind === 'file' && filled(doc.projectId)) return doc.projectId
  return filled(session.projectId) ? session.projectId : undefined
}

/**
 * The session already opened on this document, if there is one. A `DocRef` is
 * one session; when two files claim the same document anyway (a copy made by
 * hand, or a bug in an older build) the newest save wins. Nothing is merged
 * and nothing is migrated — the other file stays where it is, unopened.
 */
export function docSessionMeta(
  sessions: readonly SessionMeta[],
  doc: DocRef
): SessionMeta | undefined {
  const key = docKey(doc)
  let newest: SessionMeta | undefined
  for (const meta of sessions) {
    if (!meta.doc || docKey(meta.doc) !== key) continue
    if (!newest || meta.updatedAt > newest.updatedAt) newest = meta
  }
  return newest
}

/**
 * The files this project was read from most recently, one row per file for the
 * project page. A document opened twice has one row — the newest session speaks
 * for it — and papers and drafts are not files on this page. The order is the
 * last save, newest first, because that is when the reader was there.
 */
export function recentDocs(
  sessions: readonly SessionMeta[],
  projectId: string,
  limit = 5
): DocRef[] {
  const newest = new Map<string, { doc: DocRef; updatedAt: number }>()
  for (const meta of sessions) {
    if (meta.doc?.kind !== 'file') continue
    if (sessionProjectId(meta) !== projectId) continue
    const key = docKey(meta.doc)
    const seen = newest.get(key)
    if (!seen || meta.updatedAt > seen.updatedAt)
      newest.set(key, { doc: meta.doc, updatedAt: meta.updatedAt })
  }
  return [...newest.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, Math.max(0, limit))
    .map((row) => row.doc)
}
