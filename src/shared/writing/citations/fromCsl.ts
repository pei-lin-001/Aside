/**
 * CSL-JSON from a DOI resolver or Crossref → the manuscript's `Reference`.
 *
 * The two services speak the same dialect, but not a narrow one: a title may be
 * a string or an array of strings, a container may be missing, an issue may be
 * a number, and the type vocabulary is Crossref's rather than GB/T's. This is
 * the one place that narrows it, so the sheet, the autofill and the tests all
 * see the same item shape.
 *
 * Pure: no network, no DOM. The lookup that produces the input lives in the
 * main process.
 */
import type { Reference } from '../schema/json.ts'
import { displayUrl, isPreprint, normalizeDoi, preprintUrl } from './links.ts'

/** Crossref / CSL types → the types `formatCitations` knows how to print. */
const TYPE_MAP: Record<string, string> = {
  'article-journal': 'article-journal',
  'journal-article': 'article-journal',
  'article-magazine': 'article-journal',
  periodical: 'article-journal',
  'article-newspaper': 'article-newspaper',
  'proceedings-article': 'paper-conference',
  'paper-conference': 'paper-conference',
  'book-chapter': 'chapter',
  chapter: 'chapter',
  book: 'book',
  monograph: 'book',
  classic: 'book',
  dissertation: 'thesis',
  thesis: 'thesis',
  report: 'report',
  'posted-content': 'article',
  article: 'article',
  webpage: 'webpage',
  post: 'webpage',
  'post-weblog': 'webpage',
  dataset: 'dataset',
  standard: 'standard',
  patent: 'patent'
}

/** Fields carried through untouched when the service sends them. */
const KEPT = [
  'edition',
  'language',
  'number',
  'editor',
  'translator',
  'event-title',
  'abstract'
] as const

export function fromCsl(input: unknown): Reference {
  const csl = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const title = firstText(csl.title)
  const doi = normalizeDoi(firstText(csl.DOI) || firstText(csl.doi))
  const year = dateYear(csl.issued) || dateYear(csl['published-print']) || dateYear(csl['published-online'])
  const reference: Reference = {
    id: idOf(doi, title, year),
    type: TYPE_MAP[String(csl.type ?? '').toLowerCase()] ?? 'article'
  }

  if (title) reference.title = title
  const authors = namesOf(csl.author)
  if (authors.length) reference.author = authors
  const container = firstText(csl['container-title'])
  if (container) reference['container-title'] = container

  const issued = dateParts(csl.issued) ?? dateParts(csl['published-print']) ?? dateParts(csl['published-online'])
  if (issued) reference.issued = { 'date-parts': [issued] }

  const page = firstText(csl.page)
  if (page) reference.page = page
  const volume = text(csl.volume)
  if (volume) reference.volume = volume
  const issue = text(csl.issue)
  if (issue) reference.issue = issue
  const publisher = firstText(csl.publisher)
  if (publisher) reference.publisher = publisher
  const place = firstText(csl['publisher-place'])
  if (place) reference['publisher-place'] = place
  const event = firstText(csl['event-title'])
  if (event) reference['event-title'] = event
  // A resolver address is the DOI, and printing both says it twice; the sheet
  // cannot tell the reader which one to edit either. Other URLs are kept.
  const url = displayUrl(firstText(csl.URL) || firstText(csl.url))
  if (url) reference.URL = url
  // The registrar's own spelling: DOI comparison is case-insensitive, printing
  // is not ours to change.
  if (doi) reference.DOI = doi

  for (const key of KEPT) {
    const value = csl[key]
    if (Array.isArray(value) ? value.length > 0 : text(value).length > 0) reference[key] = value
  }

  // A preprint's own address when the resolver only gave us the DOI: arXiv's
  // identifier prefix maps to a page, so the entry can be printed with an
  // address without asking a second service.
  if (isPreprint(reference) && !reference.URL && reference.DOI) {
    const address = preprintUrl(String(reference.DOI))
    if (address) reference.URL = address
  }

  return reference
}

/**
 * The base item with every non-empty field of `incoming` on top; the base's id
 * always wins.
 *
 * A lookup is an enrichment, not a replacement: Crossref frequently has no
 * page and a DOI response frequently has no publisher place, and erasing what
 * the reader already typed or what the library already knew because a service
 * was silent is the wrong kind of "update".
 */
export function mergeReference(base: Reference, incoming: Reference): Reference {
  const merged: Reference = { ...base, id: base.id }
  for (const [key, value] of Object.entries(incoming)) {
    if (key === 'id') continue
    if (isEmpty(value)) continue
    merged[key] = value
  }
  return merged
}

/**
 * The autofill's merge: only fields the entry does not have yet are taken from
 * the metadata.
 *
 * A library citation arrives with the title, authors and year the library
 * knows; the DOI response supplies the journal, volume, issue, pages and DOI.
 * Leaving a non-empty field alone is also what keeps a hand-edited entry from
 * being overwritten when the same paper is cited again on a later visit — the
 * reference list keeps the reader's words, and only the gaps are filled.
 */
export function fillMissingReference(base: Reference, incoming: Reference): Reference {
  const merged: Reference = { ...base }
  for (const [key, value] of Object.entries(incoming)) {
    if (key === 'id') continue
    if (isEmpty(value) || !isEmpty(merged[key])) continue
    merged[key] = value
  }
  return merged
}

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') {
    const object = value as Record<string, unknown>
    if ('date-parts' in object) {
      const parts = object['date-parts']
      return !Array.isArray(parts) || parts.length === 0
    }
    return Object.keys(object).length === 0
  }
  return false
}

function idOf(doi: string, title: string, year: string): string {
  if (doi) {
    const slug = doi.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    if (slug) return `doi-${slug}`
  }
  const stem = title
    .trim()
    .slice(0, 40)
    .replace(/\s+/g, '-')
    .replace(/[\\/:*?"<>|]+/g, '')
  return stem ? `ref-${year ? `${year}-` : ''}${stem}` : 'ref-item'
}

export { normalizeDoi }

function namesOf(value: unknown): Array<Record<string, string>> {
  if (!Array.isArray(value)) return []
  const names: Array<Record<string, string>> = []
  for (const item of value) {
    if (typeof item === 'string') {
      if (item.trim()) names.push({ literal: item.trim() })
      continue
    }
    if (!item || typeof item !== 'object') continue
    const raw = item as Record<string, unknown>
    const name: Record<string, string> = {}
    for (const key of ['family', 'given', 'literal', 'suffix', 'particle', 'non-dropping-particle']) {
      const part = text(raw[key])
      if (part) name[key] = part
    }
    if (name.literal || name.family) names.push(name)
  }
  return names
}

function dateParts(value: unknown): number[] | null {
  if (!value || typeof value !== 'object') return null
  const raw = (value as { 'date-parts'?: unknown })['date-parts']
  if (!Array.isArray(raw) || !Array.isArray(raw[0])) return null
  const parts = (raw[0] as unknown[])
    .slice(0, 3)
    .map((part) => Number(part))
    .filter((part) => Number.isFinite(part) && part > 0)
  return parts.length ? parts : null
}

function dateYear(value: unknown): string {
  return String(dateParts(value)?.[0] ?? '')
}

function firstText(value: unknown): string {
  if (Array.isArray(value)) return text(value[0])
  return text(value)
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}
