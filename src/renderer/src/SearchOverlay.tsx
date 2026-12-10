import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { relativeStamp } from '../../shared/notes'
import type { SessionSearchHit } from '../../shared/types'
import { useDismiss } from './dismiss'
import { useFocusTrap } from './focusTrap'
import { Icon } from './icons/Icon'
import { MOTION } from './motion'
import { useHeld } from './pop'
import { Presence } from './Presence'
import { useNow } from './relativeClock'
import { useChat } from './store'

/** The same pause ⌘P gives the notes search: a keystroke, then one query. */
const DEBOUNCE_MS = 120

/**
 * ⌘K over every conversation: the newest twelve before anything is typed, then
 * title matches, then the messages themselves. The panel is ⌘P's — same scrim,
 * same width, same rows, same dismissal — because it is the same finder with a
 * different index behind it; a second look for it would read as a second app.
 */
export function SearchOverlay() {
  const open = useChat((s) => s.searchOpen)
  const closeSearch = useChat((s) => s.closeSearch)
  const toggleSearch = useChat((s) => s.toggleSearch)
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<SessionSearchHit[]>([])
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  useFocusTrap(dialog, open)
  // One exit's length of kept rows, so the panel fades over its last answer.
  const show = useHeld(open, MOTION.popOut * 1000)
  // Every query carries a number: an answer for an older one must not land.
  const seq = useRef(0)
  const now = useNow()

  useDismiss({
    open,
    setOpen: (next) => {
      if (!next) closeSearch()
    },
    trigger: input,
    panel: dialog,
    kind: 'modal'
  })

  // The key is app-wide. The menu's own ⌘K arrives through `onSearchToggle`, so
  // both roads end at the same toggle and neither can leave it half-open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'k' || event.repeat || event.isComposing) return
      const state = useChat.getState()
      if (!state.searchOpen && (state.settingsOpen || document.querySelector('.scrim-confirm')))
        return
      event.preventDefault()
      state.toggleSearch('key')
    }
    window.addEventListener('keydown', onKey)
    const off = window.api.onSearchToggle(() => toggleSearch('menu'))
    return () => {
      window.removeEventListener('keydown', onKey)
      off()
    }
  }, [toggleSearch])

  // Each opening starts clean and asks for the recent list at once.
  useEffect(() => {
    if (!open) return
    setQuery('')
    setRows([])
    setActive(0)
    input.current?.focus()
    const mine = ++seq.current
    window.api.searchSessions('').then(
      (value) => {
        if (mine === seq.current) setRows(value)
      },
      () => {
        if (mine === seq.current) setRows([])
      }
    )
  }, [open])

  // While typing, one query per pause; the sequence guard keeps a slow answer
  // from replacing the rows of a newer letter.
  useEffect(() => {
    if (!open) return
    const mine = ++seq.current
    const timer = window.setTimeout(() => {
      window.api.searchSessions(query).then(
        (value) => {
          if (mine !== seq.current) return
          setRows(value)
        },
        () => {
          if (mine !== seq.current) return
          setRows([])
        }
      )
    }, DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [open, query])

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

  if (!open && !show) return null

  const choose = (row: SessionSearchHit | undefined) => {
    if (!row) return
    const state = useChat.getState()
    closeSearch()
    // A content hit lands on its message, washed the way any jump is; a title
    // hit and a recent row open the conversation where it was left.
    if (row.nodeId) void state.openAnswer(row.id, row.nodeId)
    else void state.openSession(row.id)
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
      event.preventDefault()
      choose(rows[active])
    }
  }

  const typed = Boolean(query.trim())

  return createPortal(
    <Presence open={open} kind="fade" initial className="scrim quick-scrim">
      <div
        ref={dialog}
        className="quick pop-in"
        role="dialog"
        aria-modal="true"
        aria-label="搜索对话"
        onKeyDown={onKeyDown}
      >
        <label className="search-field quick-search">
          <Icon name="search" size="sm" />
          <input
            ref={input}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索对话"
            aria-label="搜索对话"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className="quick-list" ref={list}>
          {rows.map((row, index) => (
            <button
              key={row.id}
              type="button"
              className={`quick-row${row.snippet ? ' search-row' : ''}${index === active ? ' is-active' : ''}`}
              data-active={index === active}
              data-session-id={row.id}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(row)}
            >
              <span className="search-line">
                <span className="quick-name">{row.title || '未命名的钻研'}</span>
                {row.projectName && <span className="quick-dir">{row.projectName}</span>}
                <span className="search-date">{relativeStamp(row.updatedAt, now)}</span>
              </span>
              {row.snippet && (
                <span className="search-snippet">
                  {row.snippet.before}
                  <mark className="search-hit">{row.snippet.hit}</mark>
                  {row.snippet.after}
                </span>
              )}
            </button>
          ))}
          {typed && !rows.length && <p className="quick-empty">无结果</p>}
        </div>
      </div>
    </Presence>,
    document.body
  )
}
