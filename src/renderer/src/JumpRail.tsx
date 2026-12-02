import { useEffect, useMemo, useRef, useState } from 'react'
import { useDismiss } from './dismiss'
import { InlineText } from './inlineRender'
import { activeRound, landingTop, SNIPPET_CHARS, threadRounds } from './jumpRounds'
import { prefersReducedMotion } from './motion.ts'
import { useChat } from './store'

/**
 * The rail is anchored to the frame Conversation puts around the scroller, so
 * it stays on the pane's edge while the messages move. `.pane-scroll` is the
 * same scroller Thread follows.
 */
const SCROLLER = '.pane-scroll'
const FRAME = '.pane-frame'
/** A question whose top is this close to the pane's top edge is still in view. */
const TOP_SLACK = 28
/** Where a jump lands a question: near the top, without the bubble touching it. */
const TOP_GAP = 20
/** A landing chases a round that lays out as it arrives; this stops a runaway. */
const LANDING_ATTEMPTS = 20
/** Still this long after the pane and the pointer stop, the ticks stand down. */
const HIDE_AFTER = 700

/** The reader may have asked the system for calm; a jump then simply arrives. */
const reducedMotion = prefersReducedMotion

export function JumpRail({ threadId, voice }: { threadId: string; voice: 'page' | 'margin' }) {
  const session = useChat((s) => s.session)
  const rounds = useMemo(
    () => (session ? threadRounds(session, threadId) : []),
    [session, threadId]
  )
  const rail = useRef<HTMLElement | null>(null)
  // The jump currently correcting itself; a newer one (or unmounting) retires it.
  const landing = useRef(0)
  const activeLanding = useRef(false)
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  // The marks are a reading aid, not furniture: shown while the pointer is in
  // the conversation or the pane is moving, hidden once both have been still.
  // The column keeps its right edge out of the strip they live in
  // (`--note-slot-edge`), so there is always room beside it for them.
  const [shown, setShown] = useState(false)
  const shownRef = useRef(false)
  const hovering = useRef(false)
  const focusing = useRef(false)
  // Read by the measurement, which runs outside React and must see the latest
  // rounds without tearing down and re-attaching on every streamed frame.
  const latest = useRef(rounds)
  latest.current = rounds

  const visible = rounds.length >= 2

  useEffect(() => {
    return () => {
      landing.current += 1
    }
  }, [])

  useEffect(() => {
    const frame = rail.current?.closest<HTMLElement>(FRAME)
    const scroller = frame?.querySelector<HTMLElement>(SCROLLER)
    if (!visible || !frame || !scroller) return

    let hideTimer = 0
    const reveal = () => {
      if (hideTimer) {
        clearTimeout(hideTimer)
        hideTimer = 0
      }
      if (shownRef.current) return
      shownRef.current = true
      setShown(true)
    }
    // A hide already pending is replaced rather than joined: one idle stretch,
    // counted from the last scroll, is what takes the marks away.
    const scheduleHide = () => {
      if (hovering.current || focusing.current) return
      if (hideTimer) clearTimeout(hideTimer)
      hideTimer = window.setTimeout(() => {
        hideTimer = 0
        if (hovering.current || focusing.current) return
        shownRef.current = false
        setShown(false)
      }, HIDE_AFTER)
    }

    const measure = () => {
      // `clientTop` is the border, if any; content offsets start below it.
      const origin = scroller.getBoundingClientRect().top + scroller.clientTop
      // One walk of the pane per measure: a querySelector per round re-walks the
      // whole thread from the top each time, so a long conversation made this
      // quadratic in the round count. The map also keeps the first element for
      // an id, which is what querySelector returned.
      const found = new Map<string, HTMLElement>()
      for (const element of scroller.querySelectorAll<HTMLElement>('[data-node-id]')) {
        const id = element.dataset.nodeId
        if (id && !found.has(id)) found.set(id, element)
      }
      const tops = latest.current.map((round) => {
        const node = found.get(round.id)
        // A round without an element cannot be reached; Infinity leaves it out
        // of the pick without hiding the rounds after it.
        return node
          ? node.getBoundingClientRect().top - origin + scroller.scrollTop
          : Number.POSITIVE_INFINITY
      })
      setActive(activeRound(tops, scroller.scrollTop + TOP_SLACK))
    }

    let frameRequest = 0
    const schedule = () => {
      if (frameRequest) return
      frameRequest = requestAnimationFrame(() => {
        frameRequest = 0
        measure()
      })
    }

    // Measured after paint like Thread does: markdown, KaTeX and figures settle
    // late, so a measurement taken during the change would already be stale.
    const onScroll = () => {
      reveal()
      scheduleHide()
      schedule()
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    // A wheel or a drag while the landing is still chasing a newly laid-out
    // round belongs to the reader: the correction stops where they took over.
    const takeover = () => {
      if (!activeLanding.current) return
      activeLanding.current = false
      landing.current += 1
    }
    scroller.addEventListener('wheel', takeover, { passive: true })
    scroller.addEventListener('pointerdown', takeover, { passive: true })
    // The pointer anywhere in the conversation reveals the marks; they stand
    // down one idle stretch after it leaves. `pointermove` rather than
    // `pointerenter` also covers a pointer that was already inside on mount.
    const onPointerMove = () => {
      hovering.current = true
      reveal()
    }
    const onPointerLeave = () => {
      hovering.current = false
      scheduleHide()
    }
    frame.addEventListener('pointermove', onPointerMove, { passive: true })
    frame.addEventListener('pointerleave', onPointerLeave)
    // The keyboard is a pointer too: tabbing to a tick reveals the rail, or the
    // control would be invisible at the moment it takes focus.
    const onFocusIn = () => {
      focusing.current = true
      reveal()
    }
    const onFocusOut = () => {
      focusing.current = false
      scheduleHide()
    }
    rail.current?.addEventListener('focusin', onFocusIn)
    rail.current?.addEventListener('focusout', onFocusOut)

    const observer = new ResizeObserver(schedule)
    // The pane resizes with the window and the composer; the content grows as
    // the answer does. The blocks before `.thread` (quote, inherited context)
    // move it without changing its own size, so every child is observed.
    observer.observe(scroller)
    for (const child of scroller.children) observer.observe(child)
    // A conversation switch can mount the rail under a pointer that never
    // crossed a boundary: `:hover` is the only evidence there was a move.
    if (frame.matches(':hover')) {
      hovering.current = true
      reveal()
    }
    measure()

    return () => {
      scroller.removeEventListener('scroll', onScroll)
      scroller.removeEventListener('wheel', takeover)
      scroller.removeEventListener('pointerdown', takeover)
      frame.removeEventListener('pointermove', onPointerMove)
      frame.removeEventListener('pointerleave', onPointerLeave)
      rail.current?.removeEventListener('focusin', onFocusIn)
      rail.current?.removeEventListener('focusout', onFocusOut)
      activeLanding.current = false
      landing.current += 1
      observer.disconnect()
      if (hideTimer) clearTimeout(hideTimer)
      if (frameRequest) cancelAnimationFrame(frameRequest)
    }
  }, [visible, threadId])

  // The tick whose card is up. The card belongs to the tick, so the tick is both
  // the trigger and the box the hook watches: it closes once the tick leaves
  // the window, and Escape puts the keyboard back on it.
  const tick = useRef<HTMLButtonElement | null>(null)
  const focusTick = useRef<HTMLButtonElement | null>(null)
  useDismiss({
    open: open !== null,
    setOpen: (next) => {
      if (!next) setOpen(null)
    },
    trigger: tick,
    refocus: focusTick,
    // A card kept up by the pointer is not a menu: a press elsewhere must not
    // close it (the press is how the reader reaches it), and it claims nothing.
    outside: false,
    registry: false,
    closeOnBlur: true,
    closeOffscreen: true
  })

  if (!visible) return null

  const scrollerOf = () =>
    rail.current?.closest<HTMLElement>(FRAME)?.querySelector<HTMLElement>(SCROLLER) ?? null

  /** Scrolls the pane itself; the window never moves, so neither does the rail. */
  const jumpTo = (id: string) => {
    const scroller = scrollerOf()
    if (!scroller) return
    const node = scroller.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`)
    if (!node) return
    const origin = () => scroller.getBoundingClientRect().top + scroller.clientTop
    const want = () =>
      landingTop(scroller.scrollTop, node.getBoundingClientRect().top, origin(), TOP_GAP)
    const token = ++landing.current
    activeLanding.current = true
    scroller.scrollTo({ top: want(), behavior: reducedMotion() ? 'auto' : 'smooth' })

    // A round that was still an estimated box is laid out when it comes into
    // view, and every message above it may settle with it; the first scroll
    // then lands on an offset that no longer exists. Follow the round until its
    // own top is where the tick promised, and stop once the position has been
    // still for two frames. The smooth scroll has already finished; a short
    // correction is eased so it reads as the end of the jump.
    let last = -1
    let quiet = 0
    let attempts = 0
    let eased = 0
    const settle = () => {
      // A session switch can take the round's element out of the document;
      // a detached box measures as zero and would drag the new thread to its top.
      if (token !== landing.current || !node.isConnected) return
      const top = scroller.scrollTop
      if (top !== last) {
        last = top
        quiet = 0
        requestAnimationFrame(settle)
        return
      }
      quiet += 1
      if (quiet < 2) {
        requestAnimationFrame(settle)
        return
      }
      const next = want()
      if (Math.abs(next - top) <= 1 || attempts >= LANDING_ATTEMPTS) {
        activeLanding.current = false
        return
      }
      attempts += 1
      last = -1
      quiet = 0
      // A short correction is eased so the jump ends where the reader was
      // already looking; a long one (a figure, a table, a very wrong estimate)
      // would be another full scroll, so it is placed at once. The calm setting
      // never animates.
      if (Math.abs(next - top) <= scroller.clientHeight && eased < 3 && !reducedMotion()) {
        eased += 1
        scroller.scrollTo({ top: next, behavior: 'smooth' })
      } else {
        scroller.scrollTop = next
      }
      requestAnimationFrame(settle)
    }
    requestAnimationFrame(settle)
  }

  const cardId = (index: number) => `jump-card-${threadId}-${index}`

  return (
    <nav
      className={`jump-rail jump-rail-${voice}${shown ? ' is-shown' : ''}`}
      ref={rail}
      data-landmark="jump-rail"
      aria-label={voice === 'page' ? '主对话快速定位' : '分支快速定位'}
    >
      <div className="jump-rail-ticks">
        {rounds.map((round, index) => {
          const shown = open === round.id
          return (
            <button
              key={round.id}
              ref={(element) => {
                // The card's own tick is the box the hook watches, and the tick
                // that took the keyboard is where Escape goes back to.
                if (shown) {
                  tick.current = element
                  focusTick.current = element
                }
              }}
              type="button"
              className={`jump-tick ${index === active ? 'is-active' : ''}`}
              aria-label={round.title || '这一轮'}
              aria-current={index === active ? 'true' : undefined}
              aria-describedby={shown ? cardId(index) : undefined}
              onClick={(event) => {
                jumpTo(round.id)
                // A pointer click has already read the card; keeping focus would
                // leave it floating while the reader moves on. Keyboard focus
                // stays, or the next jump would need a trip through the tab order.
                if (event.detail > 0) event.currentTarget.blur()
              }}
              // The pointer and the keyboard both open the card. It closes on
              // the pointer leaving, on the tick losing focus, when the tick
              // scrolls out of the window and on Escape — all through the shared
              // hook, which also keeps a card from floating over the next one.
              onMouseEnter={() => setOpen(round.id)}
              onMouseLeave={(event) => {
                if (document.activeElement !== event.currentTarget)
                  setOpen((current) => (current === round.id ? null : current))
              }}
              onFocus={() => setOpen(round.id)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || !shown) return
                event.stopPropagation()
                setOpen(null)
              }}
            >
              {shown && (
                <span className="jump-card" id={cardId(index)} role="tooltip">
                  <span className="jump-card-title">
                    <InlineText text={round.title || '这一轮'} max={80} />
                  </span>
                  {round.snippet && (
                    <span className="jump-card-text">
                      <InlineText text={round.snippet} max={SNIPPET_CHARS} />
                    </span>
                  )}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
