/**
 * Keyboard bindings and input rules, as data.
 *
 * Keeping them here (rather than inside a view module that imports the DOM)
 * means the editor's behaviour is testable: `tests/editor.test.mjs` builds a
 * state, applies the same handler the browser would, and asserts on the
 * document. The view then only wires these to real key events.
 */
import {
  baseKeymap,
  chainCommands,
  createParagraphNear,
  liftEmptyBlock,
  splitBlockAs
} from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import {
  InputRule,
  inputRules,
  textblockTypeInputRule,
  undoInputRule,
  wrappingInputRule
} from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import type { MarkType, Schema } from 'prosemirror-model'
import { closeHistory } from 'prosemirror-history'
import { TextSelection, type EditorState, type Plugin, type Transaction } from 'prosemirror-state'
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
import { isComposing } from './composition.ts'

export interface KeyContext {
  /** Reads whether recording is on; the binding closes over the same value. */
  isRecording: () => boolean
  suggestion: () => SuggestionOptions
}

/**
 * True while an input method owns the keyboard.
 *
 * The state flag is set from `compositionstart`/`compositionend` on the view,
 * and the view's own `composing` flag covers the frame before the dispatch has
 * been applied. Checking both means a Backspace the input method wants for its
 * candidate window is never turned into a suggestion mark.
 */
