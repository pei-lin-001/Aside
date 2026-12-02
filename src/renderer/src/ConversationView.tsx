import { Conversation } from './Conversation'
import { DragStrip } from './DragStrip'
import { Icon } from './icons/Icon'
import { InlineText } from './inlineRender'
import { useChat } from './store'

/** ⌘⇧B, and the same key on Windows/Linux under Ctrl. */
export const BRANCH_BAR_KEY = { meta: true, shift: true, key: 'b' }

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
  const marginOpen = useChat((s) => s.marginOpen)
  const toggleMargin = useChat((s) => s.toggleMargin)

  return (
    <Conversation
      threadId={threadId}
      voice="page"
      placeholder="问点什么…"
      head={
        <header className="page-head" data-landmark="page-head">
          <DragStrip />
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
            <h1 className="page-title" data-landmark="page-title">
              <InlineText text={title || '未命名的钻研'} max={160} />
            </h1>
          )}
          {/* The one door to the right column that does not need a branch to
              already be picked: the bar opens on the conversation's list. An
              empty conversation has nothing to list and no answer to fork
              from, so the button waits, disabled, rather than opening an
              empty column. */}
          <button
            type="button"
            className={`branch-bar-toggle ${marginOpen && !blank ? 'is-open' : ''}`}
            onClick={toggleMargin}
            disabled={blank}
            aria-label="分支栏"
            aria-expanded={marginOpen && !blank}
            aria-keyshortcuts="Meta+Shift+B"
            data-name="分支栏"
          >
            <Icon name="aside-column" />
          </button>
        </header>
      }
    />
  )
}
