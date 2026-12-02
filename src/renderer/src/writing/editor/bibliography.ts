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
import { missingFields } from '../../../../shared/writing/citations/missing.ts'
import type { Reference } from '../../../../shared/writing/schema/json.ts'

export interface BibliographyModel {
  entries: Array<{ id: string; label: string; text: string; /** Chinese field names, empty when complete. */ missing: string[] }>
  /** The heading the list carries; empty when the document already names it. */
  heading: string
}

/**
 * What the list should say, from a formatted citation set.
 *
 * Entries only: the document already carries its own "参考文献" heading, and a
 * second one drawn by the editor would look like a section the author cannot
 * edit, select or export.
 *
 * `references` is optional so the formatter can still be asked what the list
 * looks like without the library in hand (the old call sites, the tests). With
 * it, each entry also carries what GB/T 7714 still needs — the tag under the
 * entry in the editor, never in an exported file.
 */
export function buildBibliography(citation: FormattedCitation, references?: Reference[]): BibliographyModel {
  const byId = new Map((references ?? []).map((reference) => [reference.id, reference]))
  return {
    entries: citation.entries.map((entry) => {
      const reference = byId.get(entry.id)
      return { ...entry, missing: reference ? missingFields(reference) : [] }
    }),
    heading: ''
  }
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
  const key = model.entries
    .map((entry) => `${entry.id}\u0000${entry.label}\u0000${entry.text}\u0000${entry.missing.join(',')}`)
    .join('\u0001')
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
    // The id is what the shell hands back when the reader presses the entry;
    // the label and the text alone cannot name a reference.
    item.dataset.id = entry.id
    item.tabIndex = 0
    item.setAttribute('role', 'button')
    // Enter and Space are the keyboard's click. The editor listens for a click
    // on the row; forwarding it here keeps the two paths one path.
    item.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      item.click()
    })
    const label = document.createElement('span')
    label.className = 'we-bib-label'
    label.textContent = entry.label
    const text = document.createElement('span')
    text.className = 'we-bib-text'
    text.textContent = entry.text
    item.append(label, text)
    if (entry.missing.length) {
      const missing = document.createElement('span')
      missing.className = 'we-bib-missing'
      missing.textContent = `缺 ${entry.missing.join(' · ')}`
      item.append(missing)
    }
    list.append(item)
  }
  host.append(list)
}
