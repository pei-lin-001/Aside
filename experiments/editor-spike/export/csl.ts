/**
 * Citation formatting through citeproc-js and GB/T 7714.
 *
 * Every exporter needs the same two things: what "[2]" renders as inline, and
 * what "[1] 李明. …" renders as a bibliography entry. citeproc is the only
 * place that knows CSL, so all of that goes through `formatCitations` and the
 * exporters receive plain strings.
 *
 * The style *file* is the contract, not a hand-written formatter: swapping
 * gb-t-7714-2015-numeric.csl for another CSL style changes all four exports at
 * once, which is what the plan wants and what a hand-written GB/T 7714
 * formatter could not do.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { Reference } from '../schema/json.ts'
import type { Numbering } from '../schema/numbering.ts'

// citeproc-js is CommonJS-only.
const require = createRequire(import.meta.url)
const CSL: CiteprocModule = require('citeproc')

interface CiteprocModule {
  Engine: new (sys: unknown, style: string, locale?: string) => CiteprocEngine
}

interface CiteprocEngine {
  updateItems(ids: string[]): void
  makeBibliography(): [CiteprocBibliographyInfo, string[]] | false
  makeCitationCluster(items: Array<Record<string, unknown>>): string
}

interface CiteprocBibliographyInfo {
  entry_ids: string[][]
  bibstart: string
  bibend: string
  'second-field-align'?: string
}

export interface FormattedCitation {
  /** Inline marker for a citation node, keyed by the node's ids joined with ",". */
  markers: Record<string, string>
  /** Bibliography entries in the order the style assigned them. */
  entries: Array<{ id: string; /** "[1]" prefix, already formatted. */ label: string; text: string }>
  /** Order of first appearance, which is what the numeric style numbers by. */
  order: string[]
}

const VENDOR = join(import.meta.dirname, '..', 'vendor')

let cachedStyle: string | null = null
let cachedLocale: string | null = null

export function cslStylePath(vendorDir = VENDOR): string {
  return join(vendorDir, 'gb-t-7714-2015-numeric.csl')
}

export function cslLocalePath(vendorDir = VENDOR): string {
  return join(vendorDir, 'locales-zh-CN.xml')
}

function loadStyle(vendorDir: string): string {
  if (vendorDir === VENDOR && cachedStyle) return cachedStyle
  const text = readFileSync(join(vendorDir, 'gb-t-7714-2015-numeric.csl'), 'utf8')
  if (vendorDir === VENDOR) cachedStyle = text
  return text
}

function loadLocale(vendorDir: string): string {
  if (vendorDir === VENDOR && cachedLocale) return cachedLocale
  const text = readFileSync(join(vendorDir, 'locales-zh-CN.xml'), 'utf8')
  if (vendorDir === VENDOR) cachedLocale = text
  return text
}

export interface CitationOptions {
  vendorDir?: string
  /** CSL locale to run in; the GB/T style declares zh-CN. */
  locale?: string
  /**
   * Print every entry in the reference list, not only cited ones. The default
   * matches citeproc/Word behaviour (cited only); the manuscript's reference
   * list is expected to hold exactly the cited set.
   */
  uncited?: Reference[]
}

/**
 * Runs citeproc once for a whole document.
 *
 * `numbering.citationOrder` decides the numbers, not citeproc's own sort: the
 * numeric GB/T style sorts by first appearance too, but pinning the order here
 * keeps the editor's decorations (which never call citeproc) identical to the
 * exports.
 */
export function formatCitations(
  references: Reference[],
  numbering: Numbering,
  options: CitationOptions = {}
): FormattedCitation {
  const vendorDir = options.vendorDir ?? VENDOR
  const byId = new Map(references.map((r) => [r.id, r]))
  const cited = numbering.citationOrder.filter((id) => byId.has(id))
  const extra = (options.uncited ?? []).map((r) => r.id).filter((id) => byId.has(id))
  const all = [...cited, ...extra.filter((id) => !cited.includes(id))]

  // citeproc is stateful: one engine per formatting run, items updated in
  // order of first appearance.
  const sys = {
    retrieveLocale: () => loadLocale(vendorDir),
    retrieveItem: (id: string) => byId.get(id)
  }
  const engine = new CSL.Engine(sys, loadStyle(vendorDir), options.locale ?? 'zh-CN')
  engine.updateItems(all)

  const markers: Record<string, string> = {}
  for (const occurrence of numbering.citations) {
    const key = occurrence.ids.join(',')
    if (key in markers) continue
    const cluster = occurrence.ids
      .filter((id) => byId.has(id))
      .map((id) => {
        const item: Record<string, unknown> = { id }
        if (occurrence.locator) item.locator = occurrence.locator
        if (occurrence.label) item.label = occurrence.label
        if (occurrence.prefix) item.prefix = occurrence.prefix
        if (occurrence.suffix) item.suffix = occurrence.suffix
        return item
      })
    markers[key] = cluster.length ? stripMarkup(engine.makeCitationCluster(cluster)) : '[?]'
  }

  const bibliography = engine.makeBibliography()
  const entries: FormattedCitation['entries'] = []
  if (bibliography) {
    const [info, raw] = bibliography
    raw.forEach((html, index) => {
      const id = info.entry_ids[index]?.[0] ?? all[index]
      entries.push({ id, ...parseEntry(html, info['second-field-align']) })
    })
  }

  return { markers, entries, order: all }
}

/** citeproc emits HTML; the exports want text. */
export function stripMarkup(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ''))
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
}

/**
 * The GB/T style uses `second-field-align="flush"`, so citeproc splits each
 * entry into a left margin ("[1]") and the body. Both are needed separately in
 * Word (the number is part of the paragraph, indented) and in Markdown.
 */
export function parseEntry(html: string, secondFieldAlign?: string): { label: string; text: string } {
  const margin = html.match(/<div class="csl-left-margin">([\s\S]*?)<\/div>/)
  const body = html.match(/<div class="csl-right-inline">([\s\S]*?)<\/div>\s*<\/div>/)
  if (secondFieldAlign && margin && body) {
    return { label: stripMarkup(margin[1]).trim(), text: stripMarkup(body[1]).trim() }
  }
  // Styles without second-field-align put the number inside the entry text.
  const plain = stripMarkup(html).replace(/\s+/g, ' ').trim()
  const numbered = plain.match(/^(\[\d+\])\s*(.*)$/)
  return numbered ? { label: numbered[1], text: numbered[2] } : { label: '', text: plain }
}

// ---------------------------------------------------------------------------
// Identifiers shared by every exporter
// ---------------------------------------------------------------------------

/** The bookmark / label / anchor name for a manuscript object id. */
export function anchorName(id: string): string {
  return `am_${id.replace(/[^A-Za-z0-9_]/g, '_')}`
}

/** A BibTeX key: cite keys are the CSL item ids in this project. */
export function bibKey(id: string): string {
  return id.replace(/[^A-Za-z0-9_:.-]/g, '_')
}
