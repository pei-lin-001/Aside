/**
 * Importing a reference library from the two exchange formats the app
 * accepts: BibTeX (`.bib`) and RIS (`.ris`).
 *
 * The output is CSL-JSON, because that is what `references.json` stores and
 * what the manuscript schema validates. Neither parser is a full
 * implementation of its format — they cover what a reference manager, Zotero,
 * CNKI or Google Scholar actually exports: the fields listed in
 * `docs/plan/writing.md`, the type names both formats use, and the author
 * spellings (Chinese names, `and`, `{}` protection, `Last, First`).
 *
 * Both parsers are total: malformed input yields the entries that could be
 * read, or an empty list, and never an exception. The caller decides whether
 * an empty list is a reader-facing error.
 *
 * Pure TypeScript: no Node, DOM or Electron APIs.
 */
import type { Reference } from '../schema/json.ts'
import { cleanAuthorName } from '../../paper.ts'

/** One CSL name. `literal` is a corporate author, spelled as one string. */
export interface CslName {
  family?: string
  given?: string
  suffix?: string
  literal?: string
  'non-dropping-particle'?: string
  particle?: string
}

// ---------------------------------------------------------------------------
// Public entry points
// ---------------------------------------------------------------------------

/**
 * `@article{key, author = {…}, …}` → CSL-JSON items. The BibTeX key becomes
 * the CSL id, so re-importing the same file yields the same citations.
 */
export function parseBibTeX(text: string): Reference[] {
  const strings = new Map<string, string>()
  const entries: Array<{ key: string; type: string; fields: Map<string, string> }> = []

  for (const entry of readBibEntries(text)) {
    if (entry.type === 'string') {
      // `@string{jml = "Journal of …"}` may be used by later entries.
      for (const [name, value] of readBibFields(entry.body, strings)) strings.set(name, value)
      continue
    }
    if (entry.type === 'comment' || entry.type === 'preamble') continue
    const { key, fields } = splitBibEntry(entry.body, strings)
    entries.push({ key: key || deriveKey(entries.length), type: entry.type, fields })
  }

  const used = new Set<string>()
  return entries.map(({ key, type, fields }, index) => {
    const ref = bibFieldsToReference(type, fields, `ref${index + 1}`)
    ref.id = uniqueId(key || ref.id, used)
    return ref
  })
}

/**
 * RIS records (`TY  - JOUR` … `ER  -`) → CSL-JSON items.
 *
 * A record without an `ID` gets a deterministic id from its first author and
 * year, so importing the same file twice produces the same ids.
 */
export function parseRis(text: string): Reference[] {
  const records = readRisRecords(text)
  const used = new Set<string>()
  return records.map((record, index) => {
    const ref = risRecordToReference(record)
    const explicit = first(record, 'ID')
    ref.id = uniqueId(explicit || ref.id || deriveKey(index), used)
    return ref
  })
}

// ---------------------------------------------------------------------------
// BibTeX: reading the file
// ---------------------------------------------------------------------------

interface BibEntry {
  type: string
  body: string
}

function readBibEntries(text: string): BibEntry[] {
  const entries: BibEntry[] = []
  let i = 0
  while (i < text.length) {
    const at = text.indexOf('@', i)
    if (at < 0) break
    i = at + 1
    const name = /^[A-Za-z]+/.exec(text.slice(i))
    if (!name) continue
    const type = name[0].toLowerCase()
    i += name[0].length
    while (i < text.length && /\s/.test(text[i])) i += 1
    const open = text[i]
    if (open !== '{' && open !== '(') continue
    const bodyStart = i + 1
    let depth = 1
    let braces = 0
    let j = bodyStart
    while (j < text.length && depth > 0) {
      const ch = text[j]
      if (ch === '\\') {
        j += 2
        continue
      }
      if (open === '{') {
        if (ch === '{') depth += 1
        else if (ch === '}') depth -= 1
      } else {
        if (ch === '{') braces += 1
        else if (ch === '}') braces -= 1
        else if (braces === 0 && ch === '(') depth += 1
        else if (braces === 0 && ch === ')') depth -= 1
      }
      j += 1
    }
    entries.push({ type, body: text.slice(bodyStart, Math.max(bodyStart, j - 1)) })
    i = j
  }
  return entries
}

