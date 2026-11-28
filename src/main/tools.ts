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
import { dirname, isAbsolute, join as joinPath, relative, resolve, sep } from 'node:path'

/**
 * The file tools the model may call inside a project. Everything is resolved
 * against one root and refused when it escapes — no `..`, no absolute paths,
 * no symlink that points elsewhere.
 */

export interface ToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown>
  /** Writes change the folder, so the reader has to say yes first. */
  mutates?: boolean
}

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: 'ls',
    description: 'List a directory inside the project. Directories are marked with a trailing slash.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory relative to the project root. Default "."' }
      }
    }
  },
  {
    name: 'read',
    description:
      'Read a UTF-8 text file inside the project. Returns lines prefixed with their 1-based line number.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to the project root.' },
        offset: { type: 'number', description: 'First line to return (1-based).' },
        limit: { type: 'number', description: 'How many lines to return. Default 400.' }
      },
      required: ['path']
    }
  },
  {
    name: 'grep',
    description:
      'Search file contents under a folder (case-insensitive regular expression). Returns path:line:text. Skips binaries, .git, node_modules, and files over 1 MB.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Regular expression to look for.' },
        path: { type: 'string', description: 'Folder relative to the project root. Default "."' },
        glob: {
          type: 'string',
          description: 'Only search files whose path contains this text, e.g. ".md".'
        }
      },
      required: ['pattern']
    }
  },
  {
    name: 'write',
    description:
      'Create or fully overwrite a text file inside the project. Parent folders are created. Use edit for small changes.',
    mutates: true,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to the project root.' },
        content: { type: 'string', description: 'Full new contents of the file.' }
      },
      required: ['path', 'content']
    }
  },
  {
    name: 'edit',
    description:
      'Replace one exact occurrence of `old` with `new` in a project file. Fails when `old` is missing or appears more than once.',
    mutates: true,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to the project root.' },
        old: { type: 'string', description: 'Exact text to replace, including indentation.' },
        new: { type: 'string', description: 'Replacement text.' }
      },
      required: ['path', 'old', 'new']
    }
  }
]

const MAX_ENTRIES = 300
const MAX_FILES = 4000
const MAX_HITS = 80
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  'dist',
  'build',
  '.next',
  '.cache',
  '.idea',
  '.vscode'
])
const MAX_LINES = 400
const MAX_BYTES = 240_000
const MAX_MUTATION_BYTES = 2_000_000
/** How much of one grep hit line is shown, keeping the match in view. */
const MAX_HIT_CHARS = 200

export class ToolError extends Error {}

