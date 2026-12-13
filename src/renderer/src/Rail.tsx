import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { groupRailChats } from '../../shared/railGroups'
import { moveTargets, orderSessionRows } from '../../shared/sessionRows'
import { sessionProjectId } from '../../shared/docRef'
import { visibleSessionIds } from '../../shared/railOrder'
import type { Project, SessionMeta } from '../../shared/types'
import { Icon } from './icons/Icon'
import { InlineText } from './inlineRender'
import { inlinePlain } from './inlineText'
import { askConfirm } from './Confirm'
import { useDismiss } from './dismiss'
import { MOTION, prefersReducedMotion } from './motion'
import { Spinner } from './Spinner'
import { generatingSessionIds } from './streamRuns'
import { useChat } from './store'
import { publishRailOrder } from './railOrder'
import { PresenceList } from './PresenceList'
import { useHeld } from './pop'
import {
  RAIL_DEFAULT,
  RAIL_MIN,
  RAIL_WIDTH_KEY,
  clampRailWidth,
  collapsesRail
} from './railWidth'
import { Row } from './Row'

/** Which day groups are folded; a reader choice, so it survives restarts. */
const DAYS_KEY = 'study-rail-days'
const PROJECTS_KEY = 'study-rail-projects'

/**
 * Where a menu was asked to appear. `below` hangs under a button or a pointer;
 * `side` opens to the right of a parent item, and flips to `left` when the
 * window has no room.
 */
interface MenuAnchor {
  placement: 'below' | 'side'
  x: number
  y: number
  /** `side`: the parent item's left edge, used when flipping. */
  left?: number
  /** `below`: the menu's right edge sits on `x`, instead of its left edge. */
  alignRight?: boolean
}

/**
 * The one trailing slot of a conversation row: 更多, the busy ring and the pin
 * share its fixed box, so showing one never changes the title's width. The
 * mark stays mounted for one fade after it stops being true, which is what
 * makes generation end as a crossfade instead of a pop.
 */
function RailSlot({
  generating,
  pinned,
  open,
  onMore
}: {
  generating: boolean
  pinned: boolean
  open: boolean
  onMore: (event: ReactMouseEvent<HTMLButtonElement>) => void
}) {
  const hold = MOTION.instant * 1000
  const spinner = useHeld(generating ? true : null, hold)
  const pin = useHeld(pinned ? true : null, hold)
  return (
    <span className="rail-slot">
      <span className="rail-slot-mark">
        {spinner && (
          <span className={`rail-slot-item${generating ? ' is-on' : ''}`}>
            <Spinner label={generating ? '正在生成' : undefined} />
          </span>
        )}
        {pin && (
          <span
            className={`rail-slot-item${pinned && !generating ? ' is-on' : ''}`}
            aria-hidden="true"
          >
            <Icon name="pin" size="sm" className="rail-pin" />
          </span>
        )}
      </span>
      <button
        className="rail-del rail-more rail-slot-more"
        aria-label="更多"
        aria-haspopup="menu"
        aria-expanded={open}
        data-name="更多"
        onClick={onMore}
      >
        <Icon name="more" size="sm" />
      </button>
    </span>
  )
}

/**
 * The app's menu surface: a `role="menu"` of menuitem buttons on the popover
 * paper, with ↑↓ walking and the shared dismissal contract. Portalled because
 * the rail's list scrolls and would otherwise clip it. Row menus and their
 * submenus are both this component; only the items differ.
 */
