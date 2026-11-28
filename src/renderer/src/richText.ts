/**
 * The security boundary for model-written markup.
 *
 * Answers may embed a hand-drawn `<svg>` so a figure can sit in the flow of the
 * prose. That markup arrives from a language model, and this renderer owns
 * `window.api` (it can approve disk writes), so it is hostile input: a single
 * `<script>` or `onload=` would hand the model control of the app.
 *
 * The tree being walked is react-markdown's output, so it already holds the
 * elements markdown itself produces (`p`, `h2`, `table`, `code`…). Those are
 * kept as they are — stripping them would destroy the document instead of
 * protecting it — while everything a model writes by hand is filtered.
 */

import { linkHrefIsAllowed } from './figureHtml.ts'

interface HNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HNode[]
  value?: string
}

/** Above this a figure is a wall of markup, not a drawing. */
export const FIGURE_MAX_CHARS = 240_000
const MAX_NODES = 2000

/** Elements markdown itself produces. Rejecting these would break the page. */
const MARKDOWN_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'hr',
  'a',
  'del',
  's',
  'br'
])

/** Drawing primitives. Anything else inside a figure is not a figure. */
const SVG_TAGS = new Set([
  'svg',
  'g',
  'defs',
  'marker',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'title',
  'desc',
  'use',
  'clippath',
  'lineargradient',
  'radialgradient',
  'stop',
  'pattern',
  'animate',
  'animatetransform'
])

/** Inline typography an answer may use outside a figure. */
const INLINE_TAGS = new Set(['span', 'strong', 'em', 'sub', 'sup', 'kbd', 'mark', 'div', 'details', 'summary'])

/** Dropped with their children: these execute, load, or collect input. */
const DROPPED_TAGS = new Set([
  'script',
  'style',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'image',
  'audio',
  'video',
  'link',
  'meta',
  'base',
  'form',
  'button',
  'textarea',
  'select',
  'template',
  'noscript'
])

/**
 * SVG attribute names arrive in three spellings: the HTML source (`marker-end`),
 * hast's camelCase form (`markerEnd`), and lowercase. One normalised lookup
 * handles all three, and the value is written back under the name SVG requires
 * — `viewbox` is ignored by the browser, `viewBox` is not.
 */
const ATTRS = new Map<string, string>()
for (const name of [
  'viewBox',
  'preserveAspectRatio',
  'gradientUnits',
  'gradientTransform',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'refX',
  'refY',
  'clipPathUnits',
  'patternUnits',
  'patternContentUnits',
  'markerStart',
  'markerMid',
  'markerEnd',
  'strokeWidth',
  'strokeOpacity',
  'strokeDasharray',
  'strokeLinecap',
  'strokeLinejoin',
  'fillOpacity',
  'fontSize',
  'fontWeight',
  'textAnchor',
  'dominantBaseline',
  'aria-label'
])
  ATTRS.set(name.toLowerCase().replace(/-/g, ''), name)

/** Plain lowercase attributes: no re-spelling needed. */
const PLAIN_ATTRS = new Set([
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'transform',
  'offset',
  'fill',
  'stroke',
  'opacity',
  'dx',
  'dy',
  'role',
  'href',
  'style'
])

/** Resolves a hast/html spelling to the attribute name to write, or null. */
function attributeName(raw: string): string | null {
  const key = raw.toLowerCase().replace(/-/g, '')
  const spelled = ATTRS.get(key)
  if (spelled) return spelled
  if (key === 'class' || key === 'classname') return 'className'
  if (key === 'xlinkhref') return 'xlinkHref'
  return PLAIN_ATTRS.has(raw.toLowerCase()) ? raw.toLowerCase() : null
}

/**
 * `style` may set paint and type scale, never geometry or stacking.
 * `position: fixed` would cover the whole window; `font-family` would break the
 * rule that a figure is set in the page's own type.
 */
const ALLOWED_STYLE = new Set([
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'font-size',
  'font-weight',
  'text-anchor',
  'dominant-baseline'
])

/** Inline elements a sentence may mark up to point at a figure. */
const MARKING_TAGS = new Set(['span', 'mark', 'strong', 'em'])

/** Tones and the label chip: the only classes prose may name. */
const MARK_CLASS = /^(?:[tw][1-5]|chip)$/

const classList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(/\s+/) : []

export interface SanitizeOptions {
  /** False while a message streams: a half-parsed figure only flickers. */
  figures?: boolean
  /**
   * Distinguishes this text block's ids from another block's. A streamed answer
   * renders in pieces, and `fig-1` in two pieces would be one id twice.
   */
  idPrefix?: string
  /**
   * A document with a project root may link to a path in that project; an answer
   * without one has no base to resolve `src/a.ts` against, so it is dropped.
   */
  allowRelativeLinks?: boolean
}

const isElement = (node: HNode) => node.type === 'element'
const tagOf = (node: HNode) => (node.tagName ?? '').toLowerCase()

function nodeCount(node: HNode): number {
  let total = 1
  for (const child of node.children ?? []) total += nodeCount(child)
  return total
}

/** Rough serialised size, so a megabyte of markup is refused before parsing it. */
function markupSize(node: HNode): number {
  let total = node.value?.length ?? 0
  for (const [key, value] of Object.entries(node.properties ?? {})) {
    total += key.length + String(value).length
  }
  for (const child of node.children ?? []) total += markupSize(child)
  return total
}

/** Ids are collected first: a marker is often defined after the line using it. */
function collectIds(root: HNode, into: Map<string, string>, next: () => string) {
  const visit = (node: HNode) => {
    if (isElement(node)) {
      const id = node.properties?.id
      if (typeof id === 'string' && id && !into.has(id)) into.set(id, next())
    }
    for (const child of node.children ?? []) visit(child)
  }
  visit(root)
}

