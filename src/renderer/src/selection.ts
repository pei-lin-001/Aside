/**
 * KaTeX puts every formula in the DOM twice (MathML for readers, HTML for the
 * eye), so a raw selection reads "e iπ+1=0e iπ+1=0". Swap each rendered formula
 * for its TeX source before reading, which the quote can typeset again.
 */
export function selectionText(range: Range): string {
  const frag = range.cloneContents()
  for (const node of frag.querySelectorAll('.katex')) {
    const tex = node.querySelector('annotation')?.textContent?.trim()
    node.replaceWith(tex ? `$${tex}$` : '')
  }
  return frag.textContent?.trim() ?? ''
}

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
  return selectionText(range)
}

/** Where the 旁问 chip sits, and the passage it would fork. */
export interface PickedPassage {
  text: string
  x: number
  y: number
  /**
   * The selection as it was at mouseup, cloned. A document turns its two ends
   * into file offsets right away; the live DOM selection is gone by the time a
   * click on the chip arrives.
   */
  range: Range
}

interface Watcher {
  /** A registered pane — a settled reply or a document body. */
  root: Element
  show: (picked: PickedPassage | null) => void
}

/**
 * One document listener set for every pane that can fork: settled replies and
 * document bodies.
 *
 * Each reply used to add its own three (mouseup, keyup and a capture-phase
 * scroll): 900 handlers at 300 messages, all of them running on every click and
 * — because the thread writes `scrollTop` on each streamed frame — on every
 * frame too. Here the selection is resolved once to the pane it sits in, and
 * only that pane is told.
 */
const watchers = new Map<Element, Watcher>()
/** The pane currently showing a chip; a scroll or an empty selection clears it. */
let showing: Watcher | null = null
let listening = false

function clearPicked() {
  if (!showing) return
  showing.show(null)
  showing = null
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

function readSelection() {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return clearPicked()
  const range = selection.getRangeAt(0)
  const container = range.commonAncestorContainer
  const element = container instanceof Element ? container : container.parentElement
  const watcher = watcherAt(element)
  if (!watcher) return clearPicked()
  const text = selectionText(range)
  if (!text) return clearPicked()
  // A selection in another pane moves the chip there; the old one must go.
  if (showing && showing !== watcher) showing.show(null)
  const rects = range.getClientRects()
  const rect = rects[rects.length - 1] ?? range.getBoundingClientRect()
  watcher.show({
    text,
    x: Math.max(16, Math.min(rect.right, window.innerWidth - 92)),
    y: Math.min(rect.bottom + 6, window.innerHeight - 44),
    range: range.cloneRange()
  })
  showing = watcher
}

function listen() {
  if (listening) return
  listening = true
  document.addEventListener('mouseup', readSelection)
  document.addEventListener('keyup', readSelection)
  document.addEventListener('scroll', clearPicked, true)
}

function unlisten() {
  if (!listening) return
  listening = false
  document.removeEventListener('mouseup', readSelection)
  document.removeEventListener('keyup', readSelection)
  document.removeEventListener('scroll', clearPicked, true)
}

/** Registers one pane (a reply or a document body); returns its unsubscribe. */
export function watchSelection(
  root: Element,
  show: (picked: PickedPassage | null) => void
): () => void {
  watchers.set(root, { root, show })
  listen()
  return () => {
    watchers.delete(root)
    if (showing?.root === root) showing = null
    if (!watchers.size) unlisten()
  }
}
