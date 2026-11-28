import { belongsToActiveStream } from '../../../shared/streamEvent'
import type { KeyStatus, Project, SessionMeta, Settings } from '../../../shared/types'
import { processDuration } from '../answerParts'
import * as tree from '../session'
import { rawErrorText } from './notice'
import { persist } from './persist'
import { flushDelta, noteToolCall, queueDelta, settling } from './stream'
import type { BootSlice, SliceCreator, StoreGet } from './types'

/** Opens the first conversation in the list that actually loads. */
export async function openFirst(get: StoreGet, ids: string[]): Promise<boolean> {
  for (const id of ids) if (await get().openSession(id, { quiet: true })) return true
  return false
}

export const bootSlice: SliceCreator<BootSlice> = (set, get) => ({
  async boot() {
    let settings: Settings
    let keyStatus: Record<string, KeyStatus>
    let sessions: SessionMeta[]
    let projects: Project[]
    try {
      settings = await window.api.getSettings()
      ;[keyStatus, sessions, projects] = await Promise.all([
        window.api.keyStatus(settings.providers),
        window.api.listSessions(),
        window.api.listProjects()
      ])
    } catch (error) {
      set({ ready: true, bootError: rawErrorText(error) })
      return
    }
    set({ settings, keyStatus, sessions, projects, ready: true, bootError: null })

    window.api.onChatEvent((event) => {
      const state = get()
      if (!state.session) return
      const active = state.stream
      const onActive = active?.requestId === event.requestId
      // A stopped request may still finish the tool it was running and report
      // the round that ran; those events belong on its node, not in the bin.
      const stopped = onActive ? undefined : settling.get(event.requestId)
      if (!onActive && !stopped) return
      const final = event.type === 'error' || event.type === 'aborted' || event.type === 'done'
      // The request is over, even if the reader has moved to another session:
      // stop remembering it so a long-lived window does not accumulate stops.
      if (stopped && final) settling.delete(event.requestId)
      if (stopped && stopped.sessionId !== state.session.id) return
      const nodeId = onActive ? active!.nodeId : stopped!.nodeId
      if (!state.session.nodes[nodeId]) return

      if (event.type === 'delta') {
        if (onActive) queueDelta(set, get, event.channel, event.text)
        return
      }
      if (event.type === 'usage') {
        const node = state.session.nodes[nodeId]
        const next = tree.patchNode(state.session, nodeId, {
          usage: tree.addUsage(node.usage, event.usage)
        })
        // Not saved here: a tool loop reports usage between rounds, and each save
        // clones the whole session over IPC for a figure the turn's own save
        // (done, error or stop) carries anyway.
        set({ session: { ...next, usage: tree.totalUsage(next) } })
        return
      }
      if (event.type === 'wire') {
        // Cumulative, so each report replaces the last. A stopped round may
        // still have run a write before the stop; this keeps that record.
        const next = tree.patchNode(state.session, nodeId, { wire: event.messages })
        set({ session: next })
        persist(next)
        return
      }
      if (event.type === 'tool') {
        // Queued prose belongs to the round that just called the tool; land it
        // first, or the row jumps above its own narration.
        flushDelta(set, get)
        const live = get()
        if (!live.session) return
        const node = live.session.nodes[nodeId]
        if (!node) return
        if (onActive) noteToolCall()
        // An approval row that arrives after the stop has no live request to
        // answer it; settle it here rather than show two dead buttons.
        const call =
          !onActive && event.call.status === 'pending'
            ? { ...event.call, status: 'denied' as const, output: '已停止，没有执行' }
            : event.call
        // The call sits where it happened: between the prose before it and after.
        const parts = node.parts ?? []
        const index = parts.findIndex((part) => part.kind === 'tool' && part.call.id === call.id)
        const next =
          index >= 0
            ? parts.map((part, at) => (at === index ? { kind: 'tool' as const, call } : part))
            : [...parts, { kind: 'tool' as const, call }]
        set({ session: tree.patchNode(live.session, nodeId, { parts: next }) })
        return
      }
      // A final event for a request the reader already stopped: the node and
      // its last tool rows are final now, so save them and stop listening.
      if (stopped) {
        settling.delete(event.requestId)
        const live = get()
        if (live.session) persist(live.session, true)
        return
      }
      // Land anything still queued before closing the stream, or the tail is lost.
      flushDelta(set, get)
      const { session, stream } = get()
      if (!session || !stream || !belongsToActiveStream(stream, event)) return
      if (event.type === 'error') {
        const node = session.nodes[stream.nodeId]
        const processMs = node ? processDuration(node, Date.now()) : undefined
        set({
          session: tree.patchNode(session, stream.nodeId, {
            error: event.message,
            ...(processMs !== undefined ? { processMs } : {})
          }),
          stream: null
        })
        persist(get().session!, true)
        return
      }
      if (event.type === 'aborted' || event.type === 'done') {
        const node = session.nodes[stream.nodeId]
        const processMs = node ? processDuration(node, Date.now()) : undefined
        let next =
          processMs !== undefined
            ? tree.patchNode(session, stream.nodeId, { processMs })
            : session
        if (!node?.content.trim())
          next = tree.patchNode(next, stream.nodeId, {
            error: event.type === 'aborted' ? '已停止生成' : '模型没有返回内容'
          })
        // The provider's output count is final by now, so this pair of stamps
        // is what the idle tok/s figure is recomputed from after a reload.
        if (
          event.type === 'done' &&
          node?.content.trim() &&
          node.usage?.output !== undefined &&
          stream.firstTokenAt !== undefined
        )
          next = tree.patchNode(next, stream.nodeId, {
            timing: { firstTokenAt: stream.firstTokenAt, doneAt: Date.now() }
          })
        set({ session: next, stream: null })
        persist(next, true)
        const onMain = session.threads[session.mainThreadId]?.nodeIds.includes(stream.nodeId)
        if (event.type === 'done' && onMain && node?.content.trim())
          void get().nameSession(session.id)
      }
    })

    // The remembered conversation may be gone; falling back here is what keeps
    // the splash from waiting on a session that will never arrive.
    const ids = tree.startupCandidates(
      settings.activeSessionId,
      sessions.map((meta) => meta.id)
    )
    if (!(await openFirst(get, ids))) await get().newSession()
  }
})
