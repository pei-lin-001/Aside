/**
 * Citation formatting — the contract every exporter and the editor call.
 *
 * CONTRACT (frozen; changing a signature here needs the lead's approval):
 * - `formatCitations(references, numbering, options?)` → `FormattedCitation`
 * - `anchorName(id)`, `bibKey(id)`
 *
 * Pure TypeScript: no Node, DOM or Electron APIs, so the renderer, the main
 * process and the tests all import it.
 *
 * The body below is a placeholder (numbers + "author. title") so exporters can
 * run while the GB/T 7714—2015 numeric formatter is being written. The
 * citations worker replaces it; citeproc is not used (its licence is
 * CPAL/AGPL).
 */
import type { Reference } from '../schema/json.ts'
import type { Numbering } from '../schema/numbering.ts'

export interface FormattedCitation {
  /** Inline marker for a citation node, keyed by the node's ids joined with ",". */
  markers: Record<string, string>
  /** Bibliography entries in citation order. */
  entries: Array<{ id: string; /** "[1]" prefix, already formatted. */ label: string; text: string }>
  /** Order of first appearance, which is what the numeric style numbers by. */
  order: string[]
}

export interface CitationOptions {
  /** Also list these entries after the cited ones. */
  uncited?: Reference[]
}

export function formatCitations(
  references: Reference[],
  numbering: Numbering,
  options: CitationOptions = {}
): FormattedCitation {
  const byId = new Map(references.map((r) => [r.id, r]))
  const cited = numbering.citationOrder.filter((id) => byId.has(id))
  const extra = (options.uncited ?? []).map((r) => r.id).filter((id) => byId.has(id) && !cited.includes(id))
  const order = [...cited, ...extra]
  const number = new Map(order.map((id, index) => [id, index + 1]))

  const markers: Record<string, string> = {}
  for (const occurrence of numbering.citations) {
    const key = occurrence.ids.join(',')
    if (key in markers) continue
    const numbers = occurrence.ids.map((id) => number.get(id)).filter((n): n is number => n !== undefined)
    markers[key] = numbers.length ? `[${numbers.join(',')}]` : '[?]'
  }

  const entries = order.map((id, index) => {
    const ref = byId.get(id)!
    const title = typeof ref.title === 'string' ? ref.title : id
    return { id, label: `[${index + 1}]`, text: title }
  })
  return { markers, entries, order }
}

/** The bookmark / label / anchor name for a manuscript object id. */
export function anchorName(id: string): string {
  return `am_${id.replace(/[^A-Za-z0-9_]/g, '_')}`
}

/** A BibTeX key: cite keys are the CSL item ids. */
export function bibKey(id: string): string {
  return id.replace(/[^A-Za-z0-9_:.-]/g, '_')
}
