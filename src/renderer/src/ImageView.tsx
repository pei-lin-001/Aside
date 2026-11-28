import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject
} from 'react'
import type { DocBinaryFile } from '../../shared/types'
import { recallZoom, rememberZoom } from './scrollMemory'
import { useZoomKeys } from './useZoomKeys'
import {
  anchorScroll,
  clampZoom,
  pageOrigin,
  pinchZoom,
  zoomIn,
  zoomOut,
  type ZoomControl,
  type ZoomPoint
} from './zoom'

/**
 * One image of the reader's project, laid on the file's sheet.
 *
 * The image is the document, so it sits on the PDF paper rather than on the
 * app's raised sheet: a transparent PNG shows the warm paper in both themes,
 * and no checkerboard is drawn under it. Fit is width only: at zoom 1 a wide
 * picture shrinks to the reading column and a small one keeps its natural size
 * in the middle of the sheet. Zoom widens it around the reader's cursor or the
 * viewport centre; once the sheet is wider than the pane the file scrolls
 * sideways.
 *
 * There is no canvas here, so the pinch can resize the image on every event:
 * the browser rescales the decoded bitmap and the scroll is put back around
 * the anchor in the same frame. The header's percentage therefore moves with
 * the gesture.
 */

export interface ImageSize {
  width: number
  height: number
}

/** The sheet's paper margin around the image; a constant, not scaled. */
const IMAGE_PAD = 32

/** The image point the reader is looking at, as a fraction of the image. */
interface ImageAnchor {
  /** The reader's eye, from the scroller's client top-left. */
  point: ZoomPoint
  /** The same point as a fraction of the image's width / height. */
  x: number
  y: number
}

const fraction = (value: number): number =>
  !Number.isFinite(value) ? 0.5 : Math.min(1, Math.max(0, value))

