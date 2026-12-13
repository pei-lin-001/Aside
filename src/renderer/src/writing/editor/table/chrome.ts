/**
 * The table's own chrome, all of it in the editing surface and none of it in the
 * document: the column grips, the two plus signs at the table's edges, and the
 * press on a row's or a column's edge that selects the whole of it.
 *
 * Three pieces of ProseMirror machinery are used, each for what it is good at:
 *
 * - The grips are widget decorations placed at the start of every cell. A cell's
 *   DOM is the `td`, so a widget there is a child of the cell and can be placed
 *   absolutely on its right edge — and, being inside the cell, the pointer on it
 *   reaches `columnResizing`'s own mousemove/mousedown (they read the cell under
 *   the pointer, not the widget), so the width arithmetic and its single undo
 *   step stay prosemirror-tables'.
 * - The table's own node view is `TableView`, which keeps the `colgroup` the
 *   widths are written into; the subclass only puts the landmark on the table
 *   element, because the schema's own `toDOM` no longer draws that DOM.
 * - The plus signs float in a layer of the editor's own, outside the page: a
 *   table block scrolls sideways, and a button outside the table's edge would be
 *   clipped by that scroll box.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { closeHistory } from 'prosemirror-history'
import { Plugin, TextSelection, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { cellAround, CellSelection, findTable, TableView } from 'prosemirror-tables'

import type { ExtensionContext } from '../extensions.ts'
import { appendColumnAtEnd, appendRowAtEnd } from './edits.ts'
import { clampColumnWidths, layoutDelta, renderedColumnWidths, setColumnWidths } from './widths.ts'

/**
 * The table as `TableView` draws it, with the landmark the harness and the
 * debug bridge reach it by.
 *
 * `position` (relative) is what a cell needs so that the grip inside it is
 * placed against the cell's own box; `table.css` gives it.
 */
export class ManuscriptTableView extends TableView {
  constructor(node: PMNode, cellMinWidth: number) {
    super(node, cellMinWidth)
    this.table.dataset.landmark = 'we-table'
  }
}

/**
 * The drag in flight, if there is one.
 *
 * `resizing` says a grip was pressed; `dragged` is the table it belongs to and
 * `draggedBefore` the widths that table had before the drag, so a press that
 * moved nothing is not mistaken for a drag (a click on the boundary is not an
 * edit the author made).
 */
let resizing = false
let dragged: HTMLTableElement | null = null
let draggedBefore: number[] = []

function endDrag(): void {
  resizing = false
  dragged = null
  draggedBefore = []
  stopScaling()
}

/**
 * What the sheet is painted at: 1 when it is drawn at 100%.
 *
 * The zoom paints the sheet with `transform: scale()` and leaves its layout
 * alone (`nav/zoom.ts`), so a box read off the DOM is in painted pixels while
 * every width in the document is in layout ones. The quotient is the scale
 * however the zoom got there (the same arithmetic `image/geometry.ts` and
 * `pagination/measure.ts` make).
 */
function paintedScale(view: EditorView): number {
  const layout = view.dom.offsetWidth
  if (!(layout > 0)) return 1
  const painted = view.dom.getBoundingClientRect().width
  return painted > 0 ? painted / layout : 1
}

/** Removes the pointer conversion of the drag in flight, if one is installed. */
let stopScaling: () => void = () => {}

/**
 * Makes a drag on a grip move the edge under the pointer, at any zoom.
 *
 * `columnResizing` adds the pointer's *client* offset to a *layout* column width
 * — exact at 100%, and wrong at every other zoom: at 70% a 60px pointer move is
 * 86 layout px, and the library would move the edge 60 layout px, so the edge
 * falls behind the pointer and the width written down is not the width the
 * reader dragged to.
 *
 * The gesture belongs to the library, but the numbers it reads come from the DOM:
 * while the drag is in flight, a listener in the window's capture phase — it runs
 * before the library's own, which is a bubble listener on the same object —
 * expresses each pointer position in layout pixels, as if the sheet were drawn at
 * 100%. The press itself needs no conversion; every later position is measured
 * from it, so the drag stays anchored where it started.
 */
function scalePointerUntilRelease(win: Window, startX: number, scale: number): () => void {
  const toLayout = (event: MouseEvent): void => {
    Object.defineProperty(event, 'clientX', {
      configurable: true,
      value: startX + layoutDelta(event.clientX - startX, scale)
    })
  }
  const rewrite = (event: Event): void => {
    toLayout(event as MouseEvent)
    if (event.type === 'mouseup') setTimeout(stop, 0)
  }
  const stop = (): void => {
    win.removeEventListener('mousemove', rewrite, true)
    win.removeEventListener('mouseup', rewrite, true)
  }
  win.addEventListener('mousemove', rewrite, true)
  win.addEventListener('mouseup', rewrite, true)
  return stop
}

