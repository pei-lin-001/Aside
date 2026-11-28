import { createHash } from 'node:crypto'
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { TOOL_SPECS, mutates } from '../shared/toolSchemas.ts'
import { showPath, walkFiles } from './fileWalk.ts'
import { compileGlob } from './glob.ts'
import { compileGrep } from './grepCore.ts'
import { GREP_TIMEOUT_MS, runGrep } from './grepRunner.ts'
import {
  ENCODING_LABEL,
  decodeBytes,
  encodeText,
  isLossless,
  type DecodedText,
  type TextEncoding
} from './textEncoding.ts'

export { TOOL_SPECS, mutates }
export type { ToolSpec } from '../shared/toolSchemas.ts'

/**
 * The file tools the model may call inside a project. Everything is resolved
 * against one root and refused when it escapes — no `..`, no absolute paths,
 * no symlink that points elsewhere. The schemas live in shared/toolSchemas.ts
 * because the renderer needs them to price the request.
 */

const MAX_ENTRIES = 300
/** Also the ⌘P index's cap: one walk bound for the tools and the browser. */
export const MAX_FILES = 4000
const MAX_HITS = 80
const MAX_FIND = 300
const MAX_LINES = 400
/** The most a tool result carries; the document reader truncates at the same count. */
export const MAX_BYTES = 240_000
const MAX_MUTATION_BYTES = 2_000_000
const MAX_GREP_FILE_BYTES = 1_000_000

export class ToolError extends Error {}

