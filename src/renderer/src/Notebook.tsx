import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent
} from 'react'
import type { Note, NoteSummary } from '../../shared/types'
import {
  insertQuote,
  isEmptyNote,
  noteFromDraft,
  noteSummary,
  relativeStamp,
  sortSummaries,
  UNTITLED,
  visibleNoteRows,
  type NoteScope
} from '../../shared/notes'
import { describeError } from '../../shared/errors'
import { askConfirm } from './Confirm'
import { useDismiss } from './dismiss'
import { Icon } from './icons/Icon'
import { NoteEditor, type NoteEditorHandle } from './NoteEditor'
import { NoteFormatBar } from './NoteFormatBar'
import { MOTION, PANEL_SHIFT } from './motion'
import { useHeld } from './pop'
import {
  DEFAULT_HIGHLIGHT,
  DEFAULT_INK,
  isHighlightColor,
  isInkColor,
  markAt,
  type MarkColor,
  type MarkKind
} from './noteMarks'
import { forgetLegacyDraft, readLegacyDrafts } from './legacyDrafts'
import {
  clampLauncher,
  clampPanel,
  defaultPanel,
  launcherDragged,
  launcherSpot,
  movePanel,
  PANEL_HEIGHT,
  PANEL_WIDTH,
  panelFromLauncher,
  unfoldOrigin,
  parseLauncherSpot,
  placeLauncher,
  resizePanel,
  sameRect,
  sanitizePanelRect,
  type LauncherPoint,
  type LauncherSize,
  type LauncherSpot,
  type PanelEdge,
  type PanelMetrics,
  type PanelRect
} from './noteGeometry'
import { selectedPassage } from './selection'
import { uid } from './session'
import { notePanelChanged, registerNotePanel, setNoteCount } from './notePanel'
import { registerNoteTarget } from './noteTarget'
import { useChat } from './store'

/** Autosave waits for a pause in typing, not for a save button. */
const SAVE_DELAY = 400
const GEOMETRY_KEY = 'study-note-panel'
const VIEW_KEY = 'study-note-view'
const LAUNCHER_KEY = 'study-note-launcher'
/** The last highlighter and ink colours; portable names, not values. */
const MARK_KEY = 'study-note-mark'
const EDGES: PanelEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight })

const reason = (error: unknown, what: string) => describeError(error, { what }).text

/**
 * Saves and deletes go through one queue: a save still in flight when the
 * reader deletes the note must not land after the delete and bring it back.
 */
let writes: Promise<void> = Promise.resolve()
function enqueueWrite(work: () => Promise<void>): Promise<void> {
  const operation = writes.catch(() => undefined).then(work)
  writes = operation
  return operation
}
const writeNote = (note: Note) => enqueueWrite(() => window.api.saveNote(note))
const dropNote = (id: string) => enqueueWrite(() => window.api.deleteNote(id))

function storedRect(): PanelRect | null {
  try {
    return sanitizePanelRect(JSON.parse(localStorage.getItem(GEOMETRY_KEY) ?? 'null'))
  } catch {
    return null
  }
}

function storedLauncher(): LauncherSpot | null {
  try {
    return parseLauncherSpot(localStorage.getItem(LAUNCHER_KEY))
  } catch {
    return null
  }
}

interface StoredMarks {
  highlight: MarkColor
  ink: MarkColor
}

/** The reader's last colours; a hand-edited value falls back to the default. */
function storedMarks(): StoredMarks {
  try {
    const raw = JSON.parse(localStorage.getItem(MARK_KEY) ?? 'null') as Partial<StoredMarks> | null
    return {
      highlight: isHighlightColor(raw?.highlight) ? raw.highlight : DEFAULT_HIGHLIGHT,
      ink: isInkColor(raw?.ink) ? raw.ink : DEFAULT_INK
    }
  } catch {
    return { highlight: DEFAULT_HIGHLIGHT, ink: DEFAULT_INK }
  }
}

/** The macOS window controls: a free pen must never sit on top of them. */
const launcherGuard = () =>
  document.documentElement.dataset.platform === 'darwin'
    ? { x: 0, y: 0, width: 80, height: 40 }
    : null

interface StoredView {
  scope: NoteScope
  id: string | null
}

function storedView(): StoredView {
  try {
    const raw = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null') as Partial<StoredView> | null
    return {
      scope: raw?.scope === 'all' ? 'all' : 'session',
      id: typeof raw?.id === 'string' && raw.id ? raw.id : null
    }
  } catch {
    return { scope: 'session', id: null }
  }
}

function remember(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage can be unavailable; the panel still works for this run.
  }
}

/** What the panel's first placement is measured against, in viewport pixels. */
function panelMetrics(dock: HTMLElement | null): PanelMetrics | null {
  const page = dock?.closest<HTMLElement>('.page')
  if (!page) return null
  const pageRect = page.getBoundingClientRect()
  const column = page.querySelector<HTMLElement>('.thread-page')?.getBoundingClientRect()
  const frame = page.querySelector<HTMLElement>('.pane-frame')?.getBoundingClientRect()
  const composer = page.querySelector<HTMLElement>('.composer-page')?.getBoundingClientRect()
  return {
    viewport: viewport(),
    pageRight: pageRect.right,
    columnRight: column?.right ?? pageRect.right,
    frameTop: frame?.top ?? pageRect.top,
    composerTop: composer?.top ?? window.innerHeight
  }
}

/**
 * The reader's notebook: a pen at the bottom of the page and the long-lived
 * sheet it unfolds. The sheet never folds itself; it stays where the reader
 * put it until they put it away, and every word is saved while they write.
 */
