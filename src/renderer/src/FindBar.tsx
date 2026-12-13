import { useEffect, useRef, useState } from 'react'
import type { ShortcutAction } from '../../shared/types'
import { Icon } from './icons/Icon'
import { rangeOfPageText } from './pdfPick'
import {
  findCountLabel,
  pdfFindSource,
  subscribePdfFind,
  type PdfFindMatch,
  type PdfFindSource
} from './pdfFind'
import { useChat } from './store'

/** A keystroke, then one walk of the page. Streaming changes arrive at the same pace. */
const DEBOUNCE_MS = 150
/** Menu and page can both report one press; see `shortcuts.ts`. */
const PAIR_MS = 250
/** The block boundaries a match may not cross; inline splits inside one may. */
const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, figcaption'
const SKIPPED =
  'button, select, textarea, input, [role="button"], [aria-hidden="true"], [hidden], script, style, noscript'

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

const supported = (): boolean =>
  typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function'

function paint(ranges: Range[], current: number): void {
  if (!supported()) return
  CSS.highlights.set('find', new Highlight(...ranges))
  if (ranges[current]) CSS.highlights.set('find-current', new Highlight(ranges[current]))
  else CSS.highlights.delete('find-current')
}

function clearHighlights(): void {
  if (!supported()) return
  CSS.highlights.delete('find')
  CSS.highlights.delete('find-current')
}

/** Paint a list and, separately, the one hit that is current. */
function paintRanges(ranges: Range[], current: Range | null): void {
  if (!supported()) return
  if (ranges.length) CSS.highlights.set('find', new Highlight(...ranges))
  else CSS.highlights.delete('find')
  if (current) CSS.highlights.set('find-current', new Highlight(current))
  else CSS.highlights.delete('find-current')
}

/**
 * Whether a node is inside something the reader cannot see or operate: a
 * control, a hidden panel, a decorative label. `content-visibility: auto` is
 * not hidden — it is how a long conversation stands in — so an offscreen
 * message is still searchable.
 */
function hidden(element: Element, cache: Map<Element, boolean>): boolean {
  let current: Element | null = element
  while (current && current !== document.body) {
    const known = cache.get(current)
    if (known === true) return true
    if (known === undefined) {
      const style = current.matches(SKIPPED) ? null : getComputedStyle(current)
      const value =
        style === null ||
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.contentVisibility === 'hidden'
      cache.set(current, value)
      if (value) return true
    }
    current = current.parentElement
  }
  return false
}

interface Segment {
  node: Text
  start: number
  end: number
}

/** Matches in one block, joined so a word split by inline markup still matches. */
function blockRanges(nodes: Text[], needle: string): Range[] {
  const segments: Segment[] = []
  let size = 0
  for (const node of nodes) {
    const value = node.nodeValue ?? ''
    segments.push({ node, start: size, end: size + value.length })
    size += value.length
  }
  const text = nodes.map((node) => node.nodeValue ?? '').join('')
  const lower = text.toLowerCase()
  const out: Range[] = []
  let at = lower.indexOf(needle)
  while (at !== -1) {
    const end = at + needle.length
    const from = segments.find((segment) => at >= segment.start && at < segment.end)
    const to =
      segments.find((segment) => end > segment.start && end <= segment.end) ??
      segments[segments.length - 1]
    if (!from || !to) break
    const range = document.createRange()
    range.setStart(from.node, at - from.start)
    range.setEnd(to.node, end - to.start)
    out.push(range)
    at = lower.indexOf(needle, end)
  }
  return out
}

/**
 * Every occurrence under the explicit searchable roots.
 *
 * The walk is confined to the middle column the reader is looking at: with a
 * file open that is the file (a PDF's text layers included), otherwise it is the
 * conversation. The right column is the conversation *about* what is open, not
 * part of it; counting its words made a PDF answer "1/1" for a word that was
 * only in the answer beside it. Within the column the roots are still marked
 * `data-findable`, so the head, chips, buttons and the find bar itself are not
 * page text either.
 */
