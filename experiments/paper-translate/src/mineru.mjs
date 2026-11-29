import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export const MINERU_API = 'https://mineru.net/api/v4'
export const POLL_INTERVAL = 5000
export const PARSE_TIMEOUT = 15 * 60 * 1000
export const MAX_FILE_BYTES = 200 * 1024 * 1024

export class MineruError extends Error {
  constructor(message, code = '') {
    super(message)
    this.name = 'MineruError'
    this.code = code
  }
}

export function redact(text, secret = '') {
  let value = String(text ?? '')
  if (secret) value = value.split(secret).join('[redacted]')
  return value.replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
}

async function request(url, options, { fetchImpl = fetch, token = '' } = {}) {
  let response
  try {
    response = await fetchImpl(url, options)
  } catch (error) {
    throw new MineruError(redact(error.message, token), 'network')
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new MineruError(redact(`MinerU HTTP ${response.status}: ${body.slice(0, 500)}`, token), 'http')
  }
  return response
}

function checkPayload(payload, token) {
  if (payload?.code !== 0) {
    throw new MineruError(redact(`MinerU API error ${payload?.code ?? '?'}: ${payload?.msg ?? ''}`, token), 'api')
  }
  return payload.data ?? {}
}

export async function createUploadBatch({ token, fileName, dataId, fetchImpl = fetch } = {}) {
  if (!token) throw new MineruError('MINERU_API_KEY is required', 'auth')
  const response = await request(`${MINERU_API}/file-urls/batch`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      files: [{ name: fileName, data_id: dataId }],
      model_version: 'vlm'
    })
  }, { fetchImpl, token })
  const payload = await response.json()
  const data = checkPayload(payload, token)
  if (!data.batch_id || !Array.isArray(data.file_urls) || !data.file_urls.length) {
    throw new MineruError('MinerU returned no batch id or upload URL', 'protocol')
  }
  return { batchId: data.batch_id, fileUrls: data.file_urls }
}

/** PUT raw bytes; intentionally no Content-Type header. */
export async function uploadPdf(url, bytes, { fetchImpl = fetch, token = '' } = {}) {
  const response = await request(url, {
    method: 'PUT',
    body: new Uint8Array(bytes)
  }, { fetchImpl, token })
  await response.arrayBuffer().catch(() => {})
}

export function batchOutcome(payload) {
  const results = Array.isArray(payload?.data?.extract_result) ? payload.data.extract_result : []
  if (!results.length) {
    return { state: 'pending', done: false, failed: false, results }
  }
  const failed = results.find((result) => result.state === 'failed')
  if (failed) {
    return { state: 'failed', done: false, failed: true, results, result: failed, error: failed.err_msg ?? 'parse failed' }
  }
  const done = results.every((result) => result.state === 'done')
  return {
    state: done ? 'done' : 'running',
    done,
    failed: false,
    results,
    result: done ? results[0] : undefined
  }
}

export function progressText(outcome) {
  return outcome.results.map((result) => {
    const progress = result.extract_progress
    const pages = progress ? ` ${progress.extracted_pages ?? '?'}/${progress.total_pages ?? '?'}` : ''
    return `${result.state ?? '?'}${pages}`
  }).join(' ')
}

export async function getBatch(batchId, { token, fetchImpl = fetch } = {}) {
  const response = await request(`${MINERU_API}/extract-results/batch/${encodeURIComponent(batchId)}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${token}` }
  }, { fetchImpl, token })
  const payload = await response.json()
  checkPayload(payload, token)
  return payload
}

/**
 * Poll until every file is done. The clock and sleep are injectable so the
 * timeout path can be tested without waiting fifteen minutes.
 */
export async function pollBatch({
  batchId,
  token,
  fetchImpl = fetch,
  intervalMs = POLL_INTERVAL,
  timeoutMs = PARSE_TIMEOUT,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onProgress = () => {}
} = {}) {
  if (!token) throw new MineruError('MINERU_API_KEY is required', 'auth')
  const deadline = now() + timeoutMs
  for (;;) {
    if (now() >= deadline) {
      throw new MineruError(`MinerU parse timed out after ${Math.round(timeoutMs / 1000)}s (batch ${batchId})`, 'timeout')
    }
    const payload = await getBatch(batchId, { token, fetchImpl })
    const outcome = batchOutcome(payload)
    onProgress(outcome)
    if (outcome.failed) {
      throw new MineruError(redact(`MinerU parse failed: ${outcome.error}`, token), 'failed')
    }
    if (outcome.done) {
      if (!outcome.result?.full_zip_url) throw new MineruError('MinerU finished without a zip URL', 'protocol')
      return outcome
    }
    await sleep(Math.min(intervalMs, Math.max(0, deadline - now())))
  }
}

