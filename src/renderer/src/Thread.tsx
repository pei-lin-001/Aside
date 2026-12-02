import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SKIP_MIN_NODES } from './contentVisibility'
import { Message } from './Message'
import { followAfterScroll, type Follow } from './scrollFollow'
import {
  anchorTop,
  NEAR_TAIL,
  recallScroll,
  rememberScroll,
  spotFrom,
  type MessageTop
} from './scrollMemory'
import { activeRunForThread } from './streamRuns'
import { useChat } from './store'
import { countRender } from './store/perfRender'

/**
 * Every pane scrolls inside `.pane-scroll` (see Conversation). Keeping the class
 * in one place is what stops a new pane from silently losing scroll-follow.
 */
const SCROLLER = '.pane-scroll'

/**
 * How long a restored place keeps correcting itself. A conversation settles
 * after it is built — a formula is typeset, a figure lays out, a skipped message
 * gets its real height — and each of those moves the message the reader was
 * looking at. Two seconds of small corrections is the longest this is allowed
 * to take, and any scroll of the reader's own ends it at once.
 */
const SETTLE_FRAMES = 120

/** How far a message's top may be from where it belongs before correcting. */
const SETTLE_SLACK = 1.5

/** Consecutive frames with nothing to correct before the pane is settled. */
const SETTLE_QUIET = 10

/** The measurements of the messages currently in the pane, in content offsets. */
function messageTops(scroller: HTMLElement, content: HTMLElement): MessageTop[] {
  const origin = scroller.getBoundingClientRect().top + scroller.clientTop
  const out: MessageTop[] = []
  for (const element of content.querySelectorAll<HTMLElement>('[data-node-id]')) {
    const id = element.dataset.nodeId
    if (id) out.push({ id, top: element.getBoundingClientRect().top - origin + scroller.scrollTop })
  }
  return out
}

/**
 * One message's top, in the same units `messageTops` reports.
 *
 * The correction after a restore only ever asks about its own anchor, and a
 * pane of sixty messages answers that with one rect instead of sixty: the whole
 * walk was the largest cost of a pane that was settling.
 */
function messageTop(scroller: HTMLElement, element: Element): number {
  const origin = scroller.getBoundingClientRect().top + scroller.clientTop
  return element.getBoundingClientRect().top - origin + scroller.scrollTop
}

