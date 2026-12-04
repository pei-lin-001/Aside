/**
 * The pagination group (`docs/plan/writing-native.md`, 四): pages shown one by
 * one, page breaks, a table's head repeated across a break, page numbers, and
 * paragraph alignment and indents.
 *
 * Nothing is implemented yet. This is the group's only entry point: the editor
 * hands it the context and takes back the hooks it wants, so the group never has
 * to edit the editor's own assembly (`../index.ts`). Page geometry is drawn by
 * decorations, which is why the hooks include a `latePlugins` slot at the end of
 * the plugin list.
 */
import type { EditorExtension, ExtensionContext } from '../extensions.ts'
import './pagination.css'

export function paginationExtension(ctx: ExtensionContext): EditorExtension {
  void ctx
  return {}
}