const show = showPath
function containsPath(root: string, full: string): boolean {
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`
  return full === root || full.startsWith(prefix)
}

function requiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== 'string') throw new ToolError(`${key} 必须是字符串`)
  return value
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new ToolError(`${key} 必须是字符串`)
  return value
}

function optionalBoolean(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new ToolError(`${key} 必须是布尔值`)
  return value
}

/** Resolves a model-supplied path and refuses anything that leaves the root. */
export function resolveInside(root: string, target: string): string {
  const cleaned = (target ?? '').trim().replace(/^\.\//, '')
  if (!cleaned) return root
  if (isAbsolute(cleaned) || /^[a-zA-Z]:[\\/]/.test(cleaned))
    throw new ToolError(`只接受项目内的相对路径：${cleaned}`)
  const full = resolve(root, cleaned)
  if (!containsPath(root, full))
    throw new ToolError(`路径跑到项目外面了：${cleaned}`)
  return full
}

async function projectRoot(root: string): Promise<string> {
  try {
    const canonical = await realpath(root)
    if (!(await stat(canonical)).isDirectory()) throw new ToolError(`项目根目录不是文件夹：${root}`)
    return canonical
  } catch (error) {
    if (error instanceof ToolError) throw error
    throw new ToolError(`打不开项目根目录：${root}`)
  }
}

function assertInside(canonicalRoot: string, full: string, target: string): void {
  if (!containsPath(canonicalRoot, full))
    throw new ToolError(`路径链接到了项目外面：${target}`)
}

/** Resolves existing targets through every symlink before checking containment. */
export async function existingInside(root: string, target: string): Promise<{ root: string; full: string }> {
  const canonicalRoot = await projectRoot(root)
  const lexical = resolveInside(canonicalRoot, target)
  let canonical: string
  try {
    canonical = await realpath(lexical)
  } catch {
    throw new ToolError(`没有这个路径或链接已失效：${target}`)
  }
  assertInside(canonicalRoot, canonical, target)
  return { root: canonicalRoot, full: canonical }
}

/**
 * For a not-yet-created file, resolve the nearest existing parent. This catches
 * a symlinked parent before `mkdir` or `writeFile` can follow it outside.
 */
async function writableInside(root: string, target: string): Promise<{ root: string; full: string }> {
  const canonicalRoot = await projectRoot(root)
  const lexical = resolveInside(canonicalRoot, target)
  if (lexical === canonicalRoot) throw new ToolError('不能用文件工具覆盖项目根目录')

  let candidate = lexical
  for (;;) {
    try {
      const info = await lstat(candidate)
      if (info.isSymbolicLink()) {
        try {
          await realpath(candidate)
        } catch {
          throw new ToolError(`路径里的链接已失效：${target}`)
        }
      }
      const canonicalParent = await realpath(candidate)
      assertInside(canonicalRoot, canonicalParent, target)
      // Only the target itself may be a file; a path that goes *through* one
      // could never be written, and Node's own ENOTDIR names a temp path.
      if (candidate !== lexical && !(await stat(canonicalParent)).isDirectory())
        throw new ToolError(`路径里有一段不是文件夹：${target}`)
      const suffix = relative(candidate, lexical)
      const full = suffix ? resolve(canonicalParent, suffix) : canonicalParent
      assertInside(canonicalRoot, full, target)
      return { root: canonicalRoot, full }
    } catch (error) {
      if (error instanceof ToolError) throw error
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR')
        throw new ToolError(`无法检查路径 ${target}`)
      const parent = dirname(candidate)
      if (parent === candidate) throw new ToolError(`路径跑到项目外面了：${target}`)
      candidate = parent
    }
  }
}

const clip = (text: string) =>
  text.length > MAX_BYTES ? `${text.slice(0, MAX_BYTES)}\n…（已截断）` : text

async function ls(root: string, args: { path?: string }) {
  const target = optionalString(args as Record<string, unknown>, 'path')
  const resolved = await existingInside(root, target ?? '.')
  const dir = resolved.full
  if (!(await stat(dir)).isDirectory()) throw new ToolError(`这不是文件夹：${target ?? '.'}`)
  const entries = await readdir(dir, { withFileTypes: true })
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
  const shown = entries.slice(0, MAX_ENTRIES).map((entry) => {
    if (entry.isDirectory()) return `${entry.name}/`
    return entry.name
  })
  const head = `$ ls ${show(resolved.root, dir)}`
  const tail = entries.length > shown.length ? `\n…还有 ${entries.length - shown.length} 项` : ''
  return shown.length ? `${head}\n${shown.join('\n')}${tail}` : `${head}\n（空目录）`
}

async function read(root: string, args: { path: string; offset?: number; limit?: number }) {
  const target = requiredString(args as Record<string, unknown>, 'path')
  const resolved = await existingInside(root, target)
  const file = resolved.full
  const info = await stat(file)
  if (!info.isFile()) throw new ToolError(`这不是文件：${target}`)
  if (info.size > 2_000_000) throw new ToolError('文件太大，换个小一点的')
  // The encoding is detected from the bytes; a binary file (or UTF-16 without
  // its BOM) comes back as null and is refused instead of shown as mojibake.
  const decoded = decodeBytes(await readFile(file))
  if (!decoded) throw new ToolError(`这不是文本文件：${target}`)
  const lines = decoded.text.split('\n')
  const offset = Number(args.offset ?? 1)
  const limit = Number(args.limit ?? MAX_LINES)
  if (!Number.isFinite(offset) || offset < 1) throw new ToolError('offset 必须是大于 0 的数字')
  if (!Number.isFinite(limit) || limit < 1) throw new ToolError('limit 必须是大于 0 的数字')
  const start = Math.floor(offset)
  if (start > lines.length) throw new ToolError(`文件只有 ${lines.length} 行，offset 超出范围`)
  const count = Math.min(Math.floor(limit), MAX_LINES)
  const slice = lines.slice(start - 1, start - 1 + count)
  const width = String(start + slice.length - 1).length
  const body = slice.map((line, index) => `${String(start + index).padStart(width, ' ')}│${line}`).join('\n')
  const more = start - 1 + slice.length < lines.length
  const encoding = decoded.encoding === 'utf-8' ? '' : ` · ${ENCODING_LABEL[decoded.encoding]}`
  return clip(
    `$ read ${show(resolved.root, file)}${encoding}\n${body}${more ? '\n…（还有更多行）' : ''}`
  )
}

/** A grep result, as the model sees it. The walk itself runs in a worker. */
async function grep(
  root: string,
  args: { pattern: string; path?: string; glob?: string },
  signal?: AbortSignal
) {
  const pattern = requiredString(args as Record<string, unknown>, 'pattern')
  const target = optionalString(args as Record<string, unknown>, 'path')
  const glob = optionalString(args as Record<string, unknown>, 'glob')
  // Fail before a worker is started: an invalid regex is an argument error, not
  // a search that mysteriously finds nothing.
  compileGrep(pattern)
  const resolved = await existingInside(root, target ?? '.')
  const from = resolved.full
  if (!(await stat(from)).isDirectory()) throw new ToolError(`这不是文件夹：${target ?? '.'}`)

  const outcome = await runGrep(
    {
      root: resolved.root,
      from,
      pattern,
      ...(glob ? { glob } : {}),
      maxHits: MAX_HITS,
      maxFiles: MAX_FILES,
      maxFileBytes: MAX_GREP_FILE_BYTES
    },
    { signal, timeoutMs: GREP_TIMEOUT_MS }
  )
  if (outcome.error) throw new ToolError(`搜索失败：${outcome.error}`)

  const head = `$ grep ${pattern} ${show(resolved.root, from)}${glob ? ` --${glob}` : ''}`
  if (!outcome.hits.length && !outcome.aborted && !outcome.timedOut) return `${head}\n（没有命中）`
  // A silent stop at a cap reads as "the folder has nothing else"; say what
  // happened and what the model can do about it.
  const tail = outcome.aborted
    ? `\n…（已停止，只返回了已经找到的 ${outcome.hits.length} 条。）`
    : outcome.timedOut
      ? `\n…（搜索超过 ${Math.round(GREP_TIMEOUT_MS / 1000)} 秒就停了，只返回了已经找到的 ${outcome.hits.length} 条；缩小 path 或 glob 再搜。）`
      : outcome.cappedByHits
        ? `\n…（到 ${MAX_HITS} 条命中就停了，可能还有更多；缩小 path 或 glob 再搜。）`
        : outcome.cappedByFiles
          ? `\n…（每个文件夹最多搜 ${MAX_FILES} 个文件，命中可能不完整；缩小 path 再搜。）`
          : ''
  const body = outcome.hits.length ? `\n${outcome.hits.join('\n')}` : ''
  return clip(`${head}${body}${tail}`)
}

/** Files matching a glob, sorted, relative to the root. */
async function find(
  root: string,
  args: { pattern: string; path?: string; hidden?: boolean },
  signal?: AbortSignal
) {
  const pattern = requiredString(args as Record<string, unknown>, 'pattern')
  if (!pattern.trim()) throw new ToolError('pattern 不能为空')
  const target = optionalString(args as Record<string, unknown>, 'path')
  const hidden = optionalBoolean(args as Record<string, unknown>, 'hidden') ?? false
  const test = compileGlob(pattern)
  const resolved = await existingInside(root, target ?? '.')
  if (!(await stat(resolved.full)).isDirectory()) throw new ToolError(`这不是文件夹：${target ?? '.'}`)

  const matches: string[] = []
  // An explicit path inside a hidden folder is the reader asking for it; the
  // hidden rule applies to what the walk reaches from there, not to the start.
  const base = show(resolved.root, resolved.full)
  const summary = await walkFiles({
    root: resolved.root,
    from: resolved.full,
    hidden,
    maxFiles: MAX_FILES,
    stopped: () => signal?.aborted === true,
    onFile: (_full, rel) => {
      // The walk skips hidden folders; a dotfile at a visible level is hidden
      // too, and a pattern like "*.md" should not surface .DS_Store unasked.
      if (!hidden) {
        const sub = base === '.' ? rel : rel.slice(base.length + 1)
        if (sub.split('/').some((part) => part.startsWith('.'))) return
      }
      if (!test.test(rel)) return
      matches.push(rel)
      if (matches.length >= MAX_FIND) return false
    }
  })
  matches.sort((a, b) => a.localeCompare(b))

  const head = `$ find ${pattern} ${show(resolved.root, resolved.full)}${hidden ? ' --hidden' : ''}`
  if (!matches.length) return `${head}\n（没有命中）`
  const tail =
    matches.length >= MAX_FIND
      ? `\n…（到 ${MAX_FIND} 条就停了，可能还有更多；缩小 path 或 pattern。）`
      : summary.capped
        ? `\n…（每个文件夹最多看 ${MAX_FILES} 个文件，结果可能不完整；缩小 path 再搜。）`
        : summary.stopped
          ? '\n…（已停止，结果可能不完整。）'
          : ''
  return clip(`${head}\n${matches.join('\n')}${tail}`)
}

/** Write beside the target, then rename: a crash leaves the old file, not half a new one. */
async function writeAtomic(file: string, content: Buffer) {
  const temp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`
  try {
    // The rename replaces the inode, which would silently drop the executable
    // bit of a script the reader already had.
    const mode = await stat(file).then(
      (info) => info.mode & 0o777,
      () => undefined
    )
    await writeFile(temp, content)
    if (mode !== undefined) await chmod(temp, mode)
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

function decodeFile(raw: Buffer, target: string): DecodedText {
  const decoded = decodeBytes(raw)
  if (!decoded) throw new ToolError(`这不是文本文件：${target}`)
  return decoded
}

/** A text file, but only if an edit can keep every byte it does not touch. */
function decodeForEdit(raw: Buffer, target: string): DecodedText {
  const decoded = decodeFile(raw, target)
  if (!isLossless(decoded.text, raw, decoded.encoding))
    throw new ToolError(
      `${target} 里的字符不能按 ${ENCODING_LABEL[decoded.encoding]} 无损写回；先转成 UTF-8，或用 write 整体替换`
    )
  return decoded
}

function encodeFor(text: string, encoding: TextEncoding, target: string): Buffer {
  try {
    return encodeText(text, encoding)
  } catch (error) {
    throw new ToolError(
      `${target} 写不回去：${error instanceof Error ? error.message : String(error)}；去掉这个字符，或先转成 UTF-8`
    )
  }
}

/** The only index of `needle`, -1 when absent; repeated text is an error, not a guess. */
function uniqueAt(haystack: string, needle: string): number {
  const first = haystack.indexOf(needle)
  if (first < 0) return -1
  if (haystack.indexOf(needle, first + 1) >= 0)
    throw new ToolError('这段原文出现了不止一次，改成更长的一段再试')
  return first
}

/** An offset in `text.replace(/\r\n/g, '\n')` mapped back to the original string. */
function rawOffset(text: string, offset: number): number {
  let at = 0
  for (let seen = 0; seen < offset; seen += 1) {
    if (text[at] === '\r' && text[at + 1] === '\n') at += 1
    at += 1
  }
  return at
}

/** New lines in inserted text follow the line ending of the place they land in. */
function withLineEnding(content: string, offset: number, inserted: string): string {
  const ending =
    /\r\n|\n/.exec(content.slice(offset))?.[0] ?? (content.includes('\r\n') ? '\r\n' : '\n')
  return ending === '\r\n' ? inserted.replace(/\r?\n/g, '\r\n') : inserted
}

function applyEdit(before: string, old: string, replacement: string): string {
  if (!old) throw new ToolError('old 不能为空')
  const exact = uniqueAt(before, old)
  if (exact >= 0)
    return (
      before.slice(0, exact) +
      withLineEnding(before, exact, replacement) +
      before.slice(exact + old.length)
    )
  // `read` shows a CRLF file's lines with the `\r` invisible, so a model copies
  // the text with plain `\n`. Match a LF copy, then edit the raw span: every
  // byte outside it — line endings included — stays as the reader left it.
  const plain = before.replace(/\r\n/g, '\n')
  const plainOld = old.replace(/\r\n/g, '\n')
  if (plain !== before || plainOld !== old) {
    const at = uniqueAt(plain, plainOld)
    if (at >= 0) {
      const start = rawOffset(before, at)
      const end = rawOffset(before, at + plainOld.length)
      return (
        before.slice(0, start) +
        withLineEnding(before, start, replacement) +
        before.slice(end)
      )
    }
  }
  throw new ToolError('文件里找不到这段原文，先 read 一下确认')
}

async function write(root: string, args: { path: string; content: string }) {
  const target = requiredString(args as Record<string, unknown>, 'path')
  const content = requiredString(args as Record<string, unknown>, 'content')
  const resolved = await writableInside(root, target)
  const file = resolved.full
  // A full overwrite keeps the file's encoding: converting a GBK note to UTF-8
  // behind the reader's back would change every Chinese byte in it. New files
  // are always UTF-8.
  const info = await lstat(file).catch(() => null)
  if (info && !info.isFile()) throw new ToolError(`这不是文件：${target}`)
  const existing = info ? decodeFile(await readFile(file), target) : null
  const encoding = existing?.encoding ?? 'utf-8'
  const bytes = encodeFor(content, encoding, target)
  await mkdir(dirname(file), { recursive: true })
  await writeAtomic(file, bytes)
  const lines = content.split('\n').length
  const label = encoding === 'utf-8' ? '' : `，${ENCODING_LABEL[encoding]}`
  return `写入 ${show(resolved.root, file)}（${lines} 行${label}）`
}

async function edit(root: string, args: { path: string; old: string; new: string }) {
  const target = requiredString(args as Record<string, unknown>, 'path')
  const old = requiredString(args as Record<string, unknown>, 'old')
  const replacement = requiredString(args as Record<string, unknown>, 'new')
  const resolved = await existingInside(root, target)
  const file = resolved.full
  const info = await stat(file)
  if (!info.isFile()) throw new ToolError(`这不是文件：${target}`)
  if (info.size > MAX_MUTATION_BYTES) throw new ToolError('文件太大，无法安全修改')
  const decoded = decodeForEdit(await readFile(file), target)
  const after = applyEdit(decoded.text, old, replacement)
  await writeAtomic(file, encodeFor(after, decoded.encoding, target))
  const label = decoded.encoding === 'utf-8' ? '' : `（${ENCODING_LABEL[decoded.encoding]}）`
  return `改好 ${show(resolved.root, file)}${label}`
}

const MAX_PREVIEW = 16_000

export interface MutationPreview {
  text: string
  /** Hash of the complete path and before/after state, never the truncated text. */
  fingerprint: string
}

function mutationFingerprint(state: {
  canonical: string
  exists: boolean
  encoding: TextEncoding
  before: string
  after: string
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        canonical: state.canonical,
        beforeExists: state.exists,
        encoding: state.encoding,
        before: state.before,
        after: state.after
      })
    )
    .digest('hex')
}