export function Thread({ threadId, voice }: { threadId: string; voice: 'page' | 'margin' }) {
  countRender(`thread.${voice}`)
  const session = useChat((s) => s.session)
  // The same thread id comes back in every conversation, so the session is half
  // the key the scroll position is kept under.
  const sessionId = useChat((s) => s.session?.id)
  const memoryKey = `${sessionId ?? ''}:${threadId}`
  // This thread's own run. Another conversation, or another column of this
  // one, may be generating without anything here changing.
  const run = useChat((s) => activeRunForThread(s.runs, s.session?.id, threadId))
  // A callback ref in state, not a plain ref: the first render of an empty
  // thread returns a different element, so an effect keyed on `threadId` would
  // run once against `null` and never attach the follow.
  const [content, setContent] = useState<HTMLDivElement | null>(null)
  const root = useRef<HTMLDivElement | null>(null)
  const attach = useCallback((element: HTMLDivElement | null) => {
    root.current = element
    setContent(element)
  }, [])
  // Follow the tail only from where the reader already is when output arrives.
  // `top` rides along so a layout-caused scroll cannot be mistaken for one.
  const follow = useRef<Follow>({ stick: true, top: 0 })
  /** The correction still running after a restore; a newer effect retires it. */
  const settling = useRef(0)

  // Stickiness is whatever the reader last did: opening a thread up in its
  // history leaves them there, reaching the tail resumes following.
  //
  // Following is driven by observed growth, not by a scroll after each render:
  // markdown, KaTeX, highlighted code and figures all settle after React paints,
  // so a scroll issued in an effect lands short and the tail drifts away.
  //
  // The place is an anchor (which message crossed the top edge), not a pixel
  // count: the pane is rebuilt at a different height every time, and a saved
  // offset would land in the middle of another paragraph. A conversation opened
  // for the first time starts at its newest round.
  //
  // Layout timing: a restored place is set before the first paint, so coming
  // back to a thread does not show its top for a frame and then jump.
  useLayoutEffect(() => {
    const scroller = content?.closest<HTMLElement>(SCROLLER)
    if (!scroller || !content) return

    const nearTail = () =>
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_TAIL
    const spot = recallScroll(memoryKey)
    const max = scroller.scrollHeight - scroller.clientHeight
    if (!spot) {
      // First visit: the latest round is what the reader came for.
      scroller.scrollTop = scroller.scrollHeight
      follow.current = { stick: true, top: scroller.scrollTop }
    } else if (spot.atBottom) {
      scroller.scrollTop = scroller.scrollHeight
      follow.current = { stick: true, top: scroller.scrollTop }
    } else {
      const anchored = anchorTop(spot, messageTops(scroller, content), max)
      scroller.scrollTop = anchored ?? Math.min(Math.max(0, spot.top), Math.max(0, max))
      follow.current = { stick: false, top: scroller.scrollTop }
    }

    const pin = () => {
      if (follow.current.stick) scroller.scrollTop = scroller.scrollHeight
    }

    // A restored place is followed while the pane settles. The correction is
    // cancelled by anything the reader does, so it can never pull a read away
    // from where they have scrolled to.
    //
    // Every correction is worked out from the anchor message's own position:
    // the reader left with that message's top `offset` above the pane's edge,
    // and the scroll position that does that again is `top - offset`. A message
    // that disappears (a retry replaces it) ends the correction; the pixel
    // fallback already placed the pane.
    const token = ++settling.current
    const anchorId = spot?.anchor?.nodeId
    const anchorOffset = spot?.anchor?.offset ?? 0
    let frames = 0
    let quiet = 0
    const settle = () => {
      if (token !== settling.current || follow.current.stick) return
      if (frames >= SETTLE_FRAMES || !content.isConnected) return
      frames += 1
      if (anchorId !== undefined) {
        const anchor = content.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(anchorId)}"]`)
        if (anchor) {
          const edge = Math.max(0, messageTop(scroller, anchor) - anchorOffset)
          if (Math.abs(edge - scroller.scrollTop) > SETTLE_SLACK) {
            scroller.scrollTop = edge
            follow.current = { stick: false, top: scroller.scrollTop }
            quiet = 0
          } else if (++quiet >= SETTLE_QUIET) {
            // Nothing has moved for a sixth of a second: the pane has settled,
            // and the frames after it would only measure again.
            return
          }
        }
      }
      requestAnimationFrame(settle)
    }
    if (spot && !spot.atBottom) requestAnimationFrame(settle)

    // Reading history is the only scroll that stops the follow. A message
    // laying out (content-visibility replaces an estimate with its real height)
    // moves the end further down without the reader touching anything, so the
    // distance at the moment of a scroll event is not by itself the reader's
    // answer; only an upward move is.
    // One walk per frame, not one per scroll event: a resize (the right column
    // opening or closing animates the pane's width) fires several scroll events
    // per frame, and each walk is a rect for every message.
    let measuring = 0
    const measure = () => {
      measuring = 0
      if (!content.isConnected) return
      rememberScroll(
        memoryKey,
        spotFrom(messageTops(scroller, content), scroller.scrollTop, nearTail())
      )
    }
    const onScroll = () => {
      follow.current = followAfterScroll(follow.current, scroller.scrollTop, nearTail())
      // Written here and nowhere else: at unmount the DOM already holds the next
      // thread's content, and its offset is not this thread's place.
      //
      // Following the tail stores "at the bottom" and nothing else. The anchor
      // is only read when a pane is restored somewhere other than its end, and
      // measuring it costs a rect per message — once per streamed frame, because
      // landing the new text moves the scroller and fires this very event. That
      // measurement was the largest single cost of a streaming answer.
      if (follow.current.stick) {
        if (measuring) {
          cancelAnimationFrame(measuring)
          measuring = 0
        }
        rememberScroll(memoryKey, { top: scroller.scrollTop, atBottom: true })
        return
      }
      if (!measuring) measuring = requestAnimationFrame(measure)
    }

    // The reader took over: stop correcting and let their scroll stand.
    const takeover = () => {
      settling.current += 1
    }

    scroller.addEventListener('scroll', onScroll, { passive: true })
    scroller.addEventListener('wheel', takeover, { passive: true })
    scroller.addEventListener('pointerdown', takeover, { passive: true })
    scroller.addEventListener('keydown', takeover)
    const observer = new ResizeObserver(pin)
    observer.observe(content)
    // The composer grows with the draft and the pane shrinks with the window.
    observer.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (measuring) cancelAnimationFrame(measuring)
      scroller.removeEventListener('wheel', takeover)
      scroller.removeEventListener('pointerdown', takeover)
      scroller.removeEventListener('keydown', takeover)
      observer.disconnect()
      settling.current += 1
    }
  }, [content, memoryKey])

  // A new answer always lands in view, even when the reader was up in the
  // history: sending is an act, not a stray scroll.
  useEffect(() => {
    if (!run) return
    const scroller = content?.closest<HTMLElement>(SCROLLER)
    follow.current = { stick: true, top: scroller?.scrollTop ?? 0 }
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }, [run?.requestId, content])

  // Nodes that have a fork under them: one set for the pane instead of a store
  // subscription in every message.
  const forkedAt = useMemo(() => {
    const ids = new Set<string>()
    for (const item of Object.values(session?.threads ?? {}))
      if (item.anchor?.kind === 'node') ids.add(item.anchor.nodeId)
    return ids
  }, [session?.threads])

  const thread = session?.threads[threadId]
  if (!session || !thread) return null

  // Both panes start empty and stay silent: on a new conversation the composer
  // is the only thing there is to read or do.
  if (thread.nodeIds.length === 0 && !run)
    return <div className={`thread thread-${voice}`} data-landmark="text-col" />

  // Only a thread long enough to have messages out of view is worth skipping:
  // a short one is rendered whole, exactly as it was before.
  const skips = thread.nodeIds.length >= SKIP_MIN_NODES

  return (
    <div className={`thread thread-${voice}${skips ? ' thread-long' : ''}`} ref={attach} data-landmark="text-col">
      {/* The fade belongs to the messages, not to the scroller. Keying this box
          on what is being shown remounts it on a switch, so the fade replays;
          the scroller above keeps its node, so the place `useLayoutEffect` just
          restored is the one the first painted frame already shows. */}
      <div className="thread-in" key={memoryKey}>
        {thread.nodeIds.map((id, index) => {
          const node = session.nodes[id]
          if (!node) return null
          return (
            <Message
              key={id}
              node={node}
              threadId={threadId}
              streaming={run?.nodeId === id}
              voice={voice}
              tail={index === thread.nodeIds.length - 1 && !run}
              forked={forkedAt.has(id)}
            />
          )
        })}
      </div>
    </div>
  )
}
