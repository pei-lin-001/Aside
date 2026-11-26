import { useEffect, useRef } from 'react'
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
  const root = useRef<HTMLDivElement>(null)
  // Follow the tail only from where the reader already is when output arrives.
  const stick = useRef(true)

  // Stickiness is whatever the reader last did: opening a thread up in its
  // history leaves them there, reaching the tail resumes following.
  useEffect(() => {
    const el = root.current?.closest<HTMLElement>(SCROLLER)
    if (!el) return
    const nearTail = () => el.scrollHeight - el.scrollTop - el.clientHeight < 96
    stick.current = nearTail()
    const onScroll = () => {
      stick.current = nearTail()
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [threadId])

  useEffect(() => {
    if (!stream) return
    const el = root.current?.closest<HTMLElement>(SCROLLER)
    if (el && stick.current) el.scrollTop = el.scrollHeight
  })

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
    <div className={`thread thread-${voice}`} ref={root}>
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
