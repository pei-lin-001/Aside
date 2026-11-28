import { useEffect, useMemo, useRef, useState } from 'react'
import { activeRound, threadRounds } from './jumpRounds'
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

/** The reader may have asked the system for calm; a jump then simply arrives. */
const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function JumpRail({ threadId, voice }: { threadId: string; voice: 'page' | 'margin' }) {
  const session = useChat((s) => s.session)
  const rounds = useMemo(
    () => (session ? threadRounds(session, threadId) : []),
    [session, threadId]
  )
  const rail = useRef<HTMLElement | null>(null)
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  // Read by the measurement, which runs outside React and must see the latest
  // rounds without tearing down and re-attaching on every streamed frame.
  const latest = useRef(rounds)
  latest.current = rounds

  const visible = rounds.length >= 2

  useEffect(() => {
    const scroller = rail.current?.closest<HTMLElement>(FRAME)?.querySelector<HTMLElement>(SCROLLER)
    if (!visible || !scroller) return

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

    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    }

    // Measured after paint like Thread does: markdown, KaTeX and figures settle
    // late, so a measurement taken during the change would already be stale.
    scroller.addEventListener('scroll', schedule, { passive: true })
    const observer = new ResizeObserver(schedule)
    // The pane resizes with the window and the composer; the content grows as
    // the answer does. The blocks before `.thread` (quote, inherited context)
    // move it without changing its own size, so every child is observed.
    observer.observe(scroller)
    for (const child of scroller.children) observer.observe(child)
    measure()

    return () => {
      scroller.removeEventListener('scroll', schedule)
      observer.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [visible, threadId])

  if (!visible) return null

  const scrollerOf = () =>
    rail.current?.closest<HTMLElement>(FRAME)?.querySelector<HTMLElement>(SCROLLER) ?? null

  /** Scrolls the pane itself; the window never moves, so neither does the rail. */
  const jumpTo = (id: string) => {
    const scroller = scrollerOf()
    if (!scroller) return
    const node = scroller.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`)
    if (!node) return
    const top =
      scroller.scrollTop +
      node.getBoundingClientRect().top -
      (scroller.getBoundingClientRect().top + scroller.clientTop) -
      TOP_GAP
    scroller.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? 'auto' : 'smooth' })
  }

  const cardId = (index: number) => `jump-card-${threadId}-${index}`

  return (
    <nav
      className={`jump-rail jump-rail-${voice}`}
      ref={rail}
      aria-label={voice === 'page' ? '主对话快速定位' : '分支快速定位'}
    >
      <div className="jump-rail-ticks">
        {rounds.map((round, index) => {
          const shown = open === round.id
          return (
            <button
              key={round.id}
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
              // The pointer and the keyboard both open the card, but only a
              // blur closes it for the keyboard; the pointer gets its own exit
              // below, where focus is allowed to keep it up.
              onMouseEnter={() => setOpen(round.id)}
              onMouseLeave={(event) => {
                if (document.activeElement !== event.currentTarget)
                  setOpen((current) => (current === round.id ? null : current))
              }}
              onFocus={() => setOpen(round.id)}
              onBlur={() => setOpen((current) => (current === round.id ? null : current))}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || !shown) return
                event.stopPropagation()
                setOpen(null)
              }}
            >
              {shown && (
                <span className="jump-card" id={cardId(index)} role="tooltip">
                  <span className="jump-card-title">{round.title || '这一轮'}</span>
                  {round.snippet && <span className="jump-card-text">{round.snippet}</span>}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
