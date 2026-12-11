/**
 * Pages shown one by one, as a view-only plugin (`docs/plan/writing-native.md`
 * ¶三「视图」).
 *
 * The document stays one continuous ProseMirror document. This plugin measures
 * where the rendered lines run out of the page's content height and puts a
 * widget there whose height carries the rest of the page, the printed bottom
 * margin, the seam between the sheets and the next page's top margin. The paper
 * itself is not drawn by the text column any more: a layer behind the text gets
 * one rounded sheet per page (`sheets.ts`), so the pages read as sheets on a desk
 * rather than as one long strip with grey seams in it. Nothing else — the schema,
 * the transactions, the file — is touched.
 *
 * Two rules keep typing cheap, and they are the whole reason this is affordable
 * on a fifty-page manuscript:
 *
 * 1. **No transaction when the breaks do not move.** A pass measures with the
 *    existing widgets in place (their heights are known numbers, subtracted
 *    from what the browser reports), computes the breaks and compares them with
 *    the ones already on the page. Typing in the middle of a paragraph almost
 *    never changes a break, so almost every keystroke dispatches nothing — and
 *    a decoration transaction over fifty pages costs about 19 ms because the
 *    browser re-lays out everything below the break.
 * 2. **The layout is never on the keystroke's path.** Typing only marks the page
 *    stale; the pass runs 120 ms after the hand stops. Structural edits (a block
 *    added or taken away, a paste, a page break) run on the next frame instead,
 *    and an input method owns the layout until its composition ends.
 *
 * The numbers are the paper's own — `pageLayout.ts` hands them to CSS, and
 * `geometry.ts` measures the sheet — so a line breaks on screen where it breaks
 * on paper.
 */
