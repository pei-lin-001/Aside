import type { ModelInfo } from './types'
import type { CatalogProvider } from './providerCatalogData'

/**
 * Command Code's Provider API — the one a GOAT plan's API access calls — as a
 * catalog entry.
 *
 * Snapshot of https://api.commandcode.ai/provider/v1/models taken 2026-11-28:
 * 105 chat models. The decision model on `/systemone` (typesafe/jev) is
 * left out — it returns probabilities, not text.
 *
 * One address and one key serve two endpoints: `/chat/completions` for OpenAI
 * and open models, `/messages` for Claude (and a few open models that speak
 * Anthropic's shape). A model that only answers on `/messages` therefore
 * carries `kind: 'anthropic'`; everything else speaks the entry's own kind.
 *
 * The live list publishes a context window and the routes a model answers on,
 * but no input modalities, output cap or thinking metadata, so `input`,
 * `maxOutput`, `levels`, `format`, `noTemperature` and `reasoningEcho` are
 * copied from the same model family elsewhere in `providerCatalogData.ts`
 * (Anthropic, OpenRouter, DeepSeek, Moonshot, Z.ai, Qwen, Xiaomi, MiniMax, …).
 * A model whose family the existing catalog does not carry keeps a plain 65536
 * cap, no levels, and is allowed to try images (the server has the last word).
 */
export const COMMAND_CODE_BASE_URL = 'https://api.commandcode.ai/provider/v1'

/** `/models` is public; its answer goes through this shape. */
interface CommandCodeModel {
  id?: unknown
  name?: unknown
  context_length?: unknown
  supported_endpoints?: unknown
}

/** The OpenAI envelope; on `/messages` the same fields appear under `type`. */
interface CommandCodeError {
  code?: unknown
  type?: unknown
  message?: unknown
}

/**
 * The live model list, in the shape the picker wants. Decision models and rows
 * that answer on neither chat endpoint are dropped: this app only sends chat.
 */
export function commandCodeModelList(payload: unknown): ModelInfo[] {
  const rows = (payload as { data?: unknown } | null)?.data
  if (!Array.isArray(rows)) return []
  const out: ModelInfo[] = []
  const seen = new Set<string>()
  for (const row of rows as CommandCodeModel[]) {
    const id = typeof row?.id === 'string' ? row.id.trim() : ''
    if (!id || seen.has(id)) continue
    // typesafe/jev answers on /systemone with probabilities, never text.
    if (/typesafe|jev|systemone/i.test(id)) continue
    const routes = Array.isArray(row.supported_endpoints)
      ? row.supported_endpoints.map(String)
      : []
    if (!routes.includes('/chat/completions') && !routes.includes('/messages')) continue
    seen.add(id)
    const window = Number(row.context_length)
    out.push({
      id,
      ...(typeof row.name === 'string' && row.name.trim() ? { name: row.name.trim() } : {}),
      ...(Number.isFinite(window) && window > 0 ? { contextWindow: window } : {})
    })
  }
  return out
}

/**
 * Statuses Command Code documents, said in the reader's language: what happened
 * and what to do about it. Anything else keeps the provider's own message.
 */
export function commandCodeErrorText(
  status: number,
  body: string,
  model: string
): string | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return undefined
  }
  const error = (parsed as { error?: CommandCodeError } | null)?.error
  if (!error || typeof error !== 'object') return undefined
  const code = typeof error.code === 'string' ? error.code : undefined
  const type = typeof error.type === 'string' ? error.type : undefined
  const reason = typeof error.message === 'string' ? error.message.trim().slice(0, 200) : ''

  if (status === 400 && code === 'unsupported_model')
    return `Command Code 的目录里没有「${model}」。刷新模型列表后重新选择一个。`
  // Wrong endpoint, bad body and malformed JSON share this status; the endpoint
  // names the real reason, so quote it instead of guessing which one it was.
  if (status === 400 && type === 'invalid_request_error')
    return `Command Code 拒绝了这次请求：${reason || '端点与模型不匹配，或请求体不合法'}。确认模型与协议是否对应，或换一个模型。`
  if (status === 403 && code === 'upgrade_required')
    return 'Go 套餐的额度不用于 Provider API。升级到 GOAT 及以上，或先加购额度。'
  if (status === 422 && code === 'cmd_zdr_no_providers')
    return `「${model}」没有可用的零数据保留上游。关掉「零数据保留」，或换一个模型后再发。`
  return undefined
}

