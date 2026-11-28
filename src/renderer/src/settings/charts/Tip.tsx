import type { TipState } from './useChartTip'

/**
 * The one readout for every series at the pointed-at position. Values lead
 * (strong), names follow (quiet); each row is keyed by a short line in the
 * series color rather than a box. Text only ever goes in through React children,
 * so a model name from the wire cannot inject markup.
 */
export function Tip({ tip, width }: { tip: TipState | null; width: number }) {
  if (!tip) return null
  // Open toward the side with room, so the readout never covers what it describes.
  const left = tip.x > width * 0.55
  return (
    <div
      className={`chart-tip${left ? ' is-left' : ''}`}
      role="status"
      style={{ left: tip.x, top: tip.y }}
    >
      <div className="chart-tip-title">{tip.title}</div>
      {tip.rows.map((row) => (
        <div className="chart-tip-row" key={row.label}>
          {row.color && <span className="chart-key" style={{ background: row.color }} aria-hidden="true" />}
          <strong>{row.value}</strong>
          <span>{row.label}</span>
        </div>
      ))}
    </div>
  )
}