import { Plugin, PluginKey, TextSelection, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'

import type { EditorExtension, ExtensionContext } from '../extensions.ts'
import { breakHeights, computeBreaks, type PageBreak } from './breaks.ts'
import { geometryOf, geometrySignature, type PageGeometry } from './geometry.ts'
import { charBox, lineStart, measure, type MeasuredDoc } from './measure.ts'
import { sheetBoxes, sheetTail } from './sheets.ts'
import './pagination.css'

/** One break on the page: where it is, and how tall its widget has to be. */
export interface PlacedBreak {
  pos: number
  /** Height in client px (the coordinate space the measurement was made in). */
  height: number
  /**
   * A break inside a table, rather than between two blocks.
   *
   * The spacer is a row of the table and it spans `columns` columns; the head it
   * repeats is drawn under it, on the next page, where the table's own head sits
   * on the first page (`measure.ts` counts both heights).
   */
  table?: { columns: number }
}

export interface PaginationState {
  breaks: PlacedBreak[]
  decorations: DecorationSet
  /** Passes that produced a new set of breaks. */
  runs: number
  /** Wall time of the last complete pass. */
  lastMs: number
  /** Transactions this plugin dispatched, i.e. layout work the reader could feel. */
  transactions: number
}

/**
 * How long the hand has to be still before the pages are laid out again.
 *
 * Below roughly 100 ms the pass runs between the words of an ordinary sentence;
 * above about 150 ms the page under the caret visibly lagged behind the typing
 * in the spike. 120 ms is a pause in typing, not a break in it.
 */
export const TYPING_QUIET_MS = 120

/**
 * A paste or a deletion that replaces a whole block is structure, not typing:
 * the page would be wrong by more than a line until the next quiet moment, so
 * it is laid out on the next frame. A document that grew or shrank by more than
 * this many positions is treated the same way.
 */
const STRUCTURE_POSITIONS = 200

export const paginationKey = new PluginKey<PaginationState>('pagination')

export function paginationExtension(ctx: ExtensionContext): EditorExtension {
  void ctx
  return { latePlugins: [paginationPlugin()] }
}

/** The pagination plugin: decorations, and when to measure again. */
export function paginationPlugin(): Plugin<PaginationState> {
  return new Plugin<PaginationState>({
    key: paginationKey,
    state: {
      init: () => ({ breaks: [], decorations: DecorationSet.empty, runs: 0, lastMs: 0, transactions: 0 }),
      apply: (transaction, value) => {
        const meta = transaction.getMeta(paginationKey) as Partial<PaginationState> | undefined
        if (!meta) return value
        return {
          breaks: meta.breaks ?? value.breaks,
          decorations: meta.decorations ?? value.decorations,
          runs: meta.runs ?? value.runs,
          lastMs: meta.lastMs ?? value.lastMs,
          transactions: meta.transactions ?? value.transactions
        }
      }
    },
    props: {
      decorations(state: EditorState) {
        return paginationKey.getState(state)?.decorations ?? null
      },
      /**
       * The caret crosses a page in one press.
       *
       * A break is a block-level element between two characters. Moving the
       * caret with the arrow keys lets the browser put the caret *inside* that
       * element, which is not a document position; the reader then has to press
       * the key twice — the spike's second defect. The position on the other
       * side is known, so it is set directly.
       */
      handleKeyDown(view, event) {
        return crossPage(view, event)
      }
    },
    view(editor) {
      /** Whether the view shows pages at all; the e2e harness turns it off to measure typing both ways. */
      let enabled = true
      /** Set by a scheduler, cleared by the pass: a resize that changed nothing costs nothing. */
      let dirty = true
      let frame = 0
      let timer: ReturnType<typeof setTimeout> | null = null
      let lastSignature = ''
      /** Wall time of the last pass, whether or not it changed anything. */
      let lastPassMs = 0
      /** How many passes in a row have changed the breaks, so a wobble cannot loop. */
      let settleRounds = 0
      let passCount = 0

      const cancel = (): void => {
        if (frame) cancelAnimationFrame(frame)
        if (timer !== null) clearTimeout(timer)
        frame = 0
        timer = null
      }

      // --- the paper ----------------------------------------------------
      //
      // The text column keeps its geometry and paints nothing; each page's sheet
      // is a rounded block in a layer behind it, and a tail after the text grows
      // the column so the last sheet is a whole page. Both are page furniture:
      // no pointer, no selection, nothing a caret can stand in.
      const column = editor.dom.closest('.we-page')
      const layer = document.createElement('div')
      layer.className = 'pg-sheets'
      layer.setAttribute('aria-hidden', 'true')
      const tail = document.createElement('div')
      tail.className = 'pg-tail'
      tail.setAttribute('aria-hidden', 'true')
      if (column instanceof HTMLElement) {
        column.prepend(layer)
        column.append(tail)
        // The column is a transparent holder from now on; `pagination.css` takes
        // its paper, its shadow and its printed bottom padding away with this
        // class, so the only paper on screen is a sheet in the layer.
        column.classList.add('is-paged')
      }

      /**
       * Draws the sheets, and the column's growth after the text.
       *
       * Runs after every pass whether or not the breaks moved: the page count, the
       * sheet's own height and where the text ends can all change without a break
       * moving (a shorter page, a different font), and this costs style writes, not
       * a transaction.
       */
      const drawPaper = (): void => {
        if (!(column instanceof HTMLElement) || editor.isDestroyed) return
        const geometry = geometryOf(column)
        if (!geometry) return
        const top = column.getBoundingClientRect().top
        // Every box here is read off the DOM and comes in painted pixels; the page
        // grid (`geometry`) and the sheet's own style are layout lengths. One
        // conversion, here.
        const toLayout = (y: number): number => (y - top) / geometry.scale
        let flowBottom = 0
        for (const child of column.children) {
          if (child === layer || child === tail) continue
          // Only what is set in the column's own flow: a positioned overlay hung in
          // here would be page furniture of some other group, and following its box
          // would grow the column for ever.
          if (getComputedStyle(child).position !== 'static') continue
          flowBottom = Math.max(flowBottom, toLayout(child.getBoundingClientRect().bottom))
        }
        const boxes = sheetBoxes({
          // The paper's grid is where the spacer ends, not where the repeated
          // head under it ends: the head is already inside the next page.
          breakBottoms: [...editor.dom.querySelectorAll<HTMLElement>('.pg-break')].map((element) =>
            toLayout(element.getBoundingClientRect().bottom)
          ),
          pageHeight: geometry.pageHeight,
          marginTop: geometry.marginTop,
          marginBottom: geometry.marginBottom,
          seam: geometry.seam,
          flowBottom
        })
        while (layer.children.length < boxes.length) layer.append(sheetElement())
        while (layer.children.length > boxes.length) layer.lastElementChild?.remove()
        boxes.forEach((box, index) => {
          const sheet = layer.children[index] as HTMLElement
          sheet.style.top = `${box.top}px`
          sheet.style.height = `${box.bottom - box.top}px`
          const number = sheet.firstElementChild as HTMLElement | null
          const label = String(index + 1)
          if (number && number.textContent !== label) number.textContent = label
        })
        tail.style.height = `${sheetTail(boxes, flowBottom)}px`
      }

      const run = (): void => {
        cancel()
        if (editor.isDestroyed || !dirty) return
        dirty = false
        // An input method owns the layout until it is done with it.
        if (editor.composing) return
        passCount += 1
        if (!enabled) {
          // Pagination off is one sheet: the same page, with nothing broken out
          // of it. The paper still has to follow the column's new height.
          drawPaper()
          return
        }
        const before = paginationKey.getState(editor.state)
        lastPassMs = paginate(editor)
        lastSignature = geometrySignature(currentGeometry(editor))
        drawPaper()
        // A pass that moved a break measured the column with the *previous*
        // breaks in it. The next one measures the page it just drew (and reads
        // each page's first line off the widget above it); when it is the same
        // page, nothing is dispatched and this loop stops on its own.
        const after = paginationKey.getState(editor.state)
        if (before && after && after.breaks !== before.breaks && settleRounds < 4) {
          settleRounds += 1
          nextFrame()
          return
        }
        settleRounds = 0
      }

      const nextFrame = (): void => {
        dirty = true
        if (!frame) frame = requestAnimationFrame(run)
      }

      const afterTyping = (): void => {
        dirty = true
        if (timer !== null) clearTimeout(timer)
        if (frame) {
          cancelAnimationFrame(frame)
          frame = 0
        }
        timer = setTimeout(run, TYPING_QUIET_MS)
      }

      const onCompositionEnd = (): void => {
        // The composition's own transactions were skipped while it ran; this is
        // the first moment the page can hold what was written.
        nextFrame()
      }
      const onResize = (): void => {
        if (geometrySignature(currentGeometry(editor)) !== lastSignature) nextFrame()
      }

      const observer = new ResizeObserver(onResize)
      observer.observe(editor.dom)
      if (column) observer.observe(column)
      editor.dom.addEventListener('compositionend', onCompositionEnd)
      window.addEventListener('resize', onResize)
      nextFrame()

      const hook = (window as { api?: { e2e?: unknown } }).api?.e2e
      if (hook) {
        ;(window as unknown as { __asidePagination?: unknown }).__asidePagination = {
          pages: () => (paginationKey.getState(editor.state)?.breaks.length ?? 0) + 1,
          breaks: () => (paginationKey.getState(editor.state)?.breaks ?? []).map((item) => item.pos),
          transactions: () => paginationKey.getState(editor.state)?.transactions ?? 0,
          lastMs: () => lastPassMs,
          rounds: () => settleRounds,
          passes: () => passCount,
          caret: () => ({ from: editor.state.selection.from, to: editor.state.selection.to }),
          /** The boxes of the characters either side of a position (client px). */
          charBoxes: (positions: number[]) => positions.map((pos) => charBoxesOf(editor, pos)),
          setEnabled: (on: boolean) => {
            enabled = on
            dirty = true
            if (on) {
              nextFrame()
              return
            }
            cancel()
            const state = paginationKey.getState(editor.state)
            if (state?.breaks.length) {
              editor.dispatch(
                editor.state.tr.setMeta(paginationKey, {
                  breaks: [],
                  decorations: DecorationSet.empty,
                  transactions: state.transactions
                } satisfies Partial<PaginationState>)
              )
            }
            drawPaper()
          }
        }
      }

      return {
        /**
         * The only thing a transaction can change here is where the words are.
         *
         * Nothing is measured while the hand is moving: the pass runs when the
         * typing pauses. A paper that changed width is not a transaction at all
         * — the `ResizeObserver` above is what sees that — so the keystroke's path
         * reads no geometry.
         */
        update(_view, previous) {
          if (editor.isDestroyed) return
          if (editor.state.doc.eq(previous.doc)) return
          // An input method's own transactions are not layout changes yet.
          if (editor.composing) return
          const before = previous.doc
          const after = editor.state.doc
          const structural =
            before.childCount !== after.childCount ||
            Math.abs(after.nodeSize - before.nodeSize) > STRUCTURE_POSITIONS
          if (structural) nextFrame()
          else afterTyping()
        },
        destroy() {
          cancel()
          observer.disconnect()
          editor.dom.removeEventListener('compositionend', onCompositionEnd)
          window.removeEventListener('resize', onResize)
          layer.remove()
          tail.remove()
          // Back to a plain sheet: the HistoryPanel's paper is the same element
          // class, and the editor's column may outlive this plugin.
          if (column instanceof HTMLElement) column.classList.remove('is-paged')
          if (hook) delete (window as unknown as { __asidePagination?: unknown }).__asidePagination
        }
      }
    }
  })
}

/**
 * Moves the caret over a page break in one press.
 *
 * Only the sideways keys: a line of text ends at the seam and the next one
 * begins on the page below it, so "the next character" is a position this plugin
 * knows exactly. Vertical movement is the browser's own column arithmetic and is
 * left alone (the caret follows the page it can see).
 */
function crossPage(view: EditorView, event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return false
  const { selection } = view.state
  if (!selection.empty) return false
  const breaks = paginationKey.getState(view.state)?.breaks
  if (!breaks?.length) return false
  const head = selection.head
  const at = event.key === 'ArrowRight' ? head + 1 : head
  if (!breaks.some((item) => item.pos === at)) return false
  const target = event.key === 'ArrowRight' ? head + 1 : head - 1
  if (target < 0 || target > view.state.doc.content.size) return false
  event.preventDefault()
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, target)))
  return true
}

