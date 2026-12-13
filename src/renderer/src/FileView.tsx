import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { docKey, docLabel, normalizeDocPath } from '../../shared/docRef'
import { ENCODING_LABEL } from '../../shared/textEncoding'
import type { DocLocator, DocRef } from '../../shared/types'
import { buildTextLocator, resolveAnchor } from './anchor'
import { DocMarkdown } from './DocMarkdown'
import { boundaryOf, sourceElements, spansFromDom } from './docSelection'
import { docMarkers, mergeRanges, resolveSelection, type DocMark } from './docSource'
import { Icon } from './icons/Icon'
import { ImageView, type ImageSize } from './ImageView'
import { clearJumpWash, flashSourceJump } from './jumpWash'
import { codeLang, markdownFile } from './projectFiles'
import { PdfView, type PdfJumpTarget, type PdfPageState, type PdfOutlineItem } from './PdfView'
import { pickPdfPassage, type PdfPassage } from './pdfPick'
import { MOTION } from './motion'
import { PickChip } from './PickChip'
import { Presence } from './Presence'
import { useHeld } from './pop'
import { NEAR_TAIL, recallScroll, rememberScroll, restoreTop } from './scrollMemory'
import { releasePick, watchSelection, type PickedPassage } from './selection'
import { codeFence, selectionMarkdown } from './selectionMarkdown'
import { SourceCode } from './SourceCode'
import { useChat } from './store'
import { canGoBack, canGoForward, trailOf, trailOwner } from './fileTrail'
import { escapeTaken } from './transient'
import { zoomPercent, type ZoomControl } from './zoom'
import { useDismiss } from './dismiss'

