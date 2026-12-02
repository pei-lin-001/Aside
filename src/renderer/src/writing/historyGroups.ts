/**
 * The history panel's rules: how snapshots become a column of days.
 *
 * The main process writes snapshots and lists them newest first with their
 * reason and word count (`src/main/writing/history/index.ts`). What the reader
 * sees is a second question — which day each belongs to, what the word count
 * did since the version below it, what a reason says — and that question has no
 * disk in it, so it lives here with a test.
 *
 * Days are the reader's own, not UTC: a version written at 23:30 belongs to that
 * evening. The label drops the year when it is the current one, the same way
 * relative times do elsewhere in the app.
 *
 * Pure: no Node, DOM or Electron APIs.
 */
import type { SnapshotMeta, SnapshotReason } from '../../../main/writing/history/index.ts'

const DAY_MS = 24 * 60 * 60 * 1000

/** One snapshot as the panel lists it: metadata plus the change line. */
export interface HistoryEntry {
  id: string
  at: string
  reason: SnapshotReason
  words: number
  /** How the word count differs from the entry below it in time. */
  delta: number | null
}

/** A day's worth of snapshots, newest first. */
export interface HistoryDay {
  /** `2026-12-03`, the reader's own day. */
  key: string
  /** The group's label: `今天`, `昨天`, `12 月 1 日`, `2025 年 12 月 1 日`. */
  label: string
  entries: HistoryEntry[]
}

/**
 * Snapshots by day, newest first, with the word count change since the version
 * below.
 *
 * `delta` is `newer.words - older.words` between neighbours in time, so the
 * oldest entry has nothing to compare to (`null`). Reading the column from the
 * bottom up therefore shows how the draft grew.
 */
export function groupHistory(
  metas: readonly SnapshotMeta[],
  now: number = Date.now()
): HistoryDay[] {
  const sorted = [...metas].sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id)
  )
  const entries: HistoryEntry[] = sorted.map((meta, index) => {
    const older = sorted[index + 1]
    return {
      id: meta.id,
      at: meta.at,
      reason: meta.reason,
      words: meta.words,
      delta: older ? meta.words - older.words : null
    }
  })

  const days: HistoryDay[] = []
  const today = startOfDay(now)
  for (const entry of entries) {
    const at = new Date(entry.at)
    const key = dayKey(at)
    const last = days[days.length - 1]
    if (last && last.key === key) {
      last.entries.push(entry)
      continue
    }
    days.push({ key, label: dayLabel(at, today), entries: [entry] })
  }
  return days
}

/** Midnight local time of the day `ms` falls in. */
function startOfDay(ms: number): number {
  const at = new Date(ms)
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
}

function dayKey(at: Date): string {
  const month = String(at.getMonth() + 1).padStart(2, '0')
  const day = String(at.getDate()).padStart(2, '0')
  return `${at.getFullYear()}-${month}-${day}`
}

function dayLabel(at: Date, today: number): string {
  const day = startOfDay(at.getTime())
  if (day === today) return '今天'
  if (day === today - DAY_MS) return '昨天'
  const month = at.getMonth() + 1
  const date = at.getDate()
  if (at.getFullYear() === new Date(today).getFullYear()) return `${month} 月 ${date} 日`
  return `${at.getFullYear()} 年 ${month} 月 ${date} 日`
}

/**
 * The version's name on the comparison's bar: `今天 15:40`, `昨天 10:10`,
 * `12 月 1 日 09:12`. The same day words as the panel — a version from
 * yesterday that printed only `10:10` would read as this morning's.
 */
export function versionLabel(at: string, now: number = Date.now()): string {
  const date = new Date(at)
  if (!Number.isFinite(date.getTime())) return ''
  return `${dayLabel(date, startOfDay(now))} ${timeOfDay(at)}`
}

/** `14:32`: the time of day, in the reader's clock, 24-hour. */
export function timeOfDay(at: string): string {
  const date = new Date(at)
  if (!Number.isFinite(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * What a snapshot's reason says on its row.
 *
 * `auto` says nothing: it is the ordinary one, and a column of `自动保存` would
 * be a label that never tells two rows apart. The rest name the moment they
 * were taken, so a reader can find the version from before a restore or an
 * import without reading times.
 */
export function reasonLabel(reason: SnapshotReason): string {
  switch (reason) {
    case 'manual':
      return '手动'
    case 'before-restore':
      return '恢复前'
    case 'before-import':
      return '导入'
    case 'before-suggestions':
      return '改写前'
    case 'export':
      return '导出'
    default:
      return ''
  }
}

/** `+120 字` / `−38 字`, or `—` for the oldest version, which has nothing to compare to. */
export function deltaText(delta: number | null): string {
  if (delta === null) return '—'
  if (delta === 0) return '0 字'
  return `${delta > 0 ? '+' : '−'}${Math.abs(delta)} 字`
}

/**
 * `1 240 字`, the same count the list's row prints (`manuscriptList.ts`); kept
 * here as a local copy so this module has no renderer imports and a test can
 * load it on its own.
 */
export function entryWordsText(words: number): string {
  const n = Math.max(0, Math.round(words))
  return `${n.toLocaleString('en-US').replace(/,/g, ' ')} 字`
}