/** One pass: measure the column, decide the breaks, dispatch only if they moved. */
export function paginate(editor: EditorView): number {
  const started = performance.now()
  const page = editor.dom.closest('.we-page')
  if (!(page instanceof HTMLElement)) return 0
  const geometry = geometryOf(page)
  if (!geometry) return 0
  const measured = measure(editor, lineHeightOf(editor, geometry))
  if (!measured || !measured.blocks.length) return 0

  // Where the breaks of the previous pass actually are, by position: a widget's
  // own box is the exact answer, and the grid is laid out on it.
  const previousBreaks = paginationKey.getState(editor.state)?.breaks ?? []
  const placedTops = new Map<number, number>()
  previousBreaks.forEach((item, index) => {
    const top = measured.breakTops[index]
    if (top !== undefined) placedTops.set(item.pos, top)
  })
  const placed = placeBreaks(editor, measured, geometry, placedTops)
  const previous = paginationKey.getState(editor.state)
  const before = previous?.breaks ?? []
  // A pixel of slack: the browser's own layout rounds differently from pass to
  // pass, and a widget nudged by half a pixel must not dispatch a transaction.
  const same =
    before.length === placed.length &&
    placed.every(
      (item, index) =>
        item.pos === before[index].pos && Math.abs(item.height - before[index].height) <= 0.75
    )
  const ms = performance.now() - started
  if (same) return ms

  editor.dispatch(
    editor.state.tr.setMeta(paginationKey, {
      breaks: placed,
      decorations: breakSet(editor, placed),
      lastMs: ms,
      runs: (previous?.runs ?? 0) + 1,
      transactions: (previous?.transactions ?? 0) + 1
    } satisfies Partial<PaginationState>)
  )
  return ms
}

