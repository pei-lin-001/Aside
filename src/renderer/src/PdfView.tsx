import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject
} from 'react'
import type { DocBinaryFile, DocLocator } from '../../shared/types'
import {
  openPdf,
  pdfPaper,
  type OpenPdf,
  type PdfDocument,
  type PdfPage,
  type PdfRenderTask
} from './pdf'
import { pdfJumpRects, type PdfMatrix, type PdfRect, type PdfTextBox } from './pdfHighlight'
import { jumpTiming } from './jumpWash'
import { buildPageText, normalizeTextItems, type PageText, type TextItem } from './pdfText'
import { rangeOfPageText, registerPdfLayer, releasePdfLayer } from './pdfPick'
import { prefersReducedMotion } from './motion.ts'
import {
  matchesInPdfIndex,
  pdfFindSource,
  setPdfFindSource,
  touchPdfFind,
  type PdfFindMatch,
  type PdfFindSource
} from './pdfFind'
import {
  pageAtScroll,
  pageBoxes,
  placeFromScroll,
  scrollForPlace,
  type PageBox,
  type PagePlace
} from './pdfScroll'
import { recallZoom, rememberZoom } from './scrollMemory'
import { useZoomKeys } from './useZoomKeys'
import {
  anchorScroll,
  clampZoom,
  pageOrigin,
  pinchZoom,
  untransformPoint,
  zoomIn,
  zoomOut,
  type ZoomControl,
  type ZoomPoint
} from './zoom'

/**
 * A PDF filling the middle column as a stack of pages.
 *
 * Each page is a sheet of the same paper the file's sheet is, sized to one
 * number: the fit width times the reader's zoom. Page heights, the gaps, the
 * scroll arithmetic and the canvas resolution all derive from it, so a later
 * text layer or a normalized region capture has exactly one width to follow.
 * Zoom below fit narrows the pages and centres them; above fit the stack may
 * overrun the reading column and the pane, and the file scrolls sideways as a
 * whole while the head stays put.
 *
 * Only the pages near the viewport hold a canvas: a 300-page book keeps three
 * or four page renderings alive, not three hundred, and a page that leaves the
 * range cancels its render and gives its pixels back. A pinch only moves the
 * old bitmaps with a CSS transform; the width and the full-resolution canvases
 * are committed once the gesture settles, and an old canvas is stretched to its
 * new slot until its replacement arrives, so no page goes white.
 */

/** A4, for the first frame before page 1's own ratio is read. */
const A4_RATIO = 297 / 210
/** The air between two pages at fit; it scales with the zoom like the pages. */
const PAGE_GAP = 24
/** A page canvas may hold 16 MP and 8192 px on an edge (plan 2.7). */
const MAX_CANVAS_PIXELS = 16_000_000
const MAX_CANVAS_EDGE = 8192
/** Mount a page one viewport above and below the one on screen. */
const OVERSCAN = '100% 0px'
/** How long a pinch must be still before the real width is committed. */
const PINCH_SETTLE = 150

const UNREADABLE = 'PDF 读不出来：文件可能已损坏'
const LOCKED = 'PDF 有密码：先解除密码再打开'

/** What the file's head shows: the page at the top, and the page count. */
export interface PdfPageState {
  page: number
  pages: number
}

/** One row of a PDF's own outline, already resolved to a page number. */
export interface PdfOutlineItem {
  title: string
  /** 1-based page. */
  page: number
  /** 0 for a top-level entry, 1 for its children, and so on. */
  depth: number
}

/** A quote's destination, handed over once the page boxes exist. */
export interface PdfJumpTarget {
  locator: Extract<DocLocator, { kind: 'pdfText' | 'pdfRegion' }>
  /** Makes a second click on the same passage a new jump, not a no-op. */
  token: number
}

/** The transient wash painted over one page slot. */
interface PdfWash {
  token: number
  page: number
  rects: PdfRect[]
  /** No text or region to draw: the page itself is the mark. */
  pageOnly: boolean
  fading: boolean
}

/** The document point under the reader's eye, and the page it belongs to. */
interface PendingZoom {
  /** The reader's eye, from the scroller's client top-left. */
  point: ZoomPoint
  /** The same document point inside the stack, before the width changes. */
  inside: ZoomPoint
  /** The page place under that point, in the boxes it was taken from. */
  place: PagePlace
  /** The page width those boxes were laid out with. */
  fromWidth: number
}

/** The transient scale a pinch is showing before its width is committed. */
interface Preview {
  zoom: number
  origin: ZoomPoint
}

/** A document that needed a password is a state of that file, not of the app. */
function failureOf(error: unknown): string {
  const name = (error as { name?: string } | null)?.name
  return name === 'PasswordException' ? LOCKED : UNREADABLE
}

