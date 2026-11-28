import { useState } from 'react'
import { describeError, type ErrorContext } from '../../shared/errors'
import { Icon } from './icons/Icon'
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
