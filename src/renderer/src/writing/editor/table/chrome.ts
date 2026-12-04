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
import {
  clampColumnWidths,
  declaredColumnWidths,
  renderedColumnWidths,
  setColumnWidths
} from './widths.ts'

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

/** A drag on a grip is in flight: the next document change is its width. */
let resizing = false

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
          }
          return edgeSelection(view, event as MouseEvent)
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
      let pinFrame = 0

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
          button.style.left = `${Math.round(rect.left + rect.width / 2 - base.left - BUTTON / 2)}px`
          button.style.top = `${Math.round(rect.bottom - base.top + 6)}px`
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

      /**
       * Keeps the table a drag just widened inside the measure.
       *
       * A drag writes the width of one column, and the browser then lays the
       * others out from the sheet, which can add up to more than the text column:
       * the table block scrolls sideways and the right-hand column leaves the
       * paper. The widths on screen are the only ones that exist at that moment,
       * so they are measured and pinned to the measure — every column, once, as
       * part of the drag's own undo step.
       */
      function pinToMeasure(): void {
        const page = ctx.root.querySelector<HTMLElement>('.we-page')
        if (!page) return
        const style = getComputedStyle(page)
        const measure =
          page.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
        if (!(measure > 0)) return
        for (const table of tablesOf()) {
          const rect = table.getBoundingClientRect()
          if (rect.width <= measure + 1) continue
          const rendered = renderedColumnWidths(table)
          if (rendered.length < 2) continue
          const hit = view.posAtCoords({ left: rect.left + 2, top: rect.top + 2 })
          const found = hit ? findTable(view.state.doc.resolve(hit.pos)) : null
          if (!found) continue
          // A column the drag wrote keeps the width it was dragged to; the others
          // only have the squeezed width the overflow left them with.
          const declared = declaredColumnWidths(found.node)
          const wanted = rendered.map((width, column) => declared[column] ?? width)
          const transaction = setColumnWidths(view.state, found.pos, clampColumnWidths(wanted, measure))
          if (transaction) view.dispatch(transaction)
          return
        }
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
          if (!resizing || current.state.doc === previous.doc) return
          resizing = false
          // After the frame the browser has laid the new widths out: measuring
          // inside the update would read the drag's own preview, not the table.
          if (pinFrame) cancelAnimationFrame(pinFrame)
          pinFrame = requestAnimationFrame(() => {
            pinFrame = 0
            pinToMeasure()
          })
        },
        destroy() {
          if (frame) cancelAnimationFrame(frame)
          if (pinFrame) cancelAnimationFrame(pinFrame)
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
