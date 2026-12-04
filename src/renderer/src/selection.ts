import {
  newPickGate,
  pickCollapsed,
  pickHidden,
  pickPressed,
  pickSchedule,
  pickShows,
  selectionUsable,
  type PickGate
} from './pickGate'
import { selectionMarkdown } from './selectionMarkdown'

/**
 * The reader's selection when it sits inside a message. Read on open: a click
 * that blurs the pane keeps the DOM selection, but a second click elsewhere
 * would not, so there is no later moment to look.
 */
export function selectedPassage(): string {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return ''
  const range = selection.getRangeAt(0)
  const container = range.commonAncestorContainer
  const element = container instanceof Element ? container : container.parentElement
  if (!element?.closest('.msg')) return ''
  return selectionMarkdown(range)
}

/** Where the 旁问/引用 chip sits, and the passage it would take. */
export interface PickedPassage {
  x: number
  y: number
  /**
   * The selection as it was at mouseup, cloned. A document turns its two ends
   * into file offsets right away and a message serialises it into markdown on
   * the click; the live DOM selection is gone by then.
   */
  range: Range
}

interface Watcher {
  /** A registered pane — a settled reply or a document body. */
  root: Element
  show: (picked: PickedPassage | null) => void
}

/**
 * One document listener set for every pane that can take a selection: settled
 * replies (whose chip opens an aside) and document bodies (whose chip quotes
 * the passage into the conversation's composer).
 *
 * Each reply used to add its own three (mouseup, keyup and a capture-phase
 * scroll): 900 handlers at 300 messages, all of them running on every click and
 * — because the thread writes `scrollTop` on each streamed frame — on every
 * frame too. Here the selection is resolved once to the pane it sits in, and
 * only that pane is told.
 *
 * The chip itself is a small state machine (`pickGate`) whose rules are tested:
 * a press retires any scheduled show, a press outside dismisses the selection it
 * happened on, and a scheduled show re-reads the live selection when it fires.
 * That is what makes the chip's life independent of whether a second press
 * happened to collapse the selection before its `mouseup` arrived.
 */
const watchers = new Map<Element, Watcher>()
/**
 * The pane whose chip this module believes is on screen.
 *
 * It is the licence for everything else here: `hide()` and `releasePick()` do
 * nothing while it is null, and `read()` keeps it in step with what it draws.
 *
 * Set:
 *
 * - by `read()`, right after it draws a chip for a pane — the release of a drag,
 *   a `selectionchange`, both coalesced into one frame;
 * - by `keepPick()`, when a layer puts its own chip back on screen without
 *   `read()` having drawn it.
 *
 * Cleared — after telling that pane to drop the chip — by:
 *
 * - `hide()`, which every dismissal goes through: a press outside the chip
 *   (`onPointerDown`), the selection collapsing (`onSelectionChange`), Esc
 *   (`onKeyDown`), a scroll (`onScroll`), the window losing focus (`onBlur`),
 *   the layer acting on the passage (`releasePick()`), and `read()` itself when
 *   another pane shows a chip;
 * - the pane unregistering: `watchSelection`'s unsubscribe, when it is the one
 *   showing.
 *
 * What it is not is proof that a chip is on screen: a layer can stop drawing
 * its chip without a hide — the manuscript draws its request row in the chips'
 * place, and the row taking the keyboard collapses the selection, so the chip
 * goes through `hide()` while the layer still holds the passage and brings the
 * chips back when the row closes. Without `keepPick()` this module would then
 * believe nothing was up, and the reader's next press would leave the chip
 * standing.
 */
let showing: Watcher | null = null
let gate: PickGate = newPickGate()
/** A show waiting for the next frame; a press before it fires retires it. */
let pending: number | null = null
/** A drag is still in progress: the chip waits for the release. */
let pressed = false
let listening = false

/**
 * Whether a press landed on the chip itself.
 *
 * The chip is one element and `PickChip` marks it with `data-chip`, so the rule
 * is the chip's shape rather than a list of its buttons: 分支 is one button and
 * 存入笔记, 改写 and 引用 are others, and every one of them has to leave the
 * selection alone — the click is about that selection.
 *
 * One question, asked by both listeners: the press and the release.
 */
function pressOnChip(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-chip]') !== null
}

function selectedRange(): Range | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  if (!selectionUsable({ isCollapsed: selection.isCollapsed, text: selection.toString() })) {
    return null
  }
  return selection.getRangeAt(0)
}

/**
 * An identity for one selection, so the one the reader dismissed can be told
 * apart from any other — including the same words selected at another place.
 */
function markOf(range: Range | null): string {
  if (!range) return ''
  const rect = range.getBoundingClientRect()
  const text = range.toString()
  return `${text.length}:${text.slice(0, 48)}@${Math.round(rect.left)},${Math.round(rect.top)}`
}

/**
 * The innermost registered pane the selection sits in: a reply, or a document's
 * body. One listener set serves both, so a document does not grow its own.
 */
function watcherAt(element: Element | null): Watcher | undefined {
  for (let node = element; node; node = node.parentElement) {
    const watcher = watchers.get(node)
    if (watcher) return watcher
  }
  return undefined
}

function paneOf(range: Range): Watcher | undefined {
  const container = range.commonAncestorContainer
  const element = container instanceof Element ? container : container.parentElement
  return watcherAt(element)
}