export function sanitizeFigures(options: SanitizeOptions = {}) {
  const figures = options.figures !== false

  return (tree: HNode): void => {
    // Rewritten ids mean two answers cannot collide, and model markup can never
    // address an element of the app by name.
    let counter = 0
    const ids = new Map<string, string>()
    const prefix = options.idPrefix ? `${options.idPrefix.replace(/[^\w-]/g, '_')}-` : ''
    collectIds(tree, ids, () => `fig-${prefix}${++counter}`)

    const rewrite = (value: string) => {
      let next = value
      for (const [from, to] of ids) {
        if (next.includes(`url(#${from})`)) next = next.split(`url(#${from})`).join(`url(#${to})`)
      }
      return next
    }

    const filterStyle = (raw: string): string | undefined => {
      const kept: string[] = []
      for (const part of raw.split(';')) {
        const at = part.indexOf(':')
        if (at < 0) continue
        const key = part.slice(0, at).trim().toLowerCase()
        const value = part.slice(at + 1).trim()
        if (!ALLOWED_STYLE.has(key) || !value) continue
        if (/expression\s*\(/i.test(value)) continue
        // Only same-document references survive; a remote url() is a network call.
        if (/url\s*\(/i.test(value) && !/url\s*\(\s*#/.test(value)) continue
        kept.push(`${key}:${rewrite(value)}`)
      }
      return kept.length ? kept.join(';') : undefined
    }

    function cleanProperties(node: HNode, keepClass: boolean, marking: boolean) {
      const source = node.properties
      if (!source) return
      const next: Record<string, unknown> = {}
      for (const [rawKey, rawValue] of Object.entries(source)) {
        const lower = rawKey.toLowerCase()
        if (lower.startsWith('on')) continue
        if (marking && (lower === 'data-link' || lower === 'datalink')) {
          // The key is matched as an attribute value and as a KaTeX argument
          // elsewhere; word characters and hyphens are all a name needs.
          const key = String(rawValue).replace(/[^\w-]/g, '')
          if (key) next.dataLink = key
          continue
        }
        // `data-*` is how the CSS finds a figure; nothing else may add one.
        if (lower.startsWith('data-')) continue

        const name = attributeName(rawKey)
        if (!name) continue

        if (name === 'className') {
          if (marking) {
            const kept = classList(rawValue).filter((item) => MARK_CLASS.test(item))
            if (kept.length) next.className = kept
            continue
          }
          // Only markdown's own code blocks keep it: the class carries the
          // language shiki needs, and a model-supplied class would restyle the
          // app's own components.
          if (keepClass) next.className = rawValue
          continue
        }

        if (name === 'style') {
          const style = typeof rawValue === 'string' ? filterStyle(rawValue) : undefined
          if (style) next.style = style
          continue
        }

        const value = String(rawValue)

        if (name === 'href' || name === 'xlinkHref') {
          // An anchor is navigation: the app's `Link` hands it to the system
          // browser, so http(s) and mailto are places to read, not loads. Every
          // other URL attribute is still fetched by this page — one `<use>` can
          // read a local file or phone home from a rendered answer — so only a
          // same-document target survives there.
          const href = value.trim()
          const anchor = name === 'href' && tagOf(node) === 'a'
          if (anchor) {
            if (!href || !linkHrefIsAllowed(href, options.allowRelativeLinks)) continue
          } else if (!href.startsWith('#')) continue

          // Internal references follow the rewritten id, so two answers cannot
          // meet on one name; a target nothing defines is not a link.
          if (href.startsWith('#')) {
            const mapped = ids.get(href.slice(1))
            if (mapped) next[name] = `#${mapped}`
            continue
          }
          next[name] = href
          continue
        }
        next[name] = rewrite(value)
      }
      node.properties = next
    }

    function walk(parent: HNode, insideSvg: boolean) {
      const children = parent.children
      if (!children?.length) return
      const out: HNode[] = []

      for (const node of children) {
        if (!isElement(node)) {
          out.push(node)
          continue
        }
        const tag = tagOf(node)

        if (DROPPED_TAGS.has(tag)) continue

        const isSvg = tag === 'svg'
        if (isSvg) {
          // A figure needs a viewBox to scale, must not nest, must not be a
          // half-arrived stream, and must not be a wall of markup.
          const hasViewBox = Object.keys(node.properties ?? {}).some(
            (key) => key.toLowerCase() === 'viewbox'
          )
          if (insideSvg || !figures || !hasViewBox) continue
          if (nodeCount(node) > MAX_NODES || markupSize(node) > FIGURE_MAX_CHARS) continue
        }

        const known = SVG_TAGS.has(tag) || INLINE_TAGS.has(tag) || MARKDOWN_TAGS.has(tag)
        if (!known) {
          // Unknown wrapper: keep what it contained, lose the wrapper.
          walk(node, insideSvg)
          out.push(...(node.children ?? []))
          continue
        }

        const id = node.properties?.id
        cleanProperties(node, tag === 'code' || tag === 'pre', MARKING_TAGS.has(tag) && !insideSvg)
        if (typeof id === 'string') {
          const mapped = ids.get(id)
          if (mapped) node.properties!.id = mapped
        }

        if (isSvg) {
          // A literal attribute name: react-markdown passes it through, so the
          // CSS hook matches.
          node.properties!['data-figure'] = ''
          // CSS owns the size; a model-chosen pixel width breaks the column.
          delete node.properties!.width
          delete node.properties!.height
        }

        walk(node, insideSvg || isSvg)
        out.push(node)
      }

      parent.children = out
    }

    walk(tree, false)
  }
}
