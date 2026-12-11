/**
 * Citation formatting — GB/T 7714—2015, numeric style (顺序编码制), written
 * here rather than delegated to citeproc (CPAL/AGPL).
 *
 * CONTRACT (frozen; changing a signature here needs the lead's approval):
 * - `formatCitations(references, numbering, options?)` → `FormattedCitation`
 * - `withLocator(marker, locator?)` — append a page locator to a marker
 * - `anchorName(id)`, `bibKey(id)`
 *
 * Pure TypeScript: no Node, DOM or Electron APIs, so the renderer, the main
 * process and the tests all import it.
 *
 * The output is plain text, not HTML: every exporter prints it into Word,
 * Typst, LaTeX and Markdown, and none of them wants a `<sup>` in its source.
 * Inline markers therefore look like `[1]`, `[1-3]`, `[1,3,5]` and the
 * exporters decide about superscripts themselves.
 *
 * The rules implemented here follow the standard's own examples (GB/T
 * 7714—2015, 4.1–4.6) and the vendored `gb-t-7714-2015-numeric.csl` that the
 * editor spike used as its reference. Where the two disagree — English entries
 * use `et al.` and `2nd ed.`, the CSL locale would print `等` and `2 版` — the
 * standard wins, because a Chinese-style `[J]. 计算机学报` and an English-style
 * `[J]. Science` are not the same sentence.
 */
import type { Reference } from '../schema/json.ts'
import type { Numbering } from '../schema/numbering.ts'
import { displayUrl, isPreprint, normalizeDoi, preprintUrl } from './links.ts'

export interface FormattedCitation {
  /**
   * Inline marker for a citation node, keyed by the node's ids joined with
   * ",". No locator: consumers append the node's own with `withLocator`.
   */
  markers: Record<string, string>
  /** Bibliography entries in citation order. */
  entries: Array<{ id: string; /** "[1]" prefix, already formatted. */ label: string; text: string }>
  /** Order of first appearance, which is what the numeric style numbers by. */
  order: string[]
}

export interface CitationOptions {
  /** Also list these entries after the cited ones. */
  uncited?: Reference[]
}

type Lang = 'zh' | 'en'

interface CslName {
  family?: string
  given?: string
  suffix?: string
  literal?: string
  'non-dropping-particle'?: string
  particle?: string
}

// ---------------------------------------------------------------------------
// Formatting a whole document
// ---------------------------------------------------------------------------

export function formatCitations(
  references: Reference[],
  numbering: Numbering,
  options: CitationOptions = {}
): FormattedCitation {
  const byId = new Map(references.map((reference) => [reference.id, reference]))
  const cited = numbering.citationOrder.filter((id) => byId.has(id))
  const extra = (options.uncited ?? [])
    .map((reference) => reference.id)
    .filter((id) => byId.has(id) && !cited.includes(id))
  const order = [...cited, ...extra]
  const number = new Map(order.map((id, index) => [id, index + 1]))

  const markers: Record<string, string> = {}
  for (const occurrence of numbering.citations) {
    const key = occurrence.ids.join(',')
    if (key in markers) continue
    // A marker is keyed by ids alone, so a locator cannot live here: two
    // citations of the same item with different pages would overwrite each
    // other. Consumers append the node's own locator with `withLocator`.
    markers[key] = clusterMarker(occurrence.ids.map((id) => number.get(id)))
  }

  const entries = order.map((id, index) => ({
    id,
    label: `[${index + 1}]`,
    text: formatEntry(byId.get(id)!)
  }))

  return { markers, entries, order }
}

/**
 * One bracket without a locator. Numbers are ascending and runs of three or
 * more collapse: `[1]`, `[1,3,5]`, `[1-3]`. A cited id that is not in the
 * library prints as `?` inside the same bracket, so a broken citation is
 * visible without discarding the numbers that do resolve.
 */
function clusterMarker(numbers: Array<number | undefined>): string {
  const valid = numbers.filter((value): value is number => value !== undefined)
  valid.sort((a, b) => a - b)
  const parts = collapse(valid)
  if (valid.length !== numbers.length) parts.push('?')
  return parts.length ? `[${parts.join(',')}]` : '[?]'
}

