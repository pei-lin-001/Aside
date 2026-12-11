/**
 * What the right column shows, decided in one pure place.
 *
 * The right column is the conversation the file was opened beside: the reader's
 * focus when there is one, otherwise — while a file fills the middle column and
 * the conversation layer is open — the main conversation itself. Closing the
 * file drops the layer with it, because a conversation with nothing focused
 * belongs in the middle column, not shown twice.
 *
 * Only `kind` is read from the view, so this module depends on the shape of the
 * store's `view` and imports nothing from it.
 */

export type PaneLayer = 'conversation' | 'aside'

export interface PaneThread {
  threadId: string
  /** Which layer of the right column: the main conversation, or an aside over it. */
  layer: PaneLayer
}

export function rightPane(input: {
  view: { kind: 'conversation' | 'file' | 'manuscript' | 'manuscripts' }
  focusThreadId: string | null
  mainThreadId: string
  /** The reader opened the conversation layer beside the file. */
  convoOpen: boolean
}): PaneThread | null {
  // A focused aside is what the reader is reading, whatever the middle column
  // shows: opening a file never moves the right column's focus (Q1).
  if (input.focusThreadId) return { threadId: input.focusThreadId, layer: 'aside' }
  // Nothing focused beside a file: the layer is the conversation itself, and
  // only while the reader has it open.
  if ((input.view.kind === 'file' || input.view.kind === 'manuscript') && input.convoOpen)
    return { threadId: input.mainThreadId, layer: 'conversation' }
  // A conversation with nothing focused is already in the middle column.
  return null
}
