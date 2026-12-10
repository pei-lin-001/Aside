import { useEffect, useRef, useState } from 'react'
import type { FindResult, ShortcutAction } from '../../shared/types'
import { Icon } from './icons/Icon'
import { useChat } from './store'

/** A keystroke, then one page scan: the same pause ⌘K gives its index. */
const DEBOUNCE_MS = 120
/** Menu and page can both report one press; see `shortcuts.ts`. */
const PAIR_MS = 250

const EMPTY: FindResult = { matches: 0, active: 0, final: true }

let lastFind: { action: ShortcutAction; source: 'key' | 'menu'; at: number } | null = null

function accept(action: ShortcutAction, source: 'key' | 'menu'): boolean {
  const now = Date.now()
  const last = lastFind
  if (last && last.source !== source && last.action === action && now - last.at < PAIR_MS)
    return false
  lastFind = { action, source, at: now }
  return true
}

function modalOpen(): boolean {
  return useChat.getState().settingsOpen || Boolean(document.querySelector('.scrim-confirm'))
}

/**
 * Find inside what the page is showing.
 *
 * Chromium owns the matches (`webContents.findInPage` through the preload), so
 * the count, the highlight and the scroll are one search rather than a DOM scan
 * that could disagree with what the reader sees. The field is an input: its
 * value is not page text, which is why the bar does not count its own query.
 */
