import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Note } from '../../shared/types'
import { noteStamp, quoteInto } from '../../shared/notes'
import { askConfirm } from './Confirm'
import { ChevronIcon, EditIcon, NoteIcon, TrashIcon } from './Icons'
import { MarkdownView } from './Markdown'
import { readDraft, writeDraft } from './noteDraft'
import { noteLayout, sameLayout, type NoteLayout } from './notePlacement'
import { selectedPassage } from './selection'
import { useChat } from './store'

/** How far the dock sits above the composer. */
const DOCK_GAP = 10

const fullStamp = (at: number) => new Date(at).toLocaleString('zh-CN', { hour12: false })

function grow(area: HTMLTextAreaElement) {
  area.style.height = 'auto'
  // The CSS max-height clamps this, so the textarea scrolls once it is tall.
  area.style.height = `${area.scrollHeight}px`
}

/**
 * The reader's notes for the open conversation: a quiet button at the bottom of
 * the page that unfolds a card of jottings, plus the draft for the next one.
 *
 * The card docks in the gutter beside the text column when there is room. When
 * there is not (a narrow window, or the branch pane open), it floats over the
 * prose and folds itself away as soon as the reader scrolls the page, so it can
 * never sit between them and the text for long.
 */
export function NoteBoard() {
  const session = useChat((s) => s.session)
  const addNote = useChat((s) => s.addNote)
  const editNote = useChat((s) => s.editNote)
  const removeNote = useChat((s) => s.removeNote)
  const notes = session?.notes ?? []
  const sessionId = session?.id

  const [open, setOpen] = useState(false)
  // Parsing every note's markdown on app start would be work done for a card
  // nobody has opened; the body is mounted on the first unfold and kept after.
  const [shown, setShown] = useState(false)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [layout, setLayout] = useState<NoteLayout | null>(null)
  const [composerHeight, setComposerHeight] = useState(0)

  const dock = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const launch = useRef<HTMLButtonElement>(null)

  // A draft belongs to one conversation; switching brings back its own words.
  // Before paint, so the outgoing draft is never shown in the incoming one.
  useLayoutEffect(() => {
    if (!sessionId) return
    setOpen(false)
    setEditing(null)
    setDraft(readDraft(sessionId))
  }, [sessionId])

  // The card is placed from the pane itself, so opening the branch pane, folding
  // the rail or resizing the window all move it without a resize handler of its
  // own: the pane's own box changes, and that is what is watched.
  useLayoutEffect(() => {
    const element = dock.current
    const page = element?.closest<HTMLElement>('.page')
    if (!page) return
    const composer = page.querySelector<HTMLElement>('.composer-page')
    const frame = page.querySelector<HTMLElement>('.pane-frame')
    const column = page.querySelector<HTMLElement>('.composer-box')
    if (!composer || !frame || !column) return

    const measure = () => {
      const pageRect = page.getBoundingClientRect()
      const columnRect = column.getBoundingClientRect()
      const frameRect = frame.getBoundingClientRect()
      const height = composer.getBoundingClientRect().height
      setComposerHeight((previous) => (Math.abs(previous - height) < 0.5 ? previous : height))
      const next = noteLayout({
        paneWidth: pageRect.width,
        gutter: pageRect.right - columnRect.right,
        frameHeight: frameRect.height
      })
      setLayout((previous) => (sameLayout(previous, next) ? previous : next))
    }

    const observer = new ResizeObserver(measure)
    observer.observe(page)
    observer.observe(composer)
    observer.observe(frame)
    // The reading column has its own width preference (--col); when it changes,
    // the composer box is what moves the gutter, not the pane.
    observer.observe(column)
    measure()
    return () => observer.disconnect()
  }, [])

  const fold = (returnFocus = true) => {
    setOpen(false)
    setEditing(null)
    if (returnFocus) launch.current?.focus()
  }

  const unfold = () => {
    if (!session) return
    // A passage selected in a reply comes along as a quote: notes are not
    // anchored to text, so the text has to be carried into the note instead.
    const passage = selectedPassage()
    const next = passage ? quoteInto(draft, passage) : draft
    if (passage) window.getSelection()?.removeAllRanges()
    if (next !== draft) {
      setDraft(next)
      writeDraft(session.id, next)
    }
    setShown(true)
    setOpen(true)
    requestAnimationFrame(() => {
      const input = area.current
      if (!input) return
      grow(input)
      input.focus()
      const end = input.value.length
      input.setSelectionRange(end, end)
    })
  }

  const toggle = () => (open ? fold() : unfold())
  // The keyboard listener is attached once; this keeps it pointing at the
  // render that has the current draft and open state.
  const toggleLatest = useRef(toggle)
  toggleLatest.current = toggle

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'j' || event.repeat || event.isComposing) return
      // A sheet or a confirmation covers the page; a card moving underneath it
      // would be a surprise on closing.
      if (useChat.getState().settingsOpen || document.querySelector('.scrim-confirm')) return
      event.preventDefault()
      toggleLatest.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Esc folds the card. A confirmation owns Escape with its own capture-phase
  // handler, and settings must not close the card underneath it.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || useChat.getState().settingsOpen) return
      const target = event.target as Node | null
      const active = document.activeElement
      if (
        (target && card.current?.contains(target)) ||
        active === document.body ||
        active === launch.current
      )
        fold()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // Floating over the prose, the card leaves at the first scroll of the page.
  // The listener sits on the page scroller only, so scrolling inside the card
  // (or in the branch pane) does not count.
  useEffect(() => {
    if (!open || layout?.mode !== 'float') return
    const scroller = dock.current
      ?.closest<HTMLElement>('.page')
      ?.querySelector<HTMLElement>('.pane-scroll')
    if (!scroller) return
    const onScroll = () => {
      // The card disappears under the reader's hand; the caret must not stay
      // in a field they can no longer see.
      if (card.current?.contains(document.activeElement))
        (document.activeElement as HTMLElement).blur()
      fold(false)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [open, layout?.mode])

  if (!session) return null

  const saveDraft = () => {
    if (!draft.trim()) return
    addNote(draft)
    setDraft('')
    writeDraft(session.id, '')
    const input = area.current
    if (input) {
      input.style.height = 'auto'
      input.focus()
    }
    // The new note is at the end, oldest-first; show it rather than the top.
    requestAnimationFrame(() => {
      const element = list.current
      if (element) element.scrollTop = element.scrollHeight
    })
  }

  const saveEdit = () => {
    if (!editing?.text.trim()) return
    editNote(editing.id, editing.text)
    setEditing(null)
  }

  const confirmRemove = (note: Note) => {
    void askConfirm({
      title: '删掉这条笔记？',
      detail: note.text.replace(/\s+/g, ' ').slice(0, 60)
    }).then((yes) => yes && removeNote(note.id))
  }

  return (
    <div
      className="note-dock"
      ref={dock}
      style={{
        right: layout?.inset ?? 0,
        bottom: composerHeight + DOCK_GAP,
        visibility: layout ? undefined : 'hidden'
      }}
    >
      <section
        className={`note-card ${open ? 'is-open' : ''}`}
        ref={card}
        id="note-card"
        aria-label="笔记"
        aria-hidden={!open}
        inert={!open}
        style={layout ? { width: layout.width, maxHeight: layout.maxHeight } : undefined}
      >
        <header className="note-head">
          <span className="note-title">笔记</span>
          {notes.length > 0 && <span className="note-count">{notes.length} 条</span>}
          <button
            type="button"
            className="note-collapse"
            onClick={() => fold()}
            title="收起笔记"
            aria-label="收起笔记"
          >
            <ChevronIcon open={false} />
          </button>
        </header>

        {shown && (
          <>
            {notes.length > 0 && (
              <div className="note-list" ref={list}>
                {notes.map((note) =>
                  editing?.id === note.id ? (
                    <div className="note-item is-editing" key={note.id}>
                      <textarea
                        className="note-edit"
                        aria-label="修改笔记"
                        autoFocus
                        value={editing.text}
                        rows={Math.min(10, Math.max(3, editing.text.split('\n').length))}
                        onChange={(event) => setEditing({ id: note.id, text: event.target.value })}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.preventDefault()
                            event.stopPropagation()
                            setEditing(null)
                          } else if (
                            event.key === 'Enter' &&
                            (event.metaKey || event.ctrlKey) &&
                            !event.nativeEvent.isComposing
                          ) {
                            event.preventDefault()
                            saveEdit()
                          }
                        }}
                      />
                      <div className="note-edit-acts">
                        <button
                          type="button"
                          className="note-text-btn"
                          onClick={() => setEditing(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="note-text-btn note-text-btn-primary"
                          disabled={!editing.text.trim()}
                          onClick={saveEdit}
                        >
                          保存
                        </button>
                      </div>
                    </div>
                  ) : (
                    <article className="note-item" key={note.id}>
                      <div className="note-text">
                        <MarkdownView content={note.text} scope={`note-${note.id}`} />
                      </div>
                      <footer className="note-meta">
                        <time
                          className="note-time"
                          dateTime={new Date(note.createdAt).toISOString()}
                          title={fullStamp(note.createdAt)}
                        >
                          {noteStamp(note.createdAt)}
                        </time>
                        <span className="note-acts">
                          <button
                            type="button"
                            className="note-act"
                            title="修改笔记"
                            aria-label="修改笔记"
                            onClick={() => setEditing({ id: note.id, text: note.text })}
                          >
                            <EditIcon />
                          </button>
                          <button
                            type="button"
                            className="note-act note-act-danger"
                            title="删除笔记"
                            aria-label="删除笔记"
                            onClick={() => confirmRemove(note)}
                          >
                            <TrashIcon />
                          </button>
                        </span>
                      </footer>
                    </article>
                  )
                )}
              </div>
            )}

            <div className="note-compose">
              <textarea
                ref={area}
                className="note-draft"
                rows={1}
                value={draft}
                placeholder="记下一点…"
                aria-label="写一条笔记"
                onChange={(event) => {
                  setDraft(event.target.value)
                  writeDraft(session.id, event.target.value)
                  grow(event.currentTarget)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    fold()
                  } else if (
                    event.key === 'Enter' &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault()
                    saveDraft()
                  }
                }}
              />
            </div>
          </>
        )}
      </section>

      <button
        type="button"
        ref={launch}
        className={`note-launch ${open ? 'is-open' : ''}`}
        // A click would collapse the selection before it could be carried in.
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        title="笔记"
        aria-label="笔记"
        aria-keyshortcuts="Meta+J Control+J"
        aria-expanded={open}
        aria-controls="note-card"
      >
        <NoteIcon />
        {notes.length > 0 && (
          <span className="note-badge" aria-hidden="true">
            {notes.length > 99 ? '99+' : notes.length}
          </span>
        )}
      </button>
    </div>
  )
}
