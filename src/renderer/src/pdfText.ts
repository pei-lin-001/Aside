import { CONTEXT_CHARS, clampSelection } from './anchor.ts'
import type { DocLocator } from '../../shared/types'

/**
 * One page of a PDF as text, in the same order pdf.js's `TextLayer` saw it.
 *
 * The layer, `textContent.items` and this page text must agree index for index:
 * a text div's string and the page offset are read through the same array, so
 * two extractions with different normalisation cannot drift apart. Everything
 * here is pure; the caller hands in the filtered items and keeps the
 * `TextContent` for the layer.
 */

/** The part of a pdf.js text item this module reads. */
export interface TextItem {
  str?: string
  hasEOL?: boolean
}

/**
 * A PDF whose font maps text through the CJK compatibility radicals hands back
 * `⽂` (U+2F42) where the reader sees `文`; a quote carrying it would be sent to
 * the model as a radical and a find for `中文` would miss the page. NFKC maps
 * every character in these two blocks to one unified ideograph (verified for
 * all 214+2 mapped ones), so the string keeps its length and every page offset.
 * Only these blocks are converted: NFKC on the whole string would also turn
 * full-width punctuation into ASCII, and `，` is part of the printed text.
 */
const RADICAL_SUPPLEMENT = /[\u2E80-\u2EFF\u2F00-\u2FDF]/u

export function normalizePdfText(text: string): string {
  if (!RADICAL_SUPPLEMENT.test(text)) return text
  let out = ''
  for (const char of text) {
    if (!RADICAL_SUPPLEMENT.test(char)) {
      out += char
      continue
    }
    const mapped = char.normalize('NFKC')
    // A mapping that cannot sit in one UTF-16 code unit would move every
    // offset after it; no character in these blocks has one, but a font we
    // have not seen should leave the page readable rather than shifted.
    out += mapped.length === 1 ? mapped : char
  }
  return out
}

/**
 * A copy of pdf.js's items with the compatibility radicals normalised.
 *
 * `TextLayer` writes these same strings into its spans; handing it this copy
 * makes the visible layer, the selection and the page text one text, so a
 * DOM range and a page offset keep meaning the same character.
 */
export function normalizeTextItems<T extends TextItem>(items: readonly T[]): T[] {
  return items.map((item) =>
    typeof item?.str === 'string' ? { ...item, str: normalizePdfText(item.str) } : item
  )
}

export interface PageText {
  /** The page's text; offsets are UTF-16 code units into it. */
  text: string
  /** `starts[i]` is item i's offset in `text`; aligned with `items`. */
  starts: number[]
  /** Each item's own string; `items[i].length` bounds an in-item offset. */
  items: string[]
  /** Whether a newline was appended after item i (`TextItem.hasEOL`). */
  eol: boolean[]
}

/**
 * Build a page's text from its text items.
 *
 * Items are not separated by a space: a PDF's own text items already carry the
 * spaces they need, and inserting more would make CJK text and the stored
 * passage's search disagree. Only `hasEOL` adds a newline. Marked-content items
 * (no `str`) are skipped, exactly as `TextLayer` skips them, so the surviving
 * order matches `textDivs` and `textContentItemsStr`.
 *
 * Compatibility radicals are normalised here, at the one place every page text
 * comes from, so the index, a selection's locator and the quote it stores all
 * name the same characters; the strings keep their length, so offsets do not
 * move.
 */
export function buildPageText(items: readonly TextItem[]): PageText {
  const starts: number[] = []
  const strings: string[] = []
  const eol: boolean[] = []
  let text = ''
  for (const item of items) {
    if (typeof item?.str !== 'string') continue
    const str = normalizePdfText(item.str)
    starts.push(text.length)
    strings.push(str)
    text += str
    const newline = item.hasEOL === true
    eol.push(newline)
    if (newline) text += '\n'
  }
  return { text, starts, items: strings, eol }
}

/** One end of a selection: which text item, and how far into its string. */
export interface PagePoint {
  item: number
  offset: number
}

/** Where one end of a DOM selection lands in the page text. */
function pageOffset(pageText: PageText, point: PagePoint): number | undefined {
  const item = point?.item
  if (!Number.isInteger(item) || item < 0 || item >= pageText.starts.length) return undefined
  const offset = Number.isFinite(point.offset) ? Math.floor(point.offset) : 0
  const width = pageText.items[item].length
  return pageText.starts[item] + Math.max(0, Math.min(offset, width))
}

/**
 * Both ends of a selection as page-text offsets. The two ends are ordered here,
 * so a backwards drag resolves like a forwards one; an empty selection, or an
 * end outside the page's items, has no range.
 */
export function pageRangeOf(input: {
  start: PagePoint
  end: PagePoint
  pageText: PageText
}): { start: number; end: number } | null {
  const start = pageOffset(input.pageText, input.start)
  const end = pageOffset(input.pageText, input.end)
  if (start === undefined || end === undefined) return null
  const low = Math.min(start, end)
  const high = Math.max(start, end)
  return high > low ? { start: low, end: high } : null
}

const clampOffset = (offset: number, length: number): number => {
  if (typeof offset !== 'number' || !Number.isFinite(offset)) return 0
  return Math.max(0, Math.min(Math.floor(offset), length))
}

/** 1-based line containing `offset`; only `\n` counts, page text is LF only. */
function lineAt(text: string, offset: number): number {
  let line = 1
  for (let at = 0; at < offset; at++) if (text.charCodeAt(at) === 10) line++
  return line
}

/**
 * The locator for a selection inside one page. Line numbers are 1-based and
 * relative to the page, not the document. An empty or out-of-range selection
 * becomes `whole`, exactly as the text-file locator does.
 *
 * `end` follows the `SELECTION_MAX` cut rather than the original selection: the
 * locator describes the text it stores, and resolving compares exactly those.
 */
export function buildPdfTextLocator(input: {
  /** 1-based page number. */
  page: number
  pageText: PageText
  start: number
  end: number
  docHash: string
}): DocLocator {
  const page = input.page
  const text = input.pageText.text
  const start = clampOffset(input.start, text.length)
  const end = clampOffset(input.end, text.length)
  if (!Number.isInteger(page) || page < 1 || end <= start) return { kind: 'whole' }

  const passage = clampSelection(text, start, end)
  if (!passage) return { kind: 'whole' }
  const stop = start + passage.length
  return {
    kind: 'pdfText',
    page,
    start,
    end: stop,
    lineStart: lineAt(text, start),
    // The last selected code unit decides the last line: a selection that ends
    // just past a newline still covers no character of the next line.
    lineEnd: lineAt(text, stop - 1),
    text: passage,
    before: text.slice(Math.max(0, start - CONTEXT_CHARS), start),
    after: text.slice(stop, Math.min(text.length, stop + CONTEXT_CHARS)),
    docHash: input.docHash
  }
}
