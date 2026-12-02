/**
 * Turns whatever a failed request, tool or file left behind into one short
 * Chinese line, with the raw text kept for whoever wants it.
 *
 * Everything reaches the renderer as a message string: Electron wraps it,
 * providers wrap their own errors in JSON, undici hides the reason in a
 * `cause`, and a relay may put a 503 in front of the upstream's real 400. This
 * is the one place that unwraps all of that; surfaces call it instead of
 * printing `error.message`.
 *
 * Pure and dependency-free: the main process, the renderer and the tests all
 * read the same rules.
 */

export type ErrorTarget =
  /** Open Settings → 供应商 with this provider's row unfolded. */
  | { kind: 'provider-settings'; providerId: string }
  /** Open Settings; the caller decides the page. */
  | { kind: 'settings' }
  /** Show a file in Finder; used by the export notice. */
  | { kind: 'reveal-file'; path: string }

export interface ErrorAction {
  /** A short label button, e.g. 去设置. */
  label: string
  target: ErrorTarget
}

export interface DescribedError {
  /** Short Chinese: what happened and what to do. */
  text: string
  /** The raw message, when it says more than `text`. */
  detail?: string
  action?: ErrorAction
}

export interface ErrorContext {
  /** The provider the request was talking to, when known. */
  provider?: { id: string; name: string }
  /** The model id the request used, when known. */
  model?: string
  /** What the caller was doing, for the fallback line: 保存设置. */
  what?: string
}

const MAX_PROVIDER = 24
const MAX_MODEL = 32
const MAX_TEXT = 120
const MAX_PATH = 64

const DEFAULT_PROVIDER = '服务'

const IPC_PREFIX = /^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/
const PLAIN_PREFIX =
  /^(?:Uncaught\s+)?(?:Error|TypeError|RangeError|SyntaxError|DOMException|AbortError|TimeoutError):\s*/i
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/

const TIMEOUT = /timeout|timed\s*out|aborted due to timeout/i

const NETWORK_CODES = [
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CLOSED',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID'
]

const FS_TEXT: Record<string, string> = {
  ENOENT: '找不到文件',
  EISDIR: '这应该是文件夹',
  ENOTDIR: '这应该是文件',
  ENOSPC: '磁盘空间不足',
  EMFILE: '打开的文件太多',
  EROFS: '文件是只读的'
}

/**
 * A permission failure needs the direction: an unwritable export folder and an
 * unreadable source file are different fixes, and `what` is the only place the
 * caller says which way the file was going. A direction nobody gave is not
 * guessed, and `open` in the message does not give one either — exports open
 * their target too.
 */
const WRITE_WORD = /导出|保存|写入|另存|覆盖|新建|存入|删除|移除|清空|恢复|重命名|设置/
const READ_WORD = /读取|打开|显示|列表|搜索|选择|导入|添加/
/** Not in FS_TEXT: their line depends on the direction `what` names. */
const PERM_CODES = ['EACCES', 'EPERM']

const QUOTA = /insufficient[_ ]quota|quota|billing|balance|credit|payment|out of funds|余额|额度/i
/** Envelope codes/type names any gateway may use for the same two meanings. */
const MODEL_CODE = /^(?:model_not_found|unsupported_model)$/i
const QUOTA_CODE = /insufficient_quota|upgrade_required|payment_required|^billing_/i
const CONTEXT_LENGTH =
  /context[_ ]length|context window|maximum context|too many tokens|prompt is too long|reduce the length|token limit|max_tokens[^\n]*exceed/i
const CONTENT_POLICY =
  /content[_ ]policy|content filter|safety|moderation|responsible ai|blocked by|harmful|refus(?:ed|es) (?:this|the) (?:request|content)|风险内容|内容安全/i
const MODEL_MISSING =
  /(?:model|deployment)[^\n]{0,40}(?:not found|not exist|does not exist|unknown|unsupported|invalid)|no such model|unknown model|model_not_found/i

const RATE = /rate[_ ]limit|too many requests|slow down/i
const UNAVAILABLE = /overloaded|over capacity|temporarily unavailable|service unavailable|bad gateway|internal server error/i

const NETWORK_TEXT = /fetch failed|failed to fetch|network ?error|net::err|getaddrinfo|socket hang up|other side closed/i

const STOPWORDS = new Set([
  'not',
  'does',
  'doesn',
  'did',
  'was',
  'were',
  'is',
  'are',
  'the',
  'this',
  'that',
  'you',
  'your',
  'provided',
  'specified',
  'requested',
  'deployment',
  'model'
])

