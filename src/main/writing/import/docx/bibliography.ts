/**
 * Two-way bridge between a Word bibliography and CSL-JSON.
 *
 * A Word draft carries its references as plain paragraphs: a numbered list in
 * GB/T 7714 (`[1] 李明, 王芳. 题名[J]. 计算机学报, 2020, 43(2): 1-10.`) or, in
 * English papers, APA (`Smith, J. A. (2019). Title. Publisher.`). The
 * manuscript never stores that text — it stores CSL items and re-formats the
 * list on export. So importing has to run the formatter backwards, and where
 * the text does not say enough (a GB/T entry abbreviates given names to
 * initials) the recovered item keeps what it can and records the original in
 * `note` instead of losing the entry.
 *
 * Pure functions, no DOM: `locateBibliography` decides which paragraphs are
 * the list, `parseReference` turns one into a CSL item, `scanCitations` finds
 * the in-text markers that those items make meaningful.
 */
import type { Reference } from '../../../../shared/writing/schema/json.ts'
import type { ParagraphKind } from './styles.ts'

// ---------------------------------------------------------------------------
// Public shapes
// ---------------------------------------------------------------------------

/** One paragraph as the section finder sees it. */
export interface ReferenceLine {
  text: string
  kind: ParagraphKind
}

export interface ParsedReference {
  reference: Reference
  /** The number the original entry carried (`[7]` → 7), when it had one. */
  label: number | null
  /** Something had to fall back: no type marker, no title, or APA guesswork. */
  partial: boolean
}

/** One piece of a text run after citation recovery. */
export type CitationPart =
  | { kind: 'text'; text: string }
  | { kind: 'citation'; ids: string[]; locator: string | null }

export interface CitationScan {
  parts: CitationPart[]
  converted: number
  /** Markers whose numbers do not all resolve; the text is left as it was. */
  missed: number
}

// ---------------------------------------------------------------------------
// Finding the reference list
// ---------------------------------------------------------------------------

const REFERENCE_TITLE = /^(?:(?:主要|引用)?参考文献|references?|bibliography|参考资料)$/i
const NUMBERED_TITLE = /^[0-9一二三四五六七八九十百]+[、.．\s]*/

function titleText(text: string): string {
  return text.trim().replace(NUMBERED_TITLE, '').trim()
}

function isReferenceTitle(line: ReferenceLine): boolean {
  return REFERENCE_TITLE.test(titleText(line.text))
}

/**
 * The positions (into `lines`) that hold bibliography entries, in order.
 *
 * Three signals, unioned because real files mix them:
 * 1. everything between a “参考文献” heading and the next heading;
 * 2. paragraphs whose style is Bibliography (a list without its own heading);
 * 3. a run of at least two paragraphs that each start with `[n]`.
 *
 * The heading itself is not an entry: it has to stay in the body, because the
 * exporters put the regenerated list right after it.
 */
export function locateBibliography(lines: ReferenceLine[]): number[] {
  const found = new Set<number>()

  for (let index = 0; index < lines.length; index += 1) {
    if (!isReferenceTitle(lines[index])) continue
    // A heading-styled "参考文献" starts a section; a body paragraph with that
    // exact text is treated the same so templates that fake headings work.
    for (let next = index + 1; next < lines.length; next += 1) {
      if (lines[next].kind === 'heading') break
      if (isReferenceTitle(lines[next])) break
      if (lines[next].text.trim()) found.add(next)
    }
  }

  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].kind === 'bibliography' && !isReferenceTitle(lines[index]) && lines[index].text.trim()) {
      found.add(index)
    }
  }

  for (let index = 0; index < lines.length; index += 1) {
    if (!/^\s*[[［【]\s*\d+\s*[\]］】]/.test(lines[index].text)) continue
    let end = index
    while (end < lines.length && /^\s*[[［【]\s*\d+\s*[\]］】]/.test(lines[end].text)) end += 1
    if (end - index >= 2) {
      for (let at = index; at < end; at += 1) found.add(at)
    }
    index = end - 1
  }

  return [...found].sort((a, b) => a - b)
}

