import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useShallow } from 'zustand/shallow'
import { docKey, docLabel, normalizeDocPath, sessionProjectId } from '../../shared/docRef'
import type { MessageNode, Thread } from '../../shared/types'
import { resolveAnchor } from './anchor'
import { BranchBar } from './BranchBar'
import { Conversation } from './Conversation'
import { useDismiss } from './dismiss'
import { Icon } from './icons/Icon'
import { DragStrip } from './DragStrip'
import { InlineText } from './inlineRender'
import { inlinePlain } from './inlineText'
import { MarkdownView } from './Markdown'
import { Presence } from './Presence'
import { Row } from './Row'
import { PresenceList } from './PresenceList'
import { rightPane } from './rightPane'
import { askConfirm } from './Confirm'
import { Spinner } from './Spinner'
import { activeRunForThread } from './streamRuns'
import {
  inheritedNodes,
  isBlankBranch,
  rootThreadLabel,
  threadChain,
  threadLabel,
  threadOutline,
  threadSubtree
} from './session'
import { COLUMN_MIN, MIN_SHEET_PX, SHEET_SIDE_PX } from './writing/pageLayout'
import { useChat } from './store'
import { useRailShown } from './railShown'

const MIN = 330
const MAX = 800
/**
 * What the window must still hold beside the rail: a document keeps its reading
 * page (the sheet has its own padding on top), a conversation its own column.
 * The rail's width is measured on top of this, so the middle column keeps its
 * share whether the rail is there or folded. With a document open the right
 * column gives way first, so the middle column is never squeezed to nothing.
 */
const FILE_RESERVE = 700
const CONVERSATION_RESERVE = 350
/**
 * What a manuscript needs beside the rail: the sheet's own floor plus the room
 * the pane keeps around it (`MIN_SHEET_PX`, `SHEET_SIDE_PX` — 400 + 2×82).
 *
 * A page squeezed below this is not a page, so the right column gives way first
 * — down to `COLUMN_MIN`, which is narrower than a conversation's floor. At
 * 900 px the rail plus this reserve plus that floor do not fit, which is why
 * the rail folds on a manuscript there (`railShown.ts`); with it folded the
 * column keeps the sheet and the column's own floor at once.
 */
const PAGE_RESERVE = MIN_SHEET_PX + 2 * SHEET_SIDE_PX

/** The rail's share of the row right now; a folded rail is not in the row. */
function railWidth(open: boolean): number {
  if (!open) return 0
  return document.querySelector('.rail')?.getBoundingClientRect().width ?? 0
}

/** Stable empties, so a closed margin never hands React a new array. */
const NO_THREADS: Thread[] = []
const NO_LABELS: string[] = []
const NO_NODES: MessageNode[] = []

