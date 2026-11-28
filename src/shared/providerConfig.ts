import type { Provider, ProviderKind, ThinkingFormat } from './types'
import {
  catalogAuthStyle,
  catalogEntryFacts,
  catalogModelOverrides
} from './providerCatalogIndex.ts'

const THINKING_FORMATS: ThinkingFormat[] = [
  'reasoning_effort',
  'think',
  'deepseek',
  'qwen',
  'openrouter',
  'google',
  'none'
]

const KINDS: ProviderKind[] = ['openai', 'openai-responses', 'anthropic', 'google', 'ollama']

/** Catalog ids are ours; anything else is a hand-edited value, dropped on read. */
const CATALOG_ID = /^[a-z0-9-]{1,40}$/

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/**
 * A catalog address can carry a part only the reader knows (Azure's resource
 * name). It is not a URL until that part is replaced, so saving is refused.
 */
export const ADDRESS_PLACEHOLDER = /<[^<>]+>/

export function hasAddressPlaceholder(raw: string): boolean {
  return ADDRESS_PLACEHOLDER.test(String(raw ?? ''))
}

export class ProviderConfigError extends Error {}

/** Canonical endpoint forms are also used to bind API keys to one protocol. */
export function normalizeProviderBaseURL(raw: string): string {
  const value = String(raw ?? '').trim()
  if (!value) throw new ProviderConfigError('接口地址不能为空')
  if (hasAddressPlaceholder(value))
    throw new ProviderConfigError('接口地址里的 <…> 要换成你自己的值')

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new ProviderConfigError('接口地址不是有效 URL')
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new ProviderConfigError('接口地址只能使用 http:// 或 https://')
  if (url.username || url.password) throw new ProviderConfigError('接口地址不能包含用户名或密码')
  if (url.search || url.hash) throw new ProviderConfigError('接口地址不能包含查询参数或片段')

  const pathname = url.pathname.replace(/\/+$/, '')
  return `${url.origin}${pathname}`
}

export function isLoopbackBaseURL(raw: string): boolean {
  try {
    const url = new URL(normalizeProviderBaseURL(raw))
    return LOOPBACK_HOSTS.has(url.hostname.toLowerCase())
  } catch {
    return false
  }
}

/**
 * True for an address on this machine or its own network: loopback, and the
 * private IPv4 ranges (10/8, 172.16/12, 192.168/16). Used to tell a GPU the
 * reader owns from a cloud endpoint, where protecting local memory is moot.
 * A hostname that is not a literal IP (a public DNS name) is never local.
 */
export function isLocalEndpoint(raw: string): boolean {
  let host: string
  try {
    host = new URL(normalizeProviderBaseURL(raw)).hostname.toLowerCase()
  } catch {
    return false
  }
  if (LOOPBACK_HOSTS.has(host) || host.endsWith('.localhost')) return true
  const octets = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!octets) return false
  const [a, b, c, d] = octets.slice(1).map(Number)
  if ([a, b, c, d].some((part) => part > 255)) return false
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
}

/**
 * DeepSeek's own API insists that every assistant tool call carries the
 * reasoning that produced it, and a relay mirroring its wire format sits on a
 * subdomain. Used to echo reasoning on hosts, not only on providers labelled
 * `deepseek`, so a provider left on the default thinking format still works.
 */
export function isDeepSeekEndpoint(raw: string): boolean {
  try {
    const host = new URL(normalizeProviderBaseURL(raw)).hostname.toLowerCase()
    return host === 'api.deepseek.com' || host.endsWith('.deepseek.com')
  } catch {
    return false
  }
}

/** Mistral's tool-call id rule applies to its own host, not only its catalog entry. */
export function isMistralEndpoint(raw: string): boolean {
  try {
    const host = new URL(normalizeProviderBaseURL(raw)).hostname.toLowerCase()
    return host === 'api.mistral.ai' || host.endsWith('.mistral.ai')
  } catch {
    return false
  }
}

/**
 * Ollama, Anthropic and Gemini have one dialect each; OpenAI-compatible servers
 * vary, and Responses follows its own field names.
 */
export function defaultThinkingFormat(kind: ProviderKind): ThinkingFormat {
  if (kind === 'ollama') return 'think'
  if (kind === 'anthropic') return 'none'
  if (kind === 'google') return 'google'
  return 'reasoning_effort'
}

export function thinkingFormatOf(provider: Pick<Provider, 'kind' | 'thinking'>): ThinkingFormat {
  // Anthropic's thinking is `{type, budget_tokens}`; this app does not offer it,
  // so a leftover declaration from another kind must not reach the wire or the UI.
  if (provider.kind === 'anthropic') return 'none'
  return provider.thinking?.format ?? defaultThinkingFormat(provider.kind)
}