// ---------------------------------------------------------------------------
// One entry → CSL
// ---------------------------------------------------------------------------

interface CslName {
  family?: string
  given?: string
  literal?: string
}

const TYPE_BY_MARKER: Record<string, string> = {
  A: 'article',
  C: 'paper-conference',
  D: 'thesis',
  EB: 'webpage',
  G: 'document',
  J: 'article-journal',
  M: 'book',
  N: 'article-newspaper',
  P: 'patent',
  R: 'report',
  S: 'standard',
  Z: 'document'
}

/** `[J]`, `[M/OL]`, `[EB/OL]` — the type and the carrier. */
const TYPE_MARKER = /\[([A-Za-z]{1,3})(?:\/([A-Za-z]{2,3}))?\]/
const LABEL = /^\s*[[［【]\s*(\d+)\s*[\]］】]\s*[.、:：]?\s*/

const HAN = /[\u3400-\u9fff]/
const COMPOUND_SURNAMES = new Set([
  '欧阳',
  '司马',
  '上官',
  '诸葛',
  '东方',
  '皇甫',
  '尉迟',
  '公孙',
  '慕容',
  '长孙',
  '宇文',
  '司徒',
  '司空',
  '令狐',
  '夏侯',
  '端木',
  '南宫'
])

/**
 * Normalise the punctuation a Chinese Word writes, so every separator in the
 * parser is ASCII. Only fullwidth forms and the ideographic full stop are
 * touched; a title's own punctuation stays where it carries meaning.
 */
function normalize(text: string): string {
  return text
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3002/g, '.')
    .replace(/\u3000/g, ' ')
    .replace(/[ \t]+/g, ' ')
    // Chinese entries often write the author/title boundary without a space;
    // the separator is still a full stop, not part of a name.
    .replace(/\.(?=[\u3400-\u9fff])/g, '. ')
    .trim()
}

export function parseReference(rawText: string, fallbackNumber: number): ParsedReference {
  const normalized = normalize(rawText)
  const labelMatch = LABEL.exec(normalized)
  const label = labelMatch ? Number(labelMatch[1]) : null
  const body = labelMatch ? normalized.slice(labelMatch[0].length).trim() : normalized
  const id = `imported-${label ?? fallbackNumber}`

  if (!body) {
    return {
      reference: { id, type: 'document', title: rawText.trim(), note: rawText.trim() },
      label,
      partial: true
    }
  }

  const marker = TYPE_MARKER.exec(body)
  if (!marker) {
    const authorYear = parseAuthorYear(body, id, rawText)
    if (authorYear) return { reference: authorYear, label, partial: true }
    // No type marker and no year to hang an APA parse on: keep the whole entry
    // as the title, so nothing is lost and the reader can fix it in the app.
    return {
      reference: { id, type: 'document', title: body, note: rawText.trim() },
      label,
      partial: true
    }
  }

  const type = TYPE_BY_MARKER[marker[1].toUpperCase()] ?? 'document'
  const medium = marker[2]?.toUpperCase()
  const head = body.slice(0, marker.index)
  const tail = body.slice(marker.index + marker[0].length).trim().replace(/^\.\s*/, '')
  const access = extractAccess(tail)
  const block = access.text.trim().replace(/^\.\s*/, '')
  const { authors, title: rawTitle } = splitHead(head)
  let title = rawTitle.trim().replace(/\s+/g, ' ')
  const reference: Reference = { id, type }
  let partial = false

  let number = ''
  if (type === 'patent' || type === 'report' || type === 'standard') {
    const split = /^(.*):\s*([^:]+)$/.exec(title)
    if (split && /\d/.test(split[2])) {
      title = split[1].trim()
      number = split[2].trim()
    }
  }
  if (!title) {
    partial = true
    title = body
  }
  reference.title = title
  if (authors.length) reference.author = authors
  if (number) reference.number = number
  if (medium) reference.medium = medium
  if (access.url) reference.URL = access.url
  if (access.doi) reference.DOI = access.doi
  if (access.accessed) reference.accessed = dateParts(access.accessed)

  const published = parseTail(type, block, access.updated)
  if (published.year) reference.issued = dateParts(published.year)
  if (published.container) {
    reference['container-title'] = published.container
  }
  if (published.place) reference['publisher-place'] = published.place
  if (published.publisher) reference.publisher = published.publisher
  if (published.volume) reference.volume = published.volume
  if (published.issue) reference.issue = published.issue
  if (published.page) reference.page = published.page
  if (published.edition) reference.edition = published.edition

  if (partial) reference.note = rawText.trim()
  return { reference, label, partial }
}

