/**
 * Keyboard bindings and input rules, as data.
 *
 * Keeping them here (rather than inside a view module that imports the DOM)
 * means the editor's behaviour is testable: `tests/editor.test.mjs` builds a
 * state, applies the same handler the browser would, and asserts on the
 * document. The view then only wires these to real key events.
 */
import { baseKeymap, chainCommands, createParagraphNear, joinBackward, liftEmptyBlock, newlineInCode, splitBlock } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { inputRules, textblockTypeInputRule, wrappingInputRule } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import type { MarkType, NodeType, Schema } from 'prosemirror-model'
import { closeHistory } from 'prosemirror-history'
import type { EditorState, Plugin, Transaction } from 'prosemirror-state'
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list'
import { goToNextCell } from 'prosemirror-tables'
import {
  extendDeletion,
  markDeleted,
  setHeading,
  toggleMark,
  toggleBlockquote,
  type SuggestionOptions
} from './commands.ts'

export interface KeyContext {
  /** Reads whether recording is on; the binding closes over the same value. */
  isRecording: () => boolean
  suggestion: () => SuggestionOptions
}

/**
 * Markdown-ish input rules: `# ` → heading, `1. ` → ordered list, `- ` → bullet
 * list, `> ` → quote, and the inline `**bold**`, `*italic*`, `` `code` ``.
 */
export function manuscriptInputRules(schema: Schema): Plugin {
  const rules = [
    // `# ` through `### ` at the start of a line.
    textblockTypeInputRule(/^(#{1,3})\s$/, schema.nodes.heading, (match) => ({
      level: (match[1] as string).length,
      id: null
    })),
    // A heading made by typing is given an id by the command layer, which sees
    // the finished node; here the id stays null and `assignHeadingIds` fills it.
    wrappingInputRule(/^\s*>\s$/, schema.nodes.blockquote),
    wrappingInputRule(/^\s*([-+*])\s$/, schema.nodes.bullet_list),
    wrappingInputRule(
      /^(\d+)\.\s$/,
      schema.nodes.ordered_list,
      (match) => ({ order: Number(match[1]) }),
      (match, node) => node.childCount + node.attrs.order === Number(match[1])
    ),
    // Inline rules are `markInputRule`s; written by hand because the helper is
    // only exported for `*` and `_` in prosemirror-inputrules.
    markRule(/(?:^|\s)((?:\*\*)((?:[^*]+))(?:\*\*))$/, schema.marks.strong),
    markRule(/(?:^|\s)((?:_)((?:[^_]+))(?:_))$/, schema.marks.em),
    markRule(/(?:^|\s)((?:`)((?:[^`]+)))(?:`)$/, schema.marks.code)
  ]
  return inputRules({ rules })
}

/** Trickier than it looks: the whole match wrapped in a mark, less the markers. */
function markRule(pattern: RegExp, mark: MarkType): ReturnType<typeof textblockTypeInputRule> {
  const rule = Object.create(Object.getPrototypeOf(textblockTypeInputRule(/x$/, mark.schema.nodes.paragraph))) as {
    match: RegExp
    handler: (state: EditorState, match: RegExpMatchArray, start: number, end: number) => void
  }
  rule.match = pattern
  rule.handler = (state, match, start, end) => {
    const inner = match[2]
    if (!inner) return
    const tr = state.tr
    const from = start + (match[1] ? match[1].length - inner.length : 0)
    // Remove the markers, then mark what is left.
    tr.delete(end - inner.length - (match[1] ? match[1].length - inner.length : 0), end)
    tr.addMark(from, from + inner.length, mark.create())
    tr.removeStoredMark(mark)
  }
  return rule as unknown as ReturnType<typeof textblockTypeInputRule>
}

/**
 * The working keymap. Everything here is expressible as
 * `Command`-shaped functions, which is what lets the test apply it to a state.
 */
export function manuscriptKeymap(schema: Schema, context: KeyContext) {
  const listItem = schema.nodes.list_item
  const recording = (command: typeof splitBlock) => (state: EditorState, dispatch?: (tr: Transaction) => void) => command(state, dispatch)

  return keymap({
    // --- suggestions take priority over the normal editing keys -----------
    Backspace: (state, dispatch) => {
      if (!context.isRecording()) return false
      const tr = extendDeletion(state, context.suggestion(), 'back')
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },
    Delete: (state, dispatch) => {
      if (!context.isRecording()) return false
      const tr = extendDeletion(state, context.suggestion(), 'forward')
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },

    Enter: chainCommands(
      // Inside a heading or paragraph in a list, Enter splits the item.
      (state, dispatch) => {
        if (state.selection.$from.parent.type.name === 'figure_caption' || state.selection.$from.parent.type.name === 'table_caption') {
          // Leave the caption and start a paragraph after the object.
          if (dispatch) {
            const { $from } = state.selection
            const after = $from.after($from.depth)
            const tr = state.tr.split(after)
            dispatch(tr.scrollIntoView())
          }
          return true
        }
        return false
      },
      splitListItem(listItem),
      createParagraphNear,
      liftEmptyBlock,
      splitBlock
    ),
    Tab: goToNextCell(1),
    'Shift-Tab': goToNextCell(-1),
    'Mod-b': (state, dispatch) => {
      const tr = toggleMark(state, 'strong')
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },
    'Mod-i': (state, dispatch) => {
      const tr = toggleMark(state, 'em')
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },
    'Mod-`': (state, dispatch) => {
      const tr = toggleMark(state, 'code')
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },
    'Mod-z': undo,
    'Mod-Shift-z': redo,
    'Mod-y': redo,
    // Sink and lift list items.
    'Mod-]': sinkListItem(listItem),
    'Mod-[': liftListItem(listItem),
    // Heading shortcuts; these replace the selection's block type and keep the
    // section's id.
    'Mod-Alt-1': (state, dispatch) => {
      const tr = setHeading(state, 1)
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },
    'Mod-Alt-2': (state, dispatch) => {
      const tr = setHeading(state, 2)
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },
    'Mod-Alt-3': (state, dispatch) => {
      const tr = setHeading(state, 3)
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },
    'Mod-Alt-0': (state, dispatch) => {
      const tr = setHeading(state, 0)
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },
    'Mod-Shift-8': wrapInList(schema.nodes.bullet_list),
    'Mod-Shift-7': wrapInList(schema.nodes.ordered_list),
    'Mod-Shift-.': (state, dispatch) => toggleBlockquote(state, dispatch)
  })
}

export const base = () => keymap(baseKeymap)

/** `closeHistory` between two user actions, so undo works one action at a time. */
export function closeUndoGroup(tr: Transaction): Transaction {
  closeHistory(tr)
  return tr
}

export { history, undo, redo, markDeleted }
