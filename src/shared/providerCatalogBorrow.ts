import type { ProviderKind, ThinkingFormat } from './types'
import type { CatalogEntryFacts } from './providerCatalogIndex.ts'
import {
  catalogEntryFactsById,
  catalogModelOverrides
} from './providerCatalogIndex.ts'
import { MODEL_ROWS } from './providerCatalogModelData.ts'

/**
 * The model-id index behind「may a custom request borrow levels for this id」.
 *
 * `catalogModelMetaById` in `providerCatalog.ts` answers it from the full
 * catalog, which the first paint does not load. The composer still has to decide
 * whether the 重新读取 button belongs on a custom provider's thinking row, so this
 * module rebuilds the same id index from the projected facts
 * (`providerCatalogModelData.ts`, generated). `tests/providerCatalogIndex.test.mjs`
 * checks it against `!!catalogModelMetaById` for every id and protocol.
 */

/** Official vendor entries outrank gateways, as in `providerCatalog.ts`. */
const GROUP_RANK: Record<CatalogEntryFacts['group'], number> = {
  cn: 0,
  global: 0,
  gateway: 1,
  local: 2
}

/** Levels only mean `reasoning_effort` in these dialects; Google's are semantic. */
const LEVEL_DIALECTS: Partial<Record<ProviderKind, ReadonlySet<ThinkingFormat>>> = {
  openai: new Set<ThinkingFormat>(['reasoning_effort', 'deepseek', 'qwen', 'openrouter']),
  'openai-responses': new Set<ThinkingFormat>([
    'reasoning_effort',
    'deepseek',
    'qwen',
    'openrouter'
  ]),
  google: new Set<ThinkingFormat>(['google'])
}

interface ModelMatch {
  entry: CatalogEntryFacts
  levels: boolean
  kind?: ProviderKind
  format?: ThinkingFormat
}

const ORDER = new Map<string, number>()
const BY_MODEL_ID = new Map<string, ModelMatch>()

for (const [entryId, withLevels, noLevels] of MODEL_ROWS) {
  const entry = catalogEntryFactsById(entryId)
  if (!entry) continue
  ORDER.set(entryId, ORDER.size)
  for (const [ids, levels] of [
    [withLevels, true],
    [noLevels, false]
  ] as const) {
    for (const id of ids) {
      const overrides = catalogModelOverrides(entry, id)
      const current = BY_MODEL_ID.get(id)
      if (current && GROUP_RANK[current.entry.group] <= GROUP_RANK[entry.group]) continue
      BY_MODEL_ID.set(id, {
        entry,
        levels,
        ...(overrides?.kind ? { kind: overrides.kind } : {}),
        ...(overrides?.format ? { format: overrides.format } : {})
      })
    }
  }
}

function preferred(a: ModelMatch, b: ModelMatch): ModelMatch {
  const groupA = GROUP_RANK[a.entry.group]
  const groupB = GROUP_RANK[b.entry.group]
  if (groupA !== groupB) return groupA < groupB ? a : b
  return (ORDER.get(a.entry.id) ?? 0) <= (ORDER.get(b.entry.id) ?? 0) ? a : b
}

/**
 * Whether a custom request may borrow levels for this model id: exactly
 * `!!catalogModelMetaById(modelId, kind)`. Exact ids, one vendor prefix stripped,
 * the same entry preference, and only a dialect the protocol can send.
 */
export function catalogBorrowsLevels(modelId: string, kind: ProviderKind): boolean {
  if (!modelId) return false
  const exact = BY_MODEL_ID.get(modelId)
  const slash = modelId.indexOf('/')
  const rest = slash > 0 ? modelId.slice(slash + 1) : ''
  const bare = rest ? BY_MODEL_ID.get(rest) : undefined
  const match = !exact ? bare : !bare ? exact : preferred(exact, bare)
  if (!match) return false
  // A model the catalog pins to another endpoint never answers this protocol.
  if (match.kind && match.kind !== kind) return false
  const dialects = LEVEL_DIALECTS[kind]
  return !!dialects && dialects.has(match.format ?? match.entry.format) && match.levels
}
