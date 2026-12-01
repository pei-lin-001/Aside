import { randomBytes } from 'node:crypto'
import { isAbsolute, resolve, sep } from 'node:path'
import { normalizeDocPath } from '../shared/docRef.ts'

/**
 * The pure half of `aside://`: Range arithmetic, MIME, the open-file token
 * table and path containment. Nothing here imports Electron, so the rules that
 * decide what a request may read are testable on their own; the protocol
 * handler in `index.ts` only validates the request, resolves the root and
 * streams the bytes.
 *
 * Bytes never cross IPC: `doc:read` returns metadata, a hash and a URL whose
 * token names one file the reader has open. Every request resolves that token
 * back to a project and re-runs `existingInside()`, so a token can never become
 * "read any path".
 */

/** An inclusive byte range, as HTTP counts it and `createReadStream` wants it. */
export interface ByteRange {
  start: number
  end: number
}

/**
 * One `Range` header: absent (serve the whole file), invalid (416), or a single
 * segment. Multi-segment ranges are refused rather than silently ignored: this
 * protocol serves one PDF or image, and a multipart response would be a second
 * format to keep right for no reader benefit.
 *
 * `bytes=-N` is the last N bytes; `bytes=N-` is from N to the end; an end past
 * the file clamps to its last byte. A start at or past the end, a reversed
 * range and a zero-length suffix are all unsatisfiable.
 */
