import { answerTarget } from './noteAppend'
import { useChat } from './store'

/**
 * Following a note's link back to where the excerpt came from.
 *
 * A note may hold `aside://answer/<session>/<node>` (see `noteAppend`): the
 * scheme is the app's own, so a click never leaves for the system browser and
 * the window never navigates away from what it is showing. Everything else on a
 * note is an ordinary address and goes where every other link goes.
 *
 * Returns whether the address was one of ours, so a caller that also handles
 * ordinary links knows not to.
 */
export function openNoteHref(href: string): boolean {
  const target = answerTarget(href)
  if (!target) return false
  void useChat.getState().openAnswer(target.sessionId, target.nodeId)
  return true
}