function MenuPanel({
  label,
  anchor,
  trigger,
  panelRef,
  exemptPress,
  registry = true,
  escape = 'always',
  onClose,
  onKeyDown,
  children
}: {
  label: string
  anchor: MenuAnchor
  trigger: { current: HTMLElement | null }
  panelRef?: { current: HTMLDivElement | null }
  /** A press that belongs to another panel of the same menu (its submenu). */
  exemptPress?: (target: Node) => boolean
  /** A submenu shares its parent's claim instead of taking one of its own. */
  registry?: boolean
  escape?: 'always' | 'inside' | 'off'
  onClose: () => void
  onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void
  children: ReactNode
}) {
  const own = useRef<HTMLDivElement>(null)
  const panel = panelRef ?? own
  useDismiss({
    open: true,
    setOpen: (open) => !open && onClose(),
    trigger,
    panel,
    registry,
    escape,
    ...(exemptPress ? { exemptPress } : {})
  })

  // Measure after the panel exists, then keep it inside the window: a row near
  // the bottom would otherwise open its menu off screen. A side menu flips to
  // the parent's left when the right edge would overflow. The first focus is
  // the first item, so the keyboard lands where the menu starts.
  useLayoutEffect(() => {
    const node = panel.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const margin = 8
    const gap = 4
    let left: number
    let top = anchor.y
    if (anchor.placement === 'side') {
      left = anchor.x + gap
      if (left + rect.width > window.innerWidth - margin) {
        left = (anchor.left ?? anchor.x) - rect.width - gap
      }
    } else {
      left = anchor.alignRight ? anchor.x - rect.width : anchor.x
    }
    node.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - rect.width - margin))}px`
    node.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - rect.height - margin))}px`
    node
      .querySelector<HTMLElement>(':scope > [role="menuitem"]:not(:disabled)')
      ?.focus({ preventScroll: true })
  }, [anchor])

  return createPortal(
    <div
      ref={panel}
      className="rail-menu"
      role="menu"
      aria-label={label}
      style={{ left: anchor.x, top: anchor.y }}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (event.defaultPrevented) return
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        const items = [
          ...(panel.current?.querySelectorAll<HTMLElement>(':scope > [role="menuitem"]') ?? [])
        ].filter((item) => !(item as HTMLButtonElement).disabled)
        const at = items.indexOf(document.activeElement as HTMLElement)
        const next = items[at + (event.key === 'ArrowDown' ? 1 : -1)]
        if (!next) return
        event.preventDefault()
        next.focus()
      }}
    >
      {children}
    </div>,
    document.body
  )
}

/**
 * A conversation row's menu: pin, rename, move, delete. It is the branch tree's
 * shape and the app's popover surface; 移到项目 is the same component anchored
 * to its own item, the way a macOS submenu opens to the side.
 */
function RowMenu({
  pinned,
  projects,
  projectId,
  moving,
  anchor,
  trigger,
  onRename,
  onPin,
  onMove,
  onExport,
  onDelete,
  onClose
}: {
  pinned: boolean
  projects: readonly Project[]
  projectId?: string
  /** A turn is running: moving would change the scope under it. */
  moving: boolean
  anchor: MenuAnchor
  trigger: { current: HTMLElement | null }
  onRename: () => void
  onPin: () => void
  onMove: (projectId: string | null) => void
  onExport: () => void
  onDelete: () => void
  onClose: () => void
}) {
  const moveItem = useRef<HTMLButtonElement>(null)
  const submenuPanel = useRef<HTMLDivElement>(null)
  const hoverTimer = useRef<number | null>(null)
  const [submenu, setSubmenu] = useState<MenuAnchor | null>(null)
  const targets = moveTargets(projects, projectId)

  const clearHover = () => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current)
    hoverTimer.current = null
  }
  useEffect(() => clearHover, [])

  const openSubmenu = () => {
    if (moving) return
    const rect = moveItem.current?.getBoundingClientRect()
    if (!rect) return
    setSubmenu({ placement: 'side', x: rect.right, y: rect.top, left: rect.left })
  }
  const closeSubmenu = () => {
    clearHover()
    setSubmenu(null)
  }

  return (
    <>
      <MenuPanel
        label="对话操作"
        anchor={anchor}
        trigger={trigger}
        onClose={onClose}
        escape={submenu ? 'off' : 'always'}
        exemptPress={(target) => Boolean(submenuPanel.current?.contains(target))}
      >
        <button type="button" role="menuitem" className="rail-menu-item" onClick={onPin}>
          {pinned ? '取消置顶' : '置顶'}
        </button>
        <button type="button" role="menuitem" className="rail-menu-item" onClick={onRename}>
          重命名
        </button>
        {targets.length > 0 && (
          <button
            ref={moveItem}
            type="button"
            role="menuitem"
            className="rail-menu-item rail-menu-parent"
            aria-haspopup="menu"
            aria-expanded={Boolean(submenu)}
            aria-disabled={moving}
            disabled={moving}
            onPointerEnter={() => {
              if (moving) return
              // A pointer resting on the item opens the submenu, but not so
              // fast that passing over it on the way to 删除 opens it.
              clearHover()
              hoverTimer.current = window.setTimeout(openSubmenu, 180)
            }}
            onPointerLeave={clearHover}
            onClick={() => {
              clearHover()
              if (moving) return
              if (submenu) closeSubmenu()
              else openSubmenu()
            }}
            onKeyDown={(event) => {
              if (moving) return
              if (event.key !== 'ArrowRight' && event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              event.stopPropagation()
              openSubmenu()
            }}
          >
            <span className="rail-menu-text">移到项目</span>
            <Icon name="chevron-right" size="sm" className="rail-menu-caret" />
          </button>
        )}
        <button type="button" role="menuitem" className="rail-menu-item" onClick={onExport}>
          导出为 Markdown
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
      </MenuPanel>
      {submenu && (
        <MenuPanel
          label="移到项目"
          anchor={submenu}
          trigger={moveItem}
          panelRef={submenuPanel}
          registry={false}
          onClose={closeSubmenu}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft') return
            event.preventDefault()
            event.stopPropagation()
            closeSubmenu()
            moveItem.current?.focus()
          }}
        >
          {targets.map((target, index) => (
            <Fragment key={target.kind === 'out' ? 'out' : target.id}>
              {target.kind === 'out' && index > 0 && (
                <div className="rail-menu-sep" role="separator" />
              )}
              <button
                type="button"
                role="menuitem"
                className="rail-menu-item"
                onClick={() => {
                  closeSubmenu()
                  onMove(target.kind === 'out' ? null : target.id)
                }}
              >
                <span className="rail-menu-text">
                  {target.kind === 'out' ? '移出项目' : target.name}
                </span>
              </button>
            </Fragment>
          ))}
        </MenuPanel>
      )}
    </>
  )
}