/** How close to an edge a press counts as being on the edge itself. */
const EDGE = 9

/** Distance from the table's edge at which a plus sign appears. */
const PLUS_REACH = 26

/** The grip elements are reused between decoration rebuilds: a drag must not
    replace the element under the pointer. */
const grips: HTMLElement[] = []
let gripsUsed = 0

function takeGrip(): HTMLElement {
  const existing = grips[gripsUsed]
  if (existing) {
    gripsUsed += 1
    return existing
  }
  const grip = document.createElement('span')
  grip.className = 'we-table-grip'
  grip.dataset.landmark = 'we-table-col-grip'
  grip.setAttribute('contenteditable', 'false')
  grip.setAttribute('aria-hidden', 'true')
  grips[gripsUsed] = grip
  gripsUsed += 1
  return grip
}

/** One grip on the right edge of every cell: one line per column boundary. */
function gripDecorations(state: EditorState): DecorationSet {
  gripsUsed = 0
  const decorations: Decoration[] = []
  state.doc.descendants((node, pos) => {
    if (node.type.name !== 'table') return true
    node.descendants((child, offset) => {
      if (child.type.name !== 'table_cell' && child.type.name !== 'table_header') return true
      // The cell's content start: the widget lands inside the `td`, in front of
      // the first paragraph.
      decorations.push(Decoration.widget(pos + 1 + offset + 1, takeGrip(), { side: -1 }))
      return false
    })
    // A table holds rows and cells only; the outer walk has nothing more to see.
    return false
  })
  return DecorationSet.create(state.doc, decorations)
}

/**
 * The press on a row's left edge or a column's top edge, which selects the whole
 * row or column.
 *
 * Word has the same two strips inside the grid, and the whole point of them is
 * that the selection is a *cell* selection: 删一行, 合并 and the rest of the
 * table strip then act on the row rather than on the one cell under the caret.
 * With both strips under the pointer (the top-left cell) the nearer edge wins.
 */
function edgeSelection(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
  const target = event.target as Element | null
  const cellEl = target?.closest('td, th')
  const tableEl = cellEl?.closest('table')
  if (!(cellEl instanceof HTMLElement) || !(tableEl instanceof HTMLTableElement)) return false
  const tableRect = tableEl.getBoundingClientRect()
  const fromLeft = event.clientX - tableRect.left
  const fromTop = event.clientY - tableRect.top
  const onRow = fromLeft <= EDGE
  const onColumn = fromTop <= EDGE
  if (!onRow && !onColumn) return false
  const row = !onColumn || (onRow && fromLeft <= fromTop)
  const hit = view.posAtCoords({
    left: (cellEl.getBoundingClientRect().left + cellEl.getBoundingClientRect().right) / 2,
    top: (cellEl.getBoundingClientRect().top + cellEl.getBoundingClientRect().bottom) / 2
  })
  if (!hit) return false
  const $cell = cellAround(view.state.doc.resolve(hit.pos))
  if (!$cell) return false
  const selection = row ? CellSelection.rowSelection($cell) : CellSelection.colSelection($cell)
  event.preventDefault()
  view.dispatch(view.state.tr.setSelection(selection))
  view.focus()
  return true
}

/** The table element the pointer is nearest to the edge of, and which edge. */
function tableAtEdge(
  tables: HTMLTableElement[],
  point: { x: number; y: number }
): { table: HTMLTableElement; kind: 'row' | 'col' } | null {
  let best: { table: HTMLTableElement; kind: 'row' | 'col'; distance: number } | null = null
  for (const table of tables) {
    const rect = table.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    const toRight = point.x - rect.right
    const toBottom = point.y - rect.bottom
    const nearColumn =
      point.x >= rect.right - 6 && point.x <= rect.right + PLUS_REACH && point.y >= rect.top && point.y <= rect.bottom
    const nearRow =
      point.y >= rect.bottom - 6 && point.y <= rect.bottom + PLUS_REACH && point.x >= rect.left && point.x <= rect.right
    const candidates: Array<{ kind: 'row' | 'col'; distance: number }> = []
    if (nearColumn) candidates.push({ kind: 'col', distance: Math.abs(toRight) })
    if (nearRow) candidates.push({ kind: 'row', distance: Math.abs(toBottom) })
    for (const candidate of candidates) {
      if (!best || candidate.distance < best.distance) best = { table, ...candidate }
    }
  }
  return best ? { table: best.table, kind: best.kind } : null
}

/**
 * The plus signs, the grips and the edge selection as one plugin.
 *
 * Its `view` owns the floating layer: the layer is part of the editor's DOM but
 * not of the document, so it is created with the view and removed with it.
 */
