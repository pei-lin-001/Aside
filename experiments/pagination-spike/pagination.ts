/**
 * Live pagination, as a view-only plugin (spike).
 *
 * The document stays one continuous ProseMirror document. This plugin measures
 * where the rendered lines run out of the page's *content height* and inserts
 * widget decorations there whose height is the page's bottom margin, the gap
 * between pages, and the next page's top margin. Everything else — the schema,
 * the transactions, the file — is untouched.
 *
 * The numbers are the paper's own (`src/renderer/src/writing/pageLayout.ts`
 * reaches the page as CSS custom properties), so a line breaks on screen where
 * it breaks on paper.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'

export const paginationKey = new PluginKey<PageState>('pagination')

/** Between two pages' printed edges. The spike's own number, not the exporter's. */
export const PAGE_GAP_PX = 36

export interface Geometry {
  paperWidth: number
  /** A4's height at the measured paper width. */
  pageHeight: number
  /** The printed margin, top and bottom (the page's own padding). */
  margin: number
  gap: number
  /** How much content one page holds. */
  contentHeight: number
  /** Bottom margin + gap + top margin: what a break widget occupies. */
  breakHeight: number
}

export interface PageState {
  breaks: number[]
  set: DecorationSet
  /** Wall time of the last measurement, and of the first one. */
  lastMs: number
  firstMs: number
  runs: number
}

interface BreakMeta {
  breaks: number[]
  set: DecorationSet
  lastMs: number
  firstMs: number
  runs: number
}

/**
 * Block types a break may land inside.
 *
 * A textblock is split at a line; a container (a list or a quote) is split by
 * putting the break in the nested paragraph the boundary falls in — the same
 * widget, one or two levels deeper, and the list's numbering survives because
 * the item that is split keeps its own number.
 *
 * Tables are not here: a break between two rows needs the row's own geometry
 * and a repeated header, which this spike does not do (see README).
 */
const SPLITTABLE = new Set([
  'paragraph',
  'heading',
  'code_block',
  'list_item',
  'bullet_list',
  'ordered_list',
  'blockquote'
])

export function geometryOf(view: EditorView): Geometry | null {
  const page = view.dom.closest('.we-page') as HTMLElement | null
  if (!page) return null
  const style = getComputedStyle(page)
  const paperWidth = page.getBoundingClientRect().width
  const ratio = Number(style.getPropertyValue('--sheet-ratio')) || 297 / 210
  const margin = parseFloat(style.paddingTop) || 0
  const bottom = parseFloat(style.paddingBottom) || margin
  const pageHeight = paperWidth * ratio
  return {
    paperWidth,
    pageHeight,
    margin,
    gap: PAGE_GAP_PX,
    contentHeight: Math.max(1, pageHeight - margin - bottom),
    breakHeight: margin + PAGE_GAP_PX + bottom
  }
}

interface Block {
  pos: number
  end: number
  node: PMNode
  /** Top and height in the *unwrapped* column: page breaks removed. */
  top: number
  height: number
  /** The document's top in viewport coordinates, so a caret can be placed. */
  origin: number
}

function layoutBlocks(view: EditorView): Block[] {
  const docTop = view.dom.getBoundingClientRect().top
  const blocks: Block[] = []
  view.state.doc.forEach((node, offset) => {
    const dom = view.nodeDOM(offset) as HTMLElement | null
    if (!dom || typeof dom.getBoundingClientRect !== 'function') return
    const rect = dom.getBoundingClientRect()
    blocks.push({
      pos: offset,
      end: offset + node.nodeSize,
      node,
      top: rect.top - docTop,
      height: rect.height,
      origin: docTop
    })
  })
  return blocks
}

/**
 * The document position where the line that straddles `boundary` begins.
 *
 * `boundary` is relative to the block's top. Returns null when the boundary is
 * at or above the block's own first line — the caller moves the whole block.
 */
