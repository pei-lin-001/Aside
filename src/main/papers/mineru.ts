/**
 * The MinerU half: an upload, a batch poll and a zip.
 *
 * Nothing here touches Electron, the settings file or a fixed API address:
 * `fetch`, the token, the base URL and the polling clock all arrive as
 * arguments, so the state machine can be tested against a fake server with no
 * network and no key.
 */

import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'

export const MINERU_API = 'https://mineru.net/api/v4'

/**
 * The API root a run talks to. The e2e harness points this at a local fake
 * service, and only there: a build that read the variable outside a test run
 * could be talked into sending a reader's paper to a stranger's server.
 */
export function mineruBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.ASIDE_MINERU_API
  if (env.ASIDE_E2E === '1' && override) return override.replace(/\/+$/, '')
  return MINERU_API
}

/**
 * The answer interval for a poll. Five seconds is MinerU's own pace in the
 * experiment; the e2e harness shortens it so a scenario does not spend half a
 * minute waiting for a fake that answers immediately. Only under the test flag,
 * for the same reason the address is.
 */
export function pollInterval(env: NodeJS.ProcessEnv = process.env): number {
  if (env.ASIDE_E2E !== '1') return POLL_INTERVAL
  const raw = Number(env.ASIDE_MINERU_POLL_MS ?? '')
  return Number.isFinite(raw) && raw > 0 ? raw : 40
}
export const POLL_INTERVAL = 5000
export const PARSE_TIMEOUT = 15 * 60 * 1000
export const MAX_FILE_BYTES = 200 * 1024 * 1024
/** MinerU refuses more; the import refuses it before uploading. */
export const MAX_PAGES = 200

export class MineruError extends Error {
  code: string
  constructor(message: string, code = '') {
    super(message)
    this.name = 'MineruError'
    this.code = code
  }
}

/**
 * A reason a reader can act on, and never the credential. Every path that puts
 * a MinerU message into the UI or the log goes through here first.
 */
export function redact(text: unknown, secret = ''): string {
  let value = String(text ?? '')
  if (secret) value = value.split(secret).join('[redacted]')
  return value.replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
}

export interface MineruOptions {
  token: string
  baseUrl?: string
  fetchImpl?: typeof fetch
}

async function request(
  url: string,
  init: RequestInit,
  { fetchImpl = fetch, token = '' }: { fetchImpl?: typeof fetch; token?: string } = {}
): Promise<Response> {
  let response: Response
  try {
    response = await fetchImpl(url, init)
  } catch (error) {
    throw new MineruError(redact((error as Error).message, token), 'network')
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new MineruError(
      redact(`MinerU HTTP ${response.status}: ${body.slice(0, 500)}`, token),
      'http'
    )
  }
  return response
}

function checkPayload(payload: any, token: string): any {
  if (payload?.code !== 0)
    throw new MineruError(
      redact(`MinerU API error ${payload?.code ?? '?'}: ${payload?.msg ?? ''}`, token),
      'api'
    )
  return payload.data ?? {}
}

export interface UploadBatch {
  batchId: string
  fileUrls: string[]
}

export async function createUploadBatch(
  options: MineruOptions & { fileName: string; dataId: string }
): Promise<UploadBatch> {
  const { token, fileName, dataId, fetchImpl = fetch, baseUrl = MINERU_API } = options
  if (!token) throw new MineruError('MINERU_API_KEY is required', 'auth')
  const response = await request(
    `${baseUrl}/file-urls/batch`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ files: [{ name: fileName, data_id: dataId }], model_version: 'vlm' })
    },
    { fetchImpl, token }
  )
  const data = checkPayload(await response.json(), token)
  if (!data.batch_id || !Array.isArray(data.file_urls) || !data.file_urls.length)
    throw new MineruError('MinerU returned no batch id or upload URL', 'protocol')
  return { batchId: data.batch_id, fileUrls: data.file_urls }
}

