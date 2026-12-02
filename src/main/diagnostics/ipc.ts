/**
 * One wrapper around `ipcMain.handle` / `ipcMain.on`, installed before any
 * module registers a channel (docs/plan/debug-harness.md §D: at the choke
 * point, not feature by feature).
 *
 * What it keeps: a failure and a call slower than `ipcSlowMs`. What it never
 * keeps: an argument, a result or an error message. A channel is a fixed name in
 * this app's own source, so recording the name and the time is the whole
 * record — the request that travelled over it (a manuscript, a message) is not
 * in it anywhere.
 *
 * The wrapper does not change what a channel answers: the result is passed
 * through untouched, and a rejection is rethrown as the same error object so
 * the renderer receives exactly what it would have without the log.
 */
import { DIAG_THRESHOLDS } from '../../shared/debug.ts'
import { extensionOf } from './scrub.ts'

export type DiagSink = (entry: unknown) => void

/** How a channel's calls are filed; everything not named is an ordinary `ipc`. */
export interface ChannelFile {
  kind: 'save' | 'export'
  /** The extension the call wrote, read from its arguments; nothing else. */
  format?: (args: unknown[]) => string
}

/**
 * The channels whose time is worth its own kind. Both are the writing
 * namespace's file writes (`src/main/writing/ipc.ts`): a save and an export are
 * the two moments the reader waits on a disk. A channel added there later is
 * still logged as `ipc`; it is added here when its time means something.
 */
export const CHANNEL_FILES: Record<string, ChannelFile> = {
  'writing:save': { kind: 'save' },
  'writing:export': {
    kind: 'export',
    format: (args) => {
      // `args[0]` is the IPC event, as it is for every listener; the request is
      // the first argument the renderer actually sent.
      const request = args[1] as { format?: unknown } | undefined
      return extensionOf(request?.format)
    }
  }
}

/** The parts of `ipcMain` this wrapper uses; the tests pass a fake object. */
export interface IpcLike {
  handle(channel: string, listener: (...args: unknown[]) => unknown): void
  on(channel: string, listener: (...args: unknown[]) => unknown): unknown
}

const WRAPPED = Symbol.for('aside.diagnostics.ipc')

export interface WrapIpcOptions {
  slowMs?: number
  now?: () => number
}

function entryFor(channel: string, ms: number, ok: boolean, args: unknown[]): unknown {
  const file = CHANNEL_FILES[channel]
  if (file) {
    const format = file.format?.(args) ?? ''
    return { kind: file.kind, ms, ok, ...(format ? { format } : {}) }
  }
  return { kind: 'ipc', channel, ms, ok }
}

/**
 * Patches `ipc` in place, once. Every module that later calls
 * `ipcMain.handle(…)`/`ipcMain.on(…)` on this same object gets the wrapped
 * version, which is what makes "no channel escapes the log" a property of the
 * import order in `src/main/index.ts` rather than a habit.
 */
export function wrapIpc(ipc: IpcLike, report: DiagSink, options: WrapIpcOptions = {}): void {
  const marker = ipc as unknown as Record<symbol, boolean>
  if (marker[WRAPPED]) return
  marker[WRAPPED] = true
  const slowMs = options.slowMs ?? DIAG_THRESHOLDS.ipcSlowMs
  const now = options.now ?? (() => performance.now())
  const handle = ipc.handle.bind(ipc)
  const on = ipc.on.bind(ipc)

  ipc.handle = (channel, listener) => {
    handle(channel, async (...args: unknown[]) => {
      const started = now()
      try {
        const result = await listener(...args)
        const ms = now() - started
        if (ms > slowMs) report(entryFor(channel, ms, true, args))
        return result
      } catch (error) {
        report(entryFor(channel, now() - started, false, args))
        throw error
      }
    })
  }

  // `on` is timed for the call it makes, not for a promise it returns: a
  // listener that answers nothing (every one in this app today) is measured
  // whole, and subscribing to a returned promise would mark it handled and
  // change how an unhandled rejection surfaces.
  ipc.on = (channel, listener) =>
    on(channel, (...args: unknown[]) => {
      const started = now()
      try {
        const result = listener(...args)
        const ms = now() - started
        if (ms > slowMs) report(entryFor(channel, ms, true, args))
        return result
      } catch (error) {
        report(entryFor(channel, now() - started, false, args))
        throw error
      }
    })
}
