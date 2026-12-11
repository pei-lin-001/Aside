import { sessionProjectId } from '../../../shared/docRef'
import type { Project } from '../../../shared/types'
import { forgetSession } from '../streamRuns'
import { forgetLastFile } from '../projectFile'
import { openFirst } from './boot'
import { listedSessions } from './ownedConversation'
import { reportError } from './notice'
import { cancelSessionSave, savesSettled } from './persist'
import { cancelPendingOpen } from './sessions'
import type { ProjectsSlice, SliceCreator } from './types'

export const projectsSlice: SliceCreator<ProjectsSlice> = (set, get) => ({
  async addProject() {
    let project: Project | null
    try {
      project = await window.api.openProject()
    } catch (error) {
      return reportError(error, { what: '打开项目' })
    }
    if (!project) return
    try {
      const projects = await window.api.listProjects()
      set({ projects })
      if (!projects.some((item) => item.id === project.id)) return
    } catch (error) {
      return reportError(error, { what: '读取项目列表' })
    }
    await get().newSession(project.id)
  },

  async saveProjectInstructions(id, instructions) {
    // The box is controlled by this value, so what the reader typed is what is
    // stored — trimming here would eat the space they just typed. A box that is
    // only whitespace counts as empty: the prompt ignores it either way.
    const blank = !instructions.trim()
    // The prompt is read from the store on the very next send, so the local
    // list is updated first; the write returns the stored shape (a blank box
    // drops the field) and replaces it.
    set((state) => ({
      projects: state.projects.map((project) => {
        if (project.id !== id) return project
        const next = { ...project }
        if (blank) delete next.instructions
        else next.instructions = instructions
        return next
      })
    }))
    try {
      const projects = await window.api.saveProjectInstructions(id, instructions)
      set({ projects })
    } catch (error) {
      reportError(error, { what: '保存项目指令' })
    }
  },

  async removeProject(id) {
    const state = get()
    const open = state.session
    // A conversation belongs to the project its file or its own id names —
    // a legacy document session keeps its project inside `session.doc`.
    const sessionGone = open !== null && sessionProjectId(open) === id
    // The open file goes with the project it was read from; a file left on
    // screen would fail every re-read once its project is gone.
    const fileGone =
      state.view.kind === 'file' &&
      state.view.doc.kind === 'file' &&
      state.view.doc.projectId === id
    // The rail's popover lists one project's files; removing that project
    // closes it.
    const browsing = state.browser?.projectId === id
    // Removing a project deletes its conversations, so their runs are an
    // explicit stop. A conversation in another project keeps streaming.
    const doomed = new Set(
      state.sessions.filter((meta) => meta.projectId === id).map((meta) => meta.id)
    )
    if (open && sessionProjectId(open) === id) doomed.add(open.id)
    for (const run of Object.values(state.runs)) {
      const live =
        state.session?.id === run.sessionId ? state.session : state.liveSessions[run.sessionId]
      if (!doomed.has(run.sessionId) && !(live && sessionProjectId(live) === id)) continue
      doomed.add(run.sessionId)
      window.api.abort(run.requestId)
    }
    // The project and its conversations go together; the folder on disk stays.
    try {
      // A conversation whose file is still being read must not land after its
      // delete, and a title request still in flight must not write it back.
      for (const sessionId of doomed) {
        cancelPendingOpen(sessionId)
        cancelSessionSave(sessionId)
      }
      // A save already in flight must land before the delete, or it would write
      // a conversation back to disk after the file was removed.
      await savesSettled()
      await window.api.removeProject(id)
      for (const sessionId of doomed) set(forgetSession(get(), sessionId))
      // A project that no longer exists has no file to return to.
      forgetLastFile(localStorage, id)
      const [projects, sessions] = await Promise.all([
        window.api.listProjects(),
        window.api.listSessions()
      ])
      set({ projects, sessions })
      if (sessionGone) {
        // openFirst and newSession each reset the view, the file and the
        // overlays; nothing of the removed project may stay open behind them.
        // Only a conversation the rail lists: a manuscript's one would stand
        // alone, without its document beside it.
        if (!(await openFirst(get, listedSessions(sessions).map((meta) => meta.id))))
          await get().newSession()
        return
      }
      if (fileGone) get().closeFile()
      if (browsing) get().closeBrowser()
    } catch (error) {
      reportError(error, { what: '移除项目' })
    }
  }
})