/** Inherited text is shown as prose, so strip markup that would read as noise. */
function excerpt(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' [公式] ')
    // Models often write \[...\] and \(...\) instead of $...$.
    .replace(/\\\[[\s\S]*?\\\]/g, ' [公式] ')
    .replace(/\\\(([^\n]+?)\\\)/g, '$1')
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\*\*|`/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .slice(0, 220)
}

/**
 * The right column: the conversation the file was opened beside, and the asides
 * the reader has focused over it.
 *
 * What it shows is one pure decision (`rightPane`), so the column, the file
 * header's `对话` and a new aside cannot disagree about which thread is on
 * screen. A focus deepens the stack — the conversation, an aside over it, an
 * aside over that — and `✕` closes one layer at a time.
 */
export function Margin() {
  const view = useChat((s) => s.view)
  const convoOpen = useChat((s) => s.convoOpen)
  const mainThreadId = useChat((s) => s.session?.mainThreadId)
  const projectId = useChat((s) => (s.session ? sessionProjectId(s.session) : undefined))
  const focusId = useChat((s) => s.focusThreadId)
  const known = useChat((s) => Boolean(s.focusThreadId && s.session?.threads[s.focusThreadId]))
  const focus = useChat((s) => s.focus)
  const marginOpen = useChat((s) => s.marginOpen)
  const railOpen = useRailShown()
  const setMarginOpen = useChat((s) => s.setMarginOpen)
  const setConvoOpen = useChat((s) => s.setConvoOpen)
  const openFile = useChat((s) => s.openFile)
  const openDoc = useChat((s) => s.openDoc)
  const newSession = useChat((s) => s.newSession)
  const sessionId = useChat((s) => s.session?.id)

  // The branch the reader last stood in, so the branch list can mark the row
  // they just came back from. It lives here because the list unmounts while a
  // branch is open; closing the bar or switching conversations forgets it.
  const [lastBranchId, setLastBranchId] = useState<string | null>(null)
  useEffect(() => {
    if (known && focusId && focusId !== mainThreadId) setLastBranchId(focusId)
  }, [known, focusId, mainThreadId])
  useEffect(() => {
    if (!marginOpen) setLastBranchId(null)
  }, [marginOpen])
  useEffect(() => {
    setLastBranchId(null)
  }, [sessionId])

  // A project's file stays while a new conversation starts in that project;
  // the button belongs to the file, so a conversation without one keeps the
  // rail's own new-conversation action instead of a second one here.
  const projectFileOpen =
    view.kind === 'file' && view.doc.kind === 'file' && view.doc.projectId === projectId

  // A focus that outlives its thread is no focus: the column falls back to the
  // layer this view asks for instead of showing a thread that is not there.
  const pane = mainThreadId
    ? rightPane({
        view,
        focusThreadId: known ? focusId : null,
        mainThreadId,
        convoOpen,
        marginOpen
      })
    : null
  const asideId = pane?.layer === 'aside' ? (pane.threadId ?? null) : null

  // The aside is chrome around a live pane, so it selects what it shows instead
  // of the session: a streamed delta makes a new session object every frame.
  // Threads are replaced only when one is added or edited, and the chain, the
  // labels and the inherited prefix all compare shallowly.
  const chain = useChat(
    useShallow((s) => (s.session && asideId ? threadChain(s.session, asideId) : NO_THREADS))
  )
  const labels = useChat(
    useShallow((s) =>
      s.session && asideId
        ? threadChain(s.session, asideId).map((thread) => threadLabel(s.session!, thread))
        : NO_LABELS
    )
  )
  const quote = useChat((s) => (asideId ? s.session?.threads[asideId]?.quote : undefined))
  // Only branches that are part of the conversation are counted: a branch whose
  // input box was opened and never used exists for that box alone.
  const branches = useChat((s) => {
    const session = s.session
    if (!session) return 0
    return Object.values(session.threads).filter((thread) => !isBlankBranch(session, thread)).length - 1
  })
  // The file an aside was opened on, for the row above its quote and the mark
  // that says the passage moved. Only the aside's own anchor counts: a branch
  // inside it points into an answer, not into the file.
  const anchor = useChat((s) => {
    const own = asideId ? s.session?.threads[asideId]?.anchor : undefined
    return own?.kind === 'doc' ? own : undefined
  })
  // Inherited nodes are immutable, so the same prefix keeps the same array and
  // the list built from it is not rebuilt for a delta in a node outside it.
  const inherited = useChat(
    useShallow((s) => (s.session && asideId ? inheritedNodes(s.session, asideId) : NO_NODES))
  )
  // A width remembered from a wider window must not squeeze the main column.
  // The rail is subtracted too: at 900px a 220px rail plus a 350px conversation
  // leaves the right column 330, not the 420 the window alone would allow.
  //
  // The range is a value of its own, not only a limit inside the clamp: the
  // handle is a separator, and a separator has to say what it can be moved to
  // (`aria-valuemin` / `aria-valuemax`). At 900px a manuscript folds the rail,
  // so the room below is measured with the rail the reader actually has — the
  // rail's own width is measured from the DOM, and a folded rail is not in the
  // row.
  const widthRange = useCallback(() => {
    // A manuscript may go below the conversation floor to keep the page.
    const manuscript = view.kind === 'manuscript'
    const reserve = manuscript || view.kind === 'file' ? FILE_RESERVE : CONVERSATION_RESERVE
    let room = window.innerWidth - railWidth(railOpen) - reserve
    // A manuscript first asks for the same slab a file does, so a wide window
    // reads exactly as it did. Only when that is not enough for the column to
    // keep its own floor does the page come first: the column shrinks below
    // `MIN` so the sheet keeps `PAGE_RESERVE` — 400px of paper plus the room
    // the pane keeps on each side of it.
    const floor = manuscript ? COLUMN_MIN : MIN
    if (manuscript && room < floor) {
      room = window.innerWidth - railWidth(railOpen) - PAGE_RESERVE
    }
    return { min: floor, max: Math.max(floor, Math.min(MAX, Math.max(floor, room))) }
  }, [view.kind, railOpen])
  const clampWidth = useCallback(
    (value: number) => {
      const range = widthRange()
      return Math.max(range.min, Math.min(value, range.max))
    },
    [widthRange]
  )
  const [width, setWidth] = useState(() => {
    const stored = Number(localStorage.getItem('marginWidth'))
    return clampWidth(Number.isFinite(stored) && stored > 0 ? stored : 430)
  })
  const [range, setRange] = useState(() => widthRange())
  // A range whose two ends are the same width is a handle with nothing to move
  // in — a conversation at 900 with its column at the floor, say. It still says
  // what it can be moved to (`aria-valuemin` / `aria-valuemax`, equal), but it
  // takes no press: a resize cursor over a column that cannot resize is a
  // promise the window does not keep. The threshold is one pixel because the
  // ends are drawn rounded, and a range of one is already nothing a reader can
  // aim at.
  const noRoom = range.max - range.min <= 1
  const [openInherited, setOpenInherited] = useState(false)
  const [treeOpen, setTreeOpen] = useState(false)
  const dragging = useRef(false)
  const clickable = useRef<HTMLButtonElement | null>(null)
  const treeNode = useRef<HTMLDivElement | null>(null)
  const closeTree = useCallback(() => setTreeOpen(false), [])

  // The branch tree is the same contract as every other popover: its own button
  // toggles it, a press elsewhere closes it, Escape closes it and goes back to
  // the button, and only one transient surface is open at a time. The press on
  // the button is inside, so the button's click is the single toggle — the
  // reason a second click used to leave the list up was a pointerdown handler
  // closing it first and the click reopening it.
  useDismiss({
    open: treeOpen,
    setOpen: closeTree,
    trigger: clickable,
    panel: treeNode
  })

  // The window, the rail and the view can take room away after the width was
  // chosen; the column shrinks with them, up to the window's own limit, never
  // below MIN. `clampWidth` changes when the rail folds, so unfolding it at a
  // narrow window clamps an already-open column on the same pass. The range is
  // written on the same pass: a resize that leaves the width alone still moves
  // the handle's bounds, and an element whose limits are a frame behind its
  // drag is an element that lies.
  useEffect(() => {
    const fit = () => {
      const next = widthRange()
      setWidth((current) => Math.max(next.min, Math.min(current, next.max)))
      setRange(next)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [widthRange])

  useEffect(() => {
    setOpenInherited(false)
    setTreeOpen(false)
  }, [asideId])

  // Where the aside's passage is now, against the file the reader has open: a
  // passage whose text moved out of the file says so beside its line numbers.
  const lost = useMemo(() => {
    if (!anchor || !openDoc?.file || openDoc.status !== 'ready') return false
    if (openDoc.key !== docKey(anchor.doc)) return false
    // PDF and image anchors are resolved by their own views; resolving a
    // locator this module does not know would always say lost.
    if (openDoc.file.kind !== 'text') return false
    return (
      resolveAnchor(anchor.locator, { text: openDoc.file.text, hash: openDoc.file.hash })
        .state === 'lost'
    )
  }, [anchor, openDoc])

  // Reading 220 characters of 300 nodes is not free; it is only paid while the
  // list is open, and only when the inherited prefix itself changed.
  const inheritedRows = useMemo(
    () =>
      openInherited
        ? inherited.map((node) => (
            <li key={node.id} className="inherit-item">
              <span className="inherit-role">{node.role === 'user' ? '我' : 'AI'}</span>
              <p>{excerpt(node.content) || (node.attachments?.length ? '附件' : '')}</p>
            </li>
          ))
        : null,
    [openInherited, inherited]
  )

  const rootLabel = useChat((s) => (s.session ? rootThreadLabel(s.session) : '主对话'))
  // Root first, then each aside's first question; the layer's own row is the
  // current one and is not a link. A closed column still has to render (its
  // departure is animated), so every read below tolerates `pane` being absent.
  const crumbs = !pane
    ? []
    : pane.layer === 'branches'
      ? []
      : pane.layer === 'aside' && pane.threadId !== mainThreadId
        ? chain.map((thread, index) => ({
            id: thread.id,
            label: index === 0 ? rootLabel : labels[index],
            current: index === chain.length - 1
          }))
        : [{ id: pane.threadId ?? mainThreadId ?? '', label: rootLabel, current: true }]

  // A branch read inside the bar can go back to the bar's list; the file's own
  // conversation layer cannot (its list is the rail, not this column).
  const canList = Boolean(pane && pane.layer === 'aside' && marginOpen)
  // ✕ closes the column; ← is the step back to the list. Two different moves,
  // so a reader inside a branch always has one clear way out of each.
  const closePane = () => {
    if (!pane) return
    if (pane.layer === 'conversation') setConvoOpen(false)
    else setMarginOpen(false)
  }

  // A project's file can be opened only from a conversation in that project.
  // An old or hand-edited aside whose anchor is elsewhere still says where it
  // came from, but the line is text, not a door.
  const docTarget =
    anchor && anchor.doc.kind === 'file' && anchor.doc.projectId === projectId ? anchor.doc : null
  const docPath = anchor
    ? anchor.doc.kind === 'file'
      ? normalizeDocPath(anchor.doc.path)
      : docLabel(anchor.doc)
    : ''
  const lines =
    anchor?.locator.kind === 'text'
      ? anchor.locator.lineStart === anchor.locator.lineEnd
        ? `L${anchor.locator.lineStart}`
        : `L${anchor.locator.lineStart}–${anchor.locator.lineEnd}`
      : undefined
  // Where the aside was cut from, read as data: the path, then its lines. The
  // row opens the file, so a reader inside an old aside can go back to the text.
  const docRow = anchor && (
    <>
      <span className="branch-doc-path">{docPath}</span>
      {lines && <span className="branch-doc-lines">{lines}</span>}
      {lost && <span className="branch-doc-lost">原文已改动</span>}
    </>
  )

  // The width handle belongs to whichever layer is showing. Its `aria-value*`
  // are pixels, the unit the column is laid out in: the reader's own width, and
  // the two ends the window and the middle column leave it.
  const grip = (
    <div
      className="margin-grip"
      data-landmark="right-pane-grip"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整右栏宽度"
      aria-valuemin={Math.round(range.min)}
      aria-valuemax={Math.round(range.max)}
      aria-valuenow={Math.round(width)}
      aria-disabled={noRoom ? 'true' : undefined}
      onPointerDown={(event) => {
        if (noRoom) return
        dragging.current = true
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (!dragging.current) return
        setWidth(clampWidth(window.innerWidth - event.clientX))
      }}
      onPointerUp={(event) => {
        // A press that never started a drag — the range was empty, or the press
        // began elsewhere — has no capture to release and no width to keep.
        if (!dragging.current) return
        dragging.current = false
        // Persist once, not on every pointermove.
        localStorage.setItem('marginWidth', String(width))
        event.currentTarget.releasePointerCapture(event.pointerId)
      }}
    />
  )

  return (
    <Presence
      open={Boolean(pane)}
      kind="panel"
      side="right"
      gutter={width}
      as="aside"
      className="margin"
      data-landmark="right-pane"
      style={{ width }}
    >
      {pane && (
        <>
      {grip}

      {treeOpen && (
        <ThreadTree panelRef={treeNode} focusId={asideId} onFocus={focus} onClose={closeTree} />
      )}

      {pane.layer === 'branches' ? (
        <>
          <header className="margin-head" data-landmark="right-head">
            <DragStrip />
            <h2 className="branch-bar-title">分支</h2>
            <button
              type="button"
              className="close"
              onClick={() => setMarginOpen(false)}
              aria-label="关闭分支栏"
              data-name="关闭分支栏"
            >
              <Icon name="close" />
            </button>
          </header>
          <BranchBar threadId={pane.threadId ?? mainThreadId ?? ''} lastBranchId={lastBranchId} />
        </>
      ) : (
      <Conversation
        threadId={pane.threadId ?? mainThreadId ?? ''}
        voice="margin"
        placeholder={pane.layer === 'conversation' ? '问点什么…' : '追问…'}
        head={
          <header className="margin-head" data-landmark="right-head">
            <DragStrip />
            {canList && (
              <button
                type="button"
                className="branch-back"
                onClick={() => focus(null)}
                aria-label="回到分支列表"
                data-name="分支列表"
              >
                <Icon name="arrow-left" size="sm" />
              </button>
            )}
            <nav className="crumbs" aria-label="分支层级">
              {crumbs.map((crumb, index) =>
                crumb.current ? (
                  <span
                    key={crumb.id}
                    className="crumb crumb-here"
                    aria-current="true"
                    title={inlinePlain(crumb.label, 28)}
                  >
                    <InlineText text={crumb.label} max={28} />
                  </span>
                ) : (
                  <span key={crumb.id} className="crumb-wrap">
                    <button
                      type="button"
                      className="crumb"
                      onClick={() => focus(index === 0 ? null : crumb.id)}
                      title={inlinePlain(crumb.label, 28)}
                    >
                      <InlineText text={crumb.label} max={28} />
                    </button>
                    <span className="crumb-sep" aria-hidden="true">
                      ›
                    </span>
                  </span>
                )
              )}
            </nav>
            <button
              ref={clickable}
              type="button"
              className={`tree-btn ${treeOpen ? 'is-open' : ''}`}
              aria-expanded={treeOpen}
              aria-haspopup="menu"
              aria-label="全部分支"
              data-name="分支"
              onClick={() => setTreeOpen(!treeOpen)}
            >
              <Icon name="branch-tree" size="sm" />
              <span className="tree-count">{branches}</span>
            </button>
            {projectFileOpen && (
              <button
                type="button"
                className="margin-new"
                onClick={() => void newSession(projectId)}
                aria-label="在这个项目里新开对话"
                data-name="新对话"
              >
                <Icon name="plus" size="sm" />
              </button>
            )}
            <button
              type="button"
              className="close"
              onClick={closePane}
              aria-label={pane.layer === 'conversation' ? '关闭对话' : '关闭分支栏'}
              data-name={pane.layer === 'conversation' ? '收起对话' : '关闭分支栏'}
            >
              <Icon name="close" />
            </button>
          </header>
        }
        prefix={
          pane.layer === 'aside' ? (
            <>
              {docRow &&
                (docTarget ? (
                  <button
                    type="button"
                    className="branch-doc"
                    onClick={() => void openFile(docTarget)}
                  >
                    {docRow}
                  </button>
                ) : (
                  <div className="branch-doc">{docRow}</div>
                ))}
              {quote && (
                <div className="branch-quote">
                  <MarkdownView content={quote} scope={`quote-${pane.threadId}`} />
                </div>
              )}
              {inherited.length > 0 && (
                <section className={`inherit ${openInherited ? 'inherit-open' : ''}`}>
                  <button
                    type="button"
                    className="inherit-bar"
                    onClick={() => setOpenInherited((open) => !open)}
                    aria-expanded={openInherited}
                  >
                    <Icon name="inherit" size="sm" />
                    <span>继承 {inherited.length} 条</span>
                    <span className="inherit-toggle">{openInherited ? '收起' : '展开'}</span>
                    <Icon name="chevron" size="sm" className="inherit-chevron" />
                  </button>
                  {/* Kept mounted so the bar's own height can close again: the
                      rows are cheap (plain text, no markdown). */}
                  <div className={`disclose${openInherited ? ' is-open' : ''}`}>
                    <div>{openInherited && <ol className="inherit-list disclose-in">{inheritedRows}</ol>}</div>
                  </div>
                </section>
              )}
            </>
          ) : undefined
        }
      />
      )}
        </>
      )}
    </Presence>
  )
}

/**
 * Rows past this depth share the last cell: the indent stops growing there,
 * which is what the old `min(depth, 8)` padding did too.
 */
const MAX_TREE_LEVELS = 8

/**
 * The branch tree: mounted only while open, so its session subscription and its
 * rows cost nothing the rest of the time. Labels come from the first question of
 * each branch, which never changes; a node appended replaces the thread row, so
 * the outline is rebuilt on `threads`, not on every delta.
 */
function ThreadTree({
  panelRef,
  focusId,
  onFocus,
  onClose
}: {
  /** The panel's own box, which the shared dismiss hook reads. */
  panelRef: RefObject<HTMLDivElement | null>
  /** Null on the conversation layer: the root row is where the reader is. */
  focusId: string | null
  onFocus: (threadId: string | null) => void
  onClose: () => void
}) {
  const session = useChat((s) => s.session)
  const runs = useChat((s) => s.runs)
  const removeBranch = useChat((s) => s.removeBranch)
  const notify = useChat((s) => s.notify)
  const [asking, setAsking] = useState<string | null>(null)
  // The list is the conversation's branches: an input box nobody typed in is
  // not one, and the rows keep their tree order without it.
  const outline = useMemo(() => {
    if (!session) return []
    return threadOutline(session).filter((row) => {
      const thread = session.threads[row.id]
      return Boolean(thread) && !isBlankBranch(session, thread)
    })
  }, [session?.threads])

  // Opening the list should put the keyboard where the reader already is.
  useEffect(() => {
    panelRef.current?.querySelector<HTMLElement>('.is-current')?.focus()
  }, [panelRef])

  /**
   * Deleting a branch is a row action like deleting a conversation, so it asks
   * the same question — and says how many branches go with it, because a parent
   * takes its children: they were asked inside it.
   */
  const remove = async (threadId: string, label: string) => {
    if (!session) return
    const ids = threadSubtree(session, threadId)
    const below = ids.length - 1
    setAsking(threadId)
    const yes = await askConfirm({
      title: `删除分支「${inlinePlain(label, 28)}」？`,
      detail: below > 0 ? `它的 ${below} 个子分支会一起删除。` : '这条分支的对话会从磁盘上删除。'
    })
    setAsking(null)
    if (!yes) {
      requestAnimationFrame(() => panelRef.current?.querySelector<HTMLElement>('.is-current')?.focus())
      return
    }
    removeBranch(threadId)
    notify('已删除')
  }

  return (
    <div
      className="thread-tree"
      role="menu"
      data-landmark="popover"
      aria-label="全部分支"
      ref={panelRef}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        const rows = [...(panelRef.current?.querySelectorAll('.thread-tree-row') ?? [])]
        const at = rows.indexOf(document.activeElement as Element)
        const next = rows[at + (event.key === 'ArrowDown' ? 1 : -1)]
        if (next) {
          event.preventDefault()
          ;(next as HTMLElement).focus()
        }
      }}
    >
      <PresenceList>
      {outline.map((row) => {
        // With nothing focused the column shows the conversation, which is the
        // tree's root row.
        const current = focusId ? row.id === focusId : row.depth === 0
        const root = row.depth === 0
        // The same mark the rail puts on a working conversation, on the branch
        // it belongs to: a run is its session and its thread, never the column.
        const live = Boolean(session && activeRunForThread(runs, session.id, row.id))
        return (
          <Row key={row.id} className="thread-tree-item">
            <button
              type="button"
              role="menuitem"
              className={`thread-tree-row ${current ? 'is-current' : ''}${root ? ' is-root' : ''}`}
              data-landmark="thread-tree-row"
              aria-current={current ? 'true' : undefined}
              onClick={() => {
                onFocus(root ? null : row.id)
                onClose()
              }}
            >
              {row.depth > 0 && (
                <span className="tree-guides" aria-hidden="true">
                  {row.guides.slice(0, MAX_TREE_LEVELS - 1).map((line, index) => (
                    <span key={index} className={`tree-cell ${line ? 'is-line' : 'is-blank'}`} />
                  ))}
                  <span className={`tree-cell ${row.last ? 'is-end' : 'is-branch'}`} />
                </span>
              )}
              {row.empty && <span className="thread-tree-dot" aria-hidden="true" />}
              <span className="thread-tree-label">
                <InlineText text={row.label} max={28} />
              </span>
              {live && <Spinner label="正在生成" />}
              <span className="thread-tree-count">{row.nodeCount}</span>
            </button>
            {/* The conversation itself is not a branch; every row under it is,
                and each one can go, as a conversation row can. */}
            {!root && (
              <button
                type="button"
                className="thread-tree-del"
                aria-label={`删除分支「${inlinePlain(row.label, 28)}」`}
                data-name="删除分支"
                disabled={asking === row.id}
                onClick={(event) => {
                  event.stopPropagation()
                  void remove(row.id, row.label)
                }}
                // The confirm question takes the keyboard; the row gets it back
                // so the list can still be walked with ↑↓ afterwards.
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.stopPropagation()
                }}
              >
                <Icon name="trash" size="sm" />
              </button>
            )}
          </Row>
        )
      })}
      </PresenceList>
    </div>
  )
}
