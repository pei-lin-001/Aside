/**
 * Zoom for the manuscript sheet: one manuscript's scale, shared by the page
 * head, the toolbar and the editor.
 *
 * The stops, the pinch factor and the anchor arithmetic are the file reader's
 * (`../../../zoom.ts`) — ⌘= / ⌘- / ⌘0 and the trackpad step through the same
 * numbers as a PDF. What is different is the thing being scaled: the file
 * reader paints a page per bitmap and derives every size from the zoom, while a
 * manuscript is one live ProseMirror view. Re-laying it out at every zoom would
 * re-wrap the text and move every page break, and a caret, a drag and a table
 * grip would all land on words the reader did not point at. So the page is
 * *painted* larger and its layout is left alone: `transform: scale()` on the
 * sheet, with a wrapper whose box is the scaled size, so the scroller still
 * knows how tall the page is and can reach the part that overflows sideways.
 *
 * The paper is A4 at every window width (`editor.css`; the pagination group
 * pinned it, and the exporters print the same page), so a pane narrower than
 * 210mm cannot show it whole at 100%. That is what the default state is for:
 * `auto` fits the paper to the pane, and only a scale the reader chose by hand
 * (⌘=, ⌘-, the head's +/−, a pinch) stops following the pane. ⌘0 goes back to
 * `auto`, the way the file reader's ⌘0 is fit rather than 100%.
 *
 * Fitting the paper is not only the paper: the page head, the toolbar and the
 * selection band are the same column, so the three of them have to be as wide as
 * the painted paper and start on the same glyph. They are drawn by three
 * different stylesheets and two different components, so the numbers travel as
 * custom properties instead of each one re-deriving them: `--we-zoom` (the
 * painted scale), `--we-paper` (the paper's painted width, in client px) and
 * `--we-pad` (its painted inner margin). The editor root carries them for the
 * toolbar; the view puts the same three on the head and the band
 * (`ManuscriptView.tsx`), from the state this channel publishes.
 *
 * `data-zoom` on the editor root carries the painted factor to the groups whose
 * own gesture arithmetic is in client pixels (the image group's resize handles).
 */
import type { EditorView } from 'prosemirror-view'

import { MIN_FIT_ZOOM, SHEET } from '../../pageLayout.ts'
import { anchorScroll, clampZoom, pinchZoom, zoomIn, zoomOut, type ZoomPoint } from '../../../zoom.ts'

/** The key one manuscript's zoom is remembered under, beside its file's. */
export function manuscriptZoomKey(ref: { projectId: string; folder: string }): string {
  return `manuscript:${ref.projectId}:${ref.folder}`
}

/**
 * What the page head prints and what the three bands are sized to: the scale
 * painted now, whether the reader chose it, and the paper's painted geometry.
 */
export interface ManuscriptZoomState {
  /** The scale painted: the reader's number, or what `auto` fits. */
  value: number
  /** `auto`: the page follows the pane and the reader has not chosen a scale. */
  auto: boolean
  /** The paper's painted width in client px; 0 until a sheet has measured it. */
  paper: number
  /** The paper's painted inner margin in client px, where its prose starts. */
  pad: number
  /** The room beside the painted paper on each side, in px, from the pane's edge. */
  desk: number
}

/**
 * The reader's zoom for one manuscript.
 *
 * The head owns the buttons and the percentage; the editor owns the sheet. Both
 * ask this same object, which is why they can never disagree: one preference,
 * one set of listeners, one engine applying it.
 */
export interface ManuscriptZoom extends ManuscriptZoomState {
  readonly key: string
  /** Called with the new state whenever it changes; returns the unsubscribe. */
  subscribe(listener: (state: ManuscriptZoomState) => void): () => void
  /** Commits a number (a pinch's continuous factor included); `anchor` is the eye. */
  set(value: number, anchor?: ZoomPoint | null): void
  step(direction: 1 | -1): void
  /** Fits the page to the pane again — `auto`, the state a manuscript opens in. */
  fit(): void
}

/**
 * Who places the page's bands, asked by the comparison's own repaint.
 *
 * The comparison paints from this module too, but the bands belong to the
 * editor's engine (`bands()` knows the head, the toolbar and the comparison bar).
 * When the comparison has just changed the paper's size, the bands have to be
 * placed *after* that paint, not before it — otherwise they are cut to the rect
 * the paper had a scale ago.
 */
let rebandAfterPaint: (() => void) | null = null

/** `auto`, or a scale the reader set. */
type Preference = 'auto' | number

/**
 * The scale that shows the whole column in `available` client px.
 *
 * `available` is the pane less its own padding, and `columnWidth` is the sheet's
 * layout width — the A4 paper plus the desk on each side of it. The desk is
 * scaled with the paper, so the fit is one division: the whole column, edges
 * included, lands on the pane's content box and nothing overflows. Never above
 * 1: a pane wider than the paper shows the page at its printed size and the
 * desk grows, the way a PDF page does not enlarge to fill the window either.
 *
 * Pure, so the fit can be walked without a DOM; the e2e measures the paper the
 * browser actually painted against the pane it was painted in.
 */