function findBreak(view: EditorView, block: Block, boundary: number): number | null {
  const from = block.pos + 1
  const to = block.pos + block.node.nodeSize - 1
  if (to <= from) return null
  // `block.top` is in the column's own coordinates; the caret comes back in
  // the viewport's, so the document's own top goes back in.
  const topAt = (pos: number): number => view.coordsAtPos(pos).top - block.origin - block.top
  // The first caret position whose line starts at or below the boundary: the
  // first line that belongs on the next page.
  let lo = from
  let hi = to
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (topAt(mid) + 0.5 < boundary) lo = mid + 1
    else hi = mid
  }
  const lineTop = topAt(lo)
  // Then walk back to that line's first position, or the break lands mid-line.
  let start = from
  let end = lo
  while (start < end) {
    const mid = (start + end) >> 1
    if (topAt(mid) + 0.5 < lineTop) start = mid + 1
    else end = mid
  }
  return start > from ? start : null
}

export function computeBreaks(view: EditorView, blocks: Block[], g: Geometry, trace?: unknown[]): number[] {
  const breaks: number[] = []
  let pageTop = blocks.length ? blocks[0].top : 0
  const pageBottom = (): number => pageTop + g.contentHeight
  for (const block of blocks) {
    if (block.top + block.height <= pageBottom() + 0.5) continue
    const splittable = SPLITTABLE.has(block.node.type.name)
    for (let guard = 0; guard < 64; guard += 1) {
      if (block.top + block.height <= pageBottom() + 0.5) break
      const boundary = pageBottom()
      const pos = splittable ? findBreak(view, block, boundary - block.top) : null
      trace?.push({
        type: block.node.type.name,
        top: Math.round(block.top),
        height: Math.round(block.height),
        pageTop: Math.round(pageTop),
        splittable,
        boundary: Math.round(boundary),
        contentHeight: Math.round(g.contentHeight),
        loop: guard,
        pos
      })
      if (pos === null) {
        if (block.top > pageTop + 0.5) {
          // A block that does not fit moves to the next page whole.
          breaks.push(block.pos)
          pageTop = block.top
          continue
        }
        // Taller than a page and cannot be split: it has to overflow.
        pageTop = block.top + Math.ceil(block.height / g.contentHeight) * g.contentHeight
        break
      }
      breaks.push(pos)
      pageTop = boundary
    }
  }
  // Sorted, unique: two rules must never stack two widgets on one position.
  return [...new Set(breaks)].sort((a, b) => a - b)
}

export function breakSet(doc: PMNode, breaks: number[], g: Geometry): DecorationSet {
  if (!breaks.length) return DecorationSet.empty
  return DecorationSet.empty.add(
    doc,
    breaks.map((pos) =>
      Decoration.widget(pos, () => breakElement(g), {
        side: -1,
        key: `page-break-${pos}`,
        // Widgets are page furniture: the caret and the selection step over
        // them, and a press never lands on one.
        ignoreSelection: true
      })
    )
  )
}

function breakElement(g: Geometry): HTMLElement {
  const element = document.createElement('div')
  element.className = 'pg-break'
  element.setAttribute('aria-hidden', 'true')
  element.setAttribute('contenteditable', 'false')
  element.style.height = `${g.breakHeight}px`
  // Transparent over the page's own paper, the gap painted as the app's
  // background: two sheets on one continuous white box.
  element.style.background =
    `linear-gradient(to bottom, transparent 0 ${g.margin}px, var(--paper) ${g.margin}px ` +
    `${g.margin + g.gap}px, transparent ${g.margin + g.gap}px)`
  return element
}

export interface SpikeStats {
  pages: number
  breaks: number[]
  runs: number
  lastMs: number
  firstMs: number
  measures: number[]
}

/** Per-run timings, read by the harness. */
export const spikeTimes: number[] = []

/** Where each pass spent its time: clearing the widgets, laying out, deciding, applying. */
export const breakdown: Array<{
  clear: number
  layout: number
  decide: number
  apply: number
  total: number
  blocks: number
  breaks: number
}> = []

