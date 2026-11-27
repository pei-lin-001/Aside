import { useCallback, useEffect, useRef, useState } from 'react'
import { Message } from './Message'
import { useChat } from './store'

/**
 * Every pane scrolls inside `.pane-scroll` (see Conversation). Keeping the class
 * in one place is what stops a new pane from silently losing scroll-follow.
 */
const SCROLLER = '.pane-scroll'

/** Enough to show what the app is for; a project chat starts from its folder. */
const EXAMPLES = [
  '把这个概念从零讲到能用',
  '这段公式每一步在做什么',
  '给我三道由浅入深的练习'
]
const PROJECT_EXAMPLES = ['先看看这个文件夹里有什么', ...EXAMPLES]
/** A branch already has its inherited context, so it asks about that. */
const BRANCH_EXAMPLES = ['这里为什么成立', '换个更简单的说法', '给我一个反例']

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
  const stick = useRef(true)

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
    stick.current = nearTail()
    const pin = () => {
      if (stick.current) scroller.scrollTop = scroller.scrollHeight
    }
    const onScroll = () => {
      stick.current = nearTail()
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
    stick.current = true
    const scroller = content?.closest<HTMLElement>(SCROLLER)
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }, [stream?.requestId, content])

  const thread = session?.threads[threadId]
  if (!session || !thread) return null

  // Both panes start empty; only the questions differ.
  if (thread.nodeIds.length === 0 && !stream)
    return (
      <div className={`thread thread-${voice}`}>
        <div className="thread-empty">
          {voice === 'page' && (
            <p className="thread-empty-lead">
              主对话保持一列；随便哪条回答都可以拉到右边单独追问。
            </p>
          )}
          <div className="thread-empty-asks">
            {(voice === 'margin'
              ? BRANCH_EXAMPLES
              : session.projectId
                ? PROJECT_EXAMPLES
                : EXAMPLES
            ).map((example) => (
              <button
                key={example}
                type="button"
                className="empty-ask"
                onClick={() => void useChat.getState().send(threadId, example)}
              >
                {example}
              </button>
            ))}
          </div>
        </div>
      </div>
    )

  return (
    <div className={`thread thread-${voice}`} ref={attach}>
      {thread.nodeIds.map((id, index) => {
        const node = session.nodes[id]
        if (!node) return null
        return (
          <Message
            key={id}
            node={node}
            session={session}
            threadId={threadId}
            streaming={stream?.nodeId === id}
            voice={voice}
            tail={index === thread.nodeIds.length - 1 && !stream}
          />
        )
      })}
    </div>
  )
}