export function ImageView({
  file,
  scroller,
  memoryKey,
  control,
  onSize,
  onZoom
}: {
  file: DocBinaryFile
  /** The file's scroll container; pan and pinch both happen in it. */
  scroller: HTMLDivElement | null
  /** The file's key in the session's zoom memory. */
  memoryKey: string
  /** The head's zoom control; the view owns the anchors and the scroll. */
  control: RefObject<ZoomControl | null>
  /** The image's natural pixel size, for the head; null while it is unknown. */
  onSize?: (size: ImageSize | null) => void
  onZoom: (zoom: number) => void
}) {
  const image = useRef<HTMLImageElement | null>(null)
  const frame = useRef<HTMLDivElement | null>(null)
  const ruler = useRef<HTMLDivElement | null>(null)
  const [failed, setFailed] = useState(false)
  const [natural, setNatural] = useState<ImageSize | null>(null)
  const [fitWidth, setFitWidth] = useState(0)
  // The scroll content's width: the pane, without its padding.
  const [contentWidth, setContentWidth] = useState(0)
  const [zoom, setZoomState] = useState(() => recallZoom(memoryKey))

  const zoomRef = useRef(zoom)
  const pending = useRef<ImageAnchor | null>(null)

  // The image's fit width: its natural width, capped by the sheet's content
  // width, which is the reading column or the pane minus the paper margin.
  const imageFit = natural ? Math.min(natural.width, fitWidth) : 0
  const imageWidth = imageFit * zoom
  // The page is the sheet's content: fit width × zoom, exactly like a PDF
  // page, with a fixed paper margin around it. At zoom < 1 the whole page is
  // narrower and centres; a small image is centred inside that page's width.
  const pageContent = fitWidth * zoom
  const sheetWidth = fitWidth > 0 ? Math.max(pageContent, imageWidth) + IMAGE_PAD * 2 : 0
  // The sheet is the page: its left follows the same rule as a PDF page. At
  // fit it sits where the text sheet sits; as it grows it slides left until it
  // is pinned to the content's edge, then only the right side gains width.
  const sheetOrigin = sheetWidth > 0 ? pageOrigin({ contentWidth, pageWidth: sheetWidth }) : 0

  useLayoutEffect(() => {
    zoomRef.current = zoom
  }, [zoom])

  // Another file replaces this one: its dimensions must not stay in the head.
  useEffect(() => () => onSize?.(null), [onSize])

  useEffect(() => {
    onZoom(zoom)
  }, [zoom, onZoom])

  // The sheet's first width is set before the first paint, so the paper does
  // not flash at the pane's full width; later resizes need the observer.
  useLayoutEffect(() => {
    const element = ruler.current
    const frameElement = frame.current
    if (!element) return
    if (frameElement) {
      const content = frameElement.clientWidth
      setContentWidth((previous) => (previous === content ? previous : content))
    }
    const next = element.clientWidth
    if (next > 0) setFitWidth((previous) => (next === previous ? previous : next))
  }, [])

  useEffect(() => {
    const element = ruler.current
    if (!element) return
    const measure = () => {
      const frameElement = frame.current
      if (frameElement) {
        const content = frameElement.clientWidth
        setContentWidth((previous) => (previous === content ? previous : content))
      }
      const next = element.clientWidth
      setFitWidth((previous) => (next === previous ? previous : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (frame.current) observer.observe(frame.current)
    return () => observer.disconnect()
  }, [])

  const clearPending = useCallback(() => {
    pending.current = null
  }, [])

  const applyZoom = useCallback(
    (next: number, anchor: ImageAnchor | null) => {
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

  /** The viewport centre, as a fraction of the image (clamped to its edges). */
  const centreAnchor = useCallback((): ImageAnchor | null => {
    const view = scroller
    const element = image.current
    if (!view || !element) return null
    const sRect = view.getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    if (!(rect.width > 0) || !(rect.height > 0)) return null
    const point = { x: view.clientWidth / 2, y: view.clientHeight / 2 }
    return {
      point,
      x: fraction((point.x - (rect.left - sRect.left)) / rect.width),
      y: fraction((point.y - (rect.top - sRect.top)) / rect.height)
    }
  }, [scroller])

  const step = useCallback(
    (direction: 1 | -1) => {
      clearPending()
      applyZoom(
        direction > 0 ? zoomIn(zoomRef.current) : zoomOut(zoomRef.current),
        centreAnchor()
      )
    },
    [applyZoom, centreAnchor, clearPending]
  )

  const fit = useCallback(() => {
    clearPending()
    applyZoom(1, centreAnchor())
  }, [applyZoom, centreAnchor, clearPending])

  useEffect(() => {
    control.current = { step, fit }
    return () => {
      if (control.current) control.current = null
    }
  }, [control, step, fit])

  useZoomKeys({ step, fit })

  // Put the anchored fraction of the image back under the reader's eye after
  // the new width is laid out. The image's own rect is the content origin, so
  // a sheet that grew or re-centred is already accounted for.
  useLayoutEffect(() => {
    const anchor = pending.current
    if (!anchor || !scroller) return
    pending.current = null
    const element = image.current
    if (!element) return
    const sRect = scroller.getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    if (!(rect.width > 0) || !(rect.height > 0)) return
    const origin = {
      x: rect.left - sRect.left + scroller.scrollLeft,
      y: rect.top - sRect.top + scroller.scrollTop
    }
    const target = anchorScroll({
      point: anchor.point,
      origin,
      inside: { x: anchor.x * rect.width, y: anchor.y * rect.height }
    })
    scroller.scrollLeft = target.x
    scroller.scrollTop = target.y
  }, [zoom, fitWidth, natural, scroller])

  // The image has no bitmap to re-render, so the pinch resizes it at once and
  // the layout effect above keeps the anchored point still in the same frame.
  useEffect(() => {
    const view = scroller
    if (!view) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.defaultPrevented) return
      event.preventDefault()
      const element = image.current
      if (!element) return
      const rect = element.getBoundingClientRect()
      if (!(rect.width > 0) || !(rect.height > 0)) return
      const sRect = view.getBoundingClientRect()
      const anchor: ImageAnchor = {
        point: { x: event.clientX - sRect.left, y: event.clientY - sRect.top },
        x: fraction((event.clientX - rect.left) / rect.width),
        y: fraction((event.clientY - rect.top) / rect.height)
      }
      applyZoom(pinchZoom(zoomRef.current, event.deltaY, event.deltaMode), anchor)
    }
    view.addEventListener('wheel', onWheel, { passive: false })
    return () => view.removeEventListener('wheel', onWheel)
  }, [scroller, applyZoom])

  return (
    <>
      <div className="doc-fit" ref={frame} aria-hidden="true" />
      <div className="doc-fit image-fit" ref={ruler} aria-hidden="true" />
      <article
        className="file-sheet file-image"
        style={
          {
            width: sheetWidth > 0 ? `${sheetWidth}px` : undefined,
            marginLeft: `${sheetOrigin}px`,
            marginRight: 0
          } as CSSProperties
        }
      >
        {failed ? (
          <p className="file-error">图片读不出来：换一张试试</p>
        ) : (
          <img
            ref={image}
            src={file.url}
            alt=""
            draggable={false}
            style={{ width: imageWidth > 0 ? `${imageWidth}px` : undefined }}
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget
              if (!(naturalWidth > 0) || !(naturalHeight > 0)) return
              setNatural({ width: naturalWidth, height: naturalHeight })
              onSize?.({ width: naturalWidth, height: naturalHeight })
            }}
            onError={() => setFailed(true)}
          />
        )}
      </article>
      {contentWidth > 0 && sheetWidth > contentWidth && (
        <div
          className="doc-tail"
          aria-hidden="true"
          style={{ marginLeft: `${sheetOrigin + sheetWidth}px` }}
        />
      )}
    </>
  )
}
