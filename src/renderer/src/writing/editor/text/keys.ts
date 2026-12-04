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
import type { Node as PMNode, Schema } from 'prosemirror-model'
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
 * The caret at the very start of a footnote's own first paragraph.
 *
 * Chromium has no editing position there: the start of the note's paragraph is
 * the start of an inline run, so every position the browser computes for it —
 * a click, `beforeinput`'s target range, the caret a composition begins at — is
 * snapped back to the end of the text *before* the marker. ProseMirror's own
 * selection is right (measured: `from` is the note's first text position while
 * the browser's target range is the preceding sentence's last text node), so
 * what the reader types has to be applied by us instead of by the browser.
 *
 * Returns the position just before the note, which is also where Backspace at
 * the note's start moves the caret (Word does the same: out, and nothing
 * deleted), or `null` when the caret is anywhere else.
 */
export function noteStartAt(state: EditorState): number | null {
  const { $from, empty } = state.selection
  if (!empty || $from.depth < 3) return null
  const noteDepth = $from.depth - 1
  if ($from.node(noteDepth).type.name !== 'footnote') return null
  // Only the note's *first* paragraph: the start of a later one is a position
  // the browser handles, and leaving the note from there would skip its text.
  if ($from.index(noteDepth) !== 0) return null
  if ($from.parentOffset !== 0) return null
  return $from.before(noteDepth)
}

/**
 * Whether a note has nothing written in it yet.
 *
 * Such a note is one the reader inserted by mistake, and it has nothing to
 * lose: Backspace at its start removes it whole. A note with words in it is
 * prose, and Backspace there only steps out of it.
 */
function emptyNote(node: PMNode): boolean {
  if (node.textContent !== '') return false
  let hasObject = false
  node.descendants((child) => {
    if (hasObject) return false
    if (child.isLeaf && !child.isText) hasObject = true
    return true
  })
  return !hasObject
}

/**
 * Whether the caret sits right before a footnote, in the sentence around it.
 *
 * The mirror of `noteStartAt`: the browser has no editing position of its own
 * for it either, and writes text meant for the sentence at the note's start.
 * The reader who pressed ← at the note's start lands here, and what they type
 * has to stay in the sentence.
 */
function beforeFootnote(state: EditorState): boolean {
  const { $from, empty } = state.selection
  return empty && $from.nodeAfter?.type.name === 'footnote'
}

/**
 * The document position of the note's first character, when the caret is one
 * position past it — the state ← has to be able to leave.
 *
 * Chromium's ← from the note's second character snaps the caret out of the
 * note entirely for the same reason `noteStartAt` exists: the start of the note
 * is not a position it can hold. The reader meant one character back, which is
 * inside the note, so ← is applied to ProseMirror's selection instead.
 */
function oneIntoNote(state: EditorState): number | null {
  const { $from, empty } = state.selection
  if (!empty || $from.depth < 3) return null
  const noteDepth = $from.depth - 1
  if ($from.node(noteDepth).type.name !== 'footnote') return null
  if ($from.index(noteDepth) !== 0) return null
  if ($from.parentOffset !== 1) return null
  return $from.start(noteDepth) + 1
}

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
  /**
   * The composition of an input method that began at the start of a note.
   *
   * A composition cannot be claimed: none of its `beforeinput` events is
   * cancelable, and the position it writes to is the one the browser computed —
   * the end of the sentence before the marker (see `noteStartAt`).
   *
   * Inside a node view the browser does not replace its preview either: the
   * committed word arrives as a plain insertion *after* what is on screen, so
   * the note would read `pin拼`. Both are put right once the composition is
   * over: the preview is taken back out, and the word the reader committed
   * stays, at the note's start where the caret was. Neither transaction is a
   * step the reader could undo (`addToHistory: false`), so ⌘Z takes the
   * composed words away and nothing else.
   */
  let composing: { at: number; preview: string; committed: string } | null = null
  const finishComposition = (view: EditorView): void => {
    if (!composing) return
    // The timer below can outlive the editor: a manuscript that was closed
    // while the input method was still composing has nothing to put right.
    if (!view.dom.isConnected) {
      composing = null
      return
    }
    const { at, preview, committed } = composing
    composing = null
    // The note's own content starts two tokens into it.
    const start = at + 2
    let transaction = view.state.tr
    let caret = start
    if (preview) {
      // Only what is still on screen is taken back: a browser that replaced its
      // preview properly has nothing left here.
      const shown = transaction.doc.textBetween(start, start + preview.length, '')
      if (shown === preview) {
        transaction = transaction.delete(start, start + preview.length)
        caret = start
      }
    }
    if (committed && !transaction.doc.textBetween(start, start + committed.length, '').startsWith(committed)) {
      transaction = transaction.insert(caret, view.state.schema.text(committed))
      caret += committed.length
    }
    if (!transaction.docChanged && transaction.selection.from === view.state.selection.from) return
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(caret)))
    transaction.setMeta('addToHistory', false)
    view.dispatch(transaction)
  }
  return new Plugin({
    view() {
      return {
        update(view, previous) {
          // The committed word reaches the document through the browser's own
          // mutation, which ProseMirror reads after the composition's end;
          // until it has, there is nothing to put right.
          if (composing && !view.composing) finishComposition(view)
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
        // Neither the note's first position nor the one just before its marker
        // is a position Chromium can type at (see `noteStartAt`), so the
        // character the reader typed is applied to ProseMirror's own selection.
        if (noteStartAt(view.state) !== null || beforeFootnote(view.state)) {
          view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(text), true))
          return true
        }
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
      handleDOMEvents: {
        compositionstart(view) {
          const note = noteStartAt(view.state)
          if (note === null) return false
          composing = { at: note, preview: '', committed: '' }
          return false
        },
        compositionupdate(_view, event) {
          if (composing) composing.preview = event.data ?? ''
          return false
        },
        compositionend(view, event) {
          if (!composing) return false
          composing.committed = event.data ?? ''
          // A composition that commits nothing changes no document, so no
          // update follows to put things right: the preview is still on screen.
          setTimeout(() => finishComposition(view), 0)
          return false
        }
      },
      handleKeyDown(view, event) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
        // ← one position into the note, and Backspace at its start: both are
        // positions the browser would move the caret out of, and both mean
        // something else to the reader. Backspace at a note with words in it
        // deletes nothing — the marker is not the character before the caret;
        // at an empty one it removes the note the reader did not mean to insert.
        if (event.key === 'ArrowLeft') {
          // At the note's very start, ← steps out to the sentence before it —
          // the note's marker is what lies to its left.
          const atStart = noteStartAt(view.state)
          if (atStart !== null) {
            event.preventDefault()
            view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(atStart))))
            return true
          }
          const into = oneIntoNote(view.state)
          if (into === null) return false
          event.preventDefault()
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, into)))
          return true
        }
        if (event.key === 'Backspace') {
          const note = noteStartAt(view.state)
          if (note === null) return false
          event.preventDefault()
          const node = view.state.doc.nodeAt(note)
          if (node && emptyNote(node)) {
            // One step the reader can undo, not one merged with the insertion a
            // moment ago: ⌘Z has to bring the note back.
            const transaction = closeHistory(view.state.tr.delete(note, note + node.nodeSize))
            view.dispatch(transaction.setSelection(TextSelection.near(transaction.doc.resolve(note))))
            return true
          }
          view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(note))))
          return true
        }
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
