/**
 * The outline beside the paper (`nav/outline.ts` is the arithmetic).
 *
 * The audit (`docs/plan/writing-friction.md`, 10) found a long manuscript with
 * no way to see its sections or get to one. This is the surface that answers
 * it: the heading tree in the desk to the left of the paper, pinned, with the
 * reader's own section marked and every row a way to its heading.
 *
 * Where it stands is decided by the paper, not by the tree. The paper is A4 and
 * comes first, so the tree only ever takes desk the paper is not using — and
 * where there is none (a narrow window, or the right column open at 1280) the
 * same rows are drawn as a one-off panel over the paper's left edge instead.
 * The two forms are one element with one `data-mode`, so a row, a jump and the
 * section mark cannot differ between them.
 *
 * What it reads: the document (headings, through `outlineOf`), the scroll
 * position (which section the reader is in) and the desk (`outlineRoom`). What
 * it writes: the switch (`outlinePinned`, remembered) and one `scrollTop` when
 * a row is pressed. A jump is measured with `coordsAtPos` — the paper is
 * `transform: scale()`d by the zoom and cut into pages by decorations, so a
 * stored offset would land on the wrong line — and the caret is put at the end
 * of the heading, which is where the reader continues writing.
 *
 * `outlinePlugin` is the other half of "follow the document": the tree is
 * rebuilt when the headings change and the reader's section is re-read on every
 * transaction, because typing in a paragraph above a heading moves that heading
 * down the page without changing the tree.
 */
