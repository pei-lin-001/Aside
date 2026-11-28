import { useState, type KeyboardEvent } from 'react'
import { fmtExact, fmtTokens, niceTicks } from './scale'
import { Tip } from './Tip'
import { useChartTip } from './useChartTip'

export interface BarColumn {
  key: string
  /** Full label for the tooltip, e.g. "2026-03-02". */
  label: string
  /** Short label for the axis, e.g. "3/2". */
  tick: string
  /** One value per series, bottom to top. */
  values: number[]
}

export interface BarSeries {
  key: string
  label: string
  /** CSS color (a token reference). */
  color: string
}

const M = { left: 38, right: 6, top: 8, bottom: 22 }
const MAX_BAR = 24
const GAP = 2

/**
 * Columns that grow from one baseline. With one series it is a plain column
 * chart; with several, each segment is separated by a 2px gap of the surface
 * color instead of an outline. The hover target is the whole column slot, so a
 * 3px segment is as easy to read as a tall one.
 */
export function StackedBars({
  columns,
  series,
  height = 168,
  ariaLabel
}: {
  columns: BarColumn[]
  series: BarSeries[]
  height?: number
  ariaLabel: string
}) {
  const { ref, width, tip, show, hide, point } = useChartTip<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)

  const innerW = Math.max(1, width - M.left - M.right)
  const innerH = height - M.top - M.bottom
  const totals = columns.map((column) => column.values.reduce((a, b) => a + b, 0))
  const { ticks, top } = niceTicks(Math.max(0, ...totals), 4)
  const y = (value: number) => M.top + innerH - (value / top) * innerH
  const slot = innerW / Math.max(1, columns.length)
  const barW = Math.max(2, Math.min(MAX_BAR, slot - GAP * 2))
  const cx = (index: number) => M.left + slot * (index + 0.5)
  const every = Math.max(1, Math.ceil(columns.length / Math.max(1, Math.floor(innerW / 46))))

  const focusColumn = (index: number) => {
    const column = columns[index]
    if (!column) return
    setActive(index)
    show(cx(index), M.top + innerH * 0.25, {
      title: column.label,
      rows: [
        ...series
          .map((item, at) => ({ label: item.label, value: fmtExact(column.values[at] ?? 0), color: item.color }))
          .reverse(),
        ...(series.length > 1 ? [{ label: '合计', value: fmtExact(totals[index]) }] : [])
      ]
    })
  }
  const clear = () => {
    setActive(null)
    hide()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const next = (active ?? (event.key === 'ArrowRight' ? -1 : columns.length)) + (event.key === 'ArrowRight' ? 1 : -1)
    focusColumn(Math.min(columns.length - 1, Math.max(0, next)))
  }

  return (
    <div className="chart" ref={ref}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={ariaLabel}
        tabIndex={0}
        className="chart-svg"
        onKeyDown={onKeyDown}
        onBlur={clear}
        onPointerMove={(event) => {
          const { x } = point(event)
          const index = Math.floor((x - M.left) / slot)
          if (index < 0 || index >= columns.length) return clear()
          if (index !== active) focusColumn(index)
        }}
        onPointerLeave={clear}
      >
        <g className="chart-grid">
          {ticks.map((value) => (
            <g key={value}>
              <line x1={M.left} x2={width - M.right} y1={y(value)} y2={y(value)} className={value === 0 ? 'is-base' : undefined} />
              <text x={M.left - 6} y={y(value)} textAnchor="end" dominantBaseline="middle">
                {fmtTokens(value)}
              </text>
            </g>
          ))}
        </g>
        {active !== null && (
          <rect className="chart-band" x={M.left + slot * active} y={M.top} width={slot} height={innerH} />
        )}
        {columns.map((column, index) => {
          let base = 0
          const last = column.values.reduce((at, value, i) => (value > 0 ? i : at), -1)
          const first = column.values.findIndex((value) => value > 0)
          return (
            <g key={column.key}>
              {column.values.map((value, at) => {
                if (value <= 0) return null
                const bottom = y(base)
                base += value
                const topPx = y(base)
                // The seam below every segment but the lowest is the gap.
                const h = Math.max(1, bottom - topPx - (at === first ? 0 : GAP))
                const x = cx(index) - barW / 2
                const r = Math.min(4, barW / 2, h)
                const rounded = at === last
                return (
                  <path
                    key={series[at].key}
                    className={`chart-mark series-${at}`}
                    style={{ fill: series[at].color }}
                    d={
                      rounded
                        ? `M${x},${topPx + h} V${topPx + r} Q${x},${topPx} ${x + r},${topPx} H${x + barW - r} Q${x + barW},${topPx} ${x + barW},${topPx + r} V${topPx + h} Z`
                        : `M${x},${topPx} h${barW} v${h} h${-barW} Z`
                    }
                  />
                )
              })}
              {index % every === 0 && (
                <text className="chart-xtick" x={cx(index)} y={height - 6} textAnchor="middle">
                  {column.tick}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      <Tip tip={tip} width={width} />
    </div>
  )
}