// ---------------------------------------------------------------------------
// The tail (publication block)
// ---------------------------------------------------------------------------

interface TailFields {
  container?: string
  place?: string
  publisher?: string
  year?: string
  volume?: string
  issue?: string
  page?: string
  edition?: string
}

function parseTail(type: string, tail: string, updated?: string): TailFields {
  if (!tail) {
    return updated ? { year: updated } : {}
  }
  if (type === 'article-journal') return splitJournal(tail)
  if (type === 'article-newspaper') return splitNewspaper(tail)
  if (type === 'paper-conference' || type === 'chapter') return splitConference(tail)
  if (type === 'patent') {
    const date = /(\d{4}(?:-\d{2}(?:-\d{2})?)?)/.exec(tail)
    return date ? { year: date[1] } : {}
  }
  const block = splitBook(tail, type === 'book')
  return updated && !block.year ? { ...block, year: updated } : block
}

/** `刊名, 年, 卷(期): 页码` — parsed from the right, where the fields are stable. */
function splitJournal(tail: string): TailFields {
  let rest = trimPeriod(tail)
  const fields: TailFields = {}
  const page = /:\s*([A-Za-z]?\d+(?:-[A-Za-z]?\d+)?)\s*$/.exec(rest)
  if (page) {
    fields.page = page[1]
    rest = rest.slice(0, page.index).trim()
  }
  const issue = /\(([^()]*)\)\s*$/.exec(rest)
  if (issue) {
    fields.issue = issue[1].trim()
    rest = rest.slice(0, issue.index).trim()
  }
  let year = /(?:^|[,;\s])(\[?\d{4}\]?)\s*$/.exec(rest)
  if (!year) {
    const volume = /[,;]\s*([0-9A-Za-z-]+)\s*$/.exec(rest)
    if (volume) {
      fields.volume = volume[1]
      rest = rest.slice(0, volume.index).trim()
      year = /(?:^|[,;\s])(\[?\d{4}\]?)\s*$/.exec(rest)
    }
  }
  if (year) {
    fields.year = year[1].replace(/[[\]]/g, '')
    rest = rest.slice(0, year.index).trim()
  }
  fields.container = rest.replace(/[,;.\s]+$/, '').trim()
  return fields
}

function splitNewspaper(tail: string): TailFields {
  let rest = trimPeriod(tail)
  const fields: TailFields = {}
  const dated = /,\s*(\d{4}(?:-\d{2}(?:-\d{2})?)?)(?:\(([^)]*)\))?\s*$/.exec(rest)
  if (dated) {
    fields.year = dated[1]
    if (dated[2]) fields.page = dated[2]
    rest = rest.slice(0, dated.index).trim()
  }
  fields.container = rest.replace(/[,;.\s]+$/, '').trim()
  return fields
}

