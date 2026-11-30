/**
 * Anchors: "paragraph index + hash of the original sentence".
 *
 * A branch remembers the sentence it was opened on.  By the time the user
 * asks, Word may have rewritten the file: paragraphs inserted or deleted,
 * words changed.  The index is the fast path; the hash is what lets the anchor
 * survive a paragraph that moved.  Text is normalised (whitespace collapsed)
 * before hashing so re-wrapping a line in Word does not break an anchor.
 *
 * Hashing is a 32-bit FNV-1a over UTF-16 code units, printed as 8 hex chars.
 * Not cryptographic: it identifies text, it does not defend anything.
 */
import type { ParagraphInfo } from './readDocument.ts'

/** Collapse runs of whitespace so re-wrapping does not change the hash. */
export function normaliseQuote(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

export function fnv1a(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** Hash of a whole paragraph, used to notice that it changed at all. */
export function paragraphHash(paragraph: ParagraphInfo): string {
  return fnv1a(normaliseQuote(paragraph.displayText))
}

/** Hash of one sentence inside a paragraph. */
export function quoteHash(quote: string): string {
  return fnv1a(normaliseQuote(quote))
}

/** Advance over a whitespace gap in the collapsed document map. */
function skipSpace(collapsed: number[], at: number): { start: boolean; next: number } {
  let i = at
  const had = collapsed[i] === -1
  while (i < collapsed.length && collapsed[i] === -1) i++
  return { start: had, next: i }
}

function skipSpaceStr(text: string, at: number): { start: boolean; next: number } {
  let i = at
  const had = text[i] === ' '
  while (i < text.length && text[i] === ' ') i++
  return { start: had, next: i }
}

export interface Anchor {
  /** Paragraph index at the time the branch was opened. */
  paragraph: number
  /** Hash of the whole paragraph then. */
  paragraphHash: string
  /** Hash of the quoted sentence. */
  quoteHash: string
  /** The quoted text, kept so the anchor can be re-found and shown. */
  quote: string
}

export type AnchorResult =
  | { status: 'found'; paragraph: ParagraphInfo; start: number; end: number; moved: boolean }
  | { status: 'edited'; paragraph: ParagraphInfo; start: number; end: number; moved: boolean }
  | { status: 'moved'; paragraph: ParagraphInfo }
  | { status: 'lost'; candidates: number[] }

/**
 * Resolve an anchor against a freshly read document.
 *
 * Order of attempts:
 *  1. same index, same paragraph hash, quote found -> found (moved: false)
 *  2. same index, paragraph changed, quote still found -> edited
 *  3. any paragraph whose hash matches the old paragraph hash -> moved to it
 *  4. the quote appears exactly once in the document -> moved to it
 *  5. gave up: report where the old index now points, plus hash candidates.
 */
export function resolveAnchor(anchor: Anchor, paragraphs: ParagraphInfo[]): AnchorResult {
  const findQuote = (p: ParagraphInfo): { start: number; end: number } | null => {
    const text = p.displayText
    const wanted = normaliseQuote(anchor.quote)
    if (!wanted) return null
    const exact = text.indexOf(anchor.quote)
    if (exact !== -1) return { start: exact, end: exact + anchor.quote.length }
    // Whitespace-insensitive search: Word re-wraps lines, so either side may
    // hold a break the other does not.  Walk both strings together, treating a
    // whitespace run on either side as interchangeable.
    const collapsed: number[] = []
    let i = 0
    while (i < text.length) {
      if (/\s/.test(text[i])) {
        while (i < text.length && /\s/.test(text[i])) i++
        collapsed.push(-1)
      } else {
        collapsed.push(i)
        i++
      }
    }
    // Walk the collapsed document text and the wanted quote together.  A gap
    // in the document matches one space in the quote; anything else must be
    // equal.  The match is recorded as a source range so the writer can splice
    // exactly the user's sentence.
    let wi = 0
    let ci = 0
    let matchStart = -1
    let matchEnd = -1
    // Skip leading whitespace on both sides before aligning the quote.
    while (collapsed[ci] === -1) ci++
    while (wanted[wi] === ' ') wi++
    while (ci < collapsed.length && wi < wanted.length) {
      const { start: gapA, next: ci2 } = skipSpace(collapsed, ci)
      const { start: gapB, next: wi2 } = skipSpaceStr(wanted, wi)
      if (gapA || gapB) {
        // Whitespace on either side matches whitespace on the other; nothing
        // is consumed from the document text itself.
        if (matchStart === -1) {
          // Whitespace before the quote begins: not part of the match.
        }
        ci = ci2
        wi = wi2
        if (wi >= wanted.length) break
        if (ci >= collapsed.length) break
        continue
      }
      if (text[collapsed[ci]] !== wanted[wi]) {
        // Mismatch: restart from the next document character, unless we are
        // already inside a match (then this candidate fails).
        if (matchStart !== -1) return null
        ci++
        while (collapsed[ci] === -1) ci++
        continue
      }
      if (matchStart === -1) matchStart = ci
      matchEnd = ci
      wi++
      ci++
    }
    // Trailing whitespace in the quote is not part of the match.
    if (wi < wanted.length && wanted.slice(wi).trim() === '' && matchStart !== -1) wi = wanted.length
    if (wi !== wanted.length || matchStart === -1) return null
    return { start: collapsed[matchStart], end: collapsed[matchEnd] + 1 }
  }

  const same = paragraphs[anchor.paragraph]
  if (same) {
    const match = findQuote(same)
    if (match) {
      return {
        status: paragraphHash(same) === anchor.paragraphHash ? 'found' : 'edited',
        paragraph: same,
        ...match,
        moved: false
      }
    }
  }
  const byHash = paragraphs.filter((p) => paragraphHash(p) === anchor.paragraphHash)
  for (const candidate of byHash) {
    const match = findQuote(candidate)
    if (match) return { status: 'moved', paragraph: candidate, ...match, moved: true }
  }
  const everywhere = paragraphs
    .map((p) => ({ p, match: findQuote(p) }))
    .filter((x): x is { p: ParagraphInfo; match: { start: number; end: number } } => x.match !== null)
  if (everywhere.length === 1) {
    const { p, match } = everywhere[0]
    return { status: 'moved', paragraph: p, ...match, moved: true }
  }
  return { status: 'lost', candidates: byHash.map((p) => p.index) }
}

/** Build an anchor for a selection inside a paragraph. */
export function anchorOf(paragraph: ParagraphInfo, quote: string): Anchor {
  return {
    paragraph: paragraph.index,
    paragraphHash: paragraphHash(paragraph),
    quoteHash: quoteHash(quote),
    quote
  }
}