export function fitZoom(available: number, columnWidth: number): number {
  if (!(available > 0) || !(columnWidth > 0)) return 1
  return Math.min(1, Math.max(MIN_FIT_ZOOM, available / columnWidth))
}

/** One editor's sheet, once it exists. */
interface Engine {
  /** Paints the channel's preference and answers the scale it painted. */
  apply(anchor: ZoomPoint | null): number
  /** Repaints after the pane changed; `auto` follows it, a chosen number does not. */
  refresh(): number
}

interface Channel {
  key: string
  /** What the reader asked for; `auto` until they ask for a number. */
  pref: Preference
  /** The scale actually painted, in `auto` as well. */
  value: number
  /** The paper's painted width and inner margin, and the desk beside it. */
  paper: number
  pad: number
  desk: number
  listeners: Set<(state: ManuscriptZoomState) => void>
  /** The sheet applying the value, once the editor has one. */
  engine: Engine | null
}

/**
 * How each manuscript was left, for the life of the window.
 *
 * A manuscript's editor is built and torn down more than once (a version is
 * restored, the page is closed and opened again); the memory outlives both the
 * editor and the channel, so the next editor opens at the same scale. `auto` is
 * the default rather than a stored value: a manuscript the reader never zoomed
 * follows the pane, which is how it opened the first time.
 */
const preferences = new Map<string, Preference>()

/**
 * One channel per manuscript for the life of the window.
 *
 * The head subscribes to it before the editor is built and keeps its percentage
 * across the editor being replaced; the next editor asks the same channel for
 * the value to paint.
 */
const channels = new Map<string, Channel>()

function stateOf(channel: Channel): ManuscriptZoomState {
  return {
    value: channel.value,
    auto: channel.pref === 'auto',
    paper: channel.paper,
    pad: channel.pad,
    desk: channel.desk
  }
}

/** Whether two states would paint differently. */
function same(a: ManuscriptZoomState, b: ManuscriptZoomState): boolean {
  return (
    a.value === b.value &&
    a.auto === b.auto &&
    a.paper === b.paper &&
    a.pad === b.pad &&
    a.desk === b.desk
  )
}

function channelOf(key: string): Channel {
  let channel = channels.get(key)
  if (!channel) {
    const pref = preferences.get(key) ?? 'auto'
    channel = {
      key,
      pref,
      // Until a sheet measures the pane there is nothing to fit: 100% is the
      // scale the head prints for one frame, and the editor corrects it.
      value: typeof pref === 'number' ? pref : 1,
      paper: 0,
      pad: 0,
      desk: 0,
      listeners: new Set(),
      engine: null
    }
    channels.set(key, channel)
  }
  return channel
}

function notify(channel: Channel): void {
  const state = stateOf(channel)
  for (const listener of channel.listeners) listener(state)
}

/**
 * Commits a preference: remembers it, paints it, and tells the head what was
 * painted. The painted value comes back from the engine, because `auto` cannot
 * be known without the pane.
 */
function commit(channel: Channel, pref: Preference, anchor: ZoomPoint | null = null): void {
  const before = stateOf(channel)
  channel.pref = pref === 'auto' ? 'auto' : clampZoom(pref)
  if (channel.pref === 'auto') preferences.delete(channel.key)
  else preferences.set(channel.key, channel.pref)
  // With no sheet there is nothing to fit, and a fitted percentage without a
  // measurement would be a lie: the printed size is what the head prints until
  // the editor measures the pane, which it then republishes.
  channel.value = channel.engine
    ? channel.engine.apply(anchor)
    : typeof channel.pref === 'number'
      ? channel.pref
      : 1
  const after = stateOf(channel)
  if (!same(after, before)) notify(channel)
}

/** The pane changed: `auto` follows it, and the head's percentage follows that. */
function refresh(channel: Channel): void {
  if (!channel.engine) return
  const before = stateOf(channel)
  channel.value = channel.engine.refresh()
  const after = stateOf(channel)
  if (!same(after, before)) notify(channel)
}

export function manuscriptZoom(key: string): ManuscriptZoom {
  const channel = channelOf(key)
  return {
    key,
    get value() {
      return channel.value
    },
    get auto() {
      return channel.pref === 'auto'
    },
    get paper() {
      return channel.paper
    },
    get pad() {
      return channel.pad
    },
    get desk() {
      return channel.desk
    },
    subscribe(listener) {
      channel.listeners.add(listener)
      return () => {
        channel.listeners.delete(listener)
      }
    },
    set(value, anchor) {
      // A pinch is a number the reader drew: the pressure of the hand, not the
      // pane's width. The anchor is passed through, so the point under the
      // fingers stays under them — including on the first pinch out of `auto`.
      commit(channel, value, anchor ?? null)
    },
    step(direction) {
      // From `auto`, the next stop is counted from what is on screen: the paper
      // is at 68% and ⌘= goes to 80%, not to 125%.
      commit(channel, direction > 0 ? zoomIn(channel.value) : zoomOut(channel.value))
    },
    fit() {
      commit(channel, 'auto')
    }
  }
}

/** Only tests need this: a window whose editors are all gone. */
export function resetManuscriptZoom(): void {
  channels.clear()
}

