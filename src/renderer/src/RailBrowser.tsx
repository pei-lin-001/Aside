import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import { createPortal } from 'react-dom'
import type { DocEntry } from '../../shared/types'
import { useDismiss } from './dismiss'
import {
  filterEntries,
  joinPath,
  nameOf,
  parentOf
} from './fileBrowser'
import { Icon } from './icons/Icon'
import { MOTION } from './motion'
import { openProjectFile } from './openFile'
import { useHeld } from './pop'
import { Presence } from './Presence'
import { recentOf } from './recentFiles'
import { useChat } from './store'

/** The popover's 最近 row: a way back into the last few files, not an index. */
const RECENT_SHOWN = 6
/** Air between the popover and the row it hangs from, and the window edge. */
const GAP = 8
/** Keep in step with `.browser`'s max-height, so the clamp uses the real box. */
const MAX_HEIGHT = () => Math.min(window.innerHeight * 0.58, 460)

/** One row the keyboard can land on: the back row, a recent file, or an entry. */
interface Row {
  kind: 'back' | 'recent' | 'dir' | 'file'
  /** Project-relative. The back row's path is the directory it goes up to. */
  path: string
  label: string
  /** Position in the full row list, which is what ↑↓ move through. */
  index: number
}

/**
 * The rail's project popover: the folder the project name opens, one directory
 * at a time, with a search that filters only that directory. Recursive search
 * is ⌘P, so this stays a browser rather than a second finder.
 */
