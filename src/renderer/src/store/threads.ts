import * as tree from '../session'
import { persist } from './persist'
import type { SliceCreator, ThreadsSlice } from './types'

export const threadsSlice: SliceCreator<ThreadsSlice> = (set, get) => ({
  fork(parentThreadId, nodeId, quote) {
    const { session, settings } = get()
    if (!session || !settings) return
    const { session: next, threadId } = tree.forkThread(
      session,
      parentThreadId,
      nodeId,
      settings.branchPresetId,
      quote
    )
    set({ session: next, focusThreadId: threadId })
    persist(next)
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
  }
})