/**
 * The protocol a request actually speaks. A catalog entry may route one model to
 * a different endpoint than its neighbours behind one address and one key
 * (Command Code sends Claude to `/messages`, everything else to
 * `/chat/completions`). The provider keeps its single `kind`, so the key stays
 * bound to it and the reader is never asked again. A reader who switched the
 * provider's protocol gets no say from the catalog. A model the snapshot predates
 * follows its entry's prefix rule.
 */
export function requestKind(
  provider: Pick<Provider, 'kind' | 'catalogId'>,
  model?: string
): ProviderKind {
  const entry = catalogEntryFacts(provider)
  if (!entry || !model) return provider.kind
  const known = catalogModelOverrides(entry, model)?.kind
  if (known) return known
  return entry.kindByPrefix?.find((rule) => model.startsWith(rule.prefix))?.kind ?? provider.kind
}

/**
 * The dialect a request or a capability actually uses. For a catalog provider the
 * entry wins — pi's per-model compat knows that one model of a provider speaks a
 * different dialect than its neighbour — and a custom provider keeps whatever
 * the reader declared.
 */
export function requestThinkingFormat(
  provider: Pick<Provider, 'kind' | 'catalogId' | 'thinking'>,
  model?: string
): ThinkingFormat {
  // A model the catalog routes to Anthropic gets no level from this app, even
  // when the provider itself is an OpenAI-compatible entry.
  const kind = requestKind(provider, model)
  if (kind === 'anthropic') return 'none'
  const entry = catalogEntryFacts(provider)
  if (!entry) return thinkingFormatOf(provider)
  const known = model ? catalogModelOverrides(entry, model)?.format : undefined
  if (known) return known
  // A model routed to another protocol uses that protocol's thinking shape, not
  // the entry's chat/completions dialect.
  return kind === entry.kind ? entry.format : defaultThinkingFormat(kind)
}

function normalizeThinking(raw: Provider['thinking']): Provider['thinking'] {
  if (raw == null) return undefined
  if (typeof raw !== 'object' || !THINKING_FORMATS.includes(raw.format))
    throw new ProviderConfigError('思考格式无效')
  const levels = Array.isArray(raw.levels)
    ? [...new Set(raw.levels.map((level) => String(level).trim()).filter(Boolean))].slice(0, 32)
    : []
  return levels.length ? { format: raw.format, levels } : { format: raw.format }
}

export function normalizeProvider(provider: Provider): Provider {
  if (!provider || typeof provider !== 'object') throw new ProviderConfigError('供应商配置无效')
  if (typeof provider.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(provider.id))
    throw new ProviderConfigError('供应商 id 只能包含字母、数字、下划线或连字符')
  if (typeof provider.name !== 'string' || !provider.name.trim())
    throw new ProviderConfigError('供应商名不能为空')
  if (!KINDS.includes(provider.kind))
    throw new ProviderConfigError('供应商协议无效')

  const thinking = normalizeThinking(provider.thinking)
  // An unknown id is not an error: a settings file from a newer build (or a
  // renamed entry) keeps its list of providers and simply reads as custom.
  const catalogId =
    typeof provider.catalogId === 'string' && CATALOG_ID.test(provider.catalogId.trim())
      ? provider.catalogId.trim()
      : undefined
  return {
    id: provider.id.trim(),
    name: provider.name.trim(),
    kind: provider.kind,
    baseURL: normalizeProviderBaseURL(provider.baseURL),
    ...(catalogId ? { catalogId } : {}),
    // Off is the absence, so an entry that never offered the switch reads the same.
    ...(provider.zdr === true ? { zdr: true } : {}),
    ...(thinking ? { thinking } : {})
  }
}

export function providerBinding(provider: Pick<Provider, 'kind' | 'baseURL'>): string {
  return `${provider.kind}:${normalizeProviderBaseURL(provider.baseURL)}`
}

export function joinProviderURL(baseURL: string, path: string): string {
  return `${normalizeProviderBaseURL(baseURL)}/${path.replace(/^\/+/, '')}`
}

export function providerAuthHeaders(
  provider: Pick<Provider, 'kind' | 'catalogId'>,
  key: string
): Record<string, string> {
  if (!key) return {}
  // A few Anthropic-dialect endpoints (MiniMax, Vercel AI Gateway) take a bearer
  // token, not `x-api-key`; the catalog is the only place that knows which.
  switch (catalogAuthStyle(provider)) {
    case 'x-api-key':
      return { 'x-api-key': key }
    case 'api-key':
      return { 'api-key': key }
    case 'x-goog-api-key':
      return { 'x-goog-api-key': key }
    default:
      return { authorization: `Bearer ${key}` }
  }
}

export function validateProviderKind(kind: string): ProviderKind {
  if (KINDS.includes(kind as ProviderKind)) return kind as ProviderKind
  throw new ProviderConfigError('供应商协议无效')
}
