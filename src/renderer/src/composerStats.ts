import type { AnswerTiming, MessageNode, UsageRecord } from '../../shared/types'
import { estimateTokens } from './session.ts'
import { totals } from './usageStats.ts'

/**
 * The live stats line under a composer. Pure so the figures can be wrong in a
 * test rather than only on screen: what one answer's speed is, what the whole
 * conversation has cost, and how a figure is written.
 */

/**
 * Shorter than this and the divisor is mostly first-packet latency: three
 * tokens in 40 ms would read as 75 tok/s and swing wildly for a moment.
 */
export const LIVE_WINDOW_MS = 500

/** Answered rounds in one thread: its own assistant nodes, inherited ones excluded. */
export function answeredRounds(
  nodeIds: string[],
  nodes: Record<string, MessageNode>
): number {
  let count = 0
  for (const id of nodeIds) {
    const node = nodes[id]
    if (node?.role === 'assistant' && node.content.trim()) count += 1
  }
  return count
}

/** The thread's last answer, empty failures included so speed is not dug from history. */
export function lastAnswer(
  nodeIds: string[],
  nodes: Record<string, MessageNode>
): MessageNode | undefined {
  for (let at = nodeIds.length - 1; at >= 0; at -= 1) {
    const node = nodes[nodeIds[at]]
    if (node?.role === 'assistant') return node
  }
  return undefined
}

/**
 * Tokens reported for an answer over the time from its first token to its
 * completion. A tool loop pauses generation while tools run, so this is the
 * answer's overall rate, not the model's instantaneous token rate.
 */
export function answerSpeed(
  output: number | undefined,
  timing: AnswerTiming | undefined
): number | undefined {
  if (output === undefined || !(output > 0) || !timing) return undefined
  const elapsed = timing.doneAt - timing.firstTokenAt
  if (!(elapsed > 0)) return undefined
  return (output * 1000) / elapsed
}

/**
 * While a stream is open: tokens visible so far over the time since the first
 * one. Undefined until the window is long enough to say anything honest.
 */
export function liveTokensPerSecond(
  tokens: number,
  firstTokenAt: number | undefined,
  now: number
): number | undefined {
  if (firstTokenAt === undefined || !Number.isFinite(firstTokenAt)) return undefined
  if (!(tokens > 0)) return undefined
  const elapsed = now - firstTokenAt
  if (!(elapsed >= LIVE_WINDOW_MS)) return undefined
  return (tokens * 1000) / elapsed
}

/**
 * Estimated output so far. `content` already holds every finished round;
 * `reasoning` is output the provider bills for but the answer body skips.
 */
export function streamedTokens(node: Pick<MessageNode, 'content' | 'reasoning'>): number {
  return estimateTokens(node.content) + estimateTokens(node.reasoning ?? '')
}

export interface UsageSummary {
  /** Input plus output tokens over every answer that reported either. */
  total: number
  /**
   * Cached input over input, only over answers that reported an input. Undefined
   * when no provider reported cache numbers at all or nothing asked for input.
   */
  cacheRate: number | undefined
}

/** What this conversation spent, from the provider-reported usage already stored. */
export function usageSummary(records: UsageRecord[]): UsageSummary {
  const sum = totals(records)
  const cacheReported = records.some((record) => record.cached !== undefined)
  return {
    total: sum.input + sum.output,
    cacheRate: cacheReported ? sum.hitRate : undefined
  }
}

/** `820`, `16.1k`, `1048.6k` — the figure the old page meta used. */
export function fmtContext(n: number): string {
  if (!Number.isFinite(n)) return '—'
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n))
}

/** `226`, or one decimal below ten so a slow local model does not read as 0. */
export function fmtTps(tps: number | undefined): string {
  if (tps === undefined || !Number.isFinite(tps) || tps <= 0) return '—'
  return tps >= 10 ? String(Math.round(tps)) : tps.toFixed(1)
}
