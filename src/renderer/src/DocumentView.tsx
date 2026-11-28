import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { docKey, docLabel } from '../../shared/docRef'
import { ENCODING_LABEL } from '../../shared/textEncoding'
import type { AttachmentRef, DocLocator, DocRef } from '../../shared/types'
import { buildTextLocator } from './anchor'
import { Conversation } from './Conversation'
import { DocMarkdown } from './DocMarkdown'
import { boundaryOf, sourceElements, spansFromDom } from './docSelection'
import { docMarkers, mergeRanges, resolveSelection, type DocMark } from './docSource'
import { Icon } from './icons/Icon'
import { markdownFile } from './projectFiles'
import { NEAR_TAIL, recallScroll, rememberScroll, restoreTop } from './scrollMemory'
import { asidesForDoc } from './session'
import { watchSelection, type PickedPassage } from './selection'
import { SourceCode } from './SourceCode'
import { useChat } from './store'

/** No snapshot to resolve against: every aside reads as moved away from its text. */
const NO_TEXT = { text: '', hash: '' }
const NO_MARKS: DocMark[] = []

/** A selection already measured against the file, waiting for the chip's click. */
interface DocPick {
  start: number
  end: number
  x: number
  y: number
}

/**
 * A file of the reader's project, read-only.
 *
 * The column is the same shell as a conversation: head, one scroller, the
 * composer. What replaces the thread is the file's own text — markdown through
 * the answer pipeline with the offsets written in, anything else line by line.
 * The composer writes into the document's single whole-file aside, so asking
 * about the file and asking about a passage are the same kind of question.
 *
 * A selection inside the text floats the 旁问 chip the same way an answer does;
 * the only difference is that its two ends are resolved to file offsets at
 * mouseup, while the range still exists.
 */
