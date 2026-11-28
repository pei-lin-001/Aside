/**
 * `Promise.all` over a whole session folder holds every buffer until the
 * slowest read finishes, so the peak grows with the total bytes on disk. Eight
 * lanes keep it flat while staying well ahead of a serial loop.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const out = new Array<R>(items.length)
  if (!items.length) return out
  const lanes = Math.max(1, Math.min(items.length, Math.floor(limit) || 1))
  let next = 0
  const lane = async () => {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) return
      out[index] = await work(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: lanes }, lane))
  return out
}