let lastSignature = ''

function signatureOf(g: Geometry | null): string {
  if (!g) return ''
  return `${g.paperWidth.toFixed(2)}|${g.contentHeight.toFixed(2)}|${g.margin.toFixed(2)}`
}

/**
 * One pagination pass: clear the old breaks, measure the unwrapped column,
 * decide the breaks, put them back.
 *
 * Measuring with the widgets gone costs one extra layout per pass, and buys the
 * thing the spike is about: the numbers a break is judged against are the same
 * numbers on every pass, so a break does not chase its own height around.
 */
export function paginate(view: EditorView, trace?: unknown[]): number {
  const started = performance.now()
  const g = geometryOf(view)
  if (!g) return 0
  const before = paginationKey.getState(view.state)
  const had = Boolean(before && before.breaks.length)
  let cleared = started
  if (had) {
    view.dispatch(view.state.tr.setMeta(paginationKey, { breaks: [], set: DecorationSet.empty } satisfies Partial<BreakMeta>))
    cleared = performance.now()
  }
  const blocks = layoutBlocks(view)
  const laid = performance.now()
  const breaks = computeBreaks(view, blocks, g, trace)
  const decided = performance.now()
  const same = had && before && before.breaks.join(',') === breaks.join(',')
  const ms = performance.now() - started
  lastSignature = signatureOf(g)
  // The clear above took the widgets off the page, so the set goes back even
  // when it is the set that was already there.
  if (!same || had) {
    view.dispatch(
      view.state.tr.setMeta(paginationKey, {
        breaks,
        set: breakSet(view.state.doc, breaks, g),
        lastMs: ms,
        firstMs: before?.firstMs || performance.now(),
        runs: (before?.runs ?? 0) + 1
      } satisfies Partial<BreakMeta>)
    )
    if (!same) spikeTimes.push(ms)
    breakdown.push({
      clear: cleared - started,
      layout: laid - cleared,
      decide: decided - laid,
      apply: performance.now() - decided,
      total: performance.now() - started,
      blocks: blocks.length,
      breaks: breaks.length
    })
  }
  return ms
}

/** The pagination plugin: decorations, and when to measure again. */
export function paginationPlugin(): Plugin<PageState> {
  return new Plugin<PageState>({
    key: paginationKey,
    state: {
      init: () => ({ breaks: [], set: DecorationSet.empty, lastMs: 0, firstMs: 0, runs: 0 }),
      apply: (tr, value) => {
        const meta = tr.getMeta(paginationKey) as Partial<BreakMeta> | undefined
        if (!meta) return value
        return {
          breaks: meta.breaks ?? value.breaks,
          set: meta.set ?? value.set,
          lastMs: meta.lastMs ?? value.lastMs,
          firstMs: meta.firstMs ?? value.firstMs,
          runs: meta.runs ?? value.runs
        }
      }
    },
    props: {
      decorations(state: EditorState) {
        return paginationKey.getState(state)?.set ?? null
      }
    },
    view(view) {
      let frame = 0
      const run = (): void => {
        frame = 0
        if (view.isDestroyed) return
        // An input method owns the layout until it is done with it.
        if (view.composing) return
        paginate(view)
      }
      const schedule = (): void => {
        if (!frame) frame = requestAnimationFrame(run)
      }
      schedule()
      const onCompositionEnd = (): void => schedule()
      const onResize = (): void => {
        if (signatureOf(geometryOf(view)) !== lastSignature) schedule()
      }
      document.addEventListener('compositionend', onCompositionEnd)
      window.addEventListener('resize', onResize)
      return {
        update(next, prev) {
          if (!next.state.doc.eq(prev.doc)) return schedule()
          if (signatureOf(geometryOf(next)) !== lastSignature) schedule()
        },
        destroy() {
          if (frame) cancelAnimationFrame(frame)
          document.removeEventListener('compositionend', onCompositionEnd)
          window.removeEventListener('resize', onResize)
        }
      }
    }
  })
}
