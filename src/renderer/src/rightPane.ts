/**
 * What the right column shows, decided in one pure place.
 *
 * The right column is the conversation the document was opened beside: the
 * reader's focus when there is one, otherwise — while a file or a manuscript
 * fills the middle column and the conversation layer is open — the main
 * conversation itself. Closing the document drops the layer with it, because a
 * conversation with nothing focused belongs in the middle column, not shown
 * twice.
 *
 * The third layer is the branch bar with nothing focused: the conversation's
 * own list of branches. It is not a conversation, so it carries no thread id —
 * a caller that needs one to hang something off falls back to the main thread,
 * which is what the bar is a list of.
 *
 * Only `kind` is read from the view, so this module depends on the shape of the
 * store's `view` and imports nothing from it.
 */

export type PaneLayer = 'conversation' | 'aside' | 'branches'

export interface PaneThread {
  /** Absent on the branch list: it lists threads, it is not one. */
  threadId?: string
  /** Which layer of the right column: the main conversation, an aside, or the list. */
  layer: PaneLayer
}

export function rightPane(input: {
  // A manuscript fills the middle column like a file; the right column's own
  // rules only ask whether a document is open, so the two share this shape.
  view: { kind: 'conversation' | 'file' | 'library' | 'manuscripts' | 'manuscript' }
  focusThreadId: string | null
  mainThreadId: string
  /** The reader opened the conversation layer beside the file. */
  convoOpen: boolean
  /** The reader opened the branch bar and nothing is focused. */
  marginOpen?: boolean
}): PaneThread | null {
  // A focused aside is what the reader is reading, whatever the middle column
  // shows: opening a file never moves the right column's focus (Q1).
  if (input.focusThreadId) return { threadId: input.focusThreadId, layer: 'aside' }
  // Nothing focused beside a document (a file or a manuscript): the layer is
  // the conversation itself, and only while the reader has it open.
  if ((input.view.kind === 'file' || input.view.kind === 'manuscript') && input.convoOpen)
    return { threadId: input.mainThreadId, layer: 'conversation' }
  // The bar the reader opened, with no branch picked: the conversation's list.
  if (input.marginOpen) return { layer: 'branches' }
  // A conversation with nothing focused is already in the middle column.
  return null
}

/**
 * The thread a new aside hangs off when the column shows `pane`: the branch
 * being read, the conversation beside a file, or — for the list — the
 * conversation the list is a list of.
 */
export function paneParent(pane: PaneThread | null, mainThreadId: string): string {
  return pane?.threadId ?? mainThreadId
}
