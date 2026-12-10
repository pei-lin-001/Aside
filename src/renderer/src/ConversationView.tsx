import { useEffect, useRef } from 'react'
import { Conversation } from './Conversation'
import { Icon } from './icons/Icon'
import { InlineText } from './inlineRender'
import { useChat } from './store'

/**
 * The main column of a conversation: one band, the page title in the scroll
 * flow, and the thread.
 *
 * Split from the shell so the shell can put another view in the same place
 * without carrying the conversation's own subscriptions.
 */
export function ConversationView({
  threadId,
  rail,
  onToggleRail
}: {
  threadId: string
  rail: boolean
  onToggleRail: () => void
}) {
  // What the column shows: a title, and whether it is still blank. Selected
  // apart from the session so a streamed delta (a new session object every
  // frame) does not re-render the column, which reads neither.
  const title = useChat((s) => s.session?.title)
  const blank = useChat((s) => {
    const session = s.session
    const main = session ? session.threads[session.mainThreadId] : undefined
    return !main || main.nodeIds.length === 0
  })
  const band = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  // The band's compact title appears only once the page's own title has left
  // the top of the scroller. The reader is looking at the messages by then, so
  // a one-line title is the reminder of where they are; while the large title
  // is still visible, a second copy of it would be noise. The observer writes
  // one attribute, so the fade is CSS (and the only thing that moves).
  useEffect(() => {
    const element = band.current
    const target = heading.current
    if (!element || !target) return
    const scroller = target.closest('.pane-scroll')
    const observer = new IntersectionObserver(
      ([entry]) => {
        element.dataset.stuck = String(!entry.isIntersecting)
      },
      { root: scroller instanceof HTMLElement ? scroller : null, threshold: 0 }
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [blank])

  return (
    <Conversation
      threadId={threadId}
      voice="page"
      placeholder="问点什么…"
      empty={blank}
      banner={
        // Always rendered: the heading's line box is reserved from the first
        // frame, so the first message does not shift the thread up by a title
        // that arrives a moment later. An empty conversation shows nothing of
        // it (design.md §一.4).
        <h1 className={`page-title${blank ? ' is-bare' : ''}`} ref={heading}>
          <InlineText wrap text={title || '未命名的钻研'} max={160} />
        </h1>
      }
      head={
        <header className="page-head" ref={band}>
          {!rail && (
            <span className="rail-folded-acts">
              <button
                type="button"
                className="rail-unfold"
                onClick={onToggleRail}
                aria-label="展开对话列表"
                aria-expanded={rail}
                data-name="展开对话列表"
              >
                <Icon name="panel" />
              </button>
            </span>
          )}
          {!blank && (
            <span className="page-band-title">
              <InlineText text={title || '未命名的钻研'} max={160} />
            </span>
          )}
        </header>
      }
    />
  )
}
