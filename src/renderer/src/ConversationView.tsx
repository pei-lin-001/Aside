import { Conversation } from './Conversation'
import { Icon } from './icons/Icon'
import { InlineText } from './inlineRender'
import { useChat } from './store'

/**
 * The main column of a conversation: its page header and the thread.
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

  return (
    <Conversation
      threadId={threadId}
      voice="page"
      placeholder="问点什么…"
      head={
        <header className="page-head">
          {!rail && (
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
          )}
          {!blank && (
            <h1 className="page-title">
              <InlineText text={title || '未命名的钻研'} max={160} />
            </h1>
          )}
        </header>
      }
    />
  )
}
