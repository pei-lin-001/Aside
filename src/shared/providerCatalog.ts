import type { ModelInfo, ModelMeta, Provider } from './types'
import {
  PROVIDER_CATALOG,
  type CatalogGroup,
  type CatalogModel,
  type CatalogProvider
} from './providerCatalogData.ts'

/**
 * Lookups over the built-in catalog in `providerCatalogData.ts`.
 *
 * A provider remembers which entry it came from (`Provider.catalogId`). Every
 * lookup re-checks the protocol, because a reader may switch it afterwards: an
 * entry describes one endpoint's dialect, and a provider that no longer speaks
 * it must fall back to what the reader declared.
 *
 * Pure, no Electron: the main process (model list, capability, request body)
 * and the renderer (picker, provider rows) both read the same entries.
 */

export type { CatalogGroup, CatalogModel, CatalogProvider }
export { PROVIDER_CATALOG }

/** The order the picker lists groups in. */
export const CATALOG_GROUPS: { id: CatalogGroup; label: string }[] = [
  { id: 'cn', label: '国内' },
  { id: 'global', label: '国际' },
  { id: 'gateway', label: '聚合与网关' },
  { id: 'local', label: '本地' }
]

const BY_ID = new Map(PROVIDER_CATALOG.map((entry) => [entry.id, entry]))

/** Model ids are looked up on every request; a linear scan over 400 would show. */
const BY_MODEL = new Map(
  PROVIDER_CATALOG.map((entry) => [
    entry.id,
    new Map(entry.models.map((model) => [model.id, model]))
  ])
)

type ProviderRef = Pick<Provider, 'kind' | 'catalogId'>

/** The catalog entry behind a provider, when it still speaks that protocol. */
export function catalogEntry(provider: ProviderRef | undefined): CatalogProvider | undefined {
  const id = provider?.catalogId
  if (!id) return undefined
  const entry = BY_ID.get(id)
  return entry && entry.kind === provider.kind ? entry : undefined
}

export function catalogEntryById(id: string): CatalogProvider | undefined {
  return BY_ID.get(id)
}

export function catalogModel(
  entry: CatalogProvider | undefined,
  model: string
): CatalogModel | undefined {
  return entry && model ? BY_MODEL.get(entry.id)?.get(model) : undefined
}

/**
 * The model list to show before any request: the entry's own models, or nothing
 * when it has none (Ollama publishes its list itself).
 */
export function catalogModels(provider: ProviderRef): ModelInfo[] | undefined {
  const entry = catalogEntry(provider)
  if (!entry?.models.length) return undefined
  return entry.models.map((model) => ({
    id: model.id,
    ...(model.name ? { name: model.name } : {}),
    contextWindow: model.context
  }))
}

/**
 * What the endpoint says about one model, answered from the catalog instead of
 * a probe: its window up front (so the context ring and trimming work on the
 * first send), the levels its dialect accepts, and whether it takes images.
 */
export function catalogModelMeta(provider: ProviderRef, model: string): ModelMeta | undefined {
  const known = catalogModel(catalogEntry(provider), model)
  if (!known) return undefined
  return {
    contextLength: known.context,
    ...(known.levels ? { values: [...known.levels] } : {}),
    ...(known.input ? { vision: known.input.includes('image') } : {})
  }
}

/** How the key goes on the wire for this provider. */
export type CatalogAuthStyle = 'bearer' | 'x-api-key' | 'api-key' | 'x-goog-api-key'

export function catalogAuthStyle(provider: ProviderRef): CatalogAuthStyle {
  const entry = catalogEntry(provider)
  if (entry?.auth) return entry.auth
  if (provider.kind === 'anthropic') return 'x-api-key'
  // Gemini wants its key in a header of its own; every other endpoint here takes
  // a bearer token unless the catalog says otherwise.
  return provider.kind === 'google' ? 'x-goog-api-key' : 'bearer'
}

/**
 * A status code the entry documents, already in Chinese, or undefined to show
 * the provider's own message. Only the endpoint knows what its codes mean.
 */
export function catalogErrorText(
  provider: ProviderRef,
  status: number,
  body: string,
  model: string
): string | undefined {
  return catalogEntry(provider)?.errorText?.(status, body, model)
}

/**
 * The snapshot first, then whatever the live list adds: a known id keeps the
 * quirks the snapshot records for it, a new one only needs to appear.
 */
export function mergeModelLists(
  snapshot: readonly ModelInfo[],
  live: readonly ModelInfo[]
): ModelInfo[] {
  const seen = new Set(snapshot.map((model) => model.id))
  const merged = [...snapshot]
  for (const model of live) {
    if (!model.id || seen.has(model.id)) continue
    seen.add(model.id)
    merged.push(model)
  }
  return merged
}

export interface CatalogQuirks {
  /** The model rejects `temperature`; leave it out rather than get a 400. */
  omitTemperature?: boolean
  /** Largest output the endpoint takes, when we would otherwise ask for more. */
  maxOutput?: number
  /** Hand the round's reasoning back on assistant tool calls. */
  echoReasoning?: boolean
}

/** Request-shape differences the catalog knows about, keyed by model. */
export function catalogQuirks(provider: ProviderRef, model: string): CatalogQuirks {
  const known = catalogModel(catalogEntry(provider), model)
  if (!known) return {}
  return {
    ...(known.noTemperature ? { omitTemperature: true } : {}),
    ...(known.maxOutput > 0 ? { maxOutput: known.maxOutput } : {}),
    ...(known.reasoningEcho ? { echoReasoning: true } : {})
  }
}

export interface CatalogGroupView {
  id: CatalogGroup
  label: string
  providers: CatalogProvider[]
}

/**
 * The catalog as the picker shows it: groups in fixed order, entries filtered by
 * a search over name, id and address, empty groups left out.
 */
export function catalogGroups(query = ''): CatalogGroupView[] {
  const needle = query.trim().toLowerCase()
  const match = (entry: CatalogProvider) =>
    !needle ||
    entry.name.toLowerCase().includes(needle) ||
    entry.id.includes(needle) ||
    entry.baseURL.toLowerCase().includes(needle)
  return CATALOG_GROUPS.map((group) => ({
    ...group,
    providers: PROVIDER_CATALOG.filter((entry) => entry.group === group.id && match(entry))
  })).filter((group) => group.providers.length > 0)
}
