/**
 * The two reference services, and the text a paper is scanned for its DOI.
 *
 * Both lookups are one request each: a DOI is resolved through doi.org with
 * `Accept: application/vnd.citationstyles.csl+json`, and a title search is
 * Crossref's `/works` with only the fields the sheet can show. Neither sends
 * anything about the reader — the User-Agent is the app's own name and version,
 * and the `mailto` convention Crossref offers is deliberately not used.
 *
 * Pure of Electron, the settings file and a fixed address: `fetch`, the base
 * URLs, the timeout and the abort signal all arrive as arguments, so the e2e
 * fakes and the unit tests drive the same code without a network.
 */
import type { PaperDoc } from '../../../shared/paper.ts'
import { fromCsl } from '../../../shared/writing/citations/fromCsl.ts'
import { normalizeDoi } from '../../../shared/writing/citations/links.ts'
import { rankCandidates } from '../../../shared/writing/citations/rank.ts'
import { findDoi } from '../../../shared/writing/citations/doi.ts'
import type { Reference } from '../../../shared/writing/schema/json.ts'

export const DOI_API = 'https://doi.org'
export const CROSSREF_API = 'https://api.crossref.org'
export const LOOKUP_TIMEOUT = 10_000
/** What the sheet shows; `SEARCH_FETCH` is what is read to find those five. */
export const SEARCH_ROWS = 5
export const SEARCH_FETCH = 20
const SEARCH_SELECT = 'DOI,title,container-title,issued,author,type,volume,issue,page'

/** Where a run talks to, with the e2e fakes allowed only under the test flag. */
export function doiBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.ASIDE_DOI_BASE
  if (env.ASIDE_E2E === '1' && override) return override.replace(/\/+$/, '')
  return DOI_API
}

export function crossrefBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.ASIDE_CROSSREF_BASE
  if (env.ASIDE_E2E === '1' && override) return override.replace(/\/+$/, '')
  return CROSSREF_API
}

export interface LookupOptions {
  fetchImpl?: typeof fetch
  baseUrl?: string
  userAgent: string
  signal?: AbortSignal
  timeoutMs?: number
}

/**
 * A DOI's metadata as one Reference.
 *
 * A 404 is the address being wrong in a way the reader can fix by editing the
 * DOI, so it says so instead of the generic "地址不对" the provider surfaces
 * use. Every other status keeps its number: 500 is an outage, not a typo.
 */
export async function lookupDoi(doi: string, options: LookupOptions): Promise<Reference> {
  const value = normalizeDoi(doi)
  if (!value) throw new Error('没填 DOI')
  const base = (options.baseUrl ?? DOI_API).replace(/\/+$/, '')
  const url = `${base}/${value.split('/').map(encodeURIComponent).join('/')}`
  const response = await request(url, {
    ...options,
    accept: 'application/vnd.citationstyles.csl+json',
    name: 'DOI 服务'
  })
  if (response.status === 404) throw new Error('没找到这个 DOI')
  if (!response.ok) throw new Error(`DOI 服务 HTTP ${response.status}`)
  const body = await readJson(response)
  return withId(fromCsl(body), value)
}

/**
 * Up to five Crossref works for "title author year".
 *
 * Twenty are read and five are kept: Crossref's own ranking answers with spam
 * entries for a famous title (2026-12-02, "Attention is all you need"), so the
 * order the sheet shows comes from `rankCandidates`, which reads the same three
 * things the reader typed. Crossref answers 200 with an empty `items` array when
 * nothing matches; that is not an error, it is an empty candidate list.
 */
