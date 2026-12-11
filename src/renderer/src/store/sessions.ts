import { docKey, sessionProjectId } from '../../../shared/docRef'
import {
  modelTitle,
  moveSessionProject,
  orderSessionRows,
  pinSession,
  readerRename,
  readerTitle
} from '../../../shared/sessionRows'
import type { DocRef, SessionMeta } from '../../../shared/types'
import * as tree from '../session'
import {
  forgetSession,
  parkSession,
  runsOfSession,
  settleInterrupted,
  writeRunSession
} from '../streamRuns'
import { openFirst } from './boot'
import { reportError, textNotice } from './notice'
import { cancelSessionSave, flushSessionSave, persist, resumeSessionSaves, savesSettled } from './persist'
import type { SessionsSlice, SliceCreator, Store, StoreGet, StoreSet } from './types'

/**
 * Every switch takes a number; a session file that finishes loading after a
 * newer switch has begun must not put itself on screen.
 */
let switchSeq = 0

/** Conversations deleted while their file was being read; the read must not land. */
const cancelledLoads = new Set<string>()

/** A delete won the race against an in-flight open of the same conversation. */
export function cancelPendingOpen(id: string): void {
  cancelledLoads.add(id)
}

/**
 * The file a legacy document session was opened on, read back before it is
 * shown: the reader's old asides point into that text, and the wash in it is
 * how they find them again (revision §3.3). The read comes first so a file that
 * is gone, binary or unreadable leaves the conversation where it is instead of
 * flashing an error page at someone who only wanted their old conversation.
 */
async function reopenDocument(
  get: StoreGet,
  sessionId: string,
  doc: Extract<DocRef, { kind: 'file' }>
): Promise<void> {
  try {
    const file = await window.api.readDoc({ projectId: doc.projectId, path: doc.path })
    // The reader may have opened another conversation while the file was read.
    if (get().session?.id !== sessionId) return
    await get().openFile(doc, file)
  } catch {
    // The conversation is the session; there is nothing to report.
  }
}

/**
 * Drops a quote's jump once the session switch has settled the middle column.
 * A jump is a place in the file that was on screen when a quote was clicked;
 * the file it names is gone from the view, so the jump must not wait for a
 * later reopen of that file and scroll somewhere the reader did not ask for.
 * A file `syncProjectFile` kept is still the one the jump means, so it stays.
 */
function dropStaleJump(get: StoreGet): void {
  const { docJump, view } = get()
  if (!docJump) return
  if (view.kind === 'file' && docKey(view.doc) === docJump.key) return
  get().clearDocJump(docJump)
}

/**
 * Before another conversation takes the screen, keep a copy the open one's
 * runs can write to. The switch itself never stops those runs.
 */
function parkOpenSession(get: StoreGet): Partial<Store> {
  return parkSession(get())
}

/**
 * Before another conversation takes the screen: a branch whose input box was
 * opened and never typed in is not part of what is left behind. It was one
 * keystroke away from being nothing, and it costs the reader a row on the tree
 * every time they open the conversation.
 */
function settleBlankBranches(set: StoreSet, get: StoreGet): Partial<Store> {
  const state = get()
  const session = state.session
  if (!session) return {}
  const blanks = tree.blankBranches(session)
  if (!blanks.length) return {}
  const next = tree.removeThreads(session, blanks)
  void persist(next)
  const focused = state.focusThreadId && blanks.includes(state.focusThreadId)
  return { session: next, ...(focused ? { focusThreadId: null } : {}) }
}

/** The id's row patched, then put back in the rail's one order. */
function withMeta(
  sessions: SessionMeta[],
  id: string,
  patch: (meta: SessionMeta) => SessionMeta
): SessionMeta[] {
  return orderSessionRows(sessions.map((meta) => (meta.id === id ? patch(meta) : meta)))
}

