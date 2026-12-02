/**
 * The reference sheet's field model.
 *
 * A `Reference` is CSL-JSON: a type, arrays, date-parts, and keys that are not
 * all always present. The sheet is a form of labels and strings. This module is
 * the translation both ways, kept pure so the round trip — including "a field
 * the reader did not touch keeps the data it had" — is tested without a DOM.
 *
 * The one structural choice here: the venue is two stored fields
 * (`container-title` for a journal / proceedings / site, `publisher` for a
 * book / school / report), but one visible input whose label follows the type.
 * Keeping both lets a reader switch the type while filling the form and come
 * back without losing what they typed.
 */
import type { Reference } from '../../../../shared/writing/schema/json.ts'
import type { Numbering } from '../../../../shared/writing/schema/numbering.ts'
import { formatCitations } from '../../../../shared/writing/citations/index.ts'
import { missingFields } from '../../../../shared/writing/citations/missing.ts'
import { parseAuthorLines } from '../../../../shared/writing/citations/import.ts'
import { isPreprint } from '../../../../shared/writing/citations/links.ts'

export type ReferenceTypeKey =
  | 'article-journal'
  | 'paper-conference'
  | 'thesis'
  | 'book'
  | 'report'
  | 'webpage'
  | 'article'

export interface ReferenceTypeOption {
  value: ReferenceTypeKey
  label: string
}

/** The seven types the sheet offers; the letters are GB/T's carrier ids. */
export const REFERENCE_TYPES: ReferenceTypeOption[] = [
  { value: 'article-journal', label: '期刊论文 J' },
  { value: 'paper-conference', label: '会议论文 C' },
  { value: 'thesis', label: '学位论文 D' },
  { value: 'book', label: '专著 M' },
  { value: 'report', label: '报告 R' },
  { value: 'webpage', label: '网页 EB' },
  { value: 'article', label: '其他 Z' }
]

export interface ReferenceDraft {
  type: ReferenceTypeKey
  authors: string
  title: string
  /** `container-title`: journal, proceedings, newspaper, site. */
  container: string
  /** `publisher`: press, school, report publisher. */
  publisher: string
  place: string
  year: string
  volume: string
  issue: string
  page: string
  doi: string
  url: string
}

const TYPE_KEYS = new Map<string, ReferenceTypeKey>([
  ['article-journal', 'article-journal'],
  ['journal-article', 'article-journal'],
  ['article-magazine', 'article-journal'],
  ['periodical', 'article-journal'],
  ['paper-conference', 'paper-conference'],
  ['proceedings-article', 'paper-conference'],
  // A chapter is printed as M//container; the sheet's venue field is the
  // container, which is what C edits.
  ['chapter', 'paper-conference'],
  ['book-chapter', 'paper-conference'],
  ['book', 'book'],
  ['monograph', 'book'],
  ['classic', 'book'],
  ['thesis', 'thesis'],
  ['dissertation', 'thesis'],
  ['report', 'report'],
  ['standard', 'report'],
  ['webpage', 'webpage'],
  ['post', 'webpage'],
  ['post-weblog', 'webpage'],
  ['article', 'article']
])

export function typeKeyOf(type: unknown): ReferenceTypeKey {
  return TYPE_KEYS.get(String(type ?? '').toLowerCase()) ?? 'article'
}

const JOURNAL = new Set<ReferenceTypeKey>(['article-journal'])
const CONFERENCE = new Set<ReferenceTypeKey>(['paper-conference'])
const BOOKISH = new Set<ReferenceTypeKey>(['book', 'thesis'])

/** The visible venue row's label, by type. */
export function venueLabel(type: ReferenceTypeKey): string {
  if (JOURNAL.has(type)) return '期刊'
  if (CONFERENCE.has(type)) return '会议录'
  if (type === 'thesis') return '学校'
  if (type === 'webpage') return '网站'
  return '出版者'
}

/** Which stored field the visible venue row writes. */
function venueKey(type: ReferenceTypeKey): 'container' | 'publisher' {
  if (type === 'article-journal' || type === 'paper-conference' || type === 'webpage') return 'container'
  return 'publisher'
}

/** 出版地 is a book/thesis field in GB/T; the others do not print it there. */
export function showsPlace(type: ReferenceTypeKey): boolean {
  return BOOKISH.has(type)
}

export function venueOf(draft: ReferenceDraft): string {
  return draft[venueKey(draft.type)]
}

export function withVenue(draft: ReferenceDraft, value: string): ReferenceDraft {
  return { ...draft, [venueKey(draft.type)]: value }
}

/** The form as it opens on one stored item. */
export function draftOf(reference: Reference): ReferenceDraft {
  // A preprint prints as an electronic resource whatever CSL calls it, so the
  // sheet says 网页 EB too: two names for one entry would read as a bug.
  const type = isPreprint(reference) ? 'webpage' : typeKeyOf(reference.type)
  const issued = Array.isArray((reference.issued as { 'date-parts'?: unknown } | undefined)?.['date-parts'])
    ? (reference.issued as { 'date-parts': unknown[][] })['date-parts'][0]?.[0]
    : undefined
  return {
    type,
    authors: authorLines(reference),
    title: text(reference.title),
    container: text(reference['container-title']) || text(reference['event-title']),
    publisher: text(reference.publisher),
    place: text(reference['publisher-place']),
    year: issued === undefined || issued === null || !Number.isFinite(Number(issued)) ? '' : String(issued),
    volume: text(reference.volume),
    issue: text(reference.issue),
    page: text(reference.page),
    doi: text(reference.DOI) || text(reference.doi),
    url: text(reference.URL) || text(reference.url)
  }
}

