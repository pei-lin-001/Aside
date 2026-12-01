/**
 * Comparing two versions of a manuscript.
 *
 * Two levels, because the UI shows two levels:
 *
 * - `diffManuscripts` aligns the top-level blocks (paragraphs, headings,
 *   figures, tables) and reports which were added, removed, changed or left
 *   alone. Exact text is the anchor; a removed/added pair whose texts are
 *   similar enough becomes one `changed` block, so a paragraph with a sentence
 *   rewritten is not shown as a paragraph deleted and another inserted.
 * - `diffText` is the word/character diff inside one block. Chinese is split
 *   into characters, Western text into words, punctuation into its own token —
 *   the three units a reader of a mixed-language proposal expects to see.
 *
 * The algorithm is Myers' shortest edit script, written here so the renderer
 * does not need a diff package. It is bounded: past a large edit distance the
 * common prefix and suffix are still reported exactly, and the middle is
 * reported as removed then added. That keeps a pathological pair of documents
 * from allocating a trace larger than the process can hold, without ever
 * returning an invalid script.
 *
 * Pure TypeScript: no Node, DOM or Electron APIs.
 */
import type { Manuscript } from '../schema/json.ts'

export interface BlockChange {
  kind: 'added' | 'removed' | 'changed' | 'same'
  /** Index of the block in the earlier manuscript. */
  before?: number
  /** Index of the block in the later manuscript. */
  after?: number
  /** Both texts for a `changed` block; absent for the other kinds. */
  text?: { before: string; after: string }
}

export interface TextChange {
  op: 'eq' | 'ins' | 'del'
  text: string
}

// ---------------------------------------------------------------------------
// Block diff
// ---------------------------------------------------------------------------

/** A block counts as changed rather than replaced above this similarity. */
const SIMILARITY_THRESHOLD = 0.5

/** Past this many edits the middle is reported as removed + added. */
const MAX_EDIT_DISTANCE = 1000

export interface Edit {
  op: 'eq' | 'ins' | 'del'
  /** Index into the first sequence (absent for `ins`). */
  before?: number
  /** Index into the second sequence (absent for `del`). */
  after?: number
}

/**
 * The shortest edit script turning `a` into `b`, by index. Exported for the
 * rewrite planner, which aligns tokens of two different kinds (text and atomic
 * nodes) using the same comparison; `diffText` and `diffManuscripts` are its
 * two other callers.
 */
export function alignSequences(a: readonly string[], b: readonly string[]): Edit[] {
  return editScript(a, b)
}

export function diffManuscripts(a: Manuscript, b: Manuscript): BlockChange[] {
  const before = blockTexts(a.doc)
  const after = blockTexts(b.doc)
  const edits = editScript(before, after)
  const changes: BlockChange[] = []

  let i = 0
  while (i < edits.length) {
    const edit = edits[i]
    if (edit.op === 'eq') {
      changes.push({ kind: 'same', before: edit.before, after: edit.after })
      i += 1
      continue
    }
    const removed: number[] = []
    const added: number[] = []
    while (i < edits.length && edits[i].op !== 'eq') {
      const step = edits[i]
      if (step.op === 'del' && step.before !== undefined) removed.push(step.before)
      else if (step.op === 'ins' && step.after !== undefined) added.push(step.after)
      i += 1
    }
    pairGap(removed, added, before, after, changes)
  }
  return changes
}

/** The text a block contributes to alignment. */
function blockTexts(doc: Manuscript['doc']): string[] {
  const texts: string[] = []
  for (let i = 0; i < doc.childCount; i += 1) {
    const node = doc.child(i)
    // A displayed equation has no text content, but its LaTeX is the block's
    // whole meaning; leaving it out would make two different formulas "same".
    texts.push(node.type.name === 'math_display' ? `$${String(node.attrs.latex ?? '')}$` : node.textContent)
  }
  return texts
}

/**
 * An unmatched gap: pair similar blocks as `changed`, in document order, and
 * report the rest as removed/added. Identical texts are deliberately not
 * paired — they are a moved block, and without a `moved` kind its honest
 * representation is one removal and one insertion.
 */
function pairGap(
  removed: number[],
  added: number[],
  before: string[],
  after: string[],
  out: BlockChange[]
): void {
  removed.sort((x, y) => x - y)
  added.sort((x, y) => x - y)
  let cursor = 0
  for (const beforeIndex of removed) {
    let best = -1
    let bestScore = SIMILARITY_THRESHOLD
    for (let k = cursor; k < added.length; k += 1) {
      const afterIndex = added[k]
      if (before[beforeIndex] === after[afterIndex]) continue
      const score = similarity(before[beforeIndex], after[afterIndex])
      if (score > bestScore) {
        bestScore = score
        best = k
      }
    }
    if (best < 0) {
      out.push({ kind: 'removed', before: beforeIndex })
      continue
    }
    // Additions that sit before the paired block were inserted there; print
    // them before it so the diff reads in document order.
    for (let k = cursor; k < best; k += 1) out.push({ kind: 'added', after: added[k] })
    out.push({
      kind: 'changed',
      before: beforeIndex,
      after: added[best],
      text: { before: before[beforeIndex], after: after[added[best]] }
    })
    cursor = best + 1
  }
  for (let k = cursor; k < added.length; k += 1) out.push({ kind: 'added', after: added[k] })
}

/** Dice coefficient over character bigrams; cheap and good for prose. */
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

// ---------------------------------------------------------------------------
// Text diff
// ---------------------------------------------------------------------------

