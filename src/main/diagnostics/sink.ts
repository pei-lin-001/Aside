/**
 * Where the parts that measure the app hand an entry over (docs/plan/debug-
 * harness.md §D).
 *
 * `providers.ts` is the one module every model request goes through and cannot
 * import Electron (its stream mapping is unit-tested in plain Node), so it
 * reports into this module-level sink instead. The main process installs the
 * real sink at startup; in a plain Node test nothing installs one and every
 * call is a no-op, which is also what keeps the tests from writing a log.
 */
export type DiagSink = (entry: unknown) => void

let sink: DiagSink | null = null

export function setDiagSink(next: DiagSink | null): void {
  sink = next
}

/** Never throws: measuring the app must not become a way to break it. */
export function reportDiag(entry: unknown): void {
  try {
    sink?.(entry)
  } catch {
    // Swallowed on purpose: see the doc comment.
  }
}
