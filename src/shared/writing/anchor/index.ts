/**
 * A selection that survives editing: text plus enough context to find it again
 * days later, when the ProseMirror offsets `from`/`to` have long been stale.
 *
 * A conversation branch about one paragraph may be answered after the manuscript
 * has changed — a section inserted above, a sentence edited inside, a paragraph
 * deleted. The anchor stores the selected text (`exact`) and its surroundings,
 * never a position, and `resolveAnchor` looks it up in whatever the document is
 * now.
 *
 * Resolution is deliberately layered, from certain to approximate:
 *
 * 1. `exact` occurs once in the document → that is the place.
 * 2. It occurs several times → score each occurrence by how much of `prefix`
 *    and `suffix` matches around it, then by distance from `blockIndex`.
 * 3. It is gone → look for a near copy (≥ 70 % similar) inside the section named
 *    by `headingPath`, and report `exact: false`.
 * 4. Nothing → `null`, and the caller says the selection can no longer be found.
 *
 * The text used for matching is ProseMirror's own `textBetween(0, size, "\n")`
 * with one placeholder per atomic node, so a selection that contains a formula
 * or a citation still resolves to a real range. `flatten` mirrors that walk and
 * records the document position of every character, which is what turns a match
 * offset back into `from`/`to`.
 *
 * Pure TypeScript: no Node, DOM or Electron APIs (prosemirror-model only).
 */
import type { Node as PMNode } from 'prosemirror-model'

export interface TextAnchor {
  version: 1
  /** The selected text (`textBetween`, blocks joined with "\n"). */
  exact: string
  /** Up to 32 characters before the selection. */
  prefix: string
  /** Up to 32 characters after the selection. */
  suffix: string
  /** Index of the top-level block the selection starts in; a tie-breaker. */
  blockIndex: number
  /**
   * Heading titles at the selection, outermost first, without their automatic
   * numbers: a number changes when a section is inserted, the title text does
   * not. A caller that shows them prefixes the current number itself.
   */
  headingPath: string[]
}

export interface ResolvedAnchor {
  from: number
  to: number
  /** False when the text had to be matched approximately. */
  exact: boolean
}

/** The character standing for an atomic inline node in the matching text. */
export const ATOM = '\uFFFC'

const CONTEXT_CHARS = 32
/** A near copy needs at least this fraction of shared bigrams. */
const FUZZY_THRESHOLD = 0.7
/** Short excerpts are searched whole; long ones by overlapping 12-char seeds. */
const SEED_CHARS = 12
const MAX_SEEDS = 40
/** The window around a seed may differ from the excerpt by this fraction. */
const WINDOW_SLACK = 0.3
/** Windows this close to the best score are treated as equally good. */
const SCORE_TOLERANCE = 0.05
/** A seed may differ from its copy in this fraction of characters. */
const SEED_TOLERANCE = 0.3

/** Leaf nodes that occupy one character instead of their content. */
const ATOMIC = new Set(['math_inline', 'citation', 'cross_ref', 'math_display', 'image'])

/** `leafText` for `textBetween`, so both walks spell an atom the same way. */
export function atomLeafText(node: { type: { name: string } }): string {
  return ATOMIC.has(node.type.name) ? ATOM : ''
}

// ---------------------------------------------------------------------------
// One flat view of the document
// ---------------------------------------------------------------------------

interface FlatDoc {
  /** Matching text: one char per text character or atom, "\n" between blocks. */
  text: string
  /** `pos[i]` is the document position of `text[i]`. */
  pos: number[]
  /** For each character, the index of its top-level block. */
  block: number[]
  /** Heading chain in effect at each text offset (a heading's own text excluded). */
  headings: string[][]
  /** One entry per heading: where its title starts and the chain it begins. */
  sections: Array<{ start: number; chain: string[] }>
}

/**
 * The same walk as `Content.textBetween(0, size, "\n", atomLeafText)`, with two
 * extra facts recorded per character: its document position and its section.
 * Keeping the two walks identical is what makes `anchor.exact` the string the
 * editor read from the selection.
 */