/** A conversation's runs die with it; nothing else is touched. */
function abortSessionRuns(set: StoreSet, get: StoreGet, sessionId: string): void {
  const state = get()
  if (!runsOfSession(state.runs, sessionId).length && !state.liveSessions[sessionId]) return
  for (const run of runsOfSession(state.runs, sessionId)) window.api.abort(run.requestId)
  set(forgetSession(state, sessionId))
}

export const sessionsSlice: SliceCreator<SessionsSlice> = (set, get) => ({
  /** One shot per session: name it with the fast preset, then leave it alone. */
  async nameSession(id) {
    const state = get()
    // The answer may have finished while the reader was in another
    // conversation; its live copy is the one that gets the title.
    const session = state.session?.id === id ? state.session : state.liveSessions[id]
    if (!session || session.named) return
    const { settings } = state
    const preset =
      settings?.presets.find((item) => item.id === settings.branchPresetId) ?? settings?.presets[0]
    const provider = settings?.providers.find((item) => item.id === preset?.providerId)
    if (!preset || !provider) return
    const thread = session.threads[session.mainThreadId]
    const opening = (thread?.nodeIds ?? [])
      .slice(0, 2)
      .map((nodeId) => session.nodes[nodeId])
      .filter(Boolean)
    const text = opening
      .map((node) => `${node.role === 'user' ? '问' : '答'}：${node.content.slice(0, 800)}`)
      .join('\n\n')
    if (!text) return
    // Mark before the request: a slow or failing namer must not re-run every turn.
    // Saved at once so a background release cannot drop the copy before this
    // record is in the queue.
    const marked = { ...session, named: true }
    set(writeRunSession(get(), marked))
    void persist(marked, true)
    let title = ''
    try {
      title = await window.api.suggestTitle({ provider, model: preset.model, text })
    } catch {
      // The question's first line already stands in as the title.
    }
    if (!title) return
    const live = get()
    const current = live.session?.id === id ? live.session : live.liveSessions[id]
    if (!current || current.id !== id) return
    // Checked now, not when the request started: the reader may have renamed
    // the conversation while the title model was answering.
    const next = modelTitle(current, title)
    if (!next) return
    set(writeRunSession(live, next))
    if (!(await persist(next, true))) return
    try {
      set({ sessions: await window.api.listSessions() })
    } catch (error) {
      reportError(error, { what: '读取对话列表' })
    }
  },

  async renameSession(id, title) {
    const clean = readerTitle(title)
    if (clean === null) return
    const state = get()
    // The open conversation, or the copy a background run writes into, is what
    // a later stream save reads. Patch it in memory first, then persist through
    // the same queue as every other save: a 400 ms save holding the old title
    // is cancelled, so no later write can put it back.
    const live = state.session?.id === id ? state.session : state.liveSessions[id]
    const next = live ? readerRename(live, clean) : null
    set({ sessions: withMeta(state.sessions, id, (meta) => ({ ...meta, title: clean })) })
    if (next) {
      set(writeRunSession(get(), next))
      await persist(next, true)
      return
    }
    try {
      // A full save already queued, or still waiting on its 400 ms debounce,
      // carries the old title; land it before the main process edits the file.
      await flushSessionSave(id)
      await window.api.renameSession(id, clean)
    } catch (error) {
      reportError(error, { what: '重命名对话' })
    }
  },

  async setPinned(id, pinned) {
    const now = Date.now()
    const state = get()
    const live = state.session?.id === id ? state.session : state.liveSessions[id]
    const next = live ? pinSession(live, pinned, now) : null
    set({
      sessions: withMeta(state.sessions, id, (meta) => {
        if (!pinned) {
          const { pinnedAt: _pinned, ...rest } = meta
          return rest
        }
        return { ...meta, pinnedAt: meta.pinnedAt ?? now }
      })
    })
    if (next && next !== live) {
      set(writeRunSession(get(), next))
      await persist(next, true)
      return
    }
    if (live) return
    try {
      await flushSessionSave(id)
      await window.api.setPinned(id, pinned)
    } catch (error) {
      reportError(error, { what: '置顶对话' })
    }
  },

  async moveSession(id, projectId) {
    const state = get()
    // The open conversation, or the copy a background run writes into, is what
    // the next turn reads its scope from; it moves with the file on disk.
    const live = state.session?.id === id ? state.session : state.liveSessions[id]
    const next = live ? moveSessionProject(live, projectId) : null
    set({
      sessions: withMeta(state.sessions, id, (meta) => {
        if (projectId === null) {
          const { projectId: _project, ...rest } = meta
          return rest
        }
        return { ...meta, projectId }
      })
    })
    // The open conversation moves in memory as well, so the next turn builds
    // its scope from the new project instead of the old session object.
    if (next && next !== live) set(writeRunSession(get(), next))
    try {
      // A queued full save carries the old project; land it before the move.
      // The main process then changes only `projectId`, file and index together.
      await flushSessionSave(id)
      await window.api.moveSession(id, projectId)
    } catch (error) {
      reportError(error, { what: '移动对话' })
    }
  },

  async newSession(projectId, options) {
    // A running conversation is parked, never stopped: it keeps streaming in
    // the background and the reader can come back to it.
    switchSeq += 1
    const parked = { ...parkOpenSession(get), ...settleBlankBranches(set, get) }
    const session = tree.createSession(projectId)
    set({
      ...parked,
      session,
      focusThreadId: null,
      settingsOpen: false,
      quickOpen: false
    })
    if (!options?.keepMiddle) void get().syncProjectFile(projectId)
    // A quote's jump is a place in the file that was on screen; a switch to
    // another session must not carry it over (see `dropStaleJump`).
    dropStaleJump(get)
    if (!(await persist(session, true))) return
    try {
      set({ sessions: await window.api.listSessions() })
    } catch (error) {
      reportError(error, { what: '读取对话列表' })
    }
    get().updateSettings({ activeSessionId: session.id })
  },

  async openSession(id, options) {
    const before = get()
    // Already there: reloading the file would drop the frames still in memory.
    if (before.session?.id === id) {
      get().updateSettings({ activeSessionId: id })
      return true
    }
    const seq = ++switchSeq
    // The conversation left behind keeps its run and, if it has one, its copy.
    const parked = { ...parkOpenSession(get), ...settleBlankBranches(set, get) }
    const liveSessions = { ...(parked.liveSessions ?? get().liveSessions) }
    const adopted = liveSessions[id]
    if (adopted) {
      // Switching back to a conversation that is still running shows its live
      // state: the memory copy is fresher than the file on disk.
      delete liveSessions[id]
      set({
        ...parked,
        session: adopted,
        liveSessions,
        focusThreadId: null,
        quickOpen: false
      })
      if (!options?.keepMiddle) void get().syncProjectFile(sessionProjectId(adopted))
      dropStaleJump(get)
      get().updateSettings({ activeSessionId: id })
      if (adopted.doc?.kind === 'file') void reopenDocument(get, adopted.id, adopted.doc)
      return true
    }

    try {
      // A save still in flight (the last frame of a finished turn, a title) has
      // to land first: loading the file before it would show an answer that is
      // about to be on disk as if it were lost.
      await savesSettled()
      if (seq !== switchSeq) return false
      const stored = await window.api.loadSession(id)
      // A newer switch has already begun, or this conversation was deleted
      // while its file was being read; this older read must not land.
      if (seq !== switchSeq || cancelledLoads.has(id)) return false
      if (!stored) {
        if (!options?.quiet) set({ notice: textNotice('这个对话文件不存在') })
        return false
      }
      // A quit while waiting for approval leaves a row whose buttons can only
      // reach a request that no longer exists; settle it on the way in. An answer
      // that was still streaming has no run any more either: it becomes the
      // stopped node the stop button leaves, with its text and a retry.
      const session = settleInterrupted(tree.settleStoppedTools(stored))
      // A run may have started for this conversation while the file was read.
      const now = get()
      const currentParked = parkOpenSession(get)
      const live = { ...(currentParked.liveSessions ?? now.liveSessions) }
      const nowAdopted = live[id]
      if (nowAdopted) delete live[id]
      set({
        ...currentParked,
        session: nowAdopted ?? session,
        liveSessions: live,
        focusThreadId: null,
        quickOpen: false
      })
      const shown = nowAdopted ?? session
      // The middle column follows the project, not the conversation: a switch
      // inside it keeps the file, leaving it closes or restores one. Only then
      // is a quote's jump measured against what is actually on screen.
      if (!options?.keepMiddle) void get().syncProjectFile(sessionProjectId(shown))
      dropStaleJump(get)
      get().updateSettings({ activeSessionId: id })
      if (shown.doc?.kind === 'file') void reopenDocument(get, shown.id, shown.doc)
      return true
    } catch (error) {
      if (seq === switchSeq && !options?.quiet) reportError(error, { what: '打开对话' })
      return false
    }
  },

  async removeSession(id) {
    const before = get()
    const title = before.sessions.find((meta) => meta.id === id)?.title || '未命名的钻研'
    const reopen = before.session?.id === id
    try {
      // Deleting a conversation is an explicit stop — for that conversation
      // only. Another one that is streaming keeps its run.
      cancelPendingOpen(id)
      abortSessionRuns(set, get, id)
      cancelSessionSave(id)
      // A save already in flight must land before the delete, or it would write
      // the conversation back to disk after the file was removed.
      await savesSettled()
      await window.api.deleteSession(id)
      const sessions = await window.api.listSessions()
      set({ sessions })
      if (get().session?.id === id) {
        if (!(await openFirst(get, sessions.map((meta) => meta.id)))) await get().newSession()
      }
      // The line and the undo belong to the deletion, not to the switch that
      // followed it; only this newest deletion can be taken back.
      get().notify(`已删除「${title}」`, {
        action: { label: '撤销', target: { kind: 'undo' } }
      })
      set({ undo: { kind: 'conversation', id, reopen } })
    } catch (error) {
      reportError(error, { what: '删除对话' })
    }
  },

  async undoLast() {
    const undo = get().undo
    if (!undo) return
    if (undo.kind === 'conversation') {
      try {
        // The delete marked this id unsavable; a restored file must be saved
        // again like any other conversation. Its earlier open was cancelled
        // too, so the reopen below must be allowed to land.
        resumeSessionSaves(undo.id)
        cancelledLoads.delete(undo.id)
        await window.api.restoreSession(undo.id)
        const sessions = await window.api.listSessions()
        set({ sessions, undo: null })
        if (undo.reopen) await get().openSession(undo.id)
      } catch (error) {
        set({ undo: null })
        reportError(error, { what: '撤销删除' })
      }
      return
    }
    try {
      // The reader may have gone elsewhere during the notice's lifetime; the
      // branch is restored into the conversation it belonged to.
      if (get().session?.id !== undo.sessionId) {
        const opened = await get().openSession(undo.sessionId, { quiet: true })
        if (!opened) throw new Error('对话已不存在')
      }
      const session = get().session
      if (!session) return
      // Merge rather than replace: an answer may have arrived after the branch
      // was deleted, and it belongs to the same conversation.
      const next = {
        ...session,
        threads: { ...session.threads, ...undo.threads },
        nodes: { ...session.nodes, ...undo.nodes }
      }
      set({ session: next, focusThreadId: undo.rootId, undo: null })
      void persist(next, true)
    } catch (error) {
      set({ undo: null })
      reportError(error, { what: '撤销删除分支' })
    }
  },

  async refreshLibrary() {
    try {
      const [sessions, projects] = await Promise.all([
        window.api.listSessions(),
        window.api.listProjects()
      ])
      set({ sessions, projects })
    } catch (error) {
      reportError(error, { what: '读取对话列表' })
    }
  }
})
