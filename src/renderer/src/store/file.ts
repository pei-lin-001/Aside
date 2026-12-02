import { canOpenProjectFile, docKey, docLabel, normalizeDocPath } from '../../../shared/docRef'
import { describeError } from '../../../shared/errors'
import type { DocFile, DocProbe, DocRef } from '../../../shared/types'
import { addQuote, draftKey, requestQuoteFocus } from '../composerDraft'
import { planExcerpt } from '../documentContext'
import {
  entryFor,
  stepBack,
  stepForward,
  trailOf,
  trailOwner,
  visit,
  withTrail
} from '../fileTrail'
import { fileAfterSwitch, forgetLastFile, lastFileOf, rememberLastFile } from '../projectFile'
import { rememberFile } from '../recentFiles'
import { paneParent, rightPane } from '../rightPane'
import * as tree from '../session'
import { paperOf } from './ownedConversation'
import { persist } from './persist'
import type { FileSlice, SliceCreator, Store } from './types'

/** A document made of one file of a project; the only kind that can be read. */
type FileRef = Extract<DocRef, { kind: 'file' }>

/** Opening a file is where the reader's project history learns about it. */
function remember(target: DocRef): void {
  if (target.kind !== 'file') return
  rememberFile(localStorage, target.projectId, target.path)
  rememberLastFile(localStorage, target.projectId, target.path)
}

/** A window this wide can hold the rail, a file and the conversation beside it. */
const CONVO_MIN_WIDTH = 1040

/** A file whose first read is in flight; a second ensureDoc for it waits. */
let reading: string | null = null
/** Every read takes a number, and only the newest one may write the snapshot. */
let readSeq = 0

/** Drops the main process's open token for a file that is no longer on screen. */
function release(doc: DocRef | undefined): void {
  if (doc?.kind !== 'file') return
  void window.api
    .releaseDoc({ projectId: doc.projectId, path: normalizeDocPath(doc.path) })
    .catch(() => undefined)
}