export function tableChromePlugin(ctx: ExtensionContext): Plugin {
  return new Plugin({
    props: {
      decorations: (state) => gripDecorations(state),
      handleDOMEvents: {
        mousedown: (view, event) => {
          const target = event.target as Element | null
          if (target?.closest('.we-table-grip')) {
            // A column width is one undo step of its own. `columnResizing` writes
            // the width on mouseup, and history would otherwise fold that write
            // into whatever edit came before it — sealing here starts its group.
            view.dispatch(closeHistory(view.state.tr))
            resizing = true
            dragged = target.closest('table')
            draggedBefore = dragged ? renderedColumnWidths(dragged) : []
            const scale = paintedScale(view)
            stopScaling()
            if (Math.abs(scale - 1) > 0.001) {
              stopScaling = scalePointerUntilRelease(
                view.dom.ownerDocument.defaultView ?? window,
                (event as MouseEvent).clientX,
                scale
              )
            }
          }
          return edgeSelection(view, event as MouseEvent)
        },
        mouseup: () => {
          // The drag's own width write is dispatched by a listener on the window,
          // which this handler cannot order against: a microtask here runs before
          // it. A task of its own runs after both, so a press that moved no
          // boundary leaves nothing behind for the next document change to
          // mistake for a drag.
          setTimeout(endDrag, 0)
          return false
        }
      }
    },
    view(view) {
      const layer = document.createElement('div')
      layer.className = 'we-table-add-layer'
      const addRowButton = addButton('在末尾加一行')
      const addColumnButton = addButton('在末尾加一列')
      layer.append(addRowButton, addColumnButton)
      ctx.root.append(layer)

      /** The table the pointer is at the edge of, and which of its edges. */
      let near: { table: HTMLTableElement; kind: 'row' | 'col' } | null = null
      let frame = 0
      let widthFrame = 0

      function tablesOf(): HTMLTableElement[] {
        return [...ctx.root.querySelectorAll<HTMLTableElement>('table[data-landmark="we-table"]')]
      }

      /** Puts a plus sign against the edge it belongs to. */
      function place(): void {
        if (!near) return
        const base = layer.getBoundingClientRect()
        const rect = near.table.getBoundingClientRect()
        const button = near.kind === 'row' ? addRowButton : addColumnButton
        addRowButton.hidden = near.kind !== 'row'
        addColumnButton.hidden = near.kind !== 'col'
        if (near.kind === 'row') {
          // Inside the table's bottom edge, not below it: a plus hanging into
          // the next paragraph swallows the press that should put the caret
          // there. The button is paint over the last row's padding, where a
          // reader's press has nothing of its own to hit.
          button.style.left = `${Math.round(rect.left + rect.width / 2 - base.left - BUTTON / 2)}px`
          button.style.top = `${Math.round(rect.bottom - base.top - BUTTON - 6)}px`
        } else {
          button.style.left = `${Math.round(rect.right - base.left + 6)}px`
          button.style.top = `${Math.round(rect.top + rect.height / 2 - base.top - BUTTON / 2)}px`
        }
      }

      function hide(): void {
        near = null
        addRowButton.hidden = true
        addColumnButton.hidden = true
      }

      function onMove(event: MouseEvent): void {
        const found = tableAtEdge(tablesOf(), { x: event.clientX, y: event.clientY })
        if (!found) {
          hide()
          return
        }
        near = found
        place()
      }

      /**
       * The pointer left the pane.
       *
       * Not every leave is one: the plus sign appears *under* the pointer that
       * called it, and the browser then reports the pane as left because the
       * element under the cursor is now the button, which floats above the page
       * rather than inside it. Ignoring that case is what keeps the sign from
       * flickering away in the same frame it was shown.
       */
      function onLeave(event: MouseEvent): void {
        const next = event.relatedTarget as Node | null
        if (next && layer.contains(next)) return
        hide()
      }

      /** The plus signs are paint over the page: they follow it as it scrolls. */
      function onScroll(): void {
        if (frame || !near) return
        frame = requestAnimationFrame(() => {
          frame = 0
          if (near) place()
        })
      }

      /**
       * Runs one of the two edge edits on the table the pointer is at.
       *
       * The commands work from the selection, and the pointer never moved it, so
       * the selection is put inside the table for the command and the author's own
       * caret is put back afterwards when it was somewhere else on the page.
       */
      function run(edit: (state: EditorState) => import('prosemirror-state').Transaction | null): void {
        const target = near
        if (!target) return
        const hit = view.posAtCoords({
          left: target.table.getBoundingClientRect().left + 4,
          top: target.table.getBoundingClientRect().top + 4
        })
        if (!hit) return
        const found = findTable(view.state.doc.resolve(hit.pos))
        if (!found) return
        const before = view.state.selection
        const wasInside = Boolean(findTable(view.state.selection.$from))
        // Inside the first cell's first paragraph: a position the commands accept.
        const inside = TextSelection.create(view.state.doc, found.pos + 4)
        const base = view.state.apply(view.state.tr.setSelection(wasInside ? before : inside))
        const transaction = edit(base)
        if (!transaction) return
        view.dispatch(transaction)
        if (!wasInside && before.empty) {
          const restore = Math.min(before.from, view.state.doc.content.size)
          view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(restore), 1)))
        }
        view.focus()
        hide()
      }

      /** The text column of the sheet, in pixels. */
      function measureOf(): number {
        const page = ctx.root.querySelector<HTMLElement>('.we-page')
        if (!page) return 0
        const style = getComputedStyle(page)
        return page.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
      }

      /**
       * Writes the widths a drag left on screen into the document — every column.
       *
       * `columnResizing` writes the one width that was dragged and leaves the
       * others to the browser's own layout, so a table is drawn with some columns
       * declared and some not, and the export then has to guess what the rest
       * were. Measuring all of them once, at the end of the drag, freezes what the
       * author saw: from here the table keeps these widths (Word's tables behave
       * the same way) and the page prints the proportions that are on screen.
       *
       * A drag can push the table past the measure — dragging one column wider
       * squeezes the others but does not make room — so the measured widths go
       * through the cap first, exactly as they did when only the overflow was
       * pinned.
       *
       * Runs a frame after the drag's own transaction, so the browser has laid the
       * new widths out; measuring inside `update` would read the drag's preview.
       * The write is marked as part of that transaction below, so the reader's one
       * undo takes the whole drag back.
       */
      function declareWidths(table: HTMLTableElement, before: readonly number[]): void {
        if (!table.isConnected) return
        const rendered = renderedColumnWidths(table)
        if (!rendered.length) return
        // A press that moved no boundary wrote nothing worth writing down.
        if (rendered.length === before.length && rendered.every((width, column) => width === before[column])) return
        const rect = table.getBoundingClientRect()
        const hit = view.posAtCoords({ left: rect.left + 2, top: rect.top + 2 })
        const found = hit ? findTable(view.state.doc.resolve(hit.pos)) : null
        if (!found) return
        const measure = measureOf()
        const widths = measure > 0 ? clampColumnWidths(rendered, measure) : rendered
        const transaction = setColumnWidths(view.state, found.pos, widths)
        if (!transaction) return
        // This write belongs to the drag that produced it. History groups changes
        // by the ranges they touch, and the drag wrote every row of one column —
        // a table-wide write starts somewhere else and would become an undo of its
        // own, so the reader's one ⌘Z would stop with the table half declared.
        // Marking the transaction as part of that dispatch is what the editor's
        // own `appendTransaction` does; nothing but the history plugin reads it.
        transaction.setMeta('appendedTransaction', view.state.tr)
        view.dispatch(transaction)
      }

      addRowButton.addEventListener('click', () => run(appendRowAtEnd))
      addColumnButton.addEventListener('click', () => run(appendColumnAtEnd))

      ctx.scroller.addEventListener('mousemove', onMove)
      ctx.scroller.addEventListener('mouseleave', onLeave)
      ctx.scroller.addEventListener('scroll', onScroll, { passive: true })

      return {
        update: (current, previous) => {
          // The table may have moved or grown under the pointer: keep the plus
          // sign against the edge it is drawn at.
          if (near) place()
          if (current.state.doc === previous.doc) return
          if (!resizing) return
          const table = dragged
          const before = draggedBefore
          endDrag()
          if (!table) return
          // After the frame the browser has laid the new widths out: measuring
          // inside the update would read the drag's own preview, not the table.
          if (widthFrame) cancelAnimationFrame(widthFrame)
          widthFrame = requestAnimationFrame(() => {
            widthFrame = 0
            declareWidths(table, before)
          })
        },
        destroy() {
          stopScaling()
          if (frame) cancelAnimationFrame(frame)
          if (widthFrame) cancelAnimationFrame(widthFrame)
          ctx.scroller.removeEventListener('mousemove', onMove)
          ctx.scroller.removeEventListener('mouseleave', onLeave)
          ctx.scroller.removeEventListener('scroll', onScroll)
          layer.remove()
        }
      }
    }
  })
}

/** The plus sign's box, in pixels; the placement centres it on the edge. */
const BUTTON = 20

function addButton(label: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'we-table-add'
  button.dataset.landmark = 'we-table-add'
  button.setAttribute('aria-label', label)
  button.hidden = true
  button.textContent = '+'
  return button
}
