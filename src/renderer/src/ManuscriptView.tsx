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
import { useCallback, useEffect, useRef, useState } from 'react'
import { Node as PMNode } from 'prosemirror-model'
import type { ManuscriptDocumentFile } from '../../shared/types'
import type { ManuscriptRef } from './store/types'
import type { Reference } from '../../shared/writing/schema/json'
import { manuscriptSchema } from '../../shared/writing/schema/schema'
import { sheetStyle } from './writing/pageLayout'
import { useDismiss } from './dismiss'
import { Icon } from './icons/Icon'
import { Presence } from './Presence'
import { Spinner } from './Spinner'
import { useChat } from './store'
import { Autosave, bindAutosave, type SaveState } from './writing/autosave'
import { createWritingEditor } from './writing/editor/index'
import type { WritingEditor } from './writing/editor/api'
import { exportMenuItems, type ExportFormat } from './writing/exportMenu'
import { ReferencePicker } from './writing/ReferencePicker'

/** What one save carries: the document file and its reference list. */
interface Payload {
  document: ManuscriptDocumentFile
  references: Reference[]
}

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
  const [busy, setBusy] = useState<ExportFormat | null>(null)
  const editor = useRef<WritingEditor | null>(null)
  const writer = useRef<Autosave<Payload> | null>(null)
  // A picker request is shown here, not by the editor, so the overlay follows
  // this app's transient contract; the answer travels back through the promise.
  const pickerResolve = useRef<((reference: Reference | null) => void) | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  // The export menu is a sibling of the head, not a child: the head is its own
  // stacking context (`.page-head` z-index 2) and the editor's toolbar is
  // another one at the same level, so a menu inside the head would be painted
  // underneath the toolbar whatever its z-index says.
  const [menuOpen, setMenuOpen] = useState(false)
  const menuTrigger = useRef<HTMLButtonElement | null>(null)
  // Anchored by its right edge, so the menu grows left from the 导出 button and
  // never past the head's right edge however narrow the pane is.
  const [menuAt, setMenuAt] = useState<{ right: number; y: number } | null>(null)

  const status = open?.status
  const record = open?.record
  // The title the head prints: the document's own title, which the editor keeps
  // up to date through the same saves the list reads.
  const [title, setTitle] = useState(() => record?.title ?? manuscript.folder)
  useEffect(() => {
    if (record?.title) setTitle(record.title)
  }, [record?.title])

  const flush = useCallback(async () => {
    await writer.current?.flush()
  }, [])

  useEffect(() => {
    if (status !== 'ready' && status !== 'invalid') return
    const live = new Autosave<Payload>({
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
    return () => {
      // Leaving writes first: the last keystroke is not lost to a click on
      // another manuscript or a closed view.
      void live.flush()
      release()
      live.dispose()
      if (writer.current === live) writer.current = null
    }
  }, [open?.key, status, manuscript.folder, manuscript.projectId, setSave])

  // The editor itself: one per manuscript, never re-created for a save state.
  useEffect(() => {
    if (!mount || !record || (status !== 'ready' && status !== 'invalid')) return
    const instance = createWritingEditor({
      mount,
      manuscript: {
        doc: PMNode.fromJSON(manuscriptSchema, record.document.doc),
        references: record.references
      },
      onChange: (changed) => {
        // Serialised at once: the queue holds plain JSON, so a save that lands
        // later cannot write a ProseMirror node the reader has since edited.
        writer.current?.change({
          document: {
            schemaVersion: record.document.schemaVersion,
            doc: changed.doc.toJSON()
          },
          references: changed.references
        })
        const next = manuscriptTitle(changed.doc)
        if (next) setTitle(next)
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
      }
    })
    editor.current = instance
    return () => {
      instance.destroy()
      if (editor.current === instance) editor.current = null
    }
  }, [mount, record, status, manuscript.folder, manuscript.projectId])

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

  const answer = (reference: Reference | null) => {
    const resolve = pickerResolve.current
    pickerResolve.current = null
    setPickerOpen(false)
    resolve?.(reference)
  }

  return (
    <>
      <header className="page-head manuscript-head" style={sheetStyle() as React.CSSProperties}>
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
        <div className="manuscript-head-row">
          <button
            type="button"
            className="manuscript-back"
            onClick={showList}
            aria-label="文稿"
            data-name="文稿"
          >
            <Icon name="chevron-left" size="sm" />
          </button>
          <h1 className="manuscript-head-title">{title}</h1>
          <SaveLine state={save} onRetry={() => void flush()} />
          {!convoOpen && focusThreadId === null && (
            <button type="button" className="file-act" onClick={() => setConvoOpen(true)}>
              对话
            </button>
          )}
          <button
            type="button"
            ref={menuTrigger}
            className="btn btn-secondary manuscript-export"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="导出"
            disabled={status !== 'ready' && status !== 'invalid'}
            onClick={() => {
              const box = menuTrigger.current?.getBoundingClientRect()
              setMenuAt(box ? { right: window.innerWidth - box.right, y: box.bottom + 4 } : null)
              setMenuOpen(!menuOpen)
            }}
          >
            {busy ? <Spinner label="正在导出" /> : <Icon name="export" size="sm" />}
            {busy ? '导出中' : '导出'}
          </button>
        </div>
      </header>
      <div className="manuscript-body">
        {status === 'ready' || status === 'invalid' ? (
          <>
            {status === 'invalid' && open?.problems?.length ? (
              <div className="manuscript-problems" role="status" aria-label="文稿问题">
                {open.problems.slice(0, 6).map((problem) => (
                  <p key={problem.path}>{`${problem.path}：${problem.message}`}</p>
                ))}
              </div>
            ) : null}
            {/* The editor owns the scroller and the paper sheet inside it; the
                view only gives it the room the head left. */}
            <div ref={setMount} className="manuscript-mount" />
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
        onClose={() => setMenuOpen(false)}
        onPick={(format) => {
          setMenuOpen(false)
          void exportNow(format)
        }}
      />
      <ReferencePicker open={pickerOpen} onClose={() => answer(null)} onPick={answer} />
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
  onClose,
  onPick
}: {
  open: boolean
  at: { right: number; y: number } | null
  trigger: { current: HTMLElement | null }
  busy: boolean
  onClose: () => void
  onPick: (format: ExportFormat) => void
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
  if (state.state === 'idle') return <span className="manuscript-save">已保存</span>
  if (state.state === 'saving')
    return (
      <span className="manuscript-save">
        <Spinner label="保存中" />
        保存中
      </span>
    )
  return (
    <span className="manuscript-save is-failed">
      保存失败
      <button type="button" className="manuscript-retry" onClick={onRetry}>
        重试
      </button>
    </span>
  )
}
