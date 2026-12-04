/**
 * The navigation and menu group (`docs/plan/writing-native.md`, 四): the
 * outline panel and dragging a whole section, the right-click menu, zoom, the
 * export preview.
 *
 * Nothing is implemented yet. This is the group's only entry point: the editor
 * hands it the context and takes back the hooks it wants, so the group never has
 * to edit the editor's own assembly (`../index.ts`). Its menu rows come back
 * through the editor handle's `contextMenuAt`.
 */
import type { EditorExtension, ExtensionContext } from '../extensions.ts'
import './nav.css'

export function navExtension(ctx: ExtensionContext): EditorExtension {
  void ctx
  return {}
}
