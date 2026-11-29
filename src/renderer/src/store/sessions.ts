import { docKey, sessionProjectId } from '../../../shared/docRef'
import type { DocRef } from '../../../shared/types'
import * as tree from '../session'
import { openFirst } from './boot'
import { reportError, textNotice } from './notice'
import { cancelSessionSave, persist } from './persist'
import type { SessionsSlice, SliceCreator, StoreGet } from './types'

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

export const sessionsSlice: SliceCreator<SessionsSlice> = (set, get) => ({
  /** One shot per session: name it with the fast preset, then leave it alone. */
  async nameSession(id) {
    const { session, settings } = get()
    if (!session || session.id !== id || session.named) return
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
    const marked = { ...session, named: true }
    set({ session: marked })
    void persist(marked)
    let title = ''
    try {
      title = await window.api.suggestTitle({ provider, model: preset.model, text })
    } catch {
      // The question's first line already stands in as the title.
    }
    const current = get().session
    if (!title || !current || current.id !== id) return
    const next = { ...current, title }
    set({ session: next })
    if (!(await persist(next, true))) return
    try {
      set({ sessions: await window.api.listSessions() })
    } catch (error) {
      reportError(error, { what: '读取对话列表' })
    }
  },

  async newSession(projectId) {
    // Same rule as openSession: never leave a stream pointing into another session.
    if (get().stream) get().stop()
    const session = tree.createSession(projectId)
    // The file belongs to the project, not to the conversation that was open:
    // `syncProjectFile` keeps it here, restores it in another project and
    // closes it for a plain conversation.
    set({
      session,
      focusThreadId: null,
      settingsOpen: false,
      quickOpen: false
    })
    void get().syncProjectFile(projectId)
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
    if (get().stream) get().stop()
    try {
      const stored = await window.api.loadSession(id)
      if (!stored) {
        if (!options?.quiet) set({ notice: textNotice('这个对话文件不存在') })
        return false
      }
      // A quit while waiting for approval leaves a row whose buttons can only
      // reach a request that no longer exists; settle it on the way in.
      const session = tree.settleStoppedTools(stored)
      // A legacy document session opens as a conversation, with the file it was
      // opened on read back into the middle column: the asides the reader took
      // in it still point into that text, and the wash in it is how they find
      // them again (3.3). The read comes first, so a file that is gone or is not
      // text leaves the conversation in the middle column instead of flashing
      // an error page.
      set({
        session,
        focusThreadId: null,
        quickOpen: false
      })
      // The middle column follows the project, not the conversation: a switch
      // inside it keeps the file, leaving it closes or restores one. Only then
      // is a quote's jump measured against what is actually on screen.
      void get().syncProjectFile(sessionProjectId(session))
      dropStaleJump(get)
      get().updateSettings({ activeSessionId: id })
      if (session.doc?.kind === 'file') void reopenDocument(get, session.id, session.doc)
      return true
    } catch (error) {
      if (!options?.quiet) reportError(error, { what: '打开对话' })
      return false
    }
  },

  async removeSession(id) {
    try {
      cancelSessionSave(id)
      await window.api.deleteSession(id)
      const sessions = await window.api.listSessions()
      set({ sessions })
      if (get().session?.id !== id) return
      if (!(await openFirst(get, sessions.map((meta) => meta.id)))) await get().newSession()
    } catch (error) {
      reportError(error, { what: '删除对话' })
    }
  },

  focus(threadId) {
    set({ focusThreadId: threadId })
  }
})
