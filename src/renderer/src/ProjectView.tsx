import { useEffect, useMemo } from 'react'
import { docKey, docLabel, recentDocs } from '../../shared/docRef'
import type { DocEntry } from '../../shared/types'
import { Icon } from './icons/Icon'
import { useChat } from './store'

/** How many files the recent list keeps; it is a way back, not an index. */
const RECENT_LIMIT = 5

/** A child of a project-relative directory. '' is the project root. */
function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name
}

/**
 * The project page: the files this project was read from, then the directory
 * the reader is standing in. Both lists are the same row — one real directory
 * entry, opened by a click — so browsing a project reads like reading.
 *
 * The folder is listed by the main process, never guessed here: a folder that
 * moved and a binary file both come back as the one line that says so.
 */
export function ProjectView({
  projectId,
  path,
  rail,
  onToggleRail
}: {
  projectId: string
  path: string
  rail: boolean
  onToggleRail: () => void
}) {
  const projects = useChat((s) => s.projects)
  const sessions = useChat((s) => s.sessions)
  const openDir = useChat((s) => s.openDir)
  const ensureDir = useChat((s) => s.ensureDir)
  const openProject = useChat((s) => s.openProject)
  const openProjectPath = useChat((s) => s.openProjectPath)
  const openDocument = useChat((s) => s.openDocument)

  const project = projects.find((item) => item.id === projectId)
  const recent = useMemo(
    () => recentDocs(sessions, projectId, RECENT_LIMIT),
    [sessions, projectId]
  )

  // A listing still on its way belongs to the directory the last page asked
  // for; showing it under this breadcrumb would be the wrong folder's rows.
  const listing =
    openDir && openDir.projectId === projectId && openDir.path === path ? openDir : null
  const entries: DocEntry[] = listing?.status === 'ready' ? listing.entries ?? [] : []
  const total = listing?.total ?? 0

  useEffect(() => {
    void ensureDir(projectId, path)
  }, [ensureDir, projectId, path])

  // Each directory is a fresh page: it opens at the top, like a file does.
  const crumbs = path ? path.split('/') : []
  const levels = [
    ...(project ? [{ label: project.name, path: '', title: project.root }] : []),
    ...crumbs.map((name, index) => ({
      label: name,
      path: crumbs.slice(0, index + 1).join('/'),
      title: crumbs.slice(0, index + 1).join('/')
    }))
  ]

  const open = (entry: DocEntry) => {
    const next = joinPath(path, entry.name)
    if (entry.kind === 'dir') openProject(projectId, next)
    else void openProjectPath(projectId, next)
  }

  return (
    <>
      <header className="page-head">
        {!rail && (
          <button
            type="button"
            className="rail-unfold"
            onClick={onToggleRail}
            aria-label="展开对话列表"
            aria-expanded={rail}
            data-name="展开对话列表"
          >
            <Icon name="panel" />
          </button>
        )}
        {project && <h1 className="page-title">{project.name}</h1>}
      </header>
      <div className="page-scroll" key={`${projectId}:${path}`}>
        <div className="doc-page">
          {listing?.status === 'error' ? (
            <p className="doc-error">{listing.error}</p>
          ) : (
            <>
              {recent.length > 0 && (
                <div className="doc-recent">
                  <h2 className="doc-label">最近</h2>
                  <ul className="doc-list">
                    {recent.map((doc) => (
                      <li key={docKey(doc)}>
                        <button
                          type="button"
                          className="doc-row"
                          onClick={() => void openDocument(doc)}
                        >
                          <Icon name="file" size="sm" />
                          <span className="doc-row-path">
                            {doc.kind === 'file' ? doc.path : docLabel(doc)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {/* At the root the only crumb would repeat the title above it. */}
              {path !== '' && levels.length > 0 && (
                <nav className="crumbs doc-crumbs" aria-label="项目路径">
                  {levels.map((level, index) =>
                    index === levels.length - 1 ? (
                      <span
                        key={level.path || '.'}
                        className="crumb crumb-here"
                        aria-current="page"
                        title={level.title}
                      >
                        {level.label}
                      </span>
                    ) : (
                      <span key={level.path || '.'} className="crumb-wrap">
                        <button
                          type="button"
                          className="crumb"
                          title={level.title}
                          onClick={() => openProject(projectId, level.path)}
                        >
                          {level.label}
                        </button>
                        <span className="crumb-sep" aria-hidden="true">
                          ›
                        </span>
                      </span>
                    )
                  )}
                </nav>
              )}
              <ul className="doc-list">
                {entries.map((entry) => (
                  <li key={entry.name}>
                    <button type="button" className="doc-row" onClick={() => open(entry)}>
                      <Icon name={entry.kind === 'dir' ? 'folder' : 'file'} size="sm" />
                      <span className="doc-row-name">{entry.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {total > entries.length && (
                <p className="doc-count">
                  {entries.length} / {total}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}
