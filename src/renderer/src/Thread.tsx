import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SKIP_MIN_NODES } from './contentVisibility'
import { Message } from './Message'
import { followAfterScroll, type Follow } from './scrollFollow'
import { useChat } from './store'

/**
 * Every pane scrolls inside `.pane-scroll` (see Conversation). Keeping the class
 * in one place is what stops a new pane from silently losing scroll-follow.
 */
const SCROLLER = '.pane-scroll'

export function Thread({ threadId, voice }: { threadId: string; voice: 'page' | 'margin' }) {
  const session = useChat((s) => s.session)
  const stream = useChat((s) => s.stream)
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
  useEffect(() => {
    const scroller = content?.closest<HTMLElement>(SCROLLER)
    if (!scroller || !content) return

    const nearTail = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 96
    follow.current = { stick: nearTail(), top: scroller.scrollTop }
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
  }, [content, threadId])

  // A new answer always lands in view, even when the reader was up in the
  // history: sending is an act, not a stray scroll.
  useEffect(() => {
    if (!stream) return
    const scroller = content?.closest<HTMLElement>(SCROLLER)
    follow.current = { stick: true, top: scroller?.scrollTop ?? 0 }
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }, [stream?.requestId, content])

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
  if (thread.nodeIds.length === 0 && !stream)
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
            streaming={stream?.nodeId === id}
            voice={voice}
            tail={index === thread.nodeIds.length - 1 && !stream}
            forked={forkedAt.has(id)}
          />
        )
      })}
    </div>
  )
}
