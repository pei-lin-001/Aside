import { useState, type KeyboardEvent } from 'react'
import { fmtPct, nearestIndex } from './scale'
import { Tip } from './Tip'
import { useChartTip, type TipContent } from './useChartTip'

export interface LinePoint {
  key: string
  /** Position along the x axis (1-based answer number). */
  n: number
  /** 0..1, or null when the answer reported nothing to take a share of. */
  value: number | null
  tip: TipContent
}

const M = { left: 38, right: 14, top: 10, bottom: 24 }
const DOT_LIMIT = 40

/**
 * A 0-100% line over a sequence. The x axis is order, not time: what the
 * reader asks is "did the answer after my change hit more of the cache", so
 * equal spacing per answer serves it better than gaps for idle hours. A missing
 * value breaks the line rather than drawing a 0 that never happened.
 */
export function DotLine({
  points,
  color,
  height = 190,
  ariaLabel
}: {
  points: LinePoint[]
  color: string
  height?: number
  ariaLabel: string
}) {
  const { ref, width, tip, show, hide, point } = useChartTip<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)

  const innerW = Math.max(1, width - M.left - M.right)
  const innerH = height - M.top - M.bottom
  const n = points.length
  const x = (index: number) => (n === 1 ? M.left + innerW / 2 : M.left + (innerW * index) / (n - 1))
  const y = (value: number) => M.top + innerH * (1 - value)
  const xs = points.map((_, index) => x(index))

  // Contiguous runs of known values; a null ends the run.
  const runs: { index: number; value: number }[][] = []
  points.forEach((item, index) => {
    if (item.value === null) return runs.push([])
    if (!runs.length) runs.push([])
    runs[runs.length - 1].push({ index, value: item.value })
  })
  const path = (run: { index: number; value: number }[]) =>
    run.map((p, at) => `${at ? 'L' : 'M'}${x(p.index).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')

  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(innerW / 40))))
  const activate = (index: number) => {
    const target = points[index]
    if (!target) return
    setActive(index)
    show(x(index), y(target.value ?? 0.5), target.tip)
  }
  const clear = () => {
    setActive(null)
    hide()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const step = event.key === 'ArrowRight' ? 1 : -1
    activate(Math.min(n - 1, Math.max(0, (active ?? (step > 0 ? -1 : n)) + step)))
  }
  const lastKnown = [...points].reverse().find((item) => item.value !== null)
  const lastIndex = lastKnown ? points.indexOf(lastKnown) : -1
  const showDots = n <= DOT_LIMIT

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
          const index = nearestIndex(xs, point(event).x)
          if (index >= 0 && index !== active) activate(index)
        }}
        onPointerLeave={clear}
      >
        <g className="chart-grid">
          {[0, 0.5, 1].map((value) => (
            <g key={value}>
              <line x1={M.left} x2={width - M.right} y1={y(value)} y2={y(value)} className={value === 0 ? 'is-base' : undefined} />
              <text x={M.left - 6} y={y(value)} textAnchor="end" dominantBaseline="middle">
                {fmtPct(value)}
              </text>
            </g>
          ))}
        </g>
        {points.map(
          (item, index) =>
            index % every === 0 && (
              <text key={item.key} className="chart-xtick" x={x(index)} y={height - 7} textAnchor="middle">
                {item.n}
              </text>
            )
        )}
        {active !== null && (
          <line className="chart-crosshair" x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + innerH} />
        )}
        {runs.map(
          (run, at) =>
            run.length > 1 && (
              <path key={at} className="chart-line" d={path(run)} style={{ stroke: color }} />
            )
        )}
        {points.map((item, index) => {
          if (item.value === null) return null
          const isLast = index === lastIndex
          if (!showDots && !isLast && index !== active) return null
          return (
            <circle
              key={item.key}
              className="chart-dot"
              cx={x(index)}
              cy={y(item.value)}
              r={index === active ? 5 : 4}
              style={{ fill: color }}
            />
          )
        })}
        {lastKnown && lastKnown.value !== null && (
          <text
            className="chart-endlabel"
            x={x(lastIndex)}
            y={y(lastKnown.value) - 10}
            textAnchor={lastIndex === n - 1 && n > 1 ? 'end' : 'middle'}
          >
            {fmtPct(lastKnown.value)}
          </text>
        )}
      </svg>
      <Tip tip={tip} width={width} />
    </div>
  )
}
