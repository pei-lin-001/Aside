import { docKey, docSessionMeta, normalizeDocPath } from '../../../shared/docRef'
import { describeError } from '../../../shared/errors'
import type { DocFile, DocProbe, DocRef, Session } from '../../../shared/types'
import * as tree from '../session'
import { popView, pushView } from '../view'
import { reportError } from './notice'
import { persist } from './persist'
import type { DocSlice, SliceCreator, View, ViewEntry } from './types'

/** Where the reader is now, so `back()` can return to it. */
function currentEntry(state: { view: View; session: Session | null }): ViewEntry {
  return {
    view: state.view,
    // A document is found again by its key; only a conversation needs its id.
    ...(state.view.kind === 'conversation' && state.session ? { sessionId: state.session.id } : {})
  }
}

/**
 * 2.7: opening a file starts with the aside list showing on a wide window that
 * has asides to show. After that the reader's own actions decide.
 */
function asidesOpenFor(session: Session): boolean {
  return window.innerWidth >= 1040 && tree.asidesForDoc(session).length > 0
}

/** The file a read is in flight for; a second ensureDoc for it waits. */
let reading: string | null = null

export const docSlice: SliceCreator<DocSlice> = (set, get) => ({
  async openDocument(doc, file) {
    // The stream writes into `get().session`; leaving it running would pour one
    // conversation's deltas into another's answer. openSession does the same.
    if (get().stream) get().stop()
    // The path is spelling as the reader wrote it; the key folds it, but the
    // stored ref should read the same way everywhere.
    const target: DocRef = doc.kind === 'file' ? { ...doc, path: normalizeDocPath(doc.path) } : doc
    const key = docKey(target)
    const { view } = get()
    // Already reading it: keep the snapshot and the scroll position, and bring
    // the pane back to this document's own asides.
    if (view.kind === 'document' && docKey(view.doc) === key) {
      set({ focusThreadId: null })
      return
    }
    // openSession treats a direct call as a new destination and clears the
    // stack. This is a step, not a destination, so the history is kept aside
    // and put back once the session is loaded.
    const stack = pushView(get().viewStack, currentEntry(get()))
    const meta = docSessionMeta(get().sessions, target)
    let session: Session
    if (meta) {
      if (!(await get().openSession(meta.id))) return
      const loaded = get().session
      if (!loaded) return
      session = loaded
    } else {
      // Not saved here: a document session reaches the disk with its first
      // aside (or its first note, through pinSession).
      session = tree.createDocumentSession(target)
      set({ session })
      get().updateSettings({ activeSessionId: session.id })
    }
    set({
      view: { kind: 'document', doc: target },
      focusThreadId: null,
      openDoc: file
        ? { doc: target, key, status: 'ready', file }
        : { doc: target, key, status: 'loading' },
      asidesOpen: asidesOpenFor(session),
      viewStack: stack
    })
    // `openProjectPath` already read the file; anything else reads it here.
    if (!file) void get().ensureDoc(target)
  },

  openProject(projectId, path = '') {
    const target = normalizeDocPath(path)
    const { view } = get()
    // The project's name in the rail is always clickable; while its page is
    // already showing, that click is not a move and must not leave a step the
    // reader has to back through twice.
    if (view.kind === 'project' && view.projectId === projectId && view.path === target) return
    const stack = pushView(get().viewStack, currentEntry(get()))
    set({
      view: { kind: 'project', projectId, path: target },
      // The project page is not a conversation, so an aside opened from one
      // must not keep the margin pane beside it.
      focusThreadId: null,
      openDoc: null,
      asidesOpen: false,
      viewStack: stack
    })
  },

  async openProjectPath(projectId, path) {
    const relative = normalizeDocPath(path)
    let probes: DocProbe[] = []
    try {
      probes = await window.api.probeDocPaths({ projectId, paths: [relative] })
    } catch (error) {
      get().notifyError(error, { what: '打开文件' })
      return
    }
    const probe = probes[0]
    if (!probe || probe.kind === 'missing') {
      get().notify('文件不在了')
      return
    }
    if (probe.kind === 'dir') {
      get().openProject(projectId, relative)
      return
    }
    const doc: DocRef = { kind: 'file', projectId, path: relative }
    let file: DocFile
    try {
      // Read before the view changes: a binary file must leave the reader
      // where they were instead of flashing an empty page first.
      file = await window.api.readDoc({ projectId, path: relative })
    } catch (error) {
      get().notifyError(error, { what: '打开文件' })
      return
    }
    await get().openDocument(doc, file)
  },

  async back() {
    const { entry, stack } = popView(get().viewStack)
    if (!entry) return
    set({ viewStack: stack })
    if (entry.view.kind === 'conversation') {
      if (!entry.sessionId) return
      if (!(await get().openSession(entry.sessionId))) return
      // openSession clears the stack for a rail click, which is a new
      // destination. Going back is the one call that must keep it.
      set({ viewStack: stack })
      return
    }
    if (entry.view.kind === 'document') {
      // openDocument pushes where the reader is now, which is exactly the step
      // back that just left the stack.
      await get().openDocument(entry.view.doc)
      return
    }
    set({ view: entry.view, openDoc: null, asidesOpen: false })
  },

  async ensureDoc(doc) {
    if (doc.kind !== 'file') return
    const target = { ...doc, path: normalizeDocPath(doc.path) }
    const key = docKey(target)
    const open = get().openDoc
    // A ready snapshot of this file is already what the view wants; a read in
    // flight is not started twice. `loading` deliberately still reads: the
    // state was put there by openDocument, not by a running read.
    if (open?.key === key && open.status === 'ready') return
    if (reading === key) return
    reading = key
    set({ openDoc: { doc: target, key, status: 'loading' } })
    try {
      const file = await window.api.readDoc({ projectId: target.projectId, path: target.path })
      if (get().openDoc?.key !== key) return
      set({ openDoc: { doc: target, key, status: 'ready', file } })
      // Best effort: a project whose folder moved has nothing to watch, and
      // the focus re-read is the fallback.
      void window.api
        .watchDoc({ projectId: target.projectId, path: target.path })
        .catch(() => undefined)
    } catch (error) {
      if (get().openDoc?.key !== key) return
      // Only a path the main process says is gone is `missing`; a binary or an
      // unreadable file keeps the message that says what to do about it.
      const probes = await window.api
        .probeDocPaths({ projectId: target.projectId, paths: [target.path] })
        .catch(() => [] as DocProbe[])
      if (get().openDoc?.key !== key) return
      if (probes[0]?.kind === 'missing') {
        set({ openDoc: { doc: target, key, status: 'missing' } })
        return
      }
      set({
        openDoc: {
          doc: target,
          key,
          status: 'error',
          error: describeError(error, { what: '读取文件' }).text
        }
      })
    } finally {
      // A newer read may have taken the slot; only its owner clears it.
      if (reading === key) reading = null
    }
  },

  async ensureDir(projectId, path) {
    const relative = normalizeDocPath(path)
    const open = get().openDir
    if (
      open &&
      open.projectId === projectId &&
      open.path === relative &&
      open.status !== 'error'
    )
      return
    set({ openDir: { projectId, path: relative, status: 'loading' } })
    try {
      const listing = await window.api.listDocDir({ projectId, path: relative })
      const live = get().openDir
      if (!live || live.projectId !== projectId || live.path !== relative) return
      set({
        openDir: {
          projectId,
          path: listing.path,
          status: 'ready',
          entries: listing.entries,
          total: listing.total
        }
      })
    } catch (error) {
      const live = get().openDir
      if (!live || live.projectId !== projectId || live.path !== relative) return
      set({
        openDir: {
          projectId,
          path: relative,
          status: 'error',
          error: describeError(error, { what: '读取文件夹' }).text
        }
      })
    }
  },

  async pinSession() {
    const session = get().session
    if (!session) return
    // A note names the conversation it was written in, so that conversation
    // must exist on disk first — even a document session with nothing asked.
    await persist(session, true, { force: true })
  },

  forkDoc(locator, quote) {
    const { session, settings } = get()
    if (!session || !settings) return
    const { session: next, threadId } = tree.forkDocThread(
      session,
      session.mainThreadId,
      locator,
      settings.branchPresetId,
      quote
    )
    // The margin follows the reader to the new aside; the wash in the text comes
    // with it, because the marks are recomputed from the same thread table.
    set({ session: next, focusThreadId: threadId, asidesOpen: true })
    // A fork is enough to put a file session on disk, but a document session is
    // `named`, so no title request lists it afterwards. Without this refresh the
    // file exists on disk while the rail still does not know it, and reopening
    // the file would start a second session instead of finding this one.
    void persist(next).then(async (saved) => {
      if (!saved) return
      if (get().sessions.some((meta) => meta.id === next.id)) return
      try {
        set({ sessions: await window.api.listSessions() })
      } catch (error) {
        reportError(error, { what: '读取对话列表' })
      }
    })
  },

  setAsidesOpen(open) {
    set({ asidesOpen: open })
  }
})