/** Split `key, field = value, …` (or, for `@string`, a bare field list). */
function splitBibEntry(body: string, strings: Map<string, string>): { key: string; fields: Map<string, string> } {
  let depth = 0
  let comma = -1
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]
    if (ch === '{') depth += 1
    else if (ch === '}') depth -= 1
    else if (depth === 0 && ch === ',') {
      comma = i
      break
    }
  }
  const head = (comma >= 0 ? body.slice(0, comma) : body).trim()
  if (head.includes('=')) {
    // A bare field list (`@string`), not an entry with a key.
    return { key: '', fields: readBibFields(body, strings) }
  }
  return { key: head, fields: readBibFields(comma >= 0 ? body.slice(comma + 1) : '', strings) }
}

function readBibFields(text: string, strings: Map<string, string>): Map<string, string> {
  const fields = new Map<string, string>()
  let i = 0
  while (i < text.length) {
    while (i < text.length && /[\s,]/.test(text[i])) i += 1
    if (i >= text.length) break
    const name = /^[A-Za-z][A-Za-z0-9_-]*/.exec(text.slice(i))
    if (!name) {
      i += 1
      continue
    }
    const field = name[0].toLowerCase()
    i += name[0].length
    while (i < text.length && /\s/.test(text[i])) i += 1
    if (text[i] !== '=') continue
    i += 1
    const value = readBibValue(text, i, strings)
    fields.set(field, value.value)
    i = value.end
  }
  return fields
}

/** A field value: `{…}`, `"…"`, a bare word, or parts joined with `#`. */
function readBibValue(
  text: string,
  start: number,
  strings: Map<string, string>
): { value: string; end: number } {
  const parts: string[] = []
  let i = start
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i += 1
    const ch = text[i]
    if (ch === '{') {
      const braced = readBraced(text, i)
      parts.push(braced.value)
      i = braced.end
    } else if (ch === '"') {
      const quoted = readQuoted(text, i)
      parts.push(quoted.value)
      i = quoted.end
    } else {
      const bare = /^[^\s,#}]+/.exec(text.slice(i))
      if (!bare) break
      const token = bare[0]
      parts.push(strings.get(token.toLowerCase()) ?? token)
      i += token.length
    }
    while (i < text.length && /\s/.test(text[i])) i += 1
    if (text[i] !== '#') break
    i += 1
  }
  return { value: parts.join(''), end: i }
}

function readBraced(text: string, start: number): { value: string; end: number } {
  let depth = 0
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '\\') {
      i += 1
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return { value: text.slice(start + 1, i), end: i + 1 }
    }
  }
  return { value: text.slice(start + 1), end: text.length }
}

function readQuoted(text: string, start: number): { value: string; end: number } {
  let braces = 0
  for (let i = start + 1; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '\\') {
      i += 1
      continue
    }
    if (ch === '{') braces += 1
    else if (ch === '}') braces -= 1
    else if (ch === '"' && braces === 0) return { value: text.slice(start + 1, i), end: i + 1 }
  }
  return { value: text.slice(start + 1), end: text.length }
}

// ---------------------------------------------------------------------------
// BibTeX: fields → CSL
// ---------------------------------------------------------------------------

const BIB_TYPES: Record<string, string> = {
  article: 'article-journal',
  book: 'book',
  booklet: 'book',
  collection: 'book',
  proceedings: 'book',
  manual: 'book',
  inbook: 'chapter',
  incollection: 'chapter',
  inproceedings: 'paper-conference',
  conference: 'paper-conference',
  phdthesis: 'thesis',
  mastersthesis: 'thesis',
  thesis: 'thesis',
  techreport: 'report',
  report: 'report',
  standard: 'standard',
  patent: 'patent',
  online: 'webpage',
  electronic: 'webpage',
  www: 'webpage',
  dataset: 'dataset',
  software: 'software',
  unpublished: 'manuscript',
  misc: 'document'
}

