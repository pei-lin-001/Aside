/**
 * The table group (`docs/plan/writing-native.md`, 四): column widths by drag,
 * the plus signs that add a row or a column, whole-row and whole-column
 * selection, the three-line table, pasted spreadsheet tables.
 *
 * Nothing is implemented yet. This is the group's only entry point: the editor
 * hands it the context and takes back the hooks it wants, so the group never has
 * to edit the editor's own assembly (`../index.ts`).
 */
import type { EditorExtension, ExtensionContext } from '../extensions.ts'
import './table.css'

export function tableExtension(ctx: ExtensionContext): EditorExtension {
  void ctx
  return {}
}