export function parseRange(
  header: string | null | undefined,
  size: number
): ByteRange | 'invalid' | undefined {
  if (header === null || header === undefined) return undefined
  const value = header.trim()
  if (!value) return undefined
  const match = /^bytes=(.+)$/i.exec(value)
  if (!match) return 'invalid'
  const spec = match[1].trim()
  if (!spec || spec.includes(',')) return 'invalid'
  const dash = spec.indexOf('-')
  if (dash < 0) return 'invalid'
  if (!Number.isInteger(size) || size <= 0) return 'invalid'

  const left = spec.slice(0, dash).trim()
  const right = spec.slice(dash + 1).trim()
  if (!left) {
    if (!/^\d+$/.test(right)) return 'invalid'
    const suffix = Number(right)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  if (!/^\d+$/.test(left)) return 'invalid'
  const start = Number(left)
  if (!Number.isSafeInteger(start) || start >= size) return 'invalid'
  if (!right) return { start, end: size - 1 }
  if (!/^\d+$/.test(right)) return 'invalid'
  const end = Number(right)
  if (!Number.isSafeInteger(end) || end < start) return 'invalid'
  return { start, end: Math.min(end, size - 1) }
}

/** The MIME pdf.js's own files are served with; the ones it fetches matter. */
const CONTENT_TYPE: Record<string, string> = {
  wasm: 'application/wasm',
  // A paper's own source.pdf is served by `aside://paper`, beside its figures.
  pdf: 'application/pdf',
  // pdf.js reads these as bytes, not as text or a plugin document.
  bcmap: 'application/octet-stream',
  pfb: 'application/octet-stream',
  icc: 'application/octet-stream',
  mjs: 'text/javascript',
  js: 'text/javascript',
  json: 'application/json',
  map: 'application/json',
  css: 'text/css',
  txt: 'text/plain'
}

export function contentType(path: string): string {
  const name = String(path ?? '').slice(String(path ?? '').lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  return CONTENT_TYPE[extension] ?? 'application/octet-stream'
}

/** The file a token names. `path` is project-relative and already normalised. */
export interface DocTokenTarget {
  projectId: string
  path: string
  mime: string
}

interface TokenEntry extends DocTokenTarget {
  token: string
  expires: number
}

/** A day is a backstop, not a session: an open file reuses its token by name. */
export const DOC_TOKEN_TTL_MS = 24 * 60 * 60 * 1000

const fileKey = (projectId: string, path: string): string =>
  `${projectId}\u0000${normalizeDocPath(path)}`

/**
 * Tokens for open files. One token per file while it is open, so reopening a
 * file (or a reload after it changed) keeps the same URL base and only the
 * `?v=<hash>` changes; `doc:release` forgets it. Expiry is a fallback for a
 * window that died without saying goodbye.
 *
 * Time and randomness are injectable so tests can step the clock and name the
 * token instead of sleeping.
 */
export class DocTokenStore {
  private readonly tokens = new Map<string, TokenEntry>()
  private readonly byFile = new Map<string, string>()
  private readonly now: () => number
  private readonly random: () => string

  constructor(options: { now?: () => number; random?: () => string } = {}) {
    this.now = options.now ?? Date.now
    this.random = options.random ?? (() => randomBytes(16).toString('hex'))
  }

  /** The existing token for this file, or a fresh one; `doc:read` calls this. */
  issue(target: DocTokenTarget): string {
    const path = normalizeDocPath(target.path)
    const key = fileKey(target.projectId, path)
    const known = this.byFile.get(key)
    if (known) {
      const entry = this.tokens.get(known)
      if (entry && entry.expires > this.now()) {
        // A re-read of the same path may have classified it anew; the token
        // stays, its MIME follows the file the handler will serve.
        entry.mime = target.mime
        return known
      }
      if (entry) this.forget(entry)
    }
    const token = this.random()
    const entry: TokenEntry = {
      token,
      projectId: target.projectId,
      path,
      mime: target.mime,
      expires: this.now() + DOC_TOKEN_TTL_MS
    }
    this.tokens.set(token, entry)
    this.byFile.set(key, token)
    return token
  }

  /** What a request's token names; unknown and expired tokens answer nothing. */
  get(token: string): DocTokenTarget | undefined {
    const entry = this.tokens.get(token)
    if (!entry) return undefined
    if (entry.expires <= this.now()) {
      this.forget(entry)
      return undefined
    }
    return { projectId: entry.projectId, path: entry.path, mime: entry.mime }
  }

  /** `doc:release`: the file is closed, so its bytes stop being reachable. */
  release(projectId: string, path: string): void {
    const key = fileKey(projectId, path)
    const token = this.byFile.get(key)
    const entry = token ? this.tokens.get(token) : undefined
    if (entry) this.forget(entry)
  }

  private forget(entry: TokenEntry): void {
    this.tokens.delete(entry.token)
    const key = fileKey(entry.projectId, entry.path)
    if (this.byFile.get(key) === entry.token) this.byFile.delete(key)
  }
}

/** The one table the main process uses; tests build their own with a clock. */
export const docTokens = new DocTokenStore()

/** `aside://doc/<token>?v=<hash>`; the hash makes Chromium's cache miss on a change. */
export function docUrl(token: string, hash: string): string {
  return `aside://doc/${token}?v=${encodeURIComponent(hash)}`
}

/** Whether `full` (resolved or canonical) is inside `root`. */
export function inside(root: string, full: string): boolean {
  const base = root.endsWith(sep) ? root : `${root}${sep}`
  return full === root || full.startsWith(base)
}

/**
 * A pdf.js asset's path under its resource root, or undefined when the URL
 * tries to leave it. The lexical check refuses `..`, dot segments, absolute
 * paths and NUL bytes; the handler realpaths the result and checks containment
 * again, so a symlink pointing out is refused too.
 */
export function pdfjsAssetPath(root: string, pathname: string): string | undefined {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return undefined
  }
  if (!decoded || decoded.includes('\u0000')) return undefined
  if (decoded.startsWith('//')) return undefined
  const clean = decoded.replace(/^\/+/, '')
  if (!clean || isAbsolute(clean) || /^[a-zA-Z]:/.test(clean)) return undefined
  // A backslash is a separator on Windows and a legal file-name byte here; both
  // spellings are checked against `..` so neither can climb out.
  const parts = clean.split(/[\\/]+/)
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return undefined
  const base = resolve(root)
  const full = resolve(base, clean)
  return inside(base, full) ? full : undefined
}
