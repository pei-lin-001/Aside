import { useEffect, useRef, useState } from 'react'
import {
  EMPTY_LINES,
  FADE_HOLD_MS,
  FADE_IN_MS,
  FADE_OUT_MS,
  type Caret,
  lineSteps,
  nextIndex,
  startIndex
} from './emptyLines'
import { prefersReducedMotion } from './motion'

/** How long the ghost of the line takes to leave when the page fills up. */
export const LINE_EXIT_MS = 160

/**
 * The sentence above the composer of an empty conversation: one line typed,
 * held, erased, and then the next.
 *
 * It is decoration, not an instruction — the reader may already be typing into
 * the box below while it runs, and nothing they do there stops or restarts it.
 * The only two things that end it are the page filling up (a ghost leaves in
 * place, so the layout behind it can change at once) and leaving the
 * conversation, which unmounts this component and its timers with it.
 */
export function EmptyLine({ active }: { active: boolean }) {
  const [index, setIndex] = useState(() => startIndex(Math.random))
  const [shown, setShown] = useState(0)
  const [caret, setCaret] = useState<Caret>('off')
  const [leaving, setLeaving] = useState(false)
  const [gone, setGone] = useState(!active)
  // Read live, not once: the reader may turn the system preference on while
  // the page is open, and the line has to become a whole sentence at once.
  const [calm, setCalm] = useState(() => prefersReducedMotion())
  const was = useRef(active)
  const line = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const follow = () => setCalm(query.matches)
    query.addEventListener('change', follow)
    return () => query.removeEventListener('change', follow)
  }, [])

  // A page that fills up takes the line's ghost with it: the line stays where
  // it stood and fades, while the composer below is already falling to its
  // place. Everything is pointer-transparent, so nothing waits for it.
  useEffect(() => {
    if (was.current === active) return
    was.current = active
    if (active) {
      setGone(false)
      setLeaving(false)
      // A conversation that became empty again starts from a sentence of its
      // own, not from where the last one died.
      setIndex(startIndex(Math.random))
      setShown(0)
      setCaret('off')
      return
    }
    if (gone) return
    setLeaving(true)
    const exit = window.setTimeout(() => {
      setLeaving(false)
      setGone(true)
    }, LINE_EXIT_MS)
    return () => window.clearTimeout(exit)
  }, [active, gone])

  useEffect(() => {
    if (!active) return
    let stopped = false
    let timer: number | undefined
    let due = 0
    let rest = 0
    // What would have run when the clock was stopped: hidden windows keep it,
    // and the way back plays it rather than skipping to a later step.
    let pending: (() => void) | undefined

    const clear = () => {
      if (timer !== undefined) window.clearTimeout(timer)
      timer = undefined
    }
    const wait = (delay: number, run: () => void) => {
      clear()
      rest = delay
      due = Date.now() + delay
      pending = run
      if (document.hidden) return
      timer = window.setTimeout(() => {
        timer = undefined
        pending = undefined
        run()
      }, delay)
    }
    // Hidden windows do not spend the reader's attention: the timeline stops
    // where it was and picks it up on the way back.
    const onVisibility = () => {
      if (document.hidden) {
        if (timer !== undefined) {
          rest = Math.max(0, due - Date.now())
          clear()
        }
        return
      }
      if (timer === undefined && !stopped && pending) {
        const next = pending
        due = Date.now() + rest
        timer = window.setTimeout(() => {
          timer = undefined
          pending = undefined
          next()
        }, rest)
      }
    }

    // Reduced motion: the whole sentence fades in, stands, and fades out, with
    // no caret and no character-by-character movement. The text of the next
    // sentence is set as the previous one leaves, so the line never blinks
    // empty between two of them.
    const play = (frames: Keyframe[], duration: number, fill: FillMode = 'none') => {
      const el = line.current
      if (!el) return
      el.animate(frames, { duration, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill })
    }
    const fade = () => {
      if (stopped) return
      setShown(Array.from(EMPTY_LINES[index]).length)
      setCaret('off')
      play([{ opacity: 0 }, { opacity: 1 }], FADE_IN_MS)
      wait(FADE_IN_MS + FADE_HOLD_MS, () => {
        if (stopped) return
        play([{ opacity: 1 }, { opacity: 0 }], FADE_OUT_MS, 'forwards')
        wait(FADE_OUT_MS, () => {
          if (stopped) return
          setIndex((current) => nextIndex(current))
        })
      })
    }

    // The whole motion steps are made here, one timer at a time; the pure
    // timeline in emptyLines.ts says what each step shows and how long it lasts.
    let steps = lineSteps(EMPTY_LINES[index], Math.random)
    let at = 0
    const step = () => {
      if (stopped) return
      const current = steps[at]
      if (!current) {
        setIndex((value) => nextIndex(value))
        return
      }
      at += 1
      setShown(current.shown)
      setCaret(current.caret)
      wait(current.delay, step)
    }

    if (calm) fade()
    else step()

    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      clear()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [active, index, calm])

  if (!active && gone) return null
  if (!active && !leaving) return null

  const text = Array.from(EMPTY_LINES[index]).slice(0, shown).join('')
  const blinking = caret === 'blink' && !calm

  return (
    <div
      ref={line}
      className={`empty-line${leaving ? ' is-leaving' : ''}`}
      aria-hidden="true"
      data-line-index={index}
    >
      <span className="empty-line-text">{text}</span>
      {caret !== 'off' && !calm ? (
        <span className={`empty-line-caret${blinking ? ' is-blink' : ''}`} />
      ) : null}
    </div>
  )
}
