import { app } from 'electron'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { CloudAccount, ModelInfo, ModelMeta, Provider } from '../shared/types'
import {
  joinProviderURL,
  normalizeProvider,
  providerAuthHeaders,
  requestKind,
  requestThinkingFormat
} from '../shared/providerConfig'
import {
  catalogEntry,
  catalogModelMeta,
  catalogModels,
  mergeModelLists
} from '../shared/providerCatalog'
import {
  JSONModelCapabilityStorage,
  ModelCapabilityCache
} from './modelCapabilityCache'
import { keyForProvider } from './store'
import {
  CapabilityProbeInconclusiveError,
  modelCapabilityCacheKey,
  probeReasoningEffort
} from './openaiCapability'

/**
 * Asks a model what it accepts: thinking levels, the context window it was
 * built with and, for Ollama, whether it takes images. Ollama publishes this
 * metadata through `/api/show`; OpenAI-compatible servers are probed through a
 * deliberately invalid `reasoning_effort`. Ambiguous outcomes throw so callers
 * can retry instead of caching a "nope" the server never actually confirmed.
 */
let capabilityProbes: ModelCapabilityCache | null = null

function reportCacheError(error: unknown) {
  console.warn(
    `模型能力缓存不可用：${error instanceof Error ? error.message : String(error)}`
  )
}

/** app.setName() has run before IPC can reach this lazy path. */
function modelCapabilities(): ModelCapabilityCache {
  if (!capabilityProbes) {
    const storage = new JSONModelCapabilityStorage(
      join(app.getPath('userData'), 'model-capabilities.json'),
      reportCacheError
    )
    capabilityProbes = new ModelCapabilityCache(storage, reportCacheError)
  }
  return capabilityProbes
}

/** Forgets every probe result: the file on disk and the instance holding it. */
export async function clearCapabilityCache(): Promise<void> {
  capabilityProbes = null
  await rm(join(app.getPath('userData'), 'model-capabilities.json'), { force: true })
}

