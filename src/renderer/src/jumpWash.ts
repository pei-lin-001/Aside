/**
 * The brief wash that says where a jump landed.
 *
 * Text files use the CSS Custom Highlight API, so the passage is painted without
 * touching the document: the ranges are built from the `data-src` spans that
 * already carry the file's offsets. The fade is an overlay of the range's client
 * rects, because highlight pseudo-elements are painted, not laid out, and the
 * overlay can also stand in for a window that has no highlight API.
 */

import { MOTION, prefersReducedMotion } from './motion.ts'

const HIGHLIGHT = 'jump-wash'
const OVERLAY = 'jump-wash-layer'
const RECT = 'jump-wash-rect'

export interface JumpTiming {
  /** Full strength before the fade starts. */
  hold: number
  /** The fade's length; zero when motion is reduced. */
  fade: number
  total: number
}

/**
 * Full for `--motion-wash-hold`, fading for `--motion-wash-fade`. Reduced
 * motion holds the same total with no fade: the passage simply stops being lit.
 */
export function jumpTiming(reduced: boolean): JumpTiming {
  const hold = MOTION.washHold * 1000
  const fade = MOTION.washFade * 1000
  return reduced
    ? { hold: hold + fade, fade: 0, total: hold + fade }
    : { hold, fade, total: hold + fade }
}

interface Active {
  overlay: HTMLElement | null
  highlight: boolean
  timers: number[]
  refresh: number | null
}

let active: Active | null = null

const highlightSupported = (): boolean =>
  typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function'

function setHighlight(ranges: Range[]): void {
  CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges))
}

function removeHighlight(): void {
  if (!highlightSupported()) return
  CSS.highlights.delete(HIGHLIGHT)
}

/** The offsets written on an element by `sourceSpans`, when they parse. */
function sourceSpan(element: HTMLElement): { start: number; end: number } | undefined {
  const [start, end] = (element.dataset.src ?? '').split(':').map(Number)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined
  return { start, end }
}

/** Ranges in a leaf element whose rendered text is exactly the source slice. */
function textRanges(
  element: HTMLElement,
  span: { start: number; end: number },
  start: number,
  end: number
): Range[] {
  const out: Range[] = []
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let seen = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue ?? ''
    const nodeStart = span.start + seen
    const nodeEnd = nodeStart + value.length
    seen += value.length
    if (end <= nodeStart || start >= nodeEnd) continue
    const from = Math.max(0, start - nodeStart)
    const to = Math.min(value.length, end - nodeStart)
    if (to <= from) continue
    const range = document.createRange()
    range.setStart(node, from)
    range.setEnd(node, to)
    out.push(range)
  }
  return out
}

/**
 * The DOM ranges covered by a passage's file offsets.
 *
 * `sourceSpans` gives every element that can be mapped exactly a `data-src`
 * slice; a leaf with that slice becomes one or more text ranges. A construct
 * whose rendered text is not its source (inline code keeps its backticks in the
 * file, a formula its dollars) takes its whole element, which is the passage
 * the reader pointed at.
 */
export function sourceRanges(root: ParentNode, start: number, end: number): Range[] {
  const out: Range[] = []
  for (const element of root.querySelectorAll<HTMLElement>('[data-src]')) {
    // A wrapper with mapped children is only a fallback; the leaves carry the
    // offsets that can be cut exactly.
    if (element.querySelector('[data-src]')) continue
    const span = sourceSpan(element)
    if (!span || end <= span.start || start >= span.end) continue
    const value = element.textContent ?? ''
    if (value.length === span.end - span.start) {
      const ranges = textRanges(element, span, start, end)
      if (ranges.length) {
        out.push(...ranges)
        continue
      }
    }
    const range = document.createRange()
    range.selectNodeContents(element)
    out.push(range)
  }
  return out
}