function bibFieldsToReference(entryType: string, fields: Map<string, string>, fallbackId: string): Reference {
  const type = entryType.toLowerCase()
  const cslType =
    type === 'misc' && (fields.has('eprint') || fields.has('archiveprefix'))
      ? 'article'
      : (BIB_TYPES[type] ?? 'document')

  const authors = parseBibNames(fields.get('author') ?? '')
  const editors = parseBibNames(fields.get('editor') ?? '')
  const issued = bibDate(fields)
  const ref: Reference = { id: fallbackId, type: cslType }

  put(ref, 'title', clean(fields.get('title')))
  putNames(ref, 'author', authors)
  putNames(ref, 'editor', editors)
  putNames(ref, 'translator', parseBibNames(fields.get('translator') ?? ''))

  const inBook = type === 'inproceedings' || type === 'conference' || type === 'incollection' || type === 'inbook'
  const container = inBook
    ? (fields.get('booktitle') ?? fields.get('journaltitle') ?? fields.get('journal'))
    : (fields.get('journaltitle') ??
      fields.get('journal') ??
      fields.get('booktitle') ??
      (cslType === 'paper-conference' ? fields.get('eventtitle') : undefined))
  put(ref, 'container-title', clean(container))
  put(ref, 'event-title', clean(fields.get('eventtitle')))
  put(ref, 'event-place', clean(fields.get('eventplace')))
  put(ref, 'collection-title', clean(fields.get('series')))
  put(ref, 'publisher', clean(fields.get('publisher') ?? fields.get('school') ?? fields.get('institution')))
  put(ref, 'publisher-place', clean(fields.get('address') ?? fields.get('location')))
  put(ref, 'volume', clean(fields.get('volume')))
  put(ref, 'page', pageText(fields.get('pages')))
  put(ref, 'edition', clean(fields.get('edition')))
  put(ref, 'genre', clean(fields.get('type')))
  put(ref, 'language', languageName(fields.get('language')))
  put(ref, 'note', clean(fields.get('note')))
  put(ref, 'abstract', clean(fields.get('abstract')))
  put(ref, 'keyword', clean(fields.get('keywords')))
  put(ref, 'ISBN', clean(fields.get('isbn')))
  put(ref, 'ISSN', clean(fields.get('issn')))
  if (issued) ref.issued = issued

  const urldate = fields.get('urldate') ?? fields.get('accessdate')
  const accessed = parseIsoDate(urldate ?? '')
  if (accessed) ref.accessed = accessed

  // DOI and URL are the two link fields; a DOI with a resolver prefix is
  // normalised later by the formatter, not here.
  put(ref, 'DOI', clean(fields.get('doi')))
  put(ref, 'URL', urlText(fields.get('url')))

  // An arXiv `eprint` is the identifier and the URL is derivable; storing both
  // is what a reference manager does, and it makes the entry citeable as a
  // preprint even when the exporter wrote no `url`.
  const eprint = clean(fields.get('eprint'))
  if (eprint && !ref.URL) {
    const archive = (fields.get('archiveprefix') ?? fields.get('eprinttype') ?? '').toLowerCase()
    if (archive.includes('arxiv')) ref.URL = `https://arxiv.org/abs/${eprint}`
  }

  const number = clean(fields.get('number'))
  if (cslType === 'article-journal') {
    put(ref, 'issue', number)
  } else if (cslType === 'report' || cslType === 'standard' || cslType === 'patent') {
    put(ref, 'number', number)
  }

  return ref
}

// Month macros and numbers both appear in `month = …`.
const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12
}

function bibDate(fields: Map<string, string>): Record<string, unknown> | null {
  const date = parseIsoDate(fields.get('date') ?? '')
  if (date) return date
  const year = /-?\d{4}/.exec(fields.get('year') ?? '')
  if (!year) return null
  const y = Number(year[0])
  const month = monthNumber(fields.get('month') ?? '')
  const day = /^\d{1,2}$/.test((fields.get('day') ?? '').trim()) ? Number(fields.get('day')) : 0
  const parts = month ? (day ? [y, month, day] : [y, month]) : [y]
  return { 'date-parts': [parts] }
}