function composing(state: EditorState, view?: { composing: boolean }): boolean {
  return (view?.composing ?? false) || isComposing(state)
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
    // A heading made by typing gets its id from `headingIds.ts`, which runs in
    // `appendTransaction` and can see the finished node.
    wrappingInputRule(/^\s*>\s$/, schema.nodes.blockquote),
    wrappingInputRule(/^\s*([-+*])\s$/, schema.nodes.bullet_list),
    wrappingInputRule(
      /^(\d+)\.\s$/,
      schema.nodes.ordered_list,
      (match) => ({ order: Number(match[1]) }),
      (match, node) => node.childCount + node.attrs.order === Number(match[1])
    ),
    // Inline rules. `markInputRule` is not exported by this version of
    // `prosemirror-inputrules`, so the same algorithm is written out below.
    markRule(/(?<!\*)\*\*([^*\n]+)\*\*$/, schema.marks.strong),
    markRule(/(?<![*\w])\*([^*\n]+)\*$/, schema.marks.em),
    markRule(/(?<![\w_])_([^_\n]+)_$/, schema.marks.em),
    markRule(/(?<!`)`([^`\n]+)`$/, schema.marks.code)
  ]
  return inputRules({ rules })
}

/**
 * Turns `**bold**` into a bold run, keeping only the text between the markers.
 *
 * The pattern's first group is the inner text — that is the contract, and it is
 * why the boundary before the opening marker is a lookbehind rather than part of
 * the match: a captured space would be deleted along with the marker.
 *
 * Positions are removed back to front (trailing marker, then leading) so the
 * earlier ones stay valid while the later ones move; the mark is then applied to
 * the text that is left, which is exactly `inner.length` long.
 */
function markRule(pattern: RegExp, mark: MarkType): InputRule {
  return new InputRule(pattern, (state, match, start, end) => {
    const inner = match[1]
    if (!inner) return null
    const textStart = start + match[0].indexOf(inner)
    const textEnd = textStart + inner.length
    const tr = state.tr
    if (textEnd < end) tr.delete(textEnd, end)
    if (textStart > start) tr.delete(start, textStart)
    tr.addMark(start, start + inner.length, mark.create())
    // The marker was typed, not meant: the next character must not inherit the
    // mark from a stored one.
    tr.removeStoredMark(mark)
    return tr
  })
}

/**
 * The working keymap. Everything here is expressible as
 * `Command`-shaped functions, which is what lets the test apply it to a state.
 */
export function manuscriptKeymap(schema: Schema, context: KeyContext) {
  const listItem = schema.nodes.list_item
  const titleType = schema.nodes.title

  /**
   * The title line has no neighbour to merge with, and ProseMirror's own
   * Backspace at its start is "unhandled", which leaves the key to Chromium —
   * and Chromium merges the empty `<h1>` away, taking the first paragraph with
   * it. Word behaves the way a reader expects: the first line simply stays.
   * Delete at the end of the title is the same rule from the other side, where
   * the paragraph below would be swallowed into the title instead.
   */
  function titleEdge(state: EditorState, edge: 'start' | 'end'): boolean {
    const { $from, empty } = state.selection
    if (!empty) return false
    if ($from.depth === 1 && $from.parent.type === titleType) {
      return edge === 'start'
        ? $from.parentOffset === 0
        : $from.parentOffset === $from.parent.content.size
    }
    // An empty block takes the caret as a gap beside it rather than inside it
    // (`gapCursor` is in the plugin list), which is the state a brand-new
    // manuscript starts in. The same two edges are then the document's own.
    if ($from.depth !== 0) return false
    return edge === 'start' ? $from.nodeAfter?.type === titleType : $from.nodeBefore?.type === titleType
  }

  /**
   * The document position just after the title, or `null` when the caret is
   * not the title's business.
   *
   * Two shapes of "on the title": a caret inside it, and a caret in the gap
   * beside an empty `<h1>` — `gapCursor` puts the caret there when the reader
   * clicks the blank line, which is also where a brand-new manuscript starts.
   * Both have to count, or Enter on the empty title line appends a second
   * `title` block (the document's content match offers `title` first) and the
   * reader is left with two manuscript names.
   */
  function titleEndAt(state: EditorState): number | null {
    const { $from, empty } = state.selection
    if (!empty) return null
    if ($from.depth === 1 && $from.parent.type === titleType) return $from.after($from.depth)
    if ($from.depth !== 0) return null
    if ($from.nodeAfter?.type === titleType) return $from.pos + $from.nodeAfter.nodeSize
    if ($from.nodeBefore?.type === titleType) return $from.pos
    return null
  }

  return keymap({
    // --- suggestions take priority over the normal editing keys -----------
    Backspace: (state, dispatch, view) => {
      // During a composition Backspace belongs to the candidate window: taking
      // it here would both break the input method and record a deletion the
      // author never made.
      if (composing(state, view)) return false
      // The title's first line does not merge into anything: claiming the key
      // here is what keeps Chromium from removing the empty `<h1>` (and the
      // paragraph under it) on its own.
      if (titleEdge(state, 'start')) return true
      if (!context.isRecording()) return false
      const tr = extendDeletion(state, context.suggestion(), 'back')
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },
    Delete: (state, dispatch, view) => {
      if (composing(state, view)) return false
      // Same rule at the other end: Delete on the title's last character would
      // pull the first paragraph into the title.
      if (titleEdge(state, 'end')) return true
      if (!context.isRecording()) return false
      const tr = extendDeletion(state, context.suggestion(), 'forward')
      if (!tr) return false
      if (dispatch) dispatch(tr)
      return true
    },

    Enter: chainCommands(
      // The title is not a paragraph: Enter on the title line moves into the
      // first body paragraph (making one when the document has none), instead
      // of splitting the title into two titles. Typing a title and pressing
      // Enter is how anyone writes a document.
      (state, dispatch) => {
        const titleEnd = titleEndAt(state)
        if (titleEnd === null) return false
        if (!dispatch) return true
        const after = state.doc.nodeAt(titleEnd)
        const tr = state.tr
        if (after && after.isTextblock) {
          tr.setSelection(TextSelection.near(tr.doc.resolve(titleEnd + 1)))
        } else {
          tr.insert(titleEnd, schema.nodes.paragraph.create())
          tr.setSelection(TextSelection.near(tr.doc.resolve(titleEnd + 1)))
        }
        dispatch(tr.scrollIntoView())
        return true
      },
      // A caption is the last text an object has: Enter leaves it and starts a
      // paragraph *after* the whole figure/table. Splitting at the caption's
      // own end put the new block inside the table, which is why a reader who
      // pressed Enter there found their next paragraph in a cell.
      (state, dispatch) => {
        const { $from } = state.selection
        if (
          $from.parent.type.name !== 'figure_caption' &&
          $from.parent.type.name !== 'table_caption'
        )
          return false
        if (!dispatch) return true
        const holder = $from.depth - 1
        const afterObject = $from.after(holder)
        const tr = state.tr
        const next = state.doc.nodeAt(afterObject)
        if (next && next.isTextblock) {
          tr.setSelection(TextSelection.near(tr.doc.resolve(afterObject + 1)))
        } else {
          tr.insert(afterObject, schema.nodes.paragraph.create())
          tr.setSelection(TextSelection.near(tr.doc.resolve(afterObject + 1)))
        }
        dispatch(tr.scrollIntoView())
        return true
      },
      splitListItem(listItem),
      createParagraphNear,
      liftEmptyBlock,
      // The document's default block is the title — `title` sits in the
      // `block` group and is the first textblock the content match offers — so
      // the stock split turns the block after a heading (or after the last
      // paragraph) into an h1. The manuscript's title is one node at the top;
      // everything Enter can make below it is body text.
      splitBlockAs((block) =>
        block.type.name === 'heading' || block.type.name === 'paragraph'
          ? { type: schema.nodes.paragraph }
          : null
      )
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
    // An input rule that has just fired is undone by `undoInputRule` first: it
    // inverts the rule's own transform and puts the typed characters back
    // (`$E=mc^2$`, not `$E=mc^2`), so the reader's ⌘Z returns the text they
    // typed rather than a document one character short of it. After a caret
    // move the rule's state is cleared, and ⌘Z is history's.
    'Mod-z': chainCommands(undoInputRule, undo),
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