import { Plugin, TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

import type { ExtensionContext } from '../extensions.ts'
import { claimTransient, escapeCloses, ownsEscape, releaseTransient } from '../../../transient.ts'
import { manuscriptZoom } from './zoom.ts'
import {
  manuscriptOutline,
  outlineOf,
  outlineRoom,
  sameOutline,
  OUTLINE_WIDTH,
  type OutlineHeading,
  type OutlineState
} from './outline.ts'
import './outline.css'

export interface OutlinePanel {
  /** The switch the page head presses; the panel draws what it decides. */
  readonly key: string
  toggle(): void
  /** Re-reads the document and the scroll position; the plugin calls it once a frame. */
  rebuild(): void
  destroy(): void
}

/**
 * The desk the paper leaves in front of it, in client pixels.
 *
 * The visible desk, not the paper's offset in the scrolled content: a page
 * scrolled sideways under the pointer has no room to its left whatever its
 * position in the document, and the tree stands at the pane's own edge.
 */
function deskOf(scroller: HTMLElement): number {
  const page = scroller.querySelector<HTMLElement>('.we-page')
  if (!page) return 0
  return Math.max(0, page.getBoundingClientRect().left - scroller.getBoundingClientRect().left)
}

/** The reading line: where the reader's eye is, from the pane's own top. */
const READING_LINE = 96

/**
 * How far above the reading line a jump lands: enough that the heading is the
 * section the reader is in by any measurement (its line box and its element box
 * differ by a couple of pixels), and it gives the heading room to be read.
 */
const READING_LEAD = 12

/**
 * The toolbar's row, from the pane's top: the tree starts under it, so the
 * reader's first section is not behind the bar. Measured off the bar itself, so
 * a bar that grows a row (or folds one away) moves the tree with it.
 */
function barBand(scroller: HTMLElement): number {
  const bar = scroller.querySelector<HTMLElement>('.we-bar')
  if (!bar) return 0
  const pane = scroller.getBoundingClientRect()
  return Math.max(0, bar.getBoundingClientRect().bottom - pane.top)
}

export function createOutlinePanel(ctx: ExtensionContext, view: () => EditorView): OutlinePanel {
  const key = ctx.options.mount.dataset.manuscriptKey ?? ''
  const channel = manuscriptOutline(key)
  const panel = document.createElement('div')
  panel.className = 'we-outline'
  panel.dataset.landmark = 'we-outline'
  panel.setAttribute('role', 'navigation')
  panel.setAttribute('aria-label', '大纲')
  // The manuscript the tree is about, so a dbg session can say which channel
  // this panel and the head's switch are sharing.
  panel.dataset.key = key
  panel.hidden = true
  const list = document.createElement('ol')
  list.className = 'we-outline-list'
  panel.append(list)
  ctx.root.append(panel)

  let rows: OutlineHeading[] = []
  /** Each row's button, in the tree's order. */
  let rowElements: HTMLButtonElement[] = []
  let active = -1
  let frame = 0
  /**
   * The panel's claim on the transient registry while it is open.
   *
   * `interaction.md` 2.2: a popover that opens closes the other popovers, and
   * Escape belongs to the innermost open surface. The tree is no exception — the
   * panel is only a popover in its one-off form (the resident tree is part of the
   * page's furniture, like the rail), so the claim is taken and given back with
   * that form.
   */
  const claim = Symbol('we-outline')
  let claimed = false

  function claimIfNeeded(): void {
    if (channel.overlay && !claimed) {
      if (claimTransient(claim, 'popover', () => channel.closeOverlay())) claimed = true
    } else if (!channel.overlay && claimed) {
      releaseTransient(claim)
      claimed = false
    }
  }

  function place(): void {
    const room = outlineRoom(channel.gap)
    const mode: OutlineState['mode'] = channel.mode
    if (mode === 'hidden' || !rows.length) {
      panel.hidden = true
      panel.dataset.mode = 'hidden'
      return
    }
    const pane = ctx.scroller.getBoundingClientRect()
    panel.hidden = false
    panel.dataset.mode = mode
    // Resident: whatever the desk holds, never past the paper. The one-off
    // panel is the full tree the paper has no room for, capped by the pane.
    panel.style.width = `${
      mode === 'resident' ? room.width : Math.max(0, Math.min(OUTLINE_WIDTH, pane.width - 16))
    }px`
    // The pane's own left edge, one 8px step in. A resident tree is narrower
    // than the desk by `outlineRoom`'s arithmetic, so it cannot reach the paper.
    panel.style.left = `${pane.left + 8}px`
    // Under the pane's top, where the reader is reading — not under the paper's
    // first line, and clear of the toolbar, which is the pane's own sticky band.
    panel.style.top = `${pane.top + barBand(ctx.scroller) + 8}px`
    panel.style.maxHeight = `${Math.max(120, window.innerHeight - pane.top - barBand(ctx.scroller) - 32)}px`
  }

  function setActive(index: number): void {
    if (active === index) return
    rowElements[active]?.classList.remove('is-active')
    rowElements[active]?.removeAttribute('aria-current')
    active = index
    const row = rowElements[active]
    row?.classList.add('is-active')
    row?.setAttribute('aria-current', 'location')
  }

  /**
   * Which section the reader is in.
   *
   * The headings are located where they are *on screen* — `coordsAtPos` per
   * heading — not by their row in the tree: the tree is a list of sections, and
   * the answer is about the page. The walk is a binary search because a
   * heading's top only grows down the document, so walking all of them on every
   * scroll frame would cost the reader's scrolling in a 200-section manuscript
   * for nothing.
   */
  function follow(): void {
    if (!rowElements.length) return
    // A tree whose editor has been torn down has nothing to point at: the
    // channel outlives the panel, and the next editor's first draw tells every
    // listener about itself.
    if (!ctx.root.isConnected) return
    const current = view()
    const line = ctx.scroller.getBoundingClientRect().top + READING_LINE
    const topOf = (index: number): number => current.coordsAtPos(rows[index].pos + 1).top
    let low = 0
    let high = rows.length - 1
    let index = 0
    while (low <= high) {
      const middle = (low + high) >> 1
      if (topOf(middle) <= line) {
        index = middle
        low = middle + 1
      } else {
        high = middle - 1
      }
    }
    setActive(index)
    // A long tree keeps the reader's section in sight: when the row is out of
    // view the tree scrolls so that it is the first whole row, rather than
    // cutting the rows at the edge in half (`scrollIntoView:
    // 'nearest'` leaves a half row, which reads as a clipping bug).
    const row = rowElements[index]
    if (!row || panel.hidden) return
    if (panel.scrollHeight <= panel.clientHeight + 1) return
    const box = row.getBoundingClientRect()
    const inside = panel.getBoundingClientRect()
    if (box.top < inside.top || box.bottom > inside.bottom)
      panel.scrollTop += box.top - inside.top - 6
  }

  function scheduleFollow(): void {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      follow()
    })
  }

  function draw(): void {
    const next = outlineOf(view().state.doc)
    // The tree is rebuilt only when a heading's words, level, number or place
    // changed: every keystroke in a paragraph dispatches a transaction, and
    // rebuilding twenty buttons for each of them would be work the reader pays
    // for and cannot see.
    if (sameOutline(rows, next)) return
    rows = next
    active = -1
    rowElements = rows.map((row) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'we-outline-row'
      button.dataset.landmark = 'we-outline-row'
      button.dataset.level = String(row.level)
      // The app's own hover name, not the system tooltip: a long heading is cut
      // at the row's edge, and `data-name` is how every other cut label in the
      // app says what it is (`HoverNames.tsx`, the audit's `name` check).
      button.dataset.name = row.number ? `${row.number} ${row.text}` : row.text
      const number = document.createElement('span')
      number.className = 'we-outline-number'
      number.textContent = row.number
      const text = document.createElement('span')
      text.className = 'we-outline-text'
      text.textContent = row.text
      button.append(number, text)
      button.addEventListener('click', () => jump(row))
      const item = document.createElement('li')
      item.append(button)
      return button
    })
    list.replaceChildren(...rowElements.map((button) => button.parentElement as HTMLElement))
    channel.setCount(rows.length)
    place()
    follow()
  }

  /**
   * Scrolls the paper to a heading and puts the caret at the end of its words.
   *
   * `coordsAtPos` is the only honest measure here: the page is cut into sheets
   * by decorations and painted at the reader's zoom by a transform, so neither
   * a stored offset nor a document position is a screen distance. The scroll is
   * written without the sheet's own glide, because the caret is placed right
   * after it and a caret placed on a line the page is still gliding towards is
   * a caret on the wrong line.
   *
   * The heading lands a step above the reading line, not exactly on it: the
   * heading is then unambiguously the section the reader is in — a line placed
   * on the boundary would flip the tree's mark with the first stray pixel of a
   * reveal or a rounding.
   */
  function jump(row: OutlineHeading): void {
    const current = view()
    const doc = current.state.doc
    const size = doc.content.size
    const inside = Math.min(row.pos + 1, size)
    const coords = current.coordsAtPos(inside)
    const pane = ctx.scroller.getBoundingClientRect()
    const delta = coords.top - (pane.top + READING_LINE - READING_LEAD)
    const behavior = ctx.scroller.style.scrollBehavior
    ctx.scroller.style.scrollBehavior = 'auto'
    ctx.scroller.scrollTop = Math.max(
      0,
      Math.min(ctx.scroller.scrollTop + delta, ctx.scroller.scrollHeight)
    )
    ctx.scroller.style.scrollBehavior = behavior
    // The caret goes to the end of the heading's words — the place the reader
    // continues writing — not to its start, which is behind the words they just
    // jumped to.
    const heading = doc.nodeAt(row.pos)
    const end = Math.min(inside + (heading?.content.size ?? 0), size)
    current.dispatch(
      current.state.tr.setSelection(TextSelection.near(current.state.doc.resolve(end), -1))
    )
    current.focus()
    channel.closeOverlay()
    scheduleFollow()
  }

  function measureAndPlace(): void {
    channel.measure(deskOf(ctx.scroller))
    place()
    follow()
  }

  const onScroll = (): void => {
    scheduleFollow()
    // A page scrolled sideways changes where the paper's edge is, and the desk
    // is measured from boxes: re-read it when the tree is in the desk.
    if (channel.mode === 'resident') measureAndPlace()
  }
  const onPointerDown = (event: PointerEvent): void => {
    if (!channel.overlay) return
    if (panel.contains(event.target as Node)) return
    // The head's own switch is not "outside": pressing it toggles, and a close
    // on the press would be undone by the click that follows
    // (`transient.ts`: a press on the trigger is not an outside press).
    if (event.target instanceof Element && event.target.closest('.manuscript-outline')) return
    channel.closeOverlay()
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!channel.overlay) return
    // The innermost surface answers Escape, and the sheet or a question opened
    // over the page is above it (`interaction.md` 2.2).
    if (!ownsEscape(claim)) return
    if (
      !escapeCloses({
        key: event.key,
        composing: event.isComposing,
        defaultPrevented: event.defaultPrevented,
        repeat: event.repeat
      })
    )
      return
    event.preventDefault()
    event.stopPropagation()
    channel.closeOverlay()
    view().focus()
  }

  const unsubscribe = channel.subscribe(() => {
    panel.dataset.count = String(channel.count)
    claimIfNeeded()
    place()
    if (channel.overlay) {
      document.addEventListener('pointerdown', onPointerDown, true)
      document.addEventListener('keydown', onKeyDown, true)
    } else {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
    follow()
  })

  const resize = new ResizeObserver(() => measureAndPlace())
  resize.observe(ctx.scroller)
  const page = ctx.scroller.querySelector<HTMLElement>('.we-page')
  if (page) resize.observe(page)
  ctx.scroller.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', measureAndPlace)
  // A zoom repaints the paper at another scale without changing any box the
  // ResizeObserver watches: the paper's box is transformed, not laid out again.
  // The desk is measured from that box, so the channel's own numbers are the
  // third signal that can move the tree.
  const zoom = manuscriptZoom(key)
  const unsubscribeZoom = zoom.subscribe(() => measureAndPlace())

  // The head draws the switch from this count, and the panel is built before the
  // view exists (`extensions.ts`). The document is in the options, though, so
  // the count is known now: a head that waited a frame for it would draw the row
  // and then grow a button into it.
  channel.setCount(outlineOf(ctx.options.manuscript.doc).length)

  // The first read of the live view — and with it the tree — waits for the frame
  // after creation: a group that asked for the view here would get the
  // contract's own error instead of a tree.
  requestAnimationFrame(() => {
    draw()
    measureAndPlace()
  })

  return {
    key,
    toggle() {
      channel.toggle()
    },
    rebuild() {
      draw()
      follow()
    },
    destroy() {
      if (frame) cancelAnimationFrame(frame)
      unsubscribe()
      unsubscribeZoom()
      releaseTransient(claim)
      claimed = false
      // The count stays: it belongs to the document, and the next editor to open
      // this manuscript reads the same document. Zeroing it here would take the
      // head's switch away for the one frame before that editor exists.
      channel.closeOverlay()
      resize.disconnect()
      ctx.scroller.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', measureAndPlace)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      panel.remove()
    }
  }
}

/**
 * Rebuilds the tree after every transaction.
 *
 * The tree is the document — a heading renamed, added, removed or moved is a
 * new tree — and the section mark is the scroll position, which typing changes
 * by moving the lines below the caret. Both are asked once per frame rather
 * than once per keystroke's own dispatch: `rebuild` is the panel's, and it
 * skips the DOM work when the rows did not change.
 */
export function outlinePlugin(rebuild: () => void): Plugin {
  let queued = false
  return new Plugin({
    view: () => ({
      update: () => {
        if (queued) return
        queued = true
        requestAnimationFrame(() => {
          queued = false
          rebuild()
        })
      }
    })
  })
}
