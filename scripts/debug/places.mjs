/**
 * From a place shorthand to the `Place` the bridge's `goto` takes.
 *
 * The ids are the seed's own: titles are resolved by reading the profile the
 * seed wrote (`sessions/<id>.json`, `library/index.json`, `projects.json`,
 * `文稿/<name>/document.json`), never by a second list kept beside it. A
 * `dbg start --seed tour` session therefore understands the same titles a
 * reader sees on screen, and a scenario's own seed works the same way.
 */
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { join, relative, isAbsolute, resolve } from 'node:path'

const readJson = async (path, fallback = null) => {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return fallback
  }
}

const list = async (path) => {
  try {
    return await readdir(path, { withFileTypes: true })
  } catch {
    return []
  }
}

/** The title a manuscript's `document.json` gives it (the editor's own first line). */
function documentTitle(document) {
  const nodes = document?.doc?.content ?? []
  const title = nodes.find((node) => node?.type === 'title')
  const text = (title?.content ?? []).map((part) => part?.text ?? '').join('')
  return text.trim()
}

/**
 * Everything a place shorthand can name, read from one profile folder.
 *
 * One read per `goto`/`tour` is enough: the seed writes the profile before the
 * app starts and nothing the debug interface does changes a title.
 */
export async function readSeedData(userData) {
  const projects = (await readJson(join(userData, 'projects.json'), [])) ?? []

  const sessions = []
  for (const entry of await list(join(userData, 'sessions'))) {
    if (!entry.name.endsWith('.json')) continue
    const session = await readJson(join(userData, 'sessions', entry.name))
    if (!session?.id) continue
    sessions.push({
      id: session.id,
      title: String(session.title ?? ''),
      projectId: session.projectId ?? null,
      manuscript: session.manuscript ?? null,
      updatedAt: session.updatedAt ?? session.createdAt ?? 0
    })
  }
  sessions.sort((a, b) => b.updatedAt - a.updatedAt)

  const index = await readJson(join(userData, 'library', 'index.json'), null)
  let papers = Array.isArray(index?.papers) ? index.papers : []
  if (!papers.length) {
    for (const entry of await list(join(userData, 'library'))) {
      if (!entry.isDirectory()) continue
      const meta = await readJson(join(userData, 'library', entry.name, 'meta.json'))
      if (meta) papers.push(meta)
    }
  }

  const manuscripts = []
  for (const project of projects) {
    for (const entry of await list(join(project.root, '文稿'))) {
      if (!entry.isDirectory()) continue
      const document = await readJson(join(project.root, '文稿', entry.name, 'document.json'))
      manuscripts.push({
        folder: entry.name,
        title: documentTitle(document),
        projectId: project.id,
        projectName: project.name,
        root: project.root
      })
    }
  }

  return {
    userData,
    projects: projects.map((project) => ({ id: project.id, name: project.name, root: project.root })),
    sessions,
    papers: papers.map((paper) => ({ id: paper.id, title: String(paper.title ?? '') })),
    manuscripts
  }
}

/** One candidate line, for an error a person can act on. */
function candidates(items, describe, limit = 8) {
  if (!items.length) return '（没有可选的）'
  const shown = items.slice(0, limit).map(describe)
  return shown.join('、') + (items.length > limit ? ` …共 ${items.length} 个` : '')
}

/**
 * Exact id, then exact title, then the one title that contains the text. A
 * substring that matches more than one row is an error: picking the first would
 * make a typo look like a success.
 */
function pick(items, ref, describe) {
  const byId = items.find((item) => item.id === ref || item.folder === ref)
  if (byId) return byId
  const exact = items.filter((item) => item.title === ref)
  if (exact.length === 1) return exact[0]
  const partial = items.filter((item) => item.title && item.title.includes(ref))
  if (partial.length === 1) return partial[0]
  if (partial.length > 1)
    throw new Error(`「${ref}」匹配到 ${partial.length} 个：${candidates(partial, describe)}`)
  throw new Error(`找不到「${ref}」，可选的是：${candidates(items, describe)}`)
}

const describeSession = (session) => `${session.title || '(无标题)'} [${session.id}]`
const describePaper = (paper) => `${paper.title || '(无标题)'} [${paper.id}]`
const describeManuscript = (manuscript) => `${manuscript.title || '(无标题)'} [${manuscript.folder}]`

/** The project a path belongs to: the deepest root that contains it. */
function projectOfPath(absolutePath, projects) {
  const matches = projects.filter(
    (project) => absolutePath === project.root || absolutePath.startsWith(`${project.root}/`)
  )
  return matches.sort((a, b) => b.root.length - a.root.length)[0] ?? null
}

/**
 * The project a bare relative path belongs to, when the caller typed a name a
 * person can see in the rail (`file:notes.md`). The first root that holds the
 * file wins; the app's own read is what decides whether it can be opened.
 */
function projectOfName(path, projects) {
  return projects.find((project) => existsSync(join(project.root, path))) ?? null
}

/**
 * The conversation a project file opens from: the newest ordinary conversation
 * of that project (`docs/model.md` §四 — the right column is the conversation
 * the file was opened from, and it must belong to the file's project).
 */
function sessionForProject(data, projectId) {
  const ordinary = data.sessions.filter((session) => !session.manuscript)
  const own = ordinary.filter((session) => session.projectId === projectId)
  const chosen = own[0] ?? ordinary[0] ?? data.sessions[0]
  if (!chosen)
    throw new Error(`项目 ${projectId} 里没有可以承载这份文件的对话，先在这个项目里开一段对话`)
  return chosen
}

/**
 * A parsed shorthand plus the seed's data → the `Place` from `src/shared/debug.ts`.
 *
 * Throws with the list of what is there when a title matches nothing, so a
 * wrong title is a message rather than a wrong place.
 */
export function resolvePlace(spec, data) {
  switch (spec.kind) {
    case 'library':
      return { kind: 'library' }
    case 'manuscripts':
      return { kind: 'manuscripts' }
    case 'notes':
      return { kind: 'notes', scope: spec.scope }
    case 'settings':
      return { kind: 'settings', tab: spec.tab }
    case 'conversation': {
      // The rail only lists ordinary conversations; a manuscript's own
      // conversation is reached by opening the manuscript.
      const ordinary = data.sessions.filter((session) => !session.manuscript)
      const session = pick(ordinary.length ? ordinary : data.sessions, spec.ref, describeSession)
      return { kind: 'conversation', sessionId: session.id }
    }
    case 'paper': {
      const paper = pick(data.papers, spec.ref, describePaper)
      return { kind: 'paper', paperId: paper.id }
    }
    case 'manuscript': {
      const manuscript = pick(data.manuscripts, spec.ref, describeManuscript)
      return { kind: 'manuscript', projectId: manuscript.projectId, folder: manuscript.folder }
    }
    case 'projectFile': {
      const project = isAbsolute(spec.path)
        ? projectOfPath(spec.path, data.projects)
        : projectOfName(spec.path, data.projects)
      if (!project)
        throw new Error(
          `找不到 ${spec.path} 所属的项目，可选的项目根是：${candidates(data.projects, (item) => item.root)}`
        )
      const absolutePath = isAbsolute(spec.path) ? spec.path : resolve(project.root, spec.path)
      const path = relative(project.root, absolutePath) || spec.path
      const session = sessionForProject(data, project.id)
      return { kind: 'projectFile', sessionId: session.id, path }
    }
    default:
      throw new Error(`不认识的地方类型 ${spec.kind}`)
  }
}
