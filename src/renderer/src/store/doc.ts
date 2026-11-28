import { docKey, docSessionMeta, normalizeDocPath } from '../../../shared/docRef'
import { describeError } from '../../../shared/errors'
import type { DocFile, DocProbe, DocRef, Session } from '../../../shared/types'
import * as tree from '../session'
import { backStep, pushView } from '../view'
import { reportError } from './notice'
import { persist } from './persist'
import type { DocSlice, SliceCreator, View, ViewEntry } from './types'

/** A document made of one file of a project; the only kind that can be read. */
type FileRef = Extract<DocRef, { kind: 'file' }>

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

/** A file whose first read is in flight; a second ensureDoc for it waits. */
let reading: string | null = null
/** Every read takes a number, and only the newest one may write the snapshot. */
let readSeq = 0

export const docSlice: SliceCreator<DocSlice> = (set, get) => {
  /**
   * One file read: the first open of a file, or a re-read of the one on screen.
   *
   * A reload keeps the old text until the new one arrives — a window regaining
   * focus must not blink a document away — and only a read that is really gone
   * turns the page into its status line. A newer read always wins, so a re-read
   * that started while the first one was still in flight is not overwritten by
   * the older answer.
   */
  async function readFile(target: FileRef, mode: 'initial' | 'reload'): Promise<void> {
    const key = docKey(target)
    if (mode === 'initial') {
      if (reading === key) return
      reading = key
      set({ openDoc: { doc: target, key, status: 'loading' } })
    }
    const token = ++readSeq
    const live = () => get().openDoc?.key === key && token === readSeq
    try {
      const file = await window.api.readDoc({ projectId: target.projectId, path: target.path })
      if (!live()) return
      // A re-read that found the same text changes nothing a reader can see:
      // keeping the snapshot keeps the parsed document and the selection.
      if (mode === 'reload' && get().openDoc?.file?.hash === file.hash) return
      set({ openDoc: { doc: target, key, status: 'ready', file } })
    } catch (error) {
      if (!live()) return
      // Only a path the main process says is gone is `missing`; a binary or an
      // unreadable file keeps the message that says what to do about it.
      const probes = await window.api
        .probeDocPaths({ projectId: target.projectId, paths: [target.path] })
        .catch(() => [] as DocProbe[])
      if (!live()) return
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
      // A newer read may have taken the slot; only the first read owns it.
      if (mode === 'initial' && reading === key) reading = null
    }
  }

  return {
    async openDocument(doc, file) {
      // The stream writes into `get().session`; leaving it running would pour one
      // conversation's deltas into another's answer. openSession does the same.
      if (get().stream) get().stop()
      // The path is spelling as the reader wrote it; the key folds it, but the
      // stored ref should read the same way everywhere.
      const target: DocRef =
        doc.kind === 'file' ? { ...doc, path: normalizeDocPath(doc.path) } : doc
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
      // `openProjectPath` already read the file; that snapshot is newer than
      // any read still in flight for this key, so starting a new generation
      // makes the older answer drop itself.
      if (file) readSeq += 1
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
      const step = backStep(get().view, get().viewStack)
      if (!step) return
      // Popped before anything opens: every open below pushes where the reader
      // is now, which is not a step the next 返回 should take again.
      set({ viewStack: step.stack })
      if (step.view.kind === 'conversation') {
        if (!step.sessionId) return
        if (!(await get().openSession(step.sessionId))) return
        // openSession clears the stack for a rail click, which is a new
        // destination. Going back is the one call that must keep it.
        set({ viewStack: step.stack })
        return
      }
      if (step.view.kind === 'document') {
        // openDocument pushes the view it leaves; keeping that step would make
        // 返回 bounce between the same two files instead of walking out.
        await get().openDocument(step.view.doc)
        set({ viewStack: step.stack })
        return
      }
      get().openProject(step.view.projectId, step.view.path)
      // A project page has no 返回 of its own, so the step it pushed would only
      // sit in the history; the history left is the one 返回 meant to leave.
      set({ viewStack: step.stack })
    },

    async ensureDoc(doc) {
      if (doc.kind !== 'file') return
      const target: FileRef = { ...doc, path: normalizeDocPath(doc.path) }
      const open = get().openDoc
      // A ready snapshot of this file is already what the view wants. A read in
      // flight is not started twice either; `loading` without a read is what
      // openDocument puts there, and that one still reads.
      if (open?.key === docKey(target) && open.status === 'ready') return
      await readFile(target, 'initial')
    },

    /**
     * Re-reads the file the view is showing: the folder watcher and the window
     * regaining focus both end here.
     *
     * A question already sent keeps the copy it was sent with (`documentSource`
     * captured it), so a re-read changes what the reader sees and what the next
     * question is about — never the request in flight.
     */
    async reloadDoc() {
      const open = get().openDoc
      if (!open || open.doc.kind !== 'file' || open.status === 'loading') return
      await readFile({ ...open.doc, path: normalizeDocPath(open.doc.path) }, 'reload')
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
  }
}