export function DocumentView({
  doc,
  rail,
  onToggleRail
}: {
  doc: DocRef
  rail: boolean
  onToggleRail: () => void
}) {
  const session = useChat((s) => s.session)
  const openDoc = useChat((s) => s.openDoc)
  const ensureDoc = useChat((s) => s.ensureDoc)
  const reloadDoc = useChat((s) => s.reloadDoc)
  const back = useChat((s) => s.back)
  // 返回 is drawn only where it leads somewhere: the history, or a file's own
  // folder for a document opened without any (2.1).
  const canBack = useChat((s) => s.viewStack.length > 0)
  const focus = useChat((s) => s.focus)
  const send = useChat((s) => s.send)
  const setAsidesOpen = useChat((s) => s.setAsidesOpen)
  const forkDoc = useChat((s) => s.forkDoc)
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const [pick, setPick] = useState<DocPick | null>(null)

  const key = docKey(doc)
  // A document is one file of a project today; the ref's other kinds have no
  // reader yet, and nothing here may watch or re-read them.
  const fileDoc = doc.kind === 'file' ? doc : null
  // The snapshot can be cleared without the file changing: opening the same
  // session from the rail is a fresh destination. Keyed on whether there is one
  // for this file, so loading and a failure do not start a read loop.
  const hasSnapshot = openDoc?.key === key
  useEffect(() => {
    void ensureDoc(doc)
  }, [key, hasSnapshot, ensureDoc])

  // A chip measured against another file would fork the wrong passage.
  useEffect(() => {
    setPick(null)
  }, [key])

  // The file can change under the reader. The main process watches its folder,
  // and the window regaining focus is the fallback for a watcher that went
  // quiet (an atomic save, a network mount). Both only ask for a re-read: the
  // text, the marks and the margin resolve against the new snapshot, while a
  // request already sent keeps the copy it was sent with.
  useEffect(() => {
    if (!fileDoc) return
    void window.api
      .watchDoc({ projectId: fileDoc.projectId, path: fileDoc.path })
      .catch(() => undefined)
    const onFocus = () => {
      if (document.hasFocus()) void reloadDoc()
    }
    window.addEventListener('focus', onFocus)
    const stop = window.api.onDocChanged((change) => {
      // Asked of the store, not of this render: a change that lands while the
      // view is moving belongs to whatever file is open when it arrives.
      const open = useChat.getState().openDoc
      const changed = docKey({
        kind: 'file',
        projectId: change.projectId,
        path: change.path
      })
      if (!open || open.key !== changed) return
      void reloadDoc()
    })
    return () => {
      window.removeEventListener('focus', onFocus)
      stop()
      // The folder was watched for the file that was open, not for the window.
      void window.api.watchDoc(null).catch(() => undefined)
    }
  }, [key, reloadDoc])

  const file = openDoc?.key === key && openDoc.status === 'ready' ? openDoc.file : undefined
  const missing = openDoc?.key === key && openDoc.status === 'missing'
  const failure = openDoc?.key === key && openDoc.status === 'error' ? openDoc.error : undefined
  const docText = file ? { text: file.text, hash: file.hash } : NO_TEXT

  // Where the reader left this file. A file is not a conversation: a document
  // opened for the first time starts at its beginning, so only a place that was
  // actually recorded is restored. The listener is what records it; at unmount
  // the DOM already holds the next view's content, whose offset is not this
  // file's place. Layout timing so a remembered place is in position before the
  // first paint.
  useLayoutEffect(() => {
    const scroller = body?.closest<HTMLElement>('.pane-scroll')
    if (!scroller || !file) return
    const spot = recallScroll(key)
    if (spot)
      scroller.scrollTop = restoreTop(spot, scroller.scrollHeight - scroller.clientHeight).top
    const onScroll = () =>
      rememberScroll(key, {
        top: scroller.scrollTop,
        atBottom: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_TAIL
      })
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [body, key, file])

  // Both the marks in the text and the list in the margin resolve against the
  // same answer; a streamed delta replaces the session but not its threads, so
  // neither is recomputed while an answer arrives.
  const marks = useMemo(
    () => (session ? docMarkers(session, doc, docText) : NO_MARKS),
    [session?.threads, doc, docText.text, docText.hash]
  )
  const ranges = useMemo(() => mergeRanges(marks), [marks])
  // One row per aside opened straight from the text; a branch inside an aside
  // points into an answer beside the passage, so it belongs to the tree.
  const listed = useMemo(
    () =>
      session
        ? asidesForDoc(session, doc).filter(
            (thread) => thread.parentThreadId === session.mainThreadId
          )
        : [],
    [session?.threads, doc]
  )

  // Read the selection while the DOM range is still the reader's: a chip click
  // comes later, and by then only its clone would be left.
  useEffect(() => {
    if (!body) return
    return watchSelection(body, (picked: PickedPassage | null) => {
      if (!picked) {
        setPick(null)
        return
      }
      const elements = sourceElements(body)
      const from = boundaryOf(elements, picked.range.startContainer, picked.range.startOffset)
      const to = boundaryOf(elements, picked.range.endContainer, picked.range.endOffset)
      const resolved = from && to ? resolveSelection(spansFromDom(body, elements), from, to) : null
      if (!resolved) {
        setPick(null)
        return
      }
      setPick({ start: resolved.start, end: resolved.end, x: picked.x, y: picked.y })
    })
  }, [body])

  if (!session) return null

  // Transitional until FileView and rightPane replace this view: the file view
  // has no aside of its own, so the composer writes into the conversation, and
  // the margin opens on it so the answer has somewhere to appear.
  const composerThread = session.mainThreadId
  const ask = async (text: string, attachments: AttachmentRef[]) => {
    focus(composerThread)
    return send(composerThread, text, attachments)
  }
  const path = doc.kind === 'file' ? doc.path : ''
  const encoding = file && file.encoding !== 'utf-8' ? ENCODING_LABEL[file.encoding] : undefined

  /** A marked passage opens the newest aside that covers it. */
  const onBodyClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element
    const mark = target.closest('[data-aside]')
    if (!mark || (body && !body.contains(mark))) return
    // A copy button or a link inside a marked fence keeps its own action.
    const control = target.closest('a, button')
    if (control && mark.contains(control)) return
    const ids = (mark.getAttribute('data-aside') ?? '').split(/\s+/).filter(Boolean)
    const newest = ids[ids.length - 1]
    if (!newest || !session.threads[newest]) return
    focus(newest)
    setAsidesOpen(true)
  }

  const fork = (at: DocPick) => {
    if (!file) return
    const locator: DocLocator = buildTextLocator({
      text: file.text,
      start: at.start,
      end: at.end,
      docHash: file.hash
    })
    // The quote is the file's own text for that span, not the rendered text: a
    // passage over a formula, inline code or a fence keeps the markers, so the
    // margin typesets the same thing the reader selected (2.4).
    forkDoc(locator, locator.kind === 'text' ? locator.text : undefined)
    setPick(null)
    window.getSelection()?.removeAllRanges()
  }

  const content = (
    <div className="doc-body" ref={setBody} onClick={onBodyClick}>
      {failure ? (
        <p className="doc-error">{failure}</p>
      ) : file ? (
        markdownFile(path) ? (
          <DocMarkdown source={file.text} ranges={ranges} scope={key} />
        ) : (
          <SourceCode text={file.text} path={path} ranges={ranges} />
        )
      ) : null}
    </div>
  )

  return (
    <>
      <Conversation
        threadId={composerThread}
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
            <div className="doc-head">
              <span className="doc-head-path" title={path || docLabel(doc)}>
                {path || docLabel(doc)}
              </span>
              <div className="doc-meta">
                {(canBack || doc.kind === 'file') && (
                  <button type="button" className="doc-back" onClick={() => void back()}>
                    返回
                  </button>
                )}
                {listed.length > 0 && (
                  <button
                    type="button"
                    className="doc-asides"
                    onClick={() => {
                      focus(null)
                      setAsidesOpen(true)
                    }}
                  >
                    <Icon name="fork" size="sm" />
                    旁问 {listed.length}
                  </button>
                )}
                {encoding && <span>{encoding}</span>}
                {file?.truncated && <span>已截断</span>}
                {missing && <span className="doc-missing">文件不在了</span>}
              </div>
            </div>
          </header>
        }
        body={content}
        onSend={ask}
      />
      {pick &&
        file &&
        createPortal(
          <button
            type="button"
            className="fork-pick"
            style={{ left: pick.x, top: pick.y }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => fork(pick)}
          >
            <Icon name="fork" size="sm" /> 旁问
          </button>,
          document.body
        )}
    </>
  )
}
