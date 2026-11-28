import type { Project } from '../../../shared/types'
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
    // The project and its conversations go together; the folder on disk stays.
    const doomed = get().sessions.filter((session) => session.projectId === id)
    try {
      await window.api.removeProject(id)
      const [projects, sessions] = await Promise.all([
        window.api.listProjects(),
        window.api.listSessions()
      ])
      set({ projects, sessions })
      // The open conversation may have just been deleted with it.
      if (doomed.some((session) => session.id === get().session?.id)) {
        if (!(await openFirst(get, sessions.map((meta) => meta.id)))) await get().newSession()
      }
    } catch (error) {
      reportError(error, { what: '移除项目' })
    }
  }
})
