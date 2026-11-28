import type { Provider, ProviderKind, ThinkingFormat } from './types'
import { catalogAuthStyle, catalogEntry, catalogModel } from './providerCatalog.ts'

const THINKING_FORMATS: ThinkingFormat[] = [
  'reasoning_effort',
  'think',
  'deepseek',
  'qwen',
  'openrouter',
  'none'
]

/** Catalog ids are ours; anything else is a hand-edited value, dropped on read. */
const CATALOG_ID = /^[a-z0-9-]{1,40}$/

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

export class ProviderConfigError extends Error {}

/** Canonical endpoint forms are also used to bind API keys to one protocol. */
export function normalizeProviderBaseURL(raw: string): string {
  const value = String(raw ?? '').trim()
  if (!value) throw new ProviderConfigError('接口地址不能为空。')

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new ProviderConfigError('接口地址不是有效 URL。')
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new ProviderConfigError('接口地址只能使用 http:// 或 https://。')
  if (url.username || url.password) throw new ProviderConfigError('接口地址不能包含用户名或密码。')
  if (url.search || url.hash) throw new ProviderConfigError('接口地址不能包含查询参数或片段。')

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

/** Ollama and Anthropic have one dialect each; OpenAI-compatible servers vary. */
export function defaultThinkingFormat(kind: ProviderKind): ThinkingFormat {
  if (kind === 'ollama') return 'think'
  if (kind === 'anthropic') return 'none'
  return 'reasoning_effort'
}

export function thinkingFormatOf(provider: Pick<Provider, 'kind' | 'thinking'>): ThinkingFormat {
  // Anthropic's thinking is `{type, budget_tokens}`; this app does not offer it,
  // so a leftover declaration from another kind must not reach the wire or the UI.
  if (provider.kind === 'anthropic') return 'none'
  return provider.thinking?.format ?? defaultThinkingFormat(provider.kind)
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
  if (provider.kind === 'anthropic') return 'none'
  const entry = catalogEntry(provider)
  if (!entry) return thinkingFormatOf(provider)
  return (model ? catalogModel(entry, model)?.format : undefined) ?? entry.format
}

function normalizeThinking(raw: Provider['thinking']): Provider['thinking'] {
  if (raw == null) return undefined
  if (typeof raw !== 'object' || !THINKING_FORMATS.includes(raw.format))
    throw new ProviderConfigError('思考格式无效。')
  const levels = Array.isArray(raw.levels)
    ? [...new Set(raw.levels.map((level) => String(level).trim()).filter(Boolean))].slice(0, 32)
    : []
  return levels.length ? { format: raw.format, levels } : { format: raw.format }
}

export function normalizeProvider(provider: Provider): Provider {
  if (!provider || typeof provider !== 'object') throw new ProviderConfigError('供应商配置无效。')
  if (typeof provider.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(provider.id))
    throw new ProviderConfigError('供应商 id 只能包含字母、数字、下划线或连字符。')
  if (typeof provider.name !== 'string' || !provider.name.trim())
    throw new ProviderConfigError('供应商名不能为空。')
  if (!['openai', 'anthropic', 'ollama'].includes(provider.kind))
    throw new ProviderConfigError('供应商协议无效。')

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
  if (catalogAuthStyle(provider) === 'x-api-key') return { 'x-api-key': key }
  return { authorization: `Bearer ${key}` }
}

export function validateProviderKind(kind: string): ProviderKind {
  if (kind === 'openai' || kind === 'anthropic' || kind === 'ollama') return kind
  throw new ProviderConfigError('供应商协议无效。')
}