export function diffText(before: string, after: string): TextChange[] {
  if (before === after) return before ? [{ op: 'eq', text: before }] : []
  const a = tokenize(before)
  const b = tokenize(after)
  const edits = editScript(a, b)
  const out: TextChange[] = []
  let equal = ''
  let deleted = ''
  let inserted = ''

  const flushChange = (): void => {
    if (deleted) {
      out.push({ op: 'del', text: deleted })
      deleted = ''
    }
    if (inserted) {
      out.push({ op: 'ins', text: inserted })
      inserted = ''
    }
  }
  const flushEqual = (): void => {
    if (equal) {
      out.push({ op: 'eq', text: equal })
      equal = ''
    }
  }

  for (const edit of edits) {
    if (edit.op === 'eq') {
      flushChange()
      if (edit.before !== undefined) equal += a[edit.before]
    } else if (edit.op === 'del') {
      flushEqual()
      if (edit.before !== undefined) deleted += a[edit.before]
    } else {
      flushEqual()
      if (edit.after !== undefined) inserted += b[edit.after]
    }
  }
  flushChange()
  flushEqual()
  return out
}

/**
 * One token per Chinese character, one per Western word, one per punctuation
 * mark. Whitespace is a token too: a diff that drops it would not rebuild the
 * text it compares.
 */
function tokenize(text: string): string[] {
  const tokens: string[] = []
  let word = ''
  const flushWord = (): void => {
    if (word) {
      tokens.push(word)
      word = ''
    }
  }
  for (const char of text) {
    if (isCJK(char)) {
      flushWord()
      tokens.push(char)
    } else if (/[\p{L}\p{M}\p{N}]/u.test(char)) {
      word += char
    } else {
      flushWord()
      tokens.push(char)
    }
  }
  flushWord()
  return tokens
}

function isCJK(char: string): boolean {
  return /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/.test(char)
}

// ---------------------------------------------------------------------------
// Myers' shortest edit script
// ---------------------------------------------------------------------------

/**
 * Edits from `a` to `b`. Common prefix and suffix are matched directly; the
 * middle runs Myers' O((N+M)·D) algorithm, capped at `MAX_EDIT_DISTANCE`.
 * When the cap is hit the middle becomes `del`+`ins`, which is still a correct
 * (if coarse) script.
 */
function editScript(a: readonly string[], b: readonly string[]): Edit[] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1
    endB -= 1
  }

  const edits: Edit[] = []
  for (let i = 0; i < start; i += 1) edits.push({ op: 'eq', before: i, after: i })

  const middle = myers(a.slice(start, endA), b.slice(start, endB), MAX_EDIT_DISTANCE)
  if (middle) {
    for (const edit of middle) edits.push(shift(edit, start))
  } else {
    for (let i = start; i < endA; i += 1) edits.push({ op: 'del', before: i })
    for (let j = start; j < endB; j += 1) edits.push({ op: 'ins', after: j })
  }

  for (let k = 0; endA + k < a.length; k += 1) {
    edits.push({ op: 'eq', before: endA + k, after: endB + k })
  }
  return edits
}

function shift(edit: Edit, offset: number): Edit {
  if (edit.op === 'eq') return { op: 'eq', before: edit.before! + offset, after: edit.after! + offset }
  if (edit.op === 'del') return { op: 'del', before: edit.before! + offset }
  return { op: 'ins', after: edit.after! + offset }
}

/** `null` means the edit distance exceeded `maxDistance`. */
function myers(a: readonly string[], b: readonly string[], maxDistance: number): Edit[] | null {
  const n = a.length
  const m = b.length
  if (n === 0) return b.map((_, j) => ({ op: 'ins' as const, after: j }))
  if (m === 0) return a.map((_, i) => ({ op: 'del' as const, before: i }))

  const limit = Math.min(n + m, maxDistance)
  const v = new Map<number, number>()
  v.set(1, 0)
  const trace: Array<Map<number, number>> = []

  for (let d = 0; d <= limit; d += 1) {
    trace.push(new Map(v))
    for (let k = -d; k <= d; k += 2) {
      let x: number
      if (k === -d || (k !== d && (v.get(k - 1) ?? 0) < (v.get(k + 1) ?? 0))) {
        x = v.get(k + 1) ?? 0
      } else {
        x = (v.get(k - 1) ?? 0) + 1
      }
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x += 1
        y += 1
      }
      v.set(k, x)
      if (x >= n && y >= m) return backtrack(trace, a, b, d)
    }
  }
  return null
}

function backtrack(
  trace: Array<Map<number, number>>,
  a: readonly string[],
  b: readonly string[],
  distance: number
): Edit[] {
  let x = a.length
  let y = b.length
  const edits: Edit[] = []

  for (let d = distance; d > 0; d -= 1) {
    const v = trace[d]
    const k = x - y
    let prevK: number
    if (k === -d || (k !== d && (v.get(k - 1) ?? 0) < (v.get(k + 1) ?? 0))) prevK = k + 1
    else prevK = k - 1
    const prevX = v.get(prevK) ?? 0
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      edits.push({ op: 'eq', before: x - 1, after: y - 1 })
      x -= 1
      y -= 1
    }
    if (x === prevX) {
      edits.push({ op: 'ins', after: y - 1 })
      y -= 1
    } else {
      edits.push({ op: 'del', before: x - 1 })
      x -= 1
    }
  }
  while (x > 0 && y > 0) {
    // The remaining path is common; a defensive fallback cannot lose text.
    if (a[x - 1] === b[y - 1]) {
      edits.push({ op: 'eq', before: x - 1, after: y - 1 })
    } else {
      edits.push({ op: 'del', before: x - 1 })
      edits.push({ op: 'ins', after: y - 1 })
    }
    x -= 1
    y -= 1
  }
  while (x > 0) {
    edits.push({ op: 'del', before: x - 1 })
    x -= 1
  }
  while (y > 0) {
    edits.push({ op: 'ins', after: y - 1 })
    y -= 1
  }
  edits.reverse()
  return edits
}
