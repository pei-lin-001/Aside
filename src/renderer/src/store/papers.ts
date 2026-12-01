import type { PaperEvent, PaperImportResult, PaperMeta, PaperId } from '../../../shared/paper'
import { applyPaperEvent, resolveFilter, type PaperFilter } from '../papersList'
import { reportError } from './notice'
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
    set({
      view: { kind: 'library' },
      browser: null,
      quickOpen: false,
      docJump: null
    })
  },

  closeLibrary() {
    if (get().view.kind !== 'library') return
    set({ view: { kind: 'conversation' } })
  },

  selectPaper(id) {
    set({ selectedPaper: id })
  },

  async openPaper(id: PaperId) {
    set({ selectedPaper: id })
    let file
    try {
      file = await window.api.papers.source(id)
    } catch (error) {
      // The row stays selected; the reason says what is missing.
      get().notifyError(error, { what: '打开论文' })
      return
    }
    await get().openFile({ kind: 'paper', paperId: id }, file)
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
    } catch (error) {
      get().notifyError(error, { what: '删除论文' })
    }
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