/**
 * The GB/T 7714 page locator: no space, no "p.", directly after the bracket —
 * `[1]12`, `[1,3]15-17`. This is the one place the rule lives, so the editor
 * decoration and every exporter print the same thing.
 */
export function withLocator(marker: string, locator?: string | null): string {
  const page = (locator ?? '').trim()
  return page ? `${marker}${page}` : marker
}

function collapse(numbers: number[]): string[] {
  const parts: string[] = []
  for (let i = 0; i < numbers.length; i += 1) {
    let end = i
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1) end += 1
    const length = end - i + 1
    // GB/T 7714 prints two adjacent numbers with a comma and three or more as
    // a range: [1,2] but [1-3].
    parts.push(length >= 3 ? `${numbers[i]}-${numbers[end]}` : numbers.slice(i, end + 1).join(','))
    i = end
  }
  return parts
}

// ---------------------------------------------------------------------------
// One bibliography entry
// ---------------------------------------------------------------------------

const TYPE_IDS: Record<string, string> = {
  article: 'A',
  bill: 'A',
  collection: 'A',
  hearing: 'A',
  legal_case: 'A',
  legislation: 'A',
  personal_communication: 'A',
  regulation: 'A',
  treaty: 'A',
  'article-journal': 'J',
  'article-magazine': 'J',
  periodical: 'J',
  'article-newspaper': 'N',
  book: 'M',
  chapter: 'M',
  classic: 'M',
  'entry-dictionary': 'M',
  'entry-encyclopedia': 'M',
  dataset: 'DS',
  map: 'CM',
  'paper-conference': 'C',
  patent: 'P',
  post: 'EB',
  'post-weblog': 'EB',
  webpage: 'EB',
  report: 'R',
  software: 'CP',
  standard: 'S',
  thesis: 'D'
}

const JOURNAL_TYPES = new Set(['article-journal', 'article-magazine', 'periodical'])
const CHAPTER_TYPES = new Set(['chapter', 'entry-dictionary', 'entry-encyclopedia'])
const HAN = /[\u3400-\u9FFF\uF900-\uFAFF]/

/**
 * One entry as the bibliography prints it, without its number.
 *
 * The reference sheet's live preview and every exporter's entry go through the
 * same formatter, so the words the reader sees in the sheet are the words that
 * land in the .docx. Additive to the contract above: the formatting path itself
 * is unchanged.
 */
export function formatReference(reference: Reference): string {
  return formatEntry(reference)
}

function formatEntry(reference: Reference): string {
  const type = str(reference.type).toLowerCase() || 'document'
  const lang = languageOf(reference)
  const authors = authorText(reference, lang)
  const preprint = isPreprint(reference)
  const title = `${titleText(reference)}${typeMarker(reference, type, preprint)}`
  const page = pageText(reference)
  // An accessed date is printed only next to a real address: without one the
  // entry has nothing to be read at.
  const online = preprint || hasLink(reference)
  const access = accessParts(reference, preprint)
  const parts: string[] = []

  if (preprint) {
    // A preprint is not archive material: GB/T 7714 prints it as an electronic
    // resource, `(date)[accessed]. address`. The server's name is not a
    // publisher and is not printed; the address says where it lives. No page,
    // nothing invented.
    parts.push(authors, title)
    const date = fullDate(reference.issued)
    const accessed = accessedText(reference)
    const line = `${date ? `(${date})` : ''}${accessed ? `[${accessed}]` : ''}`
    if (line) parts.push(line)
  } else if (JOURNAL_TYPES.has(type)) {
    parts.push(authors, title, journalLine(reference, online))
  } else if (type === 'article-newspaper') {
    parts.push(authors, title, newspaperLine(reference, page, online))
  } else if (CHAPTER_TYPES.has(type) || type === 'paper-conference') {
    const container = str(reference['container-title']) || str(reference['event-title'])
    const head = container ? `${title}//${containerBlock(reference, container, lang)}` : title
    parts.push(authors, head)
    const edition = editionText(reference, lang)
    if (edition) parts.push(edition)
    pushPublisher(parts, reference, page, online)
  } else if (type === 'patent') {
    const number = str(reference.number)
    parts.push(authors, `${titleText(reference)}${number ? `: ${number}` : ''}${typeMarker(reference, type)}`)
    const date = fullDate(reference.issued)
    const accessed = online ? accessedText(reference) : ''
    const line = `${date}${accessed ? `[${accessed}]` : ''}`
    if (line) parts.push(line)
  } else if (type === 'report' || type === 'standard') {
    const number = str(reference.number)
    const head = `${titleText(reference)}${number ? `: ${number}` : ''}${typeMarker(reference, type)}`
    parts.push(authors, head)
    pushPublisher(parts, reference, page, online)
  } else {
    // Books, theses, web pages and anything CSL knows but GB/T 7714 has no
    // dedicated entry for: the book form is the closest thing the standard
    // defines, marked [Z] when the type has no id of its own. `publisherBlock`
    // turns it into `(更新日期)[引用日期]` when there is no publication data,
    // which is what makes a web page or a preprint come out right.
    parts.push(authors, title)
    const translator = translatorText(reference, lang)
    if (translator) parts.push(translator)
    const edition = editionText(reference, lang)
    if (edition) parts.push(edition)
    pushPublisher(parts, reference, page, online)
  }

  parts.push(...access)
  return joinParts(parts)
}

