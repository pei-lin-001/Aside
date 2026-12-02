/**
 * Renderer side of the local diagnostics log (docs/plan/debug-harness.md §D):
 * the page's own failures and long tasks, reported as `DiagEntry` through
 * `window.api.diag.report` and scrubbed on the main side before they are
 * written. On in every build, reader or harness.
 *
 * What it does not do: wrap `console.error` (the debug bridge owns that, and
 * only under ASIDE_E2E / ASIDE_DEBUG) or touch the store beyond reading the
 * place off it. Nothing here changes what the page does with an error.
 */
import { DIAG_THRESHOLDS, type PlaceKind } from '../../shared/debug'
import { useChat } from './store'

/** A repeated error is the same error: at most one entry per window per message. */
const REPEAT_WINDOW_MS = 10_000

let installed = false
let lastKey = ''
let lastAt = 0

/** What the main process accepts from a renderer; `validate.ts` is the judge. */
type Outgoing =
  | { kind: 'error'; process: 'renderer'; name: string; message: string; stack?: string; place?: PlaceKind }
  | { kind: 'longtask'; ms: number; place?: PlaceKind }

/**
 * Where the reader is, in the model's own vocabulary, read straight off the
 * store. Only the view is consulted: it is one property and it cannot fail in
 * a way that would matter here.
 */
function currentPlace(): PlaceKind | undefined {
  try {
    const { view } = useChat.getState()
    if (view.kind === 'file') return 'projectFile'
    if (view.kind === 'library') return 'library'
    if (view.kind === 'manuscripts') return 'manuscripts'
    if (view.kind === 'manuscript') return 'manuscript'
    return 'conversation'
  } catch {
    return undefined
  }
}

function send(entry: Outgoing): void {
  try {
    window.api.diag.report({ ...entry, t: Date.now(), v: 1 })
  } catch {
    // The log must never be the reason the page fails.
  }
}

function errorEntry(name: unknown, message: unknown, stack: unknown): void {
  const text = typeof message === 'string' ? message : String(message ?? '')
  const key = `${String(name ?? '')}\n${text}`
  const now = Date.now()
  if (key === lastKey && now - lastAt < REPEAT_WINDOW_MS) return
  lastKey = key
  lastAt = now
  const place = currentPlace()
  send({
    kind: 'error',
    process: 'renderer',
    name: typeof name === 'string' && name ? name : 'Error',
    message: text,
    ...(typeof stack === 'string' && stack ? { stack } : {}),
    ...(place ? { place } : {})
  })
}

/** The message of a rejection, whatever shape the promise rejected with. */
function reasonText(reason: unknown): { name: string; message: string; stack?: string } {
  if (reason instanceof Error) {
    return {
      name: reason.name || 'Error',
      message: reason.message || String(reason),
      ...(reason.stack ? { stack: reason.stack } : {})
    }
  }
  return { name: 'UnhandledRejection', message: typeof reason === 'string' ? reason : String(reason) }
}

export function installDiagReporter(): void {
  if (installed) return
  installed = true

  // An uncaught error keeps its default outcome: a listener here only reads it.
  window.addEventListener('error', (event) => {
    const error = (event as ErrorEvent).error
    errorEntry(
      error instanceof Error ? error.name : 'Error',
      (event as ErrorEvent).message || (error instanceof Error ? error.message : ''),
      error instanceof Error ? error.stack : undefined
    )
  })

  window.addEventListener('unhandledrejection', (event) => {
    const reason = (event as PromiseRejectionEvent).reason
    const text = reasonText(reason)
    errorEntry(text.name, text.message, 'stack' in text ? text.stack : undefined)
  })

  try {
    const observer = new PerformanceObserver((list) => {
      for (const item of list.getEntries()) {
        if (item.duration <= DIAG_THRESHOLDS.longTaskMs) continue
        const place = currentPlace()
        send({
          kind: 'longtask',
          ms: item.duration,
          ...(place ? { place } : {})
        })
      }
    })
    observer.observe({ entryTypes: ['longtask'] })
  } catch {
    // A browser without long-task entries (or without observers at all) is not
    // a reason to keep the rest of the reporter from installing.
  }
}