/** `//会议录. 出版地: 出版者, 年: 页码` */
function splitConference(tail: string): TailFields {
  if (!tail.startsWith('//')) return splitBook(tail, false)
  const body = tail.replace(/^\/\/\s*/, '')
  const splits: number[] = []
  for (let at = body.indexOf('. '); at >= 0; at = body.indexOf('. ', at + 1)) splits.push(at)
  // The first split whose remainder still holds a publication year is the
  // container/publisher boundary; a `Proc.` inside the container name is not.
  let boundary = splits.find((at) => /\d{4}/.test(body.slice(at + 2))) ?? splits[0] ?? -1
  if (boundary < 0) return { container: trimPeriod(body) }
  const container = body.slice(0, boundary).trim()
  const block = splitBook(body.slice(boundary + 2), false)
  return { ...block, container }
}

/** `出版地: 出版者, 年: 页码`, with an optional edition at the start. */
function splitBook(tail: string, editionAllowed: boolean): TailFields {
  let rest = trimPeriod(tail)
  const fields: TailFields = {}
  if (editionAllowed) {
    const edition = /^(?:(\d+)\s*版|(\d+)(?:st|nd|rd|th)\s+ed\.?)\s*[.,]?\s*/i.exec(rest)
    if (edition) {
      fields.edition = edition[1] ?? edition[2]
      rest = rest.slice(edition[0].length).trim()
    }
  }
  const page = /:\s*([A-Za-z]?\d+(?:-[A-Za-z]?\d+)?)\s*$/.exec(rest)
  if (page) {
    fields.page = page[1]
    rest = rest.slice(0, page.index).trim()
  }
  const year = /(?:^|[,;\s])(\[?\d{4}\]?)\s*$/.exec(rest)
  if (year) {
    fields.year = year[1].replace(/[[\]]/g, '')
    rest = rest.slice(0, year.index).replace(/[,;\s]+$/, '').trim()
  }
  const place = /^(.+?)\s*:\s*(.+)$/.exec(rest)
  if (place) {
    fields.place = place[1].trim()
    fields.publisher = place[2].trim()
  } else if (rest) {
    fields.publisher = rest
  }
  return fields
}

function trimPeriod(text: string): string {
  return text.trim().replace(/[.。]+$/, '').trim()
}

// ---------------------------------------------------------------------------
// Access data
// ---------------------------------------------------------------------------

interface Access {
  text: string
  url?: string
  doi?: string
  accessed?: string
  updated?: string
}

/** URLs, DOIs, access dates: removed from the text before the fields are read. */
function extractAccess(tail: string): Access {
  let rest = tail
  const access: Access = { text: '' }

  const doi = /\bDOI\s*:\s*([^\s,;]+)/i.exec(rest)
  if (doi) {
    access.doi = stripTail(doi[1])
    rest = rest.slice(0, doi.index) + rest.slice(doi.index + doi[0].length)
  }

  const url = /https?:\/\/[^\s]+/i.exec(rest)
  if (url) {
    access.url = stripTail(url[0])
    rest = rest.slice(0, url.index) + rest.slice(url.index + url[0].length)
  }

  const dates = [...rest.matchAll(/\[(\d{4}(?:-\d{2}(?:-\d{2})?)?)\]/g)]
  if (dates.length) {
    access.accessed = dates[dates.length - 1][1]
    for (const match of [...dates].reverse()) {
      rest = rest.slice(0, match.index) + rest.slice(match.index + match[0].length)
    }
  }

  // `(2020-01-01)` before the access date is the update date of an online item.
  const updated = /\((\d{4}(?:-\d{2}(?:-\d{2})?)?)\)/.exec(rest)
  if (updated) {
    access.updated = updated[1]
    rest = rest.slice(0, updated.index) + rest.slice(updated.index + updated[0].length)
  }

  access.text = rest
  return access
}

function stripTail(text: string): string {
  return text.replace(/[.,;:。，；：]+$/, '')
}