/** A field the reader is typing into: Escape there belongs to the field. */
function isTypingThere(active: HTMLElement): boolean {
  if (active.isContentEditable) return true
  const tag = active.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

/** No snapshot to resolve against: every aside reads as moved away from its text. */
const NO_TEXT = { text: '', hash: '' }
const NO_MARKS: DocMark[] = []

/** One row of the reading page's own table of contents. */
interface FileHeading {
  title: string
  /** 1, 2 or 3 for a markdown heading; the row indents by one step. */
  level: number
  element: HTMLElement
}

/** A selection already measured against the file, waiting for the chip's click. */
interface DocPick {
  start: number
  end: number
  x: number
  y: number
  /** The selection itself, cloned: the quote is its markdown, not its raw text. */
  range: Range
  /** A selection in a PDF's text layer: already a page locator. */
  pdf?: PdfPassage
}

/** The file's own name, extension included: a document writes `turn.ts`. */
function fileName(doc: DocRef): string {
  if (doc.kind !== 'file') return docLabel(doc)
  const path = normalizeDocPath(doc.path)
  return path.slice(path.lastIndexOf('/') + 1)
}

/** The folder the file sits in; at the project root, the project's name. */
function folderName(doc: DocRef, project: string | undefined): string {
  if (doc.kind !== 'file') return ''
  const path = normalizeDocPath(doc.path)
  const at = path.lastIndexOf('/')
  return at < 0 ? (project ?? '') : path.slice(0, at)
}

/**
 * One file of the reader's project, filling the middle column.
 *
 * The column is a page, not a conversation: a head that names the file, and a
 * sheet that holds nothing but the file's text. Markdown goes through the same
 * pipeline as an answer, so a fence, a table or a formula reads the way it does
 * beside it; everything else is shown line by line with the line's offsets in
 * the file, so a selection resolves to an exact passage. The column has no
 * composer of its own: a selected passage is quoted into the conversation in
 * the right column, and this view only hands it over.
 *
 * The head sits outside the scroller, so the text fades under it rather than
 * scrolling beneath a sticky bar. States (`GB18030`, `已截断`) are data, not
 * explanations: the header never says more than what the file is and how to
 * leave it.
 */
export function FileView({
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
  const projectName = useChat(
    (s) => s.projects.find((item) => doc.kind === 'file' && item.id === doc.projectId)?.name
  )
  const ensureDoc = useChat((s) => s.ensureDoc)
  const reloadDoc = useChat((s) => s.reloadDoc)
  const closeFile = useChat((s) => s.closeFile)
  const focus = useChat((s) => s.focus)
  const convoOpen = useChat((s) => s.convoOpen)
  const focusThreadId = useChat((s) => s.focusThreadId)
  const setConvoOpen = useChat((s) => s.setConvoOpen)
  const quoteDoc = useChat((s) => s.quoteDoc)
  const docJump = useChat((s) => s.docJump)
  const clearDocJump = useChat((s) => s.clearDocJump)
  const trails = useChat((s) => s.trails)
  const goBackFile = useChat((s) => s.goBackFile)
  const goForwardFile = useChat((s) => s.goForwardFile)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const [pick, setPick] = useState<DocPick | null>(null)
  // Where the chip was when the words were quoted: the exit fades it there,
  // not in the corner of the window.
  const pickAt = useHeld(pick, MOTION.popOut * 1000)
  const [copied, setCopied] = useState(false)
  // Data the binary views read out of the file itself: the page the reader is
  // on, the image's natural size. The head shows them like any other datum.
  const [pdfPage, setPdfPage] = useState<PdfPageState | null>(null)
  const [imageSize, setImageSize] = useState<ImageSize | null>(null)
  // The zoom the file's view is showing, and the control it fills in. The view
  // owns the anchor and the scroll; the head only names the step.
  const [zoom, setZoom] = useState<number | null>(null)
  const zoomControl = useRef<ZoomControl | null>(null)
  // A page number being typed over the counter; null when the counter is text.
  const [pageJump, setPageJump] = useState<string | null>(null)
  // A jump waiting for the PDF view to resolve it once the page boxes exist.
  const [pdfJump, setPdfJump] = useState<PdfJumpTarget | null>(null)
  const jumpToken = useRef(0)
  // The document's own headings: markdown's h1–h3, or the PDF's outline. The
  // popover opens from the head; the active row follows the reader's scroll.
  const [headings, setHeadings] = useState<FileHeading[]>([])
  const [pdfOutline, setPdfOutline] = useState<PdfOutlineItem[]>([])
  const [tocOpen, setTocOpen] = useState(false)
  const [activeHeading, setActiveHeading] = useState(-1)
  const [progress, setProgress] = useState(0)
  const tocTrigger = useRef<HTMLButtonElement | null>(null)
  const tocPanel = useRef<HTMLDivElement | null>(null)
  // Which file a remembered place was restored for: a re-read changes the
  // snapshot but not the reader's place, so it must not restore again.
  const restored = useRef<string | null>(null)

  useDismiss({
    open: tocOpen,
    setOpen: setTocOpen,
    trigger: tocTrigger,
    panel: tocPanel,
    kind: 'popover',
    // The panel is anchored to the head; scrolling the page under it means the
    // reader is already looking somewhere else.
    closeOnScrollOutside: true
  })

  const key = docKey(doc)
  // A document is one file of a project today; the ref's other kinds have no
  // reader yet, and nothing here may watch or re-read them.
  const fileDoc = doc.kind === 'file' ? doc : null
  // The snapshot can be cleared without the file changing: opening the same
  // session from the rail is a fresh destination. Keyed on whether there is one
  // for this file, so a failure does not start a read loop.
  const hasSnapshot = openDoc?.key === key
  useEffect(() => {
    void ensureDoc(doc)
  }, [key, hasSnapshot, ensureDoc])

  // A chip measured against another file would fork the wrong passage, and a
  // page number or image size belongs to the file it was read from. This is a
  // layout effect so it clears before the new view's passive effects report
  // their first page and zoom; otherwise the reset would land after the report
  // and leave the head at 100% until the reader moved.
  useLayoutEffect(() => {
    setPick(null)
    setCopied(false)
    setPdfPage(null)
    setImageSize(null)
    setZoom(null)
    setPageJump(null)
    setPdfJump(null)
    setTocOpen(false)
    setHeadings([])
    setPdfOutline([])
    setActiveHeading(-1)
    setProgress(0)
  }, [key])

  // A highlight belongs to the file that was jumped into; leaving it must not
  // leave a layer behind on the next page.
  useEffect(() => () => clearJumpWash(), [key])

  // The file can change under the reader. The main process watches its folder,
  // and the window regaining focus is the fallback for a watcher that went
  // quiet (an atomic save, a network mount). Both only ask for a re-read: the
  // text and the marks resolve against the new snapshot, while an aside
  // already opened keeps the excerpt it was opened with.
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

  // Switching to a session or a new conversation unmounts this view without
  // going through closeFile; the file's token must not outlive the view. A
  // repeated release is a no-op, so changing files is safe too.
  useEffect(() => {
    if (!fileDoc) return
    const target = { projectId: fileDoc.projectId, path: fileDoc.path }
    return () => {
      void window.api.releaseDoc(target).catch(() => undefined)
    }
  }, [fileDoc?.projectId, fileDoc?.path])

  const file = openDoc?.key === key && openDoc.status === 'ready' ? openDoc.file : undefined
  // Text has marks and a copy action; a PDF and an image have their own views
  // (PdfView / ImageView) and their own bytes, and their locators never resolve
  // against `file.text`.
  const text = file?.kind === 'text' ? file : undefined
  const pdf = file?.kind === 'pdf' ? file : undefined
  const image = file?.kind === 'image' ? file : undefined
  const missing = openDoc?.key === key && openDoc.status === 'missing'
  const failure = openDoc?.key === key && openDoc.status === 'error' ? openDoc.error : undefined
  const path = doc.kind === 'file' ? normalizeDocPath(doc.path) : ''
  const asMarkdown = markdownFile(path)

  // The reader's place in this file. A file is not a conversation: one opened
  // for the first time starts at its beginning, so only a place that was
  // actually recorded is restored. Re-reads keep the place that was recorded.
  useLayoutEffect(() => {
    if (!scroller || !file) return
    if (restored.current !== key) {
      const spot = recallScroll(key)
      const max = scroller.scrollHeight - scroller.clientHeight
      scroller.scrollTop = spot ? restoreTop(spot, max).top : 0
      restored.current = key
    }
    const onScroll = () =>
      rememberScroll(key, {
        top: scroller.scrollTop,
        atBottom: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_TAIL
      })
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [scroller, key, file])

  // Markdown's headings, read from the same rendered page the reader sees:
  // a fence's `#` is not a heading, and a heading added by the pipeline is.
  // Below three headings a document has no outline worth a popover.
  useLayoutEffect(() => {
    if (!scroller || !text || !asMarkdown) {
      setHeadings([])
      return
    }
    const nodes = Array.from(
      scroller.querySelectorAll<HTMLElement>('.file-sheet h1, .file-sheet h2, .file-sheet h3')
    )
    setHeadings(
      nodes.map((element) => ({
        element,
        title: (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
        level: Number(element.tagName.slice(1))
      }))
    )
  }, [scroller, text, asMarkdown])

  // The reader's place in a text file, as a number: how much of the page has
  // passed the top edge. A file that fits is all read. The same frame also
  // finds the heading above the reader for the outline's active row.
  useEffect(() => {
    if (!scroller || !text) return
    let frame = 0
    const update = () => {
      frame = 0
      const max = scroller.scrollHeight - scroller.clientHeight
      setProgress(max > 1 ? Math.round((scroller.scrollTop / max) * 100) : 100)
      if (!headings.length) return
      // The jump leaves 16px of air above the heading; a heading that close to
      // the top edge is still the section the reader is in, not the one before.
      const top = scroller.getBoundingClientRect().top + 24
      // At the very top no heading has passed the edge yet; the reader is still
      // in the first section, so that is the row the outline marks.
      let active = 0
      headings.forEach((heading, index) => {
        if (heading.element.getBoundingClientRect().top <= top) active = index
      })
      setActiveHeading(active)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    update()
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [scroller, text, headings])

  // Both the marks in the text and the margin's list resolve against the same
  // answer; a streamed delta replaces the session but not its threads, so
  // neither is recomputed while an answer arrives.
  const marks = useMemo(
    () =>
      session
        ? docMarkers(session, doc, text ? { text: text.text, hash: text.hash } : NO_TEXT)
        : NO_MARKS,
    [session?.threads, doc, text?.text, text?.hash]
  )
  const ranges = useMemo(() => mergeRanges(marks), [marks])

  // A quoted passage's click opens the file here and says where to land. The
  // view is the one that knows its DOM (or its pages), so the store only hands
  // the jump over and this takes it once the file it names is on screen.
  useEffect(() => {
    if (!docJump || docJump.key !== key || !file) return
    const { locator } = docJump
    if (locator.kind === 'text') {
      if (!scroller) return
      clearDocJump(docJump)
      // The file may have changed since the quote was taken; the anchor is
      // searched again rather than trusted to its old offsets.
      const found = text ? resolveAnchor(locator, { text: text.text, hash: text.hash }) : undefined
      if (!found?.range) return
      const range = found.range
      // The next frame, not this one: the view has just been handed the file.
      requestAnimationFrame(() => {
        flashSourceJump(scroller, range.start, range.end, scroller)
      })
      return
    }
    if (locator.kind === 'pdfText' || locator.kind === 'pdfRegion') {
      // The page boxes are laid out by the PDF view's own effects; wait for the
      // page count it reports before a page number means anything.
      if (!pdfPage) return
      clearDocJump(docJump)
      setPdfJump({ locator, token: ++jumpToken.current })
      return
    }
    clearDocJump(docJump)
  }, [docJump, key, file, scroller, pdfPage?.pages, clearDocJump, text])

  // Read the selection while the DOM range is still the reader's: a chip click
  // comes later, and by then only its clone would be left.
  useEffect(() => {
    if (!scroller) return
    return watchSelection(scroller, (picked: PickedPassage | null) => {
      if (!picked) {
        setPick(null)
        return
      }
      // A PDF's spans carry no file offsets; the page's own text layer turns
      // the range into a page locator instead. Both roads end at the same chip.
      if (pdf) {
        const passage = pickPdfPassage(picked.range, pdf.hash)
        if (!passage) {
          setPick(null)
          return
        }
        setPick({ start: 0, end: 0, x: picked.x, y: picked.y, range: picked.range, pdf: passage })
        return
      }
      const elements = sourceElements(scroller)
      const from = boundaryOf(elements, picked.range.startContainer, picked.range.startOffset)
      const to = boundaryOf(elements, picked.range.endContainer, picked.range.endOffset)
      const resolved = from && to ? resolveSelection(spansFromDom(scroller, elements), from, to) : null
      if (!resolved) {
        setPick(null)
        return
      }
      setPick({
        start: resolved.start,
        end: resolved.end,
        x: picked.x,
        y: picked.y,
        range: picked.range
      })
    })
  }, [scroller, pdf])

  // Escape closes the file, but only when nothing else has claimed it. A
  // transient surface that owns Escape stops the event before it reaches here,
  // so this reads the same flags its own hook does: the settings sheet, a
  // question, a text field the reader is typing in.
  // ⌘[ and ⌘] step through this project's files, the way every browser and
  // editor goes back and forward. They are read here rather than on the store
  // so a text field the reader is typing in keeps its own brackets.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key !== '[' && event.key !== ']') return
      if (event.defaultPrevented || event.isComposing || event.repeat) return
      const active = document.activeElement
      if (active instanceof HTMLElement && isTypingThere(active)) return
      event.preventDefault()
      if (event.key === '[') goBackFile()
      else goForwardFile()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goBackFile, goForwardFile])

  // A trackpad's two-finger horizontal swipe arrives from the window as a
  // `swipe` event in Electron; a browser never sees it, so the listener is
  // attached to the page's own window and removed with the view.
  useEffect(() => {
    const host = window as unknown as {
      addEventListener?: (type: string, listener: (event: Event & { direction?: string }) => void) => void
      removeEventListener?: (type: string, listener: (event: Event & { direction?: string }) => void) => void
    }
    const onSwipe = (event: Event & { direction?: string }) => {
      if (event.direction === 'left') goBackFile()
      else if (event.direction === 'right') goForwardFile()
    }
    host.addEventListener?.('swipe', onSwipe)
    return () => host.removeEventListener?.('swipe', onSwipe)
  }, [goBackFile, goForwardFile])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      const state = useChat.getState()
      // A sheet or a question is above the page and has already taken the key.
      if (state.settingsOpen || escapeTaken()) return
      const active = document.activeElement
      if (active instanceof HTMLElement && isTypingThere(active)) return
      state.closeFile()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!session) return null

  /** A marked passage opens the newest aside that covers it. */
  const onBodyClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element
    const mark = target.closest('[data-aside]')
    if (!mark || !scroller?.contains(mark)) return
    // A copy button or a link inside a marked fence keeps its own action.
    const control = target.closest('a, button')
    if (control && mark.contains(control)) return
    const ids = (mark.getAttribute('data-aside') ?? '').split(/\s+/).filter(Boolean)
    const newest = ids[ids.length - 1]
    if (!newest || !session.threads[newest]) return
    // A marked passage opens the newest aside that covers it, in the right
    // column; the conversation layer makes room for it if it was shut.
    focus(newest)
    setConvoOpen(true)
  }

  const takeQuote = (at: DocPick) => {
    if (at.pdf) {
      releasePick()
      setPick(null)
      window.getSelection()?.removeAllRanges()
      quoteDoc(doc, at.pdf.locator, at.pdf.text)
      return
    }
    if (!text) return
    const locator: DocLocator = buildTextLocator({
      text: text.text,
      start: at.start,
      end: at.end,
      docHash: text.hash
    })
    // A markdown document is quoted as the markdown its selection shows: a
    // formula, a fence or a table keeps its shape. A figure has no such text
    // (its SVG labels are not the passage), so the file's own source is what
    // stands in. A plain source file is its own text, fenced as code.
    const source = locator.kind === 'text' ? locator.text : ''
    const lang = asMarkdown ? '' : codeLang(path)
    const passage = asMarkdown
      ? selectionMarkdown(at.range) || source
      : source
        ? codeFence(source, lang === 'text' ? '' : lang)
        : ''
    // The reader acted on the selection: the chip and its claim on that
    // passage go, so a later press cannot show a chip for text already taken.
    releasePick()
    setPick(null)
    window.getSelection()?.removeAllRanges()
    if (!passage.trim()) return
    quoteDoc(doc, locator, passage)
  }

  const copy = () => {
    if (!text) return
    void navigator.clipboard.writeText(text.text)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  /** Enter a page number: out-of-range clamps, an empty field just closes. */
  const commitPageJump = () => {
    if (!pdfPage) return
    const parsed = Number.parseInt(pageJump ?? '', 10)
    if (Number.isFinite(parsed)) {
      const target = Math.min(pdfPage.pages, Math.max(1, parsed))
      zoomControl.current?.jump?.(target)
    }
    setPageJump(null)
  }

  const name = fileName(doc)
  const folder = folderName(doc, projectName)
  // The trail belongs to this file's project, so the arrows answer for the
  // place the reader is in rather than for the whole window.
  const owner = trailOwner(doc, session?.id)
  const trail = trailOf(trails, owner)
  const back = canGoBack(trail)
  const ahead = canGoForward(trail)
  const encoding = text && text.encoding !== 'utf-8' ? ENCODING_LABEL[text.encoding] : undefined
  // One list, whichever document is open: markdown's rendered headings or the
  // PDF's own outline. The active row is the last one at or above the reader.
  const tocRows: {
    title: string
    level: number
    page?: number
    element?: HTMLElement
  }[] = pdf
    ? pdfOutline.map((item) => ({
        title: item.title,
        level: Math.min(2, Math.max(0, item.depth)),
        page: item.page
      }))
    : headings.map((heading) => ({
        title: heading.title,
        level: Math.min(2, Math.max(0, heading.level - 1)),
        element: heading.element
      }))
  const tocAvailable = pdf ? pdfOutline.length > 0 : asMarkdown && headings.length >= 3
  const activePdfRow = pdfPage
    ? pdfOutline.reduce((best, item, index) => (item.page <= pdfPage.page ? index : best), -1)
    : -1
  const activeRow = pdf ? activePdfRow : activeHeading

  const goToToc = (index: number) => {
    setTocOpen(false)
    if (pdf) {
      const page = tocRows[index]?.page
      if (page) zoomControl.current?.jump?.(page)
      return
    }
    const element = tocRows[index]?.element
    if (!scroller || !element) return
    // A little air above the heading, so it does not start under the head's
    // fade after the jump.
    const top =
      element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop -
      16
    scroller.scrollTop = Math.max(0, top)
  }

  return (
    <>
      <header className="page-head file-head">
        {!rail && (
          <span className="rail-folded-acts">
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
          </span>
        )}
        <div className="file-head-row">
          <div className="file-titles">
            <div className="file-dir-row">
              <span className="file-trail" role="group" aria-label="文件历史">
                <button
                  type="button"
                  className="file-trail-step"
                  onClick={goBackFile}
                  disabled={!back}
                  aria-label="上一个文件"
                  data-name="上一个文件"
                  aria-keyshortcuts="Meta+[ Control+["
                >
                  <Icon name="arrow-left" size="sm" />
                </button>
                <button
                  type="button"
                  className="file-trail-step"
                  onClick={goForwardFile}
                  disabled={!ahead}
                  aria-label="下一个文件"
                  data-name="下一个文件"
                  aria-keyshortcuts="Meta+] Control+]"
                >
                  <Icon name="arrow-right" size="sm" />
                </button>
              </span>
              <span className="file-dir" title={path || name}>
                {folder}
              </span>
              {missing && <span className="file-gone">文件不在了</span>}
            </div>
            <h1 className="file-name" title={name}>
              {name}
            </h1>
          </div>
          <div className="file-meta">
            {encoding && <span>{encoding}</span>}
            {text?.truncated && <span>已截断</span>}
            {text && (
              <span className="file-progress" aria-label="阅读进度">
                {progress}%
              </span>
            )}
            {tocAvailable && (
              <span className="file-toc-anchor">
                <button
                  ref={tocTrigger}
                  type="button"
                  className="file-act"
                  aria-haspopup="menu"
                  aria-expanded={tocOpen}
                  onClick={() => setTocOpen(!tocOpen)}
                >
                  目录
                </button>
                <Presence
                  open={tocOpen}
                  kind="pop"
                  initial
                  ref={tocPanel}
                  className="file-toc"
                  style={{ transformOrigin: 'top right' }}
                  role="menu"
                  aria-label="目录"
                >
                  <div className="file-toc-list">
                    {tocRows.map((row, index) => (
                      <button
                        key={`${index}-${row.title}`}
                        type="button"
                        role="menuitem"
                        className="file-toc-row"
                        data-level={row.level}
                        data-active={index === activeRow}
                        title={row.title}
                        onClick={() => goToToc(index)}
                      >
                        <span>{row.title}</span>
                      </button>
                    ))}
                  </div>
                </Presence>
              </span>
            )}
            {pdf && pdfPage && (
              <span className="file-pages">
                {pdfPage.pages > 1 ? (
                  pageJump !== null ? (
                    <>
                      <input
                        className="file-page-input"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={pdfPage.pages}
                        value={pageJump}
                        autoFocus
                        aria-label="跳到页"
                        onFocus={(event) => event.currentTarget.select()}
                        onChange={(event) => setPageJump(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            commitPageJump()
                          } else if (event.key === 'Escape') {
                            event.preventDefault()
                            event.stopPropagation()
                            setPageJump(null)
                          }
                        }}
                        onBlur={() => setPageJump(null)}
                      />
                      <span>/ {pdfPage.pages}</span>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="file-pages-now"
                      onClick={() => setPageJump(String(pdfPage.page))}
                      aria-label="跳到指定页"
                      data-name="跳到指定页"
                    >
                      {`${pdfPage.page} / ${pdfPage.pages}`}
                    </button>
                  )
                ) : (
                  <span>1 页</span>
                )}
              </span>
            )}
            {image && imageSize && (
              <span>{`${imageSize.width} × ${imageSize.height}`}</span>
            )}
            {((pdf && pdfPage) || (image && imageSize)) && (
              <span className="file-zoom">
                <button
                  type="button"
                  className="file-zoom-step"
                  onClick={() => zoomControl.current?.step(-1)}
                  aria-label="缩小"
                  data-name="缩小"
                >
                  <Icon name="minus" size="sm" />
                </button>
                <button
                  type="button"
                  className="file-zoom-value"
                  onClick={() => zoomControl.current?.fit()}
                  aria-label="适应宽度"
                  data-name="适应宽度"
                >
                  {zoomPercent(zoom ?? 1)}%
                </button>
                <button
                  type="button"
                  className="file-zoom-step"
                  onClick={() => zoomControl.current?.step(1)}
                  aria-label="放大"
                  data-name="放大"
                >
                  <Icon name="plus" size="sm" />
                </button>
              </span>
            )}
            {!convoOpen && focusThreadId === null && (
              <button type="button" className="file-act" onClick={() => setConvoOpen(true)}>
                对话
              </button>
            )}
            {text && !asMarkdown && (
              <button type="button" className="file-act" onClick={copy} aria-live="polite">
                {copied ? '已复制' : '复制'}
              </button>
            )}
          </div>
          <button
            type="button"
            className="close"
            onClick={closeFile}
            aria-label="关闭文件"
            data-name="关闭文件"
          >
            <Icon name="close" />
          </button>
        </div>
      </header>
      {/* Keyed by file: a switch or a step through the trail is a new page, and
          the fade is what says so. The reader's place was restored in a layout
          effect before this node first painted, so the page that fades in is
          already the right part of the document — never the top, then a jump. */}
      <div
        className="pane-scroll page-scroll file-scroll file-body-in"
        key={key}
        ref={setScroller}
        onClick={onBodyClick}
      >
        {failure ? (
          <article className="file-sheet">
            <p className="file-error">{failure}</p>
          </article>
        ) : file ? (
          text ? (
            asMarkdown ? (
              <DocMarkdown source={text.text} ranges={ranges} scope={key} />
            ) : (
              <article className="file-sheet file-code">
                <SourceCode text={text.text} path={path} ranges={ranges} />
              </article>
            )
          ) : pdf ? (
            // Keyed by URL: a reload is a new hash and a new document, and the
            // old one's transport must not outlive it. The view reports the
            // page count and the page under the reader's top edge to the head.
            <PdfView
              key={pdf.url}
              file={pdf}
              scroller={scroller}
              memoryKey={key}
              control={zoomControl}
              jumpTarget={pdfJump}
              onJumped={() => setPdfJump(null)}
              onPage={setPdfPage}
              onZoom={setZoom}
              onOutline={setPdfOutline}
            />
          ) : image ? (
            <ImageView
              key={image.url}
              file={image}
              scroller={scroller}
              memoryKey={key}
              control={zoomControl}
              onSize={setImageSize}
              onZoom={setZoom}
            />
          ) : (
            <article className="file-sheet" />
          )
        ) : null}
      </div>
      {file &&
        createPortal(
          // The chip leaves back into the passage: `pick` is cleared the moment
          // the words are quoted, so its last place is held for the exit.
          <PickChip open={Boolean(pick)} at={pickAt}>
            <button
              type="button"
              className="fork-pick quote-pick"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick && takeQuote(pick)}
            >
              <Icon name="quote" size="sm" /> 引用
            </button>
          </PickChip>,
          document.body
        )}
    </>
  )
}