/**
 * The breaks, in document positions with the height each widget needs.
 *
 * A line whose first position cannot be read back from the DOM is not guessed
 * at: the block moves to the next page whole, which costs paper but never cuts
 * a line in two.
 */
function placeBreaks(
  editor: EditorView,
  measured: MeasuredDoc,
  geometry: PageGeometry,
  placedTops: ReadonlyMap<number, number>
): PlacedBreak[] {
  const settled: Array<{ pos: number; pageBreak: PageBreak; table?: PlacedBreak['table'] }> = []
  for (const pageBreak of computeBreaks(measured.blocks, geometry.contentHeight)) {
    const block = measured.blocks[pageBreak.block]
    if (!block) continue
    const resolved = positionOf(editor, measured, pageBreak)
    // Falling back to the block's own start keeps the reader's page whole.
    const entry =
      resolved === null ? { block: pageBreak.block, after: false, line: -1, top: block.boxTop ?? block.top } : pageBreak
    const pos = resolved ?? block.pos
    // Two rules landing on the same line would stack two widgets there: one
    // page end is one break.
    const previous = settled[settled.length - 1]
    if (previous && (Math.abs(previous.pageBreak.top - entry.top) <= 0.5 || previous.pos === pos)) continue
    // A break that already has a widget reports its own place; that number is
    // what the page grid is laid out on.
    const known = placedTops.get(pos)
    const placedBreak = {
      pos,
      pageBreak: known === undefined ? entry : { ...entry, top: known },
      table: tableOf(editor, block, pageBreak)
    }
    settled.push(placedBreak)
  }
  const heights = breakHeights(
    settled.map((item) => item.pageBreak),
    anchorOf(measured),
    geometry.contentHeight,
    geometry.gapHeight
  )
  return settled.map((item, index) => ({
    pos: item.pos,
    height: heights[index],
    ...(item.table ? { table: item.table } : {})
  }))
}

