/**
 * One record of a question leaving the composer, and the message that catches
 * it.
 *
 * The composer writes where its words were just before the thread replaces the
 * empty page; the first question of that thread reads it once and flies from
 * there to its place on the page. One slot is enough: only one send is in
 * flight at a time, and a record nobody takes within a second describes a
 * message that never arrived (a refused send, a stop before the first frame).
 */

export interface SendFlight {
  threadId: string
  /** The words' box at the moment Send was pressed, in viewport pixels. */
  rect: { left: number; top: number; width: number; height: number }
  /** When the send happened, so an unclaimed record can go stale. */
  at: number
}

/** How long a record waits for its message before it is treated as void. */
export const FLIGHT_TTL_MS = 1000

let pending: SendFlight | null = null

export function beginSendFlight(
  threadId: string,
  rect: { left: number; top: number; width: number; height: number },
  now = Date.now()
): void {
  pending = {
    threadId,
    rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    at: now
  }
}

/**
 * The record for this thread, if it is still fresh — consumed either way, so
 * the same question flies once.
 */
export function takeSendFlight(threadId: string, now = Date.now()): SendFlight | null {
  const record = pending
  if (!record) return null
  // Another thread's message is not the one this record describes; leave it
  // for the right one instead of spending it here.
  if (record.threadId !== threadId) return null
  pending = null
  if (now - record.at > FLIGHT_TTL_MS) return null
  return record
}

export function clearSendFlight(): void {
  pending = null
}
