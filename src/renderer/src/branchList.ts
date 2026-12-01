/**
 * The branch bar's list: the conversation's branches, grouped by the answer
 * each one hangs off, newest group first.
 *
 * Pure, so the order and the wording can be read (and checked) without a DOM,
 * and so the panel and a test cannot disagree about what "recent" means.
 *
 * Three facts decide where a row goes:
 *
 * - **The group** is the answer the branch was forked from (`anchor.kind ===
 *   'node'`). A branch opened on a file passage has no answer above it — it
 *   belongs to the file — so it gets a group of its own, named by the file,
 *   rather than being filed under whatever answer happens to be newest.
 * - **Newest first** is the branch's own `createdAt`, inside a group and across
 *   groups: the question asked a second ago is at the top, the one being
 *   answered right now included.
 * - **A blank branch is not a branch.** A box opened and never typed in is
 *   dropped when the reader leaves it (`isBlankBranch`), so listing one would
 *   be a row that empties itself on the first click.
 */

import { docLabel } from '../../shared/docRef.ts'
import type { Session, Thread } from '../../shared/types'
import { isBlankBranch, questionBefore, threadLabel } from './session.ts'

export interface BranchRow {
  id: string
  label: string
  /** Rounds the model answered in this branch; its own, not the inherited ones. */
  rounds: number
  createdAt: number
}

export interface BranchGroup {
  /** The answer the group's branches hang off; null for a group opened from a file. */
  nodeId: string | null
  /** The question that answer answered, for the group's heading. */
  question: string
  /** The file a whole group was opened on; null for an answer's group. */
  doc?: string
  rows: BranchRow[]
  /** Newest branch in the group, which is what the groups are sorted by. */
  newest: number
}

/** Rounds answered in a thread, as the stats line counts them. */
function roundsOf(session: Session, thread: Thread): number {
  let count = 0
  for (const id of thread.nodeIds) {
    const node = session.nodes[id]
    if (node?.role === 'assistant' && node.content.trim()) count += 1
  }
  return count
}

/** Every branch of the conversation, in the bar's order. */
export function branchGroups(session: Session): BranchGroup[] {
  const groups = new Map<string, BranchGroup>()

  for (const thread of Object.values(session.threads)) {
    if (thread.id === session.mainThreadId) continue
    if (isBlankBranch(session, thread)) continue
    const anchor = thread.anchor
    const nodeId = anchor?.kind === 'node' ? anchor.nodeId : null
    const key = nodeId ?? `doc:${anchor?.kind === 'doc' ? docLabel(anchor.doc) : ''}`
    let group = groups.get(key)
    if (!group) {
      group = {
        nodeId,
        question: nodeId ? questionBefore(session, nodeId) : '',
        ...(nodeId ? {} : { doc: anchor?.kind === 'doc' ? docLabel(anchor.doc) : '' }),
        rows: [],
        newest: 0
      }
      groups.set(key, group)
    }
    group.rows.push({
      id: thread.id,
      label: threadLabel(session, thread),
      rounds: roundsOf(session, thread),
      createdAt: thread.createdAt
    })
    if (thread.createdAt > group.newest) group.newest = thread.createdAt
  }

  const out = [...groups.values()]
  for (const group of out) group.rows.sort((a, b) => b.createdAt - a.createdAt)
  out.sort((a, b) => b.newest - a.newest)
  return out
}

/**
 * The answer a branch opened by 「新分支」 hangs off: the newest answer of the
 * thread the reader is looking at. In the main conversation that is the last
 * answer on the page; inside a branch it is the last answer of that branch,
 * which is what the reader is reading.
 *
 * Null when the thread has no answer yet — there is then nothing to fork from.
 */
export function newestAnswer(session: Session, threadId: string): string | null {
  const thread = session.threads[threadId]
  if (!thread) return null
  for (let at = thread.nodeIds.length - 1; at >= 0; at -= 1) {
    const id = thread.nodeIds[at]
    const node = session.nodes[id]
    if (node?.role === 'assistant' && node.content.trim()) return id
  }
  return null
}
