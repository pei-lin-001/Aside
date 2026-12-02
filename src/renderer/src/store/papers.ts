import type { PaperEvent, PaperImportResult, PaperMeta } from '../../../shared/paper'
import { applyPaperEvent, resolveFilter, type PaperFilter } from '../papersList'
import { createSession } from '../session'
import { parkSession } from '../streamRuns'
import { reportError } from './notice'
import { returnFrom, returnTarget, sessionOfPaper } from './ownedConversation'
import type { PapersSlice, SliceCreator } from './types'

/** One subscription per window: a re-created store must not apply events twice. */
let watching = false

/**
 * The paper library as the window knows it.
 *
 * The main process owns the files and the pipeline; this slice keeps the rows
 * the list and the rail show, applies the pipeline's events, and opens a paper
 * in the middle column. The library is a document of the middle column, like a
 * file, so it is `view` and not a session: switching conversations leaves it
 * the way `syncProjectFile` decides for files.
 *
 * A paper also owns a conversation of its own (`paper` on the session). It is
 * not a project's, so it is not found by following a project: opening a paper
 * switches to its conversation, and only a project's conversation or the
 * library as a column takes the screen back.
 */
export const papersSlice: SliceCreator<PapersSlice> = (set, get) => ({
  async loadPapers() {
    try {
      const papers = await window.api.papers.list()
      set({ papers, papersReady: true })
    } catch (error) {
      set({ papersReady: true })
      reportError(error, { what: '读取论文库' })
    }
    // The pipeline announces every row change; the list follows without
    // polling. One listener for the window's lifetime.
    if (watching) return
    watching = true
    window.api.papers.onChanged((event) => get().applyPaperEvent(event))
  },

  applyPaperEvent(event: PaperEvent) {
    set((state) => {
      const papers = applyPaperEvent(state.papers, event)
      // The same array means the event changed nothing the list shows.
      return papers === state.papers ? {} : { papers: [...papers] }
    })
  },

  setPaperFilter(filter: PaperFilter) {
    set({ paperFilter: resolveFilter(filter, get().projects) })
  },

  showLibrary() {
    const back = returnFrom(get())
    set({
      view: { kind: 'library' },
      browser: null,
      quickOpen: false,
      docJump: null
    })
    // 论文库 is not a document's conversation: coming to it is leaving the
    // document, so the conversation it took the screen from comes back. The
    // library stays in the middle column — that is what makes the rows the way
    // in. The return is kept until another document replaces it: one opened
    // while it loads still knows where it came from.
    if (!back) return
    void get().openSession(back.id, { quiet: true, keepMiddle: true })
  },

  closeLibrary() {
    if (get().view.kind !== 'library') return
    set({ view: { kind: 'conversation' } })
  },

  selectPaper(id) {
    set({ selectedPaper: id })
  },

  /**
   * A paper's conversation: the listed one, or the empty one the screen shows
   * until the reader asks something. Nothing is written here — an unwritten
   * conversation that never gets a question must leave no trace on disk.
   */
  async paperSession(paperId) {
    const listed = sessionOfPaper(get().sessions, paperId)
    if (listed) {
      try {
        const stored = await window.api.loadSession(listed.id)
        if (stored) return stored
      } catch {
        // An unreadable file is not a conversation; fall through to a blank one.
      }
    }
    return { ...createSession(), paper: { paperId } }
  },

  async openPaper(id) {
    set({ selectedPaper: id })
    let file
    try {
      file = await window.api.papers.source(id)
    } catch (error) {
      // The row stays selected; the reason says what is missing.
      get().notifyError(error, { what: '打开论文' })
      return false
    }
    // The conversation the paper had before it took the screen: leaving the
    // paper is coming back to it, whatever project the next conversation is in.
    const leaving = returnTarget(get())
    const state = get()
    const listed = sessionOfPaper(state.sessions, id)
    const paper = await get().paperSession(id)
    if (!paper) return false
    if (listed) await get().openSession(listed.id, { quiet: true, keepMiddle: true })
    else if (get().session?.id !== paper.id) {
      // An unwritten blank conversation replaces the one on screen. It parks
      // the runs of the conversation being left exactly as any switch does.
      set({
        ...parkSession(get()),
        session: paper,
        focusThreadId: null,
        quickOpen: false,
        browser: null
      })
    }
    set({ ownerReturn: leaving })
    await get().openFile({ kind: 'paper', paperId: id }, file)
    return true
  },

  async importPapers(paths: string[]) {
    if (!paths.length) return []
    let results: PaperImportResult[] = []
    try {
      results = await window.api.papers.import(paths)
    } catch (error) {
      get().notifyError(error, { what: '导入论文' })
      return []
    }
    await get().loadPapers()
    return results
  },

  async pickAndImport() {
    let results: PaperImportResult[] = []
    try {
      results = await window.api.papers.pickAndImport()
    } catch (error) {
      get().notifyError(error, { what: '导入论文' })
      return []
    }
    if (results.length) await get().loadPapers()
    return results
  },

  async retryPaper(id) {
    try {
      await window.api.papers.retry(id)
    } catch (error) {
      get().notifyError(error, { what: '重新解析论文' })
    }
  },

  async deletePaper(id) {
    try {
      await window.api.papers.delete(id)
    } catch (error) {
      // The paper is still there, so its conversation is too.
      get().notifyError(error, { what: '删除论文' })
      return
    }
    set((state) => ({
      papers: state.papers.filter((paper) => paper.id !== id),
      selectedPaper: state.selectedPaper === id ? null : state.selectedPaper
    }))
    // The paper on screen is gone; the library it was opened from takes its
    // place, rather than a PDF view whose file no longer exists.
    const view = get().view
    if (view.kind === 'file' && view.doc.kind === 'paper' && view.doc.paperId === id) {
      get().closeFile()
      get().showLibrary()
    }
    // The conversation belongs to the paper: deleting the paper deletes it, by
    // the same store path the rail's row takes, so a run in it is stopped and a
    // queued save cannot write the file back. The document's own return takes
    // the screen first, or the delete would fall back to another conversation.
    const own = sessionOfPaper(get().sessions, id)
    if (!own) return
    const back = returnFrom(get())
    if (back) await get().openSession(back.id, { quiet: true, keepMiddle: true })
    await get().removeSession(own.id)
  },

  async setPaperProjects(id, projectIds) {
    const papers = get().papers
    const known = new Set(get().projects.map((project) => project.id))
    const next = projectIds.filter((projectId) => known.has(projectId))
    // The row answers the tick at once; the pipeline's event carries the truth.
    set({
      papers: papers.map((paper: PaperMeta) =>
        paper.id === id ? { ...paper, projectIds: next } : paper
      )
    })
    try {
      await window.api.papers.setProjects(id, next)
    } catch (error) {
      get().notifyError(error, { what: '设置论文项目' })
      await get().loadPapers()
    }
  }
})
