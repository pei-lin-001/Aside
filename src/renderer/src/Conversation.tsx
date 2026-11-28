import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import type { AttachmentRef } from '../../shared/types'
import { prepareFiles, type PendingAttachment } from './attachmentView'
import { Composer } from './Composer'
import { JumpRail } from './JumpRail'
import { Thread } from './Thread'
import { useChat } from './store'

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
  prefix,
  body,
  onSend,
  onFocus
}: {
  threadId: string
  voice: 'page' | 'margin'
  placeholder: string
  head: ReactNode
  /** Quote and inherited context, above the thread. Margin only. */
  prefix?: ReactNode
  /**
   * A document's text in place of a thread. A document has no rounds to jump
   * between, so the jump rail stays out of this pane.
   */
  body?: ReactNode
  /** Sends through another action; a document asks its whole-file aside. */
  onSend?: (text: string, attachments: AttachmentRef[]) => Promise<boolean>
  /** The text input was focused. */
  onFocus?: () => void
}) {
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const [dropping, setDropping] = useState(false)
  const sessionId = useChat((state) => state.session?.id)
  const draftKey = `${sessionId ?? ''}:${threadId}`
  const draftKeyRef = useRef(draftKey)
  draftKeyRef.current = draftKey

  // A draft belongs to one conversation and thread. The main thread id is the
  // same in every session, so the session id has to be part of the key: an
  // image attached in one conversation must not follow the reader to the next.
  useEffect(() => {
    setAttachments([])
    setDropping(false)
  }, [threadId, sessionId])

  // The conversation column and the composer share one intake, so a drop
  // anywhere over the pane lands in the same tray.
  const takeFiles = (files: File[]) => {
    setDropping(false)
    if (!files.length) return
    const owner = draftKey
    void prepareFiles(files).then(({ items, errors }) => {
      // The reader may have switched conversation while a large file was being
      // read; its tray is gone, and the new one must not inherit the result.
      if (draftKeyRef.current !== owner) return
      if (items.length)
        setAttachments((current) => {
          const seen = new Set(current.map((item) => item.ref.id))
          const fresh: PendingAttachment[] = []
          for (const item of items) {
            if (seen.has(item.ref.id)) continue
            seen.add(item.ref.id)
            fresh.push(item)
          }
          return [...current, ...fresh]
        })
      if (errors.length) {
        const first = errors[0]
        useChat.getState().notify(first.text, {
          kind: 'error',
          ...(first.detail ? { detail: first.detail } : {})
        })
      }
    })
  }

  const carriesFiles = (event: DragEvent) =>
    Array.from(event.dataTransfer.types).includes('Files')

  return (
    <>
      {head}
      <div
        className={`pane-frame ${dropping ? 'is-dropping' : ''}`}
        onDragOver={(event) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          setDropping(true)
        }}
        onDragLeave={(event) => {
          const related = event.relatedTarget
          if (related instanceof Node && event.currentTarget.contains(related)) return
          setDropping(false)
        }}
        onDrop={(event) => {
          if (!carriesFiles(event)) return
          event.preventDefault()
          takeFiles(Array.from(event.dataTransfer.files))
        }}
      >
        <div className={`pane-scroll ${voice}-scroll`}>
          {prefix}
          {body ?? <Thread threadId={threadId} voice={voice} />}
        </div>
        {!body && <JumpRail threadId={threadId} voice={voice} />}
      </div>
      <Composer
        threadId={threadId}
        voice={voice}
        placeholder={placeholder}
        attachments={attachments}
        setAttachments={setAttachments}
        onFiles={takeFiles}
        {...(onSend ? { onSend } : {})}
        {...(onFocus ? { onFocus } : {})}
      />
    </>
  )
}
