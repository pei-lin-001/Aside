/**
 * The text group's keys and input rules, without a DOM.
 *
 * Everything here is a `Plugin`, so it is driven the way the view drives it:
 * `handleKeyDown`, `handleTextInput`, `handleTripleClick`. The unit tests apply
 * the same handlers to a bare `EditorState`, and `text/index.ts` folds the same
 * plugins into the editor. Nothing here reads the DOM, which is what makes the
 * behaviour testable at all.
 *
 * The group's plugins are added *before* `manuscriptKeymap` (see
 * `../extensions.ts`), so a key claimed here never reaches the editor's own
 * bindings; one this file does not want has to return `false`.
 */
import { closeHistory } from 'prosemirror-history'
import { InputRule, inputRules } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import type { Schema } from 'prosemirror-model'
import { Plugin, TextSelection, type EditorState } from 'prosemirror-state'
import { liftListItem, sinkListItem } from 'prosemirror-schema-list'
import type { EditorView } from 'prosemirror-view'

import { inTable } from '../commands.ts'

// ---------------------------------------------------------------------------
// Tab and ⇧Tab in a list
// ---------------------------------------------------------------------------

/**
 * Tab sinks the list item the caret is in, ⇧Tab lifts it.
 *
 * Three places, three behaviours:
 *
 * - In a list item: the item moves one level down (Tab) or up (⇧Tab), which is
 *   what Word, Pages and 飞书 all do.
 * - In a table cell: `false`, so the editor's own `goToNextCell` binding still
 *   advances to the next cell. A table nests inside a list item and a list can
 *   sit in a cell, so the table is checked first: the cell's Tab belongs to the
 *   table group whatever else contains it.
 * - Anywhere else: nothing is inserted and nothing is dispatched, but the key
 *   is still claimed. Returning `true` is what keeps Chromium from walking the
 *   focus out of the page to the next control, which would leave the reader
 *   typing nowhere. Word indents the paragraph here; the page has no indent of
 *   its own, so the honest behaviour is to stay put.
 */
export function listTabPlugin(schema: Schema): Plugin {
  const sink = sinkListItem(schema.nodes.list_item)
  const lift = liftListItem(schema.nodes.list_item)
  return keymap({
    Tab(state, dispatch) {
      if (inTable(state)) return false
      sink(state, dispatch)
      return true
    },
    'Shift-Tab'(state, dispatch) {
      if (inTable(state)) return false
      lift(state, dispatch)
      return true
    }
  })
}

// ---------------------------------------------------------------------------
// `$…$` → an inline formula
// ---------------------------------------------------------------------------

/**
 * The text between two `$` that becomes a formula.
 *
 * The lookbehind keeps `$$` from opening a formula: a dollar preceded by a
 * dollar is the start of a display equation, which this rule does not make.
 * `\S` in the middle is what makes an empty (or blank) pair stay as typed —
 * `$$`, `$  $`. A full-width ￥ is a different character and never matches,
 * which is the intent: it is a price, not LaTeX.
 */
export const MATH_PATTERN = /(?<!\$)\$([^$\n]*\S[^$\n]*)\$$/

export function mathRulePlugin(schema: Schema): Plugin {
  const rule = new InputRule(MATH_PATTERN, (state, match, start, end) => {
    const latex = String(match[1] ?? '').trim()
    const formula = schema.nodes.math_inline.create({ latex })
    const transaction = state.tr.replaceWith(start, end, formula)
    // Closing the undo group here keeps the conversion out of the typing
    // around it. ⌘Z right after it is answered by `undoInputRule` (see
    // `../keymap.ts`), which inverts the conversion and writes the typed
    // `$…$` back; this is what makes the second ⌘Z stop at the words instead of
    // unwinding the whole sentence.
    closeHistory(transaction)
    return transaction
      .setSelection(TextSelection.near(transaction.doc.resolve(start + formula.nodeSize)))
      .scrollIntoView()
  })
  return inputRules({ rules: [rule] })
}

// ---------------------------------------------------------------------------
// Leaving a footnote
// ---------------------------------------------------------------------------

/** How far a key takes the caret out of a note: from anywhere, or only past its end. */
export type FootnoteExit = 'anywhere' | 'end'