/** A compact, dependency-free unified-ish diff for the approval row. */
export function buildDiffPreview(
  path: string,
  before: string,
  after: string,
  beforeExists = true
): string {
  if (beforeExists && before === after) return `文件 ${path} 没有变化。`
  const oldLines = before ? before.split('\n') : []
  const newLines = after ? after.split('\n') : []
  let prefix = 0
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix])
    prefix += 1
  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  )
    suffix += 1

  const oldStart = Math.max(0, prefix - 3)
  const newStart = Math.max(0, prefix - 3)
  const oldEnd = Math.min(oldLines.length, oldLines.length - suffix + 3)
  const newEnd = Math.min(newLines.length, newLines.length - suffix + 3)
  const header = [
    beforeExists ? `--- a/${path}` : '--- /dev/null',
    `+++ b/${path}`,
    `@@ -${oldStart + 1},${oldEnd - oldStart} +${newStart + 1},${newEnd - newStart} @@`
  ]
  const body = [
    ...oldLines.slice(oldStart, prefix).map((line) => ` ${line}`),
    ...oldLines.slice(prefix, oldLines.length - suffix).map((line) => `-${line}`),
    ...newLines.slice(prefix, newLines.length - suffix).map((line) => `+${line}`),
    ...oldLines.slice(oldLines.length - suffix, oldEnd).map((line) => ` ${line}`)
  ]
  const text = [...header, ...body].join('\n')
  return text.length > MAX_PREVIEW
    ? `${text.slice(0, MAX_PREVIEW)}\n…（审批预览已截断，共 ${text.length} 个字符）`
    : text
}

