/**
 * The small sheet a citation marker opens: a page locator, the entry it points
 * at, and one door to the full editor.
 *
 * The locator is a property of the citation node, not of the reference: the
 * same item cited on pages 23 and 47 carries the same number twice. Saving is
 * one ordinary editor transaction, so ⌘Z undoes it like any other edit — which
 * is why this sheet does not keep a copy of the document.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Reference } from '../../../../shared/writing/schema/json.ts'
import { formatReference } from '../../../../shared/writing/citations/index.ts'
import { computePlacement } from '../editor/floating.ts'
import { Presence } from '../../Presence'
import { useDismiss } from '../../dismiss'

export interface CitationSheetProps {
  open: boolean
  label: string
  reference: Reference | null
  locator: string | null
  anchor: DOMRect | null
  onClose: () => void
  onSave: (locator: string | null) => void
  /** The citation's first item: the sheet scrolls to its entry and opens it. */
  onEdit: (id: string, from: DOMRect) => void
}

export function CitationSheet({
  open,
  label,
  reference,
  locator,
  anchor,
  onClose,
  onSave,
  onEdit
}: CitationSheetProps) {
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(locator ?? '')
  const [place, setPlace] = useState<{ top: number; left: number; originX: string; originY: string } | null>(
    null
  )

  useEffect(() => {
    if (!open) return
    setValue(locator ?? '')
    const handle = requestAnimationFrame(() => input.current?.select())
    return () => cancelAnimationFrame(handle)
  }, [open, locator])

  useLayoutEffect(() => {
    if (!open) return
    const node = panel.current
    if (!node) return
    const rect = anchor ?? {
      top: window.innerHeight / 2,
      bottom: window.innerHeight / 2,
      left: window.innerWidth / 2,
      right: window.innerWidth / 2,
      width: 0,
      height: 0
    }
    const width = node.offsetWidth || 260
    const height = node.offsetHeight || 96
    const placement = computePlacement(rect, { width, height }, {
      bounds: { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth },
      prefer: 'below',
      align: 'start',
      gap: 6,
      margin: 10
    })
    setPlace({
      top: placement.top,
      left: placement.left,
      originX: `${Math.round(Math.min(Math.max(rect.left - placement.left, 0), width))}px`,
      originY: `${Math.round(Math.min(Math.max(rect.top - placement.top, 0), height))}px`
    })
  }, [open, anchor])

  useDismiss({
    open,
    setOpen: (next) => {
      if (!next) onClose()
    },
    panel,
    closeOnScrollOutside: true,
    focusOnOpen: input
  })

  const save = (): void => {
    const next = value.trim()
    onSave(next ? next : null)
  }

  const text = reference ? formatReference(reference) : ''
  return (
    <Presence
      open={open}
      kind="pop"
      data-landmark="popover"
      ref={panel}
      className="citation-sheet"
      role="dialog"
      aria-label="引用页码"
      style={
        {
          top: place?.top ?? 0,
          left: place?.left ?? 0,
          '--origin-x': place?.originX ?? '0px',
          '--origin-y': place?.originY ?? '0px'
        } as React.CSSProperties
      }
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          save()
        }
      }}
    >
      <div className="citation-sheet-row">
        <label className="reference-label" htmlFor="citation-locator">
          页码
        </label>
        <input
          id="citation-locator"
          ref={input}
          className="reference-edit-input citation-sheet-input"
          value={value}
          spellCheck={false}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
      <p className="citation-sheet-text">
        <span className="citation-sheet-label">{label}</span>
        {text || '—'}
      </p>
      {reference ? (
        <div className="citation-sheet-foot">
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => {
              const from = panel.current?.getBoundingClientRect() ?? anchor
              if (from) onEdit(reference.id, from)
            }}
          >
            编辑文献
          </button>
        </div>
      ) : null}
    </Presence>
  )
}