/** Put the middle of the passage at the middle of the pane. */
export function centreRanges(scroller: HTMLElement, ranges: readonly Range[]): void {
  const rects = ranges.flatMap((range) => Array.from(range.getClientRects()))
  if (!rects.length) return
  const top = Math.min(...rects.map((rect) => rect.top))
  const bottom = Math.max(...rects.map((rect) => rect.bottom))
  const view = scroller.getBoundingClientRect()
  const delta = (top + bottom) / 2 - (view.top + scroller.clientHeight / 2)
  scroller.scrollTop += delta
}

/** The overlay for the fade (or for a window without the highlight API). */
function paintOverlay(scroller: HTMLElement | null, ranges: readonly Range[]): HTMLElement | null {
  if (!scroller) return null
  const rects = ranges.flatMap((range) => Array.from(range.getClientRects()))
  if (!rects.length) return null
  const base = scroller.getBoundingClientRect()
  const layer = document.createElement('div')
  layer.className = OVERLAY
  layer.setAttribute('aria-hidden', 'true')
  for (const rect of rects) {
    if (rect.width <= 0 || rect.height <= 0) continue
    const piece = document.createElement('span')
    piece.className = RECT
    piece.style.left = `${rect.left - base.left + scroller.scrollLeft}px`
    piece.style.top = `${rect.top - base.top + scroller.scrollTop}px`
    piece.style.width = `${rect.width}px`
    piece.style.height = `${rect.height}px`
    layer.append(piece)
  }
  if (!layer.childElementCount) return null
  scroller.append(layer)
  return layer
}

function clear(): void {
  const state = active
  active = null
  if (state) {
    for (const timer of state.timers) window.clearTimeout(timer)
    if (state.refresh !== null) window.clearInterval(state.refresh)
    if (state.highlight) removeHighlight()
    state.overlay?.remove()
  }
  // A layer left by an interrupted frame is not this state's to keep.
  for (const layer of document.querySelectorAll(`.${OVERLAY}`)) layer.remove()
}

/** Cancel a wash that is still running; a new jump calls this through flash. */
export function clearJumpWash(): void {
  clear()
}

/**
 * Wash a passage in a text, markdown or code file and scroll it to the middle.
 *
 * The highlight is refreshed while it is at full strength: syntax colouring
 * arrives a moment after a big file opens and replaces the text nodes under the
 * range. The fade is painted from fresh rects at that moment, so scrolling
 * during the two seconds does not leave an overlay behind.
 */
export function flashSourceJump(
  root: ParentNode,
  start: number,
  end: number,
  scroller: HTMLElement | null
): void {
  clear()
  const ranges = sourceRanges(root, start, end)
  if (!ranges.length) return
  if (scroller) centreRanges(scroller, ranges)

  const reduced = prefersReducedMotion()
  const timing = jumpTiming(reduced)
  const supported = highlightSupported()
  const state: Active = { overlay: null, highlight: false, timers: [], refresh: null }
  active = state

  if (supported) {
    setHighlight(ranges)
    state.highlight = true
  } else {
    state.overlay = paintOverlay(scroller, ranges)
  }

  if (reduced) {
    state.timers.push(
      window.setTimeout(() => {
        if (active === state) clear()
      }, timing.total)
    )
    return
  }

  if (supported) {
    // Six or so refreshes over 1.2 s are cheap and keep the passage lit while
    // shiki or a figure finishes replacing its DOM.
    state.refresh = window.setInterval(() => {
      if (active !== state) return
      const fresh = sourceRanges(root, start, end)
      if (fresh.length) setHighlight(fresh)
    }, 200)
  }

  state.timers.push(
    window.setTimeout(() => {
      if (active !== state) return
      if (state.refresh !== null) {
        window.clearInterval(state.refresh)
        state.refresh = null
      }
      if (state.highlight) {
        removeHighlight()
        state.highlight = false
      }
      if (!state.overlay) state.overlay = paintOverlay(scroller, sourceRanges(root, start, end))
      const layer = state.overlay
      if (layer) requestAnimationFrame(() => layer.classList.add('is-fading'))
      state.timers.push(
        window.setTimeout(() => {
          if (active === state) clear()
        }, timing.fade)
      )
    }, timing.hold)
  )
}
