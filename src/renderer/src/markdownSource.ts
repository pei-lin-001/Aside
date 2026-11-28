/**
 * The two rehype passes that tie rendered markdown back to the file.
 *
 * A reader selects characters in the DOM; an aside stores offsets in the
 * document's own text. `sourceSpans` writes those offsets into the tree — every
 * element that has a source position carries `data-src="start:end"`, and a text
 * node whose slice of the source is character-for-character what is rendered
 * becomes a `span.src` with its own range. A node that cannot be mapped exactly
 * (inline code keeps its backticks in the source, a formula its `$…$`) is left
 * as it is: resolving a selection walks up to the nearest range, so it snaps to
 * the whole construct, which is the passage the reader pointed at.
 *
 * `asideMarks` then draws the asides back into that tree: a text span is cut
 * where a resolved range starts and ends and the covered pieces become
 * `mark.aside-mark`, while a construct that is one range (a formula, a fence, a
 * whole code block) cannot hold a `mark` and takes `data-aside` itself.
 */

import type { AsideRange } from './docSource.ts'
import { splitByRanges } from './docSource.ts'
import type { SourceEdits } from './mathRender.ts'

interface Position {
  start?: { offset?: number }
  end?: { offset?: number }
}

interface HNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HNode[]
  value?: string
  position?: Position
}

const isElement = (node: HNode) => node.type === 'element'
const tagOf = (node: HNode) => (node.tagName ?? '').toLowerCase()
const classesOf = (node: HNode): string[] => {
  const value = node.properties?.className
  return Array.isArray(value) ? (value as string[]) : []
}

function textOf(node: HNode): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

/** `[start, end)` of a node in the text it was parsed from, when it has one. */
function offsetsOf(node: HNode): { start: number; end: number } | undefined {
  const start = node.position?.start?.offset
  const end = node.position?.end?.offset
  if (typeof start !== 'number' || typeof end !== 'number') return undefined
  return { start, end }
}

/** The range written on a node by `sourceSpans`, read back. */
const sourceRangeOf = (node: HNode): { start: number; end: number } | undefined => {
  const value = node.properties?.dataSrc ?? node.properties?.['data-src']
  if (typeof value !== 'string') return undefined
  const [start, end] = value.split(':').map(Number)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return undefined
  return { start, end }
}

/** A figure fence or a whole code block: one pass-through region, never a span. */
const isFigure = (node: HNode) => tagOf(node) === 'div' && classesOf(node).includes('figure')
/** Subtrees whose positions count from somewhere else, or whose shape `Markdown.tsx` depends on. */
const isOpaque = (node: HNode) => ['pre', 'code', 'math-node'].includes(tagOf(node)) || isFigure(node)

export interface SpanOptions {
  /** The markdown text that was parsed — i.e. `normalizeMathMapped(source).text`. */
  source: string
  /** That text's map back into the file; absent means the two are the same text. */
  edits?: SourceEdits
}

/**
 * Writes each construct's own offsets into the tree.
 *
 * The source is the normalised markdown, so every offset is translated through
 * `edits` before it is written: a `\[x\]` formula was rewritten to `$$` before
 * parsing, and the range the DOM gets must point at `\[` in the file.
 */