function dateParts(value: string): { 'date-parts': number[][] } {
  const parts = value
    .split('-')
    .map((part) => Number(part))
    .filter((part) => Number.isFinite(part))
  return { 'date-parts': [parts.length ? parts : []] }
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** `李明, 王芳. …` / `SMITH J A, GLUSHKO R J. …` → authors and title. */
function splitHead(head: string): { authors: CslName[]; title: string } {
  const value = head.trim().replace(/[.。]+$/, '').trim()
  const dot = value.indexOf('. ')
  if (dot > 0) {
    const maybeAuthors = value.slice(0, dot).trim()
    const title = value.slice(dot + 2).trim()
    if (title && looksLikeAuthors(maybeAuthors)) {
      return { authors: parseAuthors(maybeAuthors), title }
    }
  }
  return { authors: [], title: value }
}

function looksLikeAuthors(text: string): boolean {
  if (!text || text.length > 160) return false
  if (/[：:/／?？!！。]/.test(text)) return false
  return text.split(/[,;，；、]/).every((part) => isNameLike(part.trim()))
}

/** A surname (Han or Latin, possibly with initials), not an abbreviation like `U.S`. */
function isNameLike(part: string): boolean {
  if (!part) return false
  if (HAN.test(part)) return /^[\u3400-\u9fff·\s]+$/.test(part)
  if (/^[A-Za-z]+(?:\.[A-Za-z]+)+\.?$/.test(part)) return false
  return /^[A-Za-z][A-Za-z'’.-]*(?:\s+(?:[A-Z]\.?|[A-Za-z][A-Za-z'’.-]*))*$/.test(part)
}

function parseAuthors(text: string): CslName[] {
  const cleaned = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.。]+$/, '')
    .replace(/[,;，；]?\s*(?:等|et\s+al\.?)\s*$/i, '')
  const names: CslName[] = []
  for (const chunk of cleaned.split(/[,;，；、]/).map((part) => part.trim()).filter(Boolean)) {
    names.push(parseName(chunk))
  }
  return names
}

function parseName(chunk: string): CslName {
  if (HAN.test(chunk) && /^[\u3400-\u9fff·\s]+$/.test(chunk)) {
    const compact = chunk.replace(/\s+/g, '')
    const compound = [...COMPOUND_SURNAMES].find((surname) => compact.startsWith(surname) && compact.length > surname.length)
    const family = compound ?? compact.slice(0, 1)
    const given = compact.slice(family.length)
    return given ? { family, given } : { family: compact }
  }
  // GB/T writes family names first: `SMITH J A`, `Glushko R J`.
  const tokens = chunk.replace(/\./g, ' ').split(/\s+/).filter(Boolean)
  if (tokens.length > 1 && tokens.slice(1).every((token) => /^[A-Z]$/i.test(token))) {
    return { family: tokens[0], given: tokens.slice(1).join(' ') }
  }
  // A name that does not look abbreviated is kept verbatim: an organisation or
  // a name written in given-first order reads better whole than split wrongly.
  return { literal: chunk }
}

// ---------------------------------------------------------------------------
// APA (author–year), best effort
// ---------------------------------------------------------------------------

function parseAuthorYear(body: string, id: string, rawText: string): Reference | null {
  const match = /^(.+?)\s*\((\d{4})[a-z]?\)\.?\s*(.+)$/.exec(body)
  if (!match) return null
  const authors = parseAuthorYearNames(match[1])
  const year = match[2]
  const rest = match[3]
  const dot = rest.indexOf('. ')
  const title = (dot >= 0 ? rest.slice(0, dot) : trimPeriod(rest)).trim()
  const after = dot >= 0 ? rest.slice(dot + 2).trim() : ''
  const reference: Reference = {
    id,
    type: 'book',
    title,
    issued: dateParts(year),
    note: rawText.trim()
  }
  if (authors.length) reference.author = authors

  // A journal tail is `Journal, 12(3), 45-67`; anything else is a book publisher.
  const journal = /^(.+?),\s*(\d+)(?:\((\d+)\))?(?:,\s*([\dA-Za-z-]+))?\s*\.?$/.exec(after)
  if (journal) {
    reference.type = 'article-journal'
    reference['container-title'] = journal[1].trim()
    reference.volume = journal[2]
    if (journal[3]) reference.issue = journal[3]
    if (journal[4]) reference.page = journal[4]
  } else if (after) {
    reference.publisher = trimPeriod(after)
  }
  return reference
}