export const COMMAND_CODE_PROVIDER: CatalogProvider = {
  id: 'commandcode',
  name: 'Command Code',
  group: 'gateway',
  kind: 'openai',
  baseURL: COMMAND_CODE_BASE_URL,
  format: 'reasoning_effort',
  /** One endpoint, two protocols: Claude only answers on `/messages`. */
  kindByPrefix: [{ prefix: 'claude-', kind: 'anthropic' }],
  /** The list is public and grows between releases; settings merges it in. */
  liveModels: commandCodeModelList,
  /** `x-cmd-zdr: 1` is offered as a per-provider switch in settings. */
  zdr: true,
  errorText: commandCodeErrorText,
  models: [
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic', noTemperature: true },
    { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic', noTemperature: true },
    { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic' },
    { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic' },
    { id: 'claude-fable-5-1', name: 'Claude Fable 5.1', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic' },
    { id: 'claude-fable-5', name: 'Claude Fable 5', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic' },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic', noTemperature: true },
    { id: 'claude-opus-5', name: 'Claude Opus 5', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic', noTemperature: true },
    { id: 'claude-opus-4-8', name: 'Claude Opus 4.8', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic', noTemperature: true },
    { id: 'claude-opus-4-7', name: 'Claude Opus 4.7', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic', noTemperature: true },
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', context: 1000000, maxOutput: 128000, input: ['text', 'image'], kind: 'anthropic', noTemperature: true },
    { id: 'claude-haiku-4-5-20251001', name: 'Claude Haiku 4.5', context: 200000, maxOutput: 64000, input: ['text', 'image'], kind: 'anthropic' },
    { id: 'gpt-6-astra', name: 'GPT-6 Astra', context: 1050000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', context: 1050000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', context: 1050000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', context: 1050000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', context: 1050000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'gpt-6-sol', name: 'GPT-6 Sol', context: 1050000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'gpt-6-luna', name: 'GPT-6 Luna', context: 1050000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol', context: 1050000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'gpt-5.6-terra', name: 'GPT-5.6 Terra', context: 1050000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', context: 1050000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'gpt-5.5', name: 'GPT-5.5', context: 400000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh'] },
    { id: 'gpt-5.4', name: 'GPT-5.4', context: 400000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh'] },
    { id: 'gpt-5.3-codex', name: 'GPT-5.3 Codex', context: 400000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh'] },
    { id: 'gpt-5.4-mini', name: 'GPT-5.4 Mini', context: 400000, maxOutput: 128000, input: ['text', 'image'], levels: ['low','medium','high','xhigh'] },
    { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro (latest)', context: 1000000, maxOutput: 384000, input: ['text'], levels: ['high','max'], format: 'deepseek', reasoningEcho: true },
    { id: 'deepseek/deepseek-v4-flash', name: 'DeepSeek V4 Flash (latest)', context: 1000000, maxOutput: 384000, input: ['text'], levels: ['low','high','max'], format: 'deepseek', reasoningEcho: true },
    { id: 'deepseek/deepseek-v4-flash-vision-exp', name: 'DeepSeek V4 Flash Vision (exp)', context: 1000000, maxOutput: 384000, input: ['text', 'image'], levels: ['low','high','max'], format: 'deepseek', reasoningEcho: true },
    { id: 'deepseek/deepseek-v4-flash-fast', name: 'DeepSeek V4 Flash Fast', context: 1000000, maxOutput: 384000, input: ['text'], levels: ['low','high','max'], format: 'deepseek', reasoningEcho: true },
    { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash (latest)', context: 1000000, maxOutput: 384000, input: ['text', 'image'], levels: ['low','high','max'], format: 'deepseek', reasoningEcho: true },
    { id: 'deepseek/deepseek-v4.1-flash-fast', name: 'DeepSeek V4.1 Flash Fast (latest)', context: 1000000, maxOutput: 384000, input: ['text', 'image'], levels: ['low','high','max'], format: 'deepseek', reasoningEcho: true },
    { id: 'deepseek/deepseek-v4.1-flash-ultrafast', name: 'DeepSeek V4.1 Flash Ultrafast', context: 1048576, maxOutput: 384000, input: ['text', 'image'], levels: ['low','high','max'], format: 'deepseek', reasoningEcho: true },
    { id: 'moonshotai/Kimi-K3.1-Pro', name: 'Kimi K3.1 Pro', context: 1048576, maxOutput: 1048576, input: ['text', 'image'], levels: ['low','high','max'], format: 'reasoning_effort', reasoningEcho: true },
    { id: 'moonshotai/Kimi-K3', name: 'Kimi K3', context: 1000000, maxOutput: 1048576, input: ['text', 'image'], levels: ['low','high','max'], format: 'reasoning_effort', reasoningEcho: true },
    { id: 'moonshotai/Kimi-K2.7-Code', name: 'Kimi K2.7 Code', context: 256000, maxOutput: 262144, input: ['text', 'image'], levels: ['true','false'], format: 'deepseek' },
    { id: 'moonshotai/Kimi-K2.7-Code-Highspeed', name: 'Kimi K2.7 Code HighSpeed', context: 262000, maxOutput: 262144, input: ['text', 'image'], levels: ['true','false'], format: 'deepseek' },
    { id: 'moonshotai/Kimi-K2.6', name: 'Kimi K2.6', context: 256000, maxOutput: 262144, input: ['text', 'image'], levels: ['true','false'], format: 'deepseek' },
    { id: 'moonshotai/Kimi-K2.5', name: 'Kimi K2.5', context: 256000, maxOutput: 262144, input: ['text', 'image'], levels: ['true','false'], format: 'deepseek' },
    { id: 'z-ai/glm-5.3-flash', name: 'GLM-5.3 Flash', context: 1048576, maxOutput: 131072, input: ['text', 'image'], levels: ['low','high','max'], format: 'deepseek' },
    { id: 'z-ai/glm-5.3-flashx', name: 'GLM-5.3 FlashX', context: 1000000, maxOutput: 131072, input: ['text', 'image'], levels: ['low','high','max'], format: 'deepseek' },
    { id: 'zai-org/GLM-5.3', name: 'GLM-5.3', context: 1000000, maxOutput: 131072, input: ['text'], levels: ['low','high','max'], format: 'deepseek' },
    { id: 'zai-org/GLM-5.2', name: 'GLM-5.2', context: 1000000, maxOutput: 131072, input: ['text'], levels: ['high','max'], format: 'deepseek' },
    { id: 'zai-org/GLM-5.2-Fast', name: 'GLM-5.2 Fast', context: 1000000, maxOutput: 131072, input: ['text'], levels: ['high','max'], format: 'deepseek' },
    { id: 'zai-org/GLM-5.1', name: 'GLM-5.1', context: 200000, maxOutput: 131072, input: ['text'], levels: ['high','max'], format: 'deepseek' },
    { id: 'zai-org/GLM-5', name: 'GLM-5', context: 200000, maxOutput: 131072, input: ['text'], levels: ['true','false'], format: 'deepseek' },
    { id: 'minimax/minimax-m3.1-flash', name: 'MiniMax M3.1 Flash', context: 1000000, maxOutput: 524288, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'MiniMaxAI/MiniMax-M3', name: 'MiniMax M3', context: 1000000, maxOutput: 512000, input: ['text', 'image'], levels: ['low','medium','high','xhigh','max'] },
    { id: 'MiniMaxAI/MiniMax-M2.7', name: 'MiniMax M2.7', context: 200000, maxOutput: 176947, input: ['text'] },
    { id: 'MiniMaxAI/MiniMax-M2.5', name: 'MiniMax M2.5', context: 200000, maxOutput: 176947, input: ['text'] },
    { id: 'ornith/ornith-1.5-122b', name: 'Ornith 1.5 122B', context: 262144, maxOutput: 65536, input: ['text', 'image'] },
    { id: 'xiaomi/mimo-v2.6-pro', name: 'MiMo V2.6 Pro', context: 1048576, maxOutput: 131072, input: ['text', 'image'], levels: ['true','false'], format: 'deepseek', reasoningEcho: true },
    { id: 'xiaomi/mimo-v2.6-pro-ultraspeed', name: 'MiMo V2.6 Pro UltraSpeed', context: 1048576, maxOutput: 131072, input: ['text', 'image'], levels: ['true','false'], format: 'deepseek', reasoningEcho: true },
    { id: 'xiaomi/mimo-v2.6-flash', name: 'MiMo V2.6 Flash', context: 1048576, maxOutput: 131072, input: ['text', 'image'], levels: ['true','false'], format: 'deepseek', reasoningEcho: true },
    { id: 'Qwen/Qwen4-Max', name: 'Qwen 4 Max', context: 1000000, maxOutput: 393216, input: ['text', 'image'], levels: ['low','medium','xhigh'], format: 'qwen' },
    { id: 'Qwen/Qwen3.8-Omni-Flash', name: 'Qwen 3.8 Omni Flash', context: 1000000, maxOutput: 131072, input: ['text', 'image'], levels: ['low','medium','xhigh'], format: 'qwen' },
    { id: 'Qwen/Qwen3.8-Max-Prime', name: 'Qwen 3.8 Max Prime', context: 1000000, maxOutput: 131072, input: ['text', 'image'], levels: ['low','medium','xhigh'], format: 'qwen' },
    { id: 'Qwen/Qwen3.8-Max-0902', name: 'Qwen 3.8 Max 0902', context: 1000000, maxOutput: 131072, input: ['text', 'image'], levels: ['low','medium','xhigh'], format: 'qwen' },
    { id: 'Qwen/Qwen3.8-Max', name: 'Qwen 3.8 Max', context: 1000000, maxOutput: 131072, input: ['text', 'image'], levels: ['low','medium','xhigh'], format: 'qwen' },
    { id: 'Qwen/Qwen3.8-27B', name: 'Qwen 3.8 27B', context: 262144, maxOutput: 131072, input: ['text', 'image'], levels: ['low','medium','xhigh'], format: 'qwen' },
    { id: 'Qwen/Qwen3.8-Flash', name: 'Qwen 3.8 Flash', context: 1000000, maxOutput: 131072, input: ['text', 'image'], levels: ['low','medium','xhigh'], format: 'qwen' },
    { id: 'Qwen/Qwen3.7-Max', name: 'Qwen 3.7 Max', context: 1000000, maxOutput: 131072, input: ['text'], levels: ['true','false'], format: 'qwen' },
    { id: 'Qwen/Qwen3.7-Plus', name: 'Qwen 3.7 Plus', context: 1000000, maxOutput: 65536, input: ['text', 'image'], levels: ['true','false'], format: 'qwen' },
    { id: 'Qwen/Qwen3.7-Flash', name: 'Qwen 3.7 Flash', context: 1000000, maxOutput: 65536, input: ['text', 'image'], levels: ['true','false'], format: 'qwen' },
    { id: 'Qwen/Qwen3.6-Max-Preview', name: 'Qwen 3.6 Max Preview', context: 200000, maxOutput: 65536, input: ['text', 'image'], levels: ['true','false'], format: 'qwen' },
    { id: 'Qwen/Qwen3.6-Plus', name: 'Qwen 3.6 Plus', context: 200000, maxOutput: 65536, input: ['text'], levels: ['true','false'], format: 'qwen' },
    { id: 'meituan/LongCat-2.0', name: 'LongCat 2.0', context: 1048576, maxOutput: 262144, input: ['text'], levels: ['minimal','low','medium','high','xhigh','max'] },
    { id: 'stepfun/Step-5-Preview', name: 'Step 5 Preview', context: 1000000, maxOutput: 64000, input: ['text', 'image'], levels: ['low','medium','high'] },
    { id: 'stepfun/Step-3.7-Flash', name: 'Step 3.7 Flash', context: 256000, maxOutput: 230400, input: ['text', 'image'], levels: ['low','medium','high'] },
    { id: 'stepfun/Step-3.5-Flash', name: 'Step 3.5 Flash', context: 262144, maxOutput: 256000, input: ['text'], levels: ['minimal','low','medium','high','xhigh','max'] },
    { id: 'tencent/hy3-paid', name: 'Tencent Hy3', context: 262144, maxOutput: 128000, input: ['text'], levels: ['low','high'] },
    { id: 'tencent/hy4', name: 'Tencent Hy4', context: 1024000, maxOutput: 65536, input: ['text', 'image'], levels: ['low','high'] },
    { id: 'tencent/hy4-flash', name: 'Tencent Hy4 Flash', context: 1024000, maxOutput: 65536, input: ['text', 'image'], levels: ['minimal','low','medium','high','xhigh','max'] },
    { id: 'tencent/hy4-preview', name: 'Tencent Hy4 Preview', context: 1048576, maxOutput: 64000, input: ['text'], levels: ['low','high'] },
    { id: 'google/gemini-4-carbon', name: 'Gemini 4 Carbon', context: 1000000, maxOutput: 943718, input: ['text', 'image'], levels: ['low','medium','high'] },
    { id: 'google/gemini-4-neon', name: 'Gemini 4 Neon', context: 1000000, maxOutput: 943718, input: ['text', 'image'], levels: ['low','medium','high','xhigh'] },
    { id: 'google/gemini-4-argon', name: 'Gemini 4 Argon', context: 1000000, maxOutput: 943718, input: ['text', 'image'], levels: ['low','medium','high'] },
    { id: 'google/gemini-3.8-flash', name: 'Gemini 3.8 Flash', context: 1000000, maxOutput: 65536, input: ['text', 'image'], levels: ['low','medium','high'] },
    { id: 'google/gemini-3.7-flash', name: 'Gemini 3.7 Flash', context: 1048576, maxOutput: 65536, input: ['text', 'image'], levels: ['low','medium','high'] },
    { id: 'google/gemini-3.6-flash', name: 'Gemini 3.6 Flash', context: 1000000, maxOutput: 65536, input: ['text', 'image'], levels: ['minimal','low','medium','high'] },
    { id: 'google/gemini-3.5-flash', name: 'Gemini 3.5 Flash', context: 1000000, maxOutput: 65536, input: ['text', 'image'], levels: ['minimal','low','medium','high'] },
    { id: 'google/gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', context: 1000000, maxOutput: 65536, input: ['text', 'image'], levels: ['minimal','low','medium','high'] },
    { id: 'google/gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite', context: 1000000, maxOutput: 65536, input: ['text', 'image'], levels: ['minimal','low','medium','high'] },
    { id: 'sakana/fugu-ultra', name: 'Fugu Ultra', context: 1000000, maxOutput: 128000, input: ['text', 'image'], levels: ['high','xhigh','max'] },
    { id: 'nvidia/nemotron-3-ultra-550b-a55b', name: 'Nemotron 3 Ultra', context: 1000000, maxOutput: 16384, input: ['text'], levels: ['medium','high'] },
    { id: 'nvidia/nemotron-3.5-super-vl', name: 'Nemotron 3.5 Super VL', context: 262144, maxOutput: 235929, input: ['text', 'image'], levels: ['minimal','low','medium','high','xhigh','max'] },
    { id: 'thinkingmachines/inkling', name: 'Inkling', context: 256000, maxOutput: 471859, input: ['text', 'image'], levels: ['minimal','low','medium','high','max'] },
    { id: 'thinkingmachines/inkling-small', name: 'Inkling Small', context: 1000000, maxOutput: 262144, input: ['text', 'image'], levels: ['minimal','low','medium','high','max'] },
    { id: 'thinkingmachines/inkling-2-mini', name: 'Inkling 2 Mini', context: 1048576, maxOutput: 262144, input: ['text', 'image'], levels: ['minimal','low','medium','high','max'] },
    { id: 'recursive/flint-v1.0:free', name: 'Flint', context: 262144, maxOutput: 235929, input: ['text'] },
    { id: 'stealth/glyph-cluster:free', name: 'Glyph Cluster', context: 256000, maxOutput: 256000, input: ['text', 'image'] },
    { id: 'inclusionai/ling-3.1-flash', name: 'Ling 3.1 Flash', context: 262144, maxOutput: 262144, input: ['text'], levels: ['minimal','low','medium','high','xhigh','max'] },
    { id: 'inclusionai/ling-3.1-flash-1019', name: 'Ling 3.1 Flash 1019', context: 1000000, maxOutput: 262144, input: ['text'], levels: ['minimal','low','medium','high','xhigh','max'] },
    { id: 'meta/muse-spark-1.1', name: 'Muse Spark 1.1', context: 1048576, maxOutput: 943718, input: ['text', 'image'], levels: ['minimal','low','medium','high','xhigh'] },
    { id: 'meta/muse-spark-1.2', name: 'Muse Spark 1.2', context: 1048576, maxOutput: 943718, input: ['text', 'image'], levels: ['minimal','low','medium','high','xhigh'] },
    { id: 'meta/muse-spark-1.2-contributor', name: 'Muse Spark 1.2 Contributor', context: 1048576, maxOutput: 943718, input: ['text', 'image'], levels: ['minimal','low','medium','high','xhigh'] },
    { id: 'meta/muse-spark-1.3', name: 'Muse Spark 1.3', context: 1048576, maxOutput: 943718, input: ['text', 'image'], levels: ['minimal','low','medium','high','xhigh','max'] },
    { id: 'meta/muse-spark-1.3-contributor', name: 'Muse Spark 1.3 Contributor', context: 1048576, maxOutput: 943718, input: ['text', 'image'], levels: ['minimal','low','medium','high','xhigh','max'] },
    { id: 'meta/muse-spark-open', name: 'Muse Spark Open', context: 1048576, maxOutput: 943718, input: ['text', 'image'], levels: ['low','medium','high','xhigh'] },
    { id: 'meta/muse-wonder-1.0', name: 'Muse Wonder', context: 1048576, maxOutput: 943718, input: ['text', 'image'], levels: ['minimal','low','medium','high','xhigh','max'] },
    { id: 'meta/muse-ember', name: 'Muse Ember', context: 1048576, maxOutput: 943718, input: ['text', 'image'], levels: ['minimal','low','medium','high','xhigh','max'] },
    { id: 'xai/grok-4.5', name: 'Grok 4.5', context: 500000, maxOutput: 450000, input: ['text', 'image'], levels: ['low','medium','high'] },
    { id: 'xai/grok-4.6', name: 'Grok 4.6', context: 500000, maxOutput: 450000, input: ['text', 'image'], levels: ['low','medium','high','xhigh'] },
    { id: 'xai/grok-4.7', name: 'Grok 4.7', context: 500000, maxOutput: 450000, input: ['text', 'image'], levels: ['low','medium','high','xhigh'] },
    { id: 'mistral/mistral-large-4', name: 'Mistral Large 4', context: 524288, maxOutput: 262144, input: ['text', 'image'], levels: ['high'] },
  ]
}
