import type { ReactNode } from 'react'
import { Composer } from './Composer'
import { JumpRail } from './JumpRail'
import { Thread } from './Thread'

/**
 * One pane of a conversation: a head, the scrollable thread, the composer.
 *
 * Both the main column and a margin branch render through this, so a change to
 * the scroll container, the composer or the empty state reaches both. The two
 * differ only in what they pass in: the head, the inherited-context prefix, and
 * the placeholder. Anything that needs `voice` asks the same question twice
 * (`.pane-scroll` carries it for CSS, `voice` for the component tree).
 *
 * The scroller sits in a frame so the jump rail can be anchored to the pane
 * instead of scrolling away with the messages.
 */
export function Conversation({
  threadId,
  voice,
  placeholder,
  head,
  prefix
}: {
  threadId: string
  voice: 'page' | 'margin'
  placeholder: string
  head: ReactNode
  /** Quote and inherited context, above the thread. Margin only. */
  prefix?: ReactNode
}) {
  return (
    <>
      {head}
      <div className="pane-frame">
        <div className={`pane-scroll ${voice}-scroll`}>
          {prefix}
          <Thread threadId={threadId} voice={voice} />
        </div>
        <JumpRail threadId={threadId} voice={voice} />
      </div>
      <Composer threadId={threadId} voice={voice} placeholder={placeholder} />
    </>
  )
}