/** Count in code points, so an emoji or a surrogate pair never splits. */
function clip(text: string, max: number): string {
  const chars = [...text.trim()]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('')
}

function rawMessage(input: unknown): string {
  if (typeof input === 'string') return input
  if (input instanceof Error) return input.message
  if (input && typeof input === 'object') {
    const message = (input as { message?: unknown }).message
    if (typeof message === 'string') return message
    try {
      return JSON.stringify(input)
    } catch {
      return String(input)
    }
  }
  return String(input)
}

/** Electron's invoke wrapper and `Error:` prefixes, in one place. */
function clean(raw: string): string {
  let text = raw.trim()
  for (let depth = 0; depth < 3 && IPC_PREFIX.test(text); depth++)
    text = text.replace(IPC_PREFIX, '').trim()
  return text.replace(PLAIN_PREFIX, '').trim()
}

function codeOf(input: unknown): string | undefined {
  let current: unknown = input
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const value = current as { code?: unknown; errno?: unknown; cause?: unknown }
    if (typeof value.code === 'string' && value.code) return value.code
    if (typeof value.errno === 'string' && value.errno) return value.errno
    current = value.cause
  }
  return undefined
}

function isPermission(code: string | undefined): boolean {
  return code !== undefined && PERM_CODES.includes(code)
}

function permissionText(context: ErrorContext): string {
  const what = context.what?.trim()
  // A caller that named nothing keeps the reading line it always had; only a
  // name that says neither way is left open.
  if (!what) return '没有权限读取'
  if (WRITE_WORD.test(what)) return '没有权限写入'
  if (READ_WORD.test(what)) return '没有权限读取'
  return '没有权限访问'
}

/**
 * Node's fs errors put the failing path in the message after the syscall, in
 * single quotes: `EACCES: permission denied, open '/x'`, `mkdir '/x'`,
 * `rename '/a' -> '/b'`. Requiring the syscall keeps Electron's own quoted
 * channel name (`remote method 'writing:export'`) out of the line.
 */
const FS_PATH =
  /(?:^|,\s)(?:open|write|read|mkdir|scandir|readdir|opendir|rename|copyfile|unlink|rmdir|rm|stat|lstat|access|chmod|chown|utimes|truncate|link|symlink|realpath)\s+'([^']+)'/

/** The failed file's own `path` field; Electron's IPC drops it, so the message is next. */
function pathOf(input: unknown, text: string): string | undefined {
  let current: unknown = input
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const value = current as { path?: unknown; cause?: unknown }
    if (typeof value.path === 'string' && value.path.trim()) return value.path.trim()
    current = value.cause
  }
  return FS_PATH.exec(text)?.[1]?.trim() || undefined
}

function codeIn(text: string): string | undefined {
  for (const code of [...NETWORK_CODES, ...Object.keys(FS_TEXT), ...PERM_CODES, 'ETIMEDOUT'])
    if (text.includes(code)) return code
  return undefined
}

function causeDetail(input: unknown): string | undefined {
  if (!(input instanceof Error)) return undefined
  const cause = (input as { cause?: { code?: string; message?: string } }).cause
  const extra = cause?.code ?? cause?.message
  return extra && !input.message.includes(extra) ? `${input.message}（${extra}）` : input.message
}

interface Detected {
  status?: number
  /** A Node/undici/fs code, when the error object carried one. */
  code?: string
  /** The provider envelope's own `code` and `type`/`status`. */
  errorCode?: string
  errorType?: string
  /** The provider's own sentence, when the text carried one. */
  message?: string
  /** A name the text itself put in front of the status: `中转 503: …`. */
  provider?: string
  model?: string
}

/** The first JSON object in the text: OpenAI, Anthropic, Gemini and Ollama shapes. */
function jsonOf(text: string): unknown {
  const start = text.indexOf('{')
  if (start < 0) return undefined
  const tail = text.slice(start)
  const end = tail.lastIndexOf('}')
  const candidates = end > 0 ? [tail, tail.slice(0, end + 1)] : [tail]
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      // Not the whole body: maybe a sentence follows it.
    }
  }
  return undefined
}

