import { isLocalEndpoint, isLoopbackBaseURL } from '../../../shared/providerConfig.ts'
import { catalogEntryFacts } from '../../../shared/providerCatalogIndex.ts'
import type { CatalogProvider } from '../../../shared/providerCatalog.ts'
import type { KeyStatus, Provider, ProviderKind, ThinkingFormat } from '../../../shared/types'

/**
 * Pure helpers behind the provider and preset pages: how a provider is
 * summarised on its folded row, and the templates "add provider" starts from.
 * No React, so the tests load it directly.
 */

export const KIND_LABELS: Record<ProviderKind, string> = {
  openai: 'OpenAI 兼容',
  'openai-responses': 'OpenAI Responses',
  anthropic: 'Anthropic',
  google: 'Gemini',
  ollama: 'Ollama'
}

/**
 * Only an OpenAI-compatible relay chooses its thinking dialect. Every other
 * protocol writes thinking its own way, so a declaration there is just the
 * levels.
 */
export function thinkingFormatEditable(kind: ProviderKind): boolean {
  return kind === 'openai'
}

/**
 * A custom OpenAI-compatible provider is the one place levels can be typed by
 * hand: the catalog answers for its own entries, and the other protocols write
 * thinking in a shape this app does not expose.
 */
export function thinkingLevelsEditable(
  provider: Pick<Provider, 'kind' | 'catalogId'> | undefined
): boolean {
  return (
    !!provider &&
    !catalogEntryFacts(provider) &&
    provider.kind !== 'anthropic' &&
    provider.kind !== 'ollama'
  )
}

export const THINKING_FORMAT_LABELS: { value: ThinkingFormat; label: string }[] = [
  { value: 'reasoning_effort', label: '思考强度 (reasoning_effort)' },
  { value: 'qwen', label: 'Qwen' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'none', label: '不支持' }
]

/** Stock address per protocol, used when the reader switches protocol on an untouched address. */
export const STOCK_URLS: Record<ProviderKind, string> = {
  openai: 'https://api.openai.com/v1',
  'openai-responses': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  ollama: 'http://localhost:11434'
}

export interface ProviderTemplate {
  id: string
  label: string
  /** One line under the label in the picker. */
  hint: string
  name: string
  kind: ProviderKind
  baseURL: string
}

/**
 * The escape hatch beside the catalog: today's manual form, for an endpoint no
 * entry lists (a private relay, a local server, an API the catalog has no model
 * list for). Everything stays editable once it exists.
 */
export const CUSTOM_PROVIDER: ProviderTemplate = {
  id: 'custom',
  label: '自定义',
  hint: '任意地址，协议可选',
  name: '自定义',
  kind: 'openai',
  baseURL: 'https://api.example.com/v1'
}

/** A catalog entry as a provider: endpoint, protocol and dialect are pre-filled. */
export function providerFromCatalog(entry: CatalogProvider, id: string): Provider {
  return {
    id,
    name: entry.name,
    kind: entry.kind,
    baseURL: entry.baseURL,
    catalogId: entry.id,
    thinking: { format: entry.format }
  }
}

export function providerFromTemplate(template: ProviderTemplate, id: string): Provider {
  return { id, name: template.name, kind: template.kind, baseURL: template.baseURL }
}

/** `api.openai.com`, or the raw text when it is not yet a URL. */
export function hostOf(baseURL: string): string {
  const value = baseURL.trim()
  if (!value) return '未填地址'
  try {
    return new URL(value).host || value
  } catch {
    // A catalog template (`https://<resource>.openai.azure.com/...`) is not a
    // URL yet, but its host is still the most useful thing to show.
    return value.replace(/^[a-z]+:\/\//i, '').split('/')[0] || value
  }
}

export type KeyState = 'ok' | 'stale' | 'missing'

/**
 * Where the provider's key stands. `stale` is a stored key that cannot be used
 * (the address changed after it was saved), which is a different fix from
 * `missing`: the reader has to paste it again.
 */
export function keyState(status: KeyStatus | undefined): KeyState {
  if (!status?.saved) return 'missing'
  return status.usable ? 'ok' : 'stale'
}

export const KEY_STATE_LABELS: Record<KeyState, string> = {
  ok: '已保存',
  stale: '需重新保存',
  // A key that was never filled is not a failed save: name what is missing.
  missing: '未填 Key'
}

/** A local Ollama daemon takes no key; everything else cannot be reached without one. */
export function needsKey(provider: Pick<Provider, 'kind' | 'baseURL'>): boolean {
  return !(provider.kind === 'ollama' && isLocalEndpoint(provider.baseURL))
}

/**
 * Whether a key is part of this provider's configuration at all: a local daemon
 * (`needsKey`) or a loopback address answers without one, and `keyStatus`
 * already calls a loopback address usable even with no key stored. The provider
 * row hides its state and the composer does not gate on a key there.
 */
export function keyRequired(provider: Pick<Provider, 'kind' | 'baseURL'>): boolean {
  return needsKey(provider) && !isLoopbackBaseURL(provider.baseURL)
}

/**
 * True when a failure to list models or read capabilities is expected because
 * the key is not there yet, so it should read as a hint, not as an error.
 */
export function failureIsMissingKey(
  provider: Pick<Provider, 'kind' | 'baseURL'> | undefined,
  status: KeyStatus | undefined
): boolean {
  return !!provider && needsKey(provider) && keyState(status) !== 'ok'
}