function findRanges(query: string, column: ParentNode): Range[] {
  const needle = query.toLowerCase()
  if (!needle) return []
  const cache = new Map<Element, boolean>()
  const ranges: Range[] = []
  for (const root of column.querySelectorAll<HTMLElement>('[data-findable]')) {
    if (!root.isConnected || hidden(root, cache)) continue
    const groups = new Map<Element, Text[]>()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text
      if (!text.nodeValue?.trim()) continue
      const parent = text.parentElement
      if (!parent || hidden(parent, cache)) continue
      const block = parent.closest(BLOCKS)
      const key = block && root.contains(block) ? block : root
      const list = groups.get(key)
      if (list) list.push(text)
      else groups.set(key, [text])
    }
    for (const nodes of groups.values()) ranges.push(...blockRanges(nodes, needle))
  }
  return ranges
}

/** The nearest scrollable ancestor, scrolled just enough to show the range. */
function reveal(range: Range): void {
  const rect = range.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  let element = range.startContainer.parentElement
  while (element && element !== document.body) {
    const style = getComputedStyle(element)
    if (/(auto|scroll)/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1) break
    element = element.parentElement
  }
  if (!element || element === document.body) return
  const box = element.getBoundingClientRect()
  const top = box.top + 8
  const bottom = box.bottom - 8
  if (rect.top < top) element.scrollTop += rect.top - top
  else if (rect.bottom > bottom) element.scrollTop += rect.bottom - bottom
}

/**
 * Find inside the reading panes the reader has open.
 *
 * Matches are Ranges over the rendered text and are painted with the CSS
 * Custom Highlight API: no nodes are inserted, so a streaming answer, the
 * selection and the note widgets are untouched. Only text under
 * `data-findable` is walked, so the rail and the find bar never count.
 */