/**
 * Validates and summarises a mutation without changing the folder. The agent
 * attaches this to the pending row so the reader can inspect the exact change.
 */
interface MutationState {
  shown: string
  canonical: string
  exists: boolean
  /** The encoding the file is in now; a write keeps it. */
  encoding: TextEncoding
  before: string
  after: string
}

/** The one place that validates a write/edit and produces its before/after. */
async function mutationState(
  root: string,
  name: string,
  args: Record<string, unknown>
): Promise<MutationState> {
  if (name === 'write') {
    const target = requiredString(args, 'path')
    const content = requiredString(args, 'content')
    if (Buffer.byteLength(content, 'utf8') > MAX_MUTATION_BYTES)
      throw new ToolError('新内容太大，无法安全生成修改预览')
    const resolved = await writableInside(root, target)
    const info = await lstat(resolved.full).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (info && !info.isFile()) throw new ToolError(`这不是文件：${target}`)
    if (info && info.size > MAX_MUTATION_BYTES)
      throw new ToolError('文件太大，无法安全生成修改预览')
    const existing = info ? decodeFile(await readFile(resolved.full), target) : null
    const encoding = existing?.encoding ?? 'utf-8'
    // Refuse before asking for approval if the new text cannot live in the
    // file's own encoding; a GBK note cannot hold an emoji.
    encodeFor(content, encoding, target)
    return {
      shown: show(resolved.root, resolved.full),
      canonical: resolved.full,
      exists: !!info,
      encoding,
      before: existing?.text ?? '',
      after: content
    }
  }

  if (name === 'edit') {
    const target = requiredString(args, 'path')
    const old = requiredString(args, 'old')
    const replacement = requiredString(args, 'new')
    const resolved = await existingInside(root, target)
    const info = await stat(resolved.full)
    if (!info.isFile()) throw new ToolError(`这不是文件：${target}`)
    if (info.size > MAX_MUTATION_BYTES)
      throw new ToolError('文件太大，无法安全生成修改预览')
    const decoded = decodeForEdit(await readFile(resolved.full), target)
    if (Buffer.byteLength(replacement, 'utf8') > MAX_MUTATION_BYTES)
      throw new ToolError('替换内容太大，无法安全生成修改预览')
    const after = applyEdit(decoded.text, old, replacement)
    encodeFor(after, decoded.encoding, target)
    return {
      shown: show(resolved.root, resolved.full),
      canonical: resolved.full,
      exists: true,
      encoding: decoded.encoding,
      before: decoded.text,
      after
    }
  }

  throw new ToolError(`没有可审批的变更：${name}`)
}