/** Only tests need this: a window that has never zoomed a manuscript. */
export function resetManuscriptZoomMemory(): void {
  channels.clear()
  preferences.clear()
}

/**
 * Wires the open editor's sheet to the channel: the transform, the wheel, the
 * keys, the pane's width and the scroller's bookkeeping. Returns the teardown.
 */
/**
 * The same page, read as a comparison.
 *
 * 历史比较 is another reading of one manuscript (`docs/design.md`「文稿页」): the
 * same A4 at the same scale, so the two views are one page with one bookmark
 * rather than two documents that happen to look alike. The comparison therefore
 * paints its sheet exactly as the editor does — a wrapper whose box is the scaled
 * size, `transform: scale()` on the sheet — from the *same* channel, which is why
 * ⌘= / ⌘- / ⌘0 and the head's −/+ move both (the editor's engine is still attached
 * underneath; it paints a hidden page, which costs nothing and keeps the two in
 * step for the moment the reader returns).
 *
 * The channel decides the scale; this only knows how to paint one. The editor
 * publishes `paper`/`pad`/`desk` for the head and the bands, and the comparison
 * does not: those numbers belong to the sheet the reader is reading, and while
 * comparing it is this one — `bands()` in the editor's engine measures this
 * paper's own rect from the DOM rather than trusting a published length.
 */
/** The A4 mismatch has been reported; one warn per window is enough. */
let compareWidthWarned = false

export function attachCompareSheet(input: {
  key: string
  scroller: HTMLElement
  sheet: HTMLElement
}): () => void {
  const { scroller, sheet } = input
  const channel = channelOf(input.key)
  const wrapper = document.createElement('div')
  wrapper.className = 'we-zoom'
  sheet.parentElement?.insertBefore(wrapper, sheet)
  wrapper.append(sheet)
  sheet.style.transformOrigin = '0 0'

  function paint(): void {
    const page = sheet.querySelector<HTMLElement>('.we-page') ?? sheet
    const paper = page.offsetWidth
    // The comparison is the same A4 as the editor; if a stylesheet ever gives it
    // another width, the two views stop being one page. Said once, not once a
    // frame: a wrong constant is a fact to print, not a reason to spam.
    const a4 = (SHEET.widthMm / 25.4) * 96
    if (!compareWidthWarned && paper > 0 && Math.abs(paper - a4) > 1) {
      compareWidthWarned = true
      console.warn(`比较页的纸宽 ${paper}px 与 A4 版式宽 ${a4.toFixed(1)}px 不一致（pageLayout.ts）`)
    }
    const sheetStyle = getComputedStyle(sheet)
    const seam = (parseFloat(sheetStyle.paddingLeft) || 0) + (parseFloat(sheetStyle.paddingRight) || 0)
    const scrollStyle = getComputedStyle(scroller)
    const inset = (parseFloat(scrollStyle.paddingLeft) || 0) + (parseFloat(scrollStyle.paddingRight) || 0)
    const available = scroller.clientWidth - inset
    if (!(paper > 0) || !(available > 0)) return
    const column = paper + seam
    const zoom = channel.pref === 'auto' ? fitZoom(available, column) : clampZoom(channel.pref)
    sheet.style.width = `${column}px`
    wrapper.style.width = `${column * zoom}px`
    wrapper.style.height = `${sheet.offsetHeight * zoom}px`
    // At 100% there is no transform: the printed page is the printed page.
    sheet.style.transform = zoom === 1 ? '' : `scale(${zoom})`
    sheet.dataset.compareZoom = String(zoom)
    // The paper has just moved; the bands are cut to where it is now.
    rebandAfterPaint?.()
  }

  /**
   * The scale's own keys, while the comparison is the visible page.
   *
   * The editor's handler stands aside while a comparison covers it (「the keys
   * belong to what the reader can see, and that is not this sheet」), so the
   * surface the reader *is* looking at has to answer the same keys itself. Same
   * three, same channel: ⌘= / ⌘- step, ⌘0 back to the fit.
   */
  function onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing) return
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return
    if (sheet.offsetParent === null) return
    const target = event.target
    if (
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
    )
      return
    if (event.key === '=' || event.key === '+') {
      event.preventDefault()
      commit(channel, zoomIn(channel.value))
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault()
      commit(channel, zoomOut(channel.value))
    } else if (event.key === '0') {
      event.preventDefault()
      commit(channel, 'auto')
    }
  }
  window.addEventListener('keydown', onKey)

  const sheetObserver = new ResizeObserver(() => paint())
  sheetObserver.observe(sheet)
  const scrollerObserver = new ResizeObserver(() => paint())
  scrollerObserver.observe(scroller)
  // A listener on the channel the way the page head listens to it: the scale is
  // the reader's, and every surface showing that manuscript repaints on it.
  const onChange = (): void => paint()
  channel.listeners.add(onChange)
  const unsubscribe = (): void => {
    channel.listeners.delete(onChange)
  }
  paint()

  return () => {
    unsubscribe()
    window.removeEventListener('keydown', onKey)
    sheetObserver.disconnect()
    scrollerObserver.disconnect()
    sheet.style.width = ''
    sheet.style.transform = ''
    sheet.style.transformOrigin = ''
    delete sheet.dataset.compareZoom
    if (wrapper.parentElement) wrapper.replaceWith(sheet)
  }
}

