import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

export interface TipContent {
  /** What the pointer is on: a date, an answer number, a model. */
  title: string
  rows: { label: string; value: string; /** Series color, shown as a short line key. */ color?: string }[]
}

export interface TipState extends TipContent {
  /** Container-relative px of the thing being pointed at. */
  x: number
  y: number
}

/**
 * One tooltip per chart, plus the container's width: SVG charts are drawn at
 * real pixels so text never scales. `show` takes container-relative coordinates
 * so the same hook serves SVG charts (which know their own geometry) and HTML
 * bars (which only know the pointer).
 */
export function useChartTip<T extends HTMLElement>(initialWidth = 640) {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(initialWidth)
  const [tip, setTip] = useState<TipState | null>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const read = () => setWidth(Math.max(120, Math.floor(element.clientWidth)))
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const show = useCallback((x: number, y: number, content: TipContent) => setTip({ x, y, ...content }), [])
  const hide = useCallback(() => setTip(null), [])
  /** Pointer position relative to the container. */
  const point = useCallback((event: ReactPointerEvent | { clientX: number; clientY: number }) => {
    const rect = ref.current?.getBoundingClientRect()
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) }
  }, [])
  return { ref, width, tip, show, hide, point }
}
