import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { relativeStamp } from '../../shared/notes'
import { orderSessionRows } from '../../shared/sessionRows'
import { sessionProjectId } from '../../shared/docRef'
import type { Project, Session, SessionMeta } from '../../shared/types'
import { Icon } from './icons/Icon'
import { InlineText } from './inlineRender'
import { inlinePlain } from './inlineText'
import { askConfirm } from './Confirm'
import { hasDraftForSession } from './composerDraft'
import { useDismiss } from './dismiss'
import { useNow } from './relativeClock'
import { isEmptyConversation } from './session'
import { Spinner } from './Spinner'
import { generatingSessionIds } from './streamRuns'
import { useChat } from './store'
import { PresenceList } from './PresenceList'
import { Row } from './Row'

/** Whether the loose conversations are folded; a reader choice, so it survives restarts. */
const CHATS_KEY = 'study-rail-chats'
const PROJECTS_KEY = 'study-rail-projects'

/** Only the spans that print a time subscribe to the clock; the list does not. */
function RailDate({ at }: { at: number }) {
  const now = useNow()
  return <span className="rail-date">{relativeStamp(at, now)}</span>
}

/** Where the row's menu was asked to appear: against the 更多 button, or at the pointer. */
interface MenuAnchor {
  x: number
  y: number
  /** The menu's right edge sits on `x`, instead of its left edge. */
  alignRight: boolean
}

/**
 * A conversation row's menu. It is the branch tree's shape (a `role="menu"` of
 * menuitem buttons, ↑↓ walking, focus in the list) on the app's popover surface:
 * the same paper, rule, shadow and `pop` entrance as every other menu. It is
 * portalled because the rail's list scrolls and would otherwise clip it.
 */
