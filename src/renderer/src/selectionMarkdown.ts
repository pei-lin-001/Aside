/**
 * A rendered selection, back as markdown.
 *
 * Rendered text is not the text the reader wrote, and reading it straight out
 * of the DOM produces garbage: KaTeX puts every formula in the DOM twice (MathML
 * and a box of positioned spans), Shiki splits a fence into thousands of token
 * spans, a table becomes a grid of cells. `Selection.toString()` therefore
 * copies "e iπ+1=0e iπ+1=0" for a formula and unreadable code for a block.
 *
 * This module walks the selected fragment as a tree and writes the markdown the
 * reader would have written. The walk itself is over a hast-shaped tree, so it
 * can be tested with node:test; the DOM half is only entered when the reader
 * copies or quotes something.
 */

import { fromHtml } from 'hast-util-from-html'

/** The slice of hast this walk reads; hast's own types are not a dependency here. */
interface HNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HNode[]
  value?: string
}

/** Code is stashed while whitespace is normalised, so its own bytes survive. */
interface Walk {
  stash: string[]
}

const isElement = (node: HNode): boolean => node.type === 'element'

const tagOf = (node: HNode): string => (node.tagName ?? '').toLowerCase()

const classesOf = (node: HNode): string[] => {
  const value = node.properties?.className
  if (Array.isArray(value)) return value.map(String)
  return typeof value === 'string' ? value.split(/\s+/) : []
}

const hasClass = (node: HNode, name: string): boolean => classesOf(node).includes(name)

/**
 * An attribute by any of its spellings: hast turns `data-src` into `dataSrc`,
 * while a tree built by hand may keep the dashed name.
 */
function attr(node: HNode, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = node.properties?.[name]
    if (typeof value === 'string') return value
    if (typeof value === 'number') return String(value)
    if (value === true) return ''
  }
  return undefined
}

function prop(node: HNode, ...names: string[]): unknown {
  for (const name of names) {
    const value = node.properties?.[name]
    if (value !== undefined) return value
  }
  return undefined
}

function textOf(node: HNode): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

/** Depth-first search for the first element the predicate accepts. */
function find(node: HNode, match: (node: HNode) => boolean): HNode | undefined {
  if (node.type === 'element' && match(node)) return node
  for (const child of node.children ?? []) {
    const hit = find(child, match)
    if (hit) return hit
  }
  return undefined
}

/** Elements whose content is a block on its own, not a run inside a line. */
const BLOCKS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'dd',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'html',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'ul'
])

/**
 * Where a text node's own whitespace disappears. Rendered prose keeps its
 * spaces but not the newlines JSX and raw HTML leave around blocks, so one run
 * of whitespace becomes one space; code and table cells are read raw elsewhere.
 */
const prose = (value: string): string => value.replace(/\s+/g, ' ')

/** `$$…$$` on their own lines: unambiguous for remark-math and for a reader. */
function displayMath(tex: string): string {
  return `$$\n${tex.trim()}\n$$`
}

/** The TeX of one rendered formula, from the annotation KaTeX leaves for readers. */
function annotationOf(node: HNode): string | undefined {
  const annotation = find(
    node,
    (child) => tagOf(child) === 'annotation' && attr(child, 'encoding') === 'application/x-tex'
  )
  const tex = annotation ? textOf(annotation).trim() : ''
  return tex || undefined
}

/** The formula a `math-node`/wrapper carries, before KaTeX rendered it. */
function sourceMath(node: HNode): { tex: string; display: boolean } | undefined {
  const tex = attr(node, 'dataTex', 'data-tex')
  if (tex === undefined || tex.trim() === '') return undefined
  const display = String(prop(node, 'dataDisplay', 'data-display') ?? '') === 'true'
  return { tex: tex.trim(), display }
}

function stash(ctx: Walk, value: string): string {
  ctx.stash.push(value)
  return `\u0000${ctx.stash.length - 1}\u0000`
}