function flatten(doc: PMNode): FlatDoc {
  const chars: string[] = []
  const pos: number[] = []
  const block: number[] = []
  const sections: Array<{ start: number; chain: string[] }> = []
  const headings: string[][] = []
  const chain: string[] = []
  let first = true

  const push = (char: string, position: number, blockIndex: number, heading: string[]): void => {
    chars.push(char)
    pos.push(position)
    block.push(blockIndex)
    headings.push(heading)
  }

  const walk = (node: PMNode, position: number, blockIndex: number, heading: string[]): void => {
    if (node.isText) {
      const value = node.text ?? ''
      for (let i = 0; i < value.length; i += 1) push(value[i], position + i, blockIndex, heading)
      return
    }
    const atom = ATOMIC.has(node.type.name)
    const nodeText = node.isLeaf ? (atom ? ATOM : '') : ''
    const separator = node.isBlock && ((node.isLeaf && nodeText) || node.isTextblock)
    if (separator) {
      // `textBetween` prints a block's separator whenever the range touches the
      // block at all, so the separator carries the block's own position. That
      // is what makes "first character at or after `from`" the exact rule for
      // where a range's text starts.
      if (!first) push('\n', position, blockIndex, heading)
      first = false
    }
    if (node.isLeaf) {
      for (let i = 0; i < nodeText.length; i += 1) push(nodeText[i], position, blockIndex, heading)
      return
    }
    node.forEach((child, offset) => walk(child, position + 1 + offset, blockIndex, heading))
  }

  doc.forEach((node, offset, blockIndex) => {
    if (node.type.name === 'heading') {
      const level = Math.min(Math.max(Number(node.attrs.level) || 1, 1), 3)
      // The heading's own text belongs to the chain of its parents; the heading
      // itself starts the next level.
      const parent = chain.slice(0, Math.max(0, level - 1))
      chain.length = Math.min(chain.length, level - 1)
      chain[level - 1] = node.textContent
      sections.push({ start: chars.length + (first ? 0 : 1), chain: chain.slice() })
      walk(node, offset, blockIndex, parent)
      return
    }
    walk(node, offset, blockIndex, chain.slice())
  })

  return { text: chars.join(''), pos, block, headings, sections }
}

// ---------------------------------------------------------------------------
// Creating an anchor
// ---------------------------------------------------------------------------

export function createAnchor(doc: PMNode, from: number, to: number): TextAnchor {
  const flat = flatten(doc)
  const start = offsetOf(flat, Math.min(from, to))
  const end = Math.max(start, offsetOf(flat, Math.max(from, to)))
  return {
    version: 1,
    // ProseMirror's own reading of the range: partial text nodes sliced, atoms
    // as one character, blocks separated. `flatten` mirrors it to give the
    // context and the section, but `exact` is what the editor actually saw.
    exact: doc.textBetween(from, to, '\n', atomLeafText),
    prefix: flat.text.slice(Math.max(0, start - CONTEXT_CHARS), start),
    suffix: flat.text.slice(end, end + CONTEXT_CHARS),
    blockIndex: flat.block[start] ?? 0,
    headingPath: flat.headings[start] ?? []
  }
}

/**
 * Flat-text offset of a document position: the number of characters whose
 * position is before it. That single rule gives both ends of a range, because
 * `textBetween` starts at the first character at or after `from` and stops
 * before the first one at or after `to`.
 */
function offsetOf(flat: FlatDoc, position: number): number {
  const positions = flat.pos
  let low = 0
  let high = positions.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (positions[mid] < position) low = mid + 1
    else high = mid
  }
  return low
}

// ---------------------------------------------------------------------------
// Resolving an anchor
// ---------------------------------------------------------------------------

export function resolveAnchor(doc: PMNode, anchor: TextAnchor): ResolvedAnchor | null {
  if (!anchor || anchor.version !== 1 || !anchor.exact) return null
  const flat = flatten(doc)
  if (!flat.text) return null

  for (const needle of needlesOf(anchor.exact)) {
    const hits = occurrences(flat.text, needle)
    if (hits.length === 1) return rangeAt(flat, hits[0], hits[0] + needle.length, true)
    if (hits.length > 1) {
      const best = pickHit(flat, anchor, hits, needle.length)
      return rangeAt(flat, best, best + needle.length, true)
    }
  }

  const fuzzy = fuzzyFind(flat, anchor)
  return fuzzy ? rangeAt(flat, fuzzy.start, fuzzy.end, false) : null
}

/**
 * `textBetween` prints a block separator when a range merely touches a *nested*
 * block (a footnote's paragraph), even though no boundary precedes the text the
 * reader selected. The document-wide text has that separator before the
 * paragraph, not before the excerpt, so the anchor is tried with its leading and
 * trailing separator trimmed as well. The contract's `exact` keeps whatever
 * `textBetween` said; only the lookup is tolerant.
 */
function needlesOf(exact: string): string[] {
  const out = [exact]
  const noStart = exact.replace(/^\n+/, '')
  const noEnd = exact.replace(/\n+$/, '')
  const neither = noStart.replace(/\n+$/, '')
  for (const candidate of [neither, noStart, noEnd]) {
    if (candidate && candidate !== exact && !out.includes(candidate)) out.push(candidate)
  }
  return out
}