export async function downloadZip(url, { fetchImpl = fetch, token = '' } = {}) {
  const response = await request(url, { method: 'GET' }, { fetchImpl, token })
  return Buffer.from(await response.arrayBuffer())
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function findFile(root, test, depth = 0) {
  if (depth > 5) return null
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    if (entry.isFile() && test(entry.name)) return join(root, entry.name)
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = await findFile(join(root, entry.name), test, depth + 1)
      if (found) return found
    }
  }
  return null
}

async function findDir(root, name, depth = 0) {
  if (depth > 5) return null
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name === name) return join(root, entry.name)
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = await findDir(join(root, entry.name), name, depth + 1)
      if (found) return found
    }
  }
  return null
}

async function unzip(zipPath, target) {
  await mkdir(target, { recursive: true })
  try {
    await exec('unzip', ['-q', '-o', zipPath, '-d', target], { timeout: 120_000 })
  } catch (error) {
    throw new MineruError(`unzip failed: ${String(error.message).slice(0, 500)}`, 'unzip')
  }
}

/**
 * The zip layout is not something we control. Flatten the few files the
 * pipeline needs, keep images/ as a directory, and leave the rest untouched.
 */
export async function installZip(zipBuffer, { pdfPath, paperId, dataDir, workDir } = {}) {
  const owned = !workDir
  const root = workDir ?? await mkdtemp(join(tmpdir(), 'paper-translate-unzip-'))
  const temporary = join(root, 'zip')
  const extracted = join(root, 'extracted')
  await mkdir(root, { recursive: true })
  try {
    await writeFile(temporary, zipBuffer)
    await unzip(temporary, extracted)
    const contentList = await findFile(extracted, (name) => name.endsWith('_content_list.json'))
    const layout = await findFile(extracted, (name) => name === 'layout.json')
      ?? await findFile(extracted, (name) => name.endsWith('_middle.json'))
    if (!contentList || !layout) throw new MineruError('MinerU zip has no content_list.json or layout.json', 'zip')
    const model = await findFile(extracted, (name) => name.endsWith('_model.json'))
    const fullMd = await findFile(extracted, (name) => name === 'full.md')
    const originPdf = await findFile(extracted, (name) => name.endsWith('_origin.pdf'))
    const images = await findDir(extracted, 'images')
    if (await exists(join(dataDir, 'layout.json'))) {
      throw new MineruError(`paper already exists at ${dataDir}`, 'exists')
    }
    await mkdir(dataDir, { recursive: true })
    await copyFile(contentList, join(dataDir, basename(contentList)))
    await copyFile(layout, join(dataDir, 'layout.json'))
    if (model) await copyFile(model, join(dataDir, basename(model)))
    if (fullMd) await copyFile(fullMd, join(dataDir, 'full.md'))
    if (originPdf) await copyFile(originPdf, join(dataDir, basename(originPdf)))
    if (images) await cp(images, join(dataDir, 'images'), { recursive: true, force: true })
    if (pdfPath && await exists(pdfPath)) await copyFile(pdfPath, join(dataDir, basename(pdfPath)))
    return {
      dataDir,
      contentList: join(dataDir, basename(contentList)),
      layout: join(dataDir, 'layout.json'),
      model: model ? join(dataDir, basename(model)) : null,
      fullMd: fullMd ? join(dataDir, 'full.md') : null,
      images: images ? join(dataDir, 'images') : null
    }
  } finally {
    if (owned) await rm(root, { recursive: true, force: true }).catch(() => {})
  }
}

export async function parsePdfViaMineru({
  pdfPath,
  paperId,
  dataDir,
  token = process.env.MINERU_API_KEY,
  fetchImpl = fetch,
  workDir,
  log = console.log,
  onProgress = (outcome) => log(`[parse] ${progressText(outcome)}`)
} = {}) {
  if (!token) throw new MineruError('MINERU_API_KEY is required', 'auth')
  if (!pdfPath || !await exists(pdfPath)) throw new MineruError(`PDF not found: ${pdfPath}`, 'input')
  const info = await stat(pdfPath)
  if (info.size > MAX_FILE_BYTES) throw new MineruError('PDF is larger than the 200 MB MinerU limit', 'limit')
  const bytes = await readFile(pdfPath)
  const upload = await createUploadBatch({
    token,
    fileName: basename(pdfPath),
    dataId: paperId,
    fetchImpl
  })
  log(`[parse] batch ${upload.batchId}`)
  await uploadPdf(upload.fileUrls[0], bytes, { fetchImpl, token })
  log('[parse] uploaded')
  const outcome = await pollBatch({
    batchId: upload.batchId,
    token,
    fetchImpl,
    onProgress
  })
  const zip = await downloadZip(outcome.result.full_zip_url, { fetchImpl, token })
  return installZip(zip, { pdfPath, paperId, dataDir, workDir })
}
