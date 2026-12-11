/**
 * A list's numbering, from the right-click menu.
 *
 * An `ordered_list` in this schema carries one number: `order`, where its
 * counting starts. Word's two rows — 重新从 1 开始 and 继续上一列表编号 — are
 * therefore two values of that attribute: 1, or the number just after the list
 * above it. Nothing else about the list changes, so both rows are one ordinary
 * transaction and undo like any other edit.
 *
 * The rows are returned, not drawn: the menu surface belongs to the navigation
 * and menus group (`extensions.ts`, `contextMenu`).
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { EditorState, Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

import type { ContextMenuGroup, EditorExtension } from '../extensions.ts'

export interface OrderedListAt {
  /** Where the list starts in the document. */
  pos: number
  node: PMNode
}

/**
 * The ordered list the caret is in, innermost first.
 *
 * A list nested in a list item is still the reader's list, and it is the one a
 * row about numbering is about: the outer list's numbers stay where they are.
 */
export function orderedListAt(state: EditorState): OrderedListAt | null {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth)
    if (node.type.name === 'ordered_list') return { pos: $from.before(depth), node }
  }
  return null
}

/**
 * The ordered list immediately above `pos` among its siblings, or `null`.
 *
 * "Previous list" is the block before this one in the same parent: a
 * paragraph, a figure or a second-level list in between means the lists are not
 * neighbours, and Word does not continue across them either.
 */
export function previousOrderedList(doc: PMNode, pos: number): PMNode | null {
  const $pos = doc.resolve(pos)
  const index = $pos.index()
  if (index === 0) return null
  const previous = $pos.parent.child(index - 1)
  return previous.type.name === 'ordered_list' ? previous : null
}

/** Where a continued list starts: the number after the previous list's last item. */
export function continuedOrder(previous: PMNode): number {
  return Number(previous.attrs.order ?? 1) + previous.childCount
}

/**
 * The transaction one row makes, or `null` when it would change nothing.
 *
 * `restart` sets the count back to 1; `continue` picks up after the list above.
 * The list around the caret is read from the state each time, because the menu
 * may have been open while the document moved underneath it.
 */
export function numberingTransaction(
  state: EditorState,
  mode: 'restart' | 'continue'
): Transaction | null {
  const list = orderedListAt(state)
  if (!list) return null
  const order =
    mode === 'restart' ? 1 : (() => {
      const previous = previousOrderedList(state.doc, list.pos)
      return previous ? continuedOrder(previous) : null
    })()
  if (order === null) return null
  if (Number(list.node.attrs.order) === order) return null
  return state.tr.setNodeMarkup(list.pos, undefined, { ...list.node.attrs, order })
}

function run(view: EditorView, mode: 'restart' | 'continue'): void {
  const transaction = numberingTransaction(view.state, mode)
  if (transaction) view.dispatch(transaction)
}

/**
 * The list rows for the press at the caret.
 *
 * Both rows are always shown inside an ordered list; 继续 is disabled rather
 * than hidden when there is no list above, so the reader learns why it cannot
 * be used instead of finding a row that comes and goes.
 */
export function listContextMenu(): NonNullable<EditorExtension['contextMenu']> {
  return (view: EditorView): ContextMenuGroup[] => {
    const list = orderedListAt(view.state)
    if (!list) return []
    const previous = previousOrderedList(view.state.doc, list.pos)
    return [
      {
        id: 'list',
        items: [
          {
            id: 'list-restart',
            label: '重新从 1 开始',
            disabled: Number(list.node.attrs.order) === 1,
            run: (target: EditorView) => run(target, 'restart')
          },
          {
            id: 'list-continue',
            label: '继续上一列表编号',
            disabled: !previous,
            run: (target: EditorView) => run(target, 'continue')
          }
        ]
      }
    ]
  }
}