/** Every start offset of `needle` in `haystack`, overlapping matches included. */
function occurrences(haystack: string, needle: string): number[] {
  const hits: number[] = []
  let at = haystack.indexOf(needle)
  while (at >= 0) {
    hits.push(at)
    at = haystack.indexOf(needle, at + 1)
  }
  return hits
}

/**
 * Several candidates: compare the 32 characters on each side, prefer the one
 * whose context agrees, then the one nearest the remembered block.
 */
function pickHit(flat: FlatDoc, anchor: TextAnchor, hits: number[], length: number): number {
  let best = hits[0]
  let bestScore = -1
  let bestDistance = Infinity
  for (const start of hits) {
    const before = flat.text.slice(Math.max(0, start - CONTEXT_CHARS), start)
    const after = flat.text.slice(start + length, start + length + CONTEXT_CHARS)
    const score = contextScore(anchor.prefix, before) + contextScore(anchor.suffix, after)
    const distance = Math.abs((flat.block[start] ?? 0) - anchor.blockIndex)
    if (score > bestScore || (score === bestScore && distance < bestDistance)) {
      best = start
      bestScore = score
      bestDistance = distance
    }
  }
  return best
}

/** Shared characters at the adjoining edge, as a fraction of the stored side. */
function contextScore(stored: string, actual: string): number {
  if (!stored) return 0
  let common = 0
  for (let i = 0; i < Math.min(stored.length, actual.length); i += 1) {
    if (stored[stored.length - 1 - i] !== actual[actual.length - 1 - i]) break
    common += 1
  }
  return common / stored.length
}

/**
 * Approximate search inside the remembered section. Each seed of the excerpt is
 * located exactly, then the window around it is scored; the best window that
 * clears `FUZZY_THRESHOLD` wins.
 */
function fuzzyFind(flat: FlatDoc, anchor: TextAnchor): { start: number; end: number } | null {
  const scope = sectionRange(flat, anchor)
  if (!scope) return null
  const haystack = flat.text.slice(scope.start, scope.end)
  const needle = anchor.exact
  if (!needle.trim()) return null

  const best = bestMatch(haystack, needle)
  if (best) return { start: scope.start + best.start, end: scope.start + best.end }
  // The section lost the text entirely; a smaller scope is not a reason to
  // give up, but a match outside it must still be close enough to be credible.
  if (haystack.length === flat.text.length) return null
  const anywhere = bestMatch(flat.text, needle)
  return anywhere ? { start: anywhere.start, end: anywhere.end } : null
}

function bestMatch(haystack: string, needle: string): { start: number; end: number; score: number } | null {
  let best: { start: number; end: number; score: number } | null = null
  for (const start of candidateStarts(haystack, needle)) {
    const candidate = bestWindow(haystack, needle, start)
    if (candidate && (!best || candidate.score > best.score)) best = candidate
  }
  return best
}

/**
 * Where the excerpt might start.
 *
 * Exact seeds are the fast path; when every seed was damaged by the edit, a
 * coarse scan accepts windows within `SEED_TOLERANCE` of a seed — the same
 * "≈30 % may change" rule as the final score, applied a level earlier so a
 * short excerpt with one substitution is still found.
 */
function candidateStarts(haystack: string, needle: string): number[] {
  const starts = new Set<number>()
  const seeds = seedsOf(needle)
  for (const seed of seeds) {
    let at = haystack.indexOf(seed.text)
    while (at >= 0) {
      starts.add(Math.max(0, at - seed.offset))
      at = haystack.indexOf(seed.text, at + 1)
    }
  }
  if (starts.size) return [...starts]

  // Byte-wise seeds at every offset, compared by mismatches only: this is the
  // Bitap idea reduced to what the candidate filter needs.
  for (const seed of seeds) {
    const budget = Math.floor(seed.text.length * SEED_TOLERANCE)
    const step = Math.max(1, Math.floor(seed.text.length / 2))
    for (let at = 0; at + seed.text.length <= haystack.length; at += 1) {
      let misses = 0
      for (let i = 0; i < seed.text.length && misses <= budget; i += 1) {
        if (haystack[at + i] !== seed.text[i]) misses += 1
      }
      if (misses > budget) continue
      starts.add(Math.max(0, at - seed.offset))
      // One hit per `step` characters is enough; the window score refines it.
      at += step
    }
  }
  return [...starts]
}

/**
 * Short excerpts are their own seed; long ones are cut into overlapping seeds,
 * because a 300-character selection may share no single 12-character run with
 * its edited copy.
 */
