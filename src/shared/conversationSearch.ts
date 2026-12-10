import type { SessionSearchHit, SessionSearchSource, SessionSearchSnippet } from './types'

/**
 * What a conversation search matches and how its rows are ranked.
 *
 * Pure and platform-free, so the rules the reader feels — several words all
 * have to occur, CJK has no word boundaries, a title beats the text — are
 * asserted in a unit test instead of only on screen. Main only supplies the
 * sources (title, time and message text per conversation); this decides which
 * ones answer and what each snippet keeps.
 */

/** Empty query: the newest conversations, so the overlay doubles as a switcher. */
export const RECENT_LIMIT = 12
/** Enough rows to scan; a query that matches more wants another letter. */
export const MAX_RESULTS = 50
/** Characters kept on each side of the hit, before the ellipsis. */
export const SNIPPET_SIDE = 40

const ELLIPSIS = '…'

/**
 * Every run of whitespace is one space, and the ends are trimmed. Matching and
 * the snippet are both read from this form, so a hit's position and the text
 * shown around it cannot disagree.
 */
export function collapseSpace(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * The words a query is matched by: lower case, trimmed, split on whitespace.
 *
 * No stemming and no word boundaries: Chinese has no spaces between words, so
 * every term is a plain substring. An empty query has no terms.
 */
export function searchTerms(query: string): string[] {
  return collapseSpace(query)
    .toLowerCase()
    .split(' ')
    .map((term) => term.trim())
    .filter(Boolean)
}

export interface Hit {
  /** Where the term starts in the text that was searched. */
  index: number
  /** The term's length; the hit itself is `text.slice(index, index + length)`. */
  length: number
}

/**
 * The first place any term occurs, and the one that occurs earliest wins so
 * the snippet points at the text the reader sees first. Case-insensitive; both
 * sides are lower-cased rather than case-folded, which is what `indexOf` does
 * for CJK and ASCII alike.
 */
export function firstHit(text: string, terms: readonly string[]): Hit | undefined {
  const hay = text.toLowerCase()
  let best: Hit | undefined
  for (const term of terms) {
    const index = hay.indexOf(term)
    if (index < 0) continue
    if (!best || index < best.index) best = { index, length: term.length }
  }
  return best
}

/** Whether every term occurs somewhere in the text, in any order. */
export function matchesAll(text: string, terms: readonly string[]): boolean {
  if (!terms.length) return false
  const hay = text.toLowerCase()
  return terms.every((term) => hay.includes(term))
}

/**
 * One line around the hit: at most `side` characters before and after, with an
 * ellipsis where the text was cut. The hit keeps the case it had in the source.
 */
export function snippetAt(
  text: string,
  hit: Hit,
  side = SNIPPET_SIDE
): SessionSearchSnippet {
  const from = Math.max(0, hit.index - side)
  const to = Math.min(text.length, hit.index + hit.length + side)
  const head = text.slice(from, hit.index)
  const tail = text.slice(hit.index + hit.length, to)
  return {
    before: `${from > 0 ? ELLIPSIS : ''}${head}`,
    hit: text.slice(hit.index, hit.index + hit.length),
    after: `${tail}${to < text.length ? ELLIPSIS : ''}`
  }
}

/** The row a title-only or a time-ordered hit produces. */
function plain(source: SessionSearchSource): SessionSearchHit {
  return {
    id: source.id,
    title: source.title,
    updatedAt: source.updatedAt,
    ...(source.projectName ? { projectName: source.projectName } : {})
  }
}

/**
 * The rows a query answers with, at most `limit`, one per conversation.
 *
 * A title hit beats a content hit and comes first; inside each group the newer
 * conversation is higher, so the order is the rail's own recency wherever the
 * match says nothing more. A content hit carries the message that matched and
 * one line around its first hit; a title hit carries neither.
 */
export function rankSources(
  query: string,
  sources: readonly SessionSearchSource[],
  limit = MAX_RESULTS
): SessionSearchHit[] {
  const terms = searchTerms(query)
  if (!terms.length) return sources.slice(0, RECENT_LIMIT).map(plain)

  const titles: SessionSearchHit[] = []
  const contents: Array<SessionSearchHit & { at: number }> = []
  for (const source of sources) {
    const title = collapseSpace(source.title)
    if (matchesAll(title, terms)) {
      titles.push(plain(source))
      continue
    }
    for (const message of source.messages) {
      const text = collapseSpace(message.text)
      if (!text || !matchesAll(text, terms)) continue
      const hit = firstHit(text, terms)
      if (!hit) continue
      contents.push({
        ...plain(source),
        nodeId: message.nodeId,
        snippet: snippetAt(text, hit),
        at: message.at
      })
      break
    }
  }

  // Array#sort is stable, so equal times keep the caller's order (main sends
  // the index's recency order already).
  const byTime = (a: { updatedAt: number }, b: { updatedAt: number }) => b.updatedAt - a.updatedAt
  titles.sort(byTime)
  contents.sort(byTime)
  const rows = [...titles, ...contents.map(({ at: _at, ...row }) => row)]
  return rows.slice(0, limit)
}
