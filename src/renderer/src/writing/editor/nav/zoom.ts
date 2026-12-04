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
  return Math.min(1, available / columnWidth)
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
    const inset = Math.max(0, scrollBox.right - paperBox.right)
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
    return zoom
  }

  const engine: Engine = {
    apply: (anchor) => paint(anchor),
    refresh: () => paint(null)
  }
  channel.engine = engine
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

  return () => {
    scroller.removeEventListener('wheel', onWheel)
    window.removeEventListener('keydown', onKey)
    sheetObserver.disconnect()
    scrollerObserver.disconnect()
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
    pageHost()?.style.removeProperty('--we-paper-inset')
    if (wrapper.parentElement) wrapper.replaceWith(sheet)
  }
}
