/**
 * A picture on the page: its selection, its corner handles, and dragging the
 * whole figure to another place.
 *
 * The object the reader means when they press a picture is the **figure** — the
 * picture and its caption — so that is what a press selects, what Delete takes
 * away and what a drag moves. Selecting the bare `image` atom instead would let
 * the caption be left behind (a figure with no picture, which the schema cannot
 * express) and would make a picture and a caption two different things on
 * screen. `figure.ts` resolves every press and every node selection back to the
 * figure, which is what keeps the strip, the outline and a menu row agreeing
 * about what is selected.
 *
 * This node view draws the picture's box, its four handles and the size chip;
 * it does not own the figure's DOM, so a figure still has its own caption, its
 * numbering decoration and its place in the page. The handles are shown from a
 * selection watcher rather than from `selectNode`, because ProseMirror calls
 * that on the *figure's* node view, not this one.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { NodeSelection } from 'prosemirror-state'
import type { EditorView, NodeView } from 'prosemirror-view'

import type { ExtensionContext } from '../extensions.ts'
import { columnWidth, pickReplacement } from './actions.ts'
import { createImageStrip, type ImageAlign, type ImageStrip } from './bar.ts'
import { figureAt, imageIn, selectedFigure } from './figure.ts'
import { dropPositionAt, resizeImage, scaledPercent, zoomFactor, type BlockBox, type Corner } from './geometry.ts'
import { rectOf } from './icons.ts'
import type { OriginalView } from './original.ts'

/** What a press has to travel before it is a drag rather than a click. */
const DRAG_THRESHOLD = 4

/**
 * How much larger the page is painted than the document is written.
 *
 * Read from the picture itself rather than from the zoom's own setting or
 * attribute: its `offsetWidth` is the width the document gave it, its box is the
 * width on screen, and the quotient is the scale of *this* page however the zoom
 * got there (a transform on the sheet, a zoom on anything above it). The page's
 * zoom paints the sheet larger and leaves its layout alone, which is what makes
 * the two numbers differ at all. A box that has not been laid out yet measures
 * as 1, so a caller can divide unconditionally.
 */
function pageScale(element: HTMLElement): number {
  return zoomFactor(element.getBoundingClientRect().width, element.offsetWidth)
}

/** Where the group can read and set a figure's alignment (see `image/index.ts`). */
export interface AlignBridge {
  current(view: EditorView, figureFrom: number): ImageAlign | null
  set(view: EditorView, figureFrom: number, align: ImageAlign): void
}

export interface ImageNodeViewOptions {
  ctx: ExtensionContext
  original: OriginalView
  align?: AlignBridge
}

/**
 * Every live image node view, for the selection watcher.
 *
 * A selection does not change this node, so `update()` never runs for it:
 * pressing a picture three pictures down, or pressing Backspace at the start of
 * the paragraph under it, selects a different figure without touching this one.
 * The plugin in `index.ts` walks this set after every transaction.
 */
const watchers = new Set<() => void>()

export function syncImageViews(): void {
  for (const watcher of watchers) watcher()
}