function pushPublisher(parts: string[], reference: Reference, page: string, online: boolean): void {
  const block = publisherBlock(reference, page, online)
  if (block) parts.push(block)
}

/** `北京: 中华书局, 2020: 29` — the publication block shared by most types. */
function publisherBlock(reference: Reference, page: string, online: boolean): string {
  const place = str(reference['publisher-place']) || str(reference['archive-place'])
  const publisher = str(reference.publisher) || str(reference.archive)
  const placeOfPublication = [place, publisher].filter(Boolean).join(': ')
  const year = issuedYear(reference)
  // A book-like item with no publication data at all is a pure online
  // resource, and GB/T dates it with (updated)[accessed] instead of a year.
  if (online && !placeOfPublication && !page) {
    const date = fullDate(reference.issued)
    const accessed = accessedText(reference)
    return `${date ? `(${date})` : ''}${accessed ? `[${accessed}]` : ''}`
  }
  let line = [placeOfPublication, year].filter(Boolean).join(', ')
  if (page) line = line ? `${line}: ${page}` : page
  if (online) {
    const accessed = accessedText(reference)
    if (accessed) line += `[${accessed}]`
  }
  return line
}

/** Journal: `刊名, 年, 卷(期): 页码[引用日期]`. */
function journalLine(reference: Reference, online: boolean): string {
  const container = str(reference['container-title'])
  const year = issuedYear(reference)
  const volume = str(reference.volume)
  const issue = str(reference.issue)
  const page = pageText(reference)
  let line = [container, year].filter(Boolean).join(', ')
  if (volume) line = line ? `${line}, ${volume}` : volume
  if (issue) line += `(${issue})`
  if (page) line = line ? `${line}: ${page}` : page
  if (online) {
    const accessed = accessedText(reference)
    if (accessed) line += `[${accessed}]`
  }
  return line
}

/** Newspaper: `报纸名, 出版日期(版次)`. */
function newspaperLine(reference: Reference, page: string, online: boolean): string {
  const container = str(reference['container-title'])
  const date = fullDate(reference.issued)
  let line = [container, date].filter(Boolean).join(', ')
  if (page) line += `(${page})`
  if (online) {
    const accessed = accessedText(reference)
    if (accessed) line += `[${accessed}]`
  }
  return line
}

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

function typeMarker(reference: Reference, type: string, preprint = false): string {
  // A preprint is a web resource; the standard's electronic-resource id is EB.
  const id = preprint ? 'EB' : (TYPE_IDS[type] ?? 'Z')
  // GB/T carrier id: `/OL` for anything with a real address, unless the item
  // itself says what carrier it is (a CD-ROM, a microfilm). A DOI alone is not
  // an address in this sense: `[J]. … DOI:10.…` is what the standard prints,
  // while `[J/OL]` is kept for an entry that also carries a URL.
  const medium = str(reference.medium) || (preprint || hasLink(reference) ? 'OL' : '')
  return `[${id}${medium ? `/${medium}` : ''}]`
}