export const fileSlice: SliceCreator<FileSlice> = (set, get) => {
  /**
   * One file read: the first open of a file, or a re-read of the one on screen.
   *
   * A reload keeps the old text until the new one arrives — a window regaining
   * focus must not blink a document away — and only a read that is really gone
   * turns the page into its status line. A newer read always wins, so a re-read
   * that started while the first one was still in flight is not overwritten by
   * the older answer.
   */
  async function readFile(target: FileRef, mode: 'initial' | 'reload' | 'restore'): Promise<void> {
    const key = docKey(target)
    if (mode !== 'reload') {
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
      remember(target)
      set({ openDoc: { doc: target, key, status: 'ready', file } })
    } catch (error) {
      if (!live()) return
      // Restoring a project's remembered file is not a request the reader made:
      // a missing or unreadable one simply leaves the conversation in place.
      if (mode === 'restore') {
        forgetLastFile(localStorage, target.projectId)
        set({ view: { kind: 'conversation' }, openDoc: null })
        return
      }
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
      if (mode !== 'reload' && reading === key) reading = null
    }
  }

  return {
    async openFile(doc, file) {
      // A project's files belong to its conversations. Every door — the rail,
      // ⌘P, a path, an old aside — ends here, so a mismatch is refused once,
      // quietly: the reader did not ask for an error and there is nothing to do.
      if (doc.kind === 'file' && !canOpenProjectFile(get().session, doc.projectId)) return
      // The path is spelling as the reader wrote it; the key folds it, but the
      // stored ref should read the same way everywhere.
      const target: DocRef =
        doc.kind === 'file' ? { ...doc, path: normalizeDocPath(doc.path) } : doc
      const key = docKey(target)
      const { view, browser, quickOpen, docJump } = get()
      // Choosing a file ends browsing: both overlays exist to pick one.
      if (browser || quickOpen) set({ browser: null, quickOpen: false })
      // Already reading it: keep the snapshot, the scroll position, the
      // selection and the margin's focus. A second click is not a move.
      if (view.kind === 'file' && docKey(view.doc) === key) return
      // Leaving one file for another releases its token; the next open issues
      // a fresh one, so a closed file's bytes stop being reachable.
      if (get().openDoc?.key !== key) release(get().openDoc?.doc)
      // `openProjectPath` already read the file; that snapshot is newer than
      // any read still in flight for this key, so starting a new generation
      // makes the older answer drop itself.
      if (file) readSeq += 1
      // `openProjectPath` already read this one, so it is not read twice — but
      // it still belongs in the project's recent list.
      if (file) remember(target)
      // The trail is per project: changing files in one project keeps a way
      // back, and the file being left keeps the place the view recorded.
      const { trails, session } = get()
      const owner = trailOwner(target, session?.id)
      const leaving = view.kind === 'file' ? entryFor(view.doc) : null
      const trail = visit(trailOf(trails, owner), entryFor(target), leaving)
      const nextTrails = withTrail(trails, owner, trail)
      // Only the middle column changes. The session, its stream and the thread
      // the right column is showing are the reader's, not the file's. Narrow
      // windows start with the conversation layer shut: the file is what the
      // reader asked for, and the sheet must not be squeezed to nothing (Q6).
      set({
        view: { kind: 'file', doc: target },
        trails: nextTrails,
        convoOpen: window.innerWidth >= CONVO_MIN_WIDTH,
        // A jump meant for another file must not fire when that one is reopened
        // later; a jump to this one is kept for the view to take.
        ...(docJump && docJump.key !== key ? { docJump: null } : {}),
        openDoc: file
          ? { doc: target, key, status: 'ready', file }
          : { doc: target, key, status: 'loading' }
      })
      // `openProjectPath` already read the file; anything else reads it here.
      if (!file) void get().ensureDoc(target)
    },

    closeFile() {
      const { openDoc, view, session, ownerReturn } = get()
      const doc = openDoc?.doc ?? (view.kind === 'file' ? view.doc : undefined)
      // An explicit close is the reader saying this project has no open file;
      // switching away and back must not bring it back.
      if (doc?.kind === 'file') forgetLastFile(localStorage, doc.projectId)
      // The margin keeps its focus: closing the file the reader was looking at
      // must not close the aside they were reading beside it.
      release(doc)
      set({ view: { kind: 'conversation' }, openDoc: null, docJump: null })
      // A paper's conversation has no row in the rail, so closing the paper is
      // leaving it: the conversation it took the screen from comes back.
      if (doc?.kind !== 'paper' || !ownerReturn || !session || !paperOf(session)) return
      void get().openSession(ownerReturn.id, { quiet: true, keepMiddle: true })
    },

    goBackFile() {
      const { trails, view, session } = get()
      if (view.kind !== 'file') return
      const owner = trailOwner(view.doc, session?.id)
      const step = stepBack(trailOf(trails, owner), entryFor(view.doc))
      if (!step) return
      set({ trails: withTrail(trails, owner, step.trail) })
      void get().openTrailFile(step.target.doc)
    },

    goForwardFile() {
      const { trails, view, session } = get()
      if (view.kind !== 'file') return
      const owner = trailOwner(view.doc, session?.id)
      const step = stepForward(trailOf(trails, owner), entryFor(view.doc))
      if (!step) return
      set({ trails: withTrail(trails, owner, step.trail) })
      void get().openTrailFile(step.target.doc)
    },

    /**
     * A step through the trail shows one file the way the view left it. The
     * history has already been moved, so opening it is not a visit and does not
     * push anything; a file that has gone in the meantime reads as missing,
     * exactly as opening it from the folder would.
     */
    async openTrailFile(doc: DocRef) {
      const target: DocRef = doc.kind === 'file' ? { ...doc, path: normalizeDocPath(doc.path) } : doc
      const key = docKey(target)
      const { view, openDoc, docJump } = get()
      if (view.kind === 'file' && docKey(view.doc) === key) return
      if (openDoc?.key !== key) release(openDoc?.doc)
      // A step is not a visit: the history already moved, so this only shows the
      // file. Its place is the view's own record (`scrollMemory`), restored on
      // arrival; a jump meant for another file must not fire here either.
      set({
        view: { kind: 'file', doc: target },
        docJump: docJump && docJump.key !== key ? null : docJump,
        convoOpen: window.innerWidth >= CONVO_MIN_WIDTH
      })
      await get().ensureDoc(target)
    },

    async syncProjectFile(projectId) {
      const state = get()
      const path = projectId ? lastFileOf(localStorage, projectId) : undefined
      const lastFile =
        projectId && path ? { kind: 'file' as const, projectId, path } : undefined
      const decision = fileAfterSwitch({
        view: state.view,
        projectId,
        lastFile,
        browser: state.browser
      })
      const patch: Partial<Store> = {}
      // The popover lists one project's files, so another project's session
      // cannot leave it open.
      if (decision.browser === 'close' && state.browser) patch.browser = null
      if (decision.file === 'keep') {
        if (Object.keys(patch).length > 0) set(patch)
        return
      }
      if (state.view.kind === 'file') release(state.openDoc?.doc ?? state.view.doc)
      if (decision.file === 'close') {
        set({ ...patch, view: { kind: 'conversation' }, openDoc: null })
        return
      }
      const doc = decision.file.restore
      // Show the remembered file before reading it: the session already belongs
      // to its project, so the old project's file must not linger beside it.
      // The read below is silent; a file that is gone just leaves the column.
      set({
        ...patch,
        view: { kind: 'file', doc },
        openDoc: { doc, key: docKey(doc), status: 'loading' },
        convoOpen: window.innerWidth >= CONVO_MIN_WIDTH
      })
      void readFile(doc, 'restore')
    },

    async openProjectPath(projectId, path) {
      // Do not probe or read another project's path. The final openFile() /
      // openBrowser() guard covers a session switched while this awaited.
      if (!canOpenProjectFile(get().session, projectId)) return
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
      if (probe.kind === 'dir' || relative.endsWith('document.json')) {
        // 文稿: a folder holding a `document.json`, or that file, is a
        // manuscript, not a directory to browse. Asking first keeps every other
        // folder on the browse path.
        const manuscript = await window.api.writing
          .probe({ projectId, path: relative })
          .catch(() => ({ kind: 'none' as const }))
        if (manuscript.kind === 'manuscript') {
          await get().openManuscript({ projectId, folder: manuscript.folder })
          return
        }
      }
      if (probe.kind === 'dir') {
        // A folder path is a browse step: the popover opens on that folder.
        get().openBrowser(projectId, relative)
        return
      }
      let file: DocFile
      try {
        // Read before the view changes: a binary file must leave the reader
        // where they were instead of flashing an empty page first.
        file = await window.api.readDoc({ projectId, path: relative })
      } catch (error) {
        get().notifyError(error, { what: '打开文件' })
        return
      }
      await get().openFile({ kind: 'file', projectId, path: relative }, file)
    },

    async ensureDoc(doc) {
      // A paper is read from the library's own folder, not from a project: the
      // bytes are the same PDF the pipeline parsed, served over `aside://paper`.
      if (doc.kind === 'paper') {
        const key = docKey(doc)
        const open = get().openDoc
        if (open?.key === key && (open.status === 'ready' || open.status === 'error')) return
        const token = ++readSeq
        try {
          const file = await window.api.papers.source(doc.paperId)
          if (token !== readSeq || get().openDoc?.key !== key) return
          set({ openDoc: { doc, key, status: 'ready', file } })
        } catch (error) {
          if (token !== readSeq || get().openDoc?.key !== key) return
          set({
            openDoc: {
              doc,
              key,
              status: 'error',
              error: describeError(error, { what: '打开论文' }).text
            }
          })
        }
        return
      }
      if (doc.kind !== 'file') return
      const target: FileRef = { ...doc, path: normalizeDocPath(doc.path) }
      const open = get().openDoc
      // A ready snapshot of this file is already what the view wants. A read in
      // flight is not started twice either; `loading` without a read is what
      // openFile puts there, and that one still reads.
      if (open?.key === docKey(target) && open.status === 'ready') return
      await readFile(target, 'initial')
    },

    /**
     * Re-reads the file the view is showing: the folder watcher and the window
     * regaining focus both end here.
     *
     * A question already sent keeps the excerpt it was sent with (planned and
     * stored when its aside was opened), so a re-read changes what the reader
     * sees and what the next aside carries — never the request in flight.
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

    forkDoc(doc, locator, quote, extras) {
      const { session, settings, openDoc, view, focusThreadId, convoOpen } = get()
      if (!session || !settings) return
      // The selection was drawn on the rendered text, so a snapshot is there.
      // A read in flight or a file that just vanished has nothing to carry, and
      // the reader could not have selected anything in it anyway.
      if (!openDoc || openDoc.key !== docKey(doc) || openDoc.status !== 'ready' || !openDoc.file)
        return
      // A PDF / image view plans its own excerpt and saves its own capture; the
      // store has no pdf.js and no canvas, so it only plans for a text file.
      const text = openDoc.file.kind === 'text' ? openDoc.file : undefined
      const excerpt =
        extras?.excerpt ??
        (text
          ? planExcerpt({
              title: doc.kind === 'file' ? normalizeDocPath(doc.path) : docLabel(doc),
              text: text.text,
              locator
            })
          : undefined)
      // The new aside hangs off whatever the right column is showing: the
      // conversation layer or the focused aside. Same rule as the column
      // itself, so the parent cannot be one thing on screen and another in the
      // request. Nothing shown falls back to the main conversation (已定 Q2).
      const shown = paneParent(
        rightPane({
          view,
          focusThreadId,
          mainThreadId: session.mainThreadId,
          convoOpen,
          marginOpen: get().marginOpen
        }),
        session.mainThreadId
      )
      const parent = session.threads[shown]
      const { session: next, threadId } = tree.forkDocThread(
        session,
        shown,
        {
          doc,
          locator,
          // The aside inherits the conversation as it stood when it was opened,
          // so the parent growing afterwards cannot change its prefix.
          after: parent?.nodeIds.at(-1) ?? null
        },
        settings.branchPresetId,
        {
          ...(quote ? { quote } : {}),
          ...(excerpt ? { excerpt } : {}),
          ...(extras?.capture ? { capture: extras.capture } : {})
        }
      )
      // The right column follows the reader to the new aside; the wash in the
      // text comes with it, because the marks are recomputed from the same table.
      set({ session: next, focusThreadId: threadId, convoOpen: true })
      void persist(next)
    },

    setConvoOpen(open) {
      set({ convoOpen: open })
    },

    quoteDoc(doc, locator, text) {
      const { session, view, focusThreadId } = get()
      if (!session || !text.trim()) return
      // The main conversation, not whatever aside happens to be focused: a
      // passage of a file is a question to the conversation reading beside it.
      const key = draftKey(session.id, session.mainThreadId)
      addQuote(key, { doc, locator, text })
      // The composer has to be on screen to take the keyboard. While a document
      // is open the main conversation is the right column's conversation layer,
      // so show that layer; a focused aside stays in the tree, only the view
      // moves. A manuscript is a document here in exactly the same way.
      if ((view.kind === 'file' || view.kind === 'manuscript') && (!get().convoOpen || focusThreadId))
        set({ convoOpen: true, focusThreadId: null })
      requestQuoteFocus(key)
    },

    jumpToDoc(doc, locator) {
      const key = docKey(doc)
      const { view } = get()
      set({ docJump: { key, locator } })
      // A manuscript is opened, not read: `openManuscript` follows its project
      // and mounts the editor, and the view resolves the anchor on the page it
      // builds. Jumping to the manuscript already open keeps the editor, its
      // selection and its undo history.
      if (doc.kind === 'manuscript') {
        const open = view.kind === 'manuscript' ? view.doc : null
        if (!open || open.projectId !== doc.projectId || open.folder !== doc.folder)
          void get().openManuscript({ projectId: doc.projectId, folder: doc.folder })
        return
      }
      // Already on the file (or opening it again is a no-op): the view reads
      // the jump itself. Otherwise the file is read before the jump can land.
      if (view.kind !== 'file' || docKey(view.doc) !== key) void get().openFile(doc)
    },

    clearDocJump(jump) {
      // A second click can set a newer jump before the view's effect for the
      // older one runs; identity keeps the newer target alive.
      if (jump && get().docJump !== jump) return
      set({ docJump: null })
    }
  }
}