function seedsOf(needle: string): Array<{ text: string; offset: number }> {
  const seeds: Array<{ text: string; offset: number }> = []
  if (needle.length <= SEED_CHARS) {
    seeds.push({ text: needle, offset: 0 })
    return seeds
  }
  if (needle.length <= SEED_CHARS * 2) {
    // Short enough that a couple of overlapping windows cover it whole.
    seeds.push({ text: needle, offset: 0 })
    seeds.push({ text: needle.slice(0, SEED_CHARS), offset: 0 })
    seeds.push({ text: needle.slice(needle.length - SEED_CHARS), offset: needle.length - SEED_CHARS })
    return seeds
  }
  const step = Math.max(1, Math.floor((needle.length - SEED_CHARS) / MAX_SEEDS))
  for (let i = 0; i + SEED_CHARS <= needle.length && seeds.length < MAX_SEEDS; i += step) {
    seeds.push({ text: needle.slice(i, i + SEED_CHARS), offset: i })
  }
  return seeds
}

/**
 * The window near `start` most similar to `needle`, searching ±30 % of its
 * length in both position and size. A window below the threshold is rejected,
 * which is what keeps a moved paragraph from matching an unrelated one.
 *
 * Among near-best windows the one closest to the excerpt's length wins. A
 * rewritten sentence usually has a *shorter* window with a slightly higher
 * similarity (the changed tail is simply left out), and reporting that would
 * place a suggestion on only part of what the reader selected.
 */
function bestWindow(
  haystack: string,
  needle: string,
  start: number
): { start: number; end: number; score: number } | null {
  const length = needle.length
  const slack = Math.max(2, Math.round(length * WINDOW_SLACK))
  const candidates: Array<{ start: number; end: number; score: number }> = []
  for (let shift = -slack; shift <= slack; shift += 1) {
    const from = start + shift
    if (from < 0 || from >= haystack.length) continue
    for (let grow = -slack; grow <= slack; grow += 1) {
      const to = from + length + grow
      if (to > haystack.length || to <= from) continue
      const score = similarity(haystack.slice(from, to), needle)
      if (score >= FUZZY_THRESHOLD) candidates.push({ start: from, end: to, score })
    }
  }
  if (!candidates.length) return null
  const best = Math.max(...candidates.map((candidate) => candidate.score))
  const nearBest = candidates.filter((candidate) => candidate.score >= best - SCORE_TOLERANCE)
  nearBest.sort(
    (a, b) => Math.abs(a.end - a.start - length) - Math.abs(b.end - b.start - length) || b.score - a.score
  )
  return nearBest[0]
}

/** Dice coefficient over character bigrams; robust to local rewording. */
function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (!a || !b) return 0
  const left = bigrams(a)
  const right = bigrams(b)
  let common = 0
  for (const gram of left) if (right.has(gram)) common += 1
  return (2 * common) / (left.size + right.size)
}

function bigrams(text: string): Set<string> {
  if (text.length === 1) return new Set([text])
  const grams = new Set<string>()
  for (let i = 0; i < text.length - 1; i += 1) grams.add(text.slice(i, i + 2))
  return grams
}

/**
 * The span belonging to the anchor's section: its heading through the next
 * heading of the same or a higher level. `null` when the section can no longer
 * be identified — this is the one place the anchor refuses to guess, because a
 * suggestion that lands in another chapter is worse than one that does not land.
 */
function sectionRange(flat: FlatDoc, anchor: TextAnchor): { start: number; end: number } | null {
  const path = anchor.headingPath ?? []
  if (!path.length) return { start: 0, end: flat.text.length }
  const target = path[path.length - 1]
  let found = -1
  for (let i = 0; i < flat.sections.length; i += 1) {
    const chain = flat.sections[i].chain
    if (chain[chain.length - 1] !== target) continue
    if (path.length > 1 && chain[chain.length - 2] !== path[path.length - 2]) continue
    found = i
    break
  }
  if (found < 0) return null
  const level = flat.sections[found].chain.length
  const start = flat.sections[found].start
  let end = flat.text.length
  for (let i = found + 1; i < flat.sections.length; i += 1) {
    if (flat.sections[i].chain.length <= level) {
      // The next same-or-higher heading ends the section; its own title belongs
      // to the next one.
      end = Math.max(start, flat.sections[i].start - 1)
      break
    }
  }
  return { start, end }
}

function rangeAt(flat: FlatDoc, start: number, end: number, exact: boolean): ResolvedAnchor | null {
  if (start < 0 || end > flat.pos.length || start >= end) return null
  return { from: flat.pos[start], to: flat.pos[end - 1] + 1, exact }
}
