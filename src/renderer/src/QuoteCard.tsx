import { useMemo, useRef, useState } from 'react'
import { useDismiss } from './dismiss'
import { Icon } from './icons/Icon'
import { InlineText } from './inlineRender'
import { MarkdownView } from './Markdown'
import { quoteSummary } from './quoteSummary'

/**
 * One quoted passage, either in the composer's tray or above a sent question.
 *
 * Collapsed it is a single row: where the passage came from, then its words as
 * plain text. Expanded it is the passage itself, markdown and math intact, in
 * its own 40vh scroll. The two states are the same element, so the jump to the
 * file and the expansion stay separate targets: only the path is a jump.
 */
export function QuoteCard({
  text,
  path,
  place,
  scope,
  voice,
  onJump,
  onRemove
}: {
  /** The passage as markdown, exactly as it will be sent. */
  text: string
  path: string
  place: string
  /** Distinguishes this card's figures from every other block's. */
  scope: string
  voice: 'composer' | 'message'
  /** Opens the file at the passage; absent when the file cannot be opened. */
  onJump?: () => void
  /** The composer's remove button; a sent quote has none. */
  onRemove?: () => void
}) {
  const [open, setOpen] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  // An expanded passage closes like every other transient surface: a press
  // elsewhere, Escape (the keyboard stays on the card) and losing the window.
  // It is not a popover though — it is the whole card, standing in the message
  // around it, not a menu hanging off a control — so it claims nothing: closing
  // the composer's model menu because a quote unfolded would be the reader's
  // model choice thrown away by an unrelated click.
  useDismiss({
    open,
    setOpen: (next) => {
      if (!next) setOpen(false)
    },
    panel: card,
    registry: false
  })
  // One line of the passage; a formula in it is drawn, not printed. The full
  // passage keeps its own markdown when the card is open.
  const summary = useMemo(() => quoteSummary(text), [text])
  const base = voice === 'composer' ? 'quote-chip' : 'msg-quote'
  const jump = onJump ? (
    <button
      type="button"
      className="quote-jump"
      title={path}
      onClick={(event) => {
        event.stopPropagation()
        onJump()
      }}
    >
      <span className="quote-path">{path}</span>
      {place && <span className="quote-place">{place}</span>}
    </button>
  ) : (
    <>
      <span className="quote-path" title={path}>
        {path}
      </span>
      {place && <span className="quote-place">{place}</span>}
    </>
  )
  return (
    <div
      ref={card}
      className={`${base}${open ? ' is-open' : ''}`}
      role="button"
      tabIndex={0}
      aria-expanded={open}
      onClick={(event) => {
        // The path, the remove button and the expanded passage have their own
        // actions; the rest of the card is the toggle.
        if ((event.target as Element).closest('button, a, .quote-body')) return
        setOpen((value) => !value)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
          event.currentTarget.focus()
          return
        }
        if (event.target !== event.currentTarget) return
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        setOpen((value) => !value)
      }}
    >
      <div className="quote-head">
        {jump}
        {!open && (
          // The line is cut to the chip's width; the title keeps the whole
          // passage a hover away, as the unopen card sends all of it.
          <span className="quote-summary" title={summary}>
            <InlineText text={summary} max={220} />
          </span>
        )}
        {onRemove && (
          <button
            type="button"
            className="quote-remove"
            onClick={(event) => {
              event.stopPropagation()
              onRemove()
            }}
            aria-label="去掉引用"
            data-name="去掉引用"
          >
            <Icon name="close" size="sm" />
          </button>
        )}
      </div>
      {open && (
        <div className="quote-body is-expanded">
          <MarkdownView content={text} scope={scope} />
        </div>
      )}
    </div>
  )
}
