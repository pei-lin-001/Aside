import { isLocalEndpoint } from '../../../shared/providerConfig.ts'
import type { KeyStatus, Provider, ProviderKind, ThinkingFormat } from '../../../shared/types'

/**
 * Pure helpers behind the provider and preset pages: how a provider is
 * summarised on its folded row, and the templates "add provider" starts from.
 * No React, so the tests load it directly.
 */

export const KIND_LABELS: Record<ProviderKind, string> = {
  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic',
  ollama: 'Ollama'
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
  anthropic: 'https://api.anthropic.com/v1',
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
  thinking?: Provider['thinking']
}

/** Only a prefill: every field stays editable once the provider exists. */
export const PROVIDER_TEMPLATES: ProviderTemplate[] = [
  { id: 'openai', label: 'OpenAI', hint: 'api.openai.com', name: 'OpenAI', kind: 'openai', baseURL: 'https://api.openai.com/v1' },
  { id: 'anthropic', label: 'Anthropic', hint: 'api.anthropic.com', name: 'Anthropic', kind: 'anthropic', baseURL: 'https://api.anthropic.com/v1' },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    hint: 'api.deepseek.com，思考格式 DeepSeek',
    name: 'DeepSeek',
    kind: 'openai',
    baseURL: 'https://api.deepseek.com',
    thinking: { format: 'deepseek' }
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    hint: 'openrouter.ai，思考格式 OpenRouter',
    name: 'OpenRouter',
    kind: 'openai',
    baseURL: 'https://openrouter.ai/api/v1',
    thinking: { format: 'openrouter' }
  },
  { id: 'ollama', label: 'Ollama 本地', hint: 'localhost:11434，不需要 Key', name: 'Ollama (本机)', kind: 'ollama', baseURL: 'http://localhost:11434' },
  { id: 'ollama-cloud', label: 'Ollama Cloud', hint: 'ollama.com', name: 'Ollama Cloud', kind: 'ollama', baseURL: 'https://ollama.com' },
  { id: 'custom', label: '自定义', hint: '任意 OpenAI 兼容地址', name: '自定义', kind: 'openai', baseURL: 'https://api.example.com/v1' }
]

export function providerFromTemplate(template: ProviderTemplate, id: string): Provider {
  return {
    id,
    name: template.name,
    kind: template.kind,
    baseURL: template.baseURL,
    ...(template.thinking ? { thinking: { ...template.thinking } } : {})
  }
}

/** `api.openai.com`, or the raw text when it is not yet a URL. */
export function hostOf(baseURL: string): string {
  try {
    return new URL(baseURL.trim()).host || baseURL
  } catch {
    return baseURL.trim() || '未填地址'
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
  missing: '未保存'
}

/** A local Ollama daemon takes no key; everything else cannot be reached without one. */
export function needsKey(provider: Pick<Provider, 'kind' | 'baseURL'>): boolean {
  return !(provider.kind === 'ollama' && isLocalEndpoint(provider.baseURL))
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
