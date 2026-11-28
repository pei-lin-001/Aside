import { useChartTip, type TipContent } from './useChartTip'
import { Tip } from './Tip'

export interface BarRow {
  key: string
  label: string
  value: number
  /** Printed at the bar's tip. */
  valueLabel: string
  tip: TipContent
}

/**
 * Ranked horizontal bars on one baseline. The bars are HTML so long model ids
 * wrap and truncate like text does; the value sits at the tip, never inside
 * (a short bar cannot hold its own label). One series, one color: the length
 * already says "more", so no ramp.
 */
export function HBar({ rows, color, ariaLabel }: { rows: BarRow[]; color: string; ariaLabel: string }) {
  const { ref, width, tip, show, hide, point } = useChartTip<HTMLDivElement>()
  const max = Math.max(1, ...rows.map((row) => row.value))
  return (
    <div className="chart" ref={ref}>
      <ul className="hbar" aria-label={ariaLabel}>
        {rows.map((row) => (
          <li
            key={row.key}
            className="hbar-row"
            tabIndex={0}
            onPointerMove={(event) => {
              const { x, y } = point(event)
              show(x, y - 12, row.tip)
            }}
            onPointerLeave={hide}
            onFocus={(event) => {
              const box = event.currentTarget.getBoundingClientRect()
              const origin = ref.current?.getBoundingClientRect()
              show(box.left - (origin?.left ?? 0) + box.width * 0.4, box.top - (origin?.top ?? 0) - 4, row.tip)
            }}
            onBlur={hide}
          >
            <span className="hbar-label" title={row.label}>
              {row.label}
            </span>
            <span className="hbar-track">
              {/* The longest bar stops short of the edge so its value has room at the tip. */}
              <span className="hbar-fill" style={{ width: `${(row.value / max) * 84}%`, background: color }} />
              <span className="hbar-value" style={{ left: `${(row.value / max) * 84}%` }}>
                {row.valueLabel}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <Tip tip={tip} width={width} />
    </div>
  )
}