export function attachManuscriptZoom(input: {
  key: string
  root: HTMLElement
  scroller: HTMLElement
  sheet: HTMLElement
  view: () => EditorView
}): () => void {
  const { root, scroller, sheet, view } = input
  const channel = channelOf(input.key)
  // The view is built after the groups, so the first apply — which happens
  // before this returns — must not ask for the caret.
  let building = true
  let applied = 1

  // The wrapper is the scaled sheet's box: the sheet's own layout size never
  // changes with zoom, so without it the scroller would keep the unscaled
  // height and the bottom of a zoomed-in page would be unreachable.
  const wrapper = document.createElement('div')
  wrapper.className = 'we-zoom'
  sheet.parentElement?.insertBefore(wrapper, sheet)
  wrapper.append(sheet)
  sheet.style.transformOrigin = '0 0'

  /** The numbers one paint needs, read from the boxes themselves. */
  /**
   * The page's own box, which is what the things beside the paper read.
   *
   * The note launcher and the word count's right end are siblings of the sheet,
   * not children of it, so the custom properties the sheet's root carries never
   * reach them. They are also not only the writing page's: the pen is the
   * notebook's, drawn on every page. So this writes the numbers on the one
   * box that belongs to this view (`.page` holding `.manuscript-mount`), and the
   * stylesheet only reads them under that page's own selector — every other page
   * keeps the placement it had.
   */
  function pageHost(): HTMLElement | null {
    const mount = root.parentElement
    const page = mount?.closest<HTMLElement>('.page') ?? null
    return page && page.contains(root) ? page : null
  }

  /** The head element that reads the zoom's numbers; `.manuscript-head` is it. */
  function headHost(): HTMLElement | null {
    return document.querySelector<HTMLElement>('.manuscript-head')
  }

  /** Paint's geometry onto the head: the scale, the paper, its margin, its desk. */
  function writeHead(zoom: number): void {
    const head = headHost()
    if (!head) return
    head.style.setProperty('--we-zoom', String(zoom))
    head.style.setProperty('--we-paper', `${channel.paper}px`)
    head.style.setProperty('--we-pad', `${channel.pad}px`)
    head.style.setProperty('--we-desk', `${channel.desk}px`)
  }

  /**
   * The room between the painted paper's right edge and the scroller's right
   * edge, in screen px, written where the two things beside the paper can read
   * it (`--we-paper-inset`).
   */
  function paperInset(): void {
    const host = pageHost()
    if (!host) return
    const scrollBox = scroller.getBoundingClientRect()
    const painted = sheet.getBoundingClientRect()
    const paperBox =
      sheet.querySelector<HTMLElement>('.we-page')?.getBoundingClientRect() ?? painted
    // A scale the reader chose leaves the pen on the pane's edge, in the desk
    // beside the paper; at the fit it ends on the paper's own edge. The paper
    // can be narrower than the pane at a chosen scale, so measuring the gap
    // would put the pen inside the desk instead of on its outer edge.
    const inset =
      root.dataset.zoomMode === 'number' ? 0 : Math.max(0, scrollBox.right - paperBox.right)
    host.style.setProperty('--we-paper-inset', `${inset}px`)
  }

  function measure(): {
    paper: number
    pad: number
    seam: number
    column: number
    available: number
  } | null {
    const page = sheet.querySelector<HTMLElement>('.we-page') ?? sheet
    const pageStyle = getComputedStyle(page)
    const paper = parseFloat(pageStyle.width) || 0
    // The paper's own inner margin: where its prose starts, which is where the
    // toolbar's first control and the head's first word start too.
    const pad = parseFloat(pageStyle.paddingLeft) || 0
    // The desk between the paper and the pane's edge: the sheet's own side
    // padding, which is what the paper is centred by.
    const sheetStyle = getComputedStyle(sheet)
    const seam = (parseFloat(sheetStyle.paddingLeft) || 0) + (parseFloat(sheetStyle.paddingRight) || 0)
    const style = getComputedStyle(scroller)
    const inset = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
    const available = scroller.clientWidth - inset
    if (!(paper > 0) || !(available > 0)) return null
    return { paper, pad, seam, column: paper + seam, available }
  }

  /**
   * The eye for a zoom the reader asked for with a key or a button: the caret's
   * line when it is on screen, else the top of the pane. An anchor from a pinch
   * wins over both.
   */
  function eyePoint(viewport: DOMRect): ZoomPoint {
    if (!building) {
      try {
        const state = view().state
        const caret = view().coordsAtPos(state.selection.head)
        if (
          caret.top >= viewport.top &&
          caret.bottom <= viewport.bottom &&
          caret.left >= viewport.left &&
          caret.left <= viewport.right
        )
          // The line's top, not its middle: the row the reader is writing on
          // stays on the same row, and the line grows downward from it.
          return { x: caret.left, y: caret.top }
      } catch {
        // No view yet, or a caret that has no box (a node selection): the pane's
        // own top is the next best thing to hold still.
      }
    }
    return {
      x: viewport.left + viewport.width / 2,
      y: viewport.top + Math.min(96, viewport.height / 3)
    }
  }

  /**
   * Paints the channel's preference and answers the scale painted.
   *
   * The sheet's layout width is the paper plus the desk beside it — the paper is
   * A4 whatever the pane is, so this number does not follow the window either.
   * That is what makes the painted page and the pane independent: only the scale
   * changes when the reader drags the column.
   */
  function paint(anchor: ZoomPoint | null): number {
    const sizes = measure()
    const zoom =
      channel.pref === 'auto'
        ? sizes
          ? fitZoom(sizes.available, sizes.column)
          : applied
        : clampZoom(channel.pref)

    const viewport = scroller.getBoundingClientRect()
    const before = sheet.getBoundingClientRect()
    const eye = anchor ?? eyePoint(viewport)
    // The eye in the sheet's own (unscaled) coordinates, read from the box the
    // browser has painted at the scale currently applied.
    const inside = {
      x: (eye.x - before.left) / applied,
      y: (eye.y - before.top) / applied
    }

    // The whole column, desk included: the fit puts this box exactly on the
    // pane's content box, and a scale the reader chose overflows it the same
    // way on both sides, so the paper's left edge stays reachable.
    const layoutWidth = sizes ? sizes.column : sheet.offsetWidth
    sheet.style.width = `${layoutWidth}px`
    const layoutHeight = sheet.offsetHeight
    if (layoutWidth > 0) {
      wrapper.style.width = `${layoutWidth * zoom}px`
      wrapper.style.height = `${layoutHeight * zoom}px`
    }
    // At 100% there is no transform at all: a `scale(1)` is still a paint layer,
    // and the page at the printed size should be the page the reader had before.
    sheet.style.transform = zoom === 1 ? '' : `scale(${zoom})`
    root.dataset.zoom = String(zoom)
    root.dataset.zoomMode = channel.pref === 'auto' ? 'auto' : 'number'
    // The three bands (head, toolbar, selection band) are the paper's width and
    // the prose's column; this is where those two numbers are decided.
    channel.paper = sizes ? sizes.paper * zoom : 0
    channel.pad = sizes ? sizes.pad * zoom : 0
    // The room beside the painted paper, in screen px, from the pane's own edge:
    // the page head gives up its pen strip to this, so the head row starts on the
    // paper whether the pane is wide (room to spare) or one the paper was fitted
    // to (no room to spare) — with a length rather than a percentage, because a
    // percentage in the head's padding resolves against the pane, not the head.
    channel.desk = Math.max(0, (scroller.clientWidth - channel.paper) / 2)
    root.style.setProperty('--we-zoom', String(zoom))
    root.style.setProperty('--we-paper', `${channel.paper}px`)
    root.style.setProperty('--we-pad', `${channel.pad}px`)
    root.style.setProperty('--we-desk', `${channel.desk}px`)
    // The head is a sibling of the editor, not a child, so nothing written on
    // `root` reaches it. These are *paint's* numbers and they are written here,
    // in the same paint, for the same reason the paper's transform is: a reader
    // who changes a column width sees the bands at the new edges immediately,
    // not one React commit later. (They used to arrive through `zoomStyle` in
    // `ManuscriptView`, which landed a frame after this function had already
    // placed the bands — and left the head row 7.8px off until the next paint.)
    writeHead(zoom)
    // The page's own box carries the same room, so the two things beside the
    // paper that are not the sheet's children — the note launcher and the word
    // count's right end — can end on the paper's right edge (`styles.css`).
    paperInset()

    // Where the sheet now is inside the scrollable content, and where the eye
    // has to be for the page to have the same point under it. `anchorScroll`
    // clamps to 0, so a page wider than the pane keeps its left edge reachable
    // and lets its width overflow to the right; a page narrower than the pane
    // stays where its own auto margins put it — centred.
    const painted = sheet.getBoundingClientRect()
    const scroll = anchorScroll({
      point: { x: eye.x - viewport.left, y: eye.y - viewport.top },
      origin: {
        x: painted.left - viewport.left + scroller.scrollLeft,
        y: painted.top - viewport.top + scroller.scrollTop
      },
      inside: { x: inside.x * zoom, y: inside.y * zoom }
    })
    // The page's own `scroll-behavior: smooth` is for the reader's scrolls and
    // for a jump to a passage. A zoom is a re-anchoring: the point under the eye
    // has to be there in this frame, or two steps in a row each compute from a
    // position the previous one was still gliding towards.
    const behavior = scroller.style.scrollBehavior
    scroller.style.scrollBehavior = 'auto'
    scroller.scrollLeft = scroll.x
    scroller.scrollTop = scroll.y
    scroller.style.scrollBehavior = behavior
    applied = zoom
    // The bands are the paper cut by the pane: one paint, one cut. The page's
    // head is React's (`zoomStyle` re-renders it with the new paper and desk), so
    // its padding arrives a commit later — one placed frame on top of that is
    // what keeps the head row on the same edge as the toolbar without waiting for
    // the reader to scroll.
    bands(true)
    followAnimations()
    return zoom
  }

  /**
   * The one box the page's three bands are cut to.
   *
   * 页眉行、工具条、底栏 (`docs/design.md`「文稿页：一张 A4 与三条带」) have three
   * different parents — the head (not scrolled, padding `--we-desk`), the
   * scroller (the bar, sticky) and the foot — so a `max-width: 100%` in each
   * measures three different things and they drift apart the moment a chosen
   * scale paints the paper wider than the pane. The box they share is the
   * intersection of the two boxes the reader can see at once: the paper's own
   * screen rect and the scroller's visible slice. It is written here, once, and
   * each band reads the two numbers together with its own parent's content edge.
   *
   * Screen px, not layout px: the bands hold interface controls, which do not
   * scale with the paper.
   */
  function bands(force: boolean): void {
    // A vertical scroll fires the same event and moves nothing sideways: the box
    // is decided by how far the paper has been scrolled *sideways*, and only a
    // paint (a new scale, a resize, a reflow) can change the rest. So the scroll
    // path asks one question — has `scrollLeft` moved — and a scroll straight
    // down ends here, before the first forced layout. A paint always places.
    // A vertical scroll fires the same event and changes none of this key — the
    // bands' own boxes, the paper's, the slice's — so a scroll straight down ends
    // here, before the first forced layout. The key holds the bands' boxes too
    // because a row can drift while the paper stands still (`bandKey`).
    if (!force) {
      const key = bandKey()
      if (key === lastBandKey) return
      lastBandKey = key
    }
    // Two papers, one reader: the editor's, or the comparison's when the editor
    // is `hidden` behind it. Whichever is on screen is the paper the bands cut
    // themselves to — the head row always, plus the toolbar while editing and the
    // comparison's own bar while comparing.
    const compare = document.querySelector<HTMLElement>('.history-compare')
    const editorPaper = sheet.querySelector<HTMLElement>('.we-page') ?? sheet
    const editorShown = editorPaper.offsetWidth > 0 && editorPaper.getClientRects().length > 0
    const comparePaper = compare?.querySelector<HTMLElement>('.we-page') ?? null
    const compareShown = Boolean(comparePaper && comparePaper.offsetWidth > 0 && comparePaper.getClientRects().length > 0)
    const bandMode = editorShown ? 'editor' : compareShown ? 'compare' : 'none'
    if (bandMode !== bandsFor) {
      bandsFor = bandMode
      lastBandKey = ''
      // The comparison scrolls its own page: listen once, and let the key above
      // decide whether a scroll frame has anything to do.
      const compareScroller = compare?.querySelector<HTMLElement>('.we-scroll') ?? null
      if (compareScroller && compareScroller !== compareListener) {
        compareListener?.removeEventListener('scroll', scheduleBands)
        compareScroller.addEventListener('scroll', scheduleBands, { passive: true })
        compareListener = compareScroller
      }
      // Place the paper that just appeared; the nested call finds the mode
      // already recorded and goes straight to the geometry.
      return bands(true)
    }
    if (bandMode === 'none') {
      releaseBands()
      bandsFor = ''
      return
    }
    const page = bandMode === 'editor' ? editorPaper : comparePaper!
    const scrollScroller = bandMode === 'editor' ? scroller : (compare!.querySelector<HTMLElement>('.we-scroll') ?? scroller)
    // 纸不在屏幕上 — the compare view `hidden`s the editor's mount point — has
    // nothing to follow: its rect is 0×0, and cutting the bands to that folds the
    // head row into a 24px stack of controls. The sheet's own layout is the answer
    // then (`docs/design.md`「文稿页」): the inline box goes back to the
    // stylesheets, and forgetting the scroll key is what makes the first
    // placement after the reader returns a forced one.
    if (page.offsetWidth === 0 || page.getClientRects().length === 0) {
      releaseBands()
      lastBandKey = ''
      return
    }
    const paper = page.getBoundingClientRect()
    const scrollRect = scrollScroller.getBoundingClientRect()
    // The scrollport's own edge, not the scroller's border box: `clientLeft` is
    // the border, and the visible slice starts inside it.
    const viewLeft = scrollRect.left + scrollScroller.clientLeft
    const viewRight = viewLeft + scrollScroller.clientWidth
    const left = Math.max(paper.left, viewLeft)
    const right = Math.min(paper.right, viewRight)
    const width = Math.max(0, right - left)
    const host = pageHost()
    host?.style.setProperty('--we-band-w', `${width}px`)
    // While comparing, the things beside the paper (the pen) end on *this* paper:
    // the editor's own inset belongs to a hidden page and would leave the pen out
    // past the comparison's right edge.
    // Measured against the box the pen is positioned in (`.page`, the whole
    // column), not against the comparison's scroller: the dock's `right` is
    // resolved from its containing block, and the comparison's scroller is
    // narrower than that block — the pen would sit one strip too far left.
    if (bandMode === 'compare' && host)
      host.style.setProperty('--we-paper-inset', `${Math.max(0, host.getBoundingClientRect().right - paper.right)}px`)

    /**
     * One band, moved onto that box.
     *
     * Measured and corrected, not derived from the parent's edges: the three
     * bands have three different containing blocks and three different paddings
     * between them and the window. One measurement of where a band actually
     * landed is the same question for all three; the later passes settle the
     * sub-pixel of a width that re-wrapped a group.
     */
    const cut = (element: HTMLElement | null): void => {
      if (!element) return
      // The bands' own stylesheets cap themselves to their column, which is the
      // very measurement that drifted; the shared box replaces it.
      element.style.maxWidth = 'none'
      element.style.marginRight = '0px'
      element.style.width = `${width}px`
      for (let pass = 0; pass < 3; pass += 1) {
        const delta = left - element.getBoundingClientRect().left
        if (Math.abs(delta) < 0.5) break
        const margin = parseFloat(getComputedStyle(element).marginLeft) || 0
        element.style.marginLeft = `${margin + delta}px`
      }
    }

    lastBandKey = force ? bandKey() : lastBandKey
    cut(document.querySelector<HTMLElement>('.manuscript-head-row'))
    if (bandMode === 'compare') cut(compare!.querySelector<HTMLElement>('.history-compare-bar'))
    else {
      cut(scroller.querySelector<HTMLElement>('.we-bar'))
      cut(document.querySelector<HTMLElement>('.we-actions'))
    }
  }

  /** Hands every band back to its stylesheet: no inline box, no inline shift. */
  function releaseBands(): void {
    for (const element of [
      document.querySelector<HTMLElement>('.manuscript-head-row'),
      scroller.querySelector<HTMLElement>('.we-bar'),
      document.querySelector<HTMLElement>('.we-actions'),
      document.querySelector<HTMLElement>('.history-compare-bar')
    ]) {
      if (!element) continue
      element.style.removeProperty('width')
      element.style.removeProperty('max-width')
      element.style.removeProperty('margin-left')
      element.style.removeProperty('margin-right')
    }
    pageHost()?.style.removeProperty('--we-band-w')
  }

  /** The geometry the bands were last placed against (`bandKey`). */
  let lastBandKey = ''
  /** Which paper the bands were cut to: the editor's, the comparison's, or none. */
  let bandsFor = ''
  /** The comparison's scroller, listened to once while it is the visible paper. */
  let compareListener: HTMLElement | null = null

  /**
   * Keep placing the bands while the browser is animating the pane.
   *
   * A column that hands its width to a neighbour over a transition moves the
   * paper every frame, and a placement is only true for the frame it measured.
   * `document.getAnimations()` is the browser's own list of what is still
   * moving: while it is non-empty the bands are placed each frame, and the loop
   * ends the moment it empties — the page's geometry, not a guess about timing.
   */
  let following = 0
  function followAnimations(): void {
    if (following) return
    following = 1
    const started = performance.now()
    /**
     * Whether this animation can move the paper or a band.
     *
     * `document.getAnimations()` lists every animation on the page, including the
     * spinners and skeletons that run forever; following those would measure the
     * layout on every frame for as long as the reader leaves them on screen. Only
     * a target on the way up from `.page` (a rail, a column, a pane — the boxes
     * whose width or position decides where the paper is) can move a band, and an
     * animation that never ends is not a layout transition at all.
     */
    const movesPaper = (animation: Animation): boolean => {
      const effect = animation.effect as KeyframeEffect | null
      const target = effect?.target ?? null
      if (!target) return false
      if (effect?.getComputedTiming().iterations === Infinity) return false
      for (let element: Element | null = target; element; element = element.parentElement) {
        if (element.classList.contains('page')) return true
      }
      return false
    }
    const step = (): void => {
      bands(true)
      const stillMoving = document
        .getAnimations()
        .some((animation) => animation.playState === 'running' && movesPaper(animation))
      // A cap as well as the list: an animation loop that keeps restarting itself
      // would otherwise keep this alive, and a second is already more than any
      // column transition takes.
      if (stillMoving && performance.now() - started < 1000) {
        requestAnimationFrame(step)
        return
      }
      following = 0
    }
    requestAnimationFrame(step)
  }

  /** The bands follow a sideways scroll inside one frame, not one event. */
  let bandFrame = 0

  /**
   * The geometry the bands were last placed against. Read by the scroll path,
   * which must do nothing when a scroll went straight down.
   */
  function bandKey(): string {
    const compare = document.querySelector<HTMLElement>('.history-compare')
    const editorPaper = sheet.querySelector<HTMLElement>('.we-page') ?? sheet
    const paper = editorPaper.offsetWidth > 0 ? editorPaper : (compare?.querySelector<HTMLElement>('.we-page') ?? null)
    if (!paper || paper.offsetWidth === 0) return 'none'
    const box = paper.getBoundingClientRect()
    const scrollerBox = (paper.closest('.we-scroll') ?? scroller).getBoundingClientRect()
    const round = (n: number): number => Math.round(n * 2) / 2
    // The bands themselves are in the key, not only the paper: the head row's own
    // start moves with its parent's padding (`--we-desk`, which React commits a
    // frame after the zoom state changes), and a row that drifted is a row that
    // has to be placed again even though the paper did not move at all.
    const placed: HTMLElement[] = []
    const headRow = document.querySelector<HTMLElement>('.manuscript-head-row')
    if (headRow) placed.push(headRow)
    const compareBar = document.querySelector<HTMLElement>('.history-compare-bar')
    if (compare && compareBar) placed.push(compareBar)
    const placedBoxes = placed.map((element) => {
      const rect = element.getBoundingClientRect()
      return `${round(rect.left)},${round(rect.right)}`
    })
    return [
      round(box.left),
      round(box.right),
      round(scrollerBox.left),
      round(scrollerBox.right),
      scroller.scrollLeft,
      ...placedBoxes
    ].join('|')
  }

  /** The bands follow a sideways scroll inside one frame, not one event. */
  function scheduleBands(): void {
    if (bandFrame) return
    bandFrame = requestAnimationFrame(() => {
      bandFrame = 0
      bands(false)
    })
  }

  const engine: Engine = {
    apply: (anchor) => paint(anchor),
    refresh: () => paint(null)
  }
  channel.engine = engine
  rebandAfterPaint = () => bands(true)
  channel.value = paint(null)
  notify(channel)
  building = false

  function onWheel(event: WheelEvent): void {
    // Chromium reports a trackpad pinch as a ctrl+wheel event; without this the
    // browser would zoom the whole window instead of the page.
    if (!event.ctrlKey || event.defaultPrevented) return
    event.preventDefault()
    // The pointer is the eye: the words under the fingers stay under them, and
    // a pinch is a number the reader chose, never `auto`.
    const before = stateOf(channel)
    const next = pinchZoom(channel.value, event.deltaY, event.deltaMode)
    channel.pref = next
    preferences.set(channel.key, next)
    channel.value = paint({ x: event.clientX, y: event.clientY })
    const after = stateOf(channel)
    if (!same(after, before)) notify(channel)
  }

  function onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing) return
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return
    // A comparison covers the page while the editor stays mounted underneath:
    // the keys belong to what the reader can see, and that is not this sheet.
    if (root.offsetParent === null) return
    const target = event.target
    // Unlike the file reader's hook, the page itself is contenteditable: the
    // reader zooms while the caret is in the prose, which is where they live.
    if (
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
    )
      return
    if (
      document.querySelector('.scrim-confirm, .thread-tree, .note-panel.is-open, [aria-modal="true"]')
    )
      return

    if (event.key === '=' || event.key === '+') {
      event.preventDefault()
      commit(channel, zoomIn(channel.value))
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault()
      commit(channel, zoomOut(channel.value))
    } else if (event.key === '0') {
      // The file reader's ⌘0 is fit; here fit is the pane's width, not 100%.
      event.preventDefault()
      commit(channel, 'auto')
    }
  }

  // The sheet's own height changes as the text flows and pagination draws its
  // tail; the scaled box follows it, or the page's end would be cut off.
  const sheetObserver = new ResizeObserver(() => {
    wrapper.style.height = `${sheet.offsetHeight * applied}px`
    // The sheet's box changes when the mount point goes from `hidden` to drawn
    // (the compare view handing the page back): a size, not a scroll, so the
    // bands are placed again without waiting for the reader to scroll. While the
    // page stays hidden this is a no-op inside `bands` itself.
    bands(true)
  })
  sheetObserver.observe(sheet)

  // A window resize, the rail folding, the right column moving: the pane the
  // paper is fitted to changed. `auto` recomputes; a number stays where the
  // reader put it. The observer fires on the scroller's own box, which the
  // wrapper's overflow never changes, so this cannot chase its own tail.
  const scrollerObserver = new ResizeObserver(() => refresh(channel))
  scrollerObserver.observe(scroller)

  scroller.addEventListener('wheel', onWheel, { passive: false })
  window.addEventListener('keydown', onKey)
  // The paper scrolls under the bands; the bands stay in the visible slice.
  scroller.addEventListener('scroll', scheduleBands, { passive: true })

  return () => {
    scroller.removeEventListener('wheel', onWheel)
    window.removeEventListener('keydown', onKey)
    scroller.removeEventListener('scroll', scheduleBands)
    sheetObserver.disconnect()
    scrollerObserver.disconnect()
    if (rebandAfterPaint) rebandAfterPaint = null
    if (channel.engine === engine) {
      channel.engine = null
      channel.paper = 0
      channel.pad = 0
      channel.desk = 0
      notify(channel)
    }
    sheet.style.width = ''
    sheet.style.transform = ''
    sheet.style.transformOrigin = ''
    delete root.dataset.zoom
    delete root.dataset.zoomMode
    root.style.removeProperty('--we-zoom')
    root.style.removeProperty('--we-paper')
    root.style.removeProperty('--we-pad')
    root.style.removeProperty('--we-desk')
    for (const name of ['--we-zoom', '--we-paper', '--we-pad', '--we-desk']) headHost()?.style.removeProperty(name)
    pageHost()?.style.removeProperty('--we-paper-inset')
    pageHost()?.style.removeProperty('--we-band-w')
    if (wrapper.parentElement) wrapper.replaceWith(sheet)
  }
}
