/**
 * The right-click menu, and the plugin that opens it.
 *
 * The audit (`docs/plan/writing-friction.md`, 7) found no menu at all on a
 * press of the right button: the renderer had no `contextmenu` handler. This is
 * that handler, and the one surface every feature group's rows are drawn on:
 * the clipboard commands are the menu's own, and what a picture, a table, a
 * formula or a list offers is asked from the group that owns it
 * (`ctx.contextMenuAt`, assembled in `../index.ts`). The rows themselves are
 * decided in `menu.ts`, which has no DOM and is tested without one.
 *
 * A press outside the selection moves the caret there first, as Word does, so
 * the rows that appear are about the place the pointer is. A press on a picture
 * selects the figure instead: the picture's rows are about the picture, and the
 * group that answers them reads the selection.
 *
 * Keyboard and lifetime follow the bar's other floating surfaces: ↑/↓ walk the
 * rows, Enter runs the highlighted one, Esc closes, and a press elsewhere, a
 * scroll, a resize or a window that loses focus closes it too. The menu is
 * `position: fixed` on `body`, so scrolling the sheet does not drag it along.
 *
 * A press with words selected ends with a group of its own — 改写, which asks the
 * layer over the page for the request row the selection chip opens. The row
 * calls `ctx.selectionAction`; the chip itself is gone by then.
 */