function hide(how: 'dismiss' | 'quiet' = 'quiet') {
  if (pending !== null) {
    cancelAnimationFrame(pending)
    pending = null
  }
  // Nothing on screen means nothing to dismiss: reading the selection to learn
  // which passage it stood on (`toString()`, a forced layout) would be paid on
  // every press on a page with no chip up.
  if (!showing) return
  if (how === 'dismiss') gate = pickHidden(gate, markOf(selectedRange()))
  showing.show(null)
  showing = null
}

/**
 * The chip is gone and the selection it stood on may not bring it back: the
 * reader either acted on that passage or dismissed it on purpose.
 */
export function releasePick(): void {
  hide('dismiss')
}

/**
 * The pane at `root` is showing a chip again, drawn by its owner rather than by
 * this module's `read()`.
 *
 * A layer that borrows the chip's place for something else (the manuscript's
 * request row) hides the chip itself; when it gives the chips back, this is how
 * they become this module's again — so the next press, scroll, Esc or blur takes
 * them away as it would any other chip. Does nothing when another pane is the
 * one showing: two chips on screen is not a state to invent.
 */
export function keepPick(root: Element): void {
  if (showing) return
  const watcher = watchers.get(root)
  if (watcher) showing = watcher
}

/**
 * Reads the live selection once, deferred by a frame.
 *
 * The chip is shown from `selectionchange` and `pointerup`, both of which can
 * arrive many times during one drag; a frame coalesces them, and — the point —
 * the show re-reads the gate and the selection when it fires rather than
 * trusting what the event that scheduled it saw.
 */
function read() {
  pending = null
  // A selection being dragged is not finished: showing a chip under the pointer
  // mid-drag would put it in the way of the drag itself.
  if (pressed) return
  const range = selectedRange()
  if (!range) {
    hide()
    return
  }
  const watcher = paneOf(range)
  if (!watcher) {
    // A selection in a region without a chip (the composer's draft, the rail).
    hide()
    return
  }
  const schedule = pickSchedule(gate)
  const mark = markOf(range)
  // Everything is read again here, at fire time: the press that dismissed the
  // chip, a collapse after the event, a selection that moved to another pane.
  const reading = {
    live: selectionUsable({ isCollapsed: false, text: range.toString() }),
    supported: Boolean(watcher)
  }
  if (!pickShows(gate, schedule, reading, mark)) {
    if (showing) hide()
    return
  }
  if (showing && showing !== watcher) hide()
  const rects = range.getClientRects()
  const rect = rects[rects.length - 1] ?? range.getBoundingClientRect()
  watcher.show({
    x: Math.max(16, Math.min(rect.right, window.innerWidth - 92)),
    y: Math.min(rect.bottom + 6, window.innerHeight - 44),
    range: range.cloneRange()
  })
  showing = watcher
}

function onPointerUp(event: PointerEvent) {
  pressed = false
  // A press on the chip is its own click, never a new selection: a read here
  // would replace the proposition the chip is about to act on.
  if (pressOnChip(event.target)) return
  schedule()
}

/** Coalesces a burst of selection events into one read on the next frame. */
function schedule() {
  if (pending !== null) return
  pending = requestAnimationFrame(read)
}

function onSelectionChange() {
  // A collapse is a hide at once, not next frame: the chip must not survive the
  // selection it describes. The dismissed mark goes with it, so choosing the
  // same words again shows the chip again.
  if (!selectedRange()) {
    gate = pickCollapsed(gate)
    hide()
    return
  }
  schedule()
}

/**
 * The press decides, not the release. A press outside the chip dismisses the
 * selection it happened on and retires any show already scheduled; the release
 * that follows cannot put the chip back, whether or not it collapsed the
 * selection first.
 */
function onPointerDown(event: PointerEvent) {
  if (pressOnChip(event.target)) return
  pressed = true
  const range = selectedRange()
  if (range) gate = pickPressed(gate, { outside: true, mark: markOf(range) })
  else gate = pickPressed(gate, { outside: true, mark: '' })
  hide('quiet')
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  if (!showing) return
  hide('dismiss')
}

/** A blurred window has no reader to act on a selection. */
function onBlur() {
  // A release outside the window never reached us; without this the next
  // selection would wait for a press that already ended.
  pressed = false
  hide('dismiss')
}

/**
 * A chip is a fixed box over a passage: once the passage scrolls it no longer
 * points at anything. Hiding is the choice here, not following the anchor —
 * following would move a fixed box on every streamed frame.
 */
function onScroll() {
  hide('dismiss')
}

function listen() {
  if (listening) return
  listening = true
  document.addEventListener('selectionchange', onSelectionChange)
  document.addEventListener('pointerdown', onPointerDown, true)
  // On the window, and with cancel: a drag released outside the page or cut
  // short by the system still ends, or the chip would never be shown again.
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
  document.addEventListener('keydown', onKeyDown, true)
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('blur', onBlur)
}

function unlisten() {
  if (!listening) return
  listening = false
  document.removeEventListener('selectionchange', onSelectionChange)
  document.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerUp)
  document.removeEventListener('keydown', onKeyDown, true)
  document.removeEventListener('scroll', onScroll, true)
  window.removeEventListener('blur', onBlur)
  if (pending !== null) {
    cancelAnimationFrame(pending)
    pending = null
  }
}

/** Registers one pane (a reply or a document body); returns its unsubscribe. */
export function watchSelection(
  root: Element,
  show: (picked: PickedPassage | null) => void
): () => void {
  watchers.set(root, { root, show })
  listen()
  return () => {
    if (watchers.get(root)?.show !== show) return
    watchers.delete(root)
    if (showing?.root === root) {
      showing.show(null)
      showing = null
    }
    if (!watchers.size) unlisten()
  }
}
