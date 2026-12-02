import { docKey, sessionProjectId } from '../../../shared/docRef'
import type { DocRef, NoteSummary, Session } from '../../../shared/types'
import { hasDraftForSession } from '../composerDraft'
import * as tree from '../session'
import { forgetSession, parkSession, runsOfSession, writeRunSession } from '../streamRuns'
import { openFirst } from './boot'
import { reportError, textNotice } from './notice'
import { ownerOf } from './ownedConversation'
import { cancelSessionSave, persist, savesSettled } from './persist'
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
 * The blank conversation this scope already has, if any: pressing 新对话 twice
 * means "the empty conversation", not two of them.
 *
 * Emptiness is read from the session itself, never guessed from the rail's
 * metadata — a title says nothing about messages. Only the same scope counts:
 * a project's blank conversation is not the loose one's. A draft, a quote or a
 * note naming the conversation makes it non-empty: there are the reader's own
 * words or a way back to them in it.
 */
async function blankConversation(
  get: StoreGet,
  projectId: string | undefined
): Promise<string | null> {
  const state = get()
  const sameScope = (scope: string | undefined) => scope === projectId
  // A document's conversation is listed with its document, never among the
  // loose or project ones: two papers would otherwise share the one blank
  // conversation, and a manuscript would reuse its project's.
  const mine = (meta: Pick<Session, 'paper' | 'manuscript'>) => !ownerOf(meta)
  const listed = new Set(state.sessions.map((meta) => meta.id))
  const order = state.sessions
    .filter((meta) => mine(meta) && sameScope(meta.projectId) && !meta.doc)
    .map((meta) => meta.id)
  const open = state.session
  // The open slot can name a conversation that was just deleted (the last row
  // removed, a project removed under it): only a listed one is a candidate.
  if (open && mine(open) && listed.has(open.id) && sameScope(sessionProjectId(open)) && !open.doc)
    order.unshift(open.id)

  let notes: NoteSummary[] | null = null
  for (const id of new Set(order)) {
    if (hasDraftForSession(id)) continue
    if (runsOfSession(state.runs, id).length) continue
    let session = state.session?.id === id ? state.session : null
    if (!session) {
      try {
        session = await window.api.loadSession(id)
      } catch {
        // A file that cannot be read is not a known-empty conversation.
        continue
      }
    }
    if (!session || !tree.isEmptyConversation(session)) continue
    if (!notes) {
      try {
        notes = await window.api.listNotes()
      } catch {
        // Cannot prove the note list does not name it: treat as "not blank".
        return null
      }
    }
    if (notes.some((note) => note.sessionId === id)) continue
    return id
  }
  return null
}

/**
 * The conversation a switch left behind, when it was only its own file: no
 * message, no aside, no draft, no note naming it. Starting a project from the
 * blank conversation the app opened with must not leave that blank row on the
 * rail — it is not a place the reader can come back to.
 *
 * Read once more before deleting: the reader may have switched back while the
 * note list was being read.
 */
async function dropLeftBehind(
  set: StoreSet,
  get: StoreGet,
  previous: Session | null
): Promise<void> {
  if (!previous) return
  if (get().session?.id === previous.id) return
  if (!tree.isEmptyConversation(previous)) return
  if (hasDraftForSession(previous.id)) return
  if (runsOfSession(get().runs, previous.id).length) return
  try {
    const notes = await window.api.listNotes()
    if (notes.some((note) => note.sessionId === previous.id)) return
  } catch {
    // Without the note list there is no proof it is empty: keep it.
    return
  }
  if (get().session?.id === previous.id) return
  // A document's conversation belongs to that document: it is written when the
  // reader first asks something, and nothing in it can be "left behind"
  // meanwhile.
  if (ownerOf(previous)) return
  // A save still queued would write the file back after the delete.
  cancelPendingOpen(previous.id)
  cancelSessionSave(previous.id)
  try {
    await savesSettled()
    await window.api.deleteSession(previous.id)
    set({ sessions: await window.api.listSessions() })
  } catch (error) {
    reportError(error, { what: '删除空对话' })
  }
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
    const next = { ...current, title }
    set(writeRunSession(live, next))
    if (!(await persist(next, true))) return
    try {
      set({ sessions: await window.api.listSessions() })
    } catch (error) {
      reportError(error, { what: '读取对话列表' })
    }
  },

  async newSession(projectId, options) {
    // Same scope, already blank: 新对话 is a request to be in that conversation,
    // and it already is. Switching back to it is the whole action.
    const blank = await blankConversation(get, projectId)
    if (blank) {
      if (get().session?.id !== blank) await get().openSession(blank, { quiet: true })
      return
    }
    const previous = get().session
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
    // `keepMiddle` is for a caller that is about to put its own document in the
    // middle column; the project's last file must not flash there on the way.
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
    // The conversation this one replaced may have been a blank start of its
    // own (a project opened from it, for example): let it go.
    await dropLeftBehind(set, get, previous)
  },

  async openSession(id, options) {
    const before = get()
    // Already there: reloading the file would drop the frames still in memory.
    if (before.session?.id === id) {
      // The library and the manuscript list are columns opened beside this
      // conversation, not other conversations: asking for this one again is the
      // way back to it.
      if (
        (before.view.kind === 'library' || before.view.kind === 'manuscripts') &&
        !options?.keepMiddle
      )
        set({ view: { kind: 'conversation' } })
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
      // The middle column follows the project, not the conversation — unless
      // the caller is about to put its own document there (`keepMiddle`).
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
      // reach a request that no longer exists; settle it on the way in.
      const session = tree.settleStoppedTools(stored)
      // A run may have started for this conversation while the file was read.
      const now = get()
      const currentParked = parkOpenSession(get)
      const live = { ...(currentParked.liveSessions ?? now.liveSessions) }
      const nowAdopted = live[id]
      if (nowAdopted) delete live[id]
      const shown = nowAdopted ?? session
      set({
        ...currentParked,
        session: shown,
        liveSessions: live,
        focusThreadId: null,
        quickOpen: false
      })
      // The middle column follows the project, not the conversation: a switch
      // inside it keeps the file, leaving it closes or restores one. Only then
      // is a quote's jump measured against what is actually on screen — unless
      // the caller is about to put its own document there (`keepMiddle`).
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
      if (get().session?.id !== id) return
      if (!(await openFirst(get, sessions.map((meta) => meta.id)))) await get().newSession()
    } catch (error) {
      reportError(error, { what: '删除对话' })
    }
  }
})