function titleText(reference: Reference): string {
  const title = str(reference.title).replace(/\s+/g, ' ')
  // The entry's final full stop is added by `joinParts`; a title that already
  // ends with one would print `..`.
  return title.replace(/[.。．]+$/, '').trim()
}

function authorText(reference: Reference, lang: Lang): string {
  const authors = cslNames(reference.author)
  if (authors.length) return formatNames(authors, lang)
  // CSL's author macro substitutes the editor only when there is no container
  // (a book's editor can stand for the author; a journal's cannot).
  if (!str(reference['container-title'])) {
    const editors = cslNames(reference.editor)
    if (editors.length) return formatNames(editors, lang)
  }
  return ''
}

function translatorText(reference: Reference, lang: Lang): string {
  const translators = cslNames(reference.translator)
  if (!translators.length) return ''
  return `${formatNames(translators, lang)}, ${lang === 'zh' ? '译' : 'trans.'}`
}

function containerBlock(reference: Reference, container: string, lang: Lang): string {
  const editors =
    cslNames(reference.editor).length > 0
      ? cslNames(reference.editor)
      : cslNames(reference['container-author']).length > 0
        ? cslNames(reference['container-author'])
        : cslNames(reference['editorial-director']).length > 0
          ? cslNames(reference['editorial-director'])
          : cslNames(reference['collection-editor'])
  const editor = editors.length ? formatNames(editors, lang) : ''
  return editor ? `${editor}. ${container}` : container
}

function cslNames(value: unknown): CslName[] {
  if (!Array.isArray(value)) return []
  const names: CslName[] = []
  for (const item of value) {
    if (typeof item === 'string') {
      if (item.trim()) names.push({ literal: item.trim() })
    } else if (item && typeof item === 'object') {
      const name = item as CslName
      if (str(name.literal) || str(name.family)) names.push(name)
    }
  }
  return names
}

/** GB/T 7714 stops at three names and adds `等` / `et al.` for the rest. */
function formatNames(names: CslName[], lang: Lang): string {
  const rendered = names.slice(0, 3).map((name) => formatName(name))
  const suffix = names.length > 3 ? (lang === 'zh' ? ', 等' : ', et al.') : ''
  return rendered.join(', ') + suffix
}

function formatName(name: CslName): string {
  const literal = str(name.literal)
  if (literal) return literal
  const particle = str(name['non-dropping-particle']) || str(name.particle)
  const family = str(name.family)
  const fullFamily = particle && !family.startsWith(particle) ? `${particle} ${family}` : family
  const given = str(name.given)
  // Chinese names are written as one word; the space between family and given
  // would count as a name delimiter.
  if (HAN.test(fullFamily) || HAN.test(given)) return `${fullFamily}${given}`
  let text = fullFamily.toUpperCase()
  const initials = initialsOf(given)
  if (initials) text += ` ${initials}`
  const suffix = str(name.suffix)
  return suffix ? `${text}, ${suffix}` : text
}

/** `John A.` → `J A`; `Jean-Paul` → `J P` (initialize-with=" "). */
function initialsOf(given: string): string {
  return given
    .replace(/[{}]/g, '')
    .split(/[\s.]+/)
    .flatMap((word) => word.split('-'))
    .map((word) => /\p{L}/u.exec(word)?.[0] ?? '')
    .filter(Boolean)
    .map((letter) => letter.toUpperCase())
    .join(' ')
}

function editionText(reference: Reference, lang: Lang): string {
  const edition = str(reference.edition)
  if (!edition) return ''
  if (!/^\d+$/.test(edition)) return edition
  return lang === 'zh' ? `${edition} 版` : `${ordinal(Number(edition))} ed.`
}

function ordinal(value: number): string {
  const ten = value % 100
  if (ten >= 11 && ten <= 13) return `${value}th`
  switch (value % 10) {
    case 1:
      return `${value}st`
    case 2:
      return `${value}nd`
    case 3:
      return `${value}rd`
    default:
      return `${value}th`
  }
}

