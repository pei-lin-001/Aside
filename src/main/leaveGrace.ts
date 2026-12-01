/**
 * The leaving grace: ask the renderer to flush, wait at most `grace` ms.
 *
 * Extracted from `index.ts` because the failure it prevents is invisible in a
 * happy-path test and fatal in the wild: a renderer that never answers (a page
 * mid-reload, a crashed dev renderer, a build whose preload changed) would
 * otherwise keep the app alive forever — `close` was prevented and the second
 * attempt that would allow it never comes. The timer is the only thing that
 * lets the process go.
 *
 * Not a Promise per asker: a ⌘W and a ⌘Q can arrive in the same turn, and the
 * renderer flushes once for both. One ask is in flight; later callers queue
 * behind it and run when it settles, by answer or by grace.
 */
export interface LeaveAsker {
  /** Ask; `then` runs once, after the renderer answers or the grace runs out. */
  ask(then: () => void): void
  /** The renderer answered; runs every queued `then` immediately. */
  answer(): void
}

export function createLeaveAsker({
  grace = 3000,
  send
}: {
  grace?: number
  /** Deliver `writing:leaving`; a throw is treated as "no renderer". */
  send: () => void
}): LeaveAsker {
  let pending: (() => void)[] = []
  let timer: ReturnType<typeof setTimeout> | null = null

  const finish = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    // Answer first, callbacks after: a `quit()` inside one of them is then the
    // last thing that happens rather than being undone by the next.
    for (const then of pending.splice(0)) then()
  }

  return {
    ask(then) {
      pending.push(then)
      // Already in flight: the answer that arrives will release this caller too.
      if (timer !== null) return
      timer = setTimeout(finish, grace)
      try {
        send()
      } catch {
        // No page to ask: nothing to wait for.
        finish()
      }
    },
    answer: finish
  }
}
