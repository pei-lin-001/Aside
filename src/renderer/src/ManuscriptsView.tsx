import { useEffect, useMemo, useRef, useState } from 'react'
import type { ManuscriptRow, Project } from '../../shared/types'
import {
  filterManuscripts,
  manuscriptCountText,
  resolveManuscriptFilter,
  type ManuscriptFilter
} from '../../shared/writing/manuscripts'
import { relativeStamp } from '../../shared/notes'
import { askConfirm } from './Confirm'
import { useDismiss } from './dismiss'
import { Icon } from './icons/Icon'
import { rowMeta } from './manuscriptList'
import { MOTION } from './motion'
import { useHeld } from './pop'
import { Presence } from './Presence'
import { PresenceList } from './PresenceList'
import { useNow } from './relativeClock'
import { Row } from './Row'
import { Spinner } from './Spinner'
import { useChat } from './store'

/**
 * 文稿: the middle column's list of manuscripts.
 *
 * The same page as the paper library — a head with the project filter and the
 * way in, then rows on one sheet — because both answer the same question: which
 * of these documents do I open next. A row is a title, then the project, the
 * word count and when it was last written; the actions beside it are quiet
 * until the row is looked at.
 *
 * Nothing here explains anything: an empty list is the button that makes one.
 */
export function ManuscriptsView({ rail, onToggleRail }: { rail: boolean; onToggleRail: () => void }) {
  const rows = useChat((s) => s.manuscripts)
  const projects = useChat((s) => s.projects)
  const filter = useChat((s) => s.manuscriptFilter)
  const setFilter = useChat((s) => s.setManuscriptFilter)
  const open = useChat((s) => s.openManuscript)
  const create = useChat((s) => s.createManuscript)
  const remove = useChat((s) => s.removeManuscript)
  const reveal = useChat((s) => s.revealManuscript)
  const [creating, setCreating] = useState(false)
  const [menu, setMenu] = useState<{ row: ManuscriptRow; x: number; y: number } | null>(null)
  const menuTrigger = useRef<HTMLElement | null>(null)
  const now = useNow()

  // A filter naming a project that was removed falls back to 全部, exactly as
  // the paper list does: an empty list with a name nothing shows is worse.
  const shown = useMemo(
    () => filterManuscripts(rows, resolveManuscriptFilter(filter, projects.map((p) => p.id))),
    [rows, filter, projects]
  )

  // Projects change while the view is open (the rail adds and removes them);
  // asking the store for the resolved filter keeps the two in step.
  useEffect(() => {
    const resolved = resolveManuscriptFilter(filter, projects.map((p) => p.id))
    if (resolved !== filter && (resolved.kind !== 'project' || filter.kind !== 'project' || resolved.projectId !== filter.projectId))
      void setFilter(resolved)
  }, [filter, projects, setFilter])

  const newManuscript = async () => {
    if (creating) return
    setCreating(true)
    try {
      await create()
    } finally {
      setCreating(false)
    }
  }

  const confirmDelete = async (row: ManuscriptRow) => {
    const yes = await askConfirm({
      title: `删除「${row.title}」？`,
      detail: '文稿文件夹会移到废纸篓。',
      confirmLabel: '删除',
      danger: true
    })
    if (yes) await remove(row)
  }

  const projectName = (projectId: string) => projects.find((p) => p.id === projectId)?.name ?? ''

  return (
    <>
      <header className="page-head library-head">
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
          <h1 className="library-title">文稿</h1>
          <span className="library-count">{manuscriptCountText(shown.length)}</span>
          <button
            type="button"
            className="btn btn-secondary library-import"
            onClick={() => void newManuscript()}
            disabled={creating || projects.length === 0}
          >
            {creating ? <Spinner label="正在新建" /> : <Icon name="plus" size="sm" />}
            新建文稿
          </button>
        </div>
        <FilterRow filter={filter} projects={projects} onPick={(next) => void setFilter(next)} />
      </header>
      <div className="page-scroll library-scroll">
        <div className="library-sheet">
          {shown.length === 0 ? (
            <button
              type="button"
              className="library-drop"
              onClick={() => void newManuscript()}
              disabled={creating || projects.length === 0}
            >
              <Icon name="book" size="lg" />
              新建文稿
            </button>
          ) : (
            <PresenceList>
              {shown.map((row) => (
                <Row key={`${row.projectId}:${row.folder}`} layout>
                  <div className="library-row manuscript-row" data-manuscript-folder={row.folder}>
                    <button
                      type="button"
                      className="library-main"
                      onClick={() => void open({ projectId: row.projectId, folder: row.folder })}
                      aria-label={`打开「${row.title}」`}
                    >
                      <span className="library-paper-title">{row.title}</span>
                    </button>
                    <span className="library-projects manuscript-meta">
                      {rowMeta(row, projectName(row.projectId), relativeStamp(row.updatedAt, now))}
                    </span>
                    <span className="library-row-acts">
                      <button
                        type="button"
                        className="library-act"
                        aria-label="更多"
                        data-name="更多"
                        aria-haspopup="menu"
                        aria-expanded={menu?.row.folder === row.folder}
                        onClick={(event) => {
                          event.stopPropagation()
                          const box = event.currentTarget.getBoundingClientRect()
                          menuTrigger.current = event.currentTarget
                          setMenu({ row, x: box.left, y: box.bottom })
                        }}
                      >
                        <Icon name="chevron" size="sm" />
                      </button>
                    </span>
                  </div>
                </Row>
              ))}
            </PresenceList>
          )}
        </div>
      </div>
      <RowMenu
        at={menu}
        trigger={menuTrigger}
        onReveal={(row) => {
          reveal(row)
          setMenu(null)
        }}
        onDelete={(row) => {
          setMenu(null)
          void confirmDelete(row)
        }}
        onClose={() => setMenu(null)}
      />
    </>
  )
}

/**
 * 全部 / NOBLE / HSISR …: the filter as a choice between places, the same row
 * the paper library uses.
 */
function FilterRow({
  filter,
  projects,
  onPick
}: {
  filter: ManuscriptFilter
  projects: Project[]
  onPick: (filter: ManuscriptFilter) => void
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

/** A row's more-menu: 在访达中显示 and 删除, the two things a row can do. */
function RowMenu({
  at,
  trigger,
  onReveal,
  onDelete,
  onClose
}: {
  at: { row: ManuscriptRow; x: number; y: number } | null
  trigger: { current: HTMLElement | null }
  onReveal: (row: ManuscriptRow) => void
  onDelete: (row: ManuscriptRow) => void
  onClose: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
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
  const place = at ?? shown!
  const row = place.row
  return (
    <Presence
      open={Boolean(at)}
      initial
      kind="pop"
      ref={panel}
      className="library-menu manuscript-menu"
      role="menu"
      aria-label="文稿操作"
      style={
        {
          left: place.x,
          top: place.y,
          '--origin-x': '0px',
          '--origin-y': '0px'
        } as React.CSSProperties
      }
    >
      <button
        type="button"
        role="menuitem"
        className="library-menu-row"
        onClick={() => onReveal(row)}
      >
        <span className="library-menu-name">在访达中显示</span>
        <span className="library-menu-check" aria-hidden="true">
          <Icon name="external" size="sm" />
        </span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="library-menu-row manuscript-menu-danger"
        onClick={() => onDelete(row)}
      >
        <span className="library-menu-name">删除</span>
        <span className="library-menu-check" aria-hidden="true">
          <Icon name="trash" size="sm" />
        </span>
      </button>
    </Presence>
  )
}
