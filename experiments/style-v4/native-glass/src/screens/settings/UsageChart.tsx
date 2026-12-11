import { settings } from '@/content'
import { usageDays } from './data'

const W = 660
const H = 224
const M = { left: 40, right: 30, top: 12, bottom: 26 }
const MAX = 150_000
const TICKS = [0, 50_000, 100_000, 150_000]

const innerW = W - M.left - M.right
const innerH = H - M.top - M.bottom
const slot = innerW / usageDays.length
const barW = 10

const y = (value: number) => M.top + innerH - (value / MAX) * innerH
const cx = (index: number) => M.left + slot * (index + 0.5)

const compact = (value: number) =>
  value === 0 ? '0' : value >= 1_000_000 ? `${value / 1_000_000}M` : `${Math.round(value / 1000)}K`

const hits = usageDays
  .map((day, index) => `${cx(index).toFixed(1)},${(M.top + innerH - day.hitRate * innerH).toFixed(1)}`)
  .join(' ')

const last = usageDays.length - 1
const tickEvery = 5

/**
 * 30 daily stacked columns (cache read, cache write, fresh input) with the cache
 * hit rate as a line on a second axis. Accent tints and greys only: the series
 * never rely on hue alone, the legend and the table name every value.
 */
export function UsageChart() {
  return (
    <div className="usage-chart">
      <div className="usage-legend" aria-hidden="true">
        <span><i className="usage-key is-cached" />缓存读</span>
        <span><i className="usage-key is-write" />缓存写</span>
        <span><i className="usage-key is-fresh" />新输入</span>
        <span><i className="usage-key is-line" />缓存命中率</span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="usage-svg"
        role="img"
        aria-label="近 30 天每日输入 token，按缓存读、缓存写、新输入堆叠，并叠加缓存命中率折线"
      >
        {TICKS.map((value) => (
          <g key={value}>
            <line className="usage-grid" x1={M.left} x2={W - M.right} y1={y(value)} y2={y(value)} />
            <text className="usage-axis" x={M.left - 6} y={y(value)} textAnchor="end" dominantBaseline="middle">
              {compact(value)}
            </text>
          </g>
        ))}

        {[100, 50, 0].map((rate) => (
          <text
            key={rate}
            className="usage-axis usage-axis--right"
            x={W - 24}
            y={M.top + innerH - (rate / 100) * innerH}
            dominantBaseline="middle"
          >
            {rate}%
          </text>
        ))}

        {usageDays.map((day, index) => {
          const x = cx(index) - barW / 2
          const writeY = y(day.cached)
          const freshY = y(day.cached + day.cacheWrite)
          const readY = y(day.total)
          return (
            <g key={day.label}>
              <rect className="usage-bar is-cached" x={x} y={y(day.cached)} width={barW} height={Math.max(1, y(0) - y(day.cached))} rx={1} />
              <rect className="usage-bar is-write" x={x} y={freshY} width={barW} height={Math.max(1, writeY - freshY - 1)} rx={1} />
              <rect className="usage-bar is-fresh" x={x} y={readY} width={barW} height={Math.max(1, freshY - readY - 1)} rx={1} />
              {(index % tickEvery === 0 || index === last) && (
                <text className="usage-axis usage-axis--x" x={cx(index)} y={H - 7} textAnchor="middle">
                  {day.label}
                </text>
              )}
            </g>
          )
        })}

        {/* A surface-coloured halo keeps the rate line readable where it crosses a column. */}
        <polyline className="usage-line-halo" points={hits} />
        <polyline className="usage-line" points={hits} />
        <circle className="usage-line-dot" cx={cx(last)} cy={M.top + innerH - usageDays[last].hitRate * innerH} r={2.4} />
        <text
          className="usage-line-label"
          x={cx(last) - 5}
          y={M.top + innerH - usageDays[last].hitRate * innerH - 7}
          textAnchor="end"
        >
          {settings.usage.cacheHit}
        </text>
      </svg>
    </div>
  )
}

/** The same figures as the chart, as a table: model, share and a quiet share bar. */
export function UsageModelTable() {
  return (
    <table className="usage-table">
      <thead>
        <tr>
          <th scope="col">模型</th>
          <th scope="col" className="is-share">占比</th>
        </tr>
      </thead>
      <tbody>
        {settings.usage.byModel.map((row) => (
          <tr key={row.model}>
            <td className="usage-model">{row.model}</td>
            <td className="usage-share">
              <span className="usage-share-track" aria-hidden="true">
                <span className="usage-share-fill" style={{ width: `${row.share}%` }} />
              </span>
              <span className="usage-share-value">{row.share}%</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
