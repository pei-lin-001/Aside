/**
 * .docx = zip of XML parts.  Two jobs here, both built on fflate:
 *
 *  - `readDocx` / `writeDocx` unpack and repack a package.  Repacking must
 *    leave every part we did not touch byte-identical *inside the zip*, which
 *    is stronger than "same XML": compare the CRC + bytes of each entry.
 *  - `rewriteXmlPart` edits one XML part by string splice, and asserts that
 *    only the ranges we meant to touch changed.
 */
import { unzipSync, zipSync, strToU8, strFromU8, type Zippable } from './deps.ts'

export const DOCUMENT_PART = 'word/document.xml'
export const SETTINGS_PART = 'word/settings.xml'
export const PEOPLE_PART = 'word/people.xml'
export const COMMENTS_PART = 'word/comments.xml'

export interface DocxPackage {
  /** Part name -> bytes, in the original zip order. */
  entries: Map<string, Uint8Array>
  order: string[]
  /** The original file bytes, needed for lock checks and hashing. */
  raw: Uint8Array
}

export function readDocx(bytes: Uint8Array): DocxPackage {
  const unzipped = unzipSync(bytes)
  const entries = new Map<string, Uint8Array>()
  const order: string[] = []
  for (const name of Object.keys(unzipped)) {
    entries.set(name, unzipped[name])
    order.push(name)
  }
  return { entries, order, raw: bytes }
}

export function readText(pkg: DocxPackage, part: string): string | null {
  const bytes = pkg.entries.get(part)
  return bytes ? strFromU8(bytes) : null
}

export function writeDocx(pkg: DocxPackage, changed: Map<string, string> = new Map()): Uint8Array {
  const zippable: Zippable = {}
  for (const name of pkg.order) {
    const override = changed.get(name)
    zippable[name] = override === undefined ? pkg.entries.get(name)! : strToU8(override)
  }
  for (const [name, text] of changed) {
    if (!zippable[name]) zippable[name] = strToU8(text)
  }
  // A fixed mtime makes repacking byte-reproducible (Word does not care, but
  // tests do).  fflate wants a real date, not 0.
  return zipSync(zippable, { level: 6, mtime: Date.UTC(1980, 0, 2) })
}

/** A single splice: replace `[start, end)` of the XML string with `text`. */
export interface Splice {
  start: number
  end: number
  text: string
}

export function applySplices(source: string, splices: Splice[]): string {
  const sorted = [...splices].sort((a, b) => a.start - b.start)
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) {
      throw new Error(`overlapping splices at ${sorted[i - 1].start} and ${sorted[i].start}`)
    }
  }
  let out = ''
  let at = 0
  for (const splice of sorted) {
    out += source.slice(at, splice.start) + splice.text
    at = splice.end
  }
  return out + source.slice(at)
}

/**
 * Check that `after` differs from `before` only inside the given ranges:
 * everything outside the ranges, shifted by the net length change, is equal.
 */
export function assertOnlyRangesChanged(before: string, after: string, ranges: Splice[]): void {
  const sorted = [...ranges].sort((a, b) => a.start - b.start)
  let delta = 0
  for (const r of sorted) delta += r.text.length - (r.end - r.start)
  if (before.length + delta !== after.length) {
    throw new Error(`length mismatch: ${before.length} + ${delta} != ${after.length}`)
  }
  let shift = 0
  let prev = 0
  const sortedRanges = [...sorted]
  for (let i = 0; i < sortedRanges.length; i++) {
    const r = sortedRanges[i]
    const left = before.slice(prev, r.start)
    const right = after.slice(prev + shift, r.start + shift)
    if (left !== right) {
      let j = 0
      while (j < left.length && left[j] === right[j]) j++
      throw new Error(`bytes changed outside the edit at source offset ${prev + j}`)
    }
    shift += r.text.length - (r.end - r.start)
    prev = r.end
  }
  const tailLeft = before.slice(prev)
  const tailRight = after.slice(prev + shift)
  if (tailLeft !== tailRight) {
    let j = 0
    while (j < tailLeft.length && tailLeft[j] === tailRight[j]) j++
    throw new Error(`bytes changed outside the edit at source offset ${prev + j}`)
  }
}

/** Groups of entries that must stay byte-identical after a write. */
export function unchangedParts(
  before: DocxPackage,
  after: DocxPackage,
  allowed: Set<string>
): string[] {
  const differing: string[] = []
  const names = new Set([...before.order, ...after.order])
  for (const name of names) {
    if (allowed.has(name)) continue
    const a = before.entries.get(name)
    const b = after.entries.get(name)
    if (!a || !b || a.length !== b.length || a.some((v, i) => v !== b[i])) differing.push(name)
  }
  return differing
}