/** A project group's menu: its own instructions, and forgetting the folder. */
function ProjectMenu({
  anchor,
  trigger,
  onInstructions,
  onRemove,
  onClose
}: {
  anchor: MenuAnchor
  trigger: { current: HTMLElement | null }
  onInstructions: () => void
  onRemove: () => void
  onClose: () => void
}) {
  return (
    <MenuPanel
      label="项目操作"
      anchor={anchor}
      trigger={trigger}
      onClose={onClose}
    >
      <button type="button" role="menuitem" className="rail-menu-item" onClick={onInstructions}>
        项目指令
      </button>
      <div className="rail-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="rail-menu-item is-danger"
        onClick={onRemove}
      >
        移除项目…
      </button>
    </MenuPanel>
  )
}

export function Rail({ onFold, folded }: { onFold: () => void; folded: boolean }) {
  const sessions = useChat((s) => s.sessions)
  const manuscripts = useChat((s) => s.manuscripts)
  const showManuscripts = useChat((s) => s.showManuscripts)
  const viewKind = useChat((s) => s.view.kind)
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
  const setRailWidth = useChat((s) => s.setRailWidth)
  const openSearch = useChat((s) => s.openSearch)
  const removeSession = useChat((s) => s.removeSession)
  const renameSession = useChat((s) => s.renameSession)
  const setPinned = useChat((s) => s.setPinned)
  const moveSession = useChat((s) => s.moveSession)
  const addProject = useChat((s) => s.addProject)
  const removeProject = useChat((s) => s.removeProject)
  const openProjectInstructions = useChat((s) => s.openProjectInstructions)
  const notify = useChat((s) => s.notify)
  const notifyError = useChat((s) => s.notifyError)
  const setSettingsOpen = useChat((s) => s.setSettingsOpen)
  const [menuFor, setMenuFor] = useState<{ id: string; anchor: MenuAnchor } | null>(null)
  const [projectMenuFor, setProjectMenuFor] = useState<{
    id: string
    anchor: MenuAnchor
  } | null>(null)
  // The menu gives Escape back to the control that opened it, exactly like the
  // branch tree; a right-click returns to the row's open button.
  const menuTrigger = useRef<HTMLElement | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const editRef = useRef<HTMLInputElement>(null)
  // Escape unmounts the field, which may also blur it: the blur must not commit.
  const cancelled = useRef(false)
  // The rail's edge drag: the width follows the pointer, but only the release
  // writes it down, and a release left of the collapse line folds instead.
  const draggingRail = useRef(false)
  const widthBeforeDrag = useRef(0)
  const [restoringWidth, setRestoringWidth] = useState(false)
  const mac = window.api.platform === 'darwin'
  const [foldedProjects, setFoldedProjects] = useState<string[]>([])
  const [foldedDays, setFoldedDays] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(DAYS_KEY) ?? '[]')
      return Array.isArray(parsed) ? parsed.filter((key) => typeof key === 'string') : []
    } catch {
      return []
    }
  })
  const [projectsOpen, setProjectsOpen] = useState(
    () => localStorage.getItem(PROJECTS_KEY) !== 'closed'
  )

  /** The width the right column currently takes; 0 when it is closed. */
  const rightPaneWidth = () =>
    document.querySelector('.margin')?.getBoundingClientRect().width ?? 0

  const finishRailDrag = (pointerX?: number) => {
    if (!draggingRail.current) return
    draggingRail.current = false
    document.body.classList.remove('rail-dragging')
    // Releasing past the edge is a fold, not a 199px rail. The width goes back
    // to what the reader had before the drag, so unfolding restores it.
    if (pointerX !== undefined && collapsesRail(pointerX)) {
      setRailWidth(widthBeforeDrag.current)
      useChat.getState().setRailOpen(false)
    }
    try {
      localStorage.setItem(RAIL_WIDTH_KEY, String(useChat.getState().railWidth))
    } catch {
      // The drag still works; only the memory is lost.
    }
  }

  // A window that loses focus mid-drag must not leave the body in drag state.
  useEffect(() => {
    const stop = () => finishRailDrag()
    window.addEventListener('blur', stop)
    return () => window.removeEventListener('blur', stop)
    // finishRailDrag only reads refs and the store, both stable for this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The window can take room away after the width was chosen: re-clamp to the
  // same rule the drag uses, so a stored 400 cannot squeeze a smaller window.
  useEffect(() => {
    const fit = () =>
      setRailWidth(
        clampRailWidth(useChat.getState().railWidth, window.innerWidth, rightPaneWidth())
      )
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [setRailWidth])

  // The restore transition is temporary: after it has run (or failed to, when
  // the width was already the default), the class comes off.
  useEffect(() => {
    if (!restoringWidth) return
    const timer = window.setTimeout(() => setRestoringWidth(false), MOTION.layout * 1000 + 200)
    return () => window.clearTimeout(timer)
  }, [restoringWidth])

  const restoreRailWidth = () => {
    if (prefersReducedMotion()) {
      setRailWidth(RAIL_DEFAULT)
    } else {
      // The class has to be in the previous style first, or the browser sees a
      // property change and a new transition list in the same frame and skips
      // the transition. One frame later is invisible to the reader.
      setRestoringWidth(true)
      window.requestAnimationFrame(() => setRailWidth(RAIL_DEFAULT))
    }
    try {
      localStorage.setItem(RAIL_WIDTH_KEY, String(RAIL_DEFAULT))
    } catch {
      // As above: the width is already home until this window closes.
    }
  }

  // A chat whose project is gone is still readable; it falls back to the top list.
  // A manuscript's conversation belongs to it, not to the rail.
  const listed = useMemo(() => sessions.filter((session) => !session.manuscript), [sessions])

  // ⌥⌘↑/↓ move through exactly the rows this render draws. Publishing the
  // flattened order keeps the fold state in one place instead of making the
  // shortcut re-derive which groups are shut.
  const visibleOrder = useMemo(
    () =>
      visibleSessionIds({
        sessions: listed,
        projects,
        fold: { projects: projectsOpen, groups: foldedProjects, days: foldedDays }
      }),
    [listed, projects, projectsOpen, foldedProjects, foldedDays]
  )
  useEffect(() => publishRailOrder(visibleOrder), [visibleOrder])

  /**
   * Deleting is immediate; the notice's 撤销 is the safety net. The row leaves
   * with its own collapse, and deleting the open conversation opens the next one
   * the rail would have picked.
   */
  const deleteChat = async (session: SessionMeta) => {
    await removeSession(session.id)
  }

  const exportMarkdown = async (session: SessionMeta) => {
    setMenuFor(null)
    try {
      const result = await window.api.exportSessionMarkdown(session.id)
      if (result.canceled) return
      notify('已导出 Markdown')
    } catch (error) {
      notifyError(error, { what: '导出 Markdown' })
    }
  }

  const ordered = useMemo(() => orderSessionRows(listed), [listed])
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
  // Pinned rows first, then the reader's own days. `now` is read per render:
  // crossing midnight relabels the list without waiting for a write.
  const chatGroups = groupRailChats(loose)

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
          className={`rail-item ${nested ? 'rail-item-nested' : ''} ${currentId === session.id ? 'is-active' : ''} ${open ? 'is-menu' : ''}`}
          data-session-id={session.id}
          onContextMenu={(event) => {
            event.preventDefault()
            menuTrigger.current = event.currentTarget.querySelector<HTMLElement>('.rail-open')
            openMenu(session.id, {
              placement: 'below',
              x: event.clientX,
              y: event.clientY,
              alignRight: false
            })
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
            </button>
          )}
          <RailSlot
            generating={generating.has(session.id)}
            pinned={session.pinnedAt !== undefined}
            open={open}
            onMore={(event) => {
              if (open) {
                setMenuFor(null)
                return
              }
              menuTrigger.current = event.currentTarget
              const rect = event.currentTarget.getBoundingClientRect()
              openMenu(session.id, {
                placement: 'below',
                x: rect.right,
                y: rect.bottom + 4,
                alignRight: true
              })
            }}
          />
          {open && menuFor && (
            <RowMenu
              pinned={session.pinnedAt !== undefined}
              // A legacy document session's tool root follows its file, not
              // projectId, so moving it would not move its scope: no submenu.
              projects={session.doc ? [] : projects}
              projectId={session.projectId}
              moving={generating.has(session.id)}
              anchor={menuFor.anchor}
              trigger={menuTrigger}
              onRename={() => startEdit(session)}
              onPin={() => {
                setMenuFor(null)
                void setPinned(session.id, session.pinnedAt === undefined)
              }}
              onMove={(projectId) => {
                setMenuFor(null)
                // The reader must see where the row went, even if that group
                // was folded.
                if (projectId !== null) {
                  setFoldedProjects((previous) => previous.filter((id) => id !== projectId))
                }
                void moveSession(session.id, projectId)
              }}
              onExport={() => void exportMarkdown(session)}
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

  // A group folds by its own height; the choice survives a restart.
  const toggleDay = (key: string) => {
    setFoldedDays((previous) => {
      const next = previous.includes(key)
        ? previous.filter((item) => item !== key)
        : [...previous, key]
      try {
        localStorage.setItem(DAYS_KEY, JSON.stringify(next))
      } catch {
        // Storage refused; the fold still works until this window closes.
      }
      return next
    })
  }

  // Starting a conversation should reveal it, even if today was folded.
  const startChat = () => {
    setFoldedDays((previous) => {
      if (!previous.includes('today')) return previous
      const next = previous.filter((key) => key !== 'today')
      try {
        localStorage.setItem(DAYS_KEY, JSON.stringify(next))
      } catch {
        // As above.
      }
      return next
    })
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
    <aside
      className={`rail ${mac ? 'rail-mac' : ''}${restoringWidth ? ' is-restoring-width' : ''}`}
      inert={folded}
    >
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
          <button
            className="rail-search"
            onClick={openSearch}
            aria-label="搜索对话"
            data-name="搜索对话"
          >
            <Icon name="search" />
          </button>
          <button className="rail-new" onClick={startChat} aria-label="新对话" data-name="新对话">
            <Icon name="plus" />
          </button>
        </div>
      </div>
      <nav className="rail-nav" aria-label="入口">
        <button
          type="button"
          className={`rail-entry${viewKind === 'manuscripts' || viewKind === 'manuscript' ? ' is-here' : ''}`}
          data-landmark="rail-entry"
          aria-label="文稿"
          aria-current={viewKind === 'manuscripts' || viewKind === 'manuscript' ? 'page' : undefined}
          onClick={showManuscripts}
        >
          <Icon name="book" size="sm" />
          <span className="rail-entry-label">文稿</span>
          {manuscripts.length > 0 && (
            <span className="rail-entry-count">{manuscripts.length}</span>
          )}
        </button>
      </nav>
      <div className="rail-list">
        <div className="rail-section">
          <button
            type="button"
            className="rail-label rail-label-toggle"
            aria-expanded={projects.length > 0 ? projectsOpen : undefined}
            onClick={() => projects.length > 0 && showProjects(!projectsOpen)}
          >
            <Icon name="folder" size="sm" />
            <span className="rail-label-text">项目</span>
            {projects.length > 0 && (
              <Icon name="chevron" size="sm" className="rail-chevron rail-label-chevron" />
            )}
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
                    <div
                      className={`rail-project-row${projectMenuFor?.id === project.id ? ' is-menu' : ''}`}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        menuTrigger.current =
                          event.currentTarget.querySelector<HTMLElement>('.rail-more')
                        setProjectMenuFor({
                          id: project.id,
                          anchor: {
                            placement: 'below',
                            x: event.clientX,
                            y: event.clientY,
                            alignRight: false
                          }
                        })
                      }}
                    >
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
                      {/* The same fixed slot as a conversation row: the
                          spinner, + and 更多 share it, so neither a folded
                          group's busy mark nor the hover actions can push the
                          project name. */}
                      <span className="rail-project-slot">
                        <span className="rail-project-mark">
                          {working && <Spinner label="正在生成" />}
                        </span>
                        <span className="rail-project-actions">
                          <button
                            className="rail-del rail-project-new"
                            aria-label="在这个项目里新开对话"
                            data-name="新对话"
                            onClick={() => void newSession(project.id)}
                          >
                            <Icon name="plus" size="sm" />
                          </button>
                          <button
                            className="rail-del rail-more"
                            aria-label="更多"
                            aria-haspopup="menu"
                            aria-expanded={projectMenuFor?.id === project.id}
                            data-name="更多"
                            onClick={(event) => {
                              if (projectMenuFor?.id === project.id) {
                                setProjectMenuFor(null)
                                return
                              }
                              menuTrigger.current = event.currentTarget
                              const rect = event.currentTarget.getBoundingClientRect()
                              setProjectMenuFor({
                                id: project.id,
                                anchor: {
                                  placement: 'below',
                                  x: rect.right,
                                  y: rect.bottom + 4,
                                  alignRight: true
                                }
                              })
                            }}
                          >
                            <Icon name="more" size="sm" />
                          </button>
                        </span>
                      </span>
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
                      {projectMenuFor?.id === project.id && (
                        <ProjectMenu
                          anchor={projectMenuFor.anchor}
                          trigger={menuTrigger}
                          onInstructions={() => {
                            setProjectMenuFor(null)
                            openProjectInstructions(project.id)
                          }}
                          onRemove={() => {
                            setProjectMenuFor(null)
                            void remove(project)
                          }}
                          onClose={() => setProjectMenuFor(null)}
                        />
                      )}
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

        {/* One list for every loose row, headings included: pinning a row
            moves it between two groups, and only a row that stays in the same
            list keeps its instance — which is what lets it glide to its new
            place instead of jumping. */}
        {chatGroups.length > 0 && (
          <PresenceList>
            {chatGroups.flatMap((group) => {
              const isOpen = !foldedDays.includes(group.key)
              const heading = (
                <div className="rail-section rail-group" key={`group-${group.key}`}>
                  <button
                    type="button"
                    className="rail-label rail-label-toggle"
                    aria-expanded={isOpen}
                    onClick={() => toggleDay(group.key)}
                  >
                    <span className="rail-label-text">{group.label}</span>
                    <Icon name="chevron" size="sm" className="rail-chevron rail-label-chevron" />
                  </button>
                </div>
              )
              // The rows of every group are siblings in one flat array: pinning
              // moves a row to another group, and a keyed sibling keeps its
              // instance, so `layout` can glide it instead of remounting it.
              return isOpen ? [heading, ...group.rows.map((session) => row(session, false))] : [heading]
            })}
          </PresenceList>
        )}
      </div>
      <div className="rail-foot">
        <button className="ghost ghost-icon" onClick={() => setSettingsOpen(true)}>
          <Icon name="settings" size="sm" />
          设置
        </button>
      </div>
      <div
        className="rail-grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整左栏宽度"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          draggingRail.current = true
          widthBeforeDrag.current = useChat.getState().railWidth
          document.body.classList.add('rail-dragging')
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (!draggingRail.current) return
          // Past the edge the rail stays at its minimum; only the release
          // decides whether this was a fold.
          const width = collapsesRail(event.clientX)
            ? RAIL_MIN
            : clampRailWidth(event.clientX, window.innerWidth, rightPaneWidth())
          setRailWidth(width)
        }}
        onPointerUp={(event) => {
          finishRailDrag(event.clientX)
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={() => finishRailDrag()}
        onDoubleClick={restoreRailWidth}
      />
    </aside>
  )
}
