/**
 * The nav group's keys, without a DOM.
 *
 * Split from `index.ts` for the reason the text group's `keys.ts` is: node
 * cannot import a stylesheet, and the key behaviour — which key belongs to the
 * list and which to the paragraph — is exactly what has to be testable without
 * an editor window. `../extensions.ts` folds `navPlugins` into the editor.
 */
import { keymap } from 'prosemirror-keymap'
import type { Schema } from 'prosemirror-model'
import type { Command, EditorState, Plugin } from 'prosemirror-state'

import { changeLeftIndent, setParagraphAlign } from '../layout/commands.ts'

/**
 * Whether the caret is inside a list item.
 *
 * The list is the one structure with a claim on ⌘[ and ⌘]: walking up from the
 * caret is how the editor's own list commands ask the same question, and a list
 * nested in a table cell answers yes, because its item is still a list item.
 */
export function inListItem(state: EditorState, schema: Schema): boolean {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type === schema.nodes.list_item) return true
  }
  return false
}

/**
 * One indent step, or `false` where the key belongs to the list.
 *
 * A command rather than a handler, so the same step is what a test applies and
 * what the keymap runs; `false` is what makes ProseMirror try the next binding.
 */
export function indentStep(schema: Schema, delta: 1 | -1): Command {
  return (state, dispatch) => {
    if (inListItem(state, schema)) return false
    return changeLeftIndent(delta)(state, dispatch)
  }
}

/** Runs a command and claims the key even when there is nothing to change. */
function claim(command: Command): Command {
  return (state, dispatch) => {
    command(state, dispatch)
    return true
  }
}

/** The keys, in one place, so the menus' hints and the bindings cannot drift. */
export function navPlugins(schema: Schema): Plugin[] {
  return [
    keymap({
      'Mod-Shift-j': claim(setParagraphAlign('justify')),
      'Mod-Shift-l': claim(setParagraphAlign('left')),
      'Mod-Shift-e': claim(setParagraphAlign('center')),
      'Mod-Shift-r': claim(setParagraphAlign('right')),
      'Mod-[': indentStep(schema, -1),
      'Mod-]': indentStep(schema, 1)
    })
  ]
}
