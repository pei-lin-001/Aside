import { dayNumber } from './day.ts'

/** The groups a rail's loose conversations are drawn in, top to bottom. */
export const RAIL_GROUP_KEYS = ['pinned', 'today', 'yesterday', 'week', 'older'] as const

export type RailGroupKey = (typeof RAIL_GROUP_KEYS)[number]

export const RAIL_GROUP_LABELS: Record<RailGroupKey, string> = {
  pinned: '置顶',
  today: '今天',
  yesterday: '昨天',
  week: '7 天内',
  older: '更早'
}

/** One heading and the conversations under it, in the order the rail draws them. */
export interface RailGroup<T> {
  key: RailGroupKey
  label: string
  rows: T[]
}

/**
 * A loose conversation's group: pinned rows first, then the reader's own days.
 *
 * `2…6` days ago reads as `7 天内` because today and yesterday already have
 * their own headings; `older` is everything before that. The input is expected
 * newest-first (`orderSessionRows`), and every group keeps that order.
 */
export function railGroupOf(updatedAt: number, pinnedAt: number | undefined, now: number): RailGroupKey {
  if (pinnedAt !== undefined) return 'pinned'
  const days = dayNumber(now) - dayNumber(updatedAt)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return 'week'
  return 'older'
}

export function groupRailChats<T extends { updatedAt: number; pinnedAt?: number }>(
  rows: readonly T[],
  now: number = Date.now()
): RailGroup<T>[] {
  const buckets = new Map<RailGroupKey, T[]>()
  for (const row of rows) {
    const key = railGroupOf(row.updatedAt, row.pinnedAt, now)
    const bucket = buckets.get(key)
    if (bucket) bucket.push(row)
    else buckets.set(key, [row])
  }
  return RAIL_GROUP_KEYS.flatMap((key) => {
    const bucket = buckets.get(key)
    return bucket?.length ? [{ key, label: RAIL_GROUP_LABELS[key], rows: bucket }] : []
  })
}
