/**
 * The reference sheet: one bibliography entry, editable, with a live GB/T
 * preview and two ways to look metadata up.
 *
 * It opens from the entry the reader pressed, which is why it is a popover and
 * not a dialog: the list under the page stays readable, and the sheet's own
 * corner points at the item it edits. Its content is tall, so it is one
 * scrolling surface with the preview and the two buttons pinned at the bottom.
 *
 * The type menu inside is the app's `Select`, a popover. That is why this sheet
 * registers as a `modal` surface: a popover that opens another popover would be
 * closed by the menu it just opened.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Reference } from '../../../../shared/writing/schema/json.ts'
import { formatReference } from '../../../../shared/writing/citations/index.ts'
import { mergeReference } from '../../../../shared/writing/citations/fromCsl.ts'
import { describeError } from '../../../../shared/errors.ts'
import { computePlacement } from '../editor/floating.ts'
import { Presence } from '../../Presence'
import { Select } from '../../Select'
import { Spinner } from '../../Spinner'
import { useDismiss } from '../../dismiss'
import {
  REFERENCE_TYPES,
  candidateOf,
  changedFields,
  draftOf,
  emptyDraft,
  referenceOf,
  showsPlace,
  venueLabel,
  venueOf,
  withVenue,
  type ReferenceDraft
} from './referenceFields'

export interface ReferenceSheetProps {
  open: boolean
  reference: Reference | null
  /** The entry's box on screen, so the sheet grows out of it. */
  anchor: DOMRect | null
  onClose: () => void
  onSave: (reference: Reference) => void
  /** The reader changed this entry by hand; background autofill must stand down. */
  onDirty: (id: string) => void
}

type Busy = 'doi' | 'search' | null

let sequence = 0
function requestId(): string {
  sequence += 1
  return `ref-${Date.now().toString(36)}-${sequence}`
}