export function PdfView({
  file,
  scroller,
  memoryKey,
  control,
  jumpTarget,
  onJumped,
  onPage,
  onZoom,
  onOutline
}: {
  file: DocBinaryFile
  /** The file's scroll container; the stack's viewport is measured in it. */
  scroller: HTMLDivElement | null
  /** The file's key in the session's zoom memory. */
  memoryKey: string
  /** The head's zoom control; the view owns the anchors and the scroll. */
  control: RefObject<ZoomControl | null>
  /** A quote just jumped to this passage; null when there is nothing pending. */
  jumpTarget: PdfJumpTarget | null
  /** The jump has been painted; the view no longer has to keep the target. */
  onJumped?: () => void
  onPage: (state: PdfPageState | null) => void
  onZoom: (zoom: number) => void
  /** The document's own outline, or empty when it has none. */
  onOutline: (items: PdfOutlineItem[]) => void
}) {
  const stack = useRef<HTMLDivElement | null>(null)
  const pages = useRef<HTMLDivElement | null>(null)
  const ruler = useRef<HTMLDivElement | null>(null)
  const [pdf, setPdf] = useState<OpenPdf | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [ratios, setRatios] = useState<ReadonlyMap<number, number>>(() => new Map())
  const [mounted, setMounted] = useState<ReadonlySet<number>>(() => new Set())
  const [current, setCurrent] = useState(1)
  // The fit width is the reading column capped by the pane; the page width is
  // that number times the zoom. Both are CSS pixels, measured from a ruler
  // element instead of re-deriving --col and the scroller's inset.
  const [fitWidth, setFitWidth] = useState(0)
  // The scroll content's width: the pane, without its padding. The stack is
  // centred on this and pinned to its left, never to the pane's client width.
  const [contentWidth, setContentWidth] = useState(0)
  const [zoom, setZoomState] = useState(() => recallZoom(memoryKey))
  // The last quote jump painted on the page, and the token already handled so a
  // re-layout does not replay an old jump.
  const [wash, setWash] = useState<PdfWash | null>(null)
  const handledJump = useRef(0)
  // The paper is one token with one value in both themes, so it is read once.
  const paper = useMemo(() => pdfPaper(), [])

  // The width the slots were last laid out at, the boxes they were laid out
  // with, and the place to put back when a new fit width changes every page.
  const laidFit = useRef(0)
  const boxesRef = useRef<PageBox[]>([])
  const pageWidthRef = useRef(0)
  const zoomRef = useRef(zoom)
  const keep = useRef<{ place: PagePlace; scrollTop: number } | null>(null)
  // The stack's top-left inside the scrollable content, measured with no
  // transform on; a pinch needs it to find the point under the cursor.
  const geometry = useRef<ZoomPoint>({ x: 0, y: 0 })
  const preview = useRef<Preview | null>(null)
  const pending = useRef<PendingZoom | null>(null)
  const idle = useRef<number | null>(null)
  // The whole-document find index, built one idle page at a time. It lives and
  // dies with this PdfView, so a file switch cannot leak a stale page's text.
  const findDone = useRef(false)
  const jumpPage = useRef<(page: number) => void>(() => {})

  const pageWidth = fitWidth * zoom
  const gap = PAGE_GAP * zoom
  // The page's left margin inside .pdf-pages. Centred on the reading column
  // while it fits; a page wider than the pane keeps its left at the content's
  // edge, so the scroll always starts at the page's left rather than at a
  // negative, unreachable gutter.
  const origin = pageWidth > 0 ? pageOrigin({ contentWidth, pageWidth }) : 0

  const noteRatio = useCallback((page: number, ratio: number) => {
    if (!Number.isFinite(ratio) || ratio <= 0) return
    setRatios((previous) => {
      if (previous.get(page) === ratio) return previous
      const next = new Map(previous)
      next.set(page, ratio)
      return next
    })
  }, [])

  useEffect(() => {
    let live = true
    let handle: OpenPdf | undefined
    void openPdf(file.url)
      .then((next) => {
        if (!live) {
          void next.close().catch(() => undefined)
          return
        }
        handle = next
        // An empty document has no page to draw; it reads as damaged.
        if (next.document.numPages < 1) {
          setFailure(UNREADABLE)
          return
        }
        setPdf(next)
        setNumPages(next.document.numPages)
        // Page 1's ratio sizes every placeholder until its own page is mounted.
        // Getting the proxy now also warms the page the reader sees first.
        void next.document
          .getPage(1)
          .then((first) => {
            if (!live) return
            const view = first.getViewport({ scale: 1 })
            if (view.width > 0) noteRatio(1, view.height / view.width)
          })
          .catch(() => undefined)
      })
      .catch((error: unknown) => {
        if (live) setFailure(failureOf(error))
      })
    return () => {
      live = false
      void handle?.close().catch(() => undefined)
    }
  }, [file.url, noteRatio])

  // The PDF's own table of contents. Titles and destinations are read once per
  // document; every jump is a page number the view already knows how to reach.
  // An outline with no resolvable page is not a table of contents, so those
  // rows are dropped rather than shown as dead labels.
  useEffect(() => {
    if (!pdf) return
    let live = true
    void outlineOf(pdf.document)
      .then((items) => {
        if (live) onOutline(items)
      })
      .catch(() => {
        if (live) onOutline([])
      })
    return () => {
      live = false
      onOutline([])
    }
  }, [pdf, onOutline])

  // Page slots exist before their canvases: a placeholder is the page's paper
  // at the first page's ratio, and every page that has been seen keeps its own
  // ratio so a mixed-size document does not move under the reader.
  const boxes = useMemo(() => {
    if (numPages === 0 || !(pageWidth > 0)) return []
    const fallback = ratios.get(1) ?? A4_RATIO
    const shape = Array.from({ length: numPages }, (_, index) => ratios.get(index + 1) ?? fallback)
    return pageBoxes({ width: pageWidth, gap, ratios: shape })
  }, [numPages, ratios, pageWidth, gap])
  const laidOut = pageWidth > 0 && numPages > 0

  useLayoutEffect(() => {
    boxesRef.current = boxes
    pageWidthRef.current = pageWidth
  }, [boxes, pageWidth])

  useLayoutEffect(() => {
    zoomRef.current = zoom
  }, [zoom])

  // Where the reader is in the stack right now, before a fit resize rewrites the
  // heights of every page. The boxes are the ones still in the DOM; a pinch in
  // flight owns the place and restores it itself when it commits.
  const capturePlace = useCallback(() => {
    const element = stack.current
    if (!scroller || !element) return
    if (!boxesRef.current.length) return
    const offset = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    keep.current = {
      place: placeFromScroll({ scrollTop: -offset, pages: boxesRef.current }),
      scrollTop: scroller.scrollTop
    }
  }, [scroller])

  // The first width must be known before the first paint, or the pages would
  // lay out at the wrong size for a frame; later changes wait for the passive
  // observer below so the layout effects can put the reader's place back.
  useLayoutEffect(() => {
    const element = ruler.current
    if (!element) return
    const frame = pages.current
    if (frame) {
      const content = frame.clientWidth
      setContentWidth((previous) => (previous === content ? previous : content))
    }
    const next = element.clientWidth
    if (!(next > 0) || next === laidFit.current) return
    laidFit.current = next
    setFitWidth(next)
  }, [])

  // The ruler is the reading column: min(pane content, --col). A window, the
  // right column or the reading-width setting changes it, and every page
  // follows the same one number.
  useEffect(() => {
    const element = ruler.current
    if (!element) return
    const measure = () => {
      const frame = pages.current
      if (frame) {
        const content = frame.clientWidth
        setContentWidth((previous) => (previous === content ? previous : content))
      }
      const next = element.clientWidth
      const previous = laidFit.current
      if (next === previous) return
      laidFit.current = next
      // The first width arrives before the document, when there is no place
      // to keep; every later one changes the height of every page.
      if (previous > 0 && !preview.current) capturePlace()
      setFitWidth(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    // The ruler alone stops changing once the pane is wider than --col; the
    // content width still moves the page's left when it grows past the column.
    if (pages.current) observer.observe(pages.current)
    return () => observer.disconnect()
  }, [capturePlace])

  // Fit changed every page's height. The reader was on a page and a fraction of
  // it, not at a pixel: put that place back at the top edge, unless the reader
  // scrolled between the capture and this frame.
  useLayoutEffect(() => {
    const saved = keep.current
    if (!saved || !scroller) return
    keep.current = null
    if (scroller.scrollTop !== saved.scrollTop) return
    const element = stack.current
    if (!element) return
    const offset = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    scroller.scrollTop =
      offset + scroller.scrollTop + scrollForPlace({ place: saved.place, pages: boxes })
  }, [boxes, scroller])

  const measureGeometry = useCallback(() => {
    const view = scroller
    const element = stack.current
    if (!view || !element) return
    const sRect = view.getBoundingClientRect()
    const elRect = element.getBoundingClientRect()
    geometry.current = {
      x: elRect.left - sRect.left + view.scrollLeft,
      y: elRect.top - sRect.top + view.scrollTop
    }
  }, [scroller])

  // A committed zoom changed the page width and the transform that previewed
  // it. Clear the transform, then put the same document point back under the
  // reader's eye: the page place for y (the gaps are not a uniform scale), the
  // ratio of the two page widths for x, and the stack's new origin for both.
  useLayoutEffect(() => {
    const anchor = pending.current
    if (!anchor) return
    pending.current = null
    const element = stack.current
    if (element) {
      element.style.transform = ''
      element.style.transformOrigin = ''
    }
    preview.current = null
    keep.current = null
    const view = scroller
    if (!view || !element || !boxes.length) return
    const sRect = view.getBoundingClientRect()
    const elRect = element.getBoundingClientRect()
    const origin = {
      x: elRect.left - sRect.left + view.scrollLeft,
      y: elRect.top - sRect.top + view.scrollTop
    }
    const scale = anchor.fromWidth > 0 ? pageWidth / anchor.fromWidth : 1
    const inside = {
      x: anchor.inside.x * scale,
      y: scrollForPlace({ place: anchor.place, pages: boxes })
    }
    const target = anchorScroll({ point: anchor.point, origin, inside })
    view.scrollLeft = target.x
    view.scrollTop = target.y
    geometry.current = origin
  }, [zoom, boxes, pageWidth, contentWidth, scroller])

  // Scroll a new layout into place before the reader sees it, then remember
  // where the untransformed stack sits for the next pinch.
  useLayoutEffect(() => {
    if (preview.current) return
    measureGeometry()
  }, [boxes, contentWidth, measureGeometry])

  const clearPreview = useCallback(() => {
    if (idle.current !== null) {
      window.clearTimeout(idle.current)
      idle.current = null
    }
    preview.current = null
    pending.current = null
    const element = stack.current
    if (element) {
      element.style.transform = ''
      element.style.transformOrigin = ''
    }
  }, [])

  const applyZoom = useCallback(
    (next: number, anchor: PendingZoom | null) => {
      const value = clampZoom(next)
      if (value === zoomRef.current) {
        pending.current = null
        return
      }
      zoomRef.current = value
      pending.current = anchor
      rememberZoom(memoryKey, value)
      setZoomState(value)
    },
    [memoryKey]
  )

  /** The viewport centre as an anchor; the keys and the header use it. */
  const centreAnchor = useCallback((): PendingZoom | null => {
    const view = scroller
    const element = stack.current
    if (!view || !element || !boxesRef.current.length) return null
    const point = { x: view.clientWidth / 2, y: view.clientHeight / 2 }
    const inside = {
      x: point.x - (geometry.current.x - view.scrollLeft),
      y: point.y - (geometry.current.y - view.scrollTop)
    }
    return {
      point,
      inside,
      place: placeFromScroll({ scrollTop: inside.y, pages: boxesRef.current }),
      fromWidth: pageWidthRef.current
    }
  }, [scroller])

  const step = useCallback(
    (direction: 1 | -1) => {
      clearPreview()
      applyZoom(
        direction > 0 ? zoomIn(zoomRef.current) : zoomOut(zoomRef.current),
        centreAnchor()
      )
    },
    [applyZoom, centreAnchor, clearPreview]
  )

  const fit = useCallback(() => {
    clearPreview()
    applyZoom(1, centreAnchor())
  }, [applyZoom, centreAnchor, clearPreview])

  const jump = useCallback(
    (page: number) => {
      clearPreview()
      const view = scroller
      const element = stack.current
      if (!view || !element || !boxesRef.current.length) return
      const target = Math.min(boxesRef.current.length, Math.max(1, Math.round(page)))
      const inside = scrollForPlace({
        place: { page: target, fraction: 0 },
        pages: boxesRef.current
      })
      const sRect = view.getBoundingClientRect()
      const elRect = element.getBoundingClientRect()
      view.scrollTop = elRect.top - sRect.top + view.scrollTop + inside
    },
    [clearPreview, scroller]
  )

  useEffect(() => {
    control.current = { step, fit, jump }
    return () => {
      if (control.current) control.current = null
    }
  }, [control, step, fit, jump])

  useLayoutEffect(() => {
    jumpPage.current = jump
  }, [jump])

  // The find bar searches the whole PDF, not only the pages whose text layer
  // happens to be mounted. The index is one `buildPageText` per page, produced
  // from the same `getTextContent` items as the layer, so a hit offset is also
  // a layer offset. One page per idle callback keeps scrolling free on a large
  // paper; a failed page is still counted as attempted so the ellipsis ends.
  useEffect(() => {
    if (!pdf) return
    const index = new Map<number, PageText>()
    findDone.current = false
    let live = true
    let idle: number | null = null
    let idleMode = false
    let next = 1
    const total = pdf.document.numPages

    const source: PdfFindSource = {
      pageCount: total,
      get done() {
        return findDone.current
      },
      get element() {
        return pages.current
      },
      matches: (query) => matchesInPdfIndex(index, query),
      jump: (match: PdfFindMatch) =>
        new Promise<Range | null>((resolve) => {
          jumpPage.current(match.page)
          const deadline = performance.now() + 5000
          const tick = () => {
            if (!live) return resolve(null)
            const range = rangeOfPageText(match.page, match.start, match.end)
            if (range) return resolve(range)
            if (performance.now() > deadline) return resolve(null)
            window.setTimeout(tick, 40)
          }
          tick()
        })
    }
    setPdfFindSource(source)

    const step = async () => {
      idle = null
      if (!live) return
      if (next > total) {
        findDone.current = true
        touchPdfFind()
        return
      }
      const page = next
      next += 1
      try {
        const proxy = await pdf.document.getPage(page)
        const content = await proxy.getTextContent()
        if (!live) return
        index.set(page, buildPageText(content.items as unknown as TextItem[]))
      } catch {
        // A page that cannot be read still ends its turn; the count stays
        // honest about what was actually indexed.
      }
      touchPdfFind()
      schedule()
    }

    const schedule = () => {
      if (!live) return
      if (typeof window.requestIdleCallback === 'function') {
        idleMode = true
        idle = window.requestIdleCallback(() => void step(), { timeout: 250 })
      } else {
        idleMode = false
        idle = window.setTimeout(() => void step(), 0)
      }
    }
    schedule()

    return () => {
      live = false
      if (idle !== null) {
        if (idleMode && typeof window.cancelIdleCallback === 'function')
          window.cancelIdleCallback(idle)
        else window.clearTimeout(idle)
      }
      if (pdfFindSource() === source) setPdfFindSource(null)
      index.clear()
      findDone.current = false
    }
  }, [pdf])

  // A quote's click lands here once the page boxes exist. A region carries its
  // rectangle; a text anchor is measured from the page's own text items. Either
  // way the passage goes to the middle of the pane, and the page is washed
  // when there is no rectangle to paint.
  useEffect(() => {
    if (!jumpTarget || handledJump.current === jumpTarget.token) return
    if (!pdf || !laidOut || !boxes.length || !(pageWidth > 0)) return
    const page = jumpTarget.locator.page
    if (!Number.isInteger(page) || page < 1 || page > boxes.length) return
    handledJump.current = jumpTarget.token
    const token = jumpTarget.token
    let alive = true

    const show = (rects: PdfRect[] | undefined) => {
      if (!alive) return
      const width = pageWidthRef.current
      const box = boxesRef.current[page - 1]
      if (!(width > 0) || !box) return
      const painted = rects?.length
        ? rects
        : [{ left: 0, top: 0, width, height: box.height }]
      setWash({ token, page, rects: painted, pageOnly: !rects?.length, fading: false })
      const view = scroller
      const element = stack.current
      if (!view || !element) return
      const top = Math.min(...painted.map((rect) => rect.top))
      const bottom = Math.max(...painted.map((rect) => rect.top + rect.height))
      const offset =
        element.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop
      view.scrollTop = Math.max(0, offset + box.top + (top + bottom) / 2 - view.clientHeight / 2)
      onJumped?.()
    }

    if (jumpTarget.locator.kind === 'pdfRegion') {
      show(
        pdfJumpRects({
          locator: jumpTarget.locator,
          pageCount: boxes.length,
          width: pageWidthRef.current,
          height: boxesRef.current[page - 1]?.height ?? 0
        })
      )
      return () => {
        alive = false
      }
    }

    // Put the page under the reader while the text is extracted, then centre
    // the passage itself once its boxes are known.
    jump(page)
    void (async () => {
      try {
        const proxy = await pdf.document.getPage(page)
        const content = await proxy.getTextContent()
        if (!alive) return
        const base = proxy.getViewport({ scale: 1 })
        const width = pageWidthRef.current
        const box = boxesRef.current[page - 1]
        if (!(width > 0) || !box || !(base.width > 0)) return
        const viewport = proxy.getViewport({ scale: width / base.width })
        show(
          pdfJumpRects({
            locator: jumpTarget.locator,
            pageCount: boxes.length,
            width,
            height: box.height,
            items: content.items as PdfTextBox[],
            viewport: viewport.transform as unknown as PdfMatrix
          })
        )
      } catch {
        // A page that cannot be read still gets the page wash.
        if (alive) show(undefined)
      }
    })()
    return () => {
      alive = false
    }
  }, [jumpTarget, pdf, laidOut, boxes, pageWidth, scroller, jump])

  // The wash is full for `hold`, fades for `fade`, then leaves. Reduced motion
  // skips the fade and removes it at the same two seconds.
  useEffect(() => {
    if (!wash) return
    const timing = jumpTiming(prefersReducedMotion())
    const timers: number[] = []
    if (timing.fade > 0) {
      timers.push(
        window.setTimeout(() => {
          setWash((current) =>
            current?.token === wash.token ? { ...current, fading: true } : current
          )
        }, timing.hold)
      )
    }
    timers.push(
      window.setTimeout(() => {
        setWash((current) => (current?.token === wash.token ? null : current))
      }, timing.total)
    )
    return () => {
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [wash?.token])

  useEffect(() => {
    onZoom(zoom)
  }, [zoom, onZoom])

  useZoomKeys({ step, fit })

  // A trackpad pinch arrives as ctrl+wheel. It previews with a transform about
  // the cursor and commits once the gesture is still: the canvases re-render
  // at the new width then, not on every event.
  useEffect(() => {
    const view = scroller
    if (!view) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.defaultPrevented) return
      // Never let Chromium turn the pinch into a whole-window zoom, even while
      // the document is still loading.
      event.preventDefault()
      const element = stack.current
      if (!element || !boxesRef.current.length || !(pageWidthRef.current > 0)) return
      const committed = zoomRef.current
      const current = preview.current
      const scale = current ? current.zoom / committed : 1
      const origin = current?.origin ?? { x: 0, y: 0 }
      const sRect = view.getBoundingClientRect()
      const at = {
        x: event.clientX - (sRect.left + geometry.current.x - view.scrollLeft),
        y: event.clientY - (sRect.top + geometry.current.y - view.scrollTop)
      }
      // The document point under the cursor, with the transform already there
      // undone; making it the new origin keeps that point under the cursor.
      const local = untransformPoint({ at, origin, scale })
      const live = pinchZoom(current?.zoom ?? committed, event.deltaY, event.deltaMode)
      element.style.transformOrigin = `${local.x}px ${local.y}px`
      element.style.transform = `scale(${live / committed})`
      preview.current = { zoom: live, origin: local }
      pending.current = {
        point: { x: event.clientX - sRect.left, y: event.clientY - sRect.top },
        inside: local,
        place: placeFromScroll({ scrollTop: local.y, pages: boxesRef.current }),
        fromWidth: pageWidthRef.current
      }
      if (idle.current !== null) window.clearTimeout(idle.current)
      idle.current = window.setTimeout(() => {
        idle.current = null
        const shown = preview.current
        preview.current = null
        if (!shown) return
        if (shown.zoom === zoomRef.current) {
          // A pinch that came back to where it started has nothing to commit.
          element.style.transform = ''
          element.style.transformOrigin = ''
          pending.current = null
          return
        }
        applyZoom(shown.zoom, pending.current)
      }, PINCH_SETTLE)
    }
    view.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      view.removeEventListener('wheel', onWheel)
      if (idle.current !== null) {
        window.clearTimeout(idle.current)
        idle.current = null
      }
    }
  }, [scroller, applyZoom])

  // The slots are mounted a viewport above and below the reader. One observer
  // for all of them: it reports the two crossings that matter, not every pixel
  // of a scroll, and a page that leaves the margin unmounts its canvas.
  useEffect(() => {
    const element = stack.current
    if (!scroller || !element || !laidOut) return
    const observer = new IntersectionObserver(
      (entries) => {
        setMounted((previous) => {
          let next: Set<number> | null = null
          for (const entry of entries) {
            const page = Number((entry.target as HTMLElement).dataset.page)
            if (!Number.isInteger(page) || page < 1) continue
            if (entry.isIntersecting === previous.has(page)) continue
            next ??= new Set(previous)
            if (entry.isIntersecting) next.add(page)
            else next.delete(page)
          }
          return next ?? previous
        })
      },
      { root: scroller, rootMargin: OVERSCAN }
    )
    for (const slot of Array.from(element.children)) observer.observe(slot)
    return () => observer.disconnect()
  }, [scroller, laidOut])

  // The head's page number follows the scroll, on the frame the browser paints
  // rather than on every scroll event. The offset is measured from the stack,
  // so the scroller's own top padding cannot shift the page boundary.
  useEffect(() => {
    if (!scroller || !laidOut) return
    let frame = 0
    const update = () => {
      frame = 0
      const element = stack.current
      if (!element) return
      // A pinch scales the stack with a transform; the page under the viewport
      // is still the untransformed box, so use the measured origin while a
      // preview is up instead of the scaled rect.
      const top = preview.current
        ? scroller.scrollTop - geometry.current.y
        : element.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      // The page in the middle of the viewport is the one the reader is on: a
      // quote jump centres its passage there, and a page jump puts the page's top
      // at the top. The top edge alone sits in the gap above a page, or on the
      // previous page's last sliver when the last page cannot reach the top.
      setCurrent(
        pageAtScroll({ scrollTop: -top + scroller.clientHeight / 2, pages: boxes })
      )
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    update()
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [scroller, laidOut, boxes])

  useEffect(() => {
    onPage(numPages > 0 ? { page: Math.min(current, numPages), pages: numPages } : null)
  }, [current, numPages, onPage])

  if (failure)
    return (
      <article className="file-sheet">
        <p className="file-error">{failure}</p>
      </article>
    )

  return (
    <div className="pdf-pages" ref={pages}>
      <div className="doc-fit pdf-fit" ref={ruler} aria-hidden="true" />
      <div
        className="pdf-stack"
        ref={stack}
        style={
          {
            width: pageWidth > 0 ? `${pageWidth}px` : undefined,
            marginLeft: pageWidth > 0 ? `${origin}px` : undefined,
            ['--pdf-gap' as string]: `${gap}px`
          } as CSSProperties
        }
      >
        {laidOut &&
          pdf &&
          boxes.map((box, index) => {
            const page = index + 1
            return (
              <div
                key={page}
                className="pdf-page"
                data-page={page}
                // The slot is the placeholder and the page: its height is the
                // same number the scroll arithmetic uses, so they cannot drift.
                style={{ height: `${box.height}px` }}
              >
                {mounted.has(page) && (
                  <>
                    <PageCanvas
                      pdf={pdf}
                      page={page}
                      width={pageWidth}
                      paper={paper}
                      onRatio={noteRatio}
                    />
                    <PageTextLayer pdf={pdf} page={page} width={pageWidth} />
                  </>
                )}
                {wash?.page === page && (
                  <div
                    key={wash.token}
                    className={`pdf-jump-wash${wash.pageOnly ? ' is-page' : ''}${
                      wash.fading ? ' is-fading' : ''
                    }`}
                    aria-hidden="true"
                  >
                    {!wash.pageOnly &&
                      wash.rects.map((rect, index) => (
                        <span
                          key={index}
                          style={{
                            left: `${rect.left}px`,
                            top: `${rect.top}px`,
                            width: `${rect.width}px`,
                            height: `${rect.height}px`
                          }}
                        />
                      ))}
                  </div>
                )}
              </div>
            )
          })}
      </div>
      {contentWidth > 0 && pageWidth > contentWidth && (
        <div
          className="doc-tail"
          aria-hidden="true"
          style={{ marginLeft: `${origin + pageWidth}px` }}
        />
      )}
    </div>
  )
}

type PdfRef = Parameters<PdfDocument['getPageIndex']>[0]

function pageOfDestination(
  document: PdfDocument,
  destination: unknown
): Promise<number | null> | number | null {
  if (typeof destination === 'number' && Number.isInteger(destination)) return destination + 1
  if (typeof destination === 'string')
    return document
      .getDestination(destination)
      .then((resolved: unknown) => pageOfDestination(document, resolved))
      .catch(() => null)
  if (!Array.isArray(destination) || destination.length === 0) return null
  const ref = destination[0]
  if (typeof ref === 'number' && Number.isInteger(ref)) return ref + 1
  if (ref && typeof ref === 'object') {
    return document
      .getPageIndex(ref as PdfRef)
      .then((index: number) => index + 1)
      .catch(() => null)
  }
  return null
}

/**
 * Flatten pdf.js's outline tree into the rows the head's 目录 shows.
 *
 * The tree order is the document order; a child is indented under its parent.
 * A node whose destination cannot be resolved keeps its children (they may
 * still point at pages) but has no row of its own.
 */
async function outlineOf(document: PdfDocument): Promise<PdfOutlineItem[]> {
  const raw = await document.getOutline()
  if (!raw?.length) return []
  const rows: PdfOutlineItem[] = []
  const walk = async (nodes: typeof raw, depth: number): Promise<void> => {
    for (const node of nodes) {
      const title = typeof node.title === 'string' ? node.title.trim() : ''
      if (title) {
        const page = await pageOfDestination(document, node.dest)
        if (page) rows.push({ title, page, depth })
      }
      if (node.items?.length) await walk(node.items, depth + 1)
    }
  }
  await walk(raw, 0)
  return rows
}

/**
 * One page's canvas. It is mounted only inside the overscan, so the effect's
 * lifetime is the page's lifetime on screen: leaving the range cancels a render
 * in flight and the canvas is dropped with the component.
 *
 * The canvas fills its slot with CSS, not with an inline pixel size: when a
 * zoom changes the slot, the previous bitmap stretches to the new page until
 * the full-resolution render replaces it, instead of leaving blank paper.
 */
function PageCanvas({
  pdf,
  page,
  width,
  paper,
  onRatio
}: {
  pdf: OpenPdf
  page: number
  width: number
  paper: string | undefined
  onRatio: (page: number, ratio: number) => void
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const element = canvas.current
    if (!element || !(width > 0)) return
    let live = true
    let task: PdfRenderTask | undefined
    void (async () => {
      let proxy: PdfPage
      try {
        proxy = await pdf.document.getPage(page)
      } catch {
        return
      }
      if (!live) return
      const base = proxy.getViewport({ scale: 1 })
      if (!(base.width > 0) || !(base.height > 0)) return
      onRatio(page, base.height / base.width)
      // Fit-width: the page's CSS height follows its own viewport, so a rotated
      // or differently sized page keeps the shape pdf.js gives it.
      const viewport = proxy.getViewport({ scale: width / base.width })
      // A page larger than the caps loses device pixels, never content:
      // limitCanvas lowers both scales to the largest the limits allow.
      const output = new pdf.pdfjs.OutputScale()
      output.limitCanvas(viewport.width, viewport.height, MAX_CANVAS_PIXELS, MAX_CANVAS_EDGE)
      // Render into a detached canvas first. Resizing the visible one would
      // clear its pixels on the spot; keeping the old bitmap until the new one
      // is finished means a zoom never shows a blank page, and swapping the
      // pixels is one synchronous draw inside a task, so no frame sees the gap.
      const target = document.createElement('canvas')
      target.width = Math.max(1, Math.round(viewport.width * output.sx))
      target.height = Math.max(1, Math.round(viewport.height * output.sy))
      try {
        task = proxy.render({
          canvas: target,
          viewport,
          transform: [output.sx, 0, 0, output.sy, 0, 0],
          background: paper,
          // An annotation layer is out of scope in this stage; drawing form
          // widgets the reader cannot click would be a picture of an input.
          annotationMode: pdf.pdfjs.AnnotationMode.DISABLE
        })
        await task.promise
        if (!live) return
        element.width = target.width
        element.height = target.height
        element.getContext('2d')?.drawImage(target, 0, 0)
      } catch {
        // A cancelled render is a page that left the viewport or a zoom that
        // moved on, not a failure.
      }
    })()
    return () => {
      live = false
      task?.cancel()
    }
  }, [pdf, page, width, paper, onRatio])

  return <canvas ref={canvas} className="pdf-canvas" role="img" aria-label={`第 ${page} 页`} />
}

/**
 * One page's text, laid over its canvas.
 *
 * The layer is what makes a PDF readable the way a text file is: the selection,
 * copy and the quote chip all come from real text, not from pixels. Only pages
 * inside the same overscan as the canvas get one, and a new width cancels the
 * old layer and rebuilds against the new viewport, so the spans always sit on
 * the glyphs they describe.
 *
 * pdf.js's TextLayer writes one span per text item; `buildPageText` reads the
 * same items in the same order, which is what lets a DOM range become a
 * `pdfText` locator. The positioning contract (the scale variables, the
 * transparent spans and their transform) follows pdf.js's own viewer
 * stylesheet, Apache-2.0.
 */
function PageTextLayer({ pdf, page, width }: { pdf: OpenPdf; page: number; width: number }) {
  const layer = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const element = layer.current
    if (!element || !(width > 0)) return
    let live = true
    let task: { cancel(): void } | undefined
    // A width change reuses this node; the spans of the old viewport must not
    // stay in the DOM while the new ones are being laid out.
    element.replaceChildren()
    void (async () => {
      let proxy: PdfPage
      try {
        proxy = await pdf.document.getPage(page)
      } catch {
        return
      }
      if (!live) return
      const base = proxy.getViewport({ scale: 1 })
      if (!(base.width > 0)) return
      const viewport = proxy.getViewport({ scale: width / base.width })
      element.style.setProperty('--total-scale-factor', String(viewport.scale))
      let content: Awaited<ReturnType<PdfPage['getTextContent']>>
      try {
        content = await proxy.getTextContent()
      } catch {
        return
      }
      if (!live) return
      // The layer's spans must carry the same page text the index and the
      // quote use: normalise the items once, before pdf.js measures and writes
      // them, so the glyphs stay on the canvas and the offsets stay valid.
      const items = normalizeTextItems(content.items as unknown as TextItem[])
      const textLayer = new pdf.pdfjs.TextLayer({
        textContentSource: { ...content, items } as typeof content,
        container: element,
        viewport
      })
      task = textLayer
      try {
        await textLayer.render()
      } catch {
        // A cancelled render is a page that left the viewport or a new width;
        // the cleanup below has already emptied the layer.
        return
      }
      if (!live) return
      element.dataset.page = String(page)
      registerPdfLayer(element, {
        page,
        pageText: buildPageText(items),
        divs: textLayer.textDivs
      })
    })()
    return () => {
      live = false
      releasePdfLayer(element)
      task?.cancel()
      element.replaceChildren()
    }
  }, [pdf, page, width])

  return <div ref={layer} className="pdf-text-layer" data-findable="" data-page={page} />
}
