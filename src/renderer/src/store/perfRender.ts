/**
 * Render counting for the performance measurements.
 *
 * "The thread re-rendered 480 times while 500 chunks arrived" is the only way to
 * tell a wasted render from a necessary one, and it cannot be read off a CPU
 * profile. The counter is a no-op unless `e2e/perf/measure.mjs` has installed
 * `window.__asidePerf`, which happens only in a harness run: nothing in the
 * reader's app ever sets it, and the check is one property lookup.
 *
 * Counting lives inside the component, so `memo` bails out before it and the
 * number means "React actually ran this function", not "the parent rendered".
 */

interface PerfGlobal {
  counts: Record<string, number>
}

declare global {
  interface Window {
    __asidePerf?: PerfGlobal
  }
}

/** Counts one render of `name`, when a measurement is listening. */
export function countRender(name: string): void {
  const perf = typeof window === 'undefined' ? undefined : window.__asidePerf
  if (perf) perf.counts[name] = (perf.counts[name] ?? 0) + 1
}
