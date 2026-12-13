import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import { createPortal } from 'react-dom'
import { sessionProjectId } from '../../shared/docRef'
import type { DocIndex } from '../../shared/types'
import { useDismiss } from './dismiss'
import { useFocusTrap } from './focusTrap'
import { nameOf, parentOf, rankFiles } from './fileBrowser'
import { Icon } from './icons/Icon'
import { MOTION } from './motion'
import { openProjectFile } from './openFile'
import { useHeld } from './pop'
import { Presence } from './Presence'
import { recentOf } from './recentFiles'
import { useChat } from './store'

/** Enough rows to scan; a query that matches more wants another letter. */
const MAX_ROWS = 50
/** Empty query: the newest files of this project that the index still knows. */
const RECENT_SHOWN = 8

/**
 * ⌘P over one project: a fuzzy search across every file, with the files just
 * read first. The index comes from the main process on each open (4000 files,
 * the walk's own ignore rules), so what is listed is what is on disk now.
 */
export function QuickOpen() {
  const open = useChat((s) => s.quickOpen)
  const closeQuickOpen = useChat((s) => s.closeQuickOpen)
  const projectId = useChat((s) => (s.session ? sessionProjectId(s.session) : undefined))

  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [docIndex, setDocIndex] = useState<DocIndex | null>(null)
  const [failed, setFailed] = useState(false)
  const [recents, setRecents] = useState<string[]>([])
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // The dialog is its own scrim; there is no trigger button, so Escape and a
  // press on the backdrop close it and the field takes the keyboard back after.
  const dialog = useRef<HTMLDivElement>(null)
  useFocusTrap(dialog, open && Boolean(projectId))
  // Mounted for as long as either layer is on screen. The two read the same
  // flag, so the veil and the panel always leave together; `show` keeps the
  // project the panel was opened for, which `projectId` no longer is.
  const show = useHeld(open ? (projectId ?? null) : null, MOTION.popOut * 1000)

  useDismiss({
    open: open && Boolean(projectId),
    setOpen: (next) => {
      if (!next) closeQuickOpen()
    },
    trigger: input,
    panel: dialog,
    kind: 'modal'
  })

  // The shortcut is app-wide; the panel is only one of its two ends.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'p' || event.repeat || event.isComposing) return
      const state = useChat.getState()
      // A sheet or a question covers the page; the panel would open underneath.
      if (state.settingsOpen || document.querySelector('.scrim-confirm')) return
      // No project means no index to search: the key does exactly nothing.
      if (!state.session || !sessionProjectId(state.session)) return
      event.preventDefault()
      if (state.quickOpen) state.closeQuickOpen()
      else state.openQuickOpen()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Opening starts clean and asks the disk once; Esc is safe before the answer
  // arrives because the recents are already on screen.
  useEffect(() => {
    if (!open || !projectId) return
    let live = true
    setQuery('')
    setActive(0)
    setDocIndex(null)
    setFailed(false)
    setRecents(recentOf(localStorage, projectId))
    window.api.indexDocFiles({ projectId }).then(
      (value) => {
        if (live) setDocIndex(value)
      },
      () => {
        if (live) setFailed(true)
      }
    )
    return () => {
      live = false
    }
  }, [open, projectId])

  useEffect(() => {
    if (open && !projectId) closeQuickOpen()
  }, [open, projectId, closeQuickOpen])

  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])

  const rows = useMemo(() => {
    // Read while the panel is leaving too: the rows are what fades out.
    if (!open && !show) return []
    if (query.trim()) {
      return docIndex ? rankFiles(docIndex.files, query, MAX_ROWS) : []
    }
    if (!docIndex) return recents.slice(0, RECENT_SHOWN)
    // A recent file that has since been deleted is not a row that opens a file.
    const known = new Set(docIndex.files)
    return recents.filter((path) => known.has(path)).slice(0, RECENT_SHOWN)
    // `show` is in the list so a closed dialog keeps its last rows.
  }, [open, show, query, docIndex, recents])

  useEffect(() => {
    setActive(0)
  }, [query])

  useEffect(() => {
    if (active >= rows.length) setActive(0)
  }, [active, rows.length])

  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[data-active="true"]')
    row?.scrollIntoView({ block: 'nearest' })
  }, [active, rows.length])

  // A closed dialog keeps its rows for one exit's length, so the panel fades
  // over something rather than over an empty box.
  if (!open && !show) return null

  const choose = (path: string) => {
    // The panel is leaving, so the path has to be the one it was opened for.
    if (show) openProjectFile(show, path)
    closeQuickOpen()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((current) => (rows.length ? (current + 1) % rows.length : 0))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((current) => (rows.length ? (current - 1 + rows.length) % rows.length : 0))
      return
    }
    if (event.key === 'Enter') {
      const path = rows[active]
      if (!path) return
      event.preventDefault()
      choose(path)
      return
    }
    if (event.key === 'Escape') {
      // The shared dismiss hook owns Escape for this dialog; it closes once and
      // hands the keyboard back. Nothing to do here but let the key through.
      return
    }
  }

  return createPortal(
    // One `Presence`, not two: a panel nested inside another `Presence` is kept
    // alive by the outer one and never runs an exit of its own, so the two
    // layers would leave as one hard cut. The veil fades and takes the panel
    // with it; the panel's own pop is the CSS entrance.
    <Presence
      open={open && Boolean(projectId)}
      kind="fade"
      // The whole surface is unmounted while closed, so this is a first render
      // on every opening: without `initial` the entrance is skipped.
      initial
      className="scrim quick-scrim"
    >
      <div
        ref={dialog}
        className="quick pop-in"
        role="dialog"
        aria-modal="true"
        aria-label="搜索文件"
        onKeyDown={onKeyDown}
      >
        <label className="search-field quick-search">
          <Icon name="search" size="sm" />
          <input
            ref={input}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索文件"
            aria-label="搜索文件"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className="quick-list" ref={list}>
          {failed ? (
            <p className="doc-error">项目文件夹不在了</p>
          ) : rows.length === 0 ? (
            <p className="doc-empty">{query.trim() ? '无结果' : docIndex ? '无最近文件' : '正在读取'}</p>
          ) : (
            rows.map((path, index) => (
              <button
                key={path}
                type="button"
                className={`quick-row${index === active ? ' is-active' : ''}`}
                data-active={index === active}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(path)}
              >
                <span className="quick-name">{nameOf(path)}</span>
                {parentOf(path) && <span className="quick-dir">{parentOf(path)}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </Presence>,
    document.body
  )
}
