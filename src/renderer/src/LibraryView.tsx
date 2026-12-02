import { useMemo, useRef, useState } from 'react'
import type { PaperMeta } from '../../shared/paper'
import type { Project } from '../../shared/types'
import { askConfirm } from './Confirm'
import { useDismiss } from './dismiss'
import { Icon } from './icons/Icon'
import { DragStrip } from './DragStrip'
import { InlineText } from './inlineRender'
import { MOTION } from './motion'
import { useHeld } from './pop'
import { Presence } from './Presence'
import { PresenceList } from './PresenceList'
import { Row } from './Row'
import { Spinner } from './Spinner'
import { useChat } from './store'
import {
  byline,
  countText,
  filterPapers,
  inProgress,
  paperTitle,
  projectText,
  statusText,
  type PaperFilter
} from './papersList'

/**
 * The paper library, as a document of the middle column.
 *
 * One sheet with a head (the project filter and the way in) and the rows. A
 * row says what the paper is — a title that may hold a formula, its authors and
 * year — where its work stands (parsing, translating with a count, or the
 * reason it failed), and which projects it belongs to. Opening a row shows the
 * original PDF in the same column; the reading page is a later document.
 *
 * Nothing here explains anything: the empty state is the way to import, and no
 * line describes what will happen later.
 */
export function LibraryView({ rail, onToggleRail }: { rail: boolean; onToggleRail: () => void }) {
  const papers = useChat((s) => s.papers)
  const projects = useChat((s) => s.projects)
  const filter = useChat((s) => s.paperFilter)
  const setFilter = useChat((s) => s.setPaperFilter)
  const openPaper = useChat((s) => s.openPaper)
  const pickAndImport = useChat((s) => s.pickAndImport)
  const importPapers = useChat((s) => s.importPapers)
  const retryPaper = useChat((s) => s.retryPaper)
  const deletePaper = useChat((s) => s.deletePaper)
  const setPaperProjects = useChat((s) => s.setPaperProjects)
  const [dropping, setDropping] = useState(false)
  const [importing, setImporting] = useState(false)
  const [menu, setMenu] = useState<{ paper: PaperMeta; x: number; y: number } | null>(null)
  // The button the menu hangs from: Escape and an outside press give the
  // keyboard back there, and a press on it is not an outside press.
  const menuTrigger = useRef<HTMLElement | null>(null)

  const rows = useMemo(() => filterPapers(papers, filter), [papers, filter])

  /** The picker and a drop are the same import; the head's button is both. */
  const importNow = async () => {
    if (importing) return
    setImporting(true)
    try {
      await pickAndImport()
    } finally {
      setImporting(false)
    }
  }

  const drop = async (files: File[]) => {
    // A dropped File is backed by a path on disk; only the preload can say
    // which, and a file made up in the renderer has none.
    const paths = files.map((file) => window.api.pathForFile(file)).filter(Boolean)
    if (!paths.length) return
    setImporting(true)
    try {
      await importPapers(paths)
    } finally {
      setImporting(false)
    }
  }

  const carriesFiles = (event: React.DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files')

  const confirmDelete = async (paper: PaperMeta) => {
    const yes = await askConfirm({
      title: `删除「${paperTitle(paper)}」？`,
      detail: '论文的文件和缓存会从磁盘上删除。'
    })
    if (yes) await deletePaper(paper.id)
  }

  return (
    <>
      <header className="page-head library-head" data-landmark="page-head">
        <DragStrip />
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
        <div className="library-head-row">
          <h1 className="library-title" data-landmark="page-title">论文库</h1>
          <span className="library-count">{countText(rows.length)}</span>
          <button
            type="button"
            className="btn btn-secondary library-import"
            onClick={() => void importNow()}
            disabled={importing}
          >
            {importing ? <Spinner label="正在导入" /> : <Icon name="plus" size="sm" />}
            导入
          </button>
        </div>
        <FilterRow filter={filter} projects={projects} onPick={setFilter} />
      </header>
      <div
        className={`page-scroll library-scroll${dropping ? ' is-dropping' : ''}`}
        onDragOver={(event) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          setDropping(true)
        }}
        onDragLeave={(event) => {
          const related = event.relatedTarget
          if (related instanceof Node && event.currentTarget.contains(related)) return
          setDropping(false)
        }}
        onDrop={(event) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          setDropping(false)
          void drop(Array.from(event.dataTransfer.files))
        }}
      >
        <div className="library-sheet" data-landmark="sheet">
          {rows.length === 0 ? (
            // An empty library is the one place the sheet holds a single
            // control: the same 导入 the head carries, sized to the paper.
            <button
              type="button"
              className="library-drop"
              onClick={() => void importNow()}
              disabled={importing}
            >
              <Icon name="library" size="lg" />
              导入
            </button>
          ) : (
            <PresenceList>
              {rows.map((paper) => (
                <Row key={paper.id} layout>
                  <div className="library-row" data-paper-id={paper.id} data-landmark="library-row">
                    {/* The row's own door is a button, not the row: the two
                        actions beside it are buttons too, and a button inside a
                        button is a control a keyboard cannot reach. */}
                    <button
                      type="button"
                      className="library-main"
                      onClick={() => void openPaper(paper.id)}
                      aria-label={`打开「${paperTitle(paper)}」`}
                    >
                      <span className="library-paper-title">
                        <InlineText text={paperTitle(paper)} max={160} />
                      </span>
                      <span className="library-byline">{byline(paper)}</span>
                    </button>
                    <span className="library-projects">{projectText(paper, projects)}</span>
                    {/* One slot for the two things that want the row's right end:
                        the status while the row is at rest, the actions while it is
                        looked at. They are stacked in the same grid cell, so the
                        actions can never be drawn over the words, whatever their
                        number — a failed paper has three buttons, a ready one two. */}
                    <span className="library-tail">
                      <span className="library-tail-idle">
                        <span className="library-status" data-state={paper.status}>
                          {inProgress(paper) && <Spinner label={statusText(paper)} />}
                          {statusText(paper)}
                        </span>
                      </span>
                      <span className="library-row-acts">
                        {paper.status === 'failed' && (
                          <button
                            type="button"
                            className="library-act"
                            aria-label="重试"
                            data-name="重试"
                            onClick={(event) => {
                              event.stopPropagation()
                              void retryPaper(paper.id)
                            }}
                          >
                            <Icon name="retry" size="sm" />
                          </button>
                        )}
                        <button
                          type="button"
                          className="library-act"
                          aria-label="所属项目"
                          data-name="所属项目"
                          aria-haspopup="dialog"
                          aria-expanded={menu?.paper.id === paper.id}
                          onClick={(event) => {
                            event.stopPropagation()
                            const box = event.currentTarget.getBoundingClientRect()
                            menuTrigger.current = event.currentTarget
                            setMenu({ paper, x: box.left, y: box.bottom })
                          }}
                        >
                          <Icon name="folder" size="sm" />
                        </button>
                        <button
                          type="button"
                          className="library-act"
                          aria-label="删除论文"
                          data-name="删除论文"
                          onClick={(event) => {
                            event.stopPropagation()
                            void confirmDelete(paper)
                          }}
                        >
                          <Icon name="trash" size="sm" />
                        </button>
                      </span>
                    </span>
                  </div>
                </Row>
              ))}
            </PresenceList>
          )}
        </div>
      </div>
      <ProjectMenu
        at={menu}
        trigger={menuTrigger}
        projects={projects}
        onChange={(projectIds) => {
          if (menu) void setPaperProjects(menu.paper.id, projectIds)
        }}
        onClose={() => setMenu(null)}
      />
    </>
  )
}

