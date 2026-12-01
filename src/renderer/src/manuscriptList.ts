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