export function emptyDraft(): ReferenceDraft {
  return {
    type: 'article-journal',
    authors: '',
    title: '',
    container: '',
    publisher: '',
    place: '',
    year: '',
    volume: '',
    issue: '',
    page: '',
    doi: '',
    url: ''
  }
}

/**
 * The stored item after a save.
 *
 * `typeTouched` is the one piece of state no draft carries: an item imported as
 * `chapter` shows as 专著 M, and pressing 完成 without touching the type must
 * keep it `chapter`, not silently rewrite it to `book`.
 */
export function referenceOf(draft: ReferenceDraft, base: Reference, typeTouched: boolean): Reference {
  const next: Reference = { ...base }
  next.type = typeTouched ? draft.type : base.type
  setOrDelete(next, 'title', draft.title)
  setOrDelete(next, 'container-title', draft.container)
  setOrDelete(next, 'publisher', draft.publisher)
  if (showsPlace(draft.type)) setOrDelete(next, 'publisher-place', draft.place)
  setOrDelete(next, 'volume', draft.volume)
  setOrDelete(next, 'issue', draft.issue)
  setOrDelete(next, 'page', draft.page)
  setOrDelete(next, 'URL', draft.url)
  // The project reads and writes the uppercase spellings; a lookup that brought
  // lowercase ones should not leave two of each behind.
  delete next.doi
  delete next.url
  const doi = draft.doi.trim()
  if (doi) next.DOI = doi
  else delete next.DOI

  const lines = draft.authors
  if (lines.trim() !== authorLines(base)) {
    const authors = parseAuthorLines(lines.split(/\r?\n/))
    if (authors.length) next.author = authors
    else delete next.author
  }

  // A year the reader did not touch keeps the stored date: a lookup may have
  // brought a month and a day, and rebuilding it from the year alone would
  // throw them away.
  if (draft.year.trim() !== yearOf(base)) {
    const year = Number(draft.year.trim())
    if (Number.isFinite(year) && year > 0) next.issued = { 'date-parts': [[Math.trunc(year)]] }
    else delete next.issued
  }

  return next
}

/** The visible field names that changed between two drafts, for the wash. */
export function changedFields(before: ReferenceDraft, after: ReferenceDraft): string[] {
  const keys: Array<keyof ReferenceDraft | 'venue'> = [
    'doi',
    'type',
    'authors',
    'title',
    'venue',
    'place',
    'year',
    'volume',
    'issue',
    'page',
    'url'
  ]
  return keys.filter((key) => {
    if (key === 'venue') return venueOf(before) !== venueOf(after)
    return before[key] !== after[key]
  })
}

/** One line for a Crossref candidate: title, then journal · year. */
export function candidateOf(reference: Reference): { title: string; meta: string } {
  const container = text(reference['container-title']) || text(reference['event-title'])
  const year = yearOf(reference)
  return {
    title: text(reference.title),
    meta: [container, year].filter(Boolean).join(' · ')
  }
}

/** The first author, as a title search wants it. */
export function firstAuthor(reference: Reference): string {
  const authors = reference.author
  if (!Array.isArray(authors) || !authors.length) return ''
  const first = authors[0]
  if (typeof first === 'string') return first
  if (!first || typeof first !== 'object') return ''
  const name = first as Record<string, unknown>
  const family = text(name.family)
  const given = text(name.given)
  if (!family) return text(name.literal)
  // Chinese names search as one word; a Western one keeps given-then-family,
  // which is how Crossref's own examples write a bibliography query.
  return /[\u3400-\u9fff]/.test(family) || /[\u3400-\u9fff]/.test(given)
    ? `${family}${given}`
    : [given, family].filter(Boolean).join(' ')
}

/** The bibliography's incomplete entries, in citation order. */
export function incompleteEntries(
  references: Reference[],
  numbering: Numbering
): Array<{ id: string; missing: string[] }> {
  const byId = new Map(references.map((reference) => [reference.id, reference]))
  return formatCitations(references, numbering)
    .entries.map((entry) => {
      const reference = byId.get(entry.id)
      return { id: entry.id, missing: reference ? missingFields(reference) : [] }
    })
    .filter((entry) => entry.missing.length > 0)
}

function authorLines(reference: Reference): string {
  const authors = reference.author
  if (!Array.isArray(authors)) return ''
  return authors
    .map((author) => {
      if (typeof author === 'string') return author.trim()
      if (!author || typeof author !== 'object') return ''
      const name = author as Record<string, unknown>
      const family = text(name.family)
      const given = text(name.given)
      const literal = text(name.literal)
      if (literal) return literal
      if (!family) return ''
      if (!given) return family
      // Chinese names print as one word; `李 明` in the textarea would parse as
      // a whole family name with a space in it.
      if (/[\u3400-\u9fff]/.test(family) || /[\u3400-\u9fff]/.test(given)) return `${family}${given}`
      return `${family}, ${given}`
    })
    .filter(Boolean)
    .join('\n')
}

function yearOf(reference: Reference): string {
  const value = reference.issued as { 'date-parts'?: unknown } | undefined
  const parts = value?.['date-parts']
  if (!Array.isArray(parts) || !Array.isArray(parts[0])) return ''
  const year = Number(parts[0][0])
  return Number.isFinite(year) && year > 0 ? String(year) : ''
}

function setOrDelete(target: Reference, key: string, value: string): void {
  const text = value.trim()
  if (text) target[key] = text
  else delete target[key]
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}