export function RailBrowser() {
  const browser = useChat((s) => s.browser)
  const projects = useChat((s) => s.projects)
  const openDir = useChat((s) => s.openDir)
  const closeBrowser = useChat((s) => s.closeBrowser)
  const enterBrowserDir = useChat((s) => s.enterBrowserDir)
  const sessionId = useChat((s) => s.session?.id)

  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [top, setTop] = useState(64)
  const panel = useRef<HTMLDivElement>(null)
  // The row the popover hangs from, which its trigger click owns: pressing it
  // must not read as an outside press, or the popover would close and reopen on
  // the same gesture. Another project's row opens that project instead, so it
  // is the same exemption, resolved when the press arrives.
  const anchor = useRef<HTMLElement | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const lastSession = useRef(sessionId)

  const project = browser ? projects.find((item) => item.id === browser.projectId) : undefined
  const projectId = browser?.projectId
  // The popover leaves through its own exit, so what it was showing survives
  // the state change that closed it: the last project, and its last placement.
  const shownProject = useHeld(project ?? null, MOTION.popOut * 1000)

  // Recents are read each time the popover opens or steps, so a file opened a
  // minute ago is already there when the reader comes back.
  const recents = useMemo(
    () => (browser ? recentOf(localStorage, browser.projectId) : []),
    [browser]
  )

  const listing =
    browser && openDir && openDir.projectId === browser.projectId && openDir.path === browser.path
      ? openDir
      : null
  const entries: DocEntry[] = listing?.status === 'ready' ? listing.entries ?? [] : []

  const searching = query.trim() !== ''
  const rows = useMemo(() => {
    if (!browser) return []
    const next: Row[] = []
    const push = (kind: Row['kind'], path: string, label: string) => {
      next.push({ kind, path, label, index: next.length })
    }
    if (!searching) {
      if (browser.path !== '') {
        const parent = parentOf(browser.path)
        // At the first level the way up is the project itself, so it says so.
        push('back', parent, parent === '' ? project?.name ?? '' : nameOf(parent))
      } else {
        for (const path of recents.slice(0, RECENT_SHOWN)) push('recent', path, path)
      }
    }
    for (const entry of filterEntries(entries, query)) {
      push(entry.kind === 'dir' ? 'dir' : 'file', joinPath(browser.path, entry.name), entry.name)
    }
    return next
  }, [browser, entries, project, query, recents, searching])

  const recentStart = rows.findIndex((row) => row.kind === 'recent')

  // A new directory or a new word starts at the top, with the cursor on the
  // first row so Enter has an obvious meaning.
  useEffect(() => {
    setQuery('')
    setActive(0)
  }, [browser?.projectId, browser?.path])

  useEffect(() => {
    if (browser) input.current?.focus()
  }, [browser?.projectId, browser?.path])

  useEffect(() => {
    if (active >= rows.length) setActive(0)
  }, [active, rows.length])

  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[data-active="true"]')
    row?.scrollIntoView({ block: 'nearest' })
  }, [active, rows.length])

  // The popover hangs from the project's row, wherever the reader has scrolled
  // the rail to; clamping keeps it inside a short window.
  useLayoutEffect(() => {
    if (!projectId) return
    const place = () => {
      const row = [...document.querySelectorAll<HTMLElement>('[data-browser-anchor]')].find(
        (element) => element.dataset.browserAnchor === projectId
      )
      anchor.current = row ?? null
      const wanted = row ? row.getBoundingClientRect().top : 64
      const bottom = Math.max(GAP, window.innerHeight - MAX_HEIGHT() - GAP)
      setTop(Math.min(Math.max(wanted, GAP), bottom))
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [projectId])

  // The shared contract, with this popover's one deliberate exemption already
  // inside it: a press on a project's row is a press on its trigger — either
  // this project's, which toggles, or another's, which opens that one instead of
  // closing and reopening. Escape goes back to the row and folds the rail's
  // keyboard position with it.
  useDismiss({
    open: Boolean(browser),
    setOpen: (open) => {
      if (!open) closeBrowser()
    },
    trigger: anchor,
    panel,
    // Another project's row is that project's trigger, not a stray press: it
    // opens its own popover in place of this one instead of closing this one
    // and reopening on the same gesture.
    exemptPress: (target) =>
      target instanceof Element && Boolean(target.closest('[data-browser-anchor]'))
  })

  // A conversation change is a new place; the popover belongs to the old one.
  useEffect(() => {
    if (lastSession.current !== sessionId) {
      lastSession.current = sessionId
      closeBrowser()
    }
  }, [sessionId, closeBrowser])

  // A removed project has no folder left to browse.
  useEffect(() => {
    if (browser && !projects.some((item) => item.id === browser.projectId)) closeBrowser()
  }, [browser, projects, closeBrowser])

  if ((!browser || !project) && !shownProject) return null
  // While the popover leaves there is no folder left to act on: the rows are
  // only painted, and nothing in them is reachable any more.
  const here = browser

  const go = (row: Row) => {
    if (!here) return
    if (row.kind === 'back' || row.kind === 'dir') {
      enterBrowserDir(row.path)
      return
    }
    openProjectFile(here.projectId, row.path)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // An IME is still composing; Enter belongs to it, not to the row.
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
      const row = rows[active]
      if (!row) return
      event.preventDefault()
      go(row)
      return
    }
    // Backspace in an empty search is the one-key way up a folder.
    if (event.key === 'Backspace' && query === '' && here && here.path !== '') {
      event.preventDefault()
      enterBrowserDir(parentOf(here.path))
    }
  }

  return createPortal(
    <Presence
      open={Boolean(browser && project)}
      kind="pop"
      // The whole surface is unmounted while closed, so this is a first render
      // on every opening: without `initial` the entrance is skipped.
      initial
      ref={panel}
      className="browser"
      role="dialog"
      aria-label={(project ?? shownProject)?.name ?? ''}
      style={{ top, '--origin-x': '0px', '--origin-y': '0px' } as unknown as React.CSSProperties}
      onKeyDown={onKeyDown}
    >
      <div className="browser-head">
        <p className="browser-project" title={(project ?? shownProject)?.root}>
          {(project ?? shownProject)?.name}
        </p>
        <label className="search-field browser-search">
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
          <span className="search-key" aria-hidden="true">
            ⌘P
          </span>
        </label>
      </div>
      <div className="browser-list" ref={list}>
        {listing?.status === 'error' ? (
          <p className="doc-error">{listing.error}</p>
        ) : (
          <div className="doc-list">
            {rows.map((row) => (
              <div key={`${row.kind}:${row.index}`}>
                {row.index === recentStart && <p className="doc-label">最近</p>}
                <button
                  type="button"
                  className={`doc-row${row.index === active ? ' is-active' : ''}`}
                  data-active={row.index === active}
                  onMouseEnter={() => setActive(row.index)}
                  onClick={() => go(row)}
                >
                  <Icon
                    name={
                      row.kind === 'back'
                        ? 'chevron-left'
                        : row.kind === 'dir'
                          ? 'folder'
                          : 'file'
                    }
                    size="sm"
                  />
                  <span className={row.kind === 'recent' ? 'doc-row-path' : 'doc-row-name'}>
                    {row.label}
                  </span>
                </button>
              </div>
            ))}
          </div>
        )}
        {listing?.status === 'ready' && listing.total !== undefined && listing.total > entries.length && (
          <p className="doc-count">
            {entries.length} / {listing.total}
          </p>
        )}
      </div>
    </Presence>,
    document.body
  )
}
