import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { rankSources } from '../shared/conversationSearch'
import type { Project, Session, SessionMeta, SessionSearchHit, SessionSearchSource } from '../shared/types'
import { readJSONFile } from './atomicJson'
import { mapLimit } from './limited'
import { listProjects, listSessions, sessionsDir } from './store'

/**
 * ⌘K over every conversation on disk.
 *
 * The rail's list already knows each file's title and time; what a content
 * search adds is the text, and reading 300 session files on every keystroke
 * would be the whole cost of the feature. So the text is cached against the
 * file's mtime and size (the same facts the session index trusts) and only a
 * file that changed is parsed again. The matching and the snippets live in
 * `shared/conversationSearch`, where they are unit-tested.
 */

/** One conversation's searchable text, as last read from its file. */
interface CachedText {
  mtimeMs: number
  size: number
  messages: SessionSearchSource['messages']
}

const texts = new Map<string, CachedText>()
/** Files this process has read once, so a repeat query skips the read entirely. */
let warming: Promise<void> | null = null

/** A node's visible text: the answer's prose, the question's words. */
function messageText(session: Session): SessionSearchSource['messages'] {
  const seen = new Set<string>()
  const out: SessionSearchSource['messages'] = []
  const visit = (nodeId: string) => {
    if (seen.has(nodeId)) return
    seen.add(nodeId)
    const node = session.nodes[nodeId]
    const text = typeof node?.content === 'string' ? node.content.trim() : ''
    if (text) out.push({ nodeId, text, at: node.createdAt ?? 0 })
  }
  // Thread order is reading order: the main column first, its branches after.
  for (const thread of Object.values(session.threads)) for (const nodeId of thread.nodeIds) visit(nodeId)
  // A node no thread lists (a half-written branch, a retried answer) is still
  // text the reader can see by opening the conversation.
  for (const nodeId of Object.keys(session.nodes)) visit(nodeId)
  return out
}

/** The cached text of one file, read again only when mtime or size moved. */
async function readSource(
  meta: SessionMeta,
  projectName: string | undefined
): Promise<SessionSearchSource> {
  const empty: SessionSearchSource = {
    id: meta.id,
    title: meta.title,
    updatedAt: meta.updatedAt,
    ...(projectName ? { projectName } : {}),
    messages: []
  }
  const path = join(sessionsDir(), `${meta.id}.json`)
  const info = await stat(path).catch(() => null)
  if (!info) return empty
  const cached = texts.get(meta.id)
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size)
    return { ...empty, messages: cached.messages }
  const session = await readJSONFile<Session | null>(path, null).catch(() => null)
  if (!session || typeof session !== 'object' || !session.nodes)
    return { ...empty, messages: cached?.messages ?? [] }
  const messages = messageText(session)
  texts.set(meta.id, { mtimeMs: info.mtimeMs, size: info.size, messages })
  return { ...empty, messages }
}

/** Drop the text of conversations that no longer exist, so the map cannot grow. */
function prune(live: ReadonlySet<string>): void {
  for (const id of texts.keys()) if (!live.has(id)) texts.delete(id)
}

async function sourcesFor(metas: readonly SessionMeta[], read: boolean): Promise<SessionSearchSource[]> {
  const projects = new Map<string, Project>()
  for (const project of await listProjects()) projects.set(project.id, project)
  return mapLimit(metas, 8, (meta) => {
    const projectName = meta.projectId ? projects.get(meta.projectId)?.name : undefined
    if (!read)
      return Promise.resolve<SessionSearchSource>({
        id: meta.id,
        title: meta.title,
        updatedAt: meta.updatedAt,
        ...(projectName ? { projectName } : {}),
        messages: []
      })
    return readSource(meta, projectName)
  })
}

/**
 * Read every conversation's text once in the background, so the first typed
 * query is warm. Failures are the files' own: a damaged session is skipped.
 */
function warm(metas: readonly SessionMeta[]): void {
  if (warming) return
  warming = sourcesFor(metas, true)
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      warming = null
    })
}

/**
 * The overlay's rows. An empty query answers from the index alone and warms the
 * text cache behind it; a typed query reads only the files that changed.
 */
export async function searchSessions(query: string): Promise<SessionSearchHit[]> {
  const metas = await listSessions()
  prune(new Set(metas.map((meta) => meta.id)))
  if (!String(query ?? '').trim()) {
    const rows = await sourcesFor(metas, false)
    warm(metas)
    return rankSources('', rows)
  }
  return rankSources(query, await sourcesFor(metas, true))
}
