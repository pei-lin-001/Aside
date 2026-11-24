import { useEffect, useRef } from 'react'
import { Message } from './Message'
import { useChat } from './store'

export function Thread({ threadId, voice }: { threadId: string; voice: 'page' | 'margin' }) {
  const session = useChat((s) => s.session)
  const stream = useChat((s) => s.stream)
  const root = useRef<HTMLDivElement>(null)
  // Follow the tail only from where the reader already is when output arrives.
  const stick = useRef(true)

  // Stickiness is whatever the reader last did: opening a thread up in its
  // history leaves them there, reaching the tail resumes following.
  useEffect(() => {
    const el = root.current?.closest<HTMLElement>('.page-scroll, .margin-scroll')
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
    const el = root.current?.closest<HTMLElement>('.page-scroll, .margin-scroll')
    if (el && stick.current) el.scrollTop = el.scrollHeight
  })

  const thread = session?.threads[threadId]
  if (!session || !thread) return null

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