export async function searchCrossref(
  query: { title: string; author?: string; year?: number | string | null },
  options: LookupOptions
): Promise<Reference[]> {
  const words = [query.title, query.author, query.year]
    .map((part) => (part === null || part === undefined ? '' : String(part).trim()))
    .filter(Boolean)
    .join(' ')
  if (!words) return []
  const base = (options.baseUrl ?? CROSSREF_API).replace(/\/+$/, '')
  const params = new URLSearchParams({
    'query.bibliographic': words,
    rows: String(SEARCH_FETCH),
    select: SEARCH_SELECT
  })
  const response = await request(`${base}/works?${params.toString()}`, {
    ...options,
    accept: 'application/json',
    name: 'Crossref'
  })
  if (response.status === 404) return []
  if (!response.ok) throw new Error(`Crossref HTTP ${response.status}`)
  const body = await readJson(response)
  const items = (body as { message?: { items?: unknown } })?.message?.items
  if (!Array.isArray(items)) return []
  const references = items.map((item) => fromCsl(item))
  return rankCandidates(references, query, SEARCH_ROWS)
}

/**
 * A paper's parsed text, up to `limit` characters, in reading order.
 *
 * The DOI is on the first page, which is exactly what the front matter and the
 * opening blocks cover. The reference list is skipped: a DOI there belongs to
 * another paper, and copying it would attach the wrong metadata to this one.
 */
export function paperScanText(doc: PaperDoc, limit = 5000): string {
  const parts: string[] = []
  let total = 0
  const push = (value: unknown): boolean => {
    if (typeof value !== 'string') return false
    const text = value.replace(/\s+/g, ' ').trim()
    if (!text) return false
    parts.push(text)
    total += text.length + 1
    return total >= limit
  }
  const front = doc.front
  push(front?.title)
  push(front?.abstract)
  push(front?.indexTerms)
  for (const block of doc.blocks ?? []) {
    switch (block.kind) {
      case 'heading':
        push(block.source)
        break
      case 'paragraph':
        push(block.source)
        break
      case 'figure':
        push(block.caption)
        break
      case 'table':
        push(block.caption)
        push(block.html.replace(/<[^>]*>/g, ' '))
        break
      case 'formula':
        push(block.source)
        break
      case 'code':
        push(block.caption)
        push(block.source)
        break
      case 'footnote':
        push(block.source)
        break
      case 'references':
        break
    }
    if (total >= limit) break
  }
  return parts.join('\n').slice(0, limit)
}

/** The DOI a paper prints, if it prints one early enough to be this paper's. */
export function doiOfDoc(doc: PaperDoc): string | null {
  return findDoi(paperScanText(doc))
}

/**
 * One request with a budget and a cancellation.
 *
 * The timeout and the reader's cancel share one signal, but they mean
 * different lines to the reader: a cancel is silence, a timeout is "服务响应
 * 超时". Callers distinguish them with `options.signal.aborted`.
 */
async function request(
  url: string,
  options: LookupOptions & { accept: string; name: string }
): Promise<Response> {
  const controller = new AbortController()
  const onAbort = (): void => controller.abort(options.signal?.reason)
  if (options.signal?.aborted) controller.abort(options.signal.reason)
  else options.signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(
    () => controller.abort(new Error(`${options.name}响应超时`)),
    options.timeoutMs ?? LOOKUP_TIMEOUT
  )
  const fetchImpl = options.fetchImpl ?? fetch
  try {
    return await fetchImpl(url, {
      headers: { Accept: options.accept, 'User-Agent': options.userAgent },
      redirect: 'follow',
      signal: controller.signal
    })
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('Aborted', 'AbortError')
    if (controller.signal.aborted && controller.signal.reason instanceof Error)
      throw controller.signal.reason
    throw error
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw new Error('服务返回的不是 JSON')
  }
}

/** The DOI is the id the resolver and Crossref both agree on; a stable one. */
function withId(reference: Reference, doi: string): Reference {
  return {
    ...reference,
    // The request's spelling, when the service left the field out: the reader
    // typed it, so it is the form they expect to see printed back.
    ...(reference.DOI ? {} : { DOI: doi }),
    id: `doi-${doi.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  }
}
