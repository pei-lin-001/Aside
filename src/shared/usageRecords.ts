import type { Session, UsageRecord } from './types'

/**
 * The answers in one session that carry a provider-reported usage. Kept pure
 * (no fs) so the main process only reads files and this decides what counts:
 * a user message or an answer the provider stayed silent about has no tokens
 * to chart, and a guessed number would be worse than a missing one.
 */
export function collectUsageRecords(session: Session): UsageRecord[] {
  const out: UsageRecord[] = []
  const nodes = session?.nodes
  if (!nodes || typeof nodes !== 'object') return out
  for (const node of Object.values(nodes)) {
    if (!node || node.role !== 'assistant' || !node.usage) continue
    const { input, output, cached, cacheWrite } = node.usage
    if (input === undefined && output === undefined && cached === undefined && cacheWrite === undefined)
      continue
    out.push({
      at: node.createdAt,
      sessionId: session.id,
      ...(node.model ? { model: node.model } : {}),
      ...(node.providerId ? { providerId: node.providerId } : {}),
      ...(node.presetId ? { presetId: node.presetId } : {}),
      ...(input !== undefined ? { input } : {}),
      ...(output !== undefined ? { output } : {}),
      ...(cached !== undefined ? { cached } : {}),
      ...(cacheWrite !== undefined ? { cacheWrite } : {})
    })
  }
  return out.sort((a, b) => a.at - b.at)
}
