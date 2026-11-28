import { sessionProjectId } from '../../../shared/docRef'
import type { Project } from '../../../shared/types'
import { viewFor } from '../view'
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
    // A page belongs to the project it was opened from, and a conversation to
    // the project its file or its own id names — including a file session that
    // was never saved and so is not in `sessions` at all.
    const pageGone = state.view.kind === 'project' && state.view.projectId === id
    const sessionGone = open !== null && sessionProjectId(open) === id
    // The project and its conversations go together; the folder on disk stays.
    try {
      await window.api.removeProject(id)
      const [projects, sessions] = await Promise.all([
        window.api.listProjects(),
        window.api.listSessions()
      ])
      set({ projects, sessions })
      if (sessionGone) {
        // openFirst and newSession each reset the view, the document and the
        // history; nothing of the removed project may stay open behind them.
        if (!(await openFirst(get, sessions.map((meta) => meta.id)))) await get().newSession()
        return
      }
      if (pageGone) {
        // The conversation the page was opened over is still there; returning
        // to it is the way back now that the project has no page to show.
        set({
          view: open ? viewFor(open) : { kind: 'conversation' },
          openDoc: null,
          viewStack: [],
          focusThreadId: null,
          asidesOpen: false
        })
      }
    } catch (error) {
      reportError(error, { what: '移除项目' })
    }
  }
})