export function FindBar() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [count, setCount] = useState(0)
  const [partial, setPartial] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const matches = useRef<Range[]>([])
  const indexRef = useRef(0)
  const pdfFound = useRef<{ source: PdfFindSource; matches: PdfFindMatch[] } | null>(null)
  /** Cancels a page jump whose query or match index has already moved on. */
  const pdfToken = useRef(0)
  const composing = useRef(false)
  const latest = useRef({ open, query })
  latest.current = { open, query }
  const runRef = useRef<(text: string, reset: boolean) => void>(() => {})

  const clear = () => {
    matches.current = []
    pdfFound.current = null
    pdfToken.current += 1
    indexRef.current = 0
    setIndex(0)
    setCount(0)
    setPartial(false)
    clearHighlights()
  }

  /** Every hit whose page's text layer is already on screen. */
  const mountedPdfRanges = (found: PdfFindMatch[]): Range[] => {
    const ranges: Range[] = []
    for (const match of found) {
      const range = rangeOfPageText(match.page, match.start, match.end)
      if (range) ranges.push(range)
    }
    return ranges
  }

  const paintPdf = (found: PdfFindMatch[], current: Range | null): void => {
    paintRanges(mountedPdfRanges(found), current)
  }

  const jumpToPdf = (
    match: PdfFindMatch,
    source: PdfFindSource,
    at: number,
    token: number
  ): void => {
    void source.jump(match).then((range) => {
      if (token !== pdfToken.current || !latest.current.open) return
      const found = pdfFound.current
      if (!found || found.source !== source || indexRef.current !== at) return
      // The page's layer may still be missing (a very slow page); then there is
      // nothing honest to highlight, but the count and page are already right.
      if (!range) return
      paintPdf(found.matches, range)
      reveal(range)
    })
  }

  const run = (text: string, reset: boolean) => {
    // `bar.current` is inside the middle column; the column is the search
    // scope, and it is read now rather than at mount so a view switch is seen.
    const column = bar.current?.closest('[data-landmark="middle"]') ?? document
    const source = pdfFindSource()
    const inPdf = Boolean(source?.element && column.contains(source.element))
    if (source && inPdf) {
      // A new query invalidates any page jump still waiting for its text layer;
      // an index page arriving does not, or the jump would cancel itself.
      if (reset) pdfToken.current += 1
      const found = source.matches(text.trim())
      pdfFound.current = { source, matches: found }
      matches.current = []
      const next = reset || !found.length ? 0 : Math.min(indexRef.current, found.length - 1)
      indexRef.current = next
      setIndex(next)
      setCount(found.length)
      setPartial(!source.done)
      const current = found[next]
        ? rangeOfPageText(found[next].page, found[next].start, found[next].end)
        : null
      paintPdf(found, current)
      if (reset && found[next])
        void jumpToPdf(found[next], source, next, pdfToken.current)
      return
    }
    if (pdfFound.current) {
      pdfFound.current = null
      setPartial(false)
    }
    const found = findRanges(text.trim(), column)
    matches.current = found
    const next = reset || !found.length ? 0 : Math.min(indexRef.current, found.length - 1)
    indexRef.current = next
    setIndex(next)
    setCount(found.length)
    paint(found, next)
    if (found[next]) reveal(found[next])
  }
  runRef.current = run

  const show = () => {
    if (modalOpen()) return
    setOpen(true)
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.select()
    })
  }

  const close = () => {
    setOpen(false)
    clear()
  }

  const step = (direction: 1 | -1) => {
    if (modalOpen()) return
    const pdf = pdfFound.current
    if (pdf) {
      const found = pdf.matches
      if (!found.length) return
      const next = (indexRef.current + direction + found.length) % found.length
      indexRef.current = next
      setIndex(next)
      // The current highlight belongs to the old page until the new page's
      // text layer is ready; do not leave it behind on the wrong page.
      paintPdf(found, null)
      const match = found[next]
      if (!match) return
      const token = pdfToken.current + 1
      pdfToken.current = token
      void jumpToPdf(match, pdf.source, next, token)
      return
    }
    const found = matches.current
    if (!found.length) return
    const next = (indexRef.current + direction + found.length) % found.length
    indexRef.current = next
    setIndex(next)
    paint(found, next)
    reveal(found[next])
  }

  const stepRef = useRef(step)
  stepRef.current = step
  const showRef = useRef(show)
  showRef.current = show
  const closeRef = useRef(close)
  closeRef.current = close

  // A closed bar has no text on screen and no highlight in the page.
  useEffect(() => {
    if (open) return
    clearHighlights()
  }, [open])

  useEffect(
    () => () => {
      clearHighlights()
    },
    []
  )

  // A new query starts at its first match; while an IME is composing the
  // document text has not settled, so `compositionend` runs this instead.
  useEffect(() => {
    if (!open || composing.current) return
    run(query, true)
  }, [open, query])

  // The PDF index arrives page by page in idle time. Re-run only the count and
  // the mounted highlights; the current hit must not jump again as pages land.
  useEffect(() => {
    if (!open) return
    return subscribePdfFind(() => runRef.current(latest.current.query, false))
  }, [open])

  // Streaming appends text without a re-render this component sees, so the
  // roots are watched and walked once per pause. The match index is kept where
  // it was, clamped to the new list.
  useEffect(() => {
    if (!open) return
    let timer = 0
    const observer = new MutationObserver((records) => {
      if (bar.current && records.every((record) => bar.current?.contains(record.target))) return
      window.clearTimeout(timer)
      timer = window.setTimeout(() => runRef.current(latest.current.query, false), DEBOUNCE_MS)
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [open])

  // Switching conversations drops the old text and its highlights.
  const sessionId = useChat((state) => state.session?.id)
  const sessionRef = useRef(sessionId)
  useEffect(() => {
    if (sessionRef.current === sessionId) return
    sessionRef.current = sessionId
    if (latest.current.open) closeRef.current()
  }, [sessionId])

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
      } else if (!latest.current.open) {
        showRef.current()
        runRef.current(latest.current.query, true)
      } else {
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
        runRef.current(latest.current.query, true)
      } else {
        stepRef.current(action === 'find-next' ? 1 : -1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      off()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  if (!open) return null

  const typed = Boolean(query.trim())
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
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={(event) => {
            composing.current = false
            setQuery(event.currentTarget.value)
            runRef.current(event.currentTarget.value, true)
          }}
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
      </label>
      {typed && (
        <span className={`find-count${count ? '' : ' is-empty'}`} aria-live="polite">
          {findCountLabel(index, count, partial)}
        </span>
      )}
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
