/**
 * The rules of a manuscript folder, shared by the window that lists it and the
 * main process that writes it.
 *
 * A manuscript is one folder inside a project:
 *
 *   <project>/文稿/<folder>/document.json
 *   <project>/文稿/<folder>/references.json
 *   <project>/文稿/<folder>/assets/…
 *
 * The folder name is chosen when the manuscript is created and never follows
 * the title afterwards, so a reader who renames a heading does not move the
 * file under a link someone just sent. The title a list shows is the title
 * node's text, and the folder name is only the fallback.
 *
 * Pure: no Node, DOM or Electron APIs.
 */
import type { Reference } from './schema/json.ts'

/** The folder a project keeps its manuscripts in. */
export const MANUSCRIPTS_DIR = '文稿'

/** The name a new manuscript starts with; the reader renames it by writing. */
export const UNTITLED = '未命名文稿'

export interface ManuscriptSummary {
  projectId: string
  /** Folder name inside `文稿/`; the manuscript's stable address. */
  folder: string
  /** The title node's text, or the folder name when it is empty. */
  title: string
  /** 字数 as `shared/writing/wordCount.ts` counts it, for the list's 字数 column. */
  words: number
  /** `document.json`'s modification time. */
  updatedAt: number
}

/** The shape `document.json` holds; widened so a hand-edited file is readable. */
export interface DocumentJson {
  type?: string
  attrs?: Record<string, unknown>
  content?: unknown[]
}

/**
 * `未命名文稿`, then `未命名文稿 2`, `未命名文稿 3`… for the first free name.
 *
 * Computed from the names already on disk rather than from a counter: two
 * windows create at once, and both read the same folder before either writes;
 * the loser of that race re-checks and picks the next number instead of
 * overwriting the winner (see `createManuscript`).
 */
export function uniqueFolderName(taken: Iterable<string>, base = UNTITLED): string {
  const used = new Set(taken)
  if (!used.has(base)) return base
  for (let n = 2; ; n += 1) {
    const next = `${base} ${n}`
    if (!used.has(next)) return next
  }
}

/**
 * Every piece of text under one node type, in document order. The title is the
 * only place a manuscript's name lives, so both sides read it here.
 */
function textOfNode(json: DocumentJson, type: string): string {
  let out = ''
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const item = node as { type?: string; text?: string; content?: unknown[] }
    if (item.type === 'text' && typeof item.text === 'string') out += item.text
    if (Array.isArray(item.content)) for (const child of item.content) visit(child)
  }
  if (json.type === type) visit(json)
  for (const child of json.content ?? []) {
    const item = child as { type?: string } | null
    if (item?.type === type) visit(item)
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** The title a list shows: the title node's text, else the folder name. */
export function titleOf(json: DocumentJson | null | undefined, folder: string): string {
  const title = json ? textOfNode(json, 'title') : ''
  return title || folder
}

/**
 * The same document with its title line saying `title`.
 *
 * Renaming from the list and typing in the page have to be one edit of one
 * place: the list, the page head, the export's file name and the page's own
 * first line all read the title node (`titleOf`). A title node keeps its
 * attributes; a document without one gets it first, where the schema allows it
 * and where a reader expects it.
 */
export function withManuscriptTitle(json: DocumentJson, title: string): DocumentJson {
  const words = title.replace(/\s+/g, ' ').trim()
  const content = Array.isArray(json.content) ? json.content.slice() : []
  const at = content.findIndex((child) => {
    const item = child as { type?: string } | null
    return item?.type === 'title'
  })
  const node = {
    ...(at >= 0 ? (content[at] as Record<string, unknown>) : { type: 'title' }),
    type: 'title',
    content: words ? [{ type: 'text', text: words }] : []
  }
  if (at >= 0) content[at] = node
  else content.unshift(node)
  return { ...json, content }
}

/**
 * 字数 for a list row: the count `shared/writing/wordCount.ts` defines, so the
 * list, the history panel and the editor's status line read the same number.
 * Kept under this name because the list's callers ask for a count of a
 * manuscript, not of a string.
 */
export { countDocumentWords as wordCount } from './wordCount.ts'

/** Which project's manuscripts the list shows. Same shape as the paper filter. */
export type ManuscriptFilter = { kind: 'all' } | { kind: 'project'; projectId: string }

export const ALL_MANUSCRIPTS: ManuscriptFilter = { kind: 'all' }

/** Rows in the order the list shows them: most recently written first. */
export function sortManuscripts(rows: readonly ManuscriptSummary[]): ManuscriptSummary[] {
  return [...rows].sort(
    (a, b) =>
      b.updatedAt - a.updatedAt ||
      (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0)
  )
}

export function filterManuscripts(
  rows: readonly ManuscriptSummary[],
  filter: ManuscriptFilter
): ManuscriptSummary[] {
  if (filter.kind === 'all') return sortManuscripts(rows)
  return sortManuscripts(rows.filter((row) => row.projectId === filter.projectId))
}

/** A filter naming a project that no longer exists falls back to 全部. */
export function resolveManuscriptFilter(
  filter: ManuscriptFilter,
  projectIds: readonly string[]
): ManuscriptFilter {
  if (filter.kind === 'all') return filter
  return projectIds.includes(filter.projectId) ? filter : ALL_MANUSCRIPTS
}

/** `12 篇` beside the head's count; the list owns the wording. */
export function manuscriptCountText(count: number): string {
  return `${count} 篇`
}

/** A manuscript folder's files, once read: what the view needs to open it. */
export interface ManuscriptContent {
  title: string
  document: { schemaVersion: number; doc: unknown }
  references: Reference[]
  /** File names inside `assets/`; `image.src` is `assets/<name>`. */
  assets: string[]
}

/**
 * The `document.json` a brand new manuscript gets: an empty title line above
 * one empty paragraph.
 *
 * The title is a node, not a file name, so the first thing the reader types is
 * the manuscript's own title — the head, the list and the export's default
 * file name all read it. A title row that is empty shows its placeholder and
 * exports nothing, which is why creating one first costs nothing.
 */
export function emptyDocument(): { schemaVersion: number; doc: unknown } {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [{ type: 'title' }, { type: 'paragraph' }]
    }
  }
}
