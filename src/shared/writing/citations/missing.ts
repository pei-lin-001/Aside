/**
 * What a bibliography entry is missing before it can be printed as a complete
 * GB/T 7714—2015 entry.
 *
 * "Complete" is per type: a journal article needs its journal, year, volume or
 * issue and pages; a conference paper needs the proceedings, year and pages; a
 * thesis needs its school and year. A missing name here is the same name the
 * reference sheet uses for its field, so the tag under the entry and the field
 * the reader has to fill say one word for one thing.
 *
 * Pure: no DOM, no network.
 */
import type { Reference } from '../schema/json.ts'
import { isPreprint } from './links.ts'

const JOURNAL = new Set(['article-journal', 'article-magazine', 'periodical', 'journal-article'])
const CONFERENCE = new Set(['paper-conference', 'proceedings-article', 'chapter', 'book-chapter'])
const BOOK = new Set(['book', 'monograph', 'classic'])
const THESIS = new Set(['thesis', 'dissertation'])
const ONLINE = new Set(['webpage', 'post', 'post-weblog'])

export function missingFields(reference: Reference): string[] {
  const type = String(reference.type ?? '').toLowerCase()
  const missing: string[] = []
  if (!hasAuthor(reference)) missing.push('作者')
  if (!text(reference.title)) missing.push('题名')

  if (JOURNAL.has(type)) {
    if (!text(reference['container-title'])) missing.push('期刊')
    if (!hasYear(reference)) missing.push('年')
    if (!text(reference.volume) && !text(reference.issue)) missing.push('卷期')
    if (!text(reference.page)) missing.push('页码')
  } else if (CONFERENCE.has(type)) {
    if (!text(reference['container-title']) && !text(reference['event-title'])) missing.push('会议录')
    if (!hasYear(reference)) missing.push('年')
    if (!text(reference.page)) missing.push('页码')
  } else if (THESIS.has(type)) {
    if (!text(reference.publisher)) missing.push('学校')
    if (!hasYear(reference)) missing.push('年')
  } else if (BOOK.has(type)) {
    if (!text(reference.publisher)) missing.push('出版者')
    if (!text(reference['publisher-place'])) missing.push('出版地')
    if (!hasYear(reference)) missing.push('年')
  } else if (ONLINE.has(type) || isPreprint(reference)) {
    // A preprint prints as an electronic resource, so it needs an address in
    // the same sense a web page does.
    if (!text(reference.URL) && !text(reference.url)) missing.push('URL')
  } else if (type === 'report' || type === 'standard') {
    if (!text(reference.publisher)) missing.push('出版者')
    if (!hasYear(reference)) missing.push('年')
  } else if (!hasYear(reference)) {
    missing.push('年')
  }

  return missing
}

function hasAuthor(reference: Reference): boolean {
  const authors = reference.author
  if (!Array.isArray(authors)) return false
  return authors.some((author) => {
    if (typeof author === 'string') return author.trim().length > 0
    if (!author || typeof author !== 'object') return false
    const name = author as Record<string, unknown>
    return Boolean(text(name.family) || text(name.literal))
  })
}

function hasYear(reference: Reference): boolean {
  const issued = reference.issued
  if (!issued || typeof issued !== 'object') return false
  const parts = (issued as { 'date-parts'?: unknown })['date-parts']
  if (!Array.isArray(parts) || !Array.isArray(parts[0])) return false
  const year = Number(parts[0][0])
  return Number.isFinite(year) && year > 0
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}
