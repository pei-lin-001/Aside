/**
 * Where a path in the text goes when it is clicked.
 *
 * A path in an answer, a path in a tool row and a relative link all ask the
 * same question: is the conversation inside a project, and which one? One
 * context answers it, so the markdown chain and a tool row deep inside a
 * message do not have to be handed the project through every component between
 * them and the app.
 *
 * Null is the answer for a conversation outside any project: nothing in the
 * text is clickable then (2.1). The project id is the one `sessionProjectId()`
 * derives, never `session.projectId` — a legacy file session keeps its project
 * inside `session.doc`.
 */

import { createContext, useContext } from 'react'

export interface ProjectPaths {
  projectId: string
  /** Probe the path and open what it names; a missing one says `文件不在了`. */
  open: (path: string) => void
}

export const ProjectPathsContext = createContext<ProjectPaths | null>(null)

/** The project around this text, or null when there is none to open. */
export const useProjectPaths = (): ProjectPaths | null => useContext(ProjectPathsContext)