/** PUT raw bytes; intentionally no Content-Type header. */
export async function uploadPdf(
  url: string,
  bytes: Uint8Array,
  { fetchImpl = fetch, token = '' }: { fetchImpl?: typeof fetch; token?: string } = {}
): Promise<void> {
  const response = await request(
    url,
    { method: 'PUT', body: new Uint8Array(bytes) },
    { fetchImpl, token }
  )
  await response.arrayBuffer().catch(() => undefined)
}

export interface BatchResult {
  state: string
  full_zip_url?: string
  err_msg?: string
  extract_progress?: { extracted_pages?: number; total_pages?: number }
}

export interface BatchOutcome {
  state: 'pending' | 'running' | 'done' | 'failed'
  done: boolean
  failed: boolean
  results: BatchResult[]
  result?: BatchResult
  error?: string
}

export function batchOutcome(payload: any): BatchOutcome {
  const results: BatchResult[] = Array.isArray(payload?.data?.extract_result)
    ? payload.data.extract_result
    : []
  if (!results.length)
    return { state: 'pending', done: false, failed: false, results }
  const failed = results.find((result) => result.state === 'failed')
  if (failed)
    return {
      state: 'failed',
      done: false,
      failed: true,
      results,
      result: failed,
      error: failed.err_msg ?? 'parse failed'
    }
  const done = results.every((result) => result.state === 'done')
  return {
    state: done ? 'done' : 'running',
    done,
    failed: false,
    results,
    ...(done ? { result: results[0] } : {})
  }
}

/** MinerU's own counting: how many pages it has extracted so far. */
export function pagesOf(outcome: BatchOutcome): { done: number; total: number } {
  const progress = outcome.results[0]?.extract_progress
  const done = Number(progress?.extracted_pages ?? 0)
  const total = Number(progress?.total_pages ?? 0)
  return { done: Number.isFinite(done) ? done : 0, total: Number.isFinite(total) ? total : 0 }
}

export function progressText(outcome: BatchOutcome): string {
  return outcome.results
    .map((result) => {
      const progress = result.extract_progress
      const pages = progress
        ? ` ${progress.extracted_pages ?? '?'}/${progress.total_pages ?? '?'}`
        : ''
      return `${result.state ?? '?'}${pages}`
    })
    .join(' ')
}

export async function getBatch(
  batchId: string,
  options: MineruOptions
): Promise<any> {
  const { token, fetchImpl = fetch, baseUrl = MINERU_API } = options
  const response = await request(
    `${baseUrl}/extract-results/batch/${encodeURIComponent(batchId)}`,
    { method: 'GET', headers: { authorization: `Bearer ${token}` } },
    { fetchImpl, token }
  )
  const payload = await response.json()
  checkPayload(payload, token)
  return payload
}

export interface PollOptions extends MineruOptions {
  intervalMs?: number
  timeoutMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  onProgress?: (outcome: BatchOutcome) => void
  /** Stops the wait without an error, so a quit does not look like a failure. */
  signal?: AbortSignal
}

/**
 * One poll, for a resumed batch: the caller decides whether to keep waiting.
 * Kept apart from `pollBatch` so the queue can hand the same outcome handling
 * to a fresh process.
 */