/**
 * The position just after the footnote the caret is in, or `null`.
 *
 * `mode` is the difference between Esc (anywhere in the note) and → (only at
 * the note's very end, so that → inside a two-paragraph note still walks
 * through it). The note is written in place — an inline node whose content is
 * its own paragraphs — so leaving it is a selection move to just after the
 * marker, never a jump to a separate pane.
 */
export function footnoteExit(state: EditorState, mode: FootnoteExit): number | null {
  const { $from, empty } = state.selection
  if (!empty) return null
  for (let depth = $from.depth; depth > 1; depth -= 1) {
    const node = $from.node(depth)
    if (node.type.name !== 'footnote') continue
    if (mode === 'end') {
      // The last paragraph, and the end of its text: the only place where the
      // note has nothing more to step through.
      if ($from.index(depth) !== node.childCount - 1) return null
      if ($from.parentOffset !== $from.parent.content.size) return null
    }
    return $from.after(depth)
  }
  return null
}

/**
 * Esc and → take the caret out of a footnote.
 *
 * The editor puts the caret inside the note when it is inserted (`insertFootnote`
 * in `../commands.ts`); this is the way back. Without it the reader's only exit
 * is the mouse or an arrow key that happens to land past the note.
 */
export function footnoteKeysPlugin(): Plugin {
  /**
   * Where Esc (or →) put the caret, while the next character has not been typed.
   *
   * Leaving the note sets the selection just after the marker, but ProseMirror
   * then draws that caret on the *element boundary* beside the note's DOM
   * (`<p>` child 1). Chromium's next keystroke lands at the end of the preceding
   * inline element there, which is the note's own body: the character the
   * reader meant for the sentence goes back into the footnote. The first text
   * input after the exit is therefore applied to the editor's own selection,
   * which is the position after the marker; a reader who moved the caret (a
   * click, an arrow) no longer matches it and gets the browser's usual path.
   */
  let exitAt: number | null = null
  return new Plugin({
    view() {
      return {
        update(view, previous) {
          // The exit is only good until the reader does something else: a click
          // or an arrow moves the caret, an input method writes a document it
          // did not type character by character. Both mean the next ordinary
          // text input is the browser's business again.
          if (exitAt === null) return
          if (view.state.doc !== previous.doc || view.state.selection.from !== exitAt) exitAt = null
        }
      }
    },
    props: {
      handleTextInput(view, _from, _to, text) {
        if (exitAt === null) return false
        const { from, empty } = view.state.selection
        if (!empty || from !== exitAt) {
          exitAt = null
          return false
        }
        exitAt = null
        // `replaceSelectionWith(…, true)` carries the marks a reader just
        // switched on (⌘B on a caret) and the ones the words after the note
        // already have, which is what typing there would have done.
        view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(text), true))
        return true
      },
      handleKeyDown(view, event) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
        const mode: FootnoteExit | null =
          event.key === 'Escape' ? 'anywhere' : event.key === 'ArrowRight' ? 'end' : null
        if (!mode) return false
        const target = footnoteExit(view.state, mode)
        if (target === null) return false
        event.preventDefault()
        const selection = TextSelection.near(view.state.doc.resolve(target))
        exitAt = selection.empty ? selection.from : null
        view.dispatch(view.state.tr.setSelection(selection))
        return true
      }
    }
  })
}

// ---------------------------------------------------------------------------
// Triple click
// ---------------------------------------------------------------------------

/**
 * A triple click selects the paragraph under the pointer.
 *
 * ProseMirror's default is the word the second click found, so the third click
 * changes nothing and the reader gets one word where Word gives a paragraph.
 * The selection is the textblock the position resolves into — a paragraph in a
 * list item, a caption, a cell — and only its words: the list's bullet and the
 * figure's frame are not text and cannot be part of a selection.
 */
export function tripleClickPlugin(): Plugin {
  return new Plugin({
    props: {
      handleTripleClick(view: EditorView, pos: number) {
        const { state } = view
        const $pos = state.doc.resolve(pos)
        for (let depth = $pos.depth; depth > 0; depth -= 1) {
          const block = $pos.node(depth)
          if (!block.isTextblock) continue
          const from = $pos.start(depth)
          const to = $pos.end(depth)
          if (from === to) return false
          view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)))
          return true
        }
        return false
      }
    }
  })
}

/** Everything the text group adds to the editor, in the order the editor runs it. */
export function textPlugins(schema: Schema): Plugin[] {
  return [mathRulePlugin(schema), listTabPlugin(schema), footnoteKeysPlugin(), tripleClickPlugin()]
}