export async function modelMeta(
  provider: Provider,
  model: string,
  refresh = false
): Promise<ModelMeta | null> {
  if (typeof model !== 'string' || !model.trim()) return null
  provider = normalizeProvider(provider)
  // The built-in catalog is the endpoint's own answer for a model it ships: the
  // window and the accepted levels come back with no request, no key and no
  // wait, before the first send rather than after it.
  const known = catalogModelMeta(provider, model)
  if (known) return known
  // A declared list is the answer: no request, no guessing, no dependence on
  // a server that may be down or may phrase its error differently.
  const declared = provider.thinking?.levels
  const kind = requestKind(provider, model)
  const format = requestThinkingFormat(provider, model)

  // The Anthropic path takes no level from this app, and a model the catalog
  // routes there must not be probed on an endpoint it does not answer on.
  if (kind === 'anthropic') return null

  // This dialect never puts a level on the wire, so offering one would be a lie.
  // Ollama still asks /api/show: the same response carries vision and the window.
  if (format === 'none' && kind !== 'ollama') return null

  // OpenAI's API publishes no capability document at all. Ask the server to
  // reject a bogus level and read back the list it prints. An accepted probe
  // is inconclusive, so model-family guesses are deliberately avoided.
  if (kind === 'openai') {
    if (declared?.length) return { values: declared }
    // The probe speaks `reasoning_effort`. In another dialect the server would
    // reject a field every real turn sends differently, and that rejection is
    // cached as "unsupported" — so those dialects are simply not probed.
    if (format !== 'reasoning_effort' && format !== 'deepseek') return null
    const key = (await keyForProvider(provider)).trim()
    const cacheKey = modelCapabilityCacheKey(provider, model, key)
    const endpoint = joinProviderURL(provider.baseURL, 'chat/completions')
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    Object.assign(headers, providerAuthHeaders(provider, key))
    const probed = await modelCapabilities().resolve(
      cacheKey,
      () =>
        probeReasoningEffort({
          endpoint,
          headers,
          providerName: provider.name,
          model
        }),
      { refresh: refresh === true }
    )
    // Both custom relays and api.openai.com must explicitly reject the probe
    // with usable values. A model-name guess would mask an inconclusive probe.
    return probed
  }

  // Responses and Gemini publish nothing worth probing: the catalog's model
  // data, or what the reader declared, is the whole answer.
  if (kind === 'openai-responses' || kind === 'google')
    return declared?.length ? { values: declared } : null

  if (kind !== 'ollama') return null

  const key = (await keyForProvider(provider)).trim()
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  Object.assign(headers, providerAuthHeaders(provider, key))
  return modelCapabilities().resolve(
    modelCapabilityCacheKey(provider, model, key),
    async () => {
      const res = await fetch(joinProviderURL(provider.baseURL, 'api/show'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ model }),
        signal: AbortSignal.timeout(12000)
      })
      if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 200)}`)

      const json = (await res.json()) as {
        thinking?: { values?: unknown[]; default?: unknown }
        model_info?: Record<string, unknown>
        capabilities?: unknown
      }

      const meta: ModelMeta = {}

      // The window is published as `<architecture>.context_length`; the prefix
      // differs per model (llama, qwen2, gemma3...), so match on the suffix.
      for (const [field, value] of Object.entries(json.model_info ?? {}))
        if (field.endsWith('.context_length') && typeof value === 'number' && value > 0) {
          meta.contextLength = value
          break
        }

      // `/api/show` lists what the model was built with; "vision" is the one
      // modality this app sends. A list without it is an explicit "no images".
      if (Array.isArray(json.capabilities))
        meta.vision = json.capabilities.map(String).includes('vision')

      const raw = json.thinking?.values
      if (!Array.isArray(raw)) {
        // Declared levels stand on their own; the window and vision are a bonus.
        if (declared?.length) return { ...meta, values: declared }
        if (meta.contextLength || meta.vision !== undefined) return meta
        throw new CapabilityProbeInconclusiveError(
          `无法确认 ${provider.name} 的模型「${model}」是否支持思考：响应未声明 thinking.values。`
        )
      }
      const published = raw.map((value) => String(value))
      const values = declared?.length ? declared : published
      // `values: [false]` is Ollama's explicit "this model cannot think".
      if (!declared?.length && values.length === 1 && values[0] === 'false')
        return { ...meta, values: [] }
      if (values.length > 0) {
        meta.values = values
        if (json.thinking?.default) meta.default = String(json.thinking.default)
        return meta
      }

      if (meta.contextLength || meta.vision !== undefined) return meta
      throw new CapabilityProbeInconclusiveError(
        `无法确认 ${provider.name} 的模型「${model}」是否支持思考：thinking.values 为空。`
      )
    },
    { refresh: refresh === true }
  )
}

/**
 * A catalog entry's live list, read by the entry itself. Never throws: the
 * snapshot is already on screen, so an unreachable endpoint changes nothing.
 */
async function fetchModels(
  baseURL: string,
  read: (payload: unknown) => ModelInfo[]
): Promise<ModelInfo[]> {
  try {
    const res = await fetch(joinProviderURL(baseURL, 'models'), {
      // Shorter than the other list calls: the snapshot already fills the
      // picker, so a slow network is not worth waiting on.
      signal: AbortSignal.timeout(4000)
    })
    if (!res.ok) return []
    return read(await res.json())
  } catch {
    return []
  }
}

/** Every provider exposes a model list: Ollama /api/tags, the others /v1/models. */
export async function modelCatalog(provider: Provider): Promise<ModelInfo[]> {
  provider = normalizeProvider(provider)
  // A catalog provider ships its list, so there is nothing to fetch and no key
  // needed to see it. Ollama publishes its own list, and a custom provider has
  // only the server to ask.
  const known = catalogModels(provider)
  if (known) {
    // A snapshot ages. An entry that publishes its list gets it merged in, and
    // any failure — offline, slow, malformed — leaves the snapshot standing.
    const live = catalogEntry(provider)?.liveModels
    return live ? mergeModelLists(known, await fetchModels(provider.baseURL, live)) : known
  }
  const anthropic = provider.kind === 'anthropic'
  const key = (await keyForProvider(provider)).trim()
  const headers: Record<string, string> = { ...providerAuthHeaders(provider, key) }
  if (anthropic) headers['anthropic-version'] = '2023-06-01'

  const url =
    provider.kind === 'ollama'
      ? joinProviderURL(provider.baseURL, 'api/tags')
      : joinProviderURL(provider.baseURL, 'models')

  const res = await fetch(url, { headers, signal: AbortSignal.timeout(12000) })
  if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 200)}`)

  const json = (await res.json()) as any
  if (provider.kind === 'ollama') {
    return (json.models ?? []).map((model: any) => ({
      id: String(model.name ?? model.model),

    }))
  }
  // Gemini lists `models/<id>` with a display name beside it.
  if (provider.kind === 'google')
    return (json.models ?? []).map((model: any) => ({
      id: String(model.name ?? '').replace(/^models\//, ''),
      ...(model.displayName ? { name: String(model.displayName) } : {})
    }))
  return (json.data ?? []).map((model: any) => ({ id: String(model.id) }))
}

/**
 * Balance and 24h usage, which only Ollama Cloud serves. Returns null for other
 * kinds instead of pretending. Rate limit is 10/min per user, so callers cache.
 */
export async function cloudAccount(provider: Provider): Promise<CloudAccount | null> {
  provider = normalizeProvider(provider)
  if (provider.kind !== 'ollama') return null
  const key = (await keyForProvider(provider)).trim()
  const headers = providerAuthHeaders(provider, key)
  if (!headers.authorization) return null

  const [balanceRes, usageRes] = await Promise.all([
    fetch(joinProviderURL(provider.baseURL, 'api/balance'), {
      headers,
      signal: AbortSignal.timeout(12000)
    }),
    fetch(joinProviderURL(provider.baseURL, 'api/usage?range=24h'), {
      headers,
      signal: AbortSignal.timeout(12000)
    })
  ])
  if (!balanceRes.ok) throw new Error(`${balanceRes.status}: ${(await balanceRes.text()).slice(0, 200)}`)

  const balance = (await balanceRes.json()) as any
  const account: CloudAccount = {
    purchasedUsd: balance.purchased?.balance_usd,
    includedUsd: balance.included?.balance_usd,
    allowanceUsd: balance.included?.allowance_usd,
    sessionPercent: balance.included?.session?.remaining_percent,
    weeklyPercent: balance.included?.weekly?.remaining_percent
  }

  if (usageRes.ok) {
    const usage = (await usageRes.json()) as any
    const totals = usage.totals ?? {}
    account.usage = {
      requests: Number(totals.request_count ?? 0),
      usd: Number(totals.usage_usd ?? 0),
      inputTokens: Number(totals.input_tokens ?? 0),
      outputTokens: Number(totals.output_tokens ?? 0)
    }
  }
  return account
}
