import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { placeNameTip, type Anchor, type TipPlacement } from './nameTip'
import { exitMs, useHeld } from './pop'
import { watchTransients } from './transient'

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
  /** The control sits on a top band of the window, so its name opens below. */
  preferBelow: boolean
}

/**
 * The tip's two painted states.
 *
 * A name has to be in the document before it can be placed — its width decides
 * where it goes — and `Presence` only mounts what it is given, so the entrance
 * and the departure are a `data-phase` attribute the sheet's rule reads. The
 * phases are: `enter` (mounted at the closed shape, transition still off, so
 * the first paint is the frame it starts from), `open` (the transition is on),
 * `exit` (on, back at the closed shape), `gone` (the caller unmounts it).
 *
 * Closing during the entrance goes straight to `exit`: the transition is
 * already on, so the tip leaves from wherever the fade had got to.
 */
type Phase = 'enter' | 'open' | 'exit' | 'gone'

function usePhase(live: boolean): Phase {
  const [phase, setPhase] = useState<Phase>(live ? 'enter' : 'gone')

  useEffect(() => {
    if (live) {
      setPhase('enter')
      // The first frame paints the closed shape; the second switches the
      // transition on with two values for the browser to interpolate.
      let second = 0
      const first = window.requestAnimationFrame(() => {
        second = window.requestAnimationFrame(() => setPhase('open'))
      })
      return () => {
        window.cancelAnimationFrame(first)
        window.cancelAnimationFrame(second)
      }
    }
    let timer = 0
    setPhase((current) => {
      if (current === 'gone') return current
      timer = window.setTimeout(() => setPhase('gone'), exitMs(false))
      return 'exit'
    })
    return () => window.clearTimeout(timer)
  }, [live])

  return phase
}

export function HoverNames() {
  const [tip, setTip] = useState<Tip | null>(null)
  const [placed, setPlaced] = useState<TipPlacement | null>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | null>(null)
  const target = useRef<HTMLElement | null>(null)
  // The departure is a fade, so the node outlives the decision to dismiss it:
  // the words and the box are held for one exit while the phase runs out.
  const phase = usePhase(tip !== null)
  const shown = useHeld(tip, exitMs(false))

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
        // The tip is a deferred show, so it reads everything again at fire time:
        // the press that dismissed it, a control that went away, a rename that
        // changed the label, and a window that no longer has the focus. Trusting
        // what the hover saw half a second ago is what can pop a tip onto a
        // button the reader has already left.
        if (!element.isConnected || !document.hasFocus()) return
        const current = element.dataset.name?.trim()
        if (!current || current !== text) return
        const rect = element.getBoundingClientRect()
        // The control scrolled out from under the tip: nothing to point at.
        if (rect.bottom <= 0 || rect.top >= window.innerHeight) return
        if (rect.right <= 0 || rect.left >= window.innerWidth) return
        setPlaced(null)
        setTip({
          text,
          anchor: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
          // Above a control in the editor's bar or the page's head there is
          // chrome, not page: the name belongs over the content below it.
          preferBelow: element.closest('.we-bar, .page-head') !== null
        })
      }, DELAY)
    }

    // Escape is the one key that ends a tip; any other key means the reader is
    // doing something else and the tip would be in the way.
    const onKeyDown = (event: KeyboardEvent) => {
      if (!tipRef.current) return
      if (event.key !== 'Escape') return
      clear()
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

    // Any press ends the hover it belonged to, and so does the opening of a
    // popover: the reader is now looking at that, not at the button's name. The
    // window losing focus ends it too, since a tip on an unfocused window
    // points at nothing.
    const watching = watchTransients(clear)
    document.addEventListener('pointerover', onOver)
    document.addEventListener('pointerout', onOut)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onBlur)
    document.addEventListener('pointerdown', clear, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('scroll', clear, true)
    window.addEventListener('resize', clear)
    window.addEventListener('blur', clear)
    return () => {
      clear()
      watching()
      document.removeEventListener('pointerover', onOver)
      document.removeEventListener('pointerout', onOut)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onBlur)
      document.removeEventListener('pointerdown', clear, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('scroll', clear, true)
      window.removeEventListener('resize', clear)
      window.removeEventListener('blur', clear)
    }
  }, [])

  // The tip is laid out once out of sight, then placed with its real size: a
  // label that reads `展开对话列表` is wider than one that reads `笔记`.
  useLayoutEffect(() => {
    // `phase` is in the list because the node is not in the document until the
    // entrance has started: a name that is measured on the render it arrives in
    // would be measured before it exists.
    if (!shown || placed || !tipRef.current) return
    const darwin = document.documentElement.dataset.platform === 'darwin'
    setPlaced(
      placeNameTip({
        anchor: shown.anchor,
        tipWidth: tipRef.current.offsetWidth,
        tipHeight: tipRef.current.offsetHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        dragRegionHeight: darwin ? MAC_DRAG : 0,
        trafficLights: darwin ? MAC_LIGHTS : null,
        preferBelow: shown.preferBelow
      })
    )
  }, [shown, placed, phase])

  if (!shown || phase === 'gone') return null
  const style = placed
    ? { left: placed.x, top: placed.y }
    : { left: 0, top: 0, visibility: 'hidden' as const }
  return (
    <div
      ref={tipRef}
      className="name-tip"
      data-phase={phase}
      style={style}
      role="tooltip"
    >
      {shown.text}
    </div>
  )
}
