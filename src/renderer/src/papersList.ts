import type { PaperEvent, PaperMeta, PaperProgress } from '../../shared/paper'
import { cleanAuthorLines } from '../../shared/paper.ts'
import type { Project } from '../../shared/types'

/**
 * The library list's own rules: which rows a filter shows, what a row says
 * about the work behind it, and how the rows are ordered.
 *
 * Pure, so the list component, the rail's count and the tests read one copy of
 * each rule. Nothing here knows about IPC or React.
 */

/** The project filter above the list: the whole library, or one project's papers. */
export type PaperFilter = { kind: 'all' } | { kind: 'project'; projectId: string }

/** The filter the list opens with; a constant so its identity never changes. */
export const ALL_PAPERS: PaperFilter = { kind: 'all' }

/** Rows in the order the library shows them: newest import first. */
export function sortPapers(papers: readonly PaperMeta[]): PaperMeta[] {
  return [...papers].sort(
    (a, b) => b.addedAt - a.addedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  )
}

/** The rows a filter leaves. A paper in several projects shows under each. */
export function filterPapers(
  papers: readonly PaperMeta[],
  filter: PaperFilter
): PaperMeta[] {
  if (filter.kind === 'all') return sortPapers(papers)
  return sortPapers(papers.filter((paper) => paper.projectIds.includes(filter.projectId)))
}

/**
 * The filter's label. A project that was removed is not a filter any more; the
 * caller resolves the choice against the project list before asking.
 */
export function filterLabel(filter: PaperFilter, projects: readonly Project[]): string {
  if (filter.kind === 'all') return '全部'
  return projects.find((item) => item.id === filter.projectId)?.name ?? '全部'
}

/**
 * The filter, checked against the projects that still exist. A filter naming a
 * removed project falls back to the whole library rather than to an empty list
 * with a name nobody can see in the filter row.
 */
export function resolveFilter(
  filter: PaperFilter,
  projects: readonly Project[]
): PaperFilter {
  if (filter.kind === 'all') return filter
  return projects.some((project) => project.id === filter.projectId) ? filter : ALL_PAPERS
}

/** `12`: the count in the rail beside 论文库, and in the list's own head. */
export const paperCount = (papers: readonly PaperMeta[]): number => papers.length

/** The stage word for a progress report. */
export function stageLabel(progress: PaperProgress | undefined): string {
  if (!progress) return ''
  switch (progress.stage) {
    case 'upload':
      return '上传中'
    case 'parse':
      return '解析中'
    case 'structure':
      return '整理中'
    case 'translate':
      return '翻译中'
  }
}

/**
 * Where the row's work stands, as one line of data.
 *
 * `ready` is silent — a finished paper has nothing to report — unless the last
 * translation pass left units behind, which is the one thing about a readable
 * paper a reader has to act on. A failure says the reason; the retry beside it
 * is the action.
 */
export function statusText(meta: PaperMeta): string {
  if (meta.status === 'failed') return meta.error?.trim() || '失败'
  if (meta.status === 'ready') {
    const failed = meta.failedUnits ?? 0
    const pending = meta.pendingUnits ?? 0
    if (!failed && !pending) return ''
    return [failed ? `${failed} 段未译` : '', pending ? `${pending} 段待译` : '']
      .filter(Boolean)
      .join(' · ')
  }
  const stage = stageLabel(meta.progress)
  const done = meta.progress?.done ?? 0
  const total = meta.progress?.total ?? 0
  // A stage that reports a count says how far it has got; one that does not
  // only names itself, rather than printing a zero as if it were data.
  if (total > 0) return `${stage} ${done} / ${total}`
  return stage
}

/** `1998`; absent until MinerU has answered with one. */
export function yearOf(meta: PaperMeta): string {
  return meta.year && meta.year > 0 ? String(meta.year) : ''
}

/**
 * `Ada Lovelace, Alan Turing · 1998`: authors and year, one quiet line.
 *
 * The names are cleaned on the way out, never on disk: a row written before
 * `cleanAuthorName` existed carries the PDF's own superscripts, and a read is
 * the only place they can be taken out without rewriting the reader's library.
 */
export function byline(meta: PaperMeta): string {
  const authors = cleanAuthorLines(meta.authors).join(', ').trim()
  return [authors, yearOf(meta)].filter(Boolean).join(' · ')
}

/**
 * What a row is called.
 *
 * The parsed title once there is one; before that, the file the reader
 * imported — the only name the paper has that they would recognise. The id is
 * the last resort, for a row written by an older version that stored no file
 * name, or by hand: it is still better than an empty line.
 */
export function paperTitle(meta: PaperMeta): string {
  return meta.title.trim() || meta.fileName?.trim() || meta.id
}

/** The projects a paper is filed under, by name; unknown ids are dropped. */
export function projectNames(meta: PaperMeta, projects: readonly Project[]): string[] {
  const known = new Map(projects.map((project) => [project.id, project.name]))
  return meta.projectIds
    .map((id) => known.get(id))
    .filter((name): name is string => Boolean(name))
}

/** The row's 所属项目 cell: the names, or nothing when it is unfiled. */
export function projectText(meta: PaperMeta, projects: readonly Project[]): string {
  return projectNames(meta, projects).join('、')
}

/**
 * Whether a paper is still being worked on. A ready paper reports unit debt,
 * not work: nothing is running behind it.
 */
export function inProgress(meta: PaperMeta): boolean {
  return meta.status === 'parsing' || meta.status === 'translating'
}

/** `12 篇` in the list's head: a count is data, the unit is what reads it. */
export function countText(count: number): string {
  return `${count} 篇`
}

/**
 * The list after one pipeline event. A `meta` carries the whole row, so it
 * replaces the row in place; a row for a paper the list does not have yet (the
 * first import's event can beat the re-read) is added, because losing it would
 * leave the library short a paper until the next read.
 */
export function applyPaperEvent(
  papers: readonly PaperMeta[],
  event: PaperEvent
): readonly PaperMeta[] {
  // A translation batch says nothing about the list: the same array is returned,
  // so the store's equality check keeps every row mounted and untouched.
  if (event.type === 'translation') return papers
  if (event.type === 'removed') return papers.filter((paper) => paper.id !== event.paperId)
  const index = papers.findIndex((paper) => paper.id === event.meta.id)
  if (index < 0) return sortPapers([...papers, event.meta])
  return papers.map((paper, at) => (at === index ? event.meta : paper))
}
