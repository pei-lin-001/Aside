/**
 * The mount points a feature group hangs itself on.
 *
 * The writing editor is assembled in `index.ts` (the plugin list, the node
 * views, the format bar, the context menu) and five groups work on it at the
 * same time: images, tables, text and paste, navigation and menus, pagination.
 * Every one of them needs to add a plugin, replace a node view or take over a
 * toolbar action, and nothing else; making them edit the same list would mean
 * each one waits for the others' file.
 *
 * So the assembly happens once, here: each group exports one `EditorExtension`
 * built from the `ExtensionContext` handed to it, and `mergeExtensions` folds
 * the five into the shapes `index.ts` needs. The order of the groups is fixed
 * in `index.ts` (image, table, text, nav, pagination) so that two runs of the
 * same build produce the same editor.
 */
import type { Schema } from 'prosemirror-model'
import type { Plugin } from 'prosemirror-state'
import type { EditorView, NodeViewConstructor } from 'prosemirror-view'

import type { WritingEditorOptions } from './api.ts'
import type { BarAction } from './formatBar.ts'

/** What a group is handed once, before the editor exists. */
export interface ExtensionContext {
  schema: Schema
  options: WritingEditorOptions
  /** The editor's outer element (the pane the sheet scrolls in). */
  root: HTMLElement
  /** The element the sheet scrolls inside. */
  scroller: HTMLElement
  /**
   * The view, once there is one.
   *
   * Plugins, node views and node types are needed to *build* the view, so the
   * context is handed out before it exists: an extension that reads `view()`
   * while being built gets an error naming this contract instead of a
   * `undefined` that surfaces later as a missing selection.
   */
  view(): EditorView
  /**
   * Every group's rows for a right-click at `pos`, in group order. Same
   * contract as `view()`: callable only once the editor has been built.
   */
  contextMenuAt(pos: number, target: HTMLElement): ContextMenuGroup[]
  /**
   * Asks the layer over the page to act on the selection the reader had —
   * `'rewrite'` opens the request row exactly as the chip's 改写 does.
   *
   * A menu row cannot press the chip: the press that opened the menu already
   * dismissed it (`selection.ts` hides the chip on any press outside it). So the
   * row calls this instead, and the action is read from the editor's own
   * selection rather than from the DOM one, which the press has collapsed. An
   * empty selection does nothing.
   */
  selectionAction(kind: 'rewrite'): void
}

/** One row of the right-click menu, drawn by whoever owns the menu surface. */
export interface ContextMenuItem {
  id: string
  label: string
  shortcut?: string
  disabled?: boolean
  run(view: EditorView): void
}

/** A titled run of rows; groups keep their order and their own separators. */
export interface ContextMenuGroup {
  id: string
  items: ContextMenuItem[]
}

export interface EditorExtension {
  /**
   * Plugins that read keys before the base keymap does: they are added after
   * the input rules and before `manuscriptKeymap`. A key a group does not want
   * must return `false`, or the editor loses the binding for everyone.
   */
  plugins?: Plugin[]
  /** Plugins at the very end of the list, for decorations laid over the page (pagination). */
  latePlugins?: Plugin[]
  /** Node views by node name; one here wins over the editor's own for the same name. */
  nodeViews?: Record<string, NodeViewConstructor>
  /** A toolbar item this group handles. `true` means "handled, run nothing else". */
  barActions?: Partial<Record<BarAction, (view: EditorView) => boolean>>
  /** Rows for the menu at the position the reader right-clicked. */
  contextMenu?: (view: EditorView, pos: number, target: HTMLElement) => ContextMenuGroup[]
  /** Releases what the group owns; called once, when the editor is torn down. */
  destroy?(): void
}

/** The five extensions folded into what the editor's assembly consumes. */
export interface MergedExtensions {
  plugins: Plugin[]
  latePlugins: Plugin[]
  nodeViews: Record<string, NodeViewConstructor>
  /** Asks the groups in order; the first one to return `true` handled the action. */
  barAction(action: BarAction, view: EditorView): boolean
  /** Every group's rows, in group order. */
  contextMenu(view: EditorView, pos: number, target: HTMLElement): ContextMenuGroup[]
  destroy(): void
}

/**
 * Folds the groups into one set of hooks.
 *
 * Pure: it reads the extensions and returns new arrays and objects, keeping
 * none of their input and calling nothing but `barAction`, `contextMenu` and
 * `destroy` later. A group that returns `{}` (every one of them, today) changes
 * nothing about the editor.
 */
export function mergeExtensions(list: readonly EditorExtension[]): MergedExtensions {
  const plugins: Plugin[] = []
  const latePlugins: Plugin[] = []
  const nodeViews: Record<string, NodeViewConstructor> = {}
  const barActions: Array<Partial<Record<BarAction, (view: EditorView) => boolean>>> = []
  const menus: Array<NonNullable<EditorExtension['contextMenu']>> = []

  for (const extension of list) {
    if (extension.plugins) plugins.push(...extension.plugins)
    if (extension.latePlugins) latePlugins.push(...extension.latePlugins)
    // Later groups override earlier ones for the same node name, which is the
    // same rule as spreading them over the editor's defaults in order.
    if (extension.nodeViews) Object.assign(nodeViews, extension.nodeViews)
    if (extension.barActions) barActions.push(extension.barActions)
    if (extension.contextMenu) menus.push(extension.contextMenu)
  }

  return {
    plugins,
    latePlugins,
    nodeViews,
    barAction(action, view) {
      for (const handlers of barActions) {
        const handler = handlers[action]
        // `=== true`, not truthiness: a group that returns nothing must not be
        // read as having handled the action, or the button stops working.
        if (handler && handler(view) === true) return true
      }
      return false
    },
    contextMenu(view, pos, target) {
      const groups: ContextMenuGroup[] = []
      for (const menu of menus) groups.push(...menu(view, pos, target))
      return groups
    },
    destroy() {
      for (const extension of list) extension.destroy?.()
    }
  }
}
