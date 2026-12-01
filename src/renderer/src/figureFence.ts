import { fromHtml } from 'hast-util-from-html'
import { ICONS } from './icons/icons.ts'
import { linkHrefIsAllowed, styleIsSafe, urlIsAllowed } from './figureHtml.ts'

/**
 * Turns a fenced ```html block into live DOM inside the prose.
 *
 * Runs on every frame of a stream, not just at the end: the parse is cheap, and
 * a figure that grows in place (instead of popping in when the answer ends) only
 * works if its element identity is stable between frames. That is why the id is
 * derived from position, never from content.
 *
 * A figure lives in the prose DOM, so the boundary is this transform: scripts,
 * frames, `on*` handlers, external references, `javascript:` targets and any
 * style that could leave its box are removed. The rules themselves live in
 * `figureHtml.ts` so the markup pass and the CSS pass cannot drift apart.
 */

interface HNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HNode[]
  value?: string
  position?: { start?: { offset?: number }; end?: { offset?: number } }
}

export interface FigureFenceOptions {
  /** Unique per rendered text block; with the fence index it forms the figure id. */
  scope: string
  /**
   * Rewrites a `<style>` body for the page (browser only). Left out in Node,
   * where the CSS passes through untouched so the tree transform stays testable.
   */
  scopeCss?: (css: string, figId: string) => string
}

/** Fence languages that hold a drawing. Mirrors what `Markdown.tsx` used to route. */
const FENCE_LANGS = new Set(['html', 'svg', 'xml'])

/**
 * A ```html fence that needs a script is a widget written under the wrong
 * language. The HTML path drops `<script>` — it runs in the prose DOM, with
 * `window.api` in reach — so rendering it as one would leave the reader a blank
 * box. Models get this wrong often enough that the fence is handed to the
 * widget path instead, which is an opaque-origin sandbox built for scripts.
 */
const SCRIPT_IN_MARKUP = /<script[\s>]/i

/** Elements that execute or load something. Dropped with their content. */
const DROPPED = new Set(['script', 'iframe', 'object', 'embed', 'link', 'meta', 'base'])

/**
 * Attributes whose value is a place to fetch from or navigate to. hast spells
 * them its own way (`xlink:href` arrives as `xLinkHref`), so the comparison is
 * on letters only.
 */
const URL_ATTRS = new Set(['href', 'xlinkhref', 'src', 'poster', 'srcset', 'action', 'formaction'])

/** Text inside these is source, not prose: `$` there is not math. */
const NO_MATH = new Set(['style', 'code', 'pre', 'script', 'textarea', 'svg'])

/** Properties whose value is one or more element ids, not a URL. */
const ID_LISTS = new Set(['htmlFor', 'ariaLabelledBy', 'ariaDescribedBy', 'ariaControls'])

/**
 * A bare `value` or `checked` makes React treat the control as controlled, with
 * nothing to update it, so a slider could never move. The same attributes as
 * initial values are what the markup means.
 */
const INITIAL_VALUE: Record<string, string> = { value: 'defaultValue', checked: 'defaultChecked' }

const isElement = (node: HNode) => node.type === 'element'
const classesOf = (node: HNode): string[] => {
  const value = node.properties?.className
  return Array.isArray(value) ? (value as string[]) : []
}

function textOf(node: HNode): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

/**
 * The id ends up in a CSS attribute selector, a `@keyframes` name and an element
 * id, so it is reduced to identifier characters and made to start with a letter.
 */
function figureId(scope: string, index: number) {
  const safe = `${scope}-${index}`.replace(/[^\w-]/g, '_')
  return /^[A-Za-z]/.test(safe) ? safe : `f${safe}`
}

function collectIds(node: HNode, into: Set<string>) {
  const id = node.properties?.id
  if (isElement(node) && typeof id === 'string' && id) into.add(id)
  for (const child of node.children ?? []) collectIds(child, into)
}

const URL_REF = /url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g