export function imageNodeView(options: ImageNodeViewOptions) {
  const { ctx, original, align } = options

  return (node: PMNode, view: EditorView, getPos: () => number | undefined): NodeView => {
    const dom = document.createElement('div')
    dom.className = 'we-image'
    dom.dataset.landmark = 'we-image'
    dom.contentEditable = 'false'
    dom.draggable = false

    const picture = document.createElement('img')
    picture.className = 'we-image-pic'
    // A picture inside a contenteditable is draggable by the browser's own
    // default; the group draws its own drop line and moves the figure, so the
    // native drag would fight it.
    picture.draggable = false
    dom.append(picture)

    const chip = document.createElement('span')
    chip.className = 'we-image-size'
    chip.hidden = true
    dom.append(chip)

    const corners: Corner[] = ['se', 'sw', 'ne', 'nw']
    const handles: Array<{ corner: Corner; element: HTMLElement }> = []
    for (const corner of corners) {
      const handle = document.createElement('span')
      handle.className = `we-image-handle is-${corner}`
      handle.dataset.landmark = 'we-image-handle'
      handle.dataset.corner = corner
      handle.setAttribute('aria-hidden', 'true')
      dom.append(handle)
      handles.push({ corner, element: handle })
    }

    const apply = (current: PMNode): void => {
      const src = String(current.attrs.src ?? '')
      picture.setAttribute('src', src ? ctx.options.assetUrl(src) : '')
      picture.setAttribute('alt', String(current.attrs.alt ?? ''))
      const width = Number(current.attrs.width ?? 0)
      const height = Number(current.attrs.height ?? 0)
      if (width > 0) picture.setAttribute('width', String(width))
      else picture.removeAttribute('width')
      if (height > 0) picture.setAttribute('height', String(height))
      else picture.removeAttribute('height')
    }
    apply(node)

    /** The figure this picture is in, read from the document as it is now. */
    const range = () => {
      const pos = getPos()
      return pos === undefined ? null : figureAt(view.state.doc, pos)
    }

    const openOriginal = (): void => {
      const at = range()
      const image = at ? imageIn(view.state.doc, at.from) : null
      if (!image) return
      original.show(String(image.attrs.src ?? ''), String(image.attrs.alt ?? ''))
    }

    const strip: ImageStrip = createImageStrip({
      ctx,
      anchor: () => rectOf(dom),
      ...(align
        ? {
            currentAlign: (): ImageAlign | null => {
              const at = range()
              return at ? align.current(view, at.from) : null
            },
            onAlign: (value: ImageAlign): void => {
              const at = range()
              if (!at) return
              align.set(view, at.from, value)
              strip.refresh()
            }
          }
        : {}),
      onReplace: () => {
        const at = range()
        if (at) pickReplacement(ctx, view, at.from)
      },
      onOriginal: openOriginal
    })

    let selected = false
    const sync = (): void => {
      const at = range()
      const current = selectedFigure(view.state)
      const isSelected = Boolean(at && current && current.from === at.from && current.to === at.to)
      if (isSelected !== selected) {
        selected = isSelected
        dom.classList.toggle('is-selected', selected)
      }
      if (selected) strip.show()
      else strip.hide()
    }

    /** A press on the picture selects the figure, never a caret inside it. */
    const selectFigure = (): void => {
      const at = range()
      if (!at) return
      const current = view.state.selection
      if (current instanceof NodeSelection && current.from === at.from) return
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at.from)))
    }

    // --- resizing ---------------------------------------------------------
    const beginResize = (event: MouseEvent, corner: Corner): void => {
      const pos = getPos()
      if (pos === undefined) return
      const box = picture.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) return
      // A zoomed page paints the picture larger than the document says it is,
      // and the pointer travels in the same painted pixels. Everything the drag
      // reads — the box it starts from, the pointer's travel, the column it is
      // clamped to — is brought into the page's own pixels here, so `resizeImage`
      // answers a number that is the document's `width` and not a screen
      // measurement.
      const scale = pageScale(picture)
      const column = columnWidth(view) || box.width / scale
      const start = { width: box.width / scale, height: box.height / scale }
      const origin = { x: event.clientX, y: event.clientY }
      // The width the drag has reached; the preview writes it to the `<img>` and
      // the commit writes it to the document, so what the reader lets go of is
      // exactly what is stored.
      let size = { width: Math.round(start.width), height: Math.round(start.height) }

      chip.hidden = false
      chip.textContent = `${scaledPercent(size.width, column)}%`
      // The strip is placed against the box the picture had a moment ago; while
      // that box is changing it would hang over nothing.
      strip.hide()

      const onMove = (moveEvent: MouseEvent): void => {
        size = resizeImage({
          start,
          corner,
          dx: (moveEvent.clientX - origin.x) / scale,
          dy: (moveEvent.clientY - origin.y) / scale,
          columnWidth: column
        })
        // The width alone is the preview: the picture's own ratio, kept by the
        // stylesheet's `height: auto`, draws the rest.
        picture.setAttribute('width', String(size.width))
        chip.textContent = `${scaledPercent(size.width, column)}%`
      }
      const onUp = (): void => {
        window.removeEventListener('mousemove', onMove, true)
        window.removeEventListener('mouseup', onUp, true)
        chip.hidden = true
        sync()
        const at = getPos()
        if (at === undefined) return
        const image = view.state.doc.nodeAt(at)
        if (!image || image.type.name !== 'image') return
        // One transaction for the whole gesture: one ⌘Z takes the old size back.
        if (Number(image.attrs.width) === size.width && Number(image.attrs.height) === size.height) return
        view.dispatch(
          view.state.tr.setNodeMarkup(at, undefined, {
            ...image.attrs,
            width: size.width,
            height: size.height
          })
        )
        view.focus()
      }
      window.addEventListener('mousemove', onMove, true)
      window.addEventListener('mouseup', onUp, true)
    }

    for (const { corner, element } of handles) {
      element.addEventListener('mousedown', (event) => {
        if (event.button !== 0) return
        // A corner is a tool, not a piece of the page: the press may neither
        // move the caret nor start a text selection.
        event.preventDefault()
        event.stopPropagation()
        beginResize(event, corner)
      })
    }

    // --- moving -----------------------------------------------------------
    const beginMove = (event: MouseEvent): void => {
      const origin = { x: event.clientX, y: event.clientY }
      let active = false
      let landing: number | null = null
      let blocks: BlockBox[] = []
      let line = { left: 0, width: 0 }
      let indicator: HTMLElement | null = null

      const clear = (): void => {
        window.removeEventListener('mousemove', onMove, true)
        window.removeEventListener('mouseup', onUp, true)
        indicator?.remove()
        indicator = null
        document.body.classList.remove('is-image-moving')
        dom.classList.remove('is-moving')
        // The strip belongs to a picture that is standing still: while the
        // figure is in the air it would follow a box that is about to move.
        sync()
      }

      const onMove = (moveEvent: MouseEvent): void => {
        const at = range()
        if (!at) {
          clear()
          return
        }
        if (!active) {
          if (Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) < DRAG_THRESHOLD) return
          active = true
          blocks = measureBlocks(view)
          const figure = view.nodeDOM(at.from)
          const box = figure instanceof HTMLElement ? figure.getBoundingClientRect() : dom.getBoundingClientRect()
          line = { left: box.left, width: box.width }
          indicator = document.createElement('div')
          indicator.className = 'we-image-drop'
          indicator.hidden = true
          document.body.append(indicator)
          document.body.classList.add('is-image-moving')
          dom.classList.add('is-moving')
          strip.hide()
        }
        landing = dropPositionAt(blocks, moveEvent.clientY, { moving: at })
        if (!indicator) return
        if (landing === null) {
          indicator.hidden = true
          return
        }
        indicator.hidden = false
        indicator.style.top = `${seamY(blocks, landing)}px`
        indicator.style.left = `${line.left}px`
        indicator.style.width = `${line.width}px`
      }

      const onUp = (): void => {
        const target = landing
        const wasDragging = active
        clear()
        if (!wasDragging || target === null) return
        const at = range()
        const figure = at ? view.state.doc.nodeAt(at.from) : null
        if (!at || !figure || figure.type.name !== 'figure') return
        // One transaction: the figure leaves and arrives together, so one ⌘Z
        // puts it back where it was picked up.
        const to = target > at.to ? target - figure.nodeSize : target
        const tr = view.state.tr.delete(at.from, at.to)
        tr.insert(to, figure)
        tr.setSelection(NodeSelection.create(tr.doc, to))
        view.dispatch(tr.scrollIntoView())
        view.focus()
      }

      window.addEventListener('mousemove', onMove, true)
      window.addEventListener('mouseup', onUp, true)
    }

    dom.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      const target = event.target as Element | null
      if (target?.closest('.we-image-handle')) return
      // The press belongs to the picture, not to the browser's caret placement:
      // without this the browser would start its own drag of the `<img>` and the
      // figure would stay where it was.
      event.preventDefault()
      event.stopPropagation()
      selectFigure()
      beginMove(event)
      view.focus()
    })

    dom.addEventListener('dblclick', (event) => {
      event.preventDefault()
      event.stopPropagation()
      openOriginal()
    })

    watchers.add(sync)
    sync()

    return {
      dom,
      update(updated: PMNode) {
        if (updated.type !== node.type) return false
        apply(updated)
        sync()
        return true
      },
      // Presses on the picture are the group's own: they must not reach
      // ProseMirror's mouse handling, which would place a caret or start the
      // picture's own drag.
      stopEvent(event) {
        return event.type === 'mousedown' || event.type === 'dblclick' || event.type === 'dragstart'
      },
      destroy() {
        watchers.delete(sync)
        strip.destroy()
      }
    }
  }
}

/**
 * The top-level blocks on screen, in document order.
 *
 * Only these are drop targets: their seams are the places a figure can go, which
 * is what keeps a picture out of the middle of a paragraph and out of a table
 * cell without either rule having to be written down a second time. The title is
 * skipped — a figure before it is not a document.
 */
function measureBlocks(view: EditorView): BlockBox[] {
  const blocks: BlockBox[] = []
  view.state.doc.forEach((child, offset) => {
    if (child.type.name === 'title') return
    const element = view.nodeDOM(offset)
    if (!(element instanceof HTMLElement)) return
    const box = element.getBoundingClientRect()
    if (box.height <= 0 && box.width <= 0) return
    blocks.push({ from: offset, to: offset + child.nodeSize, top: box.top, bottom: box.bottom })
  })
  return blocks
}

/** The screen line a seam is drawn on: the top of the block it precedes, or the sheet's last bottom. */
function seamY(blocks: readonly BlockBox[], pos: number): number {
  for (const block of blocks) if (block.from === pos) return block.top
  const last = blocks[blocks.length - 1]
  return last ? last.bottom : 0
}
