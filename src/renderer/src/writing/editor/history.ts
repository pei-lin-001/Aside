/**
 * Undo granularity for the suggestion commands.
 *
 * ProseMirror's history groups changes that happen close together (500 ms) and
 * next to each other into one undo event. That is what a reader wants while
 * typing, and exactly wrong for a decision: accepting a suggestion right after
 * the model proposed it — a click, no pause — would land in the same event as
 * the proposal, so ⌘Z would skip the pending state instead of returning to it;
 * typing right after accepting would land in the same event as the accept, so ⌘Z
 * would take away both. Whether that happened would depend on how fast the
 * reader was, which is not a rule anyone can learn.
 *
 * `isolatedStep` pins a transaction to an event of its own on both sides:
 * `closeHistory` keeps it out of the previous event, and the meta it sets is
 * what the plugin below reads to seal it against the *next* change — with a
 * step-less `closeHistory` transaction, because the history plugin only starts a
 * new group when the state it keeps says so, and that state is written when a
 * transaction is applied. Doing it here rather than at each call site means a
 * command that returns an isolated transaction is one undo step whichever path
 * dispatched it (a card, the bubble, the model endpoint, a test).
 */
import { closeHistory } from 'prosemirror-history'
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state'

/** Set on a transaction that must be one undo event of its own. */
export const suggestionHistoryKey = new PluginKey<boolean>('suggestionHistory')

/**
 * Marks `tr` as one undo step: it neither joins the event before it nor lets
 * the change after it join. A transaction without steps is returned untouched —
 * there is nothing to undo, and sealing would only split the event that follows
 * for no reason.
 */
export function isolatedStep(tr: Transaction): Transaction {
  if (!tr.steps.length) return tr
  closeHistory(tr)
  return tr.setMeta(suggestionHistoryKey, true)
}

/**
 * Seals an isolated step against the change that comes after it.
 *
 * The transaction it appends has no steps: its whole job is to reset the
 * history plugin's "previous event" time, so the next edit starts a new group.
 * It is not seen by `onChange` (the document does not change) and it does not
 * trigger `appendTransaction` again (it does not carry the meta this plugin
 * looks for).
 */
export function suggestionHistoryPlugin(): Plugin {
  return new Plugin({
    key: suggestionHistoryKey,
    appendTransaction(transactions, _oldState, newState) {
      if (!transactions.some((tr) => tr.getMeta(suggestionHistoryKey) === true)) return null
      return closeHistory(newState.tr)
    }
  })
}
