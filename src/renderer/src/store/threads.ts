import type { Note, Session } from '../../../shared/types'
import { answerLabel, answerLink, appendExcerpt, alreadyKept } from '../noteAppend'
import { currentNoteTarget } from '../noteTarget'
import { uid } from '../session'
import * as tree from '../session'
import { jumpTiming } from '../jumpWash'
import { prefersReducedMotion } from '../motion.ts'
import { reportError } from './notice'
import { persist } from './persist'
import type { SliceCreator, StoreGet, ThreadsSlice } from './types'

/**
 * The note an excerpt goes to: the one the sheet has open, or a fresh note for
 * this conversation. A fresh one is written to disk first, because the append
 * writes the same file again and the notebook's list must find both.
 */
async function targetNote(get: StoreGet): Promise<Note> {
  const target = currentNoteTarget()
  const openId = target?.openId() ?? null
  if (openId) {
    const note = await window.api.getNote(openId)
    if (note) return note
  }
  const sessionId = get().session?.id
  const now = Date.now()
  return {
    id: uid(),
    title: '',
    text: '',
    ...(sessionId ? { sessionId } : {}),
    createdAt: now,
    updatedAt: now
  }
}

/** The markdown of one answer as the note keeps it: every answer block, in order. */
export function answerMarkdown(session: Session, nodeId: string): string {
  const node = session.nodes[nodeId]
  if (!node) return ''
  // Only what the reader read as the answer: the process fold (thinking, calls)
  // is not part of it, exactly as the copy button takes it.
  const parts = node.parts ?? []
  const lastCall = parts.reduce((at, part, index) => (part.kind === 'tool' ? index : at), -1)
  const answer = parts
    .filter((part, index) => part.kind === 'text' && index > lastCall)
    .map((part) => (part.kind === 'text' ? part.text : ''))
    .join('\n\n')
  return (answer || node.content).trim()
}

/**
 * The branch of one answer the reader was in last. It is a fact about this
 * window, not about the conversation: a reload forgets it, and the answer's
 * fork action then falls back to the oldest branch, which is also the one the
 * chips list first.
 */
const recentForks = new Map<string, string>()
const forkKey = (sessionId: string, nodeId: string) => `${sessionId}:${nodeId}`

/** Notes the branch a reader is entering, when it hangs off an answer. */
function rememberFork(
  state: { session: Session | null; focusThreadId: string | null },
  threadId: string
): void {
  const session = state.session
  const anchor = session?.threads[threadId]?.anchor
  if (!session || anchor?.kind !== 'node') return
  recentForks.set(forkKey(session.id, anchor.nodeId), threadId)
}

