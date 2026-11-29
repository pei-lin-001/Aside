import type { Provider } from '../../shared/types.ts'
import { streamChat } from '../providers.ts'
import type { PromptMessage } from './prompt.ts'
import type { Translator } from './translate.ts'

/**
 * A translation model call, expressed through the app's existing provider code.
 *
 * The app only speaks streaming protocols, so this collects the stream and
 * resolves with the whole text — one long-lived request, no second client and
 * no second place where keys, protocols or retries are handled.
 *
 * The provider and its key are arguments: this module must stay importable
 * without Electron, so the caller resolves both before the call.
 */
export interface TranslationModel {
  provider: Provider
  model: string
  apiKey: string
  /** `providerId:model`, the id every cache entry is filed under. */
  cacheModel: string
  log?: (line: string) => void
}

export function cacheModelId(providerId: string, model: string): string {
  return `${providerId}:${model}`
}

/**
 * Builds the translator. `maxTokens` is not passed to `streamChat`: the
 * protocol layer decides output limits, and a translation that runs long is
 * worth retrying rather than truncating.
 */
export function createModelTranslator(config: TranslationModel): Translator {
  const { provider, model, apiKey, log = () => undefined } = config
  let sequence = 0
  return async (messages: PromptMessage[], signal?: AbortSignal) => {
    sequence += 1
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    // A single unit that never answers must not hold the pass: the timeout is
    // generous because a long paragraph on a slow model legitimately takes a
    // while, and it is per unit, not per paper.
    const timer = setTimeout(() => controller.abort(), 120_000)
    let text = ''
    try {
      await streamChat(
        {
          requestId: `paper-translate-${process.pid}-${sequence}`,
          provider,
          model,
          temperature: 0.25,
          messages: messages.map((message) => ({ role: message.role, content: message.content }))
        },
        apiKey,
        (channel, delta) => {
          if (channel === 'answer') text += delta
        },
        controller.signal
      )
      if (!text.trim()) throw new Error('翻译模型没有返回内容')
      log(`[translate] model ${model} answered ${text.length} chars`)
      return text
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
}