/**
 * 全部 / NOBLE / HSISR …: the filter as a choice between places. A project
 * without a paper still shows, because the entry is a place the reader can go.
 */
function FilterRow({
  filter,
  projects,
  onPick
}: {
  filter: PaperFilter
  projects: Project[]
  onPick: (filter: PaperFilter) => void
}) {
  return (
    <div className="library-filter" role="group" aria-label="项目筛选">
      <button
        type="button"
        className={filter.kind === 'all' ? 'is-on' : undefined}
        aria-pressed={filter.kind === 'all'}
        onClick={() => onPick({ kind: 'all' })}
      >
        全部
      </button>
      {projects.map((project) => {
        const on = filter.kind === 'project' && filter.projectId === project.id
        return (
          <button
            key={project.id}
            type="button"
            className={on ? 'is-on' : undefined}
            aria-pressed={on}
            onClick={() => onPick({ kind: 'project', projectId: project.id })}
          >
            {project.name}
          </button>
        )
      })}
    </div>
  )
}

/**
 * The 所属项目 popover: one tick per project, and every tick takes effect at
 * once — a paper may sit in several projects, and moving it out of one is the
 * same row unticked.
 */
function ProjectMenu({
  at,
  trigger,
  projects,
  onChange,
  onClose
}: {
  at: { paper: PaperMeta; x: number; y: number } | null
  trigger: { current: HTMLElement | null }
  projects: Project[]
  onChange: (projectIds: string[]) => void
  onClose: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  // The menu leaves through its own exit, so the paper it was opened for
  // survives the state change that closed it.
  const shown = useHeld(at, MOTION.popOut * 1000)

  useDismiss({
    open: Boolean(at),
    setOpen: (open) => {
      if (!open) onClose()
    },
    panel,
    trigger
  })

  if (!at && !shown) return null
  const chosen = new Set((at ?? shown)?.paper.projectIds ?? [])
  const place = at ?? shown!
  return (
    <Presence
      open={Boolean(at)}
      initial
      kind="pop"
      ref={panel}
      className="library-menu"
      role="dialog"
      data-landmark="popover"
      aria-label="所属项目"
      style={
        {
          left: place.x,
          top: place.y,
          '--origin-x': '0px',
          '--origin-y': '0px'
        } as React.CSSProperties
      }
    >
      {projects.length === 0 ? (
        <p className="library-menu-empty">—</p>
      ) : (
        projects.map((project) => (
          <button
            key={project.id}
            type="button"
            role="menuitemcheckbox"
            aria-checked={chosen.has(project.id)}
            className="library-menu-row"
            onClick={() => {
              const next = new Set(chosen)
              if (next.has(project.id)) next.delete(project.id)
              else next.add(project.id)
              onChange([...next])
            }}
          >
            <span className="library-menu-name">{project.name}</span>
            <span
              className="library-menu-check"
              data-on={chosen.has(project.id)}
              aria-hidden="true"
            >
              <Icon name="check" size="sm" />
            </span>
          </button>
        ))
      )}
    </Presence>
  )
}