export async function pollBatch(
  batchId: string,
  {
    token,
    fetchImpl = fetch,
    baseUrl = MINERU_API,
    intervalMs = POLL_INTERVAL,
    timeoutMs = PARSE_TIMEOUT,
    now = Date.now,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onProgress = () => undefined,
    signal
  }: PollOptions
): Promise<BatchOutcome> {
  if (!token) throw new MineruError('MINERU_API_KEY is required', 'auth')
  const deadline = now() + timeoutMs
  for (;;) {
    if (signal?.aborted) throw new MineruError('parse stopped', 'aborted')
    if (now() >= deadline)
      throw new MineruError(
        `MinerU parse timed out after ${Math.round(timeoutMs / 1000)}s (batch ${batchId})`,
        'timeout'
      )
    const payload = await getBatch(batchId, { token, fetchImpl, baseUrl })
    const outcome = batchOutcome(payload)
    onProgress(outcome)
    if (outcome.failed)
      throw new MineruError(redact(`MinerU parse failed: ${outcome.error}`, token), 'failed')
    if (outcome.done) {
      if (!outcome.result?.full_zip_url)
        throw new MineruError('MinerU finished without a zip URL', 'protocol')
      return outcome
    }
    await sleep(Math.min(intervalMs, Math.max(0, deadline - now())))
    // The stop has to reach the wait itself: a test that stops the service must
    // not keep a timer alive for another five seconds.
    if (signal?.aborted) throw new MineruError('parse stopped', 'aborted')
  }
}

export async function downloadZip(
  url: string,
  { fetchImpl = fetch, token = '' }: { fetchImpl?: typeof fetch; token?: string } = {}
): Promise<Buffer> {
  const response = await request(url, { method: 'GET' }, { fetchImpl, token })
  return Buffer.from(await response.arrayBuffer())
}

/** Upload one PDF and return its batch id; the wait is a separate step. */
export async function startParse({
  pdfPath,
  paperId,
  token,
  fetchImpl = fetch,
  baseUrl = MINERU_API
}: {
  pdfPath: string
  paperId: string
  token: string
  fetchImpl?: typeof fetch
  baseUrl?: string
}): Promise<{ batchId: string }> {
  if (!token) throw new MineruError('MINERU_API_KEY is required', 'auth')
  const info = await stat(pdfPath).catch(() => null)
  if (!info?.isFile()) throw new MineruError('PDF 不在', 'input')
  if (info.size > MAX_FILE_BYTES)
    throw new MineruError('MinerU 只收 200 MB 以内的 PDF', 'limit')
  const bytes = await readFile(pdfPath)
  const upload = await createUploadBatch({
    token,
    fileName: basename(pdfPath),
    dataId: paperId,
    fetchImpl,
    baseUrl
  })
  await uploadPdf(upload.fileUrls[0], bytes, { fetchImpl, token })
  return { batchId: upload.batchId }
}

/** The `images/` folder a MinerU zip keeps its figures in, relative to the zip root. */
export const ZIP_IMAGE_DIR = 'images'

/**
 * Which files in the extracted result the structure step needs, picked by the
 * suffix each MinerU build uses rather than by a fixed path.
 */
export interface ZipFiles {
  contentList: string
  layout: string
  images: string[]
  /** Everything else worth keeping in `mineru/` — model json, full.md, … */
  extras: string[]
}

export function pickZipFiles(names: string[]): ZipFiles | null {
  const find = (test: (name: string) => boolean) => names.find((name) => test(basename(name)))
  const contentList = find((name) => name.endsWith('_content_list.json'))
  const layout = find((name) => name === 'layout.json') ?? find((name) => name.endsWith('_middle.json'))
  if (!contentList || !layout) return null
  const keep = new Set([contentList, layout])
  const images = names.filter((name) => name.split('/').slice(0, -1).includes(ZIP_IMAGE_DIR))
  const extras = names.filter(
    (name) =>
      !keep.has(name) &&
      !name.endsWith('/') &&
      (name.endsWith('_model.json') || name.endsWith('full.md') || name.endsWith('_origin.pdf'))
  )
  return { contentList, layout, images, extras }
}

/**
 * Where one entry lands inside the paper's folder. The MinerU result is
 * flattened under `mineru/` — its own folder prefix varies between builds —
 * and images keep the one subfolder the structure step names them by.
 */
export function zipTarget(name: string): string {
  const parts = name.split('/').filter(Boolean)
  const at = parts.indexOf(ZIP_IMAGE_DIR)
  if (at >= 0) return ['mineru', 'images', ...parts.slice(at + 1)].join('/')
  return `mineru/${parts[parts.length - 1]}`
}
