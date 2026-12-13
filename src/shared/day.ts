/**
 * Calendar days in the reader's own timezone.
 *
 * A version written at 23:30 belongs to that evening, not to UTC's next day.
 * Pure: the caller passes the instant, nothing here reads a clock or a zone.
 */

export const DAY_MS = 24 * 60 * 60 * 1000

/** Midnight local time of the day `ms` falls in. */
export function startOfDay(ms: number): number {
  const at = new Date(ms)
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
}

/** `2026-12-03`: the local calendar day as a stable key. */
export function dayKey(at: Date): string {
  const month = String(at.getMonth() + 1).padStart(2, '0')
  const day = String(at.getDate()).padStart(2, '0')
  return `${at.getFullYear()}-${month}-${day}`
}

/**
 * The local day as a whole number, counted in days since the epoch.
 *
 * Built from the local date parts rather than from `startOfDay` subtraction:
 * a daylight-saving day is 23 or 25 hours long, and `Math.round(ms / DAY_MS)`
 * would put a row in the wrong bucket across that boundary.
 */
export function dayNumber(ms: number): number {
  const at = new Date(ms)
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / DAY_MS
}
