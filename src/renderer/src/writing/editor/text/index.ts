/**
 * The text and paste group (`docs/plan/writing-native.md`, 四): find and
 * replace, the word count, cleaning up pasted formatting, pasting as plain
 * text, restarting or continuing a list's numbering, the input-method edges.
 *
 * Nothing is implemented yet. This is the group's only entry point: the editor
 * hands it the context and takes back the hooks it wants, so the group never has
 * to edit the editor's own assembly (`../index.ts`).
 */
import type { EditorExtension, ExtensionContext } from '../extensions.ts'
import './text.css'

export function textExtension(ctx: ExtensionContext): EditorExtension {
  void ctx
  return {}
}