function filterAndPrefix(nodes: HNode[], figId: string, ids: Set<string>, options: FigureFenceOptions) {
  const prefix = (id: string) => `${figId}-${id}`
  const rewriteUrls = (value: string) =>
    value.replace(URL_REF, (hit, quote: string, id: string) =>
      ids.has(id) ? `url(${quote}#${prefix(id)}${quote})` : hit
    )

  const cleanProperties = (node: HNode) => {
    const source = node.properties
    if (!source) return
    const next: Record<string, unknown> = {}
    const formControl = ['input', 'select', 'textarea'].includes((node.tagName ?? '').toLowerCase())
    for (const [key, value] of Object.entries(source)) {
      const lower = key.toLowerCase()
      if (lower.startsWith('on')) continue
      if (formControl && INITIAL_VALUE[key]) {
        next[INITIAL_VALUE[key]] = value
        continue
      }

      if (key === 'id' && typeof value === 'string') {
        next.id = prefix(value)
      } else if (URL_ATTRS.has(lower.replace(/[^a-z]/g, '')) && typeof value === 'string') {
        // An anchor navigates — the app's Link sends http(s) to the browser, so
        // that is allowed. Everything else fetches into the page, where only a
        // same-document target or an inline image is harmless.
        const anchor = (node.tagName ?? '').toLowerCase() === 'a' && lower.replace(/[^a-z]/g, '') === 'href'
        if (!(anchor ? linkHrefIsAllowed(value) : urlIsAllowed(value))) continue
        next[key] = value.startsWith('#') && ids.has(value.slice(1)) ? `#${prefix(value.slice(1))}` : value
      } else if (lower === 'style' && typeof value === 'string') {
        // A scoped selector cannot stop `position: fixed` from covering the window.
        if (styleIsSafe(value)) next[key] = rewriteUrls(value)
      } else if (ID_LISTS.has(key)) {
        const list = Array.isArray(value) ? (value as string[]) : String(value).split(/\s+/)
        const mapped = list.map((id) => (ids.has(id) ? prefix(id) : id))
        next[key] = Array.isArray(value) ? mapped : mapped.join(' ')
      } else if (typeof value === 'string') {
        next[key] = rewriteUrls(value)
      } else {
        next[key] = value
      }
    }
    node.properties = next
  }

  const walk = (list: HNode[]): HNode[] => {
    const out: HNode[] = []
    for (const node of list) {
      if (isElement(node)) {
        const tag = (node.tagName ?? '').toLowerCase()
        if (DROPPED.has(tag)) continue
        cleanProperties(node)
        if (tag === 'select') selectInitial(node)
        if (tag === 'style' && options.scopeCss) {
          node.children = [{ type: 'text', value: options.scopeCss(textOf(node), figId) }]
          out.push(node)
          continue
        }
      }
      if (node.children) node.children = walk(node.children)
      if (isElement(node) && classesOf(node).includes('steps')) node.children = [...(node.children ?? []), stepsNav()]
      out.push(node)
    }
    return out
  }
  return walk(nodes)
}

/** `<option selected>` on a React select is a warning and a controlled value; lift it to the select. */
function selectInitial(select: HNode) {
  const visit = (node: HNode): boolean => {
    if (isElement(node) && node.tagName === 'option' && node.properties && 'selected' in node.properties) {
      const value = node.properties.value
      select.properties = { ...select.properties, defaultValue: typeof value === 'string' ? value : textOf(node) }
      delete node.properties.selected
      return true
    }
    return (node.children ?? []).some(visit)
  }
  visit(select)
}

/** The one path inside an icon, so the figure draws the same geometry as the app. */
function iconPath(name: keyof typeof ICONS): string {
  return /<path\s+d="([^"]+)"/.exec(ICONS[name])?.[1] ?? ''
}

/**
 * The figure lives in the prose DOM, not an iframe, but it is generated as data
 * before React sees it. It reads the path from `icons.ts` and draws with the
 * same pen; the size comes from `.icon-sm` so the token has one definition.
 */
