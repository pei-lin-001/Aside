/**
 * The branch bar's list: the conversation's branches as a tree, in order of
 * what was asked last.
 *
 * Pure, so the shape and the order can be read (and checked) without a DOM,
 * and so the panel and a test cannot disagree about what "recent" means.
 *
 * Four facts decide where a row goes:
 *
 * - **A group is what a branch was forked from.** The branches asked straight
 *   beside the main conversation hang off one of its answers (`anchor.kind ===
 *   'node'`), so they are grouped by that answer: the heading is the question
 *   it answered. A branch opened on a file passage has no answer above it — it
 *   belongs to the file — so it gets a group of its own, named by the file. A
 *   thread whose parent is gone still gets a group, by the same anchor rule.
 * - **A branch asked inside another hangs under it.** The parent is the thread
 *   that owns the anchor node, whatever answer of it was forked from; the row
 *   is drawn under its parent's row, at any depth. That is the tree the reader
 *   walked, not the flat answer→branch relation the session stores.
 * - **Newest first**, and a subtree moves as one: a row's `newest` is the
 *   newest branch anywhere below it, siblings sort by that, and so does a
 *   group. A question asked a second ago inside a branch brings that branch —
 *   and the group it belongs to — to the top, instead of hiding it under an
 *   older sibling.
 * - **A blank branch is not a branch.** A box opened and never typed in is
 *   dropped when the reader leaves it (`isBlankBranch`), so listing one would
 *   be a row that empties itself on the first click. A blank branch that
 *   already carries a child is kept: the child is what makes it real.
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
  /** The newest branch in this row's subtree, itself included: what siblings sort by. */
  newest: number
  /**
   * Levels below the group heading: 1 for a branch forked straight from the
   * main conversation, 2 for one asked inside it.
   */
  depth: number
  /** Last among its siblings: the row draws └ instead of ├. */
  last: boolean
  /**
   * One flag per ancestor above the parent, telling the tree whether that
   * ancestor's stem still runs down (true) or stops at its └ (false). The row's
   * own cell is drawn separately, so the length is max(0, depth - 1).
   */
  guides: boolean[]
  /** Branches asked inside this one, newest subtree first. */
  children: BranchRow[]
}

export interface BranchGroup {
  /** The answer the group's branches hang off; null for a group opened from a file. */
  nodeId: string | null
  /** The question that answer answered, for the group's heading. */
  question: string
  /** The file a whole group was opened on; null for an answer's group. */
  doc?: string
  /** The branches forked straight from the conversation or the file, newest subtree first. */
  rows: BranchRow[]
  /** Newest branch in the group's whole tree, which is what the groups are sorted by. */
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

/** Every branch of the conversation, as a tree of groups, newest first. */
export function branchGroups(session: Session): BranchGroup[] {
  // A branch's parent is the thread that owns the node it was forked from.
  const children = new Map<string, Thread[]>()
  for (const thread of Object.values(session.threads)) {
    if (thread.id === session.mainThreadId) continue
    const parent = thread.parentThreadId
    if (!parent) continue
    const list = children.get(parent)
    if (list) list.push(thread)
    else children.set(parent, [thread])
  }

  // The newest branch below each thread. Cached before descending so a
  // hand-edited cycle ends at the value it had on the way in.
  const newest = new Map<string, number>()
  const subtreeNewest = (thread: Thread): number => {
    const known = newest.get(thread.id)
    if (known !== undefined) return known
    newest.set(thread.id, thread.createdAt)
    let latest = thread.createdAt
    for (const kid of children.get(thread.id) ?? []) {
      if (isBlankBranch(session, kid)) continue
      latest = Math.max(latest, subtreeNewest(kid))
    }
    newest.set(thread.id, latest)
    return latest
  }

  const siblings = (id: string): Thread[] =>
    (children.get(id) ?? [])
      .filter((thread) => !isBlankBranch(session, thread))
      .sort((a, b) => subtreeNewest(b) - subtreeNewest(a) || b.createdAt - a.createdAt)

  // A thread seen once is not drawn twice, and a cycle in a hand-edited file
  // ends at the branch it started from.
  const seen = new Set<string>()
  const build = (thread: Thread, depth: number, guides: boolean[], last: boolean): BranchRow => {
    seen.add(thread.id)
    const kids = siblings(thread.id).filter((kid) => !seen.has(kid.id))
    const row: BranchRow = {
      id: thread.id,
      label: threadLabel(session, thread),
      rounds: roundsOf(session, thread),
      createdAt: thread.createdAt,
      newest: subtreeNewest(thread),
      depth,
      last,
      guides,
      children: []
    }
    row.children = kids.map((kid, index) =>
      build(kid, depth + 1, [...guides, !last], index === kids.length - 1)
    )
    return row
  }

  // The roots: branches of the conversation itself, plus a branch whose parent
  // is gone. A cycle has no such root, so anything the walk from them does not
  // reach starts a group of its own — the fallback the branch tree uses too.
  const pending = new Map<
    string,
    { nodeId: string | null; question: string; doc?: string; roots: Thread[]; newest: number }
  >()
  const roots: Thread[] = []
  for (const thread of Object.values(session.threads)) {
    if (thread.id === session.mainThreadId) continue
    const parent = thread.parentThreadId
    if (!parent || parent === session.mainThreadId || !session.threads[parent]) roots.push(thread)
  }
  const reachable = new Set<string>()
  const mark = (thread: Thread) => {
    if (reachable.has(thread.id)) return
    reachable.add(thread.id)
    for (const kid of children.get(thread.id) ?? []) mark(kid)
  }
  for (const thread of roots) mark(thread)
  for (const thread of Object.values(session.threads)) {
    if (thread.id === session.mainThreadId || reachable.has(thread.id)) continue
    roots.push(thread)
    mark(thread)
  }

  for (const thread of roots) {
    if (isBlankBranch(session, thread)) continue
    const anchor = thread.anchor
    const nodeId = anchor?.kind === 'node' ? anchor.nodeId : null
    const key = nodeId ?? `doc:${anchor?.kind === 'doc' ? docLabel(anchor.doc) : ''}`
    let group = pending.get(key)
    if (!group) {
      group = {
        nodeId,
        question: nodeId ? questionBefore(session, nodeId) : '',
        ...(nodeId ? {} : { doc: anchor?.kind === 'doc' ? docLabel(anchor.doc) : '' }),
        roots: [],
        newest: 0
      }
      pending.set(key, group)
    }
    group.roots.push(thread)
    group.newest = Math.max(group.newest, subtreeNewest(thread))
  }

  const out: BranchGroup[] = []
  for (const group of pending.values()) {
    const ordered = group.roots.sort(
      (a, b) => subtreeNewest(b) - subtreeNewest(a) || b.createdAt - a.createdAt
    )
    out.push({
      nodeId: group.nodeId,
      question: group.question,
      ...(group.doc === undefined ? {} : { doc: group.doc }),
      rows: ordered.map((thread, index) =>
        build(thread, 1, [], index === ordered.length - 1)
      ),
      newest: group.newest
    })
  }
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