import { NodeSelection, Plugin, TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

import type { ExtensionContext } from '../extensions.ts'
import { paneBounds } from '../floating.ts'
import { figureFromTarget } from '../image/figure.ts'
import { plainTextTransaction } from '../text/paste.ts'
import {
  buildMenuEntries,
  placeMenuAt,
  type ClipboardActions,
  type MenuEntry,
  type MenuRow
} from './menu.ts'
import './nav.css'

export interface ContextMenu {
  plugin: Plugin
  destroy(): void
}

/** The rows the menu draws, keyed back to what pressing them does. */
const PRESS: unique symbol = Symbol('menu-press')

interface MenuButton extends HTMLButtonElement {
  [PRESS]?: () => void
}

function rowFor(entry: Extract<MenuEntry, { kind: 'row' }>): MenuButton {
  const row = document.createElement('button') as MenuButton
  row.type = 'button'
  row.className = 'we-menu-item'
  row.setAttribute('role', 'menuitem')
  row.dataset.row = entry.row.id
  const text = document.createElement('span')
  text.className = 'we-menu-text'
  text.textContent = entry.row.label
  row.append(text)
  if (entry.row.shortcut) {
    const hint = document.createElement('span')
    hint.className = 'we-menu-hint'
    hint.textContent = entry.row.shortcut
    row.append(hint)
  }
  row.disabled = entry.row.disabled === true
  return row
}

export function createContextMenu(ctx: ExtensionContext): ContextMenu {
  const panel = document.createElement('div')
  panel.className = 'we-menu we-menu-context'
  panel.dataset.landmark = 'we-context-menu'
  panel.setAttribute('role', 'menu')
  // The panel is where the keyboard lives while the menu is up: the rows are
  // focused one at a time from here, so a press on the page cannot reach the
  // editor's own keymap first.
  panel.tabIndex = -1
  panel.hidden = true
  document.body.append(panel)

  let rows: MenuButton[] = []
  let active: MenuButton | null = null
  /** True between `show` and `close`: the listeners below are installed then. */
  let open = false
  /** The editor the menu is standing over, so Esc can give the keyboard back. */
  let openedFor: EditorView | null = null

  function setActive(row: MenuButton | null): void {
    if (active === row) return
    active?.classList.remove('is-active')
    active = row
    active?.classList.add('is-active')
  }

  /** The next row in the given direction, stepping over the ones that cannot run. */
  function move(step: 1 | -1): void {
    const usable = rows.filter((row) => !row.disabled)
    if (!usable.length) return
    const at = active ? usable.indexOf(active) : -1
    const next = at < 0 ? (step > 0 ? 0 : usable.length - 1) : (at + step + usable.length) % usable.length
    setActive(usable[next])
  }

  function fire(row: MenuButton): void {
    const press = row[PRESS]
    if (!press || row.disabled) return
    // The surface goes first: the command may move the caret or open another
    // panel, and a menu left standing over the page would hide it.
    close()
    press()
  }

  /** A press that is not on the menu closes it: the reader has moved on. */
  function onPointerDown(event: PointerEvent): void {
    if (panel.contains(event.target as Node)) return
    close()
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      dismiss()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      move(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      if (active) fire(active)
      return
    }
    // Tab is not a walk through a menu; it leaves, like Esc does for the bar.
    if (event.key === 'Tab') {
      event.stopPropagation()
      dismiss()
    }
  }

  /**
   * Closes and gives the keyboard back to the page: a reader who pressed Esc to
   * get rid of the menu must still be able to type where the caret is. A press
   * outside, a blur or a scroll closes without this — those are about another
   * place, and pulling focus back would fight them.
   */
  function dismiss(): void {
    const target = openedFor
    close()
    target?.focus()
  }

  function close(): void {
    if (!open) return
    open = false
    panel.hidden = true
    panel.replaceChildren()
    rows = []
    active = null
    openedFor = null
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('keydown', onKeyDown, true)
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('blur', close)
    window.removeEventListener('resize', close)
  }

  function onScroll(event: Event): void {
    // A tall menu scrolls inside itself; that is the menu being read, not the
    // page moving away underneath it.
    if (event.target instanceof Node && panel.contains(event.target)) return
    close()
  }

  /** The rows and hairlines, in the order `menu.ts` laid them out. */
  function fill(entries: MenuEntry[]): void {
    const children: Array<MenuButton | HTMLElement> = []
    for (const entry of entries) {
      if (entry.kind === 'separator') {
        const line = document.createElement('div')
        line.className = 'we-menu-sep'
        line.setAttribute('role', 'separator')
        children.push(line)
        continue
      }
      const row = rowFor(entry)
      row[PRESS] = () => entry.row.run(ctx.view())
      row.addEventListener('click', () => fire(row))
      children.push(row)
    }
    panel.replaceChildren(...children)
    rows = children.filter((child): child is MenuButton => child instanceof HTMLButtonElement)
  }

  /**
   * The last group: the one action the selection bubble offers today, reached
   * through the same door the chip uses.
   *
   * The menu cannot press the chip itself: the press that opened the menu
   * dismissed it (`selection.ts` hides the chip on any press outside it), and the
   * action reads the editor's selection rather than the DOM one the press has
   * collapsed. The row is offered only while that selection is a range.
   */
  const selectionRows = (): MenuRow[] => [
    {
      id: 'selection-rewrite',
      label: '改写',
      run: () => ctx.selectionAction('rewrite')
    }
  ]

  /** Where the menu's entrance grows from: the pointer's own column and row. */
  function setOrigin(x: number, y: number, side: string): void {
    const rect = panel.getBoundingClientRect()
    panel.style.setProperty('--origin-x', `${Math.round(Math.min(Math.max(x, 0), rect.width))}px`)
    panel.style.setProperty('--origin-y', side === 'above' ? `${Math.round(rect.height)}px` : '0px')
  }

  function show(view: EditorView, event: MouseEvent, pos: number): void {
    close()
    const target = event.target instanceof HTMLElement ? event.target : null
    // A range of words, not merely a non-empty selection: pressing a picture or
    // a table selects a node, and 改写 has no passage to rewrite there. 复制/剪切
    // still apply — the node itself is what they would carry.
    const selection = view.state.selection
    const hasSelection = !selection.empty
    const hasText = selection instanceof TextSelection && hasSelection
    const entries = buildMenuEntries({
      hasSelection,
      actions,
      groups: ctx.contextMenuAt(pos, target ?? view.dom),
      selection: hasText ? selectionRows() : undefined
    })
    fill(entries)
    // The height of a previous menu must not decide this one's placement.
    panel.style.maxHeight = ''
    panel.hidden = false
    // The pane's own top edge, not the editor element's bottom: `ctx.root` is
    // the whole writing page here, and its bottom is the window's, which would
    // leave the menu a strip of nothing to open into.
    const bounds = paneBounds(ctx.scroller, 0)
    const placement = placeMenuAt(
      { x: event.clientX, y: event.clientY },
      { width: panel.offsetWidth, height: panel.offsetHeight },
      bounds
    )
    panel.dataset.side = placement.side
    panel.style.maxHeight = `${placement.maxHeight}px`
    panel.style.top = `${placement.top}px`
    panel.style.left = `${placement.left}px`
    panel.style.overflowY =
      panel.offsetHeight > placement.maxHeight ? 'auto' : ''
    setOrigin(event.clientX - placement.left, event.clientY - placement.top, placement.side)
    open = true
    openedFor = view
    panel.focus({ preventScroll: true })
    // The first row is where ↓/↑ walk from, and where a reader who right-clicked
    // already is.
    move(1)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
  }

  // The clipboard commands are the platform's where the platform allows them:
  // a copy/cut command is the editor's own trusted `copy`/`cut` event, which
  // ProseMirror answers with the slice it has (marks, formulas and all). Paste is
  // the exception — Electron's renderer refuses `document.execCommand('paste')`
  // (it answers `false` and nothing lands), and there is no clipboard channel in
  // the preload. So the flavours are read through `navigator.clipboard.read()`
  // and handed to the editor's own paste path as a synthesized `ClipboardEvent`:
  // the same `transformPastedHTML` and `handlePaste` a ⌘V reaches, so both doors
  // write the same document. The event is the app's; its content is the real
  // clipboard.
  async function clipboardData(): Promise<DataTransfer | null> {
    const items = await navigator.clipboard.read()
    const data = new DataTransfer()
    let filled = false
    for (const item of items) {
      for (const type of item.types) {
        const blob = await item.getType(type)
        if (type === 'text/plain' || type === 'text/html') {
          const text = await blob.text()
          if (!text) continue
          data.setData(type, text)
        } else {
          // A picture on the clipboard is a file to the editor's paste handler,
          // which stores it and inserts the figure, as it does for ⌘V.
          data.items.add(new File([blob], 'clipboard', { type }))
        }
        filled = true
      }
    }
    return filled ? data : null
  }

  const actions: ClipboardActions = {
    cut(view: EditorView) {
      view.focus()
      document.execCommand('cut')
    },
    copy(view: EditorView) {
      view.focus()
      document.execCommand('copy')
    },
    paste(view: EditorView) {
      view.focus()
      const target = view
      // A window without the async clipboard is a window where this row cannot
      // know what the paste would be; it does nothing rather than guess.
      if (!navigator.clipboard?.read) return
      void clipboardData()
        .then((data) => {
          if (!data || target.isDestroyed) return
          target.dom.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
          )
        })
        // An empty clipboard or a refused read is nothing to report: the menu
        // row simply did not write.
        .catch(() => undefined)
    },
    pastePlain(view: EditorView) {
      view.focus()
      const target = view
      void navigator.clipboard
        .readText()
        .then((text) => {
          if (!text || target.isDestroyed) return
          const transaction = plainTextTransaction(target.state, text)
          if (!transaction) return
          target.dispatch(transaction.setMeta('paste', true))
        })
        .catch(() => undefined)
    }
  }

  /**
   * A press outside the selection puts the caret where the pointer is; a press
   * on a picture selects the figure, so the picture's rows are about it.
   */
  function selectFor(view: EditorView, pos: number, target: EventTarget | null): void {
    const element = target instanceof Element ? target : null
    const figure = figureFromTarget(view, element)
    if (figure) {
      const current = view.state.selection
      if (current instanceof NodeSelection && current.from === figure.from) return
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, figure.from)))
      return
    }
    const current = view.state.selection
    if (!current.empty && pos >= current.from && pos <= current.to) return
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos))))
  }

  const plugin = new Plugin({
    props: {
      handleDOMEvents: {
        contextmenu(view: EditorView, event: Event): boolean {
          const press = event as MouseEvent
          const at = view.posAtCoords({ left: press.clientX, top: press.clientY })
          if (!at) return false
          // The browser's own menu is never the one the reader gets.
          press.preventDefault()
          selectFor(view, at.pos, press.target)
          show(view, press, at.pos)
          return true
        }
      }
    }
  })

  return {
    plugin,
    destroy() {
      close()
      panel.remove()
    }
  }
}