export function Notebook() {
  const sessionId = useChat((state) => state.session?.id)
  const sessions = useChat((state) => state.sessions)

  const [open, setOpen] = useState(false)
  // The list shows rows, not bodies: a note's text is read when it is opened.
  const [summaries, setSummaries] = useState<NoteSummary[]>([])
  const [draft, setDraft] = useState<Note | null>(null)
  const [hits, setHits] = useState<NoteSummary[] | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Read once: the sheet and the list both remember where the reader was.
  const [restored] = useState(storedView)
  const [scope, setScope] = useState<NoteScope>(restored.scope)
  const [openId, setOpenId] = useState<string | null>(restored.id)
  const [query, setQuery] = useState('')
  const [saveError, setSaveError] = useState<{ id: string; text: string } | null>(null)
  // Autosave says nothing on the page; this only tells the disk search that
  // the note it read before the write has changed.
  const [savedVersion, setSavedVersion] = useState(0)
  const [focusAt, setFocusAt] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [launchDragging, setLaunchDragging] = useState(false)
  // The format bar: where the selection is, and what it already carries.
  const [marks, setMarks] = useState<StoredMarks>(storedMarks)
  const [selectionAt, setSelectionAt] = useState<{
    x: number
    top: number
    bottom: number
    from: number
    to: number
  } | null>(null)
  // The last place the bar was shown at: it is placed from the selection, and
  // the selection is gone by the time the exit plays.
  const formatAt = useHeld(selectionAt, MOTION.popOut * 1000)
  const [markHere, setMarkHere] = useState<{ kind: MarkKind; color: MarkColor } | null>(null)
  const [composerHeight, setComposerHeight] = useState(0)
  // Read once: a remembered pen is free of the composer from the first frame.
  const [savedSpot] = useState(storedLauncher)
  const [free, setFree] = useState<LauncherPoint | null>(null)
  const [rect, setRect] = useState<PanelRect | null>(() => {
    const stored = storedRect()
    return stored ? clampPanel(stored, viewport()) : null
  })

  const summariesRef = useRef<NoteSummary[]>(summaries)
  const draftRef = useRef<Note | null>(null)
  /** Bodies read this run: a queued save always has the note it must write. */
  const bodies = useRef(new Map<string, Note>())
  /** Only the latest row click may open its note; earlier reads are dropped. */
  const opening = useRef(0)
  const searchSeq = useRef(0)
  const rectRef = useRef<PanelRect | null>(rect)
  const panelRef = useRef<HTMLElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const launchRef = useRef<HTMLButtonElement>(null)
  const freeRef = useRef<LauncherPoint | null>(null)
  const spotRef = useRef<LauncherSpot | null>(savedSpot)
  const launchSize = useRef<LauncherSize | null>(null)
  const launchDrag = useRef<{
    pointerId: number
    x: number
    y: number
    point: LauncherPoint
    size: LauncherSize
    moved: boolean
  } | null>(null)
  const draggedClick = useRef(false)
  const editorRef = useRef<NoteEditorHandle | null>(null)
  /** Every note's last caret, so returning from the list lands where it left. */
  const carets = useRef(new Map<string, number>())
  const listRef = useRef<HTMLDivElement>(null)
  /** The list's place, kept while a note is open over it. */
  const listScroll = useRef(0)
  /** Where the caret last was in the body; null before the body was touched. */
  const caretRef = useRef<number | null>(null)
  const timer = useRef<number | null>(null)
  const pendingId = useRef<string | null>(null)
  const flushing = useRef(false)
  /** Ids on their way out: a queued save must not land after their delete. */
  const gone = useRef(new Set<string>())

  const setPanel = useCallback((next: PanelRect) => {
    rectRef.current = next
    setRect(next)
  }, [])

  /**
   * Writes whatever the queue holds, newest first read at write time. A failed
   * save keeps the note pending so the next blur, edit or close tries again.
   */
  const flush = useCallback(async () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    if (flushing.current) return
    flushing.current = true
    try {
      while (pendingId.current) {
        const id = pendingId.current
        pendingId.current = null
        const note = bodies.current.get(id)
        if (!note || gone.current.has(id)) continue
        try {
          await writeNote(note)
          setSaveError((state) => (state?.id === id ? null : state))
          setSavedVersion((version) => version + 1)
        } catch (failure) {
          pendingId.current = id
          setSaveError({ id, text: reason(failure, '保存笔记') })
          break
        }
      }
    } finally {
      flushing.current = false
    }
  }, [])

  const schedule = useCallback(
    (note: Note) => {
      pendingId.current = note.id
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        timer.current = null
        void flush()
      }, SAVE_DELAY)
    },
    [flush]
  )

  const apply = useCallback(
    (id: string, patch: Partial<Pick<Note, 'title' | 'text'>>): Note | null => {
      const existing = bodies.current.get(id)
      if (!existing) return null
      const next: Note = { ...existing, ...patch, updatedAt: Date.now() }
      bodies.current.set(id, next)
      draftRef.current = next
      setDraft(next)
      // The row follows the words as they are typed, without another read.
      const summary = noteSummary(next)
      const list = sortSummaries(
        summariesRef.current.map((row) => (row.id === id ? summary : row))
      )
      summariesRef.current = list
      setSummaries(list)
      setSaveError((state) => (state?.id === id ? null : state))
      schedule(next)
      return next
    },
    [schedule]
  )

  const forget = useCallback((id: string) => {
    summariesRef.current = summariesRef.current.filter((row) => row.id !== id)
    setSummaries(summariesRef.current)
    bodies.current.delete(id)
    if (draftRef.current?.id === id) {
      draftRef.current = null
      setDraft(null)
    }
    if (pendingId.current === id) {
      pendingId.current = null
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        timer.current = null
      }
    }
  }, [])

  /** A note left without a word is not worth a row in the notebook. */
  const discardIfEmpty = useCallback(
    (note: Note | null): boolean => {
      if (!note || !isEmptyNote(note)) return false
      gone.current.add(note.id)
      forget(note.id)
      void dropNote(note.id).catch(() => undefined)
      return true
    },
    [forget]
  )

  const create = useCallback(
    (text = ''): Note => {
      const now = Date.now()
      const note: Note = {
        id: uid(),
        title: '',
        text,
        ...(sessionId ? { sessionId } : {}),
        createdAt: now,
        updatedAt: now
      }
      bodies.current.set(note.id, note)
      draftRef.current = note
      summariesRef.current = sortSummaries([noteSummary(note), ...summariesRef.current])
      setSummaries(summariesRef.current)
      setDraft(note)
      setOpenId(note.id)
      caretRef.current = null
      setSaveError(null)
      // An empty note is not worth a file until it has a word: one left open
      // when the app quits would come back as an 未命名 row for nothing.
      if (note.text.trim()) {
        pendingId.current = note.id
        void flush()
      }
      return note
    },
    [flush, sessionId]
  )

  // The notebook is shared by every conversation, so it is read once per run.
  // Drafts of the first version become notes here: they are the only notes that
  // were never written to disk.
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        for (const draft of readLegacyDrafts()) {
          const note = noteFromDraft(draft.text, draft.sessionId, Date.now(), uid())
          if (!note) {
            forgetLegacyDraft(draft.key)
            continue
          }
          try {
            await writeNote(note)
            forgetLegacyDraft(draft.key)
          } catch {
            // Keep the draft; the next start tries again.
          }
        }
        const list = await window.api.listNotes()
        if (!alive) return
        // A note made while the notebook was still reading (a quote carried in
        // at launch) is not in a list read before it was written; keep it.
        const merged = sortSummaries([
          ...list,
          ...summariesRef.current.filter((row) => !list.some((item) => item.id === row.id))
        ])
        summariesRef.current = merged
        setSummaries(merged)
        setOpenId((id) => (id && merged.some((row) => row.id === id) ? id : null))
        // The sheet remembers the note it was showing: read its body now so
        // unfolding it never waits on the disk.
        if (restored.id && merged.some((row) => row.id === restored.id)) {
          const id = restored.id
          try {
            const stored = await window.api.getNote(id)
            if (!alive || !stored) return
            bodies.current.set(stored.id, stored)
            setDraft((current) => current ?? (stored.id === id ? stored : current))
          } catch {
            // Opening the row reads it again and reports what failed.
          }
        }
      } catch (failure) {
        if (!alive) return
        setOpenId(null)
        setError(reason(failure, '读取笔记'))
      } finally {
        if (alive) setLoaded(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  // Search reads bodies in main, so the list never has to carry them. It runs
  // only for the list view: the editor is not showing results.
  useEffect(() => {
    const needle = query.trim()
    if (!needle || openId) return
    let alive = true
    const seq = ++searchSeq.current
    const timer = window.setTimeout(() => {
      void window.api
        .searchNotes(needle)
        .then((result) => {
          if (alive && seq === searchSeq.current) setHits(result)
        })
        .catch((failure) => {
          if (!alive || seq !== searchSeq.current) return
          setHits([])
          setError(reason(failure, '搜索笔记'))
        })
    }, 120)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
    // `savedVersion` is in the list so a note whose autosave lands after the
    // reader came back finds its way into the results.
  }, [query, openId, summaries, savedVersion])

  // A remembered pen is placed against the window once its real size is
  // known; its edge distance came from the last drop, not from the composer.
  useLayoutEffect(() => {
    const node = launchRef.current
    if (!node) return
    const box = node.getBoundingClientRect()
    const size = { width: box.width, height: box.height }
    launchSize.current = size
    const spot = spotRef.current
    if (!spot) return
    const point = placeLauncher(spot, size, viewport(), launcherGuard())
    freeRef.current = point
    setFree(point)
  }, [])

  // A free pen follows its window edge; a window that shrank clamps it. The
  // stored distance is kept, so growing the window back returns it home.
  useEffect(() => {
    const onResize = () => {
      const spot = spotRef.current
      const node = launchRef.current
      if (!spot || !node) return
      const box = node.getBoundingClientRect()
      const size = { width: box.width, height: box.height }
      launchSize.current = size
      const point = placeLauncher(spot, size, viewport(), launcherGuard())
      const current = freeRef.current
      if (current && current.x === point.x && current.y === point.y) return
      freeRef.current = point
      setFree(point)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // The launcher rides above the composer, which grows with the draft. The
  // middle column is a file sometimes and has no composer then: the pen comes
  // down to the page's own edge instead of keeping a height that was another
  // view's.
  const viewKind = useChat((s) => s.view.kind)
  useLayoutEffect(() => {
    const composer = dockRef.current
      ?.closest<HTMLElement>('.page')
      ?.querySelector<HTMLElement>('.composer-page')
    if (!composer) {
      setComposerHeight(0)
      return
    }
    const measure = () => {
      const height = composer.getBoundingClientRect().height
      setComposerHeight((previous) => (Math.abs(previous - height) < 0.5 ? previous : height))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(composer)
    measure()
    return () => observer.disconnect()
  }, [viewKind])

  // A window that shrank must not strand the panel outside the glass.
  useEffect(() => {
    const onResize = () => {
      const current = rectRef.current
      if (!current) return
      const next = clampPanel(current, viewport())
      if (sameRect(next, current)) return
      setPanel(next)
      remember(GEOMETRY_KEY, next)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [setPanel])

  // Where the reader was when the sheet last folded away.
  useEffect(() => {
    remember(VIEW_KEY, { scope, id: openId })
  }, [scope, openId])

  const fold = () => {
    const note = draftRef.current?.id === openId ? draftRef.current : null
    void flush()
    if (discardIfEmpty(note)) setOpenId(null)
    // Move the caret out before the sheet becomes inert, or focus is left on
    // an element that is being hidden.
    launchRef.current?.focus()
    setOpen(false)
    setQuery('')
    setFocusAt(null)
  }

  /**
   * The sheet unfolds from the pen as it sits now: the side with room on each
   * axis. Only its size is remembered, so a fold and unfold never undoes a
   * resize but also never reopens it in a corner the pen has left.
   */
  const openingRect = (): PanelRect | null => {
    const current = rectRef.current
    const size = current
      ? { width: current.width, height: current.height }
      : { width: PANEL_WIDTH, height: PANEL_HEIGHT }
    const node = launchRef.current
    const box = node?.getBoundingClientRect()
    if (box && box.width > 0 && box.height > 0) {
      return panelFromLauncher({
        launcher: { x: box.left, y: box.top },
        launcherSize: { width: box.width, height: box.height },
        size,
        viewport: viewport(),
        guard: launcherGuard()
      })
    }
    // No laid-out pen to unfold from: fall back to the page's own gutter.
    const metrics = panelMetrics(dockRef.current)
    return metrics ? defaultPanel(metrics) : clampPanel({ x: 40, y: 40, ...size }, viewport())
  }

  const unfold = () => {
    // A passage selected in a reply comes along as a quote: notes are not
    // anchored to text, so the text itself has to be carried in.
    const passage = selectedPassage()
    if (passage) window.getSelection()?.removeAllRanges()

    const current = rectRef.current
    const next = openingRect()
    if (next && (!current || !sameRect(next, current))) {
      setPanel(next)
      remember(GEOMETRY_KEY, next)
    }

    setOpen(true)

    if (passage) {
      const note = draftRef.current?.id === openId ? draftRef.current : null
      if (note) {
        if (editorRef.current) {
          const inserted = editorRef.current.insertQuote(passage)
          if (!inserted) return
          pendingId.current = note.id
          void flush()
          setFocusAt(inserted.caret)
        } else {
          const caret = caretRef.current ?? note.text.length
          const inserted = insertQuote(note.text, passage, caret)
          const next = apply(note.id, { text: inserted.text })
          if (next) {
            pendingId.current = next.id
            void flush()
          }
          setFocusAt(inserted.caret)
        }
      } else {
        // The list is showing: the quote starts a new note in this conversation.
        const inserted = insertQuote('', passage, 0)
        create(inserted.text)
        setFocusAt(inserted.caret)
      }
      return
    }

    requestAnimationFrame(() => panelRef.current?.focus())
  }

  const toggle = () => (open ? fold() : unfold())
  // The keyboard listener is attached once; this keeps it pointing at the
  // render that knows the current view and note.
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle
  const foldRef = useRef(fold)
  foldRef.current = fold
  const unfoldRef = useRef(unfold)
  unfoldRef.current = unfold

  /**
   * The rail's 笔记 entry, as a place: unfold on that page, and leave whatever
   * note was open for its list. A sheet already on screen only switches page —
   * it is not moved, and a second press is the rail's to fold.
   */
  const showPage = (next: NoteScope) => {
    setScope(next)
    const current = draftRef.current?.id === openId ? draftRef.current : null
    if (current) {
      void flush()
      discardIfEmpty(current)
      setOpenId(null)
    }
    setError(null)
    setFocusAt(null)
    if (!open) {
      unfold()
      return
    }
    requestAnimationFrame(() => panelRef.current?.focus())
  }
  // The rail reads this through `notePanel`, registered once below.
  const showPageRef = useRef(showPage)
  showPageRef.current = showPage
  const openRef = useRef(open)
  openRef.current = open
  const scopeRef = useRef(scope)
  scopeRef.current = scope

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'j' || event.repeat || event.isComposing) return
      // A sheet or a question covers the page; a panel moving underneath it
      // would be a surprise on closing.
      if (useChat.getState().settingsOpen || document.querySelector('.scrim-confirm')) return
      event.preventDefault()
      toggleRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The sheet is pinned: an outside press never folds it, so its launcher and
  // Escape are its only two ways away. Escape works only while the keyboard is
  // inside it — a stray key in the page must not fold a note the reader left
  // open — and a question, which is its own surface, answers the key itself.
  useDismiss({
    open,
    setOpen: (next) => {
      if (!next) foldRef.current()
    },
    trigger: launchRef,
    panel: panelRef,
    outside: false,
    registry: false,
    escape: 'inside',
    // The pen moves the sheet around the window; that is not it being dismissed.
    closeOnBlur: false
  })

  // The rail's entry is a toggle, so it has to see the sheet's own changes:
  // unfolded, folded, another page, a note opened from the list.
  useEffect(() => {
    notePanelChanged()
  }, [open, scope, openId])

  // The rail prints how many notes the notebook holds, whatever page it shows.
  useEffect(() => {
    setNoteCount(summaries.length)
  }, [summaries])

  // A reload mid-sentence still leaves the words on disk.
  useEffect(() => () => void flush(), [flush])

  // --- the format bar ------------------------------------------------------

  const rememberMark = useCallback((kind: MarkKind, color: MarkColor) => {
    setMarks((current) => {
      if ((kind === 'highlight' ? current.highlight : current.ink) === color) return current
      const next = { ...current, [kind === 'highlight' ? 'highlight' : 'ink']: color }
      remember(MARK_KEY, next)
      return next
    })
  }, [])

  /**
   * Reads the selection out of the editor: where it ends on screen (the bar
   * hangs off that end, like the 旁问 chip) and whether the words already carry
   * a mark. It runs on every editor selection change, so the bar follows the
   * reader instead of being placed once.
   */
  const readSelection = useCallback(() => {
    const editor = editorRef.current
    const range = editor?.selection()
    if (!editor || !range || range.empty) {
      setSelectionAt(null)
      setMarkHere(null)
      return
    }
    const text = draftRef.current?.text ?? ''
    const hit = markAt(text, range)
    setMarkHere(hit ? { kind: hit.kind, color: hit.color } : null)
    // The end's line box comes from the editor itself; the bar is absolutely
    // placed inside the sheet, so the box is read against the sheet's corner.
    const panel = panelRef.current?.getBoundingClientRect()
    if (!range.box || !panel) {
      setSelectionAt(null)
      return
    }
    setSelectionAt({
      x: range.box.left - panel.left,
      top: range.box.top - panel.top,
      bottom: range.box.bottom - panel.top,
      from: (range.top ?? range.box.top) - panel.top,
      to: (range.bottom ?? range.box.bottom) - panel.top
    })
  }, [])

  // Scrolling moves the words out from under a bar placed against them. The bar
  // follows its selection while the reader is still in the note, and folds once
  // the words have left the sheet — unlike a chip pinned to a bubble, this one
  // has the selection's own line box to re-read, so it does not have to give up
  // on the first scroll event (an edit that scrolls the caret into view is not
  // the reader leaving).
  useEffect(() => {
    if (!selectionAt) return
    const scroller = panelRef.current?.querySelector<HTMLElement>('.note-panel .cm-scroller')
    if (!scroller) return
    const onScroll = () => {
      const box = editorRef.current?.selection()?.box
      const frame = scroller.getBoundingClientRect()
      if (!box) {
        setSelectionAt(null)
        return
      }
      if (box.bottom < frame.top || box.top > frame.bottom) {
        setSelectionAt(null)
        return
      }
      readSelection()
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [selectionAt, readSelection])

  const markSelection = useCallback(
    (kind: MarkKind, color: MarkColor) => {
      editorRef.current?.mark(kind, color)
      readSelection()
    },
    [readSelection]
  )

  /** ⌘⇧H: the highlighter with the last colour, even with the bar folded. */
  const highlightSelection = useCallback(() => {
    markSelection('highlight', marks.highlight)
  }, [markSelection, marks.highlight])

  // The rail's 笔记 entry opens this sheet: it is a floating surface, so only
  // the sheet itself can say whether it is unfolded and what page it shows.
  // The functions read refs, not this render's closures, so the effect does not
  // need to re-register on every keystroke.
  useEffect(() => {
    registerNotePanel({
      open: () => openRef.current,
      scope: () => scopeRef.current,
      show: (next) => showPageRef.current(next),
      fold: () => foldRef.current()
    })
    return () => registerNotePanel(null)
  }, [])

  // noteAppend：worker main — 「存入笔记」 writes from outside this sheet. It
  // lands the reader's pending words first, then adopts the note as the disk
  // now has it; the caret is the editor's own and does not move.
  useEffect(() => {
    registerNoteTarget({
      openId: () => draftRef.current?.id ?? null,
      settle: () => flush(),
      refresh: (note) => {
        bodies.current.set(note.id, note)
        const summary = noteSummary(note)
        // The first excerpt may be the note's own beginning: a note made from
        // outside the sheet is not in a list read before it existed.
        const known = summariesRef.current.some((row) => row.id === note.id)
        const list = sortSummaries(
          known
            ? summariesRef.current.map((row) => (row.id === note.id ? summary : row))
            : [summary, ...summariesRef.current]
        )
        summariesRef.current = list
        setSummaries(list)
        if (draftRef.current?.id === note.id) {
          draftRef.current = note
          setDraft(note)
        }
        setSavedVersion((version) => version + 1)
      }
    })
    return () => registerNoteTarget(null)
  }, [flush])

  const openEditor = async (row: NoteSummary) => {
    if (row.id === openId) return
    const current = draftRef.current
    if (current) {
      void flush()
      discardIfEmpty(current)
    }
    setOpenId(row.id)
    caretRef.current = carets.current.get(row.id) ?? null
    setFocusAt(null)
    setSaveError((state) => (state?.id === row.id ? state : null))
    setError(null)
    // A slow read for a row the reader has already left must not open it.
    const seq = ++opening.current
    try {
      const stored = bodies.current.get(row.id) ?? (await window.api.getNote(row.id))
      if (seq !== opening.current) return
      if (!stored) {
        // The file went away behind the list; drop the row rather than show a
        // note that cannot be written back.
        forget(row.id)
        setOpenId(null)
        setError('这条笔记已不在磁盘上')
        return
      }
      bodies.current.set(stored.id, stored)
      setDraft(stored)
      requestAnimationFrame(() => panelRef.current?.focus())
    } catch (failure) {
      if (seq !== opening.current) return
      setOpenId(null)
      setError(reason(failure, '读取笔记'))
    }
  }

  const backToList = () => {
    const note = draftRef.current?.id === openId ? draftRef.current : null
    void flush()
    discardIfEmpty(note)
    setOpenId(null)
    setError(null)
    setFocusAt(null)
    requestAnimationFrame(() => panelRef.current?.focus())
  }

  const newNote = () => {
    const current = draftRef.current?.id === openId ? draftRef.current : null
    void flush()
    discardIfEmpty(current)
    setError(null)
    create()
    setFocusAt(0)
  }

  const confirmRemove = async (note: Note) => {
    const heading = noteSummary(note).heading
    const yes = await askConfirm({
      title: '删掉这条笔记？',
      ...(heading === UNTITLED ? {} : { detail: heading })
    })
    // The question took the keyboard with it; give it back to the sheet.
    requestAnimationFrame(() => panelRef.current?.focus())
    if (!yes) return
    gone.current.add(note.id)
    void flush()
    try {
      await dropNote(note.id)
      forget(note.id)
      setOpenId(null)
      setSaveError(null)
      requestAnimationFrame(() => panelRef.current?.focus())
    } catch (failure) {
      // The note is still there, so it must be writable again.
      gone.current.delete(note.id)
      setError(reason(failure, '删除笔记'))
    }
  }

  // --- moving and sizing the sheet ----------------------------------------

  const dragStart = useRef<{
    pointerId: number
    x: number
    y: number
    rect: PanelRect
    moved: boolean
  } | null>(null)
  const resizeStart = useRef<{
    pointerId: number
    edge: PanelEdge
    x: number
    y: number
    rect: PanelRect
  } | null>(null)

  /**
   * Where a drag may start: anywhere on the header that is not a control, and —
   * with ⌥ held — anywhere on the sheet, the body included. The second way is
   * for the reader whose title runs the full width of the bar and leaves no
   * blank strip to grab.
   */
  const draggable = (event: ReactPointerEvent<HTMLElement>): boolean => {
    const target = event.target as HTMLElement
    if (target.closest('.note-edge')) return false
    const control = target.closest('button, input, textarea, select, a, iframe, label, summary')
    if (control) return false
    if (event.altKey) return true
    return Boolean(target.closest('.note-head'))
  }

  const beginDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    if (!draggable(event)) return
    const current = rectRef.current
    if (!current) return
    // A header drag must not begin a text selection in the page underneath.
    event.preventDefault()
    dragStart.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      rect: current,
      moved: false
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const dragMove = (event: ReactPointerEvent<HTMLElement>) => {
    const start = dragStart.current
    if (!start || start.pointerId !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    // The same 4px as the pen: a press on the header that ends as a click (or
    // a double click on a control's neighbour) must not move the sheet.
    if (!start.moved) {
      if (!launcherDragged(dx, dy)) return
      start.moved = true
      setDragging(true)
    }
    setPanel(movePanel(start.rect, dx, dy, viewport()))
  }

  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const start = dragStart.current
    if (!start || start.pointerId !== event.pointerId) return
    dragStart.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    if (!start.moved) return
    setDragging(false)
    if (rectRef.current) remember(GEOMETRY_KEY, rectRef.current)
  }

  const beginResize = (edge: PanelEdge) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    const current = rectRef.current
    if (!current) return
    event.preventDefault()
    event.stopPropagation()
    resizeStart.current = {
      pointerId: event.pointerId,
      edge,
      x: event.clientX,
      y: event.clientY,
      rect: current
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }

  const resizeMove = (event: ReactPointerEvent<HTMLElement>) => {
    const start = resizeStart.current
    if (!start || start.pointerId !== event.pointerId) return
    setPanel(
      resizePanel(
        start.rect,
        start.edge,
        event.clientX - start.x,
        event.clientY - start.y,
        viewport()
      )
    )
  }

  const endResize = (event: ReactPointerEvent<HTMLElement>) => {
    const start = resizeStart.current
    if (!start || start.pointerId !== event.pointerId) return
    resizeStart.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    if (rectRef.current) remember(GEOMETRY_KEY, rectRef.current)
  }

  // One set of handlers for the whole sheet: the header is the handle, and ⌥
  // makes the body one too. They live on the section so a drag that starts in
  // either place is captured and finished by the same element.
  const panelHandlers = {
    onPointerDown: beginDrag,
    onPointerMove: dragMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    // A capture lost to a window switch must not leave the sheet in drag mode.
    onLostPointerCapture: endDrag
  }

  // While ⌥ is down the whole sheet answers to the drag cursor, so the reader
  // can see that the page itself is the handle.
  const [altHeld, setAltHeld] = useState(false)
  useEffect(() => {
    if (!open) {
      setAltHeld(false)
      return
    }
    const onKey = (event: KeyboardEvent) => setAltHeld(event.altKey)
    const clear = () => setAltHeld(false)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', clear)
    }
  }, [open])

  // --- moving the pen ------------------------------------------------------

  const beginLaunch = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !event.isPrimary) return
    const box = event.currentTarget.getBoundingClientRect()
    const size = { width: box.width, height: box.height }
    launchSize.current = size
    draggedClick.current = false
    launchDrag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      point: freeRef.current ?? { x: box.left, y: box.top },
      size,
      moved: false
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const moveLaunch = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = launchDrag.current
    if (!start || start.pointerId !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!start.moved) {
      if (!launcherDragged(dx, dy)) return
      start.moved = true
      setLaunchDragging(true)
    }
    const point = clampLauncher(
      { x: start.point.x + dx, y: start.point.y + dy },
      start.size,
      viewport(),
      launcherGuard()
    )
    freeRef.current = point
    setFree(point)
  }

  const endLaunch = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = launchDrag.current
    if (!start || start.pointerId !== event.pointerId) return
    launchDrag.current = null
    setLaunchDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    if (!start.moved) return
    const point = freeRef.current
    if (!point) return
    const spot = launcherSpot(point, start.size, viewport())
    spotRef.current = spot
    // A drag is not a click: the release must not fold the sheet.
    draggedClick.current = true
    remember(LAUNCHER_KEY, spot)
  }

  const launchClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    // Keyboard activation has detail 0 and must always toggle, even right
    // after a drag that produced no pointer click.
    if (event.detail > 0 && draggedClick.current) {
      draggedClick.current = false
      return
    }
    draggedClick.current = false
    toggle()
  }

  const note = draft && draft.id === openId ? draft : null
  const sources = new Map(sessions.map((meta) => [meta.id, meta.title || '未命名的钻研']))
  /**
   * Where the sheet's closed shape sits relative to its open one: the panel
   * variant's own travel, pointed at the pen, and the corner that travel comes
   * out of. A sheet that unfolds up and to the left of the pen leans down and
   * right while shut, so it arrives from the button rather than from the middle
   * of the window.
   *
   * Read from the pen as it stands now: a sheet the reader dragged elsewhere
   * grows out of the corner nearest the pen, which is where it came from.
   */
  const unfoldStyle = (next: PanelRect) => {
    const box = launchRef.current?.getBoundingClientRect()
    const anchor = box
      ? { x: box.left, y: box.top }
      : { x: next.x + next.width, y: next.y + next.height }
    const size = box ? { width: box.width, height: box.height } : { width: 0, height: 0 }
    const toward = unfoldOrigin(next, anchor, size)
    return {
      left: next.x,
      top: next.y,
      width: next.width,
      height: next.height,
      // The closed sheet leans the panel variant's own 12px toward the pen, and
      // grows out of the corner nearest it: written here rather than in CSS so
      // the distance stays the variant's.
      '--note-unfold-x': `${(toward.x === 0 ? -1 : 1) * PANEL_SHIFT}px`,
      '--note-unfold-y': `${(toward.y === 0 ? -1 : 1) * PANEL_SHIFT}px`,
      '--note-origin': `${toward.x}% ${toward.y}%`
    }
  }

  // With a query, the rows come from main's full-text search over the bodies;
  // without one, the list already in memory is enough. Both are filtered to the
  // page shown. An empty list while the first search runs beats showing notes
  // that do not match.
  const searching = query.trim().length > 0
  const rows = visibleNoteRows(searching ? (hits ?? []) : summaries, scope, sessionId)

  // Coming back from a note lands where the reader left the list.
  useLayoutEffect(() => {
    if (!open || note) return
    const list = listRef.current
    if (list && list.scrollTop !== listScroll.current) list.scrollTop = listScroll.current
  }, [open, openId, summaries])

  const listHeader = (
    // The whole bar is the drag handle (`draggable` below: any pixel of the head
    // that is not a control), so the landmark is the bar and not the blank strip
    // a note's own header has: the list head has no strip, and a reader drags the
    // sheet by either one.
    <header className="note-head" data-landmark="note-panel-head">
      <span className="note-mark">笔记</span>
      <div className="note-scope" role="group" aria-label="笔记范围">
        <button
          type="button"
          className={scope === 'session' ? 'is-on' : undefined}
          aria-pressed={scope === 'session'}
          onClick={() => {
            setScope('session')
            setQuery('')
            listScroll.current = 0
            if (listRef.current) listRef.current.scrollTop = 0
          }}
        >
          本对话
        </button>
        <button
          type="button"
          className={scope === 'all' ? 'is-on' : undefined}
          aria-pressed={scope === 'all'}
          onClick={() => {
            setScope('all')
            setQuery('')
            listScroll.current = 0
            if (listRef.current) listRef.current.scrollTop = 0
          }}
        >
          全部
        </button>
      </div>
      <button
        type="button"
        className="note-act"
        aria-label="新建笔记"
        data-name="新建笔记"
        disabled={!loaded}
        onClick={newNote}
      >
        <Icon name="plus" size="sm" />
      </button>
      <button
        type="button"
        className="note-act"
        aria-label="收起笔记"
        data-name="收起笔记"
        onClick={() => fold()}
      >
        <Icon name="chevron" size="sm" />
      </button>
    </header>
  )

  const listView = (
    <>
      {listHeader}
      {error && <p className="note-error">{error}</p>}
      {scope === 'all' && summaries.length > 0 && (
        <div className="note-search">
          <span className="search-field">
            <Icon name="search" size="sm" />
            <input
              value={query}
              placeholder="搜索"
              aria-label="搜索笔记"
              onChange={(event) => {
                setQuery(event.target.value)
                listScroll.current = 0
                if (listRef.current) listRef.current.scrollTop = 0
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || !query) return
                event.preventDefault()
                // Escape clears the search before it folds the notebook.
                event.stopPropagation()
                setQuery('')
              }}
            />
          </span>
        </div>
      )}
      <div
        className="note-list note-swap-in"
        ref={listRef}
        onScroll={(event) => {
          listScroll.current = event.currentTarget.scrollTop
        }}
      >
        {rows.map((item) => {
          const heading = item.heading
          const previewText = item.preview
          const source = scope === 'all' && item.sessionId ? sources.get(item.sessionId) : undefined
          return (
            <button
              type="button"
              className="note-row"
              key={item.id}
              onClick={() => openEditor(item)}
            >
              <span className="note-row-top">
                <span className={`note-row-title${heading === UNTITLED ? ' is-untitled' : ''}`}>
                  {heading}
                </span>
                <time className="note-row-time" dateTime={new Date(item.updatedAt).toISOString()}>
                  {relativeStamp(item.updatedAt)}
                </time>
              </span>
              {previewText && <span className="note-row-preview">{previewText}</span>}
              {source && <span className="note-row-source">{source}</span>}
            </button>
          )
        })}
      </div>
    </>
  )

  const editorView = note && (
    // A note opened reads as a new page in the same sheet: the body fades in,
    // the header stays put. Both halves of the list ↔ editor pair wear the same
    // class, so the switch has one speed in both directions.
    <div className="note-swap-in note-swap-fill" key={note.id}>
      <header className="note-head note-head-editor" data-landmark="note-panel-head">
        <button
          type="button"
          className="note-act"
          aria-label="返回笔记列表"
          data-name="返回"
          onClick={backToList}
        >
          <Icon name="arrow-left" size="sm" />
        </button>
        <input
          className="note-title"
          value={note.title}
          placeholder="标题"
          aria-label="笔记标题"
          onChange={(event) => apply(note.id, { title: event.target.value })}
          onBlur={() => void flush()}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            // The title is a line, not a field: Enter goes on into the note.
            editorRef.current?.focus()
          }}
        />
        {/* The blank strip that is left of the buttons: with a title that fills
            the bar, this is the one part of it the reader can grab. */}
        <span className="note-head-grip" aria-hidden="true" />
        <button
          type="button"
          className="note-act note-act-danger"
          aria-label="删除笔记"
          data-name="删除笔记"
          onClick={() => void confirmRemove(note)}
        >
          <Icon name="trash" size="sm" />
        </button>
        <button
          type="button"
          className="note-act"
          aria-label="收起笔记"
          data-name="收起笔记"
          onClick={() => fold()}
        >
          <Icon name="chevron" size="sm" />
        </button>
      </header>
      {error && <p className="note-error">{error}</p>}
      <NoteEditor
        noteId={note.id}
        text={note.text}
        initialCaret={caretRef.current}
        focusAt={focusAt}
        highlight={marks.highlight}
        onText={(value) => apply(note.id, { text: value })}
        onCaret={(offset) => {
          caretRef.current = offset
          carets.current.set(note.id, offset)
        }}
        onBlur={() => {
          void flush()
          // A press elsewhere takes the selection with it; the bar goes too.
          // Pressing the bar itself never blurs the editor: it prevents the
          // default on pointer down, so its buttons keep the selection alive.
          setSelectionAt(null)
        }}
        onFocused={() => setFocusAt(null)}
        onSelection={readSelection}
        onHighlight={highlightSelection}
        editorRef={editorRef}
      />
      {(selectionAt || formatAt) && (
        // The bar is mounted for one exit after the selection that put it
        // there is cleared, so it shrinks back into the words it was used on.
        <NoteFormatBar
          open={Boolean(selectionAt)}
          placement={selectionAt ?? formatAt!}
          current={markHere}
          highlight={marks.highlight}
          ink={marks.ink}
          onApply={markSelection}
          onRemember={rememberMark}
          onClose={() => setSelectionAt(null)}
          onRefocus={() => editorRef.current?.focus()}
          bounds={panelRef.current}
        />
      )}
    </div>
  )

  return (
    <>
      <div
        className={`note-dock${free ? ' is-free' : ''}`}
        ref={dockRef}
        style={
          free
            ? { left: free.x, top: free.y }
            : // A page that is a sheet has no composer: its bottom row is the
              // count and the pen, and the pen's place in it is the row's own
              // (`styles.css`, the writing page's dock). Every other page keeps
              // the gap above its composer.
              viewKind === 'manuscript'
              ? undefined
              : { bottom: `calc(${composerHeight}px + var(--note-dock-gap))` }
        }
      >
        <button
          type="button"
          ref={launchRef}
          className={`note-launch${open ? ' is-open' : ''}${launchDragging ? ' is-dragging' : ''}`}
          data-landmark="note-button"
          // A click would collapse the selection before it could be carried in.
          onMouseDown={(event) => event.preventDefault()}
          onPointerDown={beginLaunch}
          onPointerMove={moveLaunch}
          onPointerUp={endLaunch}
          onPointerCancel={endLaunch}
          onLostPointerCapture={endLaunch}
          onClick={launchClick}
          aria-label="笔记"
          data-name="笔记"
          aria-keyshortcuts="Meta+J Control+J"
          aria-expanded={open}
          aria-controls="note-panel"
        >
          <Icon name="note" />
        </button>
      </div>

      <section
        id="note-panel"
        ref={panelRef}
        className={`note-panel${open ? ' is-open' : ''}${dragging ? ' is-dragging' : ''}${altHeld ? ' is-alt' : ''}`}
        data-landmark="note-panel"
        {...panelHandlers}
        style={
          rect ? ({ ...unfoldStyle(rect) } as CSSProperties) : { visibility: 'hidden' }
        }
        role="dialog"
        aria-label="笔记"
        aria-hidden={!open}
        inert={!open}
        tabIndex={-1}
      >
        {note ? editorView : listView}
        {saveError && (
          <p className="note-save-error" role="alert">
            {saveError.text}
          </p>
        )}
        {EDGES.map((edge) => (
          <div
            key={edge}
            className={`note-edge is-${edge}`}
            aria-hidden="true"
            onPointerDown={beginResize(edge)}
            onPointerMove={resizeMove}
            onPointerUp={endResize}
            onPointerCancel={endResize}
            onLostPointerCapture={endResize}
          />
        ))}
      </section>
    </>
  )
}
