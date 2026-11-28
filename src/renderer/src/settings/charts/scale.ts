/** Number formatting and axis maths shared by the usage charts. No imports: tests load it directly. */

/** 999 → "999", 1234 → "1.2k", 12345 → "12k", 3400000 → "3.4M". */
export function fmtTokens(n: number): string {
  if (!Number.isFinite(n)) return '—'
  const value = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  const compact = (scaled: number, unit: string) => {
    // One decimal below 10, none above: "12k" reads faster than "12.3k" and
    // the exact figure is in the tooltip and the table.
    const text = scaled < 10 ? scaled.toFixed(1).replace(/\.0$/, '') : String(Math.round(scaled))
    return `${sign}${text}${unit}`
  }
  if (value < 1000) return `${sign}${Math.round(value)}`
  // 999,950 rounds to "1000k"; that is a million.
  if (value < 999_500) return compact(value / 1000, 'k')
  if (value < 999_500_000) return compact(value / 1_000_000, 'M')
  return compact(value / 1_000_000_000, 'B')
}

/** Exact value with thousands separators, for tooltips and tables. */
export const fmtExact = (n: number): string => (Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : '—')

export const fmtPct = (ratio: number): string =>
  Number.isFinite(ratio) ? `${Math.round(ratio * 100)}%` : '—'

/**
 * Round tick values from 0 up to a "nice" ceiling at or above `max`
 * (1, 2, 2.5, 5 × 10^n). Always includes 0; a zero max still yields a usable axis.
 */
export function niceTicks(max: number, count = 4): { ticks: number[]; top: number } {
  if (!Number.isFinite(max) || max <= 0) return { ticks: [0, 1], top: 1 }
  const rough = max / count
  const power = 10 ** Math.floor(Math.log10(rough))
  const unit = [1, 2, 2.5, 5, 10].find((step) => step * power >= rough)! * power
  const top = Math.ceil(max / unit - 1e-9) * unit
  const ticks: number[] = []
  for (let value = 0; value <= top + unit / 2; value += unit) ticks.push(Math.round(value * 1e6) / 1e6)
  return { ticks, top }
}

/** Index of the entry whose x is closest to `x`; -1 for an empty list. */
export function nearestIndex(xs: number[], x: number): number {
  let best = -1
  let distance = Infinity
  xs.forEach((candidate, index) => {
    const d = Math.abs(candidate - x)
    if (d < distance) {
      distance = d
      best = index
    }
  })
  return best
}
