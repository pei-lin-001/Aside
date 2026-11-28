import * as tree from '../session'
import { viewFor } from '../view'
import { openFirst } from './boot'
import { reportError, textNotice } from './notice'
import { cancelSessionSave, persist } from './persist'
import type { SessionsSlice, SliceCreator } from './types'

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
    set({
      session,
      focusThreadId: null,
      settingsOpen: false,
      view: { kind: 'conversation' },
      // A new conversation is a new destination, not somewhere the reader
      // arrived from: whatever document or page was open is left behind.
      openDoc: null,
      viewStack: [],
      asidesOpen: false
    })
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
      // A legacy document session opens its file (step 7 will instead open the
      // conversation and open the file beside it). The snapshot is cleared so
      // DocumentView's ensureDoc reads it fresh; a direct open from the rail is
      // a new destination, so the stack goes too.
      set({
        session,
        focusThreadId: null,
        view: viewFor(session),
        openDoc: null,
        viewStack: [],
        asidesOpen: session.doc
          ? window.innerWidth >= 1040 && tree.asidesForDoc(session, session.doc).length > 0
          : false
      })
      get().updateSettings({ activeSessionId: id })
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
