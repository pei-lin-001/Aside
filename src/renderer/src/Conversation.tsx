import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { isImageFile, isPdfFile, pickReadError } from '../../shared/attachments'
import { describeError } from '../../shared/errors'
import { pendingAttachment, prepareFile, type PendingAttachment } from './attachmentView'
import { Composer } from './Composer'
import { JumpRail } from './JumpRail'
import { Thread } from './Thread'
import { useChat } from './store'

/** Two intakes in the same millisecond still get keys of their own. */
let fileTicket = 0

/**
 * One pane of a conversation: a head, the scrollable thread, the composer.
 *
 * Both the main column and the right column's conversation render through
 * this, so a change to the scroll container, the composer or the empty state
 * reaches both. The two differ only in what they pass in: the head, the
 * inherited-context prefix, and the placeholder. Anything that needs `voice`
 * asks the same question twice (`.pane-scroll` carries it for CSS, `voice` for
 * the component tree).
 *
 * The scroller sits in a frame so the jump rail can be anchored to the pane
 * instead of scrolling away with the messages.
 */
export function Conversation({
  threadId,
  voice,
  placeholder,
  head,
  banner,
  empty = false,
  prefix
}: {
  threadId: string
  voice: 'page' | 'margin'
  placeholder: string
  head: ReactNode
  /** The page's own title, inside the scroll flow rather than over it. */
  banner?: ReactNode
  /** A conversation with nothing in it: the composer is the page. */
  empty?: boolean
  /** Quote and inherited context, above the thread. Margin only. */
  prefix?: ReactNode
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
  // anywhere over the pane lands in the same tray. Every file is on screen
  // before its bytes are read; the stored ref replaces its placeholder in
  // place, and one bad file removes only its own item.
  const readKind = (file: File) =>
    isImageFile({ name: file.name, mime: file.type })
      ? ('image' as const)
      : isPdfFile({ name: file.name, mime: file.type })
        ? ('pdf' as const)
        : ('text' as const)

  const takeFiles = (files: File[]) => {
    setDropping(false)
    if (!files.length) return
    // A file past its read bound is refused before the tray shows it, and the
    // rest of the drop still lands: one bad file is not the whole batch.
    const accepted: File[] = []
    let refused: string | undefined
    for (const file of files) {
      const name = file.name || '附件'
      const refusal = pickReadError(name, file.size, readKind(file))
      if (refusal) {
        refused ??= refusal
        continue
      }
      accepted.push(file)
    }
    if (refused) useChat.getState().notify(refused, { kind: 'error' })
    if (!accepted.length) return
    const owner = draftKey
    const stamp = ++fileTicket
    const batch = accepted.map((file, index) => ({
      file,
      holder: pendingAttachment(file, `${stamp}:${index}`)
    }))
    setAttachments((current) => [...current, ...batch.map((entry) => entry.holder)])
    void (async () => {
      const errors: unknown[] = []
      for (const { file, holder } of batch) {
        try {
          const prepared = await prepareFile(file)
          // The reader may have switched conversation while a large file was
          // being read; its tray is gone, and the new one must not inherit it.
          if (draftKeyRef.current !== owner) return
          setAttachments((current) => {
            // The item may have been removed while it was being read.
            if (!current.some((item) => item.key === holder.key)) return current
            // The same bytes attached twice are drawn once, at the first place.
            const duplicate = current.some(
              (item) => item.key !== holder.key && item.ref?.id === prepared.ref.id
            )
            return current.flatMap((item) => {
              if (item.key !== holder.key) return [item]
              return duplicate ? [] : [{ ...holder, ...prepared }]
            })
          })
        } catch (error) {
          if (draftKeyRef.current !== owner) return
          setAttachments((current) => current.filter((item) => item.key !== holder.key))
          errors.push(error)
        }
      }
      if (!errors.length || draftKeyRef.current !== owner) return
      const first = describeError(errors[0], { what: '添加附件' })
      useChat.getState().notify(first.text, {
        kind: 'error',
        ...(first.detail ? { detail: first.detail } : {})
      })
    })()
  }

  const carriesFiles = (event: DragEvent) =>
    Array.from(event.dataTransfer.types).includes('Files')

  return (
    <>
      {head}
      <div
        className={`pane-frame ${dropping ? 'is-dropping' : ''}${empty ? ' is-empty' : ''}`}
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
          {/* The title goes inside the column, not beside it: the thread's own
              box is the one the reader selects text in, and its first child is
              where the page begins. */}
          <Thread threadId={threadId} voice={voice} banner={banner} />
        </div>
        <JumpRail threadId={threadId} voice={voice} />
      </div>
      <Composer
        threadId={threadId}
        voice={voice}
        placeholder={placeholder}
        empty={empty}
        attachments={attachments}
        setAttachments={setAttachments}
        onFiles={takeFiles}
      />
    </>
  )
}
