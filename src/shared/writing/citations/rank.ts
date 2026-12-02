/**
 * Which Crossref works are the paper the reader meant.
 *
 * Crossref's `query.bibliographic` ranks by its own relevance, which a title
 * search can beat: querying "Attention is all you need / Vaswani / 2017" today
 * returns five 2025 entries from a spam-registered DOI prefix and puts the real
 * paper further down. So the answer is over-fetched (`rows=20`) and ordered
 * here, on what the reader typed: the title, the first author, the year.
 *
 * The scoring is deliberately coarse. Every rule is something a person would
 * check by looking at a candidate row: is this the same title, is it the year,
 * is there a journal or a proceedings around it, is it a journal article or a
 * book rather than an errata, a component or a dataset.
 *
 * Pure: no network, no DOM.
 */
import type { Reference } from '../schema/json.ts'

export interface SearchQuery {
  title: string
  author?: string
  year?: number | string | null
}

/** Book-like and article-like types beat errata, components and datasets. */
const GOOD_TYPES = new Set([
  'article-journal',
  'article-magazine',
  'paper-conference',
  'chapter',
  'book',
  'thesis',
  'report',
  'article',
  'posted-content'
])

const TYPE_WEIGHT: Record<string, number> = {
  'article-journal': 3,
  'journal-article': 3,
  'paper-conference': 3,
  'proceedings-article': 3,
  book: 3,
  'posted-content': 3,
  dissertation: 2,
  report: 1,
  'book-chapter': 1
}

/**
 * A title as a bag of words: case folded, punctuation dropped, an English
 * article's leading `the`/`a`/`an` ignored. `"Attention Is All You Need"` and
 * `"Attention is all you need."` are the same title.
 */
export function titleKey(title: unknown): string {
  if (typeof title !== 'string') return ''
  return title
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(?:the|a|an)\s+/, '')
    .trim()
}

/**
 * How well one candidate answers the query. Higher is better; the rules are
 * additive so a candidate that matches on three counts beats one that matches
 * on two, whatever the order Crossref returned them in.
 */
export function scoreCandidate(reference: Reference, query: SearchQuery): number {
  const wanted = titleKey(query.title)
  const found = titleKey(reference.title)
  let score = 0

  if (wanted && found === wanted) score += 100
  else if (wanted && found && (found.includes(wanted) || wanted.includes(found))) score += 60

  const year = yearOf(reference)
  const asked = Number(query.year)
  if (Number.isFinite(asked) && asked > 0 && year) {
    if (year === asked) score += 40
    else if (Math.abs(year - asked) === 1) score += 8
    else score -= 12
  }

  if (text(reference['container-title']) || text(reference['event-title'])) score += 12

  const type = String(reference.type ?? '').toLowerCase()
  score += TYPE_WEIGHT[type] ?? 0
  if (GOOD_TYPES.has(type)) score += 4

  // A workflow / errata / component record is about the paper, not the paper.
  const title = text(reference.title).toLowerCase()
  if (/\b(erratum|corrigendum|retraction|comment on|reply to|response to)\b/.test(title)) score -= 30

  // The first author is the cheapest confirmation a citation gives: Crossref's
  // bibliographic query weighs the whole string, ours weighs the fields.
  const author = titleKey(referenceAuthor(reference))
  const wantedAuthor = titleKey(query.author)
  if (wantedAuthor) {
    if (author && author === wantedAuthor) score += 20
    else if (author && wantedAuthor.split(' ').some((part) => part.length > 2 && author.includes(part)))
      score += 6
  }

  return score
}

/**
 * The candidates in the order the sheet should show them, cut to `limit`.
 *
 * A stable sort on purpose: two candidates that score the same keep Crossref's
 * order, which is the only other signal there is.
 */
export function rankCandidates(
  references: readonly Reference[],
  query: SearchQuery,
  limit = 5
): Reference[] {
  return references
    .filter((reference) => Boolean(text(reference.title)))
    .map((reference, index) => ({ reference, index, score: scoreCandidate(reference, query) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map((entry) => entry.reference)
}

function yearOf(reference: Reference): number {
  const issued = reference.issued as { 'date-parts'?: unknown } | undefined
  const parts = issued?.['date-parts']
  if (!Array.isArray(parts) || !Array.isArray(parts[0])) return 0
  const year = Number(parts[0][0])
  return Number.isFinite(year) && year > 0 ? year : 0
}

function referenceAuthor(reference: Reference): string {
  const authors = reference.author
  if (!Array.isArray(authors) || !authors.length) return ''
  const first = authors[0]
  if (typeof first === 'string') return first
  if (!first || typeof first !== 'object') return ''
  const name = first as Record<string, unknown>
  return [text(name.given), text(name.family)].filter(Boolean).join(' ')
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}
