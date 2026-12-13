import type { PageText } from './pdfText'

/**
 * A hit in the whole-document PDF text index. Offsets are into that page's
 * `PageText.text`, exactly the coordinates the page's text layer uses.
 */
export interface PdfFindMatch {
  /** 1-based page number. */
  page: number
  start: number
  end: number
  text: string
}

/**
 * What the find bar needs from the open PDF: the full-text index, its build
 * state, and a way to put a hit's page on screen and hand back its Range once
 * the page's text layer exists.
 */
export interface PdfFindSource {
  readonly pageCount: number
  /** Every page has been attempted; no more hits can arrive. */
  readonly done: boolean
  /** The PDF view's root in the middle column; null before it is mounted. */
  readonly element: HTMLElement | null
  matches(query: string): PdfFindMatch[]
  jump(match: PdfFindMatch): Promise<Range | null>
}

/**
 * Every occurrence in page order, from the pages indexed so far.
 *
 * The index is built page by page off the reader's clock, so this list grows
 * while a find bar is open. Matching is case-insensitive and within one page;
 * a phrase is not allowed to run across a page break, where the text layer has
 * no single Range either.
 */
export function matchesInPdfIndex(
  index: ReadonlyMap<number, PageText>,
  query: string
): PdfFindMatch[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const out: PdfFindMatch[] = []
  const pages = [...index.keys()].sort((a, b) => a - b)
  for (const page of pages) {
    const text = index.get(page)?.text ?? ''
    const lower = text.toLowerCase()
    let at = lower.indexOf(needle)
    while (at !== -1) {
      out.push({ page, start: at, end: at + needle.length, text: text.slice(at, at + needle.length) })
      at = lower.indexOf(needle, at + needle.length)
    }
  }
  return out
}

/** The count under the find field; the ellipsis says more pages are still coming. */
export function findCountLabel(index: number, count: number, partial: boolean): string {
  const body = count > 0 ? `${index + 1}/${count}` : '0'
  return partial ? `${body}…` : body
}

let source: PdfFindSource | null = null
const listeners = new Set<() => void>()

export function pdfFindSource(): PdfFindSource | null {
  return source
}

export function setPdfFindSource(next: PdfFindSource | null): void {
  if (source === next) return
  source = next
  for (const listener of [...listeners]) listener()
}

/** A page was indexed, the source changed, or its build finished. */
export function touchPdfFind(): void {
  for (const listener of [...listeners]) listener()
}

export function subscribePdfFind(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