function monthNumber(value: string): number {
  const text = value.trim().toLowerCase()
  if (/^\d{1,2}$/.test(text)) {
    const n = Number(text)
    return n >= 1 && n <= 12 ? n : 0
  }
  return MONTHS[text.slice(0, 3)] ?? 0
}

function parseIsoDate(value: string): Record<string, unknown> | null {
  const match = /(\d{4})(?:[-/](\d{1,2}))?(?:[-/](\d{1,2}))?/.exec(value ?? '')
  if (!match) return null
  const parts = [Number(match[1])]
  if (match[2]) {
    const month = Number(match[2])
    if (month >= 1 && month <= 12) {
      parts.push(month)
      if (match[3]) {
        const day = Number(match[3])
        if (day >= 1 && day <= 31) parts.push(day)
      }
    }
  }
  return { 'date-parts': [parts] }
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/**
 * A BibTeX name list: `and` at brace depth zero, then `Last, First`,
 * `Last, Jr, First` or `First von Last`, plus the comma-separated Chinese
 * names some exporters emit instead of `and`.
 */
function parseBibNames(value: string): CslName[] {
  const names: CslName[] = []
  for (const chunk of splitTopLevel(value, 'and')) {
    const parts = splitTopLevel(chunk, ',')
    // Chinese exporters often write `author = {李明, 王芳}` where BibTeX wants
    // `and`. Two Han names of at least two characters each are two authors;
    // `李, 明` (one character each) is still family and given name.
    if (parts.length > 1 && parts.every((part) => hasCJK(part) && [...part].length >= 2)) {
      for (const part of parts) names.push({ family: decodeLatex(part) })
      continue
    }
    const name = parseBibName(chunk)
    if (name) names.push(name)
  }
  return names
}

function parseBibName(raw: string): CslName | null {
  const text = raw.trim()
  if (!text) return null
  // `{{World Health Organization}}` (one pair around the whole name) is a
  // corporate author in BibTeX, not a person whose last word is the family.
  if (isWrapped(text)) return { literal: decodeLatex(text.slice(1, -1)).trim() }

  const parts = splitTopLevel(text, ',').map((part) => decodeLatex(part).trim())
  if (parts.length >= 2) {
    const family = parts[0]
    const suffix = parts.length >= 3 ? parts[1] : ''
    const given = parts.length >= 3 ? parts.slice(2).join(', ') : parts[1]
    return personName(family, given, suffix)
  }

  const whole = parts[0]
  if (hasCJK(whole)) return { family: whole }
  const words = whole.split(/\s+/).filter(Boolean)
  if (words.length <= 1) return { family: words[0] ?? '' }
  let start = words.length - 1
  // BibTeX treats lower-case words before the last name as particles:
  // `Ludwig van Beethoven` → family `van Beethoven`.
  while (start > 0 && /^[a-z]/.test(words[start - 1])) start -= 1
  return personName(words.slice(start).join(' '), words.slice(0, start).join(' '))
}

function personName(family: string, given: string, suffix = ''): CslName {
  const name: CslName = { family }
  if (given) name.given = given
  if (suffix) name.suffix = suffix
  return name
}

/**
 * RIS and MinerU author lines: one name per line, but exports also put
 * `Smith, John`, `John Smith` or `张三, 李四` on a line. This is the same
 * heuristic the reference pickers use, kept in one place so an author never
 * changes spelling depending on where the reference came from.
 */
export function parseAuthorLines(lines: string[]): CslName[] {
  const names: CslName[] = []
  for (const line of lines) {
    // MinerU writes the PDF's own author row, affiliation superscripts and all
    // (`Yunliang Qi<sup>a,1</sup>`). Cleaned before the line is split, because
    // `a,1` inside a `<sup>` would otherwise look like two more names.
    for (const chunk of splitAuthorLine(cleanAuthorName(line))) {
      const name = parsePersonText(chunk)
      if (name) names.push(name)
    }
  }
  return names
}

function splitAuthorLine(line: string): string[] {
  let text = (line ?? '').trim()
  if (!text) return []
  // Affiliations arrive glued to the name: `John Smith1,2`, `Jane Doe*`.
  text = text.replace(/(?:[\s,;]*[\d*†‡§¶#]+)+$/g, '').trim()
  if (!text) return []
  const out: string[] = []
  const chunks = text.split(/\s+and\s+/i).flatMap((part) => part.split(/[;；、]/))
  for (const part of chunks) {
    const chunk = part.trim()
    if (!chunk) continue
    if (!chunk.includes(',')) {
      out.push(chunk)
      continue
    }
    const pieces = chunk.split(',').map((piece) => piece.trim()).filter(Boolean)
    const cjk = hasCJK(chunk)
    // `Smith, John, Jr.` is one name with a suffix, not three authors.
    if (SUFFIX.test(pieces[pieces.length - 1] ?? '')) {
      out.push(chunk)
    } else if (cjk && pieces.length >= 2) {
      // `张三, 李四` is two Chinese names; `李, 明` is one (one character each).
      if (pieces.every((piece) => [...piece].length >= 2)) out.push(...pieces)
      else out.push(chunk)
    } else if (pieces.length >= 3) {
      out.push(...pieces)
    } else if (pieces.length === 2 && /\s/.test(pieces[0]) && /\s/.test(pieces[1])) {
      // `John Smith, Jane Doe`: both halves are full names.
      out.push(pieces[0], pieces[1])
    } else {
      out.push(chunk)
    }
  }
  return out
}

function parsePersonText(raw: string): CslName | null {
  let text = (raw ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  text = text.replace(/(?:[\s,;]*[\d*†‡§¶#]+)+$/g, '').trim()
  if (!text) return null
  if (isWrapped(text)) return { literal: text.slice(1, -1).trim() }

  if (hasCJK(text)) {
    // Chinese names are stored whole: splitting 李 / 明 and re-joining is what
    // the formatter does, and a whole name survives a `Last, First` export.
    // A `李, 明` line from a family-first export is the one exception.
    const comma = text.indexOf(',')
    if (comma > 0 && comma < text.length - 1) {
      const family = text.slice(0, comma).trim()
      const given = text.slice(comma + 1).replace(/\s+/g, '').trim()
      if (family && given) return { family, given }
    }
    return { family: text.replace(/[\s,;]+$/, '') }
  }

  const comma = text.indexOf(',')
  if (comma >= 0) {
    const family = text.slice(0, comma).trim()
    let given = text.slice(comma + 1).trim()
    let suffix = ''
    const last = /^(.*?)(?:,\s*)((?:Jr|Sr|II|III|IV)\.?)$/i.exec(given)
    if (last) {
      given = last[1].trim()
      suffix = last[2].trim()
    }
    return personName(family, given, suffix)
  }

  const words = text.split(' ').filter(Boolean)
  if (words.length === 1) return { family: words[0] }
  if (isOrganization(text) || words.length >= 4) return { literal: text }
  let start = words.length - 1
  while (start > 0 && /^[a-z]/.test(words[start - 1])) start -= 1
  return personName(words.slice(start).join(' '), words.slice(0, start).join(' '))
}

const SUFFIX = /^(?:Jr|Sr|II|III|IV)\.?$/i

const ORGANIZATION_WORDS =
  /\b(University|Universiteit|Institute|Institution|Organization|Organisation|Association|Committee|Ministry|Department|Centre|Center|College|Academy|Society|Agency|Bureau|Council|Foundation|Laboratory|Laboratories|Group|Inc|Ltd|Corp|Corporation|Company|GmbH|Press)\b/i

function isOrganization(text: string): boolean {
  return ORGANIZATION_WORDS.test(text)
}

// ---------------------------------------------------------------------------
// RIS
// ---------------------------------------------------------------------------

const RIS_TYPES: Record<string, string> = {
  JOUR: 'article-journal',
  MGZN: 'article-magazine',
  NEWS: 'article-newspaper',
  BOOK: 'book',
  CHAP: 'chapter',
  CONF: 'paper-conference',
  CPAPER: 'paper-conference',
  THES: 'thesis',
  RPRT: 'report',
  STD: 'standard',
  PAT: 'patent',
  ELEC: 'webpage',
  WEB: 'webpage',
  GEN: 'document',
  DATA: 'dataset',
  COMP: 'software',
  // A RIS preprint is usually exported as UNPB; CSL calls that an `article`.
  // Whether it prints [A] or [EB/OL] is decided by the fields it carries (a
  // preprint server in the venue, an arXiv URL): `isPreprint` in `links.ts`.
  UNPB: 'article',
  ABST: 'article'
}

type RisRecord = Map<string, string[]>

function readRisRecords(text: string): RisRecord[] {
  const records: RisRecord[] = []
  let record: RisRecord = new Map()
  let lastTag = ''

  const flush = (): void => {
    if (record.size > 0) records.push(record)
    record = new Map()
    lastTag = ''
  }

  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const tagged = /^([A-Z][A-Z0-9])\s{0,2}-\s?(.*)$/.exec(line)
    if (tagged) {
      const tag = tagged[1]
      const value = tagged[2].trim()
      if (tag === 'ER') {
        flush()
        continue
      }
      if (tag === 'TY' && record.has('TY')) flush()
      const list = record.get(tag) ?? []
      list.push(value)
      record.set(tag, list)
      lastTag = tag
      continue
    }
    // Continuation lines belong to the previous tag; blank lines are noise.
    const continued = line.trim()
    if (continued && lastTag) {
      const list = record.get(lastTag) ?? []
      if (list.length) list[list.length - 1] = `${list[list.length - 1]} ${continued}`.trim()
      else list.push(continued)
      record.set(lastTag, list)
    }
  }
  flush()
  return records
}

function risRecordToReference(record: RisRecord): Reference {
  const type = (first(record, 'TY') || 'GEN').toUpperCase()
  const cslType = RIS_TYPES[type] ?? 'document'
  const authors = parseAuthorLines(record.get('AU') ?? record.get('A1') ?? [])
  const editors = parseAuthorLines([...(record.get('A2') ?? []), ...(record.get('ED') ?? [])])
  const ref: Reference = { id: '', type: cslType }

  put(ref, 'title', clean(first(record, 'TI', 'T1')))
  putNames(ref, 'author', authors)
  putNames(ref, 'editor', editors)
  putNames(ref, 'translator', parseAuthorLines(record.get('A3') ?? []))

  const container = first(
    record,
    cslType === 'chapter' || cslType === 'paper-conference' ? 'BT' : 'T2',
    'T2',
    'BT',
    'JO',
    'JF',
    'JA',
    'J1'
  )
  put(ref, 'container-title', clean(container))
  put(ref, 'publisher', clean(first(record, 'PB')))
  put(ref, 'publisher-place', clean(first(record, 'PP', 'CY')))
  put(ref, 'volume', clean(first(record, 'VL')))
  put(ref, 'issue', clean(first(record, 'IS', 'CP')))
  put(ref, 'edition', clean(first(record, 'ET')))
  put(ref, 'language', languageName(first(record, 'LA')))
  put(ref, 'abstract', clean(first(record, 'AB')))
  put(ref, 'note', clean(first(record, 'N1')))
  put(ref, 'genre', clean(first(record, 'M1')))
  put(ref, 'DOI', clean(first(record, 'DO')))
  put(ref, 'URL', urlText(first(record, 'UR', 'L2')))
  // A serial number is an ISSN for a journal and an ISBN for everything else;
  // neither is printed by GB/T 7714, but the reference editor shows both.
  put(ref, cslType === 'article-journal' ? 'ISSN' : 'ISBN', clean(first(record, 'SN')))

  const issued = risDate(first(record, 'PY', 'Y1', 'DA'))
  if (issued) ref.issued = issued
  const accessed = risDate(first(record, 'Y2'))
  if (accessed) ref.accessed = accessed

  const keywords = record.get('KW') ?? []
  put(ref, 'keyword', keywords.filter(Boolean).join(', '))

  const start = pageText(first(record, 'SP'))
  const end = pageText(first(record, 'EP'))
  put(ref, 'page', start && end ? `${start}-${end}` : start)

  if (cslType === 'report' || cslType === 'standard' || cslType === 'patent') {
    put(ref, 'number', clean(first(record, 'M1', 'M2', 'M3')))
  }

  ref.id = risId(ref)
  return ref
}

function risDate(value: string | undefined): Record<string, unknown> | null {
  return value ? parseIsoDate(value) : null
}

function risId(ref: Reference): string {
  const names = (ref.author as CslName[] | undefined) ?? []
  const first = names[0]
  const family = first?.literal ?? first?.family ?? ''
  const year = issuedYearOf(ref)
  const base = latinSlug(family) || latinSlug(String(ref.title ?? '').split(/\s+/)[0] ?? '')
  return `${base || 'ref'}${year}`
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Split at a top-level `separator` (word or character), respecting braces. */
function splitTopLevel(value: string, separator: 'and' | ','): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    if (ch === '{') depth += 1
    else if (ch === '}') depth -= 1
    else if (depth === 0) {
      if (separator === ',') {
        if (ch === ',') {
          out.push(value.slice(start, i))
          start = i + 1
        }
      } else {
        const match = /^\s+and\s+/i.exec(value.slice(i))
        if (match && /\s/.test(ch)) {
          out.push(value.slice(start, i))
          i += match[0].length - 1
          start = i + 1
        }
      }
    }
  }
  out.push(value.slice(start))
  return out.map((part) => part.trim()).filter(Boolean)
}

function isWrapped(value: string): boolean {
  if (!value.startsWith('{') || !value.endsWith('}')) return false
  let depth = 0
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === '{') depth += 1
    else if (value[i] === '}') {
      depth -= 1
      if (depth === 0) return i === value.length - 1
    }
  }
  return false
}

function hasCJK(value: string): boolean {
  return /[\u3400-\u9FFF\uF900-\uFAFF]/.test(value)
}

/** Strip BibTeX markup: accents, escaped characters and protection braces. */
function decodeLatex(value: string): string {
  let text = value ?? ''
  text = text.replace(/\\(?:emph|textit|textbf|textsc|textnormal|mathrm|mathit|textrm|textsf|url|href)\s*\{/g, '{')
  text = text.replace(/\\em\s+/g, '')
  text = text.replace(/\\(textendash|textemdash|textasciitilde|textbackslash|textbar)\b\s*/g, (_, name: string) => {
    switch (name) {
      case 'textendash':
        return '–'
      case 'textemdash':
        return '—'
      case 'textasciitilde':
        return '~'
      case 'textbackslash':
        return '\\'
      default:
        return '|'
    }
  })
  // Accent commands: \"{o} and \"o are the same character.
  text = text.replace(
    /\\(["'`^~=.]|v|u|H|c|k|r|d|b)\s*(?:\{\s*([A-Za-z])\s*\}|([A-Za-z]))/g,
    (_, accent: string, braced: string, bare: string) => accentLetter(accent, braced ?? bare)
  )
  text = text.replace(/\\(i|j)\b/g, (_, letter: string) => (letter === 'i' ? 'ı' : 'ȷ'))
  text = text.replace(/\\(ss|ae|AE|oe|OE|o|O|l|L|aa|AA)\b/g, (_, name: string) => {
    const table: Record<string, string> = {
      ss: 'ß',
      ae: 'æ',
      AE: 'Æ',
      oe: 'œ',
      OE: 'Œ',
      o: 'ø',
      O: 'Ø',
      l: 'ł',
      L: 'Ł',
      aa: 'å',
      AA: 'Å'
    }
    return table[name] ?? name
  })
  text = text.replace(/\\([&%$#_{}])/g, '$1')
  text = text.replace(/\\[,;:!]/g, ' ')
  text = text.replace(/~/g, ' ')
  text = text.replace(/---/g, '—').replace(/--/g, '–')
  text = text.replace(/[{}]/g, '')
  return text.replace(/\s+/g, ' ').trim()
}

function accentLetter(accent: string, letter: string): string {
  const table: Record<string, Record<string, string>> = {
    '"': { a: 'ä', e: 'ë', i: 'ï', o: 'ö', u: 'ü', y: 'ÿ', A: 'Ä', E: 'Ë', I: 'Ï', O: 'Ö', U: 'Ü' },
    "'": { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', y: 'ý', c: 'ć', n: 'ń', s: 'ś', z: 'ź', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' },
    '`': { a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', A: 'À', E: 'È', I: 'Ì', O: 'Ò', U: 'Ù' },
    '^': { a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û', A: 'Â', E: 'Ê', I: 'Î', O: 'Ô', U: 'Û' },
    '~': { a: 'ã', n: 'ñ', o: 'õ', A: 'Ã', N: 'Ñ', O: 'Õ' },
    '=': { a: 'ā', e: 'ē', i: 'ī', o: 'ō', u: 'ū', A: 'Ā', E: 'Ē', I: 'Ī', O: 'Ō', U: 'Ū' },
    '.': { z: 'ż', Z: 'Ż' },
    v: { c: 'č', s: 'š', z: 'ž', r: 'ř', e: 'ě', C: 'Č', S: 'Š', Z: 'Ž', R: 'Ř', E: 'Ě' },
    u: { a: 'ă', g: 'ğ', A: 'Ă', G: 'Ğ' },
    H: { o: 'ő', u: 'ű', O: 'Ő', U: 'Ű' },
    c: { c: 'ç', s: 'ş', t: 'ţ', C: 'Ç', S: 'Ş', T: 'Ţ' },
    k: { a: 'ą', e: 'ę', A: 'Ą', E: 'Ę' },
    r: { a: 'å', A: 'Å' },
    d: { a: 'ạ', o: 'ọ', u: 'ụ', A: 'Ạ', O: 'Ọ', U: 'Ụ' },
    b: { a: 'ḇ', A: 'Ḇ' }
  }
  return table[accent]?.[letter] ?? letter
}

function clean(value: string | undefined): string {
  if (!value) return ''
  return decodeLatex(value)
}

/** `1--10` is a range in BibTeX, and GB/T prints it with a hyphen. */
function pageText(value: string | undefined): string {
  return clean(value).replace(/[–—]/g, '-').replace(/\s+/g, '')
}

/**
 * A URL is not TeX prose: `~` in `https://example.org/~smith` must stay a
 * tilde, and `--` must not become a dash. Only the escapes a `.bib` writer
 * puts around `_`, `%` and `&` are removed.
 */
function urlText(value: string | undefined): string {
  if (!value) return ''
  let text = value.trim().replace(/^\\url\s*\{/, '')
  text = text.replace(/\\([%_&#{}])/g, '$1')
  text = text.replace(/[{}]/g, '').trim()
  return text.replace(/\}$/, '').trim()
}

function put(ref: Reference, key: string, value: string | undefined): void {
  if (value) ref[key] = value
}

function putNames(ref: Reference, key: string, names: CslName[]): void {
  if (names.length) ref[key] = names
}

function languageName(value: string | undefined): string {
  const text = (value ?? '').trim().toLowerCase()
  if (!text) return ''
  if (text.startsWith('zh') || /chinese|中文|汉语/.test(text)) return 'zh'
  if (text.startsWith('en') || /english|英文/.test(text)) return 'en'
  return value!.trim()
}

function latinSlug(value: string): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 20)
}

function deriveKey(index: number): string {
  return `ref${index + 1}`
}

function uniqueId(base: string, used: Set<string>): string {
  const id = base.trim() || 'ref'
  if (!used.has(id)) {
    used.add(id)
    return id
  }
  let n = 2
  while (used.has(`${id}-${n}`)) n += 1
  const next = `${id}-${n}`
  used.add(next)
  return next
}

function issuedYearOf(ref: Reference): string {
  const issued = ref.issued as { 'date-parts'?: number[][] } | undefined
  const year = issued?.['date-parts']?.[0]?.[0]
  return year ? String(year) : ''
}

function first(record: RisRecord, ...tags: string[]): string | undefined {
  for (const tag of tags) {
    const value = record.get(tag)?.find((item) => item.trim() !== '')
    if (value) return value.trim()
  }
  return undefined
}