/**
 * The head a table break repeats, and how wide the spacer row above it is.
 *
 * Only a row break has a head to repeat: a break before a whole table repeats
 * nothing, and a line break inside a paragraph has no table at all.
 */
function tableOf(
  editor: EditorView,
  block: MeasuredDoc['blocks'][number],
  pageBreak: PageBreak
): PlacedBreak['table'] | undefined {
  if (pageBreak.row === undefined) return undefined
  const row = block.rows?.[pageBreak.row]
  if (!row) return undefined
  return { columns: columnsOf(editor, row.pos) }
}

/** How many columns the table around `rowPos` has, colspans counted. */
function columnsOf(editor: EditorView, rowPos: number): number {
  let columns = 0
  editor.state.doc.resolve(rowPos).parent.firstChild?.forEach((cell) => {
    columns += Number(cell.attrs.colspan) || 1
  })
  return Math.max(1, columns)
}

/**
 * The top of the first page's content, in the same coordinates the breaks are
 * measured in.
 *
 * A line's own box sits a few pixels below the block's border box (the font's
 * ascent), so a block with lines is described in *line* coordinates. Anchoring
 * the page grid on a block's border box would put every page a hair above the
 * grid — once, on the first page, and every page below it would drift with it.
 */
function anchorOf(measured: MeasuredDoc): number {
  for (const block of measured.blocks) {
    if (block.lines.length) return block.lines[0].top
  }
  return measured.blocks[0].top
}

function positionOf(editor: EditorView, measured: MeasuredDoc, pageBreak: PageBreak): number | null {
  const block = measured.blocks[pageBreak.block]
  if (!block) return null
  if (pageBreak.after) return block.end
  if (pageBreak.row !== undefined) return block.rows?.[pageBreak.row]?.pos ?? null
  if (pageBreak.line < 0) return block.pos
  const line = block.lines[pageBreak.line]
  if (!line) return null
  return lineStart(editor, block, line, measured.lineHeight)
}

/**
 * The widgets themselves.
 *
 * A widget is a spacer and nothing else: its height carries the rest of the page,
 * the printed bottom margin, the seam and the next page's top margin, so the text
 * below it starts on the page the sheet layer draws there (`sheets.ts`).
 *
 * `side: -1` puts the caret at the break's position on the *next* page — a
 * caret cannot be placed in the gap — and the widget is skipped by the
 * selection entirely. `pointer-events: none` keeps a press from landing in the
 * seam.
 *
 * A table break is two rows of the table it interrupts, not one element: the
 * spacer is a row (so the table's columns and its layout survive the break) and
 * the head it repeats is the row below it. Splitting them is also what makes the
 * repeated head line up with the body by construction — it is the same table.
 */
function breakSet(editor: EditorView, placed: readonly PlacedBreak[]): DecorationSet {
  if (!placed.length) return DecorationSet.empty
  const decorations: Decoration[] = []
  for (const item of placed) {
    decorations.push(
      Decoration.widget(item.pos, () => breakElement(item), {
        side: -1,
        key: `page-break-${item.pos}-${Math.round(item.height)}`,
        stopEvent: () => true
      })
    )
    if (!item.table) continue
    // `side: 1` on the same position puts the head after the spacer without
    // depending on the order two widgets at one position are rendered in.
    headRowsOf(editor, item.pos).forEach((head, index) => {
      decorations.push(
        Decoration.widget(item.pos, () => repeatedHead(head), {
          side: 1,
          key: `page-table-head-${item.pos}-${index}`,
          stopEvent: () => true
        })
      )
    })
  }
  return DecorationSet.empty.add(editor.state.doc, decorations)
}