export const threadsSlice: SliceCreator<ThreadsSlice> = (set, get) => ({
  fork(parentThreadId, nodeId, quote) {
    const { session, settings } = get()
    if (!session || !settings) return
    // An empty branch the reader opened and left is not on the tree to open
    // again: pressing the same answer's fork once more reuses the branch it
    // made the first time instead of adding a second empty one beside it.
    const existing = tree
      .threadsForkedAt(session, nodeId)
      .find((thread) => thread.parentThreadId === parentThreadId && thread.nodeIds.length === 0)
    if (existing && !quote) {
      rememberFork(get(), existing.id)
      set({ focusThreadId: existing.id })
      return
    }
    const { session: next, threadId } = tree.forkThread(
      session,
      parentThreadId,
      nodeId,
      settings.branchPresetId,
      quote
    )
    rememberFork({ ...get(), session: next }, threadId)
    set({ session: next, focusThreadId: threadId })
    // Saved at once, not debounced: the branch is structure the reader just
    // created, and an unsent draft typed into it is keyed by this thread id. A
    // quit inside the debounce window would leave the words pointing at a
    // branch that no file knows, and the next fork would make a different one.
    void persist(next, true)
  },

  recentFork(_parentThreadId, nodeId) {
    const { session, focusThreadId } = get()
    if (!session) return null
    // The reader may be standing in the branch right now.
    const standing = focusThreadId ? session.threads[focusThreadId] : undefined
    if (standing?.anchor?.kind === 'node' && standing.anchor.nodeId === nodeId)
      return focusThreadId
    // A remembered branch that is gone (deleted, or never used and dropped) is
    // no answer: the caller opens the oldest one instead.
    const remembered = recentForks.get(forkKey(session.id, nodeId))
    return remembered && session.threads[remembered] ? remembered : null
  },

  /**
   * Opening the same branch again — the fork button on an answer that already
   * has one, a breadcrumb, the list — never adds a second branch: it shows the
   * one that is already there. `fork` above is the only creator.
   */
  focus(threadId) {
    const { session, focusThreadId } = get()
    if (!session) {
      set({ focusThreadId: threadId })
      return
    }
    // Switching away from a branch nobody asked anything in drops that box:
    // it existed to be typed in, and it is not part of the conversation.
    const blank =
      focusThreadId && focusThreadId !== threadId ? session.threads[focusThreadId] : undefined
    if (blank && tree.isBlankBranch(session, blank)) {
      const next = tree.removeThreads(session, [blank.id])
      // Recorded before the return: the branch the reader is entering is where
      // the answer's own fork action goes next.
      rememberFork({ session: next, focusThreadId: null }, threadId ?? '')
      set({ session: next, focusThreadId: threadId })
      void persist(next)
      return
    }
    if (threadId && focusThreadId !== threadId) {
      const target = session.threads[threadId]
      // Its empty box was dropped when the reader left it; a branch named by an
      // older screen has nothing to show.
      if (!target) {
        set({ focusThreadId: null })
        return
      }
    }
    rememberFork({ session, focusThreadId }, threadId ?? '')
    set({ focusThreadId: threadId })
  },

  /**
   * Deletes one branch and everything that hangs from it, then steps back to
   * the layer it was opened from. The conversation's own messages stay: a
   * branch is a path through them, and the main column never loses an answer
   * because a question asked beside it was removed.
   */
  removeBranch(threadId) {
    const session = get().session
    if (!session) return
    const ids = tree.threadSubtree(session, threadId)
    if (!ids.length) return
    // Keep the removed rows and their messages in the store until the notice
    // goes: 撤销 writes exactly these back, and a notice replaced by another
    // deletion drops them.
    const removedThreads: Session['threads'] = {}
    const removedNodes: Session['nodes'] = {}
    for (const id of ids) {
      const thread = session.threads[id]
      if (!thread) continue
      removedThreads[id] = thread
      for (const nodeId of thread.nodeIds) {
        const node = session.nodes[nodeId]
        if (node) removedNodes[nodeId] = node
      }
    }
    const focusThreadId = get().focusThreadId
    const next = tree.removeThreads(session, ids)
    // The reader may have been looking at the branch or at one of its children;
    // both are gone, so the column goes back to what the branch hung off.
    const standing = focusThreadId && ids.includes(focusThreadId)
    get().notify('已删除分支', {
      action: { label: '撤销', target: { kind: 'undo' } }
    })
    set({
      session: next,
      focusThreadId: standing ? tree.parentFocus(session, threadId) : focusThreadId,
      undo: {
        kind: 'branch',
        sessionId: session.id,
        rootId: threadId,
        threads: removedThreads,
        nodes: removedNodes
      }
    })
    void persist(next, true)
  },

  async keepInNote({ nodeId, question, markdown }) {
    const { session } = get()
    if (!session) return
    try {
      const excerpt = (markdown ?? '').trim() || answerMarkdown(session, nodeId)
      if (!excerpt) return
      const href = answerLink({ sessionId: session.id, nodeId })
      const label = answerLabel(session, nodeId, question)
      const note = await targetNote(get)
      const target = currentNoteTarget()
      // The sheet may be mid-sentence: land its own words before the disk read
      // that the append is based on, or they would be written over.
      if (target && note.id === target.openId()) await target.settle()
      const stored = (await window.api.getNote(note.id)) ?? note
      if (alreadyKept(stored, href) && !markdown) {
        get().notify('已在笔记里')
        return
      }
      const plan = appendExcerpt(stored, excerpt, href, label)
      const next: Note = { ...stored, text: plan.text, updatedAt: Date.now() }
      await window.api.saveNote(next)
      target?.refresh(next)
      get().notify('已存入笔记')
    } catch (error) {
      reportError(error, { what: '存入笔记' })
    }
  },

  async openAnswer(sessionId, nodeId) {
    const open = await get().openSession(sessionId, { quiet: true })
    const session = open ? get().session : null
    const node = session?.nodes[nodeId]
    if (!session || !node) {
      // The conversation was deleted, or the answer was regenerated away: a
      // link can outlive its target, and saying so is all a note can do.
      get().notify('回答已删除')
      return
    }
    // The answer may be in a branch: showing it means focusing that branch, or
    // the reader would land on the main column and see nothing of it.
    const thread = Object.values(session.threads).find((item) => item.nodeIds.includes(nodeId))
    if (thread && thread.id !== session.mainThreadId) get().focus(thread.id)
    // The column is built from the store a frame later; the place is marked and
    // washed the way any other jump is, for as long as the wash lasts.
    const calm = prefersReducedMotion()
    requestAnimationFrame(() => {
      const element = document.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(nodeId)}"]`)
      if (!element) return
      element.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' })
      const timing = jumpTiming(calm)
      element.classList.add('is-jump')
      window.setTimeout(() => element.classList.remove('is-jump'), timing.total)
    })
  },

  setPreset(threadId, presetId) {
    const session = get().session
    if (!session) return
    const switched = tree.setThreadPreset(session, threadId, presetId)
    const thread = switched.threads[threadId]
    // Remove the old model's explicit thinking override entirely. Keeping an
    // empty string would suppress the newly selected preset's own default.
    const next = thread
      ? {
          ...switched,
          threads: {
            ...switched.threads,
            [threadId]: { ...thread, thinking: undefined }
          }
        }
      : switched
    set({ session: next })
    persist(next)
  },

  setThinking(threadId, thinking) {
    const session = get().session
    if (!session) return
    const next = tree.setThreadThinking(session, threadId, thinking)
    set({ session: next })
    persist(next)
  },

  /**
   * The permission mode is the conversation's, so the picker in either column
   * changes what both of them send. A thread that already carries its own
   * value keeps it: the switch edits the conversation, not that override.
   */
  setPermission(permission) {
    const session = get().session
    if (!session) return
    const next = tree.setSessionPermission(session, permission)
    set({ session: next })
    persist(next)
  }
})
