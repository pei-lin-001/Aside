/**
 * What the right-click menu holds, and where it opens.
 *
 * Two pieces of arithmetic, both without a DOM so `tests/writing/
 * writingNavMenu.test.mjs` can check them under node: the rows (the clipboard's
 * own four, then every group another feature answered with) and the corner the
 * menu grows from at the pointer.
 *
 * The rows are data — label, shortcut, whether it can run — and `run` is the
 * group's own function. Nothing here dispatches a transaction: the surface
 * (`contextMenu.ts`) owns the box and the keyboard, and the groups own what
 * their rows do.
 */
import type { EditorView } from 'prosemirror-view'

import type { ContextMenuGroup } from '../extensions.ts'
import { computePlacement, pointRect, type Bounds, type Placement, type Size } from '../floating.ts'

/** One row of the menu, whether it came from the clipboard or from a group. */
export interface MenuRow {
  id: string
  label: string
  shortcut?: string
  disabled?: boolean
  run(view: EditorView): void
}

/** A row or the hairline between two runs of rows. */
export type MenuEntry =
  | { kind: 'row'; row: MenuRow }
  | { kind: 'separator'; id: string }

/** The four clipboard commands, as the surface runs them. */
export interface ClipboardActions {
  cut(view: EditorView): void
  copy(view: EditorView): void
  paste(view: EditorView): void
  pastePlain(view: EditorView): void
}

/**
 * The clipboard rows, in the order every word processor shows them.
 *
 * ⌘X / ⌘C / ⌘V are the platform's own spelling on macOS, which is where this
 * app runs; ⇧⌘V is the plain-text paste the text group binds to that key too.
 */
const CLIPBOARD: Array<{
  id: string
  label: string
  shortcut: string
  action: keyof ClipboardActions
  /** A command that has nothing to work on when no text is selected. */
  needsSelection: boolean
}> = [
  { id: 'clipboard-cut', label: '剪切', shortcut: '⌘X', action: 'cut', needsSelection: true },
  { id: 'clipboard-copy', label: '复制', shortcut: '⌘C', action: 'copy', needsSelection: true },
  { id: 'clipboard-paste', label: '粘贴', shortcut: '⌘V', action: 'paste', needsSelection: false },
  {
    id: 'clipboard-paste-plain',
    label: '粘贴为纯文本',
    shortcut: '⇧⌘V',
    action: 'pastePlain',
    needsSelection: false
  }
]

export interface MenuInput {
  /** Whether the editor has a range selected, which is all 复制/剪切 need. */
  hasSelection: boolean
  actions: ClipboardActions
  /** Every group's rows, in group order, as `contextMenuAt` returned them. */
  groups: ContextMenuGroup[]
  /**
   * The last group: the actions the selection bubble offers (改写).
   *
   * Passed only while the reader has a range selected, so the group exists
   * exactly when its rows can act. It takes the same separator rule as every
   * other group: one hairline where it begins, none at the end of the menu.
   */
  selection?: MenuRow[]
}

/**
 * The menu, as a flat list of rows and separators.
 *
 * A group with no rows disappears whole, and so does the hairline that would
 * have stood in front of it: a menu of three groups shows two lines, never one
 * hanging under the last row. The clipboard section is always first, because
 * the four commands apply to every press.
 */
export function buildMenuEntries(input: MenuInput): MenuEntry[] {
  const sections: Array<{ id: string; rows: MenuRow[] }> = [
    {
      id: 'clipboard',
      rows: CLIPBOARD.map((entry) => ({
        id: entry.id,
        label: entry.label,
        shortcut: entry.shortcut,
        disabled: entry.needsSelection && !input.hasSelection,
        run: (view: EditorView) => input.actions[entry.action](view)
      }))
    }
  ]

  for (const group of input.groups) {
    const rows = group.items.map((item) => ({
      id: item.id,
      label: item.label,
      shortcut: item.shortcut,
      disabled: item.disabled,
      run: item.run
    }))
    if (rows.length) sections.push({ id: group.id, rows })
  }
  if (input.selection?.length) {
    sections.push({ id: 'selection', rows: input.selection })
  }

  const entries: MenuEntry[] = []
  for (const section of sections) {
    if (entries.length) entries.push({ kind: 'separator', id: `sep-${section.id}` })
    for (const row of section.rows) entries.push({ kind: 'row', row })
  }
  return entries
}

/** The space kept between the pointer and the menu, and from the window's edge. */
const MENU_GAP = 2
const MENU_MARGIN = 8

/**
 * The menu's corner at the pointer.
 *
 * Below and to the right of the press, like Word: the pointer stays on the
 * first row it opened instead of covering it. At the window's edges the same
 * arithmetic as every other panel applies — flip above when the room below is
 * short, pull back inside the pane when the box would hang over the edge — and
 * the pane is the scroll area, so the menu never slides under the toolbar.
 */
export function placeMenuAt(
  point: { x: number; y: number },
  size: Size,
  bounds: Bounds
): Placement {
  return computePlacement(pointRect(point.x, point.y), size, {
    bounds,
    prefer: 'below',
    align: 'start',
    gap: MENU_GAP,
    margin: MENU_MARGIN
  })
}