function RowMenu({
  pinned,
  anchor,
  trigger,
  onRename,
  onPin,
  onDelete,
  onClose
}: {
  pinned: boolean
  anchor: MenuAnchor
  trigger: { current: HTMLElement | null }
  onRename: () => void
  onPin: () => void
  onDelete: () => void
  onClose: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  useDismiss({
    open: true,
    setOpen: (open) => !open && onClose(),
    trigger,
    panel,
    closeOnScrollOutside: true
  })

  // Measure after the panel exists, then keep it inside the window: a row near
  // the bottom would otherwise open its menu off screen. The first focus is
  // the first item, so the keyboard lands where the menu starts.
  useLayoutEffect(() => {
    const node = panel.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const left = anchor.alignRight ? anchor.x - rect.width : anchor.x
    node.style.left = `${Math.max(8, Math.min(left, window.innerWidth - rect.width - 8))}px`
    node.style.top = `${Math.max(8, Math.min(anchor.y, window.innerHeight - rect.height - 8))}px`
    node.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [anchor])

  return createPortal(
    <div
      ref={panel}
      className="rail-menu"
      role="menu"
      aria-label="对话操作"
      style={{ left: anchor.x, top: anchor.y }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        const items = [...(panel.current?.querySelectorAll('[role="menuitem"]') ?? [])]
        const at = items.indexOf(document.activeElement as Element)
        const next = items[at + (event.key === 'ArrowDown' ? 1 : -1)]
        if (!next) return
        event.preventDefault()
        ;(next as HTMLElement).focus()
      }}
    >
      <button type="button" role="menuitem" className="rail-menu-item" onClick={onPin}>
        {pinned ? '取消置顶' : '置顶'}
      </button>
      <button type="button" role="menuitem" className="rail-menu-item" onClick={onRename}>
        重命名
      </button>
      <div className="rail-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="rail-menu-item is-danger"
        onClick={onDelete}
      >
        删除
      </button>
    </div>,
    document.body
  )
}

/**
 * Whether deleting this conversation would lose anything: its messages and
 * asides are in its file, notes name it, and a composer may still hold an
 * unsent sentence. Attachment bytes ride on message nodes and capture threads,
 * so the session's own content already covers them.
 */
async function conversationEmpty(id: string): Promise<boolean> {
  const current = useChat.getState().session
  let session: Session | null = current?.id === id ? current : null
  if (!session) {
    try {
      session = await window.api.loadSession(id)
    } catch {
      // Without the file there is no way to know; ask as before.
      return false
    }
  }
  if (!session) return false
  let notes = 0
  try {
    notes = (await window.api.listNotes()).filter((note) => note.sessionId === id).length
  } catch {
    return false
  }
  return isEmptyConversation(session, { notes, draft: hasDraftForSession(id) })
}

export function Rail({ onFold, folded }: { onFold: () => void; folded: boolean }) {
  const sessions = useChat((s) => s.sessions)
  const projects = useChat((s) => s.projects)
  // Only the ids matter to this list, and the run map changes when one starts
  // or ends (and once when the first token arrives), never per delta.
  const runs = useChat((s) => s.runs)
  const generating = useMemo(() => generatingSessionIds(runs), [runs])
  // Only the id matters here: subscribing to the whole session would re-render
  // this list on every streamed frame.
  const currentId = useChat((s) => s.session?.id)
  // The one project whose files this conversation may browse. A legacy file
  // session names it in `session.doc`; a plain conversation has none.
  const currentProject = useChat((s) => (s.session ? sessionProjectId(s.session) : undefined))
  const openSession = useChat((s) => s.openSession)
  const browserProject = useChat((s) => s.browser?.projectId)
  const openBrowser = useChat((s) => s.openBrowser)
  const closeBrowser = useChat((s) => s.closeBrowser)
  const newSession = useChat((s) => s.newSession)
  const removeSession = useChat((s) => s.removeSession)
  const renameSession = useChat((s) => s.renameSession)
  const setPinned = useChat((s) => s.setPinned)
  const addProject = useChat((s) => s.addProject)
  const removeProject = useChat((s) => s.removeProject)
  const setSettingsOpen = useChat((s) => s.setSettingsOpen)
  const [menuFor, setMenuFor] = useState<{ id: string; anchor: MenuAnchor } | null>(null)
  // The menu gives Escape back to the control that opened it, exactly like the
  // branch tree; a right-click returns to the row's open button.
  const menuTrigger = useRef<HTMLElement | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const editRef = useRef<HTMLInputElement>(null)
  // Escape unmounts the field, which may also blur it: the blur must not commit.
  const cancelled = useRef(false)
  const mac = window.api.platform === 'darwin'
  const [foldedProjects, setFoldedProjects] = useState<string[]>([])
  const [chatsOpen, setChatsOpen] = useState(() => localStorage.getItem(CHATS_KEY) !== 'closed')
  const [projectsOpen, setProjectsOpen] = useState(
    () => localStorage.getItem(PROJECTS_KEY) !== 'closed'
  )

  /** An empty conversation is deletable without a question: nothing would be lost. */
  const deleteChat = async (session: SessionMeta) => {
    if (!(await conversationEmpty(session.id))) {
      const title = session.title || '未命名的钻研'
      const yes = await askConfirm({
        title: `删除「${title}」？`,
        detail: '这场对话的全文会从磁盘上删除。'
      })
      if (!yes) return
    }
    await removeSession(session.id)
  }

  // A chat whose project is gone is still readable; it falls back to the top list.
  const ordered = useMemo(() => orderSessionRows(sessions), [sessions])
  // While a title is being edited the list keeps the order it had when the
  // edit began: a turn finishing in another conversation changes `updatedAt`
  // and would otherwise re-sort the rows, moving the field from under the
  // reader's caret. Ids are frozen, not the rows, so their dates and titles
  // stay live; a session that disappears is simply dropped.
  const [frozen, setFrozen] = useState<string[] | null>(null)
  const rows = useMemo(() => {
    if (!frozen) return ordered
    const byId = new Map(ordered.map((session) => [session.id, session]))
    const kept = frozen
      .map((id) => byId.get(id))
      .filter((session): session is SessionMeta => session !== undefined)
    return [...kept, ...ordered.filter((session) => !frozen.includes(session.id))]
  }, [ordered, frozen])
  const known = new Set(projects.map((project) => project.id))
  const loose = rows.filter((session) => !session.projectId || !known.has(session.projectId))

  // The field is the title in place, so it takes the text and the keyboard at
  // once: typing replaces the old name instead of appending to it.
  useEffect(() => {
    if (!editingId) return
    const field = editRef.current
    if (!field) return
    field.focus()
    field.select()
    // Select-all also scrolls a long title to its end; the reader should see
    // the name start where the title starts.
    field.scrollLeft = 0
  }, [editingId])

  const startEdit = (session: SessionMeta) => {
    setMenuFor(null)
    cancelled.current = false
    setFrozen(rows.map((row) => row.id))
    setDraft(session.title)
    setEditingId(session.id)
  }

  // Commit on Enter and on blur; an unchanged or empty title is dropped by the
  // store, so the old one stays without the rail having to compare.
  const commitEdit = () => {
    if (cancelled.current) {
      cancelled.current = false
      return
    }
    const id = editingId
    const title = draft
    setFrozen(null)
    setEditingId(null)
    if (id) void renameSession(id, title)
  }

  const openMenu = (id: string, anchor: MenuAnchor) => setMenuFor({ id, anchor })

  const row = (session: SessionMeta, nested: boolean) => {
    const title = session.title || '未命名的钻研'
    const editing = editingId === session.id
    const open = menuFor?.id === session.id
    return (
      // A conversation row is sorted by pin and recency, so a new one, a delete
      // or a pin is a place change for everything below: `layout` is what makes
      // those rows slide instead of jump. Arriving and leaving go through
      // `.row-in` and Row's own exit, the same as every other list. The row
      // being edited opts out: its own box must not animate while the caret is
      // in it (and the list order is frozen for the same reason).
      <Row key={session.id} layout={!editing}>
        <div
          className={`rail-item ${nested ? 'rail-item-nested' : ''} ${currentId === session.id ? 'is-active' : ''}`}
          data-session-id={session.id}
          onContextMenu={(event) => {
            event.preventDefault()
            menuTrigger.current = event.currentTarget.querySelector<HTMLElement>('.rail-open')
            openMenu(session.id, { x: event.clientX, y: event.clientY, alignRight: false })
          }}
        >
          {editing ? (
            <div className="rail-open">
              <input
                ref={editRef}
                className="rail-title-input"
                value={draft}
                aria-label="重命名对话"
                spellCheck={false}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={commitEdit}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    event.currentTarget.blur()
                    return
                  }
                  if (event.key !== 'Escape') return
                  event.preventDefault()
                  event.stopPropagation()
                  cancelled.current = true
                  setFrozen(null)
                  setEditingId(null)
                }}
              />
              <span className="rail-meta">
                {session.pinnedAt !== undefined && (
                  <Icon name="pin" size="sm" className="rail-pin" />
                )}
                <RailDate at={session.updatedAt} />
              </span>
            </div>
          ) : (
            <button
              className="rail-open"
              onClick={() => void openSession(session.id)}
              // The hover name is the title as words: no dollars, no asterisks.
              title={inlinePlain(session.title || '未命名的钻研', 80)}
            >
              {/* A title is model-written: a formula in it is typeset, not printed. */}
              <span
                className="rail-title-wrap"
                onDoubleClick={(event) => {
                  event.preventDefault()
                  startEdit(session)
                }}
              >
                <InlineText text={title} className="rail-title" max={80} />
              </span>
              <span className="rail-meta">
                {session.pinnedAt !== undefined && (
                  <Icon name="pin" size="sm" className="rail-pin" />
                )}
                <RailDate at={session.updatedAt} />
                {generating.has(session.id) && <Spinner label="正在生成" />}
              </span>
            </button>
          )}
          <button
            className="rail-del rail-more"
            aria-label="更多"
            aria-haspopup="menu"
            aria-expanded={open}
            data-name="更多"
            onClick={(event) => {
              if (open) {
                setMenuFor(null)
                return
              }
              menuTrigger.current = event.currentTarget
              const rect = event.currentTarget.getBoundingClientRect()
              openMenu(session.id, { x: rect.right, y: rect.bottom + 4, alignRight: true })
            }}
          >
            <Icon name="more" size="sm" />
          </button>
          {open && menuFor && (
            <RowMenu
              pinned={session.pinnedAt !== undefined}
              anchor={menuFor.anchor}
              trigger={menuTrigger}
              onRename={() => startEdit(session)}
              onPin={() => {
                setMenuFor(null)
                void setPinned(session.id, session.pinnedAt === undefined)
              }}
              onDelete={() => {
                setMenuFor(null)
                void deleteChat(session)
              }}
              onClose={() => setMenuFor(null)}
            />
          )}
        </div>
      </Row>
    )
  }

  const toggleProject = (project: Project) =>
    setFoldedProjects((previous) =>
      previous.includes(project.id)
        ? previous.filter((id) => id !== project.id)
        : [...previous, project.id]
    )

  /**
   * A project's files belong to its conversations: only the current project's
   * name opens the file browser. Every other name — and the folder glyph in
   * it — is the group's disclosure, exactly like the chevron, not a browser
   * door. A plain conversation therefore browses none of them.
   *
   * The row is the popover's trigger, so it toggles: pressing it while its
   * popover is open closes it. The store opens on every call, so the toggle is
   * decided here, from the state the row is rendered with.
   */
  const activateProject = (project: Project) => {
    if (browserProject === project.id) closeBrowser()
    else openBrowser(project.id)
  }

  const toggleChats = () => {
    const next = !chatsOpen
    setChatsOpen(next)
    localStorage.setItem(CHATS_KEY, next ? 'open' : 'closed')
  }

  // Starting a conversation should reveal it, even if the list was folded.
  const startChat = () => {
    if (!chatsOpen) {
      setChatsOpen(true)
      localStorage.setItem(CHATS_KEY, 'open')
    }
    void newSession()
  }

  const showProjects = (next: boolean) => {
    setProjectsOpen(next)
    localStorage.setItem(PROJECTS_KEY, next ? 'open' : 'closed')
  }

  // A folder just opened should be seen, even if the section was folded.
  const openFolder = () => {
    showProjects(true)
    void addProject()
  }

  const chatsIn = (project: Project) => rows.filter((session) => session.projectId === project.id)

  /**
   * A project owns its conversations: they are deleted with it. The folder on
   * disk is never touched, so nothing the model or the reader wrote there is lost.
   */
  const remove = async (project: Project) => {
    const count = chatsIn(project).length
    const yes = await askConfirm({
      title: `移除项目「${project.name}」？`,
      detail: `${count ? `其中 ${count} 个对话会一起删除。` : ''}磁盘上的文件夹不会被删除。`
    })
    if (yes) await removeProject(project.id)
  }

  return (
    <aside className={`rail ${mac ? 'rail-mac' : ''}`} inert={folded}>
      <div className="rail-head">
        <span className="rail-mark">旁问</span>
        <div className="rail-acts">
          <button
            className="rail-fold"
            onClick={onFold}
            aria-label="收起对话列表"
            aria-expanded
            data-name="收起对话列表"
          >
            <Icon name="panel" />
          </button>
          <button className="rail-new" onClick={startChat} aria-label="新对话" data-name="新对话">
            <Icon name="plus" />
          </button>
        </div>
      </div>
      <div className="rail-list">
        {loose.length > 0 && (
          <>
            <button
              type="button"
              className="rail-label rail-label-toggle"
              aria-expanded={chatsOpen}
              onClick={toggleChats}
            >
              <Icon name="chat" size="sm" />
              <span className="rail-label-text">对话</span>
              <Icon
                name="chevron"
                size="sm"
                className="rail-chevron"
              />
            </button>
            {/* A group folds by its own height, with the rows still mounted:
                folding a section is not deleting its conversations, and the
                rows must come back to where they were without rebuilding. */}
            <div className={`disclose${chatsOpen ? ' is-open' : ''}`}>
              <div>
                <PresenceList>{loose.map((session) => row(session, false))}</PresenceList>
              </div>
            </div>
          </>
        )}

        <div className="rail-section">
          <button
            type="button"
            className="rail-label rail-label-toggle"
            aria-expanded={projects.length > 0 ? projectsOpen : undefined}
            onClick={() => projects.length > 0 && showProjects(!projectsOpen)}
          >
            <Icon name="folder" size="sm" />
            <span className="rail-label-text">项目</span>
            {projects.length > 0 && <Icon name="chevron" size="sm" className="rail-chevron" />}
          </button>
          <button
            type="button"
            className="rail-section-add"
            onClick={openFolder}
            aria-label="打开文件夹"
            data-name="打开文件夹"
          >
            <Icon name="folder-plus" size="sm" />
          </button>
        </div>
        <div className={`disclose${projectsOpen ? ' is-open' : ''}`}>
          <div>
            <PresenceList>
              {projects.map((project) => {
                const open = !foldedProjects.includes(project.id)
                // A folded group still reports work: its conversations are out of
                // sight, so the row itself carries the mark.
                const working = !open && chatsIn(project).some((meta) => generating.has(meta.id))
                return (
                  // A project is a group with rows inside it; adding or removing
                  // one moves the groups below, so it is laid out like a row.
                  <Row key={project.id} layout className="rail-project">
                    <div className="rail-project-row">
                      {currentProject === project.id ? (
                        <button
                          className="rail-project-open"
                          onClick={() => activateProject(project)}
                          title={project.root}
                          aria-expanded={browserProject === project.id}
                          data-browser-anchor={project.id}
                        >
                          <Icon name="folder" size="sm" />
                          <span className="rail-project-name">{project.name}</span>
                        </button>
                      ) : (
                        <>
                          {/* Not the conversation's project: the folder is a plain
                              glyph, and only the name discloses the group. */}
                          <span className="rail-project-glyph" aria-hidden="true">
                            <Icon name="folder" size="sm" />
                          </span>
                          <button
                            type="button"
                            className="rail-project-toggle"
                            onClick={() => toggleProject(project)}
                            aria-expanded={open}
                          >
                            <span className="rail-project-name">{project.name}</span>
                          </button>
                        </>
                      )}
                      {working && <Spinner label="正在生成" />}
                      <button
                        className="rail-del rail-project-new"
                        aria-label="在这个项目里新开对话"
                        data-name="新对话"
                        onClick={() => void newSession(project.id)}
                      >
                        <Icon name="plus" size="sm" />
                      </button>
                      <button
                        className="rail-del rail-project-del"
                        aria-label={`移除项目「${project.name}」`}
                        data-name="移除项目"
                        onClick={() => void remove(project)}
                      >
                        <Icon name="trash" size="sm" />
                      </button>
                      {/* The current project's name opens its files; another
                          project's name folds the group like this chevron. */}
                      <button
                        type="button"
                        className="rail-chevron-end"
                        aria-expanded={open}
                        aria-label={open ? '收起项目' : '展开项目'}
                        data-name={open ? '收起项目' : '展开项目'}
                        onClick={() => toggleProject(project)}
                      >
                        <Icon name="chevron" size="sm" className="rail-chevron" />
                      </button>
                    </div>
                    <div className={`disclose${open ? ' is-open' : ''}`}>
                      <div>
                        <PresenceList>
                          {chatsIn(project).map((session) => row(session, true))}
                        </PresenceList>
                      </div>
                    </div>
                  </Row>
                )
              })}
            </PresenceList>
          </div>
        </div>

      </div>
      <div className="rail-foot">
        <button className="ghost ghost-icon" onClick={() => setSettingsOpen(true)}>
          <Icon name="settings" size="sm" />
          设置
        </button>
      </div>
    </aside>
  )
}
