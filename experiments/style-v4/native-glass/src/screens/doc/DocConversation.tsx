import type { ReactNode } from 'react'
import { Composer } from '@/shell/Composer'
import { RichText } from '@/shell/RichText'

type DocConversationProps = {
  /** The passage the conversation was started from, quoted at the top of the plate. */
  source: ReactNode
  question: string
  /** Paragraphs of the answer; inline math and strong marks are parsed as elsewhere. */
  answer: readonly string[]
  children?: ReactNode
}

/**
 * The right plate of a file screen: the passage, one turn about it, and a compact glass field.
 * Plain plate and plain message text; only the compact Composer (card and send) is glass.
 */
export function DocConversation({ source, question, answer, children }: DocConversationProps) {
  return (
    <aside className="plate plate--side doc-side">
      <div className="doc-side-head">
        <blockquote className="doc-source">“{source}”</blockquote>
      </div>

      <div className="doc-side-scroll">
        <p className="doc-q">{question}</p>
        <div className="doc-a">
          {answer.map((paragraph) => (
            <p key={paragraph}>
              <RichText text={paragraph} />
            </p>
          ))}
          {children}
        </div>
      </div>

      <div className="doc-side-foot">
        <Composer compact placeholder="继续问…" />
      </div>
    </aside>
  )
}

export default DocConversation
