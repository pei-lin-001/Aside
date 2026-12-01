/**
 * The reference list under the manuscript, as the editor shows it.
 *
 * It is *derived*, never stored: the document holds citations, the library holds
 * the items, and this list is what those two produce. That is the only way
 * "the bibliography updates itself when I cite something" can be true — the same
 * reason the figure numbers are decorations rather than text.
 *
 * The three exporters build the same list from the same `formatCitations` call,
 * so what the author reads on screen is what lands in the .docx.
 */
import type { FormattedCitation } from '../../../../shared/writing/citations/index.ts'

export interface BibliographyModel {
  entries: Array<{ id: string; label: string; text: string }>
  /** The heading the list carries; empty when the document already names it. */
  heading: string
}

/**
 * What the list should say, from a formatted citation set.
 *
 * Entries only: the document already carries its own "参考文献" heading, and a
 * second one drawn by the editor would look like a section the author cannot
 * edit, select or export.
 */
export function buildBibliography(citation: FormattedCitation): BibliographyModel {
  return { entries: citation.entries, heading: '' }
}

/**
 * Draws the list, or does nothing when it has not changed.
 *
 * `refresh()` runs on every transaction — including every keystroke — so the
 * DOM is only rebuilt when the entries themselves differ. Without that check a
 * long document would re-create its bibliography on each character typed, which
 * is both wasteful and a source of scroll jumps.
 */
export function renderBibliography(host: HTMLElement, model: BibliographyModel): void {
  const key = model.entries.map((entry) => `${entry.id}\u0000${entry.label}\u0000${entry.text}`).join('\u0001')
  if (host.dataset.key === key) return
  host.dataset.key = key
  host.replaceChildren()
  if (!model.entries.length) {
    host.classList.remove('is-visible')
    return
  }
  host.classList.add('is-visible')
  if (model.heading) {
    const heading = document.createElement('h2')
    heading.className = 'we-bib-heading'
    heading.textContent = model.heading
    host.append(heading)
  }
  const list = document.createElement('ol')
  list.className = 'we-bib-list'
  for (const entry of model.entries) {
    const item = document.createElement('li')
    item.className = 'we-bib-item'
    const label = document.createElement('span')
    label.className = 'we-bib-label'
    label.textContent = entry.label
    const text = document.createElement('span')
    text.className = 'we-bib-text'
    text.textContent = entry.text
    item.append(label, text)
    list.append(item)
  }
  host.append(list)
}
