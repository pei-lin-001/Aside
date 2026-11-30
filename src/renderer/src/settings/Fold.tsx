import { useId, type ReactNode } from 'react'
import { Icon } from '../icons/Icon'
import { PresenceList } from '../PresenceList'
import { Row } from '../Row'

/**
 * A row that unfolds into its own form. The summary is what the reader scans
 * when nothing needs changing; the body is only mounted while open, so a long
 * list of providers does not mount a long list of inputs.
 *
 * The body opens by its own height and fades in behind it (`.row-in`), and the
 * `Row` around it is what lets a closing body finish collapsing before it is
 * removed. The arrow follows macOS either way: right while shut, down while
 * open, one quarter turn.
 */
export function Fold({
  summary,
  open,
  onToggle,
  children,
  elementId
}: {
  summary: ReactNode
  open: boolean
  onToggle: () => void
  children: ReactNode
  /** Anchor for a row another surface asked to open. */
  elementId?: string
}) {
  const bodyId = useId()
  return (
    <div className={`fold${open ? ' is-open' : ''}`} id={elementId}>
      <button
        type="button"
        className="fold-head"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={onToggle}
      >
        <span className="fold-summary">{summary}</span>
        <span className="fold-chevron">
          <Icon name="chevron" size="sm" />
        </span>
      </button>
      <PresenceList>
        {open && (
          <Row key={bodyId} className="fold-body-row">
            <div className="fold-body" id={bodyId}>
              {children}
            </div>
          </Row>
        )}
      </PresenceList>
    </div>
  )
}

/**
 * A labelled form control. Text inputs sit inside a <label> so clicking the
 * words focuses the box; custom controls (the select, the thinking picker)
 * would turn that click into "open the popup", so they get a plain group.
 */
export function Field({
  label,
  hint,
  wide,
  plain,
  children
}: {
  label: string
  hint?: ReactNode
  wide?: boolean
  plain?: boolean
  children: ReactNode
}) {
  const Tag = plain ? 'div' : 'label'
  return (
    <Tag className={`form-field${wide ? ' is-wide' : ''}`}>
      <span className="form-label">{label}</span>
      {children}
      {hint && <span className="form-hint">{hint}</span>}
    </Tag>
  )
}
