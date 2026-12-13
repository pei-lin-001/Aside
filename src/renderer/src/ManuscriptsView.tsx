import { useEffect, useMemo, useRef, useState } from 'react'
import type { ImportPlaceholder, ManuscriptRow, Project } from '../../shared/types'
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
import { duplicateTitles, rowMeta, rowStamp } from './manuscriptList'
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
  const rename = useChat((s) => s.renameManuscript)
  const remove = useChat((s) => s.removeManuscript)
  const reveal = useChat((s) => s.revealManuscript)
  const [creating, setCreating] = useState(false)
  // import & history
  // One import at a time: the placeholder is the row the reader watches while
  // the .docx is read, and the button is disabled for exactly as long.
  const importing = useChat((s) => s.manuscriptImport)
  const importDraft = useChat((s) => s.importDraft)
  const pickAndImportDraft = useChat((s) => s.pickAndImportDraft)
  const dismissImport = useChat((s) => s.dismissImport)
  const [dropping, setDropping] = useState(false)
  // import & history end
  const [menu, setMenu] = useState<{ row: ManuscriptRow; x: number; y: number } | null>(null)
  const menuTrigger = useRef<HTMLElement | null>(null)
  // The row whose name is being edited, and the name as typed so far. It is a
  // state of the list, not of a row: one rename at a time, and the input has to
  // keep focus while the store writes and the list re-reads.
  const [renaming, setRenaming] = useState<{ projectId: string; folder: string; title: string } | null>(null)
  const renameInput = useRef<HTMLInputElement | null>(null)
  const renamingNow = useRef(false)
  const now = useNow()

  // A filter naming a project that was removed falls back to 全部, exactly as
  // the paper list does: an empty list with a name nothing shows is worse.
  const shown = useMemo(
    () => filterManuscripts(rows, resolveManuscriptFilter(filter, projects.map((p) => p.id))),
    [rows, filter, projects]
  )
  // Two drafts from one file have one title: those rows show the clock instead
  // of `刚刚`, so the one just imported can be told from the one before it.
  const duplicates = useMemo(() => duplicateTitles(shown), [shown])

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

  const startRename = (row: ManuscriptRow) => {
    setMenu(null)
    setRenaming({ projectId: row.projectId, folder: row.folder, title: row.title })
  }

  // Select the old name once, when the row enters rename mode — not on every
  // keystroke: selecting after each character made the next key replace the
  // whole field, so the name ended up being its last letter.
  const renamingKey = renaming ? `${renaming.projectId}:${renaming.folder}` : null
  useEffect(() => {
    if (!renamingKey) return
    const input = renameInput.current
    if (!input) return
    input.focus()
    input.select()
  }, [renamingKey])

  const commitRename = async (keepOnEmpty: boolean) => {
    const editing = renaming
    if (!editing || renamingNow.current) return
    const words = editing.title.replace(/\s+/g, ' ').trim()
    // An empty name is not a name: Enter keeps the field where it is, a click
    // elsewhere is a cancel. Writing a blank title would fall back to
    // "未命名文稿" — the name the reader was trying to replace.
    if (!words) {
      if (keepOnEmpty) renameInput.current?.focus()
      else setRenaming(null)
      return
    }
    renamingNow.current = true
    const row = { ...editing, title: editing.title, words: 0, updatedAt: 0 }
    try {
      const saved = await rename(row, words)
      if (saved) setRenaming(null)
      else renameInput.current?.focus()
    } finally {
      renamingNow.current = false
    }
  }

  return (
    <>
      <header className="page-head library-head" data-landmark="page-head">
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
          <h1 className="library-title" data-landmark="page-title">文稿</h1>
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
          {/* import & history */}
          <button
            type="button"
            className="btn btn-quiet manuscript-import-button"
            onClick={() => void pickAndImportDraft()}
            disabled={Boolean(importing && !importing.error) || projects.length === 0}
          >
            {importing && !importing.error ? (
              <Spinner label="正在导入" />
            ) : (
              <Icon name="file-plus" size="sm" />
            )}
            导入 Word
          </button>
          {/* import & history end */}
        </div>
        <FilterRow filter={filter} projects={projects} onPick={(next) => void setFilter(next)} />
      </header>
      {/* import & history */}
      <div
        className={`page-scroll library-scroll${dropping ? ' is-dropping' : ''}`}
        onDragOver={(event) => {
          if (!carriesDraft(event)) return
          event.preventDefault()
          setDropping(true)
        }}
        onDragLeave={(event) => {
          const related = event.relatedTarget
          if (related instanceof Node && event.currentTarget.contains(related)) return
          setDropping(false)
        }}
        onDrop={(event) => {
          if (!carriesDraft(event)) return
          event.preventDefault()
          setDropping(false)
          const paths = Array.from(event.dataTransfer.files)
            .map((file) => window.api.pathForFile(file))
            .filter(Boolean)
          // The extension check here is only so a wrong file is refused at once;
          // the main process checks again, because a path is not trusted just
          // because the window looked at it.
          const drafts = paths.filter((path) => /\.docx$/i.test(path))
          // One import is one manuscript. A drop of several takes the first and
          // says how many were left, rather than importing some and going quiet
          // about the rest.
          if (!drafts.length) {
            void importDraft(paths[0] ?? '')
            return
          }
          void importDraft(drafts[0], drafts.length - 1)
        }}
      >
        <div className="library-sheet" data-landmark="sheet">
          {/* import & history: a draft being read is a row, so the sheet cannot
              fall back to its empty state while one is in flight — that would
              hide the only sign the reader has. */}
          {shown.length === 0 && !importing ? (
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
              {/* import & history */}
              {/* The draft being read takes a row of its own, at the top: the
                  list is where the reader is, so it is where the answer goes.
                  A failed one keeps the row with its reason and a way to drop
                  it — a notice would be gone before they looked up. */}
              {importing ? (
                <Row key={importing.id} layout>
                  <div
                    className="library-row manuscript-row manuscript-importing"
                    data-import-state={importRowText(importing).state}
                    data-acts={importRowText(importing).state === 'failed' ? 'shown' : undefined}
                  >
                    <div className="library-main manuscript-importing-main">
                      <span className="library-paper-title manuscript-importing-name">
                        {importRowText(importing).state === 'running' ? (
                          <Spinner label="正在导入" />
                        ) : (
                          <Icon name="book" size="sm" />
                        )}
                        {importing.fileName}
                        {importRowText(importing).state === 'running' ? (
                          <span className="manuscript-importing-state">正在读取</span>
                        ) : null}
                      </span>
                      <span className="manuscript-importing-reason">
                        {importRowText(importing).state === 'failed'
                          ? importRowText(importing).label
                          : null}
                      </span>
                    </div>
                    <span className="library-projects manuscript-meta">
                      {projectName(importing.projectId)}
                    </span>
                    {/* The × is the only way to clear a failed import, so this row
                        shows its actions without being hovered (`data-acts`): a
                        reason on the row with no way off it is a dead end. */}
                    <span className="library-tail">
                      <span className="library-row-acts">
                        {importRowText(importing).state === 'failed' ? (
                          <button
                            type="button"
                            className="library-act"
                            aria-label="关闭"
                            data-name="关闭"
                            onClick={() => dismissImport()}
                          >
                            <Icon name="close" size="sm" />
                          </button>
                        ) : null}
                      </span>
                    </span>
                  </div>
                </Row>
              ) : null}
              {/* import & history end */}
              {shown.map((row) => {
                const editing =
                  renaming?.projectId === row.projectId && renaming.folder === row.folder
                return (
                <Row key={`${row.projectId}:${row.folder}`} layout>
                  <div className="library-row manuscript-row" data-manuscript-folder={row.folder} data-landmark="manuscript-row">
                    {editing ? (
                      <span className="library-main library-rename">
                        <input
                          ref={renameInput}
                          className="library-rename-input"
                          value={renaming.title}
                          aria-label="文稿名称"
                          spellCheck={false}
                          onChange={(event) =>
                            setRenaming({ projectId: row.projectId, folder: row.folder, title: event.target.value })
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              void commitRename(true)
                            } else if (event.key === 'Escape') {
                              event.preventDefault()
                              setRenaming(null)
                            }
                          }}
                          onBlur={() => void commitRename(false)}
                        />
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="library-main"
                        onClick={() => void open({ projectId: row.projectId, folder: row.folder })}
                        aria-label={`打开「${row.title}」`}
                      >
                        <span className="library-paper-title">{row.title}</span>
                      </button>
                    )}
                    <span className="library-tail">
                      <span className="library-tail-idle">
                        <span className="library-projects manuscript-meta">
                          {rowMeta(row, projectName(row.projectId), rowStamp(row, duplicates, relativeStamp(row.updatedAt, now)))}
                        </span>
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
                    </span>
                  </div>
                </Row>
                )
              })}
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
        onRename={startRename}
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
 * import & history: what a row says while a draft is being read.
 *
 * The same shape the main process's own `importRowText` answers, kept here as a
 * three-line function rather than an import: the renderer must not reach into
 * the main process's tree, and this is the whole of the rule.
 */
function importRowText(placeholder: ImportPlaceholder): { label: string; state: 'running' | 'failed' } {
  if (placeholder.error) return { label: placeholder.error, state: 'failed' }
  return { label: placeholder.fileName, state: 'running' }
}

/** Whether a drag carries files at all; the drop itself checks the extension. */
function carriesDraft(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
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
  onRename,
  onDelete,
  onClose
}: {
  at: { row: ManuscriptRow; x: number; y: number } | null
  trigger: { current: HTMLElement | null }
  onReveal: (row: ManuscriptRow) => void
  onRename: (row: ManuscriptRow) => void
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
      data-landmark="popover"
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
        className="library-menu-row"
        onClick={() => onRename(row)}
      >
        <span className="library-menu-name">重命名</span>
        <span className="library-menu-check" aria-hidden="true">
          <Icon name="edit" size="sm" />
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
