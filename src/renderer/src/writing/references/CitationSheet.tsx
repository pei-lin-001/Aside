/**
 * The small sheet a citation marker opens: a page locator, the entry it points
 * at, and one door to the full editor.
 *
 * The locator is a property of the citation node, not of the reference: the
 * same item cited on pages 23 and 47 carries the same number twice. Saving is
 * one ordinary editor transaction, so ⌘Z undoes it like any other edit — which
 * is why this sheet does not keep a copy of the document.
 */
import { useEffect, useRef, useState } from 'react'
import type { Reference } from '../../../../shared/writing/schema/json.ts'
import { formatReference } from '../../../../shared/writing/citations/index.ts'
import { Presence } from '../../Presence'
import { useDismiss } from '../../dismiss'
import type { Rect } from '../editor/floating.ts'
import { centreOfWindow, useSheetAnchor, type SheetPlacement } from './placement'

export interface CitationSheetProps {
  open: boolean
  label: string
  reference: Reference | null
  locator: string | null
  anchor: DOMRect | null
  /**
   * The marker's box, read live: the sheet stays on the citation it belongs to
   * while the page scrolls or re-lays itself out. `null` closes it.
   */
  anchorOf?: () => Rect | null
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
  anchorOf,
  onClose,
  onSave,
  onEdit
}: CitationSheetProps) {
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(locator ?? '')

  useEffect(() => {
    if (!open) return
    setValue(locator ?? '')
    const handle = requestAnimationFrame(() => input.current?.select())
    return () => cancelAnimationFrame(handle)
  }, [open, locator])

  // Placed before the first paint and then kept on the marker (see
  // `./placement.ts`): the sheet closes when the citation is no longer there.
  const place: SheetPlacement | null = useSheetAnchor({
    open,
    panel,
    anchor,
    anchorOf,
    onLost: onClose,
    size: { width: 260, height: 96 },
    gap: 6,
    margin: 10,
    fallback: centreOfWindow(1 / 2)
  })

  useDismiss({
    open,
    setOpen: (next) => {
      if (!next) onClose()
    },
    panel,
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
