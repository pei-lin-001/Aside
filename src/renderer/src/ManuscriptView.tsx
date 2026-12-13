/**
 * One manuscript, filling the middle column.
 *
 * The head is the page band: the title as the document has it, the save state,
 * and 导出. Everything below is the editor, mounted once per manuscript and
 * owning the paper sheet itself (its margins, its typography, its toolbar) —
 * this view never draws inside it.
 *
 * Two rules from `docs/interaction.md` decide most of the code here:
 *
 * - The manuscript being written belongs to the manuscript, not to the screen.
 *   A save queued for one manuscript is flushed before another opens, and a
 *   leave (切换文稿 / 关闭视图 / 退出) flushes too (`autosave.ts`).
 * - The reader's typing is never replaced by 已保存 after a failed write: the
 *   autosave keeps the text queued and the head offers 重试.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Node as PMNode } from 'prosemirror-model'
import type {
  ManuscriptDocumentFile,
  ManuscriptSnapshot,
  ManuscriptSnapshotContent
} from '../../shared/types'
import type { ManuscriptRef } from './store/types'
import type { Reference } from '../../shared/writing/schema/json'
import { migrateDocJson } from '../../shared/writing/schema/json'
import { manuscriptSchema } from '../../shared/writing/schema/schema'
import { sheetStyle } from './writing/pageLayout'
import { useDismiss } from './dismiss'
import { Icon } from './icons/Icon'
import { Presence } from './Presence'
import { Spinner } from './Spinner'
import { useChat } from './store'
import { Autosave, bindAutosave, flushRetained, retainedDraft, type SaveState } from './writing/autosave'
import { createWritingEditor } from './writing/editor/index'
import { editableFor } from './writing/editor/api'
import { manuscriptZoom, type ManuscriptZoomState } from './writing/editor/nav/zoom'
import { manuscriptOutline, type OutlineState } from './writing/editor/nav/outline'
import { pendingSuggestions } from './writing/editor/commands'
import type { CitationInfo, WritingEditor } from './writing/editor/api'
import { numberDocument } from '../../shared/writing/schema/numbering'
import { problemText } from '../../shared/writing/schema/problems'
import { formatCitations } from '../../shared/writing/citations/index'
import { fillMissingReference } from '../../shared/writing/citations/fromCsl'
import { ReferenceSheet } from './writing/references/ReferenceSheet'
import { CitationSheet } from './writing/references/CitationSheet'
import { incompleteEntries } from './writing/references/referenceFields'
import { ReferenceFillGuard, referenceRequestId } from './writing/references/referenceFill'
import { rectOf } from './writing/references/placement'
import type { Rect } from './writing/editor/floating'
import { ManuscriptActions } from './writing/ManuscriptActions'
import { signatureOf, type ManuscriptLive } from './writing/manuscriptAsk'
import { resolveAnchor } from '../../shared/writing/anchor'
import { exportMenuItems, type ExportFormat } from './writing/exportMenu'
import { ReferencePicker } from './writing/ReferencePicker'
import { zoomPercent } from './zoom'
// history
import { HistoryCompare, HistoryPanel } from './writing/HistoryPanel'
// history end

/**
 * The live document as the store keeps it, with its fingerprint read on demand.
 *
 * `signatureOf` serialises and walks the whole document, and the send path is
 * its only reader; computing it on every keystroke asked the browser to hash
 * 60 000 characters per character typed. The getter keeps the store's shape
 * (`signature: string`) while paying that cost once, at the send that reads it.
 */
function liveOf(document: ManuscriptDocumentFile, references: Reference[]): ManuscriptLive {
  let signature: string | null = null
  return {
    document,
    references,
    get signature(): string {
      if (signature === null) signature = signatureOf(document)
      return signature
    }
  }
}

/** What one save carries: the document file and its reference list. */
interface Payload {
  document: ManuscriptDocumentFile
  references: Reference[]
}

// history
/**
 * What one comparison is: the version being looked at, and the page it is
 * compared against. Both sides are the same shape the editor loads and saves, so
 * the diff module needs no conversion and a restore hands the editor exactly
 * what a read from disk would.
 */
interface HistoryView {
  id: string
  /** The row the reader picked: its time and reason name the version. */
  snapshot: ManuscriptSnapshot
  version: ManuscriptSnapshotContent
  current: ManuscriptSnapshotContent
}
// history end

