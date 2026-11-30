import { useState, type ReactNode } from 'react'
import { describeError, type ErrorContext } from '../../shared/errors'
import { Icon } from './icons/Icon'
import { MOTION } from './motion'
import { useHeld } from './pop'
import { Presence } from './Presence'
import { useChat } from './store'

/** Copies one block of raw text; the label is the state, as everywhere else. */
export function CopyTextButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard.writeText(text)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }
  return (
    <button
      type="button"
      className="error-copy"
      onClick={(event) => {
        event.stopPropagation()
        copy()
      }}
      aria-label={copied ? '已复制' : '复制'}
      data-name={copied ? '已复制' : '复制'}
    >
      <Icon name={copied ? 'check' : 'copy'} size="sm" />
    </button>
  )
}

/**
 * The raw message, folded behind 详情: mono, selectable and copyable. Every
 * translated error keeps its original here instead of on the first line.
 */
export function ErrorDetail({ detail }: { detail: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="error-detail-toggle"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation()
          setOpen(!open)
        }}
      >
        详情
      </button>
      {open && (
        <div className="error-detail-body">
          <pre>{detail}</pre>
          <CopyTextButton text={detail} />
        </div>
      )}
    </>
  )
}

/** One error as the reader sees it: a short line, raw text one click deeper. */
export function ErrorNote({ raw, context }: { raw: string; context?: ErrorContext }) {
  const described = describeError(raw, context)
  const runAction = useChat((s) => s.runNoticeAction)
  return (
    <div className="error-note">
      <p className="error-note-text">{described.text}</p>
      <div className="error-note-links">
        {described.action && (
          <button
            type="button"
            className="error-action"
            onClick={(event) => {
              event.stopPropagation()
              runAction(described.action!)
            }}
          >
            {described.action.label}
          </button>
        )}
        {described.detail && <ErrorDetail detail={described.detail} />}
      </div>
    </div>
  )
}

/**
 * An error that arrives and leaves with the rest of the page.
 *
 * An error is new content, not an overlay: it rises into the column it belongs
 * to and fades out of it when whatever caused it is dealt with. The caller
 * keeps it mounted for the exit — `open` is the state, not the presence:
 *
 * ```tsx
 * <ErrorBlock
 *   open={Boolean(node.error)}
 *   raw={node.error ?? ''}
 *   context={{ provider, model }}
 *   className="msg-error"
 * />
 * ```
 *
 * It renders the block itself, so the caller's wrapper is the class it passes;
 * the red wash belongs to that class in the sheet, and the movement to this.
 * Nothing is rendered while `open` is false and the exit is over.
 */
export function ErrorBlock({
  open,
  raw,
  context,
  className = 'error-block',
  children
}: {
  open: boolean
  /** The untranslated message. Kept for the exit, so it may be stale then. */
  raw: string
  context?: ErrorContext
  className?: string
  children?: ReactNode
}) {
  // The message and its description are read from the last error, so a block
  // that is leaving still says what it said. A new error while one is settling
  // replaces the words without restarting the entrance (Motion compares shapes).
  const shown = useHeld(raw || null, MOTION.popOut * 1000)
  if (!open && !shown) return null
  return (
    // `initial`: this sits in the page from the first render and only changes
    // `open`, so without it the rise would be skipped and the error would be
    // simply there.
    <Presence open={open} kind="rise" initial className={className}>
      {children ?? (shown ? <ErrorNote raw={shown} context={context} /> : null)}
    </Presence>
  )
}
