import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SKIP_MIN_NODES } from './contentVisibility'
import { Message } from './Message'
import { followAfterScroll, type Follow } from './scrollFollow'
import { NEAR_TAIL, recallScroll, rememberScroll, restoreTop } from './scrollMemory'
import { activeRunForThread } from './streamRuns'
import { useChat } from './store'

/**
 * Every pane scrolls inside `.pane-scroll` (see Conversation). Keeping the class
 * in one place is what stops a new pane from silently losing scroll-follow.
 */
const SCROLLER = '.pane-scroll'

export function Thread({ threadId, voice }: { threadId: string; voice: 'page' | 'margin' }) {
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

  // Stickiness is whatever the reader last did: opening a thread up in its
  // history leaves them there, reaching the tail resumes following.
  //
  // Following is driven by observed growth, not by a scroll after each render:
  // markdown, KaTeX, highlighted code and figures all settle after React paints,
  // so a scroll issued in an effect lands short and the tail drifts away.
  //
  // Layout timing: a restored place is set before the first paint, so coming
  // back to a thread does not show its top for a frame and then jump.
  useLayoutEffect(() => {
    const scroller = content?.closest<HTMLElement>(SCROLLER)
    if (!scroller || !content) return

    const nearTail = () =>
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_TAIL
    // A recorded place is restored; a thread that has none opens where it
    // opens today, and follows output only if that place is already the tail.
    const spot = recallScroll(memoryKey)
    if (spot) {
      const start = restoreTop(spot, scroller.scrollHeight - scroller.clientHeight)
      scroller.scrollTop = start.top
      follow.current = { stick: start.stick, top: start.top }
    } else {
      follow.current = { stick: nearTail(), top: scroller.scrollTop }
    }
    const pin = () => {
      if (follow.current.stick) scroller.scrollTop = scroller.scrollHeight
    }
    // Reading history is the only scroll that stops the follow. A message
    // laying out (content-visibility replaces an estimate with its real height)
    // moves the end further down without the reader touching anything, so the
    // distance at the moment of a scroll event is not by itself the reader's
    // answer; only an upward move is.
    const onScroll = () => {
      follow.current = followAfterScroll(follow.current, scroller.scrollTop, nearTail())
      // Written here and nowhere else: at unmount the DOM already holds the next
      // thread's content, and its offset is not this thread's place.
      rememberScroll(memoryKey, { top: scroller.scrollTop, atBottom: nearTail() })
    }

    scroller.addEventListener('scroll', onScroll, { passive: true })
    const observer = new ResizeObserver(pin)
    observer.observe(content)
    // The composer grows with the draft and the pane shrinks with the window.
    observer.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      observer.disconnect()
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
    return <div className={`thread thread-${voice}`} />

  // Only a thread long enough to have messages out of view is worth skipping:
  // a short one is rendered whole, exactly as it was before.
  const skips = thread.nodeIds.length >= SKIP_MIN_NODES

  return (
    <div className={`thread thread-${voice}${skips ? ' thread-long' : ''}`} ref={attach}>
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
  )
}
