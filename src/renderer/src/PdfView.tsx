import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DocBinaryFile } from '../../shared/types'
import { openPdf, pdfPaper, type OpenPdf, type PdfPage, type PdfRenderTask } from './pdf'
import {
  pageAtScroll,
  pageBoxes,
  placeFromScroll,
  scrollForPlace,
  type PageBox,
  type PagePlace
} from './pdfScroll'

/**
 * A PDF filling the middle column as a stack of pages.
 *
 * Each page is a sheet of the same paper the file's sheet is, sized to the
 * reading width and the pane, one under another, with the reader's place read
 * from the scroll position. Only the pages near the viewport hold a canvas:
 * a 300-page book keeps three or four page renderings alive, not three hundred,
 * and a page that leaves the range cancels its render and gives its pixels back.
 *
 * The pages are rendered by pdf.js in a worker loaded on demand (`pdf.ts`);
 * this view holds page proxies and canvases, never the document's bytes.
 */

/** A4, for the first frame before page 1's own ratio is read. */
const A4_RATIO = 297 / 210
/** The air between two pages; not after the last one. */
const PAGE_GAP = 24
/** A page canvas may hold 16 MP and 8192 px on an edge (plan 2.7). */
const MAX_CANVAS_PIXELS = 16_000_000
const MAX_CANVAS_EDGE = 8192
/** Mount a page one viewport above and below the one on screen. */
const OVERSCAN = '100% 0px'

const UNREADABLE = 'PDF 读不出来：文件可能已损坏'
const LOCKED = 'PDF 有密码：先解除密码再打开'

/** What the file's head shows: the page at the top, and the page count. */
export interface PdfPageState {
  page: number
  pages: number
}

/** A document that needed a password is a state of that file, not of the app. */
function failureOf(error: unknown): string {
  const name = (error as { name?: string } | null)?.name
  return name === 'PasswordException' ? LOCKED : UNREADABLE
}

export function PdfView({
  file,
  scroller,
  onPage
}: {
  file: DocBinaryFile
  /** The file's scroll container; the stack's viewport is measured in it. */
  scroller: HTMLDivElement | null
  onPage: (state: PdfPageState | null) => void
}) {
  const stack = useRef<HTMLDivElement | null>(null)
  // The width the slots were last laid out at, the boxes they were laid out
  // with, and the place to put back when a new width changes every page.
  const laidWidth = useRef(0)
  const boxesRef = useRef<PageBox[]>([])
  const keep = useRef<{ place: PagePlace; scrollTop: number } | null>(null)
  const [pdf, setPdf] = useState<OpenPdf | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [ratios, setRatios] = useState<ReadonlyMap<number, number>>(() => new Map())
  const [mounted, setMounted] = useState<ReadonlySet<number>>(() => new Set())
  const [current, setCurrent] = useState(1)
  // The page width is the reading column capped by the pane; both are CSS, so
  // the stack is measured instead of re-deriving --col and the scroller's inset.
  const [width, setWidth] = useState(0)
  // The paper is one token with one value in both themes, so it is read once.
  const paper = useMemo(() => pdfPaper(), [])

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

  // Where the reader is in the stack right now, before a resize rewrites the
  // heights of every page. The boxes are the ones still in the DOM.
  const capturePlace = useCallback(() => {
    const element = stack.current
    if (!scroller || !element) return
    // Nothing laid out yet means there is no place to keep.
    if (!boxesRef.current.length) return
    const offset = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    keep.current = {
      place: placeFromScroll({ scrollTop: -offset, pages: boxesRef.current }),
      scrollTop: scroller.scrollTop
    }
  }, [scroller])

  // The stack's width is the page width: the reading column, or the pane when
  // it is narrower. A changed window or reading width changes every page, so
  // the slots and their canvases follow this one measurement.
  useEffect(() => {
    const element = stack.current
    if (!element) return
    const measure = () => {
      const next = element.clientWidth
      const previous = laidWidth.current
      if (next === previous) return
      laidWidth.current = next
      // The first width arrives before the document, when there is no place
      // to keep; every later one changes the height of every page.
      if (previous > 0) capturePlace()
      setWidth(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [capturePlace])

  // Page slots exist before their canvases: a placeholder is the page's paper
  // at the first page's ratio, and every page that has been seen keeps its own
  // ratio so a mixed-size document does not move under the reader.
  const boxes = useMemo(() => {
    if (numPages === 0) return []
    const fallback = ratios.get(1) ?? A4_RATIO
    const shape = Array.from({ length: numPages }, (_, index) => ratios.get(index + 1) ?? fallback)
    return pageBoxes({ width, gap: PAGE_GAP, ratios: shape })
  }, [numPages, ratios, width])
  const laidOut = width > 0 && numPages > 0

  // Ratio corrections and width changes run through `boxes`; the ref is what a
  // capture taken before the DOM changed must read.
  useLayoutEffect(() => {
    boxesRef.current = boxes
  }, [boxes])

  // Fit-width changed every page's height. The reader was on a page and a
  // fraction of it, not at a pixel: put that place back at the top edge, unless
  // the reader scrolled between the capture and this frame.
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
      const top = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      setCurrent(pageAtScroll({ scrollTop: -top, pages: boxes }))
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
    <div className="pdf-pages" ref={stack}>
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
                <PageCanvas
                  pdf={pdf}
                  page={page}
                  width={width}
                  paper={paper}
                  onRatio={noteRatio}
                />
              )}
            </div>
          )
        })}
    </div>
  )
}

/**
 * One page's canvas. It is mounted only inside the overscan, so the effect's
 * lifetime is the page's lifetime on screen: leaving the range cancels a render
 * in flight and the canvas is dropped with the component.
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
      element.width = Math.max(1, Math.round(viewport.width * output.sx))
      element.height = Math.max(1, Math.round(viewport.height * output.sy))
      element.style.width = `${viewport.width}px`
      element.style.height = `${viewport.height}px`
      try {
        task = proxy.render({
          canvas: element,
          viewport,
          transform: [output.sx, 0, 0, output.sy, 0, 0],
          background: paper,
          // An annotation layer is out of scope in this stage; drawing form
          // widgets the reader cannot click would be a picture of an input.
          annotationMode: pdf.pdfjs.AnnotationMode.DISABLE
        })
        await task.promise
      } catch {
        // A cancelled render is a page that left the viewport, not a failure.
      }
    })()
    return () => {
      live = false
      task?.cancel()
    }
  }, [pdf, page, width, paper, onRatio])

  return <canvas ref={canvas} className="pdf-canvas" role="img" aria-label={`第 ${page} 页`} />
}
