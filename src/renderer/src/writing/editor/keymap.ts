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
import type { MarkType, Node as PMNode, Schema } from 'prosemirror-model'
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

  /**
   * Where the caret stands when it is about to leave a list item.
   *
   * `start` is Backspace's edge: the beginning of the item's first line. `empty`
   * is Enter's: an item with nothing written in it.
   */
  function listItemEdge(
    state: EditorState,
    mode: 'start' | 'empty'
  ): { itemDepth: number; listDepth: number } | null {
    const { $from, empty } = state.selection
    if (!empty) return null
    let itemDepth = -1
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type === listItem) {
        itemDepth = depth
        break
      }
    }
    if (itemDepth < 2) return null
    const listDepth = itemDepth - 1
    const list = $from.node(listDepth)
    if (list.type !== schema.nodes.bullet_list && list.type !== schema.nodes.ordered_list) return null
    // The item's own blocks move out of the list, so only its *first* one can be
    // the block the caret is in: from a later paragraph of the same item the
    // reader means "join the paragraph above", not "leave the list".
    if ($from.index(itemDepth) !== 0) return null
    // …and the caret has to be in that block itself, not inside a footnote or a
    // nested picture that block happens to hold.
    if ($from.depth !== itemDepth + 1) return null
    if (mode === 'start') {
      if ($from.parentOffset !== 0) return null
    } else {
      // Enter's edge is an item with nothing in it at all: no words, no picture,
      // no nested list.
      const item = $from.node(itemDepth)
      if (item.childCount !== 1 || (item.firstChild?.content.size ?? 0) !== 0) return null
    }
    return { itemDepth, listDepth }
  }

  /**
   * The transaction that takes a whole item out of its list, its blocks left as
   * siblings where the list stood and the list continuing below it.
   *
   * This is the transform Word calls "remove the list formatting from this
   * paragraph": the words stay, the bullet or the number goes, and the items
   * under it keep their own numbers — so the list below is a list of its own
   * whose `order` is the number the first of those items already had. Joining the
   * item into the one above it (what the base keymap did) made one item out of
   * two and lost the second one's number.
   *
   * Only a list at the top of the document: an item's blocks become siblings of
   * the list, and a list item or a quote cannot hold a bare paragraph.
   */
  function liftItemOutOfList(
    state: EditorState,
    edge: { itemDepth: number; listDepth: number }
  ): Transaction | null {
    const { $from } = state.selection
    const { itemDepth, listDepth } = edge
    if (listDepth !== 1) return null
    const list = $from.node(listDepth)
    const item = $from.node(itemDepth)
    const index = $from.index(listDepth)
    const caret = $from.parentOffset
    const listPos = $from.before(listDepth)
    const children = (node: PMNode, from: number, to: number): PMNode[] => {
      const out: PMNode[] = []
      for (let i = from; i < to; i += 1) out.push(node.child(i))
      return out
    }
    const before = children(list, 0, index)
    const after = children(list, index + 1, list.childCount)
    const head = before.length ? list.type.create(list.attrs, before) : null
    const replacement: PMNode[] = []
    if (head) replacement.push(head)
    replacement.push(...children(item, 0, item.childCount))
    if (after.length) {
      const order =
        list.type === schema.nodes.ordered_list
          ? { ...list.attrs, order: Number(list.attrs.order ?? 1) + index + 1 }
          : list.attrs
      replacement.push(list.type.create(order, after))
    }
    const tr = state.tr.replaceWith(listPos, listPos + list.nodeSize, replacement)
    // The caret keeps its place in the text it was standing in: the item's first
    // block is the one that moved out, with the same words in it.
    const at = listPos + (head ? head.nodeSize : 0) + 1 + caret
    return tr.setSelection(TextSelection.create(tr.doc, at)).scrollIntoView()
  }

  /**
   * The transaction that moves a top-level paragraph's words into the paragraph
   * above it, when that paragraph and the one before it are the same paragraph
   * split by a list.
   *
   * The second press of Backspace after leaving a list lands here: the base
   * keymap answered by making the paragraph a *new item* of the list above it,
   * which duplicates the bullet the reader just removed. Word deletes the
   * paragraph mark, so the words join the last item's line and the list keeps one
   * item fewer than it looks.
   */
  function joinIntoListAbove(state: EditorState): Transaction | null {
    const { $from, empty } = state.selection
    if (!empty || $from.depth !== 1 || !$from.parent.isTextblock) return null
    if ($from.parentOffset !== 0) return null
    // `nodeBefore` on a caret inside the paragraph is the inline node before it;
    // the block above is the one before the paragraph itself.
    const above = state.doc.resolve($from.before(1)).nodeBefore
    if (!above || (above.type !== schema.nodes.bullet_list && above.type !== schema.nodes.ordered_list)) return null
    const lastItem = above.lastChild
    const lastBlock = lastItem?.lastChild
    // A list whose last item ends in a nested list has no line to join.
    if (!lastBlock || !lastBlock.isTextblock) return null
    const abovePos = $from.before(1) - above.nodeSize
    let end = -1
    state.doc.nodesBetween(abovePos, abovePos + above.nodeSize, (child, pos) => {
      if (child.isTextblock) end = pos + child.nodeSize - 1
      return true
    })
    if (end < 0) return null
    const content = $from.parent.content
    // The paragraph goes first, so the position inside the list above (which is
    // before it) needs no mapping; then its words land on the item's line.
    let tr = state.tr.delete($from.before(1), $from.before(1) + $from.parent.nodeSize)
    if (content.size) tr = tr.replaceWith(end, end, content)
    const caret = end + content.size
    return tr.setSelection(TextSelection.near(tr.doc.resolve(caret), -1)).scrollIntoView()
  }

  /**
   * The start of the next textblock after the caret, or -1 when another block
   * stands in the way.
   *
   * The walk may only pass through the containers a line can sit behind — a
   * list item, a list — and stops at the first textblock. A figure, a table, a
   * formula or a quote between the two lines is not a paragraph mark: joining
   * over it would take the object away, so the key declines and leaves the
   * block to the base keymap.
   */
  function nextTextblockAfter(state: EditorState): number {
    const { $from } = state.selection
    let found = -1
    let blocked = false
    state.doc.nodesBetween($from.pos, state.doc.content.size, (node, pos) => {
      if (found >= 0 || blocked) return false
      // The caret's own ancestors start before it: keep descending until the
      // walk reaches content after it.
      if (pos <= $from.pos) return true
      if (node.isTextblock) {
        found = pos
        return false
      }
      const name = node.type.name
      if (name === 'bullet_list' || name === 'ordered_list' || name === 'list_item') return true
      blocked = true
      return false
    })
    return blocked ? -1 : found
  }

  /**
   * Delete at the end of a list item's line: the next line's words join this
   * one in place, and the item or the paragraph that held them goes.
   *
   * Word's rule. The base keymap instead moves the next block into the list (a
   * new item) or lifts it into the item above (a paragraph inside the item),
   * which is a different document after one key: two items where the reader
   * meant one line, or a paragraph where the list ended. Only a caret at the
   * very end of the item's line claims the key, and only when the joining line
   * is outside this item and not deeper than it — a nested list after the line
   * is the base keymap's business.
   */
  function joinListEdge(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
    const { $from, empty } = state.selection
    if (!empty || !$from.parent.isTextblock) return false
    if ($from.parentOffset !== $from.parent.content.size) return false
    let itemDepth = -1
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type === listItem) {
        itemDepth = depth
        break
      }
    }
    if (itemDepth < 2) return false
    const next = nextTextblockAfter(state)
    if (next < 0) return false
    const $next = state.doc.resolve(next + 1)
    let targetItem = -1
    for (let depth = $next.depth; depth > 0; depth -= 1) {
      if ($next.node(depth).type === listItem) {
        targetItem = depth
        break
      }
    }
    // The next paragraph in the same item is an ordinary join. A target deeper
    // than this item is a nested line, which Delete at this edge does not take.
    if (targetItem === itemDepth && $next.before(targetItem) === $from.before(itemDepth)) return false
    if (targetItem > itemDepth) return false
    if (!dispatch) return true
    // One delete: the paragraph mark, the item boundary (or the list's end) and
    // the next line's opening all go, and its words stay where the caret is.
    const tr = state.tr.delete($from.pos, next + 1)
    dispatch(tr.setSelection(TextSelection.create(tr.doc, $from.pos)).scrollIntoView())
    return true
  }

  /**
   * The table block the caret stands beside, with the paragraph it is in.
   *
   * Both keys are about one document shape: a paragraph that meets a table at
   * the very edge of the paragraph, in the document's own flow.
   */
  function tableEdge(state: EditorState, side: 'before' | 'after'): PMNode | null {
    const { $from, empty } = state.selection
    if (!empty || $from.depth !== 1 || !$from.parent.isTextblock) return null
    // `side` names where the paragraph stands, not where the table is: 'after' is
    // the paragraph after a table (Backspace at its start) and 'before' the one
    // before a table (Delete at its end).
    const block =
      side === 'after'
        ? state.doc.resolve($from.before(1)).nodeBefore
        : state.doc.resolve($from.after(1)).nodeAfter
    if (!block || block.type.name !== 'table_block') return null
    // A written paragraph meets the table only at the edge the key comes from;
    // anywhere else the key deletes a character, as it always did.
    const atEdge =
      side === 'after'
        ? $from.parentOffset === 0
        : $from.parentOffset === $from.parent.content.size
    if (!atEdge) return null
    return block
  }

  /**
   * Where a caret can stand inside the table at `pos`: on the table's first line
   * for Delete, on its last for Backspace.
   *
   * The nearest text position around the block will not do: the caption is a text
   * block of its own at the table's top, so the first position after the block is
   * the caption, not the first cell. `pos` is where the `table_block` itself
   * starts in `doc`.
   */
  function tableCaret(doc: PMNode, pos: number, side: 'before' | 'after'): number | null {
    const block = doc.nodeAt(pos)
    if (!block) return null
    // Only the grid, not the caption above it.
    let start = -1
    let size = 0
    block.forEach((child, offset) => {
      if (child.type.name !== 'table') return
      start = pos + 1 + offset
      size = child.nodeSize
    })
    if (start < 0) return null
    let caret = -1
    doc.nodesBetween(start, start + size, (child, at) => {
      if (!child.isTextblock) return true
      if (side === 'before' && caret >= 0) return false
      caret = side === 'before' ? at + 1 : at + 1 + child.content.size
      // The last line of the table is the one Backspace wants.
      return side === 'after'
    })
    return caret < 0 ? null : caret
  }

  /**
   * Backspace at the start of a paragraph after a table, Delete at the end of one
   * before it — Word's rule, which is "the table and the paragraph never merge".
   *
   * The key has to be *claimed* even when nothing happens: the base keymap's
   * answer was to select the whole table, and the next keystroke replaced the
   * table with the document's first block type (a heading) — an A-level defect,
   * one key press away from losing a table.
   *
   * An empty paragraph is a different matter: it is the blank line a writer leaves
   * beside a table, and the key's meaning there is "delete this line", with the
   * caret moving into the table. The one exception is the document's last block:
   * the page always keeps a text block a caret can stand in.
   */
  function tableEdgeKey(
    side: 'before' | 'after',
    state: EditorState,
    dispatch?: (tr: Transaction) => void
  ): boolean {
    const block = tableEdge(state, side)
    if (!block) return false
    const { $from } = state.selection
    const paragraph = $from.parent
    // Words in the paragraph: nothing moves, and the caret stays where it is.
    if (paragraph.content.size > 0) return true
    // The document's last block stays: a paragraph before a table is never that
    // block, so one test covers both keys.
    if ($from.index(0) === state.doc.childCount - 1) return true
    if (!dispatch) return true
    const at = $from.before(1)
    const tr = state.tr.delete(at, at + paragraph.nodeSize)
    // Delete takes the caret into the table's first cell, Backspace into the end of
    // its last cell. Where the table starts once the blank line is gone: at `at`
    // when the paragraph above it was the one deleted, one line earlier when the
    // paragraph came after the table.
    const start = side === 'before' ? at : at - block.nodeSize
    const caret = tableCaret(tr.doc, start, side)
    const selection = caret === null
      // Only reachable with a malformed block: a `table_block` always holds a table.
      ? TextSelection.near(tr.doc.resolve(Math.min(start, tr.doc.content.size)), side === 'before' ? 1 : -1)
      : TextSelection.create(tr.doc, caret)
    dispatch(tr.setSelection(selection).scrollIntoView())
    return true
  }

  /**
   * Enter at the very start of a heading or a paragraph opens a line above it;
   * the block itself does not move.
   *
   * The stock split answers this position twice over, and both times by asking
   * for a *default* block: the empty half left of the caret is retyped to it, and
   * the half that keeps the words is retyped to what this keymap gave the split
   * node (`paragraph`). So a paragraph lost its alignment and its indents, and a
   * heading lost what it was — id, level, `numbered` — and became body text: a
   * section the numbering stops counting, and one every `cross_ref` to it prints
   * `??` for.
   *
   * Word's rule keeps the words where the author put them: the block stays
   * exactly as it is (type, attrs, id) and an empty block opens above it, in the
   * same parent and of the type that parent puts at that position — body text at
   * the top level and in a cell, a quote or a note. Never a heading (an empty
   * numbered heading would push every number after it down) and never a title
   * (the document's name, and only ever its first child). The caret stays at the
   * block's own start.
   *
   * A list item keeps the list's own rule: Enter at the start of its line opens a
   * sibling item above, which is Word's behaviour too and what `splitListItem`
   * already does.
   *
   * A selection that begins the block deletes first; where the caret lands after
   * that decides, so a selection whose deletion merged the block elsewhere takes
   * the ordinary route.
   */
  function splitBeforeBlock(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
    // A node selection (a marked figure, a gap beside one) is not a caret in a
    // line: splitting is not the key's meaning there.
    if (!(state.selection instanceof TextSelection)) return false
    const tr = state.selection.empty ? null : state.tr.deleteSelection()
    const { $from } = (tr ?? state.tr).selection
    const block = $from.parent
    if (!block.isTextblock) return false
    // The title line has its own answer, earlier in this chain; an empty block is
    // the ordinary "make a new line" case, and `splitBlock` does it right.
    if (block.type !== schema.nodes.heading && block.type !== schema.nodes.paragraph) return false
    if ($from.parentOffset !== 0 || block.content.size === 0) return false
    // A list item's Enter belongs to the list (see above).
    for (let depth = $from.depth - 1; depth > 0; depth -= 1) {
      if ($from.node(depth).type === listItem) return false
    }
    const parent = $from.depth - 1
    const holder = $from.node(parent)
    const index = $from.index(parent)
    // The block ProseMirror itself would put here: the parent's default textblock
    // *at this index*, which is what `splitBlock` asks for as well.
    const type = holder.contentMatchAt($from.indexAfter(parent)).defaultType
    // A parent that cannot hold that block (a bare picture, a table row) is not
    // this key's business; the rest of the chain answers for it.
    if (!type || !type.isTextblock || !holder.canReplaceWith(index, index, type)) return false
    if (!dispatch) return true
    const at = $from.before($from.depth)
    const next = tr ?? state.tr
    const size = type.create().nodeSize
    next.insert(at, type.create())
    next.setSelection(TextSelection.create(next.doc, at + size + 1))
    dispatch(next.scrollIntoView())
    return true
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
      if (context.isRecording()) {
        const tr = extendDeletion(state, context.suggestion(), 'back')
        if (tr) {
          if (dispatch) dispatch(tr)
          return true
        }
      }
      // At the start of a list item the list's own formatting is what Backspace
      // takes away first: the item leaves the list, and the press after that
      // joins the paragraph it became with the one above it. Joining the item
      // into the previous one (the base keymap's answer) made one item out of
      // two and lost the second one's bullet or number.
      const item = listItemEdge(state, 'start')
      if (item) {
        if (item.listDepth > 1) return liftListItem(listItem)(state, dispatch)
        if (!dispatch) return true
        const tr = liftItemOutOfList(state, item)
        if (!tr) return false
        dispatch(tr)
        return true
      }
      const joined = joinIntoListAbove(state)
      if (joined) {
        if (dispatch) dispatch(joined)
        return true
      }
      if (tableEdgeKey('after', state, dispatch)) return true
      return false
    },
    Delete: (state, dispatch, view) => {
      if (composing(state, view)) return false
      // Same rule at the other end: Delete on the title's last character would
      // pull the first paragraph into the title.
      if (titleEdge(state, 'end')) return true
      if (context.isRecording()) {
        const tr = extendDeletion(state, context.suggestion(), 'forward')
        if (tr) {
          if (dispatch) dispatch(tr)
          return true
        }
      }
      if (joinListEdge(state, dispatch)) return true
      if (tableEdgeKey('before', state, dispatch)) return true
      return false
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
      // Enter on an item with nothing in it ends the list at that item (Word's
      // rule), and below the top level it only steps up one level.
      (state, dispatch) => {
        const item = listItemEdge(state, 'empty')
        if (!item) return false
        if (item.listDepth > 1) return liftListItem(listItem)(state, dispatch)
        if (!dispatch) return true
        const tr = liftItemOutOfList(state, item)
        if (!tr) return false
        dispatch(tr)
        return true
      },
      splitListItem(listItem),
      // …and at the start of a heading or paragraph anywhere a paragraph can
      // stand, a line opens above it with the block untouched (see
      // `splitBeforeBlock`). List items keep `splitListItem`'s rule.
      splitBeforeBlock,
      createParagraphNear,
      liftEmptyBlock,
      // The document's default block is `paragraph` — the `block` group starts
      // with it, which is what keeps a split from making a heading — but the
      // block that keeps the words is still retyped to what this keymap names,
      // and only a heading or a paragraph may become body text. The manuscript's
      // title is not in the group at all, so it can never be what Enter makes.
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
