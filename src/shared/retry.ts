/**
 * When a failed model request is worth sending again, and how long to wait.
 *
 * Pure and dependency-free: the provider loop asks this before every retry,
 * and a test can read the same rules without a server. The one rule that makes
 * a retry safe is the caller's: a request that already delivered text or a
 * tool call must never be repeated, because the reader would see it twice.
 */

/** Two retries at most: 1 s then 3 s unless the server named a longer pause. */
export const RETRY_MAX = 2
export const RETRY_BACKOFF_MS = [1000, 3000] as const
/** A Retry-After longer than this would look like a hang. */
export const RETRY_AFTER_CAP_MS = 10_000

/** 429 rate limit, 529 overloaded, and the gateway errors worth one more try. */
export const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504, 529])

/**
 * Reasons that stay final whatever status they arrive with: the same request
 * sent again would fail the same way, or cost money for nothing.
 */
const FINAL =
  /insufficient[_ ]quota|\bquota\b|payment_required|upgrade_required|billing_hard_limit|out of funds|余额|额度|context[_ ]length|context window|maximum context|too many tokens|prompt is too long|reduce the length|token limit|content[_ ]policy|content filter|moderation|responsible ai|harmful|风险内容|内容安全|unauthorized|forbidden|invalid[_ ]api[_ ]key/i

/** A connection that never became an answer, or one that died before any words. */
const NETWORK =
  /fetch failed|failed to fetch|network ?error|net::err|getaddrinfo|socket|other side closed|econn|etimedout|enotfound|eai_again|ehostunreach|enetunreach|epipe|und_err|timeout|timed out|aborted due to timeout|超时|overloaded|over capacity|service unavailable|bad gateway|internal server error/i

const STOPPED = /abort|cancel/i

/** Whether this status is one the guidelines call transient. */
export function retryableStatus(status: number): boolean {
  return RETRYABLE_STATUS.has(status)
}

/**
 * `Retry-After` as milliseconds, clamped to the cap. The header is either a
 * count of seconds or an HTTP date; anything unreadable is ignored.
 */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  const text = String(value ?? '').trim()
  if (!text) return undefined
  const seconds = Number(text)
  let ms: number
  if (Number.isFinite(seconds)) ms = Math.max(0, seconds * 1000)
  else {
    const at = Date.parse(text)
    if (!Number.isFinite(at)) return undefined
    ms = Math.max(0, at - now)
  }
  return Math.min(RETRY_AFTER_CAP_MS, Math.round(ms))
}

/** The pause before one retry: the server's own when it named one, else backoff. */
export function retryDelay(retries: number, retryAfterMs?: number): number {
  const fallback = RETRY_BACKOFF_MS[Math.min(retries, RETRY_BACKOFF_MS.length - 1)]
  return Math.min(RETRY_AFTER_CAP_MS, retryAfterMs ?? fallback)
}

export interface RetryInput {
  /** The HTTP status, when a server answered at all. */
  status?: number
  /** The raw `Retry-After` header, when one came. */
  retryAfter?: string | null
  /** Every error line the caller has, causes included. */
  message: string
  /** Text, thinking or a tool call already reached the reader. */
  delivered: boolean
  /** How many retries this turn has already made. */
  retries: number
  now?: number
}

export interface RetryPlan {
  /** The retry about to happen, 1-based, for 「重试 1/2」. */
  attempt: number
  max: number
  delayMs: number
}

/** The next retry, or null when the reader should see the error as it is. */
export function retryPlan(input: RetryInput): RetryPlan | null {
  if (input.delivered) return null
  if (input.retries >= RETRY_MAX) return null
  if (STOPPED.test(input.message)) return null
  if (FINAL.test(input.message)) return null
  const status = input.status
  if (status !== undefined) {
    if (!retryableStatus(status)) return null
  } else if (!NETWORK.test(input.message)) return null
  return {
    attempt: input.retries + 1,
    max: RETRY_MAX,
    delayMs: retryDelay(input.retries, parseRetryAfter(input.retryAfter, input.now))
  }
}