function envelopeOf(json: unknown): {
  message?: string
  status?: number
  code?: string
  type?: string
} {
  if (!json || typeof json !== 'object') return {}
  const root = json as Record<string, unknown>
  const error = root.error
  const inner = error && typeof error === 'object' ? (error as Record<string, unknown>) : undefined
  const nested = inner?.error
  const message =
    (typeof inner?.message === 'string' && inner.message) ||
    (nested && typeof nested === 'object' && typeof (nested as Record<string, unknown>).message === 'string'
      ? String((nested as Record<string, unknown>).message)
      : undefined) ||
    (typeof root.message === 'string' && root.message) ||
    (typeof error === 'string' && error) ||
    undefined
  const numeric = [inner?.code, root.code, inner?.status_code, root.status_code].find(
    (value) => typeof value === 'number'
  )
  const code = [inner?.code, root.code].find(
    (value) => typeof value === 'string' && value
  )
  const type = [inner?.type, inner?.status, root.type, root.status].find(
    (value) => typeof value === 'string' && value
  )
  return {
    ...(message && message.trim() ? { message: message.trim() } : {}),
    ...(typeof numeric === 'number' ? { status: numeric } : {}),
    ...(typeof code === 'string' ? { code } : {}),
    ...(typeof type === 'string' ? { type } : {})
  }
}