const iconNode = (name: keyof typeof ICONS): HNode => ({
  type: 'element',
  tagName: 'svg',
  properties: {
    className: ['icon', 'icon-sm'],
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    ariaHidden: 'true'
  },
  children: [
    {
      type: 'element',
      tagName: 'path',
      properties: { d: iconPath(name), fill: 'none' },
      children: []
    }
  ]
})

const stepButton = (which: 'prev' | 'next', label: string): HNode => ({
  type: 'element',
  tagName: 'button',
  properties: { type: 'button', 'data-step': which, ariaLabel: label },
  children: [iconNode(which === 'prev' ? 'chevron-left' : 'chevron-right')]
})

/** A select owns no children a pseudo-element could draw; the arrow sits beside it. */
function wrapSelect(select: HNode): HNode {
  return {
    type: 'element',
    tagName: 'span',
    properties: { className: ['figure-select'] },
    children: [select, iconNode('chevron')]
  }
}

function wrapSelects(nodes: HNode[]): HNode[] {
  return nodes.map((node) => {
    if (isElement(node) && (node.tagName ?? '').toLowerCase() === 'select') return wrapSelect(node)
    if (node.children) node.children = wrapSelects(node.children)
    return node
  })
}

/**
 * Previous / next and the counter, appended to every `.steps`. They are made
 * here, not by the runtime, so React owns them and they survive each streamed
 * frame; `figureKit` only listens to the clicks and fills the (empty) counter.
 */
function stepsNav(): HNode {
  return {
    type: 'element',
    tagName: 'div',
    properties: { className: ['steps-nav'], 'data-steps-nav': '' },
    children: [
      stepButton('prev', '上一步'),
      { type: 'element', tagName: 'span', properties: { className: ['steps-count'], 'data-steps-count': '' }, children: [] },
      stepButton('next', '下一步')
    ]
  }
}

/**
 * `$$…$$` first so it is not eaten as two empty inline spans. Inline math may
 * not start or end on whitespace and may not be followed by a digit, which is
 * what keeps "$5 and $10" prose.
 */
const MATH =
  /(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$|(?<![\\$])\$(?![\s$])([^$\n]*?[^$\s\\])\$(?![\d$])/g

/**
 * The nodes remark-math emits, so `rehypeMath` (which runs after this) turns
 * them into formulas: `code.language-math.math-inline` and
 * `pre > code.language-math.math-display`.
 */
function mathNode(tex: string, display: boolean): HNode {
  const code: HNode = {
    type: 'element',
    tagName: 'code',
    properties: { className: ['language-math', display ? 'math-display' : 'math-inline'] },
    children: [{ type: 'text', value: tex }]
  }
  return display ? { type: 'element', tagName: 'pre', properties: {}, children: [code] } : code
}

function splitMath(text: string): HNode[] | null {
  if (!text.includes('$')) return null
  const out: HNode[] = []
  let last = 0
  for (const match of text.matchAll(MATH)) {
    const at = match.index ?? 0
    if (at > last) out.push({ type: 'text', value: text.slice(last, at) })
    const display = match[1] !== undefined
    out.push(mathNode((display ? match[1] : match[2]).trim(), display))
    last = at + match[0].length
  }
  if (!out.length) return null
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) })
  return out
}

function convertMath(nodes: HNode[]): HNode[] {
  const out: HNode[] = []
  for (const node of nodes) {
    if (node.type === 'text') {
      out.push(...(splitMath(node.value ?? '') ?? [node]))
      continue
    }
    if (isElement(node) && !NO_MATH.has((node.tagName ?? '').toLowerCase()) && node.children) {
      node.children = convertMath(node.children)
    }
    out.push(node)
  }
  return out
}

/** A control that drives the figure: it, or something inside it, carries `data-var`. */
function drivesFigure(node: HNode): boolean {
  if (!isElement(node)) return false
  if (node.properties && 'dataVar' in node.properties) return true
  return (node.children ?? []).some(drivesFigure)
}

const CONTROL_TAGS = new Set(['label', 'input', 'select', 'output'])
const isControl = (node: HNode) =>
  isElement(node) &&
  (CONTROL_TAGS.has((node.tagName ?? '').toLowerCase()) || classesOf(node).includes('figure-select'))
