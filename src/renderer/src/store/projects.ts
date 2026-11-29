import { sessionProjectId } from '../../../shared/docRef'
import type { Project } from '../../../shared/types'
import { forgetLastFile } from '../projectFile'
import { openFirst } from './boot'
import { reportError } from './notice'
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
    // The project and its conversations go together; the folder on disk stays.
    try {
      await window.api.removeProject(id)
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
        if (!(await openFirst(get, sessions.map((meta) => meta.id)))) await get().newSession()
        return
      }
      if (fileGone) get().closeFile()
      if (browsing) get().closeBrowser()
    } catch (error) {
      reportError(error, { what: '移除项目' })
    }
  }
})
