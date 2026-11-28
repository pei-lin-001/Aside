import { findTextAnchor, type AnchorState } from './anchor.ts'
import type { PageText } from './pdfText.ts'
import type { DocLocator } from '../../shared/types'

/**
 * Resolving PDF anchors, without dragging pdf.js into pure logic.
 *
 * A text anchor is found by the same rules as a whole-file one, but inside one
 * page: a sentence that moved within the page is `moved`, a page that no longer
 * has it is `lost`, and a page whose text has not been extracted yet is
 * `unknown` — not lost, or opening a 300-page book would label every aside on a
 * page that is not mounted yet as edited.
 */

export type PdfAnchorState = AnchorState

/** A page's text is not always extracted yet; `unknown` is not `lost`. */
export interface PdfTextResolution {
  state: PdfAnchorState | 'unknown'
  range?: { start: number; end: number }
}

/**
 * Rules run from most certain to least: bounds, extraction, emptiness, then the
 * shared hash/slice/search rules. `docHash` is the PDF's own hash; a different
 * hash does not matter when the page's text still says the same thing, and a
 * same hash still does not rescue an empty page.
 *
 * Never searches another page: a sentence may occur somewhere else in a long
 * book, but the page number is part of the anchor, and marking an aside onto an
 * unrelated page is worse than saying the passage is gone.
 */
export function resolvePdfTextAnchor(
  locator: Extract<DocLocator, { kind: 'pdfText' }>,
  pageText: PageText | undefined,
  pageCount: number
): PdfTextResolution {
  if (!locator || !Number.isInteger(locator.page) || locator.page < 1 || locator.page > pageCount)
    return { state: 'lost' }
  if (pageText === undefined) return { state: 'unknown' }
  if (!pageText.text) return { state: 'lost' }
  if (!locator.text) return { state: 'lost' }
  return findTextAnchor({ text: pageText.text, locator })
}

/**
 * A rectangle on a page. Position is not content: when the file changed the
 * rectangle is still drawable and the stored thumbnail is still what was
 * framed, so a different hash is `moved`, never hidden. Only a page that no
 * longer exists is lost.
 */
export function resolvePdfRegionAnchor(
  locator: Extract<DocLocator, { kind: 'pdfRegion' }>,
  pageCount: number,
  docHash: string
): PdfAnchorState {
  if (!locator || !Number.isInteger(locator.page) || locator.page < 1 || locator.page > pageCount)
    return 'lost'
  return locator.docHash === docHash ? 'exact' : 'moved'
}

/** A rectangle on an image: the image is still there, so the frame still draws. */
export function resolveImageRegionAnchor(
  locator: Extract<DocLocator, { kind: 'imageRegion' }>,
  docHash: string
): PdfAnchorState {
  if (!locator) return 'lost'
  return locator.docHash === docHash ? 'exact' : 'moved'
}
