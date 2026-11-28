import type { ModelMeta, Provider } from '../shared/types'
import { requestKind, requestThinkingFormat } from '../shared/providerConfig.ts'
import {
  catalogEntry,
  catalogModelMeta,
  catalogModelMetaById
} from '../shared/providerCatalog.ts'

/**
 * What can be said about a model's capabilities before any request.
 *
 * Order: the catalog entry the provider came from, the reader's declaration, an
 * exact model id in the catalog, a probe, and otherwise no control. The last two
 * are asynchronous — `models.ts` runs the OpenAI-compatible probe or Ollama's
 * `/api/show` — so the decision itself is pure and testable without Electron.
 */
export type ModelCapabilityPlan =
  | { source: 'answer'; meta: ModelMeta | null }
  | { source: 'openai-probe' }
  | { source: 'ollama-show' }

export function modelCapabilityPlan(provider: Provider, model: string): ModelCapabilityPlan {
  // The built-in catalog is the endpoint's own answer for a model it ships: no
  // request, no key, no wait.
  const known = catalogModelMeta(provider, model)
  if (known) return { source: 'answer', meta: known }

  const declared = provider.thinking?.levels
  const kind = requestKind(provider, model)
  const format = requestThinkingFormat(provider, model)

  // The Anthropic path takes no level from this app, and a model the catalog
  // routes there must not be probed on an endpoint it does not answer on.
  if (kind === 'anthropic') return { source: 'answer', meta: null }

  // This dialect never puts a level on the wire, so offering one would be a lie.
  // Ollama still asks /api/show: the same response carries vision and the window.
  if (format === 'none' && kind !== 'ollama') return { source: 'answer', meta: null }

  // The reader's own answer always wins, whatever the protocol.
  if (kind !== 'ollama' && declared?.length)
    return { source: 'answer', meta: { values: declared } }

  // A custom endpoint may relay a model the catalog already carries (a
  // gateway's copy of `gpt-*` or `gemini-*`, say). Its levels, window and
  // modalities are a free answer: nothing is sent, and nothing enters the
  // capability cache. The vendor's dialect is not borrowed — this provider
  // keeps its own.
  if (
    !catalogEntry(provider) &&
    (kind === 'openai' || kind === 'openai-responses' || kind === 'google')
  ) {
    const borrowed = catalogModelMetaById(model, kind)
    if (borrowed) return { source: 'answer', meta: borrowed }
  }

  if (kind === 'openai') {
    // The probe speaks `reasoning_effort`. In another dialect the server would
    // reject a field every real turn sends differently, and that rejection is
    // cached as "unsupported" — so those dialects are simply not probed.
    if (format !== 'reasoning_effort' && format !== 'deepseek')
      return { source: 'answer', meta: null }
    return { source: 'openai-probe' }
  }

  // Responses and Gemini publish nothing worth probing: the catalog's model
  // data, or what the reader declared, is the whole answer.
  if (kind === 'openai-responses' || kind === 'google')
    return { source: 'answer', meta: null }

  if (kind === 'ollama') return { source: 'ollama-show' }
  return { source: 'answer', meta: null }
}
