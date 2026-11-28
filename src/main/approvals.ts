/**
 * The promises the agent parks on while the reader decides about a write. Kept
 * out of index.ts so the abort races — the part that must not leave a turn
 * hanging — can be tested without Electron.
 */
export class Approvals {
  /** `${requestId}:${callId}` → the pending promise's settle function. */
  private waiting = new Map<string, (allow: boolean) => void>()

  /**
   * Resolves false when the reader says no, when the request is stopped, or
   * when the stop landed just before the row could be registered.
   */
  wait(key: string, signal: AbortSignal): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      if (signal.aborted) return resolve(false)
      const onAbort = () => settle(false)
      const settle = (allow: boolean) => {
        // One listener per answered approval would exceed Node's limit after
        // ten writes in one answer.
        signal.removeEventListener('abort', onAbort)
        this.waiting.delete(key)
        resolve(allow)
      }
      signal.addEventListener('abort', onAbort, { once: true })
      this.waiting.set(key, settle)
      // The abort may have landed between the first check and the
      // registration; the listener would then never fire.
      if (signal.aborted) settle(false)
    })
  }

  /** The reader's click. A row that is no longer waiting answers nothing. */
  answer(key: string, allow: boolean): void {
    this.waiting.get(key)?.(allow)
  }

  /**
   * A stop, or the end of the request: everything it left waiting resolves
   * false, and no listener stays behind on the signal.
   */
  abortRequest(requestId: string): void {
    for (const [key, settle] of this.waiting)
      if (key.startsWith(`${requestId}:`)) settle(false)
  }
}
