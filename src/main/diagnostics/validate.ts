/**
 * The one function every diagnostics entry passes, wherever it came from
 * (docs/plan/debug-harness.md §D).
 *
 * It does three things and nothing else: it keeps the fields a `DiagEntry` of
 * that kind has and drops every other field, it scrubs the text that can carry
 * content (`scrub.ts`), and it refuses an entry whose identifiers do not look
 * like identifiers. A renderer may only report its own errors and long tasks:
 * the rest of the kinds are the main process's own measurements, and a
 * renderer that could claim `kind: 'startup'` would be noise.
 *
 * Refusing is always the answer, never repairing: a channel name with a title
 * in it is dropped instead of being trimmed into something that looks like a
 * channel, because the trimmed remains would still be the reader's words.
 */
import type { DiagEntry, PlaceKind } from '../../shared/debug.ts'
import {
  extensionOf,
  isChannelName,
  isErrorName,
  isModelId,
  scrubMessage,
  scrubStack
} from './scrub.ts'

const KINDS = new Set([
  'error',
  'ipc',
  'stream',
  'save',
  'export',
  'longtask',
  'memory',
  'startup'
])

const PLACES: PlaceKind[] = [
  'conversation',
  'projectFile',
  'library',
  'paper',
  'manuscripts',
  'manuscript',
  'notes',
  'settings'
]

const PROCESSES = new Set(['main', 'renderer'])
const PHASES = new Set(['start', 'first', 'end', 'error'])

export type EntrySource = 'main' | 'renderer'

export interface ValidateOptions {
  /** Who sent it: a renderer may report errors and long tasks, nothing else. */
  source?: EntrySource
  /** The app root a stack frame has to be inside (`scrubStack`). */
  root?: string
  now?: () => number
}

type Raw = Record<string, unknown>

function object(raw: unknown): Raw | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Raw) : null
}

/** A duration in milliseconds, kept to a tenth: the log is read, not compared. */
function ms(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return undefined
  return Math.round(raw * 10) / 10
}

function place(raw: unknown): PlaceKind | undefined {
  return typeof raw === 'string' && (PLACES as string[]).includes(raw)
    ? (raw as PlaceKind)
    : undefined
}

function errorName(raw: unknown): string {
  return isErrorName(raw) ? raw : 'Error'
}

/**
 * The validated entry, or null to drop it. `t` and `v` are stamped here from
 * the process that writes it: the renderer's clock is the same clock, but the
 * moment the entry reached the log is the moment that matters for "just now".
 */
export function validateEntry(raw: unknown, options: ValidateOptions = {}): DiagEntry | null {
  const entry = object(raw)
  if (!entry) return null
  const kind = String(entry.kind ?? '')
  if (!KINDS.has(kind)) return null
  const source = options.source ?? 'main'
  if (source === 'renderer' && kind !== 'error' && kind !== 'longtask') return null
  const t = (options.now ?? Date.now)()
  const root = options.root ?? ''

  if (kind === 'error') {
    const process =
      source === 'renderer' ? 'renderer' : PROCESSES.has(String(entry.process)) ? String(entry.process) : 'main'
    const stack = scrubStack(entry.stack, { root })
    const where = place(entry.place)
    return {
      t,
      v: 1,
      kind: 'error',
      process: process as 'main' | 'renderer',
      name: errorName(entry.name),
      message: scrubMessage(entry.message),
      ...(stack ? { stack } : {}),
      ...(where ? { place: where } : {})
    }
  }

  if (kind === 'ipc') {
    if (!isChannelName(entry.channel)) return null
    const elapsed = ms(entry.ms)
    if (elapsed === undefined) return null
    return { t, v: 1, kind: 'ipc', channel: entry.channel, ms: elapsed, ok: entry.ok !== false }
  }

  if (kind === 'stream') {
    if (!isModelId(entry.model)) return null
    const phase = String(entry.phase ?? '')
    if (!PHASES.has(phase)) return null
    const elapsed = ms(entry.ms)
    const message = entry.error === undefined || entry.error === null ? '' : scrubMessage(entry.error)
    return {
      t,
      v: 1,
      kind: 'stream',
      model: entry.model,
      phase: phase as 'start' | 'first' | 'end' | 'error',
      ...(elapsed === undefined ? {} : { ms: elapsed }),
      ...(message ? { error: message } : {})
    }
  }

  if (kind === 'save' || kind === 'export') {
    const elapsed = ms(entry.ms)
    if (elapsed === undefined) return null
    const format = extensionOf(entry.format)
    return {
      t,
      v: 1,
      kind,
      ms: elapsed,
      ok: entry.ok !== false,
      ...(format ? { format } : {})
    }
  }

  if (kind === 'longtask') {
    const elapsed = ms(entry.ms)
    if (elapsed === undefined) return null
    const where = place(entry.place)
    return { t, v: 1, kind: 'longtask', ms: elapsed, ...(where ? { place: where } : {}) }
  }

  if (kind === 'memory') {
    const rss = ms(entry.rssMb)
    const heap = ms(entry.heapMb)
    if (rss === undefined || heap === undefined) return null
    const process = PROCESSES.has(String(entry.process)) ? String(entry.process) : 'main'
    return {
      t,
      v: 1,
      kind: 'memory',
      rssMb: rss,
      heapMb: heap,
      process: process as 'main' | 'renderer'
    }
  }

  // startup
  const elapsed = ms(entry.ms)
  if (elapsed === undefined) return null
  return { t, v: 1, kind: 'startup', ms: elapsed }
}
