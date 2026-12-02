/**
 * A paper in the library → a CSL-JSON reference for the manuscript.
 *
 * `PaperMeta` is all the library knows before a paper is read: title, author
 * lines and year. That is exactly enough for a GB/T 7714 entry, so the
 * conversion is a field copy rather than a lookup; the user can fill in the
 * journal later in the reference editor.
 *
 * The id must be stable: the same paper inserted into several places in a
 * manuscript is one reference, cited by one number. It is derived from the
 * paper's own id (`library/<paperId>/`, content-addressed), never from the
 * title or the order of insertion.
 *
 * Pure: no Electron, file system or model.
 */
import type { PaperMeta } from '../../paper.ts'
import type { Reference } from '../schema/json.ts'
import { parseAuthorLines } from './import.ts'
import { cleanAuthorLines } from '../../paper.ts'

export function paperToReference(meta: PaperMeta): Reference {
  // `PaperMeta` has no venue, so the journal type is the honest default: it
  // prints [J] with the author, title and year the library does know, and the
  // reference editor can add the journal later. A generic `document` would mark
  // every paper [Z], which is never what a proposal cites.
  const ref: Reference = { id: `paper-${meta.id}`, type: 'article-journal' }

  const title = (meta.title ?? '').trim() || titleFromFileName(meta.fileName)
  if (title) ref.title = title

  // The library's lines carry the PDF's affiliation superscripts; a reference's
  // author is a name, and the exported `.docx`, `.tex` and `.md` must not have
  // a `<sup>` in them. Cleaning here covers every entry the picker inserts.
  const authors = parseAuthorLines(cleanAuthorLines(meta.authors ?? []))
  if (authors.length) ref.author = authors

  if (typeof meta.year === 'number' && Number.isFinite(meta.year)) {
    ref.issued = { 'date-parts': [[meta.year]] }
  }

  return ref
}

/** `pipeline.pdf` → `pipeline`; a paper parsed before MinerU answers still has a name. */
function titleFromFileName(fileName: string | undefined): string {
  const name = (fileName ?? '').trim()
  if (!name) return ''
  return name.replace(/\.[^.]+$/, '')
}