/** A fence long enough for the code it holds. */
export function codeFence(code: string, lang: string): string {
  let longest = 0
  for (const run of code.matchAll(/`+/g)) longest = Math.max(longest, run[0].length)
  const ticks = '`'.repeat(Math.max(3, longest + 1))
  return `${ticks}${lang}\n${code}\n${ticks}`
}

/** Inline code, padded when it starts or ends with the delimiter itself. */
function codeSpan(value: string): string {
  const text = value.replace(/\n/g, ' ')
  let longest = 0
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length)
  const ticks = '`'.repeat(longest + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${ticks}${pad}${text}${pad}${ticks}`
}

function image(node: HNode): string {
  const alt = attr(node, 'alt') ?? ''
  const src = attr(node, 'src')
  return src ? `![${alt}](${src})` : alt
}

/** The language a fence was written in, from the bar or from the `code` class. */
function languageOf(node: HNode): string {
  const label = find(node, (child) => hasClass(child, 'code-lang'))
  const named = label ? textOf(label).trim() : ''
  // The bar always says something; `text` is the absence of a language, and a
  // bare fence is more useful than a `text` one.
  if (named && named !== 'text') return named
  const code = find(node, (child) => tagOf(child) === 'code')
  const named2 = code ? classesOf(code).find((name) => name.startsWith('language-')) : undefined
  return named2 ? named2.slice('language-'.length) : ''
}

/** The code a fence holds, whichever way the block was rendered. */
function codeOf(node: HNode): string {
  const body =
    find(node, (child) => hasClass(child, 'code-body')) ??
    find(node, (child) => tagOf(child) === 'pre') ??
    find(node, (child) => tagOf(child) === 'code') ??
    node
  return textOf(body).replace(/\n$/, '')
}

/** A table as GFM: a header row, the alignment row, then the body rows. */
function table(node: HNode, ctx: Walk): string {
  const rows: HNode[] = []
  const collect = (parent: HNode) => {
    for (const child of parent.children ?? []) {
      if (!isElement(child)) continue
      const name = tagOf(child)
      if (name === 'tr') rows.push(child)
      else if (name === 'thead' || name === 'tbody' || name === 'tfoot') collect(child)
    }
  }
  collect(node)
  if (!rows.length) return ''

  const cellOf = (cell: HNode): string =>
    serialize(cell.children ?? [], ctx)
      .replace(/\s*\n\s*/g, ' ')
      .replace(/\|/g, '\\|')
      .trim()
  const cells = rows.map((row) =>
    (row.children ?? [])
      .filter((cell) => isElement(cell) && (tagOf(cell) === 'th' || tagOf(cell) === 'td'))
      .map(cellOf)
  )
  const width = Math.max(...cells.map((row) => row.length))
  if (!width) return ''
  const pad = (row: string[]) => [...row, ...Array(width - row.length).fill('')]
  const align = ((rows[0]?.children ?? []).filter(isElement) as HNode[]).map(
    (cell) => attr(cell, 'align') ?? ''
  )

  const line = (row: string[]) => `| ${pad(row).join(' | ')} |`
  const rule = Array.from({ length: width }, (_, index) => {
    switch (align[index]) {
      case 'left':
        return ':---'
      case 'center':
        return ':---:'
      case 'right':
        return '---:'
      default:
        return '---'
    }
  })
  return [line(cells[0]), line(rule), ...cells.slice(1).map(line)].join('\n')
}

/** `- ` items, or the list's own numbers; nested lists keep their indent. */
function list(node: HNode, ctx: Walk): string {
  const ordered = tagOf(node) === 'ol'
  const start = Number(attr(node, 'start') ?? 1)
  const first = Number.isFinite(start) && start > 0 ? Math.floor(start) : 1
  const items = (node.children ?? []).filter((child) => isElement(child) && tagOf(child) === 'li')
  return items
    .map((item, index) => {
      const marker = ordered ? `${first + index}.` : '-'
      const indent = ' '.repeat(marker.length + 1)
      const checkbox = find(
        item,
        (child) => tagOf(child) === 'input' && attr(child, 'type') === 'checkbox'
      )
      const tick =
        checkbox && attr(checkbox, 'checked') !== undefined ? '[x] ' : checkbox ? '[ ] ' : ''
      const body = serialize(item.children ?? [], ctx)
        .replace(/^\s+|\s+$/g, '')
        .replace(/\n{3,}/g, '\n\n')
        // A nested list follows its parent's text directly: the blank line
        // between block elements would turn every list into a loose one.
        .replace(/\n\n(?=\s*(?:[-*+]|\d+[.)])\s)/g, '\n')
      const lines = body.split('\n')
      const opening = /^(?:[-*+]|\d+[.)])\s/.test(lines[0] ?? '')
      // An item that opens with a nested list keeps its own marker on a line.
      const head = opening ? `${marker}` : `${marker} ${tick}${lines[0] ?? ''}`.trimEnd()
      const rest = lines.slice(opening ? 0 : 1).map((line) => (line ? `${indent}${line}` : ''))
      return rest.length ? `${head}\n${rest.join('\n')}` : head
    })
    .join('\n')
}

/** A figure's image, or the text it carries for one that cannot be read. */
function figureText(node: HNode, ctx: Walk): string {
  const img = find(node, (child) => tagOf(child) === 'img')
  if (img) return image(img)
  const label = attr(node, 'ariaLabel', 'aria-label') ?? attr(node, 'title')
  if (label) return label
  const caption = find(node, (child) => tagOf(child) === 'figcaption')
  return caption ? serialize(caption.children ?? [], ctx).trim() : ''
}

function render(node: HNode, ctx: Walk): string {
  if (node.type === 'text') return prose(node.value ?? '')
  if (node.type !== 'element') return ''

  const name = tagOf(node)
  // KaTeX first: its markup is a display of a formula, never prose to walk.
  if (hasClass(node, 'katex-display')) {
    const tex = annotationOf(node)
    return tex ? `\n\n${displayMath(tex)}\n\n` : ''
  }
  if (hasClass(node, 'katex')) {
    const tex = annotationOf(node)
    return tex ? `$${tex}$` : ''
  }
  const math = sourceMath(node)
  if (math) return math.display ? `\n\n${displayMath(math.tex)}\n\n` : `$${math.tex}$`

  if (name === 'pre') return `\n\n${stash(ctx, codeFence(codeOf(node), languageOf(node)))}\n\n`
  if (hasClass(node, 'code') && (name === 'figure' || name === 'div')) {
    return `\n\n${stash(ctx, codeFence(codeOf(node), languageOf(node)))}\n\n`
  }
  if (name === 'table') return `\n\n${table(node, ctx)}\n\n`
  if (name === 'ul' || name === 'ol') return `\n\n${list(node, ctx)}\n\n`
  if (hasClass(node, 'figure') || name === 'figure') {
    const alt = figureText(node, ctx).trim()
    return alt ? `\n\n${alt}\n\n` : ''
  }
  if (
    name === 'svg' ||
    name === 'canvas' ||
    name === 'iframe' ||
    name === 'video' ||
    name === 'audio' ||
    name === 'script' ||
    name === 'style' ||
    name === 'template' ||
    name === 'input'
  )
    return ''

  switch (name) {
    case 'br':
      // A backslash break survives the whitespace pass that follows.
      return '\\\n'
    case 'hr':
      return '\n\n---\n\n'
    case 'img':
      return image(node)
    case 'code':
      return codeSpan(textOf(node))
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const heading = serialize(node.children ?? [], ctx)
        .replace(/\s*\n\s*/g, ' ')
        .trim()
      return `\n\n${'#'.repeat(Number(name[1]))} ${heading}\n\n`
    }
    case 'blockquote': {
      const body = serialize(node.children ?? [], ctx)
        .replace(/^\s+|\s+$/g, '')
        .replace(/\n{3,}/g, '\n\n')
      const quoted = body
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n')
      return `\n\n${quoted}\n\n`
    }
    case 'strong':
    case 'b': {
      const inner = serialize(node.children ?? [], ctx)
      return inner.trim() ? `**${inner}**` : ''
    }
    case 'em':
    case 'i': {
      const inner = serialize(node.children ?? [], ctx)
      return inner.trim() ? `*${inner}*` : ''
    }
    case 'del':
    case 's':
    case 'strike': {
      const inner = serialize(node.children ?? [], ctx)
      return inner.trim() ? `~~${inner}~~` : ''
    }
    case 'a': {
      const href = attr(node, 'href')
      const label = serialize(node.children ?? [], ctx)
      return href ? `[${label.trim() || href}](${href})` : label
    }
    case 'sup':
      return `<sup>${serialize(node.children ?? [], ctx)}</sup>`
    case 'sub':
      return `<sub>${serialize(node.children ?? [], ctx)}</sub>`
    case 'li':
      return `\n\n${list({ type: 'element', tagName: 'ul', children: [node] }, ctx)}\n\n`
    default:
      break
  }

  const inner = serialize(node.children ?? [], ctx)
  if (BLOCKS.has(name)) return `\n\n${inner.replace(/^\s+|\s+$/g, '')}\n\n`
  return inner
}

function serialize(nodes: readonly HNode[], ctx: Walk): string {
  return nodes.map((node) => render(node, ctx)).join('')
}

/**
 * Cleanup after the walk: runs of blank lines collapse and every stashed code
 * block comes back byte for byte.
 */
function finish(markdown: string, ctx: Walk): string {
  const out = markdown
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '')
  return out.replace(/\u0000(\d+)\u0000/g, (_, index: string) => ctx.stash[Number(index)] ?? '')
}

/**
 * A hast tree as markdown. The entry point tests use: `fromHtml` produces the
 * tree, and nothing here needs a browser.
 */
export function markdownFromHtml(html: string): string {
  const tree = fromHtml(html) as unknown as HNode
  const body = find(tree, (node) => tagOf(node) === 'body')
  const ctx: Walk = { stash: [] }
  return finish(serialize(body?.children ?? tree.children ?? [], ctx), ctx)
}

/* -------------------------------------------------------------------------
   The DOM half: a live selection, its formulas, and the clipboard.
   ------------------------------------------------------------------------- */

/**
 * The node shape formula expansion needs. Duck-typed instead of
 * `instanceof Element` so the same walk serves a real `Range` and the fake
 * nodes of a test.
 */
export interface FormulaNode {
  nodeType: number
  parentElement?: FormulaNode | null
  closest?: (selector: string) => FormulaNode | null
}

/** The part of a `Range` the expansion uses. A real `Range` satisfies it. */
export interface ExpandableRange {
  startContainer: FormulaNode
  endContainer: FormulaNode
  setStartBefore(node: FormulaNode): void
  setEndAfter(node: FormulaNode): void
}

const elementOf = (node: FormulaNode): FormulaNode | null =>
  node.nodeType === 1 ? node : (node.parentElement ?? null)

/** The outermost wrapper of the formula a point sits in. */
export function formulaAround(node: FormulaNode): FormulaNode | null {
  const element = elementOf(node)
  const formula = element?.closest?.('.katex') ?? null
  if (!formula) return null
  return formula.closest?.('.katex-display') ?? formula
}

/** Expands a range that touches a formula so the whole formula is selected. */
export function expandToFormulas(range: ExpandableRange): void {
  const start = formulaAround(range.startContainer)
  if (start) range.setStartBefore(start)
  const end = formulaAround(range.endContainer)
  if (end) range.setEndAfter(end)
}

/** The table a point sits in: a partial table cannot be written as one. */
export function tableAround(node: FormulaNode): FormulaNode | null {
  const element = elementOf(node)
  return element?.closest?.('table') ?? null
}

/** The part of a `Range` the table expansion uses. A real `Range` satisfies it. */
export interface BlockRange extends ExpandableRange {
  commonAncestorContainer: FormulaNode
}

/**
 * Widens a selection inside a table to the whole table: GFM needs a header and
 * whole rows, so a cut row would come out as pipe soup.
 */
export function expandToTable(range: BlockRange): void {
  const table = tableAround(range.commonAncestorContainer)
  if (!table) return
  range.setStartBefore(table)
  range.setEndAfter(table)
}

/** The fenced block a point sits in, and the language it was written in. */
function codeAround(node: FormulaNode): { lang: string } | null {
  const element =
    node.nodeType === 1
      ? (node as unknown as Element)
      : (node.parentElement as unknown as Element | null)
  const block = element?.closest('figure.code') ?? element?.closest('pre') ?? null
  if (!block) return null
  const label = block.querySelector('.code-lang')?.textContent?.trim() ?? ''
  const className = block.querySelector('code')?.className ?? ''
  const named = /(?:^|\s)language-([\w+#.-]+)/.exec(className)?.[1] ?? ''
  // `text` is the absence of a language, as in the DOM serialiser.
  const lang = label && label !== 'text' ? label : named === 'text' ? '' : named
  return { lang }
}

/** The selected lines as a fence: part of a code block keeps exactly its text. */
function codeFromSelection(range: Range, code: { lang: string }): string {
  const text = range.toString().replace(/\n$/, '')
  return text.trim() ? codeFence(text, code.lang) : ''
}

/** The same fence as HTML, for a rich text editor. */
function codeHtml(text: string, lang: string): string {
  const pre = document.createElement('pre')
  const el = document.createElement('code')
  if (lang) el.className = `language-${lang}`
  el.textContent = text
  pre.append(el)
  return pre.outerHTML
}

function fragmentHtml(fragment: DocumentFragment): string {
  const holder = document.createElement('div')
  holder.append(fragment)
  return holder.innerHTML
}

/** A fragment of rendered DOM as markdown, with every touched formula kept whole. */
export function selectionMarkdown(range: Range): string {
  const copy = range.cloneRange()
  expandToFormulas(copy as unknown as ExpandableRange)
  const code = codeAround(copy.commonAncestorContainer as unknown as FormulaNode)
  if (code) return codeFromSelection(copy, code)
  expandToTable(copy as unknown as BlockRange)
  return markdownFromHtml(fragmentHtml(copy.cloneContents()))
}

/** The selection when it lies inside `root`; null when there is nothing to act on. */
export function selectionIn(root: Element): Range | null {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!root.contains(range.commonAncestorContainer)) return null
  return range
}

function annotationOfDom(element: Element): string {
  const annotation = element.querySelector('annotation[encoding="application/x-tex"]')
  const tex = annotation?.textContent?.trim() ?? ''
  if (tex) return tex
  // A formula whose wrapper carries its source keeps it even when the rendered
  // copy was cut before the annotation.
  return element.closest('[data-tex]')?.getAttribute('data-tex')?.trim() ?? ''
}

/** A clean HTML copy: TeX in place of KaTeX's two renderings, code as text. */
function cleanHtml(fragment: DocumentFragment): string {
  const holder = document.createElement('div')
  holder.append(fragment)
  // A display wrapper first, so the MathML and HTML copies inside a display
  // formula go away together; then whatever inline formulas are left.
  for (const display of Array.from(holder.querySelectorAll('.katex-display'))) {
    const tex = annotationOfDom(display)
    display.replaceWith(document.createTextNode(tex ? displayMath(tex) : ''))
  }
  for (const formula of Array.from(holder.querySelectorAll('.katex'))) {
    const tex = annotationOfDom(formula)
    formula.replaceWith(document.createTextNode(tex ? `$${tex}$` : ''))
  }
  // A fence's bar is an app control, not content; its highlighter markup is
  // thousands of spans around the same characters.
  for (const code of Array.from(holder.querySelectorAll('figure.code'))) {
    const lang = code.querySelector('.code-lang')?.textContent?.trim() ?? ''
    const body = code.querySelector('.code-body') ?? code.querySelector('pre')
    const text = body?.textContent?.replace(/\n$/, '') ?? ''
    const pre = document.createElement('pre')
    const el = document.createElement('code')
    if (lang) el.className = `language-${lang}`
    el.textContent = text
    pre.append(el)
    code.replaceWith(pre)
  }
  for (const control of Array.from(holder.querySelectorAll('button'))) control.remove()
  for (const element of Array.from(holder.querySelectorAll('*'))) {
    for (const attribute of Array.from(element.attributes)) {
      const keepLanguage =
        attribute.name === 'class' &&
        element.tagName === 'CODE' &&
        attribute.value.startsWith('language-')
      if (attribute.name.startsWith('data-')) element.removeAttribute(attribute.name)
      else if (attribute.name === 'class' && !keepLanguage) element.removeAttribute(attribute.name)
    }
  }
  return holder.innerHTML
}

/** What a copy event needs from the platform; React's event satisfies it. */
interface CopyEvent {
  clipboardData: Pick<DataTransfer, 'setData'> | null
  preventDefault(): void
}

/**
 * Writes a selection as markdown (and a clean HTML twin for rich editors).
 *
 * `markdown` lets a view that can map the selection back to the file's own text
 * prefer that exact slice; everything else is serialised from the DOM. Returns
 * false when there was nothing to write, so the default copy stays.
 */
export function copySelection(event: CopyEvent, root: Element, markdown?: string): boolean {
  const range = selectionIn(root)
  if (!range || !event.clipboardData) return false
  const copy = range.cloneRange()
  expandToFormulas(copy as unknown as ExpandableRange)
  // A selection inside one fenced block copies its own lines with the block's
  // language; an exact source slice is already the file's own text.
  const code = markdown?.trim()
    ? null
    : codeAround(copy.commonAncestorContainer as unknown as FormulaNode)
  if (code) {
    const text = codeFromSelection(copy, code)
    if (!text) return false
    event.clipboardData.setData('text/plain', text)
    event.clipboardData.setData('text/html', codeHtml(copy.toString().replace(/\n$/, ''), code.lang))
    event.preventDefault()
    return true
  }
  expandToTable(copy as unknown as BlockRange)
  const text = markdown?.trim() || markdownFromHtml(fragmentHtml(copy.cloneContents()))
  if (!text) return false
  event.clipboardData.setData('text/plain', text)
  event.clipboardData.setData('text/html', cleanHtml(copy.cloneContents()))
  event.preventDefault()
  return true
}
