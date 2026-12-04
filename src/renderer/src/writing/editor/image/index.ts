/**
 * The image group (`docs/plan/writing-native.md`, 四): resize handles, dragging
 * a figure to another place, alignment, replacing a picture, subfigures, the
 * press that opens the original.
 *
 * Nothing is implemented yet. This is the group's only entry point: the editor
 * hands it the context and takes back the hooks it wants, so the group never has
 * to edit the editor's own assembly (`../index.ts`).
 */
import type { EditorExtension, ExtensionContext } from '../extensions.ts'
import './image.css'

export function imageExtension(ctx: ExtensionContext): EditorExtension {
  void ctx
  return {}
}
