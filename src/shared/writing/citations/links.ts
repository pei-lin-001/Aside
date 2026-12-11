/**
 * Links and identifiers on a CSL reference: the DOI, the URL, and whether the
 * item is a preprint.
 *
 * Three rules live here because both the CSL import and the GB/T printer need
 * them, and a second copy of any of them would drift:
 *
 * - A DOI keeps the case the registrar gave it (`10.1109/CVPR.2016.90`). DOIs
 *   compare and deduplicate case-insensitively, so `doiKey` is the lowercased
 *   form and nothing else lowercases.
 * - `https://doi.org/10.…` is the DOI resolver, not the item's address. Printing
 *   it next to `DOI:10.…` says the same thing twice, and it must not make a
 *   journal article look like an online resource (`[J/OL]`).
 * - A preprint (arXiv, bioRxiv, SSRN, …) is not archive material: GB/T 7714's
 *   `[A]` is a chapter in a collected work, so a preprint prints as `[EB/OL]`
 *   with its own URL.
 *
 * Pure: no network, no DOM.
 */
import type { Reference } from '../schema/json.ts'

/** `https://doi.org/10.1/X`, `http://dx.doi.org/…`, `doi:…` → `10.1/X`. */
export function normalizeDoi(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim()
}

/** The identity of a DOI: two spellings of one DOI differ only in case. */
export function doiKey(value: string): string {
  return normalizeDoi(value).toLowerCase()
}

/** Whether a URL is only the DOI resolver's address for an identifier. */
export function isDoiResolverUrl(value: string): boolean {
  const url = value.trim()
  if (!url) return false
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === 'doi.org' || host === 'dx.doi.org' || host === 'www.doi.org'
  } catch {
    return /^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i.test(url)
  }
}

/** A URL worth printing: the item's own address, not a resolver's. */
export function displayUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  const url = value.trim()
  if (!url || isDoiResolverUrl(url)) return ''
  return url
}

const PREPRINT_SERVERS =
  /\b(arxiv|biorxiv|medrxiv|chemrxiv|ssrn|research\s*square|preprints\.org|zenodo|osf|techrxiv|eartharxiv|psyarxiv|socarxiv)\b/i

const PREPRINT_HOSTS =
  /(^|\.)(arxiv\.org|biorxiv\.org|medrxiv\.org|chemrxiv\.org|ssrn\.com|papers\.ssrn\.com|preprints\.org|researchsquare\.com|zenodo\.org|osf\.io|techrxiv\.org)$/i

/** arXiv's DOI prefix, which is also where a missing URL can be rebuilt from. */
const ARXIV_DOI = /^10\.48550\/(?:arXiv\.)?(.+)$/i

/** Whether the reference says, in any of its fields, that it is a preprint. */
export function isPreprint(reference: Reference): boolean {
  const doi = normalizeDoi(string(reference.DOI) || string(reference.doi))
  if (/^10\.48550\//i.test(doi)) return true
  const venue = `${string(reference['container-title'])} ${string(reference.publisher)}`
  if (PREPRINT_SERVERS.test(venue)) return true
  const url = string(reference.URL) || string(reference.url)
  if (!url) return false
  try {
    return PREPRINT_HOSTS.test(new URL(url).hostname)
  } catch {
    return false
  }
}

/**
 * The preprint's own address when the item carries none.
 *
 * `10.48550/arXiv.1706.03762` resolves to the same paper as
 * `https://arxiv.org/abs/1706.03762`, so the address is derived, not invented.
 * Any other DOI has no derivable address and answers `null`.
 */
export function preprintUrl(doi: string): string | null {
  const match = ARXIV_DOI.exec(normalizeDoi(doi))
  if (!match) return null
  const id = match[1].trim()
  return id ? `https://arxiv.org/abs/${id}` : null
}

function string(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}