/**
 * The spacer a break draws: the rest of the content area, the printed bottom
 * margin, the seam, then the next page's top margin.
 *
 * Inside a table the spacer is a row, and the head the break repeats is drawn
 * under it, so the row carries only what is left of the break's height.
 *
 * The height is a layout length and the style it is written into is a layout
 * length too: the zoom paints the whole sheet larger by its own transform, so a
 * conversion here would paint the page at the wrong size.
 */
function breakElement(item: PlacedBreak): HTMLElement {
  if (item.table) return tableSpacer(item)
  const element = document.createElement('div')
  element.className = 'pg-break'
  element.setAttribute('aria-hidden', 'true')
  element.setAttribute('contenteditable', 'false')
  element.style.height = `${item.height}px`
  return element
}

/**
 * A page break inside a table: one row of its own, as tall as the break minus the
 * head repeated under it.
 *
 * It spans every column, so the table keeps the widths it had; it draws no cell
 * and carries nothing a caret could stand on.
 */
function tableSpacer(item: PlacedBreak): HTMLElement {
  const row = document.createElement('tr')
  row.className = 'pg-break pg-table-break'
  row.setAttribute('aria-hidden', 'true')
  row.setAttribute('contenteditable', 'false')
  const cell = document.createElement('td')
  cell.colSpan = item.table?.columns ?? 1
  // The head the break repeats is drawn under this row, inside the next page: it
  // does not come out of the break's own height.
  cell.style.height = `${item.height}px`
  row.append(cell)
  return row
}

/**
 * The head rows a table break repeats, read off the table it interrupts.
 *
 * The document is the source of truth for which rows are a head (`measure.ts`
 * counts them); the DOM is where the cells are, because a copy of a row of this
 * very table is what lines up with its columns.
 */
function headRowsOf(editor: EditorView, pos: number): HTMLElement[] {
  const row = editor.nodeDOM(pos)
  const table = row instanceof HTMLElement ? row.closest('table') : null
  if (!table) return []
  const heads: HTMLElement[] = []
  for (const candidate of table.querySelectorAll('tr')) {
    if (candidate.classList.contains('pg-table-break') || candidate.classList.contains('pg-table-head')) break
    if (![...candidate.children].every((cell) => cell.tagName === 'TH')) break
    heads.push(candidate as HTMLElement)
  }
  return heads
}

/**
 * One repeated head row: a copy of the table's own, page furniture.
 *
 * Not editable, not selectable, not pressable, and not in the document — the
 * paragraph it shows is a picture of the head, so a reader cannot type into it
 * and the row count in `document.json` does not change.
 */
function repeatedHead(head: HTMLElement): HTMLElement {
  const row = head.cloneNode(true) as HTMLElement
  row.classList.add('pg-table-head')
  row.setAttribute('aria-hidden', 'true')
  row.setAttribute('contenteditable', 'false')
  // The grips are the live table's own decoration; a copy of one would be a
  // second handle on the same column with no drag behind it.
  row.querySelectorAll('.we-table-grip, .column-resize-handle').forEach((grip) => grip.remove())
  return row
}

/**
 * One page's sheet: the paper, and the number at its foot.
 *
 * The number is page furniture — a reader needs it, a caret never stands in it
 * and a selection never carries it — so it lives in the sheet, outside the
 * editable document, and is not selectable (`pagination.css`).
 */
function sheetElement(): HTMLElement {
  const sheet = document.createElement('div')
  sheet.className = 'pg-sheet'
  sheet.dataset.landmark = 'we-page'
  const number = document.createElement('span')
  number.className = 'pg-num'
  sheet.append(number)
  return sheet
}

function currentGeometry(editor: EditorView): PageGeometry | null {
  const page = editor.dom.closest('.we-page')
  return page instanceof HTMLElement ? geometryOf(page) : null
}

/** One line of body text, in client px: the tolerance for reading a position back. */
function lineHeightOf(editor: EditorView, geometry: PageGeometry): number {
  const style = getComputedStyle(editor.dom)
  const declared = parseFloat(style.lineHeight)
  if (declared > 0) return declared * geometry.scale
  return (parseFloat(style.fontSize) || 16) * 1.5 * geometry.scale
}

/** The boxes of the characters before and after `pos` (see `measure.ts`). */
function charBoxesOf(editor: EditorView, pos: number) {
  return { before: charBox(editor, pos, false), after: charBox(editor, pos, true) }
}
