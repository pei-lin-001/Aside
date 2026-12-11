/**
 * The fastest of `runs` timed calls, in milliseconds.
 *
 * A wall-clock budget only means something if the machine is not the variable.
 * One call can be caught by a scheduling spike, a GC pause or another process
 * on the same core, and a single sample would then say "too slow" about code
 * that did not change. The minimum over repeated runs is the honest floor of
 * what the code costs: it still moves when the code itself gets slower, and it
 * ignores the noise around it.
 *
 * The first call runs untimed. It pays the one-time prices no budget is about —
 * JIT, a cold page cache, a lazily loaded module — which would otherwise land in
 * one of the samples.
 *
 * `fn` may be async. The last run's value comes back with the time, so a caller
 * keeps its correctness assertions on the result instead of timing them twice.
 */
export async function minDuration(fn, runs = 5) {
  await fn()
  let ms = Number.POSITIVE_INFINITY
  let result
  for (let i = 0; i < runs; i += 1) {
    const started = performance.now()
    result = await fn()
    ms = Math.min(ms, performance.now() - started)
  }
  return { ms, result }
}
