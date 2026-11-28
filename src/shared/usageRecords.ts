import type { Session, UsageRecord } from './types'

/**
 * One answer's usage next to the node that produced it. The node id is what
 * makes a record replaceable: a retried answer replaces its node's usage on
 * disk, so an index keyed by node replaces that row instead of adding a second
 * one for the same answer.
 */
export interface NodeUsage {
  nodeId: string
  record: UsageRecord
}

/**
 * The answers in one session that carry a provider-reported usage. Kept pure
 * (no fs) so the main process only reads files and this decides what counts:
 * a user message or an answer the provider stayed silent about has no tokens
 * to chart, and a guessed number would be worse than a missing one.
 */
export function collectUsageEntries(session: Session): NodeUsage[] {
  const out: NodeUsage[] = []
  const nodes = session?.nodes
  if (!nodes || typeof nodes !== 'object') return out
  for (const [nodeId, node] of Object.entries(nodes)) {
    if (!node || node.role !== 'assistant' || !node.usage) continue
    const { input, output, cached, cacheWrite } = node.usage
    if (input === undefined && output === undefined && cached === undefined && cacheWrite === undefined)
      continue
    out.push({
      nodeId,
      record: {
        at: node.createdAt,
        sessionId: session.id,
        ...(node.model ? { model: node.model } : {}),
        ...(node.providerId ? { providerId: node.providerId } : {}),
        ...(node.presetId ? { presetId: node.presetId } : {}),
        ...(input !== undefined ? { input } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(cached !== undefined ? { cached } : {}),
        ...(cacheWrite !== undefined ? { cacheWrite } : {})
      }
    })
  }
  return out
}

/** The same records as one time-ordered list, which is what the usage page draws. */
export function collectUsageRecords(session: Session): UsageRecord[] {
  return collectUsageEntries(session)
    .map((entry) => entry.record)
    .sort((a, b) => a.at - b.at)
}
