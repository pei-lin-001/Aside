import {
  BAR_HEIGHT,
  PANEL_GAP,
  PALETTE_HEIGHT,
  barPosition,
  type FormatPlacement
} from './formatPlacement'
import { useEffect, useState } from 'react'
import {
  HIGHLIGHT_COLORS,
  INK_COLORS,
  type HighlightColor,
  type InkColor,
  type MarkColor,
  type MarkKind
} from './noteMarks'
import { Icon } from './icons/Icon'
import { Presence } from './Presence'
import { escapeTaken } from './transient'

/**
 * The note's small format bar: a highlighter and a text ink.
 *
 * It appears beside a selection, like the 分支 chip in a reply, and disappears
 * when there is no selection — it is an action on words the reader has already
 * chosen, not a permanent toolbar over the page. Both marks are stored as
 * portable HTML (`noteMarks`), so the bar only picks a preset colour; the two
 * theme blocks own what each name paints.
 *
 * Three boxes, three jobs. The outer one is placed from the selection and never
 * moves. The middle one is the row that scales, so it grows out of the selected
 * line and shrinks back into it. The colours are their own surface, growing out
 * of the chevron that opened them and shrinking back into it, so closing them
 * does not disturb the row.
 *
 * `open` is the caller's: the selection is cleared the moment the bar is done
 * with it, and the caller holds it for one departure so this can play.
 */

/** Label and swatch ink for one preset: names are labels, never sentences. */
const HIGHLIGHT_NAMES: Record<HighlightColor, string> = {
  yellow: '黄',
  green: '绿',
  blue: '蓝',
  pink: '粉',
  purple: '紫'
}

const INK_NAMES: Record<InkColor, string> = {
  red: '红',
  orange: '橙',
  green: '绿',
  blue: '蓝',
  purple: '紫',
  gray: '灰'
}

interface NoteFormatBarProps {
  /** Whether the selection still offers the bar. */
  open: boolean
  placement: FormatPlacement
  /** The mark under the selection, so a second press reads as a toggle. */
  current: { kind: MarkKind; color: MarkColor } | null
  /** The last colour the reader used; the plain button press applies it. */
  highlight: MarkColor
  ink: MarkColor
  onApply: (kind: MarkKind, color: MarkColor) => void
  onRemember: (kind: MarkKind, color: MarkColor) => void
  onClose: () => void
  /** Escape gives the keyboard back to the note being written. */
  onRefocus: () => void
  /** The panel the bar must stay inside. */
  bounds: HTMLElement | null
}

export function NoteFormatBar({
  open,
  placement,
  current,
  highlight,
  ink,
  onApply,
  onRemember,
  onClose,
  onRefocus,
  bounds
}: NoteFormatBarProps) {
  const [palette, setPalette] = useState<MarkKind | null>(null)
  // The sheet's own title bar sits at the top; neither panel may be laid on it.
  // The colours count on the same side as the row, so the pair only ever grows
  // away from the selection.
  const head = bounds?.querySelector('.note-head')?.getBoundingClientRect().height ?? 0
  const at = barPosition(
    placement,
    bounds,
    { row: BAR_HEIGHT, palette: palette ? PALETTE_HEIGHT : 0, gap: PANEL_GAP },
    head + 6
  )

  // A press outside the bar gives the keyboard back to the page; the selection
  // is gone then and the bar folds with it. Escape does the same for the bar
  // alone, leaving the words selected — unless a real popover is open above it,
  // which owns the key then. The bar is not a registered surface (it belongs to
  // a selection, not to a button), so it reads the registry instead of joining.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (escapeTaken()) return
      event.preventDefault()
      onClose()
      onRefocus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, onRefocus])

  const colors = palette === 'ink' ? INK_COLORS : HIGHLIGHT_COLORS
  const names: Record<string, string> = palette === 'ink' ? INK_NAMES : HIGHLIGHT_NAMES
  const last: MarkColor = palette === 'ink' ? ink : highlight

  const apply = (kind: MarkKind, color: MarkColor) => {
    onRemember(kind, color)
    onApply(kind, color)
  }

  // The row hangs off the selection's end: its own corner is the passage the
  // reader just chose, and that is where it grows from and returns to.
  const rowOrigin = {
    '--origin-x': '100%',
    '--origin-y': at.palette === 'above' ? '100%' : '0px'
  } as unknown as React.CSSProperties
  // The colours open away from the words, so their origin is the edge nearest
  // the row: the chevron that was pressed.
  const paletteOrigin = {
    '--origin-x': '12px',
    '--origin-y': at.palette === 'above' ? '100%' : '0px'
  } as unknown as React.CSSProperties

  return (
    <div className="note-format" style={{ left: at.left, top: at.top }}>
      <Presence
        open={open}
        kind="fade"
        className={`note-format-bar is-palette-${at.palette}`}
        role="toolbar"
        aria-label="格式"
        onMouseDown={(event) => event.preventDefault()}
      >
        {/* The row is the one surface that pops: the layer above it only fades,
            because a nested `Presence` would never run its own exit. */}
        <div className="note-format-row pop-in" style={rowOrigin}>
          <button
            type="button"
            className={`note-format-btn${current?.kind === 'highlight' ? ' is-on' : ''}`}
            data-name="马克笔"
            aria-label="马克笔"
            aria-pressed={current?.kind === 'highlight'}
            onClick={() => apply('highlight', highlight)}
          >
            <span className="note-format-swatch is-highlight" data-color={highlight} />
            马克笔
          </button>
          <button
            type="button"
            className="note-format-more"
            aria-label="马克笔颜色"
            data-name="马克笔颜色"
            aria-expanded={palette === 'highlight'}
            onClick={() => setPalette(palette === 'highlight' ? null : 'highlight')}
          >
            <Icon name="chevron" size="sm" />
          </button>
          <span className="note-format-divider" aria-hidden="true" />
          <button
            type="button"
            className={`note-format-btn${current?.kind === 'ink' ? ' is-on' : ''}`}
            data-name="字色"
            aria-label="字色"
            aria-pressed={current?.kind === 'ink'}
            onClick={() => apply('ink', ink)}
          >
            <span className="note-format-swatch is-ink" data-color={ink} />
            字色
          </button>
          <button
            type="button"
            className="note-format-more"
            aria-label="字色颜色"
            data-name="字色颜色"
            aria-expanded={palette === 'ink'}
            onClick={() => setPalette(palette === 'ink' ? null : 'ink')}
          >
            <Icon name="chevron" size="sm" />
          </button>
        </div>
        <Presence
          open={palette !== null}
          kind="pop"
          className={`note-format-palette is-${at.palette}`}
          style={paletteOrigin}
          role="group"
          aria-label={palette === 'ink' ? '字色' : '马克笔'}
        >
          {colors.map((color) => (
            <button
              key={color}
              type="button"
              className={`note-format-dot${color === last ? ' is-last' : ''}`}
              data-color={color}
              data-kind={palette}
              data-name={names[color]}
              aria-label={names[color]}
              aria-pressed={current?.kind === palette && current.color === color}
              onClick={() => {
                apply(palette ?? 'highlight', color)
                setPalette(null)
              }}
            />
          ))}
        </Presence>
      </Presence>
    </div>
  )
}