const isBlankText = (node: HNode) => node.type === 'text' && !(node.value ?? '').trim()

/**
 * Sliders are written as a loose run of inline `<label>`s. Left as they are they
 * hug the left edge while the drawing they drive is centred, so a run that holds
 * at least one `data-var` control becomes one centred row. The wrapper appears
 * with the first control and later ones join it, so the run keeps its position
 * (and its element identity) while it streams in.
 */
function groupControls(nodes: HNode[]): HNode[] {
  const out: HNode[] = []
  let run: HNode[] = []
  const flush = () => {
    // Trailing whitespace belongs to the prose that follows, not to the row.
    let end = run.length
    while (end > 0 && isBlankText(run[end - 1])) end--
    const body = run.slice(0, end)
    if (body.some(drivesFigure)) {
      out.push({ type: 'element', tagName: 'div', properties: { className: ['figure-controls'] }, children: body })
      out.push(...run.slice(end))
    } else out.push(...run)
    run = []
  }
  for (const node of nodes) {
    if (isControl(node) || (run.length > 0 && isBlankText(node))) {
      run.push(node)
      continue
    }
    if (run.length) flush()
    if (isElement(node) && node.children && !isControl(node)) {
      node.children = groupControls(node.children)
      // Models like to wrap the sliders in their own flex div. A wrapper holding
      // nothing but the row becomes the row, or it would pin the row to the left.
      const meaningful = node.children.filter((child) => !isBlankText(child))
      const only = meaningful.length === 1 ? meaningful[0] : null
      if (only && classesOf(only).includes('figure-controls')) {
        node.properties = { ...node.properties, className: [...classesOf(node), 'figure-controls'] }
        node.children = only.children ?? []
      }
    }
    out.push(node)
  }
  if (run.length) flush()
  return out
}

function parse(source: string): HNode[] {
  try {
    // parse5's recovery closes whatever a half-streamed block left open.
    return fromHtml(source, { fragment: true }).children as unknown as HNode[]
  } catch {
    return []
  }
}

export function figureFence(options: FigureFenceOptions) {
  return (tree: HNode): void => {
    let count = 0

    const visit = (parent: HNode) => {
      const children = parent.children
      if (!children) return
      for (let i = 0; i < children.length; i++) {
        const node = children[i]
        if (!isElement(node)) continue

        const code = node.tagName === 'pre' ? (node.children ?? []).find(isElement) : undefined
        const lang = code?.tagName === 'code' ? classesOf(code).find((c) => c.startsWith('language-')) : undefined
        if (code && lang && FENCE_LANGS.has(lang.slice('language-'.length))) {
          const source = textOf(code)
          // A script under an HTML fence is a widget in the wrong clothes. The
          // markdown pass turns `widget` into the sandboxed frame, so the fence
          // is re-labelled and left for it rather than parsed and emptied here.
          if (lang === 'language-html' && SCRIPT_IN_MARKUP.test(source)) {
            const classes = classesOf(code).filter((name) => !name.startsWith('language-'))
            code.properties = { ...code.properties, className: [...classes, 'language-widget'] }
            count++
            continue
          }
          // Numbered by position among fences, so the same fence keeps its id
          // on every frame of a stream.
          const figId = figureId(options.scope, count++)
          const parsed = parse(source)
          const ids = new Set<string>()
          for (const child of parsed) collectIds(child, ids)
          const content = groupControls(
            convertMath(wrapSelects(filterAndPrefix(parsed, figId, ids, options)))
          )
          children[i] = {
            type: 'element',
            tagName: 'div',
            properties: { className: ['figure'], 'data-fig': figId },
            children: content,
            // The fence's own position, so a document can map a selection in the
            // drawing back to the ```html block it came from. The markup inside
            // has positions of its own, but they count from the fence body and
            // mean nothing in the file.
            ...(node.position ? { position: node.position } : {})
          }
          continue
        }
        visit(node)
      }
    }
    visit(tree)
  }
}
