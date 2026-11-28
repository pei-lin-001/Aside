import { createHash } from 'node:crypto'
import type { ModelMeta } from '../shared/types'
import {
  normalizeProviderBaseURL,
  validateProviderKind
} from '../shared/providerConfig.ts'

const LIST_MARKER =
  /(?:(?:supported|allowed|valid|accepted)\s+values(?:\s+are)?|(?:must|should)\s+be(?:\s+one)?\s+of|expected(?:\s+one)?\s+of)/i

const UNSUPPORTED_PARAMETER =
  /(?:reasoning[_ ]effort[\s\S]{0,120}(?:not (?:supported|recognized|allowed|permitted)|unsupported parameter|unknown parameter|extra (?:field|input)|must be omitted)|(?:unknown|unrecognized|unsupported|unexpected) (?:parameter|field|argument)[\s\S]{0,80}reasoning[_ ]effort|(?:does not|doesn't) support[\s\S]{0,80}reasoning[_ ]effort)/i

const CONNECTOR = /^(?:and|or|the|following)$/i

export class CapabilityProbeInconclusiveError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CapabilityProbeInconclusiveError'
  }
}

export function modelCapabilityCacheKey(
  provider: { id: string; kind: string; baseURL: string },
  model: string,
  key: string
): string {
  const credential = createHash('sha256').update(key).digest('hex')
  const scope = JSON.stringify([
    String(provider.id).trim(),
    validateProviderKind(provider.kind),
    normalizeProviderBaseURL(provider.baseURL),
    String(model),
    credential
  ])
  return createHash('sha256').update(scope).digest('hex')
}

/** Extract the actual levels from the different validation messages relays use. */
export function parseReasoningEffortValues(detail: string): string[] {
  const marker = LIST_MARKER.exec(detail)
  if (!marker) return []

  let tail = detail.slice(marker.index + marker[0].length).replace(/^\s*(?:are\s*)?[:=]?\s*/i, '')
  tail = tail.split(/\r?\n|\.(?:\s|$)/)[0] ?? ''

  const quoted = [...tail.matchAll(/['"`]\s*([^'"`\n]+?)\s*['"`]/g)]
    .map((match) => match[1])
    .filter(Boolean)
  const tokens = quoted.length
    ? quoted
    : tail
        .replace(/\b(?:and|or)\b/gi, ',')
        .split(/[\s,;|/]+/)

  const values: string[] = []
  for (const token of tokens) {
    const value = token
      .replace(/^[\s[({]+|[\s\]),.;:'"`}]+$/g, '')
      .trim()
    if (!value || CONNECTOR.test(value) || value.length > 40) continue
    if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(value)) continue
    if (!values.includes(value)) values.push(value)
  }
  return values
}

/**
 * Returns null only when the server explicitly says it does not support the
 * parameter. An accepted request, an unavailable server (5xx / 429), a timeout,
 * a network failure, or an invalid value without a parseable list is
 * inconclusive: throwing keeps the renderer on its retry path and prevents that
 * ambiguity from clearing a successful cache. Relays hide the real 400 behind a
 * generic 503 often enough that a status line alone cannot mean "no".
 */
export async function probeReasoningEffort(
  request: {
    endpoint: string
    headers: Record<string, string>
    providerName: string
    model: string
    /** Test seam; the production probe uses the default. */
    timeoutMs?: number
  }
): Promise<ModelMeta | null> {
  let res: Response
  try {
    res = await fetch(request.endpoint, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify({
        model: request.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
        stream: false,
        reasoning_effort: '__probe__'
      }),
      signal: AbortSignal.timeout(request.timeoutMs ?? 12000)
    })
  } catch (error) {
    // No answer is not a "no": a timeout or a dropped connection says nothing
    // about what the model accepts.
    throw new CapabilityProbeInconclusiveError(
      `无法确认 ${request.providerName} 的思考档位：${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (res.ok) {
    await res.body?.cancel().catch(() => undefined)
    throw new CapabilityProbeInconclusiveError(
      `无法确认 ${request.providerName} 是否支持 reasoning_effort（HTTP 200）：服务可能忽略了无效探测值。`
    )
  }

  const detail = (await res.text().catch(() => '')).slice(0, 2000)
  // An outage or a rate limit is about the server, not the field: its body is
  // not a validation list, and retrying later may get a real answer.
  if (res.status >= 500 || res.status === 429)
    throw new CapabilityProbeInconclusiveError(
      `无法确认 ${request.providerName} 的思考档位（${res.status}）：${detail || res.statusText}`
    )

  const values = parseReasoningEffortValues(detail)
  if (values.length)
    return {
      values,
      default: values.includes('medium') ? 'medium' : values[0]
    }
  if (UNSUPPORTED_PARAMETER.test(detail)) return null

  throw new Error(
    `无法确定 ${request.providerName} 的思考档位（${res.status}）：${detail || res.statusText}`
  )
}

