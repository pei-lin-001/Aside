import type { ManuscriptRow } from '../../shared/types'

/**
 * The manuscript list's own columns.
 *
 * Pure, so the list, its tests and anything else that counts rows agree.
 * Selection and ordering live in `shared/writing/manuscripts.ts` beside the
 * rules the main process also runs.
 */

/** `1 234 字`; a count is data, the unit is what reads it. */
export function wordsText(words: number): string {
  const n = Math.max(0, Math.round(words))
  return `${n.toLocaleString('en-US').replace(/,/g, ' ')} 字`
}

/** The row's second line: project, word count and when it was last written. */
export function rowMeta(row: ManuscriptRow, projectName: string, stamp: string): string {
  return [projectName, wordsText(row.words), stamp].filter(Boolean).join(' · ')
}

/**
 * The titles that appear more than once among the rows on screen.
 *
 * Two drafts imported from the same file carry the same title, and two rows
 * saying `刚刚` tell the reader nothing about which one they just brought in.
 * Those rows get a clock time instead of the relative stamp; every other row
 * keeps the friendlier word.
 */
export function duplicateTitles(rows: ReadonlyArray<Pick<ManuscriptRow, 'title'>>): Set<string> {
  const seen = new Set<string>()
  const twice = new Set<string>()
  for (const row of rows) {
    const title = row.title.trim()
    if (!title) continue
    if (seen.has(title)) twice.add(title)
    seen.add(title)
  }
  return twice
}

/**
 * `09:05` in the reader's own clock.
 *
 * Local time on purpose: a stamp exists to be compared with the wall clock, not
 * with a time zone. An impossible date has no stamp at all.
 */
export function clockTime(at: number | Date): string {
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** The row's stamp: the clock time when its title is shared, else the relative one. */
export function rowStamp(
  row: Pick<ManuscriptRow, 'title' | 'updatedAt'>,
  duplicates: ReadonlySet<string>,
  relative: string
): string {
  return duplicates.has(row.title.trim()) ? clockTime(row.updatedAt) : relative
}
