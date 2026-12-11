import type { StoredDrafts } from '../../../shared/draftFile'
import type { KeyStatus, Project, SessionMeta, Settings } from '../../../shared/types'
import { loadDrafts } from '../composerDraft'
import * as tree from '../session'
import {
  applyToolCall,
  applyUsage,
  applyWire,
  finishSession,
  hasRuns,
  patchRun,
  removeRun,
  runSession,
  writeRunSession
} from '../streamRuns'
import { cancelPartialSave, flushDeltas, queueDelta, requestPartialSave } from './stream'
import { rawErrorText } from './notice'
import { persist, savesSettled } from './persist'
import type { BootSlice, SliceCreator, StoreGet, StoreSet } from './types'

/** Opens the first conversation in the list that actually loads. */
export async function openFirst(get: StoreGet, ids: string[]): Promise<boolean> {
  for (const id of ids) if (await get().openSession(id, { quiet: true })) return true
  return false
}

/**
 * A background conversation's final answer is on disk now. Only then may its
 * live copy go: opening it in between must find memory, not a file that is one
 * write behind. A run that started meanwhile keeps the copy anyway.
 */
async function releaseBackground(
  set: StoreSet,
  get: StoreGet,
  sessionId: string
): Promise<void> {
  // The answer may not be the last write this conversation asked for (another
  // run just ended, a title is being requested): only after the queue drains can
  // the file be trusted to hold it all.
  await savesSettled()
  try {
    set({ sessions: await window.api.listSessions() })
  } catch {
    // The rail keeps its last list; nothing the reader asked for depends on it.
  }
  const state = get()
  if (state.session?.id === sessionId) return
  if (hasRuns(state.runs, sessionId)) return
  if (!state.liveSessions[sessionId]) return
  const liveSessions = { ...state.liveSessions }
  delete liveSessions[sessionId]
  set({ liveSessions })
}

export const bootSlice: SliceCreator<BootSlice> = (set, get) => ({
  async boot() {
    let settings: Settings
    let keyStatus: Record<string, KeyStatus>
    let sessions: SessionMeta[]
    let projects: Project[]
    let drafts: StoredDrafts
    try {
      settings = await window.api.getSettings()
      ;[keyStatus, sessions, projects, drafts] = await Promise.all([
        window.api.keyStatus(settings.providers),
        window.api.listSessions(),
        window.api.listProjects(),
        window.api.listDrafts()
      ])
    } catch (error) {
      set({ ready: true, bootError: rawErrorText(error) })
      return
    }
    // Before `ready` renders the first composer: a restored draft is the value
    // its first paint shows, not something that arrives after a blank frame.
    loadDrafts(drafts)
    set({ settings, keyStatus, sessions, projects, ready: true, bootError: null })
    // The rail's 文稿 count is data before the list is ever opened.
    void get().loadManuscripts()

    window.api.onChatEvent((event) => {
      const state = get()
      // The run says which conversation and aside this event belongs to. What
      // the window shows is a different question, and never decides it.
      const run = state.runs[event.requestId]
      if (!run) return
      const session = runSession(state, run)
      if (!session || !session.nodes[run.nodeId]) {
        // The conversation or its answer is gone (deleted, or a file took its
        // place); a final event still has to retire the run, or its spinner
        // and stop button would never end.
        if (event.type === 'error' || event.type === 'aborted' || event.type === 'done')
          set(removeRun(state, event.requestId))
        return
      }

      if (event.type === 'delta') {
        // Deltas still arriving for a stopped turn are noise: its node is closed.
        if (!run.stopped) {
          // The first word means the retry answered: the label goes back to
          // 思考中 / 回答中.
          if (run.retry) set(patchRun(state, { ...run, retry: undefined }))
          queueDelta(set, get, event.requestId, event.channel, event.text)
        }
        return
      }
      if (event.type === 'retry') {
        if (run.stopped) return
        set(patchRun(state, { ...run, retry: { attempt: event.attempt, max: event.max } }))
        return
      }
      if (event.type === 'usage') {
        const next = applyUsage(session, run, event.usage)
        if (next !== session) set(writeRunSession(state, next))
        // Not saved here: a tool loop reports usage between rounds, and each save
        // clones the whole session over IPC for a figure the turn's own save
        // (done, error or stop) carries anyway.
        return
      }
      if (event.type === 'wire') {
        // Cumulative, so each report replaces the last. A stopped round may
        // still have run a write before the stop; this keeps that record.
        const next = applyWire(session, run, event.messages)
        if (next !== session) {
          set(writeRunSession(state, next))
          persist(next)
        }
        return
      }
      if (event.type === 'tool') {
        // Queued prose belongs to the round that just called the tool; land it
        // first, or the row jumps above its own narration.
        flushDeltas(set, get, event.requestId)
        const live = get()
        const liveRun = live.runs[event.requestId]
        if (!liveRun) return
        const target = runSession(live, liveRun)
        if (!target) return
        const next = applyToolCall(target, liveRun, event.call, liveRun.stopped === true)
        set({
          ...writeRunSession(live, next),
          ...(liveRun.stopped
            ? {}
            : patchRun(live, { ...liveRun, afterTool: true, retry: undefined }))
        })
        requestPartialSave(next)
        return
      }

      // A final event, for a live turn or for the tail of a stopped one. Land
      // anything still queued first, or the last words are lost.
      flushDeltas(set, get, event.requestId)
      const live = get()
      const finalRun = live.runs[event.requestId]
      if (!finalRun) return
      const target = runSession(live, finalRun)
      if (!target) {
        set(removeRun(live, event.requestId))
        return
      }
      const result = finishSession(target, finalRun, event, Date.now())
      // Saved for background and foreground alike; the file is the same one.
      cancelPartialSave(result.session.id)
      const saved = persist(result.session, true)
      set({ ...writeRunSession(live, result.session), ...removeRun(live, event.requestId) })
      const naming =
        event.type === 'done' && result.answered && result.onMain
          ? get().nameSession(result.session.id)
          : Promise.resolve()
      if (live.session?.id !== result.session.id) {
        // The reader is elsewhere; the rail still learns the new time and, once
        // the title request settles, the title.
        void Promise.all([saved, naming])
          .catch(() => undefined)
          .then(() => releaseBackground(set, get, result.session.id))
      }
    })

    // The remembered conversation may be gone; falling back here is what keeps
    // the splash from waiting on a session that will never arrive.
    // A manuscript's conversation is never a starting point: without its
    // manuscript open it has nothing to show.
    const listed = sessions.filter((meta) => !meta.manuscript).map((meta) => meta.id)
    // The remembered conversation may itself be a manuscript's (the reader quit
    // while writing): it is not a starting point without its manuscript open.
    const remembered = listed.includes(settings.activeSessionId ?? '')
      ? settings.activeSessionId
      : undefined
    const ids = tree.startupCandidates(remembered, listed)
    if (!(await openFirst(get, ids))) await get().newSession()
  }
})