export function ManuscriptView({
  manuscript,
  rail,
  onToggleRail
}: {
  manuscript: ManuscriptRef
  rail: boolean
  onToggleRail: () => void
}) {
  const open = useChat((s) => s.manuscriptDoc)
  const save = useChat((s) => s.manuscriptSave)
  const setSave = useChat((s) => s.setManuscriptSave)
  const showList = useChat((s) => s.showManuscripts)
  const closeManuscript = useChat((s) => s.closeManuscript)
  // A manuscript fills the middle column like a file, so the right column is
  // the conversation beside it — and the way back to it when it is closed is
  // the same quiet 对话 the file head shows.
  const convoOpen = useChat((s) => s.convoOpen)
  const focusThreadId = useChat((s) => s.focusThreadId)
  const setConvoOpen = useChat((s) => s.setConvoOpen)
  const notify = useChat((s) => s.notify)
  const notifyError = useChat((s) => s.notifyError)
  const [mount, setMount] = useState<HTMLDivElement | null>(null)
  /**
   * The row the rewrite layer draws in, in the flow of the page.
   *
   * It sits between the head and the editor rather than inside the editor, so a
   * request or a count takes room instead of covering a line of the passage it
   * is about; `ManuscriptActions` compensates the scroll for the room it takes.
   */
  const [band, setBand] = useState<HTMLDivElement | null>(null)
  const [busy, setBusy] = useState<ExportFormat | null>(null)
  const editor = useRef<WritingEditor | null>(null)
  /**
   * The editor as React can see it, with the manuscript it was built for. The
   * key matters: on a switch the props name the new manuscript one render before
   * the old editor is destroyed, and a jump read in that render would be applied
   * to the wrong page.
   */
  const [live, setLive] = useState<{ key: string; editor: WritingEditor } | null>(null)
  /** Bumped on every change, so a running rewrite follows the words. */
  const [revision, setRevision] = useState(0)
  const setManuscriptLive = useChat((s) => s.setManuscriptLive)
  const docJump = useChat((s) => s.docJump)
  const clearDocJump = useChat((s) => s.clearDocJump)
  const manuscriptKey = `manuscript:${manuscript.projectId}:${manuscript.folder}`
  // The page's zoom: the head owns the buttons, the editor owns the sheet, and
  // both read the same channel (`nav/zoom.ts`). It is the manuscript's own
  // scale, remembered beside the file reader's under the same view-preferences
  // key, so closing and re-opening the manuscript comes back to it.
  const zoom = useMemo(() => manuscriptZoom(manuscriptKey), [manuscriptKey])
  const [zoomState, setZoomState] = useState<ManuscriptZoomState>(() => ({
    value: zoom.value,
    auto: zoom.auto,
    paper: zoom.paper,
    pad: zoom.pad,
    desk: zoom.desk
  }))
  useEffect(() => {
    setZoomState({
      value: zoom.value,
      auto: zoom.auto,
      paper: zoom.paper,
      pad: zoom.pad,
      desk: zoom.desk
    })
    return zoom.subscribe(setZoomState)
  }, [zoom])
  // The outline's switch. The tree is the editor's (it owns the document), the
  // button is the head's, and both read this channel (`nav/outline.ts`), the way
  // the head and the sheet share the zoom: the count is what decides whether
  // the button has anything to open — a document without headings does not.
  const outline = useMemo(() => manuscriptOutline(manuscriptKey), [manuscriptKey])
  const [outlineState, setOutlineState] = useState<OutlineState>(() => ({
    pinned: outline.pinned,
    overlay: outline.overlay,
    gap: outline.gap,
    count: outline.count,
    mode: outline.mode
  }))
  useEffect(() => {
    // The count is the editor's and outlives the editor: the channel keeps it,
    // and a head drawn before the next editor has read the document shows the
    // switch the same way it was last seen rather than flickering it away.
    setOutlineState({
      pinned: outline.pinned,
      overlay: outline.overlay,
      gap: outline.gap,
      count: outline.count,
      mode: outline.mode
    })
    return outline.subscribe(setOutlineState)
  }, [outline, live])
  /**
   * The head and the selection band are the paper's column too: the head is
   * `styles.css`'s and the band is the selection layer's, so neither can read
   * the editor's own box. The zoom publishes the painted paper as three custom
   * properties (`nav/zoom.ts`), and these two rows are sized from them, so the
   * head, the toolbar and the paper share one left and one right edge at every
   * pane width. Absolute rather than the paper's layout width times a scale,
   * because nothing here should have to know the A4 arithmetic.
   */
  const writer = useRef<Autosave<Payload> | null>(null)
  // A picker request is shown here, not by the editor, so the overlay follows
  // this app's transient contract; the answer travels back through the promise.
  const pickerResolve = useRef<((reference: Reference | null) => void) | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  // The two reference surfaces: the full editor for one bibliography entry, and
  // the small locator sheet a citation marker opens.
  // `id: null` is a new entry: the sheet opens from an empty draft and its
  // save returns the item to the citation picker that asked for it.
  const [refSheet, setRefSheet] = useState<{ id: string | null; anchor: DOMRect } | null>(null)
  const [citeSheet, setCiteSheet] = useState<{ info: CitationInfo; anchor: DOMRect } | null>(null)
  // Background autofill never overwrites a hand-edited entry.
  const fillGuard = useRef(new ReferenceFillGuard())
  const fillRequests = useRef(new Set<string>())
  // The export menu is a sibling of the head, not a child: the head is its own
  // stacking context (`.page-head` z-index 2) and the editor's toolbar is
  // another one at the same level, so a menu inside the head would be painted
  // underneath the toolbar whatever its z-index says.
  const [menuOpen, setMenuOpen] = useState(false)
  const menuTrigger = useRef<HTMLButtonElement | null>(null)
  // Anchored by its right edge, so the menu grows left from the 导出 button and
  // never past the head's right edge however narrow the pane is.
  const [menuAt, setMenuAt] = useState<{ right: number; y: number } | null>(null)

  // history
  // 历史 opens a panel of versions; choosing one replaces the editor with a
  // read-only comparison of that version (on the left) against what is on screen
  // (on the right). The editor stays mounted underneath, so 返回 puts the reader
  // back exactly where they were — selection, undo history and all.
  const listHistory = useChat((s) => s.listHistory)
  const readHistory = useChat((s) => s.readHistory)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyAt, setHistoryAt] = useState<{ right: number; y: number } | null>(null)
  const historyTrigger = useRef<HTMLButtonElement | null>(null)
  const [compare, setCompare] = useState<HistoryView | null>(null)
  const [restoring, setRestoring] = useState(false)
  /**
   * The document a restore put in place, waiting for the editor to be rebuilt
   * from it. `null` means the manuscript read from disk is what the page shows.
   */
  const [restored, setRestored] = useState<ManuscriptSnapshotContent | null>(null)
  // history end

  /** The anchor a surface opens at when its entry has scrolled out of view. */
  const viewportAnchor = (): DOMRect =>
    new DOMRect(window.innerWidth / 2, window.innerHeight / 3, 0, 0)

  const showReference = useCallback((id: string, anchor: DOMRect) => {
    setCiteSheet(null)
    setRefSheet({ id, anchor })
  }, [])

  const showCitation = useCallback((info: CitationInfo, anchor: DOMRect) => {
    setRefSheet(null)
    setCiteSheet({ info, anchor })
  }, [])

  /**
   * The background half of a library citation: the main process finds the
   * paper's DOI in its parsed text, and the entry is enriched in place if the
   * reader has not touched it in the meantime. Failures are silence — the
   * missing-fields tag under the bibliography is the state the reader sees.
   */
  const fillReference = useCallback((reference: Reference, paperId: string) => {
    const id = reference.id
    const version = fillGuard.current.begin(id)
    const requestId = referenceRequestId()
    fillRequests.current.add(requestId)
    void window.api.writing
      .fillReference({ requestId, paperId })
      .then((reply) => {
        if (reply.status !== 'ok') return
        if (!fillGuard.current.mayApply(id, version)) return
        const current = editor.current
        if (!current || typeof current.updateReference !== 'function') return
        const held = current.getManuscript()
        const existing = held.references.find((item) => item.id === id)
        if (!existing) return
        current.updateReference(fillMissingReference(existing, reply.reference))
      })
      .catch(() => undefined)
      .finally(() => fillRequests.current.delete(requestId))
  }, [])

  const markReferenceEdited = useCallback((id: string) => {
    fillGuard.current.changed(id)
  }, [])

  // An autofill belongs to the manuscript it started in: switching away is a
  // cancel, and the guard starts fresh on the next page.
  useEffect(() => {
    fillGuard.current.reset()
    return () => {
      for (const requestId of fillRequests.current)
        window.api.writing.cancelReference(requestId)
      fillRequests.current.clear()
    }
  }, [manuscriptKey])

  const status = open?.status
  const record = open?.record
  // The title the head prints: the document's own title, which the editor keeps
  // up to date through the same saves the list reads.
  const [title, setTitle] = useState(() => record?.title ?? manuscript.folder)
  useEffect(() => {
    if (record?.title) setTitle(record.title)
  }, [record?.title])

  // history
  // One manuscript's restore is not another's page: leaving the view (or
  // switching manuscripts) drops it, so the next editor is built from the file.
  useEffect(() => {
    setRestored(null)
    setCompare(null)
    setHistoryOpen(false)
  }, [open?.key])
  // history end

  const flush = useCallback(async () => {
    await writer.current?.flush()
  }, [])

  useEffect(() => {
    if (status !== 'ready' && status !== 'invalid') return
    const live = new Autosave<Payload>({
      // A write that fails is kept under the manuscript's id, so leaving the
      // page cannot lose it (`autosave.ts`).
      key: manuscriptKey,
      save: async (payload) => {
        await window.api.writing.save({
          projectId: manuscript.projectId,
          folder: manuscript.folder,
          document: payload.document,
          references: payload.references
        })
      },
      onState: (state: SaveState) => setSave(state)
    })
    writer.current = live
    const release = bindAutosave(live)
    // The text a leave kept and the write to disk disagree: the head says so
    // until one of them succeeds again.
    const held = retainedDraft<Payload>(manuscriptKey)
    if (held) setSave({ state: 'failed', message: held.message })
    return () => {
      // Leaving writes first: the last keystroke is not lost to a click on
      // another manuscript or a closed view.
      void live.flush()
      release()
      live.dispose()
      if (writer.current === live) writer.current = null
    }
  }, [open?.key, status, manuscript.folder, manuscript.projectId, manuscriptKey, setSave])

  // The editor itself: one per manuscript, never re-created for a save state.
  useEffect(() => {
    if (!mount || !record || (status !== 'ready' && status !== 'invalid')) return
    // A text a leave kept is newer than the file on disk, so the page is built
    // from it and the write is retried: opening the manuscript again is the
    // moment the reader is looking at it, and the disk should catch up.
    const held = retainedDraft<Payload>(manuscriptKey)
    if (held) {
      void flushRetained(manuscriptKey).then((complete) => {
        // Only say 已保存 when nothing has been typed since: a queued keystroke
        // has announced 保存中 already.
        if (complete && !writer.current?.dirty) setSave({ state: 'idle' })
      })
    }
    // history
    // A restore replaces the page the editor is built from; the mount is the
    // same element, so the editor is torn down and made again from the old
    // document — the path a read from disk takes.
    const opening = restored ?? held?.payload ?? {
      document: record.document,
      references: record.references
    }
    // history end
    const instance = createWritingEditor({
      mount,
      manuscript: {
        // A file written by a build that let a title sit anywhere is repaired
        // here, before the editor sees it: `record`, `held` and `restored` all
        // arrive through this one `opening`.
        doc: PMNode.fromJSON(manuscriptSchema, migrateDocJson(opening.document.doc)),
        references: opening.references
      },
      // A manuscript this build cannot save is opened to be read: showing the
      // problems is useful, taking keystrokes that cannot be written is not.
      editable: editableFor(status),
      onChange: (changed) => {
        const document: ManuscriptDocumentFile = {
          schemaVersion: record.document.schemaVersion,
          doc: changed.doc.toJSON()
        }
        // Serialised at once: the queue holds plain JSON, so a save that lands
        // later cannot write a ProseMirror node the reader has since edited.
        writer.current?.change({ document, references: changed.references })
        // The right column's next question must see this keystroke, not the last
        // autosave; the fingerprint that says whether the draft changed since
        // the conversation was last given it is read when a question is sent,
        // not here — it walks the whole serialised document (see `liveOf`).
        setManuscriptLive(liveOf(document, changed.references))
        setRevision((count) => count + 1)
        const next = manuscriptTitle(changed.doc)
        // structure: an emptied title is not "no change" — the folder's name
        // stands again, the same rule the list and the export's file name use
        // (`titleOf`: the title's words, else the folder). `record.title` is
        // what the title *was* when the page opened, which is exactly what must
        // not come back here.
        setTitle(next || manuscript.folder)
      },
      saveAsset: async (file) => {
        const bytes = new Uint8Array(await file.arrayBuffer())
        return window.api.writing.saveAsset({
          projectId: manuscript.projectId,
          folder: manuscript.folder,
          name: file.name,
          mime: file.type,
          bytes
        })
      },
      assetUrl: (src) => window.api.writing.assetUrl(manuscript.projectId, manuscript.folder, src),
      pickReference: () => {
        pickerResolve.current?.(null)
        return new Promise<Reference | null>((resolve) => {
          pickerResolve.current = resolve
          setPickerOpen(true)
        })
      },
      // The editor owns the press; the shell owns the surface it opens.
      onOpenReference: showReference,
      onOpenCitation: showCitation
    })
    editor.current = instance
    setLive({ key: `manuscript:${manuscript.projectId}:${manuscript.folder}`, editor: instance })
    // The page as read from disk is already the open document: a question asked
    // before the first keystroke still carries what is on screen.
    const opened = instance.getManuscript()
    const document: ManuscriptDocumentFile = {
      schemaVersion: record.document.schemaVersion,
      doc: opened.doc.toJSON()
    }
    setManuscriptLive(liveOf(document, opened.references))
    return () => {
      instance.destroy()
      setLive(null)
      setManuscriptLive(null)
      if (editor.current === instance) editor.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `restored` is the page
  }, [mount, record, status, manuscript.folder, manuscript.projectId, restored, showReference, showCitation])

  // A quote in the conversation opens this manuscript and says where to land.
  // The anchor is searched again in the document as it is now — the passage may
  // have moved — and a passage that is gone is said out loud rather than landed
  // on whatever the offsets point at today.
  useEffect(() => {
    if (!docJump || docJump.key !== manuscriptKey) return
    if (!live || live.key !== manuscriptKey) return
    const locator = docJump.locator
    if (locator.kind !== 'manuscriptText') return
    const jump = docJump
    clearDocJump(jump)
    const found = resolveAnchor(live.editor.getManuscript().doc, locator.anchor)
    if (!found) {
      notify('引文位置已改动')
      return
    }
    // The next frame: the view has just been handed the jump, and the sheet may
    // still be laying out.
    requestAnimationFrame(() => live.editor.seek(found.from, found.to))
  }, [docJump, manuscriptKey, live, clearDocJump, notify])

  // The window is hidden (a quit, the app behind another one) — the reader is
  // leaving, so the debounce is cut short rather than waiting for a timer that
  // may not run again.
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) void flush()
    }
    const onUnload = () => void flush()
    window.addEventListener('visibilitychange', onHide)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [flush])

  // history
  /**
   * Shows one version against the page.
   *
   * Reading is one IPC call and the answer is held here, not in the store: the
   * comparison belongs to this screen, and a store copy would outlive it. The
   * save is flushed first, so the "current" side is what is really on disk —
   * otherwise a comparison could show the reader their own last sentence as an
   * addition the version already contains.
   */
  const openHistory = async (snapshot: ManuscriptSnapshot) => {
    setHistoryOpen(false)
    // The panel is gone before the read; a version read into a comparison the
    // reader has already left would replace what they went back to.
    await flush()
    const held = editor.current?.getManuscript()
    const current = held
      ? {
          document: { schemaVersion: record?.document.schemaVersion ?? 1, doc: held.doc.toJSON() },
          references: held.references
        }
      : null
    const version = await readHistory(manuscript, snapshot.id)
    if (!version || !current) return
    setCompare({ id: snapshot.id, snapshot, version, current })
  }

  /**
   * Puts the chosen version back, and keeps the version it replaces.
   *
   * The order is the whole point, and it is the race the task names. A queued
   * autosave is a timer that will fire with the text the reader typed *before*
   * the restore; once the editor holds the restored document that timer would
   * write the old text back over it. So:
   *
   * 1. flush — the debounce is written and the timer is gone (a write already in
   *    flight is awaited), so no old text is left in the queue;
   * 2. save what is on screen with `snapshot: 'before-restore'` — one call, so
   *    the version and the file cannot disagree about what "before" was, and the
   *    version the reader is about to lose stays in the list;
   * 3. hand the old document to the editor and write it through the normal save
   *    path, which is what makes `document.json` the old version and gives the
   *    restore an `auto` version of its own.
   *
   * The editor is rebuilt from the restored document rather than mutated: the
   * editor's own API is frozen and has no "replace the document", and a rebuild
   * takes exactly the path a read from disk takes.
   */
  const restore = async (view: HistoryView) => {
    if (restoring) return
    setRestoring(true)
    try {
      await flush()
      await window.api.writing.save({
        projectId: manuscript.projectId,
        folder: manuscript.folder,
        document: view.current.document,
        references: view.current.references,
        snapshot: 'before-restore'
      })
      const restored = await readHistory(manuscript, view.id)
      if (!restored) return
      // 3. The restored document becomes the page *and* the file. The write is
      //    explicit: the editor does not call `onChange` for the document it was
      //    created with, so waiting for the reader's next keystroke would leave
      //    the old text on disk until they typed.
      await window.api.writing.save({
        projectId: manuscript.projectId,
        folder: manuscript.folder,
        document: restored.document,
        references: restored.references
      })
      setRestored(restored)
      setCompare(null)
      notify('已恢复')
    } catch (error) {
      notifyError(error, { what: '恢复版本' })
    } finally {
      setRestoring(false)
    }
  }
  // history end

  const exportNow = async (format: ExportFormat) => {
    if (busy) return
    const current = editor.current
    if (!current) return
    setBusy(format)
    try {
      // An export is of what is on screen; write it first so the file on disk
      // and the exported document agree.
      await flush()
      const held = current.getManuscript()
      const result = await window.api.writing.export({
        format,
        projectId: manuscript.projectId,
        folder: manuscript.folder,
        doc: held.doc.toJSON(),
        references: held.references,
        baseName: title || manuscript.folder
      })
      if (result.failed) {
        // The write failed after the reader chose a folder; name that folder and
        // say "写入", not the bare "没有权限读取" a shared fs code would give.
        const folder =
          result.failed.folder.split(/[\\/]/).filter(Boolean).pop() ?? result.failed.folder
        notifyError(new Error(result.failed.message), {
          what: '导出',
          fs: { action: 'write', target: folder }
        })
        return
      }
      if (result.canceled) return
      // `warnings` are already short Chinese counts ("2 条公式未能转换"), so they
      // belong on the line itself: a reader who exported and walked away must
      // see that something was left behind without opening 详情.
      notify(result.warnings?.length ? `已导出 · ${result.warnings.join(' · ')}` : '已导出', {
        ...(result.path
          ? {
              action: {
                label: '在访达中显示',
                target: { kind: 'reveal-file' as const, path: result.path }
              }
            }
          : {})
      })
    } catch (error) {
      notifyError(error, { what: '导出' })
    } finally {
      setBusy(null)
    }
  }

  const answer = (reference: Reference | null, paperId?: string) => {
    const resolve = pickerResolve.current
    pickerResolve.current = null
    setPickerOpen(false)
    resolve?.(reference)
    // The citation lands first; the metadata follows in the background.
    if (reference && paperId) fillReference(reference, paperId)
  }

  /** The DOM row of one bibliography entry, for scrolling and anchoring. */
  const entryElement = (id: string): HTMLElement | null => {
    if (!mount) return null
    return (
      [...mount.querySelectorAll<HTMLElement>('.we-bib-item')].find(
        (item) => item.dataset.id === id
      ) ?? null
    )
  }

  /**
   * The two boxes the sheets point at, read live.
   *
   * Both anchors live in the page, and the page under a sheet is not still: it
   * scrolls, and the paper's fit-width zoom re-lays it out and re-anchors the
   * scroller when the window or a column changes width — a few frames after the
   * resize, so the box the press landed on can be stale before the sheet has
   * painted. The sheets ask again through these, once a frame
   * (`references/placement.ts`). `null` means the anchor is gone and there is
   * nothing left for the sheet to point at.
   */
  const entryAnchor = (id: string) => (): DOMRect | null =>
    entryElement(id)?.getBoundingClientRect() ?? null

  const citationAnchor =
    (pos: number) =>
    (): Rect | null => {
      const current = editor.current
      const box = current && typeof current.boxOf === 'function' ? current.boxOf(pos, pos + 1) : null
      return box ? rectOf(box) : null
    }

  const openEntry = (id: string, fallback: DOMRect): void => {
    const element = entryElement(id)
    // A jump, not a glide: with the page's `scroll-behavior: smooth` this was an
    // animation that was still running when the sheet opened a frame later, so
    // the sheet pointed at where the row used to be.
    element?.scrollIntoView({ block: 'center', behavior: 'instant' })
    // The box is read after the scroll, so the sheet opens where the entry now
    // is rather than where it was when the press landed.
    setRefSheet({ id, anchor: element?.getBoundingClientRect() ?? fallback })
  }

  const saveReference = (next: Reference): void => {
    const current = editor.current
    const creating = refSheet?.id === null
    // The editor API is new; a build from before it keeps the list unchanged
    // rather than crashing the page.
    if (current && typeof current.updateReference === 'function') {
      if (creating && typeof current.addReference === 'function') current.addReference(next)
      else current.updateReference(next)
    }
    setRefSheet(null)
    // A new entry was asked for from the citation picker: finishing it should
    // do what picking an existing one does — land the citation where the
    // reader pressed 引用文献 (and the bibliography under the page follows).
    if (creating) answer(next)
  }

  const saveLocator = (locator: string | null): void => {
    const current = editor.current
    if (citeSheet && current && typeof current.setCitationLocator === 'function')
      current.setCitationLocator(citeSheet.info.pos, locator)
    setCiteSheet(null)
  }

  // A locator belongs to one citation node, named by its position. An undo, a
  // suggested edit landing or a deletion elsewhere moves that position to
  // whatever took its place, and saving would then write a page onto the wrong
  // thing: the sheet goes as soon as the node at it is no longer the citation
  // it opened for.
  useEffect(() => {
    if (!citeSheet) return
    const doc = editor.current?.getManuscript().doc
    if (!doc) return
    const node = typeof doc.nodeAt === 'function' ? doc.nodeAt(citeSheet.info.pos) : null
    const sameNode =
      node?.type.name === 'citation' &&
      (node.attrs.ids ?? []).join('\u0000') === citeSheet.info.ids.join('\u0000') &&
      (node.attrs.locator ?? null) === citeSheet.info.locator
    if (!sameNode) setCiteSheet(null)
  }, [citeSheet, revision])

  const sheetManuscript = editor.current?.getManuscript() ?? null
  const referenceSheetReference =
    refSheet?.id && sheetManuscript
      ? (sheetManuscript.references.find((item) => item.id === refSheet.id) ?? null)
      : null
  // The locator sheet prints the entry as the bibliography would, number
  // included. Both are read only while that sheet is open.
  const citationView = useMemo(() => {
    if (!citeSheet || !sheetManuscript) return null
    const id = citeSheet.info.ids[0]
    const citation = formatCitations(sheetManuscript.references, numberDocument(sheetManuscript.doc))
    return {
      reference: sheetManuscript.references.find((item) => item.id === id) ?? null,
      label: citation.entries.find((entry) => entry.id === id)?.label ?? ''
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor ref is live
  }, [citeSheet, revision])

  // Read when the export menu opens, not on each keystroke: the number
  // describes the file about to be written.
  const incomplete = useMemo(() => {
    if (!menuOpen) return []
    const current = editor.current?.getManuscript()
    if (!current) return []
    return incompleteEntries(current.references, numberDocument(current.doc))
    // `revision` bumps on every editor change, so a menu reopened after a save
    // reads the new list.
  }, [menuOpen, revision])

  const showFirstMissing = (): void => {
    setMenuOpen(false)
    const first = incomplete[0]
    if (!first) return
    openEntry(first.id, viewportAnchor())
  }

  const editCitationReference = (id: string, from: DOMRect): void => {
    setCiteSheet(null)
    openEntry(id, from)
  }

  // `openReview` / `pendingSuggestionCount` are the editor handle's own names for
  // "the list the 审阅 button opens" and "how many are waiting"; they are read
  // with a guard so the view keeps working while the editor side catches up.
  const reviewable = editor.current as
    | (WritingEditor & {
        openReview?: () => void
        pendingSuggestionCount?: () => number
      })
    | null
  // One number for the menu and for the 审阅 badge: the button counts the same
  // marks, so the two can never disagree.
  const pendingCount = reviewable?.pendingSuggestionCount
    ? reviewable.pendingSuggestionCount()
    : reviewable
      ? pendingSuggestions(reviewable.getManuscript().doc).length
      : 0

  return (
    <>
      <header
        className="page-head manuscript-head"
        style={sheetStyle() as React.CSSProperties}
        data-landmark="page-head"
      >
        <div className="manuscript-head-row">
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
          <button
            type="button"
            className="manuscript-back"
            onClick={showList}
            aria-label="文稿"
            data-name="文稿"
          >
            <Icon name="chevron-left" size="sm" />
          </button>
          <h1 className="manuscript-head-title" data-landmark="page-title" title={title}>
            {title}
          </h1>
          <SaveLine state={save} onRetry={() => void flush()} />
          {/* The page's zoom: the same control, the same labels and the same
              stops as the file head's (`−  100%  +`). It lives on the head, not
              on the toolbar: the toolbar scrolls with the page at a zoom past
              the pane, and the control belongs beside the title. */}
          <span
            className={`file-zoom manuscript-zoom${zoomState.auto ? ' is-auto' : ''}`}
            data-landmark="we-zoom"
            data-mode={zoomState.auto ? 'auto' : 'number'}
          >
            <button
              type="button"
              className="file-zoom-step"
              onClick={() => zoom.step(-1)}
              aria-label="缩小"
              data-name="缩小"
              
            >
              <Icon name="minus" size="sm" />
            </button>
            <button
              type="button"
              className="file-zoom-value"
              onClick={() => zoom.fit()}
              aria-label="适应宽度"
              data-name="适应宽度"
              
            >
              {`${zoomPercent(zoomState.value)}%`}
            </button>
            <button
              type="button"
              className="file-zoom-step"
              onClick={() => zoom.step(1)}
              aria-label="放大"
              data-name="放大"
              
            >
              <Icon name="plus" size="sm" />
            </button>
          </span>
          {!convoOpen && focusThreadId === null && (
            <button type="button" className="file-act" onClick={() => setConvoOpen(true)}>
              对话
            </button>
          )}
          {/* 大纲: the tree beside the paper. One switch, two jobs — where the
              desk is wide enough it pins the tree beside the paper and the
              reader's choice is remembered; where it is not, it opens the same
              rows as a one-off panel over the paper and changes nothing. It is
              always on the row, in the same place: a control that appears with
              the first heading would move the ones beside it. A document with
              no headings has no tree to open, so the switch is drawn dead. */}
          <button
            type="button"
            className="btn btn-quiet manuscript-outline"
            aria-label="大纲"
            aria-pressed={outlineState.mode === 'resident' || outlineState.mode === 'overlay'}
            data-name="大纲"
            data-mode={outlineState.mode}
            disabled={compare !== null || outlineState.count === 0}
            onClick={() => outline.toggle()}
          >
            <Icon name="toc" size="sm" />
          </button>
          {/* history */}
          <button
            type="button"
            ref={historyTrigger}
            className="btn btn-quiet manuscript-history"
            aria-haspopup="menu"
            aria-expanded={historyOpen}
            aria-label="历史"
            data-name="历史"
            disabled={status !== 'ready' && status !== 'invalid'}
            onClick={() => {
              const box = historyTrigger.current?.getBoundingClientRect()
              setHistoryAt(
                box ? { right: window.innerWidth - box.right, y: box.bottom + 4 } : null
              )
              setHistoryOpen((open) => {
                // Opening reads again: the panel's list is about now.
                if (!open) void listHistory(manuscript)
                return !open
              })
            }}
          >
            <Icon name="restore" size="sm" />
            <span className="manuscript-act-label">历史</span>
          </button>
          {/* history end */}
          <button
            type="button"
            ref={menuTrigger}
            className="btn btn-quiet manuscript-export"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="导出"
            data-name="导出"
            disabled={status !== 'ready' && status !== 'invalid'}
            onClick={() => {
              const box = menuTrigger.current?.getBoundingClientRect()
              setMenuAt(box ? { right: window.innerWidth - box.right, y: box.bottom + 4 } : null)
              setMenuOpen(!menuOpen)
            }}
          >
            {busy ? <Spinner label="正在导出" /> : <Icon name="export" size="sm" />}
            <span className="manuscript-act-label">{busy ? '导出中' : '导出'}</span>
          </button>
        </div>
      </header>
      <div className="manuscript-body">
        {status === 'ready' || status === 'invalid' ? (
          <>
            {status === 'invalid' && open?.problems?.length ? (
              <div className="manuscript-problems" role="status" aria-label="文稿问题">
                {open.problems.slice(0, 6).map((problem) => (
                  <p key={problem.path} title={problem.path}>
                    {problemText(problem)}
                  </p>
                ))}
              </div>
            ) : null}
            {/* The band the selection layer draws in: between the head and the
                page, so its row takes room from the sheet instead of covering
                the passage. Zero height while it is empty. */}
            <div
              ref={setBand}
              className="manuscript-band"
              style={sheetStyle() as React.CSSProperties}
            />
            {/* The editor owns the scroller and the paper sheet inside it; the
                view only gives it the room the head left. It stays mounted under
                a comparison so 返回 needs no re-read and loses no place. */}
            {/* The zoom channel's name: the editor reads it off the mount it is
                built into (`nav/zoom.ts`), so the head and the sheet agree on
                which manuscript's scale this is. */}
            <div
              ref={setMount}
              className="manuscript-mount"
              data-manuscript-key={manuscriptKey}
              hidden={compare !== null}
            />
            {/* history */}
            {compare ? (
              <HistoryCompare
                current={compare.current}
                version={compare.version}
                snapshot={compare.snapshot}
                restoring={restoring}
                zoomKey={manuscriptKey}
                onRestore={() => void restore(compare)}
                onBack={() => setCompare(null)}
              />
            ) : null}
            {/* history end */}
            {/* The selection chips live above the sheet as portals: the page
                itself is the editor's, and this layer only reads from it. */}
            <ManuscriptActions
              mount={mount}
              band={band}
              editor={compare ? null : (live?.key === manuscriptKey ? live.editor : null)}
              projectId={manuscript.projectId}
              folder={manuscript.folder}
              revision={revision}
            />
          </>
        ) : (
          <div className="page-scroll manuscript-scroll">
            {status === 'loading' && (
              <div className="manuscript-state" data-state="loading">
                <Spinner label="正在打开文稿" />
              </div>
            )}
            {status === 'missing' && (
              <div className="manuscript-state" data-state="missing">
                <p>文稿文件夹不在了</p>
                <button type="button" className="btn btn-secondary" onClick={closeManuscript}>
                  回到对话
                </button>
              </div>
            )}
            {status === 'version' && (
              <div className="manuscript-state" data-state="version">
                <p>文稿版本 {String(open?.found)}，这一版打不开</p>
                <button type="button" className="btn btn-secondary" onClick={closeManuscript}>
                  回到对话
                </button>
              </div>
            )}
            {status === 'error' && (
              <div className="manuscript-state" data-state="error">
                <p>{open?.error}</p>
                <button type="button" className="btn btn-secondary" onClick={closeManuscript}>
                  回到对话
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      <ExportMenu
        open={menuOpen}
        at={menuAt}
        trigger={menuTrigger}
        busy={Boolean(busy)}
        // structure: read when the menu opens, not on every keystroke — the
        // number describes the file about to be written.
        pending={menuOpen ? pendingCount : 0}
        missing={incomplete.length}
        onShowMissing={incomplete.length ? showFirstMissing : undefined}
        onReview={
          reviewable?.openReview
            ? () => {
                setMenuOpen(false)
                reviewable.openReview?.()
              }
            : undefined
        }
        onClose={() => setMenuOpen(false)}
        onPick={(format) => {
          setMenuOpen(false)
          void exportNow(format)
        }}
      />
      {/* history */}
      <HistoryPanel
        open={historyOpen}
        at={historyAt}
        manuscript={manuscript}
        trigger={historyTrigger}
        onClose={() => setHistoryOpen(false)}
        onPick={(snapshot) => void openHistory(snapshot)}
      />
      {/* history end */}
      <ReferencePicker
        open={pickerOpen}
        onClose={() => answer(null)}
        onPick={answer}
        onCreate={() => {
          // The picker keeps its promise: the sheet's 完成 is what resolves it,
          // so the new entry can be cited without a second trip through 插入.
          setPickerOpen(false)
          setRefSheet({ id: null, anchor: viewportAnchor() })
        }}
      />
      <ReferenceSheet
        open={Boolean(refSheet)}
        reference={referenceSheetReference}
        anchor={refSheet?.anchor ?? null}
        anchorOf={refSheet?.id ? entryAnchor(refSheet.id) : undefined}
        onClose={() => {
          // Cancelling a new entry is cancelling the citation it was opened for.
          if (refSheet?.id === null) answer(null)
          setRefSheet(null)
        }}
        onSave={saveReference}
        onDirty={markReferenceEdited}
      />
      <CitationSheet
        open={Boolean(citeSheet)}
        label={citationView?.label ?? ''}
        reference={citationView?.reference ?? null}
        locator={citeSheet?.info.locator ?? null}
        anchor={citeSheet?.anchor ?? null}
        anchorOf={citeSheet ? citationAnchor(citeSheet.info.pos) : undefined}
        onClose={() => setCiteSheet(null)}
        onSave={saveLocator}
        onEdit={editCitationReference}
      />
    </>
  )
}

/**
 * 导出: four formats, one menu. A sibling of the head, positioned against the
 * button by `getBoundingClientRect`, because the head's own stacking context
 * would paint it under the editor's toolbar.
 */
function ExportMenu({
  open,
  at,
  trigger,
  busy,
  pending,
  missing,
  onShowMissing,
  onClose,
  onPick,
  onReview
}: {
  open: boolean
  at: { right: number; y: number } | null
  trigger: { current: HTMLElement | null }
  busy: boolean
  /** Unaccepted suggestions in the document; Word writes them as tracked changes. */
  pending: number
  /** Cited entries still missing GB/T fields, for the menu's last line. */
  missing: number
  onShowMissing?: () => void
  onClose: () => void
  onPick: (format: ExportFormat) => void
  /** Opens the review list, when the editor offers one. */
  onReview?: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  useDismiss({ open, setOpen: (next) => !next && onClose(), trigger, panel })

  return (
    <Presence
      open={open}
      kind="pop"
      ref={panel}
      className="library-menu manuscript-export-menu"
      role="menu"
      data-landmark="popover"
      aria-label="导出格式"
      style={
        {
          right: at?.right ?? 0,
          top: at?.y ?? 0,
          // Grows out of the button's own corner: the menu is right-anchored.
          '--origin-x': '100%',
          '--origin-y': '0px'
        } as React.CSSProperties
      }
    >
      {exportMenuItems().map((item) => (
        <button
          key={item.format}
          type="button"
          role="menuitem"
          className="library-menu-row"
          disabled={busy}
          onClick={() => onPick(item.format)}
        >
          <span className="library-menu-name">{item.label}</span>
          <span className="manuscript-export-ext">{item.extension}</span>
        </button>
      ))}
      {/* structure: a state of the document, not a sentence about exporting.
          A manuscript with suggestions has a step before the file: the state
          line carries the count in the band's own words (处建议), and 先审阅 is
          the way into the same list the 审阅 button opens. */}
      {pending > 0 && (
        <div className="manuscript-export-state">
          <span className="manuscript-export-pending">{`${pending} 处建议`}</span>
          {onReview ? (
            <button
              type="button"
              className="btn btn-quiet manuscript-export-review"
              onClick={onReview}
            >
              先审阅
            </button>
          ) : null}
        </div>
      )}
      {missing > 0 && (
        <div className="manuscript-export-state">
          <span className="manuscript-export-pending">{`${missing} 条文献不全`}</span>
          {onShowMissing ? (
            <button
              type="button"
              className="btn btn-quiet manuscript-export-review"
              onClick={onShowMissing}
            >
              查看
            </button>
          ) : null}
        </div>
      )}
    </Presence>
  )
}

/** The document's title text; empty means "the folder name still stands". */
function manuscriptTitle(doc: PMNode): string {
  let text = ''
  doc.forEach((child) => {
    if (child.type.name === 'title' && !text) text = child.textContent.replace(/\s+/g, ' ').trim()
  })
  return text
}

/** 已保存 / 保存中 / 保存失败 + 重试: a state, never a sentence. */
function SaveLine({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  // The dot is the state at the narrowest width, where the words step out; the
  // `title` and the text underneath keep it readable when they do.
  if (state.state === 'idle')
    return (
      <span className="manuscript-save" title="已保存" aria-label="已保存">
        <span className="manuscript-save-dot" aria-hidden="true" />
        <span className="manuscript-save-text">已保存</span>
      </span>
    )
  if (state.state === 'saving')
    return (
      <span className="manuscript-save is-saving" title="保存中" aria-label="保存中">
        <Spinner label="保存中" />
        <span className="manuscript-save-text">保存中</span>
      </span>
    )
  return (
    <span className="manuscript-save is-failed" title="保存失败" aria-label="保存失败">
      <span className="manuscript-save-text">保存失败</span>
      <button type="button" className="manuscript-retry" onClick={onRetry}>
        重试
      </button>
    </span>
  )
}