export function FindBar() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<FindResult>(EMPTY)
  const [caret, setCaret] = useState(0)
  const [focused, setFocused] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  /** The next query change starts a fresh scan; a step from a closed bar does not. */
  const fresh = useRef(true)
  // The menu listener is bound once; these read the latest render's values.
  const latest = useRef({ open, query })
  latest.current = { open, query }

  const stop = () => {
    window.api.findStop('clearSelection')
    setResult(EMPTY)
  }

  /** The mirror draws the caret; this keeps it where the input's own is. */
  const syncCaret = () => {
    const field = input.current
    if (field) setCaret(field.selectionStart ?? field.value.length)
  }

  const show = () => {
    if (modalOpen()) return
    fresh.current = true
    setOpen(true)
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.select()
      syncCaret()
    })
  }

  const close = () => {
    setOpen(false)
    stop()
  }

  const step = (direction: 1 | -1) => {
    // A sheet or a question above the bar keeps navigation still.
    if (modalOpen()) return
    const text = latest.current.query
    if (!text.trim()) {
      input.current?.focus()
      return
    }
    window.api.findStart({ text, forward: direction === 1, findNext: true })
  }

  const stepRef = useRef(step)
  stepRef.current = step
  const showRef = useRef(show)
  showRef.current = show
  const closeRef = useRef(close)
  closeRef.current = close

  // Closing always takes the highlight with it; the bar itself is gone but the
  // scan may still be alive in the page.
  useEffect(() => {
    if (open) return
    window.api.findStop('clearSelection')
  }, [open])

  // A fresh query starts at the first match; the bar's own text is not part of
  // the page, so the input never adds one to the count.
  useEffect(() => {
    if (!open) return
    if (!fresh.current) {
      // Opened by ⌘G/⇧⌘G: that step continues the last query, it does not
      // restart it at the first match.
      fresh.current = true
      return
    }
    const text = query
    if (!text.trim()) {
      stop()
      return
    }
    const timer = window.setTimeout(() => window.api.findStart({ text }), DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [open, query])

  useEffect(() => window.api.onFindResult(setResult), [])

  // Escape belongs to the innermost surface. A confirm or the settings sheet
  // above the bar keeps it; otherwise Esc closes the bar wherever the keyboard
  // is, including after a match moved the page.
  useEffect(() => {
    const onCloseRequest = () => closeRef.current()
    window.addEventListener('aside:find-close', onCloseRequest)
    return () => window.removeEventListener('aside:find-close', onCloseRequest)
  }, [])

  useEffect(() => {
    if (!open) return
    const onEsc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      if (modalOpen()) return
      event.preventDefault()
      closeRef.current()
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [open])

  // Chromium highlights the active match but does not always bring it into a
  // nested scroller (messages are `content-visibility: auto`); its viewport
  // rectangle is enough to scroll the pane the reader is looking at.
  useEffect(() => {
    const area = result.area
    if (!result.final || !result.active || !area || !area.width || !area.height) return
    const margin = document.querySelector('.margin')
    const inMargin = Boolean(margin && area.x >= margin.getBoundingClientRect().left)
    const scroller = document.querySelector<HTMLElement>(
      inMargin ? '.pane-scroll.margin-scroll' : '.pane-scroll.page-scroll'
    )
    if (!scroller) return
    const box = scroller.getBoundingClientRect()
    const top = box.top + 8
    const bottom = box.bottom - 8
    if (area.y < top) scroller.scrollTop += area.y - top
    else if (area.y + area.height > bottom) scroller.scrollTop += area.y + area.height - bottom
  }, [result])

  useEffect(() => {
    const onMenu = (action: ShortcutAction) => {
      if (action !== 'find' && action !== 'find-next' && action !== 'find-previous') return
      if (!accept(action, 'menu')) return
      if (action === 'find') {
        if (modalOpen()) return
        if (!latest.current.open) showRef.current()
        else {
          input.current?.focus()
          input.current?.select()
        }
      } else {
        if (!latest.current.open) {
          showRef.current()
          fresh.current = false
        }
        stepRef.current(action === 'find-next' ? 1 : -1)
      }
    }
    const off = window.api.onShortcut(onMenu)

    const onKey = (event: KeyboardEvent) => {
      // The menu accelerator sets defaultPrevented on the same press; the
      // pairing guard below keeps the two roads from firing twice.
      if (event.isComposing || event.repeat) return
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      const action: ShortcutAction | null =
        key === 'f' && !event.shiftKey
          ? 'find'
          : key === 'g'
            ? event.shiftKey
              ? 'find-previous'
              : 'find-next'
            : null
      if (!action) return
      event.preventDefault()
      if (!accept(action, 'key')) return
      if (action === 'find') {
        showRef.current()
        return
      }
      if (!latest.current.open) {
        showRef.current()
        fresh.current = false
      }
      stepRef.current(action === 'find-next' ? 1 : -1)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      off()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  if (!open) return null

  return (
    <div
      ref={bar}
      className="find-bar"
      role="search"
      aria-label="在页面中查找"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        closeRef.current()
      }}
    >
      <label className="search-field find-field">
        <Icon name="search" size="sm" />
        <input
          ref={input}
          // A password field is the one text control Chromium's find-in-page
          // leaves out; otherwise the bar counts its own value as a match. Its
          // masked text is transparent and the mirror below draws the query:
          // generated content is not page text, so it is not counted either.
          type="password"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            syncCaret()
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onSelect={syncCaret}
          onKeyUp={syncCaret}
          onClick={syncCaret}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            step(event.shiftKey ? -1 : 1)
          }}
          placeholder="查找"
          aria-label="查找"
          autoComplete="off"
          spellCheck={false}
        />
        <span className="find-echo" aria-hidden="true">
          {focused ? (
            <>
              <span className="find-echo-part" data-text={query.slice(0, caret)} />
              <span className="find-caret" />
              <span className="find-echo-part" data-text={query.slice(caret)} />
            </>
          ) : (
            <span className="find-echo-part" data-text={query} />
          )}
        </span>
      </label>
      <span className="find-count" aria-live="polite">
        {result.matches ? `${result.active}/${result.matches}` : '0/0'}
      </span>
      <button
        type="button"
        className="find-btn find-up"
        onClick={() => step(-1)}
        aria-label="上一个匹配"
        data-name="上一个匹配"
      >
        <Icon name="chevron" size="sm" />
      </button>
      <button
        type="button"
        className="find-btn find-down"
        onClick={() => step(1)}
        aria-label="下一个匹配"
        data-name="下一个匹配"
      >
        <Icon name="chevron" size="sm" />
      </button>
      <button
        type="button"
        className="find-btn"
        onClick={close}
        aria-label="关闭查找"
        data-name="关闭查找"
      >
        <Icon name="close" size="sm" />
      </button>
    </div>
  )
}