function parseAuthorYearNames(text: string): CslName[] {
  const names: CslName[] = []
  const pattern = /([A-Z][^,&]*?),\s*((?:[A-Z]\.\s*)+)/g
  for (const match of text.matchAll(pattern)) {
    names.push({ family: match[1].trim(), given: match[2].replace(/\./g, ' ').replace(/\s+/g, ' ').trim() })
  }
  if (!names.length) {
    for (const chunk of text.split(/[,&]|\band\b/).map((part) => part.trim()).filter(Boolean)) {
      names.push({ literal: chunk.replace(/\.$/, '') })
    }
  }
  return names
}

// ---------------------------------------------------------------------------
// In-text citations
// ---------------------------------------------------------------------------

const CITATION = /[[［【]\s*(\d[\d\s,，、\-–—~]*?)\s*[\]］】]/g
const LOCATOR = /^\d+(?:\s*[-–—]\s*\d+)?/

/**
 * Replace `[1]`, `[1,3]`, `[2-4]`, `[1]12` and `【1】` with citation nodes when
 * every number resolves to a recovered reference.
 *
 * `resolve` maps the number printed in the document to a reference id. When any
 * number of a marker is unknown the whole marker stays text and is counted as
 * missed: half a citation would silently drop the reader's point.
 */
export function scanCitations(text: string, resolve: (number: number) => string | undefined): CitationScan {
  if (!text.includes('[') && !text.includes('［') && !text.includes('【')) {
    return { parts: [{ kind: 'text', text }], converted: 0, missed: 0 }
  }
  const parts: CitationPart[] = []
  let converted = 0
  let missed = 0
  let cursor = 0
  CITATION.lastIndex = 0

  for (let match = CITATION.exec(text); match; match = CITATION.exec(text)) {
    const numbers = expandNumbers(match[1])
    // `[2020]` is a bracketed year, not a citation that failed to resolve.
    if (numbers && numbers.every((number) => number > 999)) continue
    const ids = numbers?.map(resolve)
    if (!numbers || !ids || ids.some((id) => id === undefined)) {
      missed += 1
      continue
    }
    if (match.index > cursor) parts.push({ kind: 'text', text: text.slice(cursor, match.index) })
    let end = match.index + match[0].length
    const locator = LOCATOR.exec(text.slice(end))
    if (locator) end += locator[0].length
    parts.push({
      kind: 'citation',
      ids: ids as string[],
      locator: locator ? locator[0].replace(/\s+/g, '') : null
    })
    converted += 1
    cursor = end
    CITATION.lastIndex = end
  }

  if (!converted) return { parts: [{ kind: 'text', text }], converted: 0, missed }
  if (cursor < text.length) parts.push({ kind: 'text', text: text.slice(cursor) })
  return { parts, converted, missed }
}

function expandNumbers(inner: string): number[] | null {
  const numbers: number[] = []
  for (const part of inner.split(/[,，、]/)) {
    const range = /^(\d+)\s*[-–—~]\s*(\d+)$/.exec(part.trim())
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      // A marker is a handful of references, never a thousand.
      if (end < start || end - start > 99) return null
      for (let number = start; number <= end; number += 1) numbers.push(number)
      continue
    }
    if (!/^\d+$/.test(part.trim())) return null
    numbers.push(Number(part.trim()))
  }
  return numbers.length ? numbers : null
}