export function sourceSpans(options: SpanOptions) {
  const { source } = options
  const toSource = options.edits?.toSource ?? ((offset: number) => offset)

  const mapped = (start: number, end: number) => {
    const from = toSource(start, 'start')
    const to = toSource(end, 'end')
    return { start: from, end: to }
  }

  const mark = (node: HNode, range: { start: number; end: number } | undefined) => {
    if (!range || range.end <= range.start) return
    node.properties = { ...node.properties, dataSrc: `${range.start}:${range.end}` }
  }

  /** A text node is its own range only where the source slice is exactly the value. */
  const wrap = (node: HNode): HNode => {
    const offsets = offsetsOf(node)
    const value = node.value ?? ''
    if (!offsets || value === '' || source.slice(offsets.start, offsets.end) !== value) return node
    const range = mapped(offsets.start, offsets.end)
    if (range.end <= range.start) return node
    return {
      type: 'element',
      tagName: 'span',
      properties: { className: ['src'], dataSrc: `${range.start}:${range.end}` },
      children: [node]
    }
  }

  /**
   * A fenced block's own position covers the ``` lines too; the range that can
   * be marked and quoted is the body between them, which is exactly the text
   * `CodeBlock` renders. When the two do not line up (an unclosed fence at the
   * end of a file), the element keeps its position: a range that is too wide is
   * still the right block.
   */
  const fenceBody = (pre: HNode): void => {
    const code = (pre.children ?? []).find((child) => isElement(child) && tagOf(child) === 'code')
    if (!code) return
    const offsets = offsetsOf(pre) ?? offsetsOf(code)
    if (offsets) {
      const line = source.indexOf('\n', offsets.start)
      const bodyStart = line < 0 ? offsets.start : line + 1
      const body = textOf(code)
      if (source.slice(bodyStart, bodyStart + body.length) === body) {
        mark(code, mapped(bodyStart, bodyStart + body.length))
        return
      }
    }
    mark(code, offsets ? mapped(offsets.start, offsets.end) : undefined)
  }

  const visit = (parent: HNode) => {
    const children = parent.children
    if (!children?.length) return
    const out: HNode[] = []
    for (const node of children) {
      if (node.type === 'text') {
        out.push(wrap(node))
        continue
      }
      if (!isElement(node)) {
        out.push(node)
        continue
      }
      const offsets = offsetsOf(node)
      mark(node, offsets ? mapped(offsets.start, offsets.end) : undefined)
      if (tagOf(node) === 'pre') fenceBody(node)
      if (!isOpaque(node)) visit(node)
      out.push(node)
    }
    parent.children = out
  }

  return (tree: HNode): void => {
    visit(tree)
  }
}

export interface AsideMarksOptions {
  /** Merged ranges from `mergeRanges(docMarkers(...))`. */
  ranges: readonly AsideRange[]
}

/** `data-aside` for a construct covered by one or more merged ranges. */
function asideIds(ranges: readonly AsideRange[]): string {
  const ids: string[] = []
  for (const range of ranges) {
    for (const id of range.threadIds) if (!ids.includes(id)) ids.push(id)
  }
  // The newest aside is what a click opens; the reader's marks carry it last.
  const newest = ranges[ranges.length - 1]?.newest
  if (newest && ids[ids.length - 1] !== newest) {
    const at = ids.indexOf(newest)
    if (at >= 0) ids.splice(at, 1)
    ids.push(newest)
  }
  return ids.join(' ')
}

/**
 * Draws the asides into the marked-up document.
 *
 * Runs after `sourceSpans`, so it can see the ranges it wrote. It never wraps a
 * construct that is one range in a `mark` (`mark` around a `pre` is not valid
 * markup and around a formula would cover KaTeX's own boxes); those take
 * `data-aside` on themselves and the same wash is painted from CSS.
 */
export function asideMarks(options: AsideMarksOptions) {
  const ranges = [...options.ranges].filter((range) => range.end > range.start).sort((a, b) => a.start - b.start)

  const covered = (range: { start: number; end: number }): AsideRange[] =>
    ranges.filter((aside) => aside.start < range.end && aside.end > range.start)

  const markText = (node: HNode, range: { start: number; end: number }): HNode[] => {
    const text = node.value ?? ''
    if (text === '') return [node]
    return splitByRanges(text, range.start, ranges).map((piece) =>
      piece.range
        ? {
            type: 'element',
            tagName: 'mark',
            properties: { className: ['aside-mark'], dataAside: asideIds([piece.range]) },
            children: [{ type: 'text', value: piece.text }]
          }
        : { type: 'text', value: piece.text }
    )
  }

  const visit = (parent: HNode) => {
    const children = parent.children
    if (!children?.length) return
    const out: HNode[] = []
    for (const node of children) {
      if (!isElement(node)) {
        out.push(node)
        continue
      }
      const range = sourceRangeOf(node)
      if (!range) {
        visit(node)
        out.push(node)
        continue
      }
      if (isOpaque(node)) {
        const hits = covered(range)
        if (hits.length) node.properties = { ...node.properties, dataAside: asideIds(hits) }
        out.push(node)
        continue
      }
      // A wrapped text node holds exactly one string; cut it where the ranges fall.
      const only = node.children?.length === 1 ? node.children[0] : undefined
      if (classesOf(node).includes('src') && only?.type === 'text') {
        node.children = markText(only, range)
        out.push(node)
        continue
      }
      visit(node)
      out.push(node)
    }
    parent.children = out
  }

  return (tree: HNode): void => {
    visit(tree)
  }
}
