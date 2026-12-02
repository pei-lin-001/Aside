/**
 * The scrubbing every diagnostics entry passes before it is written
 * (docs/plan/debug-harness.md §D: the log never holds a message, a file, a
 * manuscript or a note — only the shapes an error carries them in).
 *
 * Content reaches a message in four shapes, and each has one rule here:
 *
 * - a path (`ENOENT: open '/…/开题报告/document.json'`) → `…`;
 * - a quoted fragment (`Cannot read properties of undefined (reading '机密')`)
 *   → `…`;
 * - a URL (a relay's endpoint, which can name a model or a proxy path) → `…`;
 * - a stack frame: only frames inside this app's own bundle are kept, as a
 *   path relative to it, so a frame never carries an absolute path and a frame
 *   in the reader's own file is not kept at all.
 *
 * Identifiers (a channel, a model id, a file extension, an error name) are not
 * scrubbed but *validated*: a value that does not look like one is dropped.
 * See `validate.ts`.
 */

/** An error message keeps its first line; a log line stays readable in a pager. */
const MESSAGE_MAX = 240
/** Enough to find the throw site; a long recursion would only repeat itself. */
const MAX_FRAMES = 8
const NAME_MAX = 48

/** `a://b` including `file://`, `http://` and an `aside://` asset address. */
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`<>）】]+/gi

/**
 * Quoted strings. Both quote types are tried because the message and the file
 * around it disagree: the OS quotes with `'`, the app with `「」`, and a
 * property access in a JS error with `'`.
 */
const QUOTED_PATTERNS: RegExp[] = [
  /"[^"\n]*"/g,
  /'[^'\n]*'/g,
  /`[^`\n]*`/g,
  /“[^”\n]*”/g,
  /‘[^’\n]*’/g,
  /「[^」\n]*」/g,
  /『[^』\n]*』/g,
  /《[^》\n]*》/g
]

/** Anything that starts like an absolute path: `/…`, `~/…`, `C:\…`, `file://`. */
const PATH_PATTERN = /(?:file:\/\/)?(?:~\/|\/|[A-Za-z]:[\\/])[^\s'"`<>|,;）】]*/g

const ELLIPSES = /…(?:\s*…)+/g

/** A file is known only by its extension: `/tmp/x.docx` and `docx` both → `docx`. */
export function extensionOf(value: unknown): string {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!text) return ''
  const dot = text.lastIndexOf('.')
  const ext = dot >= 0 ? text.slice(dot + 1) : text
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : ''
}

/**
 * One error message: its first line, with quoted strings, URLs and paths
 * replaced by `…`.
 *
 * What survives is the sentence a reader or we can act on (`ENOENT: no such
 * file or directory, open …`), which is the whole point of keeping the log.
 */
export function scrubMessage(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : raw == null ? '' : String(raw)
  let line = text.split(/\r?\n/)[0] ?? ''
  line = line.replace(URL_PATTERN, '…')
  for (const pattern of QUOTED_PATTERNS) line = line.replace(pattern, '…')
  line = line.replace(PATH_PATTERN, '…')
  line = line.replace(ELLIPSES, '…').replace(/\s+/g, ' ').trim()
  return line.slice(0, MESSAGE_MAX)
}

/** An error's `name` is an identifier (`TypeError`, `Uncaught (in promise)`). */
export function isErrorName(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9 _().-]*$/.test(value) && value.length <= NAME_MAX
}

/** A channel name as Electron spells it: `settings:get`, `writing:history-read`. */
export function isChannelName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]*:[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) && value.length <= 72
}

/** A model id as the providers spell it: `claude-sonnet-4-5`, `qwen3:32b`. */
export function isModelId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 96 &&
    /^[A-Za-z0-9][A-Za-z0-9._:@/-]*$/.test(value)
  )
}

/** A stack frame's function name; minified or dotted, never a sentence. */
function frameName(raw: string | undefined): string {
  if (!raw) return ''
  const name = raw.replace(/[^A-Za-z0-9_$<>.\[\]-]/g, '').slice(0, 64)
  return name === 'Object.<anonymous>' ? '' : name
}

/** `file` inside `root`, as a relative path; undefined when it is outside. */
function relativeTo(root: string, file: string): string | undefined {
  if (!root) return undefined
  let path = file
  if (path.startsWith('file://')) {
    try {
      path = decodeURIComponent(new URL(path).pathname)
    } catch {
      return undefined
    }
  }
  // A dev build serves the renderer with a cache-busting query; the file is
  // what is left of it.
  path = path.split('?')[0].replace(/\\/g, '/')
  const base = root.endsWith('/') ? root.slice(0, -1) : root
  if (!path.startsWith(`${base}/`)) return undefined
  const relative = path.slice(base.length + 1)
  if (relative.includes('..')) return undefined
  return relative
}

/**
 * Only this app's own bundle: `out/main`, `out/preload`, `out/renderer` (and
 * the e2e build's `out-e2e/…`). A frame in `node_modules` or in the reader's
 * own file is not the app's code and is not kept.
 */
const BUNDLE = /(?:^|\/)(?:out|out-[A-Za-z0-9_-]+)\/(?:main|preload|renderer)\//

const FRAME = /^\s*at\s+(?:async\s+)?(.+?)\s*$/
const LOCATION = /^(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?$/

export interface StackOptions {
  /** The app's root: `app.getAppPath()` or the project root a build reads from. */
  root: string
  maxFrames?: number
}

/**
 * A stack of `file:line` inside the app bundle, relative and without paths.
 * Undefined when nothing in it belongs to the app — then the message stands
 * alone rather than a stack that would only say `node:internal`.
 */
export function scrubStack(raw: unknown, options: StackOptions): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined
  const max = options.maxFrames ?? MAX_FRAMES
  const frames: string[] = []
  for (const line of raw.split(/\r?\n/)) {
    const frame = FRAME.exec(line)
    if (!frame) continue
    const match = LOCATION.exec(frame[1])
    if (!match) continue
    const [, rawName, file, lineNumber] = match
    const relative = relativeTo(options.root, file ?? '')
    if (!relative || !BUNDLE.test(`/${relative}`)) continue
    const name = frameName(rawName)
    frames.push(`    at ${name ? `${name} ` : ''}${relative}:${lineNumber}`)
    if (frames.length >= max) break
  }
  return frames.length ? frames.join('\n') : undefined
}
