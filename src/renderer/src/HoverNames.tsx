import { useEffect, useRef, useState } from 'react'

/**
 * One delayed name for every icon-only control. A native `title` opens at the
 * pointer within a frame and cannot be styled; this waits half a second, follows
 * the same paper-and-ink palette as the rest of the app, and stays out of the
 * accessibility tree because the control already has an `aria-label`.
 */
const DELAY = 500

interface Tip {
  text: string
  x: number
  y: number
  below: boolean
}

export function HoverNames() {
  const [tip, setTip] = useState<Tip | null>(null)
  const timer = useRef<number | null>(null)
  const target = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const clear = () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = null
      target.current = null
      setTip(null)
    }

    const show = (element: HTMLElement) => {
      const text = element.dataset.name?.trim()
      if (!text) return
      target.current = element
      timer.current = window.setTimeout(() => {
        timer.current = null
        if (!element.isConnected || !element.dataset.name) return
        const rect = element.getBoundingClientRect()
        // Near the top of the window there is no room above the control.
        const below = rect.top < 42
        setTip({
          text,
          x: Math.min(Math.max(rect.left + rect.width / 2, 44), window.innerWidth - 44),
          y: below ? rect.bottom + 7 : rect.top - 7,
          below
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

  if (!tip) return null
  return (
    <div
      className={`name-tip${tip.below ? ' is-below' : ''}`}
      style={{ left: tip.x, top: tip.y }}
      role="tooltip"
    >
      {tip.text}
    </div>
  )
}