function containsPath(root: string, full: string): boolean {
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`
  return full === root || full.startsWith(prefix)
}

function requiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== 'string') throw new ToolError(`${key} 必须是字符串。`)
  return value
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new ToolError(`${key} 必须是字符串。`)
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
async function existingInside(root: string, target: string): Promise<{ root: string; full: string }> {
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
  if (lexical === canonicalRoot) throw new ToolError('不能用文件工具覆盖项目根目录。')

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
        throw new ToolError(`无法检查路径 ${target}：${error instanceof Error ? error.message : String(error)}`)
      const parent = dirname(candidate)
      if (parent === candidate) throw new ToolError(`路径跑到项目外面了：${target}`)
      candidate = parent
    }
  }
}

const clip = (text: string) =>
  text.length > MAX_BYTES ? `${text.slice(0, MAX_BYTES)}\n…（已截断）` : text

const show = (root: string, full: string) => {
  const rel = relative(root, full)
  return rel ? rel.split(sep).join('/') : '.'
}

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
  if (info.size > 2_000_000) throw new ToolError('文件太大，换个小一点的。')
  // `readFile(…, 'utf8')` would turn a binary file into replacement characters:
  // a NUL byte is the usual sign of one (UTF-16 text has them too), and a
  // screen of mojibake only costs tokens.
  const raw = await readFile(file)
  if (raw.includes(0)) throw new ToolError(`这不是文本文件：${target}`)
  const text = raw.toString('utf8')
  const lines = text.split('\n')
  const offset = Number(args.offset ?? 1)
  const limit = Number(args.limit ?? MAX_LINES)
  if (!Number.isFinite(offset) || offset < 1) throw new ToolError('offset 必须是大于 0 的数字。')
  if (!Number.isFinite(limit) || limit < 1) throw new ToolError('limit 必须是大于 0 的数字。')
  const start = Math.floor(offset)
  if (start > lines.length) throw new ToolError(`文件只有 ${lines.length} 行，offset 超出范围。`)
  const count = Math.min(Math.floor(limit), MAX_LINES)
  const slice = lines.slice(start - 1, start - 1 + count)
  const width = String(start + slice.length - 1).length
  const body = slice.map((line, index) => `${String(start + index).padStart(width, ' ')}│${line}`).join('\n')
  const more = start - 1 + slice.length < lines.length
  return clip(`$ read ${show(resolved.root, file)}\n${body}${more ? '\n…（还有更多行）' : ''}`)
}

/** One hit line at a readable width, never cut away from the match itself. */
function grepLine(line: string, matchAt: number): string {
  const clean = line.replace(/\r$/, '')
  if (clean.length <= MAX_HIT_CHARS) return clean.trim()
  const start = Math.max(0, matchAt - 40)
  const window = clean.slice(start, start + MAX_HIT_CHARS)
  return `${start > 0 ? '…' : ''}${window}${start + MAX_HIT_CHARS < clean.length ? '…' : ''}`
}

async function grep(root: string, args: { pattern: string; path?: string; glob?: string }) {
  const pattern = requiredString(args as Record<string, unknown>, 'pattern')
  const target = optionalString(args as Record<string, unknown>, 'path')
  const glob = optionalString(args as Record<string, unknown>, 'glob')
  let test: RegExp
  try {
    test = new RegExp(pattern, 'i')
  } catch {
    throw new ToolError('这个正则写不出来，换个简单点的。')
  }
  const resolved = await existingInside(root, target ?? '.')
  const from = resolved.full
  if (!(await stat(from)).isDirectory()) throw new ToolError(`这不是文件夹：${target ?? '.'}`)
  const hits: string[] = []
  let visited = 0

  const walk = async (dir: string) => {
    if (hits.length >= MAX_HITS || visited >= MAX_FILES) return
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (hits.length >= MAX_HITS || visited >= MAX_FILES) return
      const full = joinPath(dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
        await walk(full)
        continue
      }
      // Symlinks are skipped throughout grep; use read/ls for one explicit target.
      if (!entry.isFile() || entry.isSymbolicLink()) continue
      if (glob && !relative(resolved.root, full).includes(glob)) continue
      const info = await stat(full).catch(() => null)
      if (!info || info.size > 1_000_000) continue
      visited += 1
      const text = await readFile(full, 'utf8').catch(() => null)
      if (text === null || text.includes('\u0000')) continue
      const lines = text.split('\n')
      for (let index = 0; index < lines.length; index += 1) {
        const found = test.exec(lines[index])
        if (!found) continue
        hits.push(
          `${show(resolved.root, full)}:${index + 1}:${grepLine(lines[index], found.index)}`
        )
        if (hits.length >= MAX_HITS) return
      }
    }
  }

  await walk(from)
  const head = `$ grep ${pattern} ${show(resolved.root, from)}${glob ? ` --${glob}` : ''}`
  if (!hits.length) return `${head}\n（没有命中）`
  // A silent stop at a cap reads as "the folder has nothing else", and the
  // model then answers from a partial picture. Say so, and say what to do.
  const tail =
    hits.length >= MAX_HITS
      ? `\n…（到 ${MAX_HITS} 条命中就停了，可能还有更多；缩小 path 或 glob 再搜。）`
      : visited >= MAX_FILES
        ? `\n…（每个文件夹最多搜 ${MAX_FILES} 个文件，命中可能不完整；缩小 path 再搜。）`
        : ''
  return clip(`${head}\n${hits.join('\n')}${tail}`)
}

/** Write beside the target, then rename: a crash leaves the old file, not half a new one. */
async function writeAtomic(file: string, content: string) {
  const temp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`
  try {
    // The rename replaces the inode, which would silently drop the executable
    // bit of a script the reader already had.
    const mode = await stat(file).then(
      (info) => info.mode & 0o777,
      () => undefined
    )
    await writeFile(temp, content, 'utf8')
    if (mode !== undefined) await chmod(temp, mode)
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

/**
 * `readFile(…, 'utf8')` is lossy: a UTF-16 or GBK file comes back with
 * replacement characters, and writing that string back rewrites every byte.
 */
function decodeText(raw: Buffer, target: string): string {
  const text = raw.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(raw))
    throw new ToolError(`${target} 不是 UTF-8 文本，不会写回；先转码成 UTF-8 再改。`)
  return text
}

/** The only index of `needle`, -1 when absent; repeated text is an error, not a guess. */
function uniqueAt(haystack: string, needle: string): number {
  const first = haystack.indexOf(needle)
  if (first < 0) return -1
  if (haystack.indexOf(needle, first + 1) >= 0)
    throw new ToolError('这段原文出现了不止一次，改成更长的一段再试。')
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
  if (!old) throw new ToolError('old 不能为空。')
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
  throw new ToolError('文件里找不到这段原文，先 read 一下确认。')
}

async function write(root: string, args: { path: string; content: string }) {
  const target = requiredString(args as Record<string, unknown>, 'path')
  const content = requiredString(args as Record<string, unknown>, 'content')
  const resolved = await writableInside(root, target)
  const file = resolved.full
  await mkdir(dirname(file), { recursive: true })
  await writeAtomic(file, content)
  const lines = content.split('\n').length
  return `写入 ${show(resolved.root, file)}（${lines} 行）`
}

async function edit(root: string, args: { path: string; old: string; new: string }) {
  const target = requiredString(args as Record<string, unknown>, 'path')
  const old = requiredString(args as Record<string, unknown>, 'old')
  const replacement = requiredString(args as Record<string, unknown>, 'new')
  const resolved = await existingInside(root, target)
  const file = resolved.full
  const info = await stat(file)
  if (!info.isFile()) throw new ToolError(`这不是文件：${target}`)
  if (info.size > MAX_MUTATION_BYTES) throw new ToolError('文件太大，无法安全修改。')
  const text = decodeText(await readFile(file), target)
  await writeAtomic(file, applyEdit(text, old, replacement))
  return `改好 ${show(resolved.root, file)}`
}

const MAX_PREVIEW = 16_000

export interface MutationPreview {
  text: string
  /** Hash of the complete path and before/after state, never the truncated text. */
  fingerprint: string
}

function mutationFingerprint(
  canonicalPath: string,
  beforeExists: boolean,
  before: string,
  after: string
): string {
  return createHash('sha256')
    .update(JSON.stringify({ canonicalPath, beforeExists, before, after }))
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
      throw new ToolError('新内容太大，无法安全生成修改预览。')
    const resolved = await writableInside(root, target)
    const info = await lstat(resolved.full).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (info && !info.isFile()) throw new ToolError(`这不是文件：${target}`)
    if (info && info.size > MAX_MUTATION_BYTES)
      throw new ToolError('文件太大，无法安全生成修改预览。')
    const before = info ? decodeText(await readFile(resolved.full), target) : ''
    return {
      shown: show(resolved.root, resolved.full),
      canonical: resolved.full,
      exists: !!info,
      before,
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
      throw new ToolError('文件太大，无法安全生成修改预览。')
    const before = decodeText(await readFile(resolved.full), target)
    if (Buffer.byteLength(replacement, 'utf8') > MAX_MUTATION_BYTES)
      throw new ToolError('替换内容太大，无法安全生成修改预览。')
    return {
      shown: show(resolved.root, resolved.full),
      canonical: resolved.full,
      exists: true,
      before,
      after: applyEdit(before, old, replacement)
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
    fingerprint: mutationFingerprint(state.canonical, state.exists, state.before, state.after)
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
  return mutationFingerprint(state.canonical, state.exists, state.before, state.after)
}

export interface ToolResult {
  ok: boolean
  text: string
}

export async function runTool(
  root: string,
  name: string,
  args: Record<string, unknown>,
  expectedFingerprint?: string
): Promise<ToolResult> {
  try {
    if (expectedFingerprint && mutates(name)) {
      let current: string
      try {
        current = await currentFingerprint(root, name, args)
      } catch {
        throw new ToolError('文件在审批后发生变化，已取消写入。请重新读取并请求修改。')
      }
      if (current !== expectedFingerprint)
        throw new ToolError('文件在审批后发生变化，已取消写入。请重新读取并请求修改。')
    }
    switch (name) {
      case 'ls':
        return { ok: true, text: await ls(root, args as { path?: string }) }
      case 'read':
        return { ok: true, text: await read(root, args as { path: string }) }
      case 'grep':
        return { ok: true, text: await grep(root, args as { pattern: string }) }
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

export const mutates = (name: string) => TOOL_SPECS.find((spec) => spec.name === name)?.mutates ?? false