function statusOf(text: string, envelope?: number): number | undefined {
  if (envelope !== undefined && envelope >= 400 && envelope <= 599) return envelope
  const explicit = text.match(/(?:^|[\s（(])([45]\d{2})(?=[\s:：)）]|$)/)
  if (explicit) return Number(explicit[1])
  const code = text.match(/["']code["']\s*:\s*([45]\d{2})/)
  return code ? Number(code[1]) : undefined
}

function providerOf(text: string, status?: number): string | undefined {
  if (status === undefined) return undefined
  const match = text.match(/^(.{1,48}?)\s+(?:HTTP\s*)?\d{3}\s*[:：]/)
  const name = match?.[1]?.trim()
  if (!name || name.length > 28) return undefined
  // A sentence that happens to end before the status is not a provider name.
  if (/无法|失败|错误|超时|请求|响应|读取|保存|没有|不存在|拒绝|不能/.test(name)) return undefined
  return name
}

function modelOf(text: string): string | undefined {
  const quoted = text.match(/(?:model|deployment)\s+['"`]([^'"`\n]{1,64})['"`]/i)
  if (quoted?.[1]) return quoted[1].trim()
  const bare = text.match(/(?:model|deployment)\s+([A-Za-z0-9][\w.:/-]{2,63})/i)
  const name = bare?.[1]?.trim()
  return name && !STOPWORDS.has(name.toLowerCase()) ? name : undefined
}

function detect(input: unknown, text: string): Detected {
  const json = jsonOf(text)
  const shape = envelopeOf(json)
  const status = statusOf(text, shape.status)
  return {
    status,
    code: codeOf(input) ?? codeIn(text),
    errorCode: shape.code,
    errorType: shape.type,
    message: shape.message,
    provider: providerOf(text, status),
    model: modelOf(text)
  }
}

function providerName(context: ErrorContext, detected: Detected): string {
  const name = context.provider?.name?.trim() || detected.provider
  return clip(name || DEFAULT_PROVIDER, MAX_PROVIDER)
}

function modelName(context: ErrorContext, detected: Detected): string {
  return clip(context.model?.trim() || detected.model || '', MAX_MODEL)
}

function settingsAction(context: ErrorContext): ErrorAction {
  return {
    label: '去设置',
    target: context.provider?.id
      ? { kind: 'provider-settings', providerId: context.provider.id }
      : { kind: 'settings' }
  }
}

function fallbackText(context: ErrorContext): string {
  const what = context.what?.trim()
  if (!what) return '操作失败，稍后再试'
  // A Latin ending keeps a space before 失败, as the UI does elsewhere.
  return `${what}${/[A-Za-z0-9]$/.test(what) ? ' ' : ''}失败，稍后再试`
}

/** A 5xx line names its status: without it an outage and a dropped stream read alike. */
function unavailableText(name: string, status?: number): string {
  return status !== undefined && status >= 500
    ? `${name} ${status} 暂时不可用，稍后再试`
    : `${name} 暂时不可用，稍后再试`
}

function withDetail(described: DescribedError, detail: string | undefined): DescribedError {
  const raw = detail?.trim()
  return raw && raw !== described.text ? { ...described, detail: raw } : described
}

export function describeError(input: unknown, context: ErrorContext = {}): DescribedError {
  const raw = input == null ? '' : rawMessage(input)
  const text = clean(raw)
  if (!text) return { text: fallbackText(context) }
  const detected = detect(input, text)
  const name = providerName(context, detected)
  const model = modelName(context, detected)
  // The provider's own sentence is the useful detail; the full raw text only
  // when the envelope did not carry one. undici keeps the reason in `cause`.
  const detail = detected.message ?? causeDetail(input) ?? text

  // A connection that never left the machine is a network fact, whatever code
  // its cause carries: a sandboxed `fetch failed` reports EPERM/EACCES, and
  // reading that as a file permission sends the reader to fix the wrong thing.
  const connectFailure =
    NETWORK_TEXT.test(text) ||
    (detected.code !== undefined && NETWORK_CODES.includes(detected.code))
  if (connectFailure) {
    if (TIMEOUT.test(text) || /^ETIMEDOUT$/.test(detected.code ?? ''))
      return withDetail({ text: `${name} 响应超时` }, detail)
    return withDetail({ text: `连不上 ${name}，检查网络或地址` }, detail)
  }

  // fs next: an ENOENT with an HTTP-looking path is still a file error.
  if (detected.code && FS_TEXT[detected.code])
    return withDetail({ text: FS_TEXT[detected.code] }, text)
  // Permission errors are the one fs family whose line depends on direction.
  if (isPermission(detected.code)) {
    const label = permissionText(context)
    const path = pathOf(input, raw)
    return withDetail({ text: path ? `${label}：${clip(path, MAX_PATH)}` : label }, text)
  }

  if (TIMEOUT.test(text) || /^ETIMEDOUT$/.test(detected.code ?? ''))
    return withDetail({ text: `${name} 响应超时` }, detail)

  // Advice the status alone cannot give: the message names the real problem.
  if (CONTEXT_LENGTH.test(text))
    return withDetail(
      {
        text: model
          ? `上下文超出 ${model} 的上限，调小上限或换模型`
          : '上下文超出上限，调小上限或换模型'
      },
      detail
    )
  if (CONTENT_POLICY.test(text))
    return withDetail({ text: `${name} 拒绝了这条内容` }, detail)
  // Envelope codes name the meaning even when the provider's sentence does not.
  if (MODEL_CODE.test(detected.errorCode ?? ''))
    return withDetail(
      { text: model ? `${name} 没有模型 ${model}` : `${name} 没有这个模型` },
      detail
    )
  if (
    QUOTA.test(text) ||
    detected.status === 402 ||
    QUOTA_CODE.test(detected.errorCode ?? '') ||
    QUOTA_CODE.test(detected.errorType ?? '')
  )
    return withDetail({ text: `${name} 额度不足` }, detail)
  // A stream error carries no status: `overloaded_error` mid-answer is still
  // an outage, not a failed request the reader can fix.
  if (UNAVAILABLE.test(text))
    return withDetail({ text: unavailableText(name, detected.status) }, detail)

  const status = detected.status
  if (status === 401 || status === 403)
    return withDetail(
      { text: `${name} 拒绝了 Key`, action: settingsAction(context) },
      detail
    )
  if (status === 404) {
    // A 404 is a model row only when the provider says so; a bare "Not Found"
    // is the address, which is the one thing a path change can fix.
    const saysModel = MODEL_MISSING.test(text) || (!!model && text.includes(model))
    if (saysModel)
      return withDetail(
        { text: model ? `${name} 没有模型 ${model}` : `${name} 没有这个模型` },
        detail
      )
    return withDetail({ text: '地址不对', action: settingsAction(context) }, detail)
  }
  if (status === 413) return withDetail({ text: '请求太大，去掉一些附件' }, detail)
  // A 5xx body that happens to mention a rate limit is still an outage; the
  // text alone only decides when the status says nothing.
  if (status === 429 || (status === undefined && RATE.test(text)))
    return withDetail({ text: `${name} 限流了，稍后再试` }, detail)
  if (status !== undefined && status >= 500)
    return withDetail({ text: unavailableText(name, status) }, detail)
  if (status === 400 || status === 422)
    return withDetail({ text: `${name} 拒绝了请求，检查设置` }, detail)

  if (MODEL_MISSING.test(text))
    return withDetail(
      { text: model ? `${name} 没有模型 ${model}` : `${name} 没有这个模型` },
      detail
    )

  // Our own messages are already written for the reader: keep them, only cut
  // the tail when a tool or provider wrapped a whole document into one line.
  if (CJK.test(text)) {
    const short = clip(text, MAX_TEXT)
    return withDetail({ text: short }, short === text ? undefined : text)
  }

  return withDetail({ text: fallbackText(context) }, detail)
}