export async function previewMutation(
  root: string,
  name: string,
  args: Record<string, unknown>
): Promise<MutationPreview> {
  const state = await mutationState(root, name, args)
  return {
    text: buildDiffPreview(state.shown, state.before, state.after, state.exists),
    fingerprint: mutationFingerprint(state)
  }
}

/**
 * Re-check before writing. Only the fingerprint matters here: building the diff
 * again would re-split and hash megabytes for text that is thrown away.
 */
async function currentFingerprint(
  root: string,
  name: string,
  args: Record<string, unknown>
): Promise<string> {
  const state = await mutationState(root, name, args)
  return mutationFingerprint(state)
}

export interface ToolResult {
  ok: boolean
  text: string
}

export interface ToolRunOptions {
  /** Stops a long search; a write that already started is allowed to finish. */
  signal?: AbortSignal
  /** The state the reader approved; a write must still match it. */
  fingerprint?: string
}

export async function runTool(
  root: string,
  name: string,
  args: Record<string, unknown>,
  options: ToolRunOptions = {}
): Promise<ToolResult> {
  const { signal, fingerprint } = options
  try {
    if (signal?.aborted) return { ok: false, text: '已停止，没有执行' }
    if (fingerprint && mutates(name)) {
      let current: string
      try {
        current = await currentFingerprint(root, name, args)
      } catch {
        throw new ToolError('文件在审批后发生变化，已取消写入；重新读取后再改')
      }
      if (current !== fingerprint)
        throw new ToolError('文件在审批后发生变化，已取消写入；重新读取后再改')
    }
    switch (name) {
      case 'ls':
        return { ok: true, text: await ls(root, args as { path?: string }) }
      case 'read':
        return { ok: true, text: await read(root, args as { path: string }) }
      case 'grep':
        return { ok: true, text: await grep(root, args as { pattern: string }, signal) }
      case 'find':
        return { ok: true, text: await find(root, args as { pattern: string }, signal) }
      case 'write':
        return { ok: true, text: await write(root, args as { path: string; content: string }) }
      case 'edit':
        return { ok: true, text: await edit(root, args as { path: string; old: string; new: string }) }
      default:
        throw new ToolError(`没有这个工具：${name}`)
    }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    return { ok: false, text }
  }
}