export function ReferenceSheet({
  open,
  reference,
  anchor,
  onClose,
  onSave,
  onDirty
}: ReferenceSheetProps) {
  const panel = useRef<HTMLDivElement>(null)
  const doiInput = useRef<HTMLInputElement>(null)
  const [base, setBase] = useState<Reference | null>(reference)
  const [draft, setDraft] = useState<ReferenceDraft>(() => (reference ? draftOf(reference) : emptyDraft()))
  const [typeTouched, setTypeTouched] = useState(false)
  const [candidates, setCandidates] = useState<Reference[]>([])
  const [searched, setSearched] = useState(false)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState('')
  const [wash, setWash] = useState<string[]>([])
  const [place, setPlace] = useState<{
    top: number
    left: number
    maxHeight: number
    originX: string
    originY: string
  } | null>(null)
  const opening = useRef<string | null>(null)
  const dirty = useRef(false)
  const pending = useRef<string | null>(null)
  const washTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef({ onClose, onSave, onDirty, reference })
  latest.current = { onClose, onSave, onDirty, reference }

  const cancelPending = (): void => {
    if (pending.current) window.api.writing.cancelReference(pending.current)
    pending.current = null
  }

  const close = (): void => {
    cancelPending()
    setBusy(null)
    latest.current.onClose()
  }

  // A new entry (or a reopened one) starts from disk; while the reader has not
  // touched the form, metadata that arrives for the same entry may fill it.
  // Layout effect: the first paint of the opened sheet already shows the item,
  // not one frame of an empty form.
  useLayoutEffect(() => {
    if (!open) {
      opening.current = null
      cancelPending()
      setBusy(null)
      dirty.current = false
      return
    }
    if (!reference) return
    if (opening.current !== reference.id) {
      opening.current = reference.id
      dirty.current = false
      const start = draftOf(reference)
      setBase(reference)
      setDraft(start)
      setTypeTouched(false)
      setCandidates([])
      setSearched(false)
      setError('')
      setWash([])
      return
    }
    if (dirty.current) return
    if (base === reference) return
    setBase(reference)
    setDraft(draftOf(reference))
    // `reference` is the stored object, not a copy rebuilt per render; a new
    // identity means the item itself changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reference])

  useEffect(() => {
    return () => {
      cancelPending()
    }
  }, [])

  useEffect(() => {
    if (!wash.length) return
    if (washTimer.current) clearTimeout(washTimer.current)
    washTimer.current = setTimeout(() => setWash([]), 1200)
    return () => {
      if (washTimer.current) clearTimeout(washTimer.current)
    }
  }, [wash])

  // The sheet is measured and placed after it is in the DOM and before paint:
  // an estimate would put a tall sheet on the wrong side of the entry.
  useLayoutEffect(() => {
    if (!open) return
    const node = panel.current
    if (!node) return
    const rect = anchor ?? {
      top: window.innerHeight / 3,
      bottom: window.innerHeight / 3,
      left: window.innerWidth / 2,
      right: window.innerWidth / 2,
      width: 0,
      height: 0
    }
    const width = node.offsetWidth || Math.min(420, window.innerWidth - 24)
    const height = node.offsetHeight || 320
    const placement = computePlacement(rect, { width, height }, {
      bounds: { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth },
      prefer: 'below',
      align: 'start',
      gap: 8,
      margin: 12,
      maxHeight: Math.max(160, window.innerHeight - 24)
    })
    const originX = clamp(rect.left - placement.left, 0, width)
    const originY = clamp(rect.top - placement.top, 0, Math.max(height, 1))
    setPlace({
      top: placement.top,
      left: placement.left,
      maxHeight: placement.maxHeight,
      originX: `${Math.round(originX)}px`,
      originY: `${Math.round(originY)}px`
    })
  }, [open, anchor, candidates.length, error, draft.type])

  useDismiss({
    open,
    setOpen: (next) => {
      if (!next) close()
    },
    panel,
    kind: 'modal',
    // The entry this sheet points at scrolls away with the page; a fixed box
    // would then sit beside nothing.
    closeOnScrollOutside: true,
    focusOnOpen: doiInput
  })

  if (!reference) return null

  const markDirty = (): void => {
    if (dirty.current) return
    dirty.current = true
    latest.current.onDirty(reference.id)
  }

  const change = (key: keyof ReferenceDraft | 'venue', value: string): void => {
    markDirty()
    setDraft((current) =>
      key === 'venue' ? withVenue(current, value) : { ...current, [key]: value }
    )
    if (key === 'doi' || key === 'title') {
      setCandidates([])
      setSearched(false)
      setError('')
    }
  }

  const applyMetadata = (fetched: Reference): void => {
    const current = referenceOf(draft, base ?? reference, typeTouched)
    const next = draftOf(mergeReference(current, fetched))
    const changed = changedFields(draft, next)
    setDraft(next)
    setTypeTouched(true)
    markDirty()
    if (changed.length) setWash(changed)
    setCandidates([])
    setSearched(false)
    setError('')
  }

  const lookup = async (kind: 'doi' | 'search'): Promise<void> => {
    // Pressing 查找 while a request runs replaces it: the newest question is
    // the one the reader is waiting for, and the old answer cannot land.
    cancelPending()
    const id = requestId()
    pending.current = id
    setBusy(kind)
    setError('')
    setCandidates([])
    setSearched(false)
    try {
      const reply =
        kind === 'doi'
          ? await window.api.writing.lookupReference({ requestId: id, doi: draft.doi })
          : await window.api.writing.searchReferences({
              requestId: id,
              title: draft.title,
              // The first author line as the form has it, not as the stored
              // item had it before the reader edited the field.
              author: draft.authors.split(/\r?\n/).map((line) => line.trim()).find(Boolean),
              year: draft.year
            })
      if (pending.current !== id) return
      if (reply.status === 'canceled') return
      if (kind === 'doi' && 'reference' in reply && reply.reference) {
        applyMetadata(reply.reference)
      } else if (kind === 'search' && 'items' in reply) {
        setCandidates(reply.items)
        setSearched(true)
      }
    } catch (failure) {
      if (pending.current !== id) return
      setError(describeError(failure).text)
    } finally {
      if (pending.current === id) {
        pending.current = null
        setBusy(null)
      }
    }
  }

  const save = (): void => {
    if (!reference) return
    // 完成 closes the sheet as surely as 取消 does: a lookup still running has
    // no surface left to report to.
    cancelPending()
    setBusy(null)
    latest.current.onSave(referenceOf(draft, base ?? reference, typeTouched))
  }

  const venue = venueLabel(draft.type)
  const preview = formatReference(referenceOf(draft, base ?? reference, typeTouched)) || '—'
  const canSearch = Boolean(draft.title.trim())

  return (
    <Presence
      open={open}
      kind="pop"
      data-landmark="popover"
      ref={panel}
      className="reference-edit"
      role="dialog"
      aria-label="文献"
      style={
        {
          top: place?.top ?? 0,
          left: place?.left ?? 0,
          maxHeight: place?.maxHeight,
          '--origin-x': place?.originX ?? '0px',
          '--origin-y': place?.originY ?? '0px'
        } as React.CSSProperties
      }
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault()
          save()
        }
      }}
    >
      <div className={`reference-edit-top${wash.includes('doi') ? ' is-washed' : ''}`}>
        <label className="reference-label" htmlFor="reference-doi">
          DOI
        </label>
        <div className="reference-edit-lookup">
          <input
            id="reference-doi"
            ref={doiInput}
            className="reference-edit-input reference-edit-doi"
            value={draft.doi}
            spellCheck={false}
            onChange={(event) => change('doi', event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (draft.doi.trim()) void lookup('doi')
            }}
          />
          <button
            type="button"
            className="btn btn-secondary reference-edit-find"
            disabled={!draft.doi.trim()}
            onClick={() => void lookup('doi')}
          >
            {busy === 'doi' ? <Spinner label="查找中" /> : '查找'}
          </button>
          {!draft.doi.trim() && (
            <button
              type="button"
              className="btn btn-quiet reference-edit-search"
              disabled={!canSearch}
              onClick={() => void lookup('search')}
            >
              {busy === 'search' ? <Spinner label="查找中" /> : '按标题查找'}
            </button>
          )}
        </div>
      </div>
      {error ? (
        <p className="reference-edit-error" role="status">
          {error}
        </p>
      ) : null}
      {candidates.length > 0 ? (
        <div className="reference-candidates" role="list" aria-label="候选文献">
          {candidates.map((candidate, index) => {
            const line = candidateOf(candidate)
            return (
              <button
                key={`${candidate.id}-${index}`}
                type="button"
                role="listitem"
                className="reference-candidate"
                onClick={() => applyMetadata(candidate)}
              >
                <span className="reference-candidate-title">{line.title || '—'}</span>
                <span className="reference-candidate-meta">{line.meta || '—'}</span>
              </button>
            )
          })}
        </div>
      ) : searched && !error ? (
        <p className="reference-empty">—</p>
      ) : null}

      <div className="reference-edit-fields">
        <div className={`reference-field${wash.includes('type') ? ' is-washed' : ''}`}>
          <span className="reference-label">类型</span>
          <Select
            value={draft.type}
            options={REFERENCE_TYPES}
            ariaLabel="类型"
            variant="field"
            onChange={(value) => {
              markDirty()
              setTypeTouched(true)
              setDraft((current) => ({ ...current, type: value as ReferenceDraft['type'] }))
            }}
          />
        </div>
        <div className={`reference-field${wash.includes('authors') ? ' is-washed' : ''}`}>
          <label className="reference-label" htmlFor="reference-authors">
            作者
          </label>
          <textarea
            id="reference-authors"
            className="reference-edit-input reference-edit-authors"
            value={draft.authors}
            rows={3}
            spellCheck={false}
            onChange={(event) => change('authors', event.target.value)}
          />
        </div>
        <div className={`reference-field${wash.includes('title') ? ' is-washed' : ''}`}>
          <label className="reference-label" htmlFor="reference-title">
            题名
          </label>
          <input
            id="reference-title"
            className="reference-edit-input"
            value={draft.title}
            onChange={(event) => change('title', event.target.value)}
          />
        </div>
        <div className={`reference-field${wash.includes('venue') ? ' is-washed' : ''}`}>
          <label className="reference-label" htmlFor="reference-venue">
            {venue}
          </label>
          <input
            id="reference-venue"
            className="reference-edit-input"
            value={venueOf(draft)}
            onChange={(event) => change('venue', event.target.value)}
          />
        </div>
        {showsPlace(draft.type) && (
          <div className={`reference-field${wash.includes('place') ? ' is-washed' : ''}`}>
            <label className="reference-label" htmlFor="reference-place">
              出版地
            </label>
            <input
              id="reference-place"
              className="reference-edit-input"
              value={draft.place}
              onChange={(event) => change('place', event.target.value)}
            />
          </div>
        )}
        <div className="reference-field reference-field-line">
          <span className={`reference-label${wash.includes('year') ? ' is-washed' : ''}`}>年</span>
          <div className="reference-edit-line">
            <input
              className={`reference-edit-input reference-edit-year${wash.includes('year') ? ' is-washed' : ''}`}
              value={draft.year}
              inputMode="numeric"
              aria-label="年"
              onChange={(event) => change('year', event.target.value)}
            />
            <span className={`reference-label${wash.includes('volume') ? ' is-washed' : ''}`}>卷</span>
            <input
              className={`reference-edit-input reference-edit-short${wash.includes('volume') ? ' is-washed' : ''}`}
              value={draft.volume}
              aria-label="卷"
              onChange={(event) => change('volume', event.target.value)}
            />
            <span className={`reference-label${wash.includes('issue') ? ' is-washed' : ''}`}>期</span>
            <input
              className={`reference-edit-input reference-edit-short${wash.includes('issue') ? ' is-washed' : ''}`}
              value={draft.issue}
              aria-label="期"
              onChange={(event) => change('issue', event.target.value)}
            />
            <span className={`reference-label${wash.includes('page') ? ' is-washed' : ''}`}>页码</span>
            <input
              className={`reference-edit-input reference-edit-page${wash.includes('page') ? ' is-washed' : ''}`}
              value={draft.page}
              aria-label="页码"
              onChange={(event) => change('page', event.target.value)}
            />
          </div>
        </div>
        <div className={`reference-field${wash.includes('url') ? ' is-washed' : ''}`}>
          <label className="reference-label" htmlFor="reference-url">
            URL
          </label>
          <input
            id="reference-url"
            className="reference-edit-input"
            value={draft.url}
            spellCheck={false}
            onChange={(event) => change('url', event.target.value)}
          />
        </div>
      </div>

      <div className="reference-edit-foot">
        <p className="reference-edit-preview">{preview}</p>
        <div className="reference-edit-actions">
          <button type="button" className="btn btn-secondary" onClick={close}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            完成
          </button>
        </div>
      </div>
    </Presence>
  )
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high)
}
