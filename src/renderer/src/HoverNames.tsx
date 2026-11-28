import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { placeNameTip, type Anchor, type TipPlacement } from './nameTip'

/**
 * One delayed name for every icon-only control. A native `title` opens at the
 * pointer within a frame and cannot be styled; this waits half a second, follows
 * the same paper-and-ink palette as the rest of the app, and stays out of the
 * accessibility tree because the control already has an `aria-label`.
 */
const DELAY = 500
/** The band the window is dragged by on macOS, including the traffic lights. */
const MAC_DRAG = 40
const MAC_LIGHTS = { x: 0, y: 0, w: 80, h: 40 }

interface Tip {
  text: string
  anchor: Anchor
}

export function HoverNames() {
  const [tip, setTip] = useState<Tip | null>(null)
  const [placed, setPlaced] = useState<TipPlacement | null>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | null>(null)
  const target = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const clear = () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = null
      target.current = null
      setTip(null)
      setPlaced(null)
    }

    const show = (element: HTMLElement) => {
      const text = element.dataset.name?.trim()
      if (!text) return
      target.current = element
      timer.current = window.setTimeout(() => {
        timer.current = null
        if (!element.isConnected || !element.dataset.name) return
        const rect = element.getBoundingClientRect()
        setPlaced(null)
        setTip({
          text,
          anchor: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        })
      }, DELAY)
    }

    const named = (node: EventTarget | null) =>
      node instanceof Element ? node.closest<HTMLElement>('[data-name]') : null

    const onOver = (event: PointerEvent) => {
      const next = named(event.target)
      if (!next || next === target.current) return
      clear()
      show(next)
    }

    const onOut = (event: PointerEvent) => {
      const current = target.current
      if (!current) return
      const to = event.relatedTarget
      if (to instanceof Node && current.contains(to)) return
      clear()
    }

    const onFocus = (event: FocusEvent) => {
      const next = named(event.target)
      if (!next) return
      clear()
      show(next)
    }

    const onBlur = (event: FocusEvent) => {
      const current = target.current
      const to = event.relatedTarget
      if (current && to instanceof Node && current.contains(to)) return
      if (current) clear()
    }

    document.addEventListener('pointerover', onOver)
    document.addEventListener('pointerout', onOut)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onBlur)
    document.addEventListener('pointerdown', clear)
    window.addEventListener('scroll', clear, true)
    window.addEventListener('resize', clear)
    return () => {
      clear()
      document.removeEventListener('pointerover', onOver)
      document.removeEventListener('pointerout', onOut)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onBlur)
      document.removeEventListener('pointerdown', clear)
      window.removeEventListener('scroll', clear, true)
      window.removeEventListener('resize', clear)
    }
  }, [])

  // The tip is laid out once out of sight, then placed with its real size: a
  // label that reads `展开对话列表` is wider than one that reads `笔记`.
  useLayoutEffect(() => {
    if (!tip || placed || !tipRef.current) return
    const darwin = document.documentElement.dataset.platform === 'darwin'
    setPlaced(
      placeNameTip({
        anchor: tip.anchor,
        tipWidth: tipRef.current.offsetWidth,
        tipHeight: tipRef.current.offsetHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        dragRegionHeight: darwin ? MAC_DRAG : 0,
        trafficLights: darwin ? MAC_LIGHTS : null
      })
    )
  }, [tip, placed])

  if (!tip) return null
  const style = placed
    ? { left: placed.x, top: placed.y }
    : { left: 0, top: 0, visibility: 'hidden' as const }
  return (
    <div ref={tipRef} className="name-tip" style={style} role="tooltip">
      {tip.text}
    </div>
  )
}