function pageText(reference: Reference): string {
  const raw = str(reference.page).replace(/[–—]/g, '-').replace(/\s+/g, '')
  if (!raw) return ''
  const range = /^([^\d]*)(\d+)-([^\d]*)(\d+)$/.exec(raw)
  if (!range) return raw
  // CSL's page-range-format is "expanded": 2063-4 means 2063-2064.
  const start = range[2]
  let end = range[4]
  if (end.length < start.length) end = start.slice(0, start.length - end.length) + end
  return `${range[1]}${start}-${range[3]}${end}`
}

function issuedYear(reference: Reference): string {
  const issued = dateParts(reference.issued)
  if (issued[0]) return String(issued[0])
  // GB/T puts an estimated year in square brackets; the only year an online
  // item without a publication date has is the access date.
  const accessed = dateParts(reference.accessed)
  return accessed[0] ? `[${accessed[0]}]` : ''
}

function fullDate(value: unknown): string {
  const [year, month, day] = dateParts(value)
  if (!year) return ''
  let text = String(year)
  if (month) text += `-${pad(month)}`
  if (month && day) text += `-${pad(day)}`
  return text
}

function accessedText(reference: Reference): string {
  return fullDate(reference.accessed)
}

function dateParts(value: unknown): number[] {
  if (!value || typeof value !== 'object') return []
  const raw = (value as { 'date-parts'?: unknown })['date-parts']
  if (!Array.isArray(raw) || !Array.isArray(raw[0])) return []
  const parts = (raw[0] as unknown[])
    .slice(0, 3)
    .map((part) => Number(part))
    .filter((part) => Number.isFinite(part))
  return parts.length && parts[0] > 0 ? parts : []
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function accessParts(reference: Reference, preprint = false): string[] {
  const parts: string[] = []
  // The resolver address is the DOI said twice; older entries may still carry
  // one, so it is dropped here as well as on import.
  const url =
    displayUrl(str(reference.URL) || str(reference.url)) ||
    (preprint ? (preprintUrl(str(reference.DOI) || str(reference.doi)) ?? '') : '')
  if (url) parts.push(url)
  // The DOI prints as the registrar wrote it: `10.1109/CVPR.2016.90` is the
  // identifier, and only comparison is case-insensitive (`doiKey`).
  const doi = normalizeDoi(str(reference.DOI) || str(reference.doi))
  if (doi) parts.push(`DOI:${doi}`)
  return parts
}

function hasLink(reference: Reference): boolean {
  return Boolean(displayUrl(str(reference.URL) || str(reference.url)))
}

function languageOf(reference: Reference): Lang {
  const explicit = str(reference.language).toLowerCase()
  if (explicit.startsWith('zh')) return 'zh'
  if (explicit.startsWith('en')) return 'en'
  const names = [...cslNames(reference.author), ...cslNames(reference.editor)]
  const probe = [
    str(reference.title),
    str(reference['container-title']),
    str(reference.publisher),
    ...names.map((name) => `${str(name.family)}${str(name.literal)}${str(name.given)}`)
  ].join(' ')
  if (HAN.test(probe)) return 'zh'
  return /[A-Za-z]/.test(probe) ? 'en' : 'zh'
}

/**
 * Join the pieces of one entry with GB/T's `. ` separator and close it with a
 * full stop. A piece that already ends with a full stop (`et al.`) gets only
 * a space, so the abbreviation keeps its own period.
 */
function joinParts(parts: string[]): string {
  let out = ''
  for (const part of parts) {
    const text = part.trim()
    if (!text) continue
    if (!out) {
      out = text
      continue
    }
    out += /[.。!?！？]$/.test(out) ? ' ' : '. '
    out += text
  }
  if (!out) return ''
  return /[.。!?！？]$/.test(out) ? out : `${out}.`
}

function str(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

// ---------------------------------------------------------------------------
// Identifiers shared by every exporter
// ---------------------------------------------------------------------------

/** The bookmark / label / anchor name for a manuscript object id. */
export function anchorName(id: string): string {
  return `am_${id.replace(/[^A-Za-z0-9_]/g, '_')}`
}

/** A BibTeX key: cite keys are the CSL item ids. */
export function bibKey(id: string): string {
  return id.replace(/[^A-Za-z0-9_:.-]/g, '_')
}
