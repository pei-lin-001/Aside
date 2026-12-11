import type { DocRef, Project, Session } from './types'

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
    case 'manuscript':
      // A manuscript is a folder inside a project (`文稿/<folder>/document.json`),
      // so it is named the way every writing channel names one.
      return filled(doc.projectId) && filled(doc.folder)
        ? { kind: 'manuscript', projectId: doc.projectId, folder: doc.folder }
        : undefined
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
    case 'manuscript':
      return `manuscript:${doc.projectId}:${doc.folder}`
    case 'draft':
      return `draft:${doc.draftId}`
  }
}

/**
 * The name a document is written under. A file gives its name without the last
 * extension; a paper or a draft has no title in its ref yet, so its id is the
 * only thing that says which document it is.
 */
export function docLabel(doc: DocRef): string {
  if (doc.kind === 'paper') return doc.paperId
  if (doc.kind === 'draft') return doc.draftId
  // A manuscript's folder is its name on disk; its title can change, the folder
  // cannot, and a quote has to point at something stable.
  if (doc.kind === 'manuscript') return doc.folder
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
 * Whether the current conversation may open a project's file or folder.
 *
 * A project's files are its conversations' to read: a plain conversation has
 * no project, and a conversation in one project must not open another's. An
 * old file session counts as the project in its `doc`, the same rule the
 * tools use.
 */
export function canOpenProjectFile(
  session: Pick<Session, 'projectId' | 'doc'> | null | undefined,
  projectId: string
): boolean {
  if (!session || !filled(projectId)) return false
  return sessionProjectId(session) === projectId
}

/**
 * The two things a conversation's project contributes to its prompt: where the
 * tools may work, and the reader's own rules for that folder. Read from the
 * project list by id, so a conversation moved to another project speaks with the
 * new project's instructions on its very next request.
 */
export function projectScope(
  projects: readonly Project[],
  session: Pick<Session, 'projectId' | 'doc'>
): { root?: string; instructions?: string } {
  const id = sessionProjectId(session)
  const project = id ? projects.find((item) => item.id === id) : undefined
  const instructions = project?.instructions?.trim()
  return {
    ...(project?.root ? { root: project.root } : {}),
    ...(instructions ? { instructions } : {})
  }
}

