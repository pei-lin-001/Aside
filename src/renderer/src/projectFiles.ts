/**
 * What kind of file a project path names, and which paths a reader can click.
 *
 * The renderer choice is never made from the contents: a `.txt` that happens to
 * look like markdown is still shown line by line. Markdown turns `#`, `-` and
 * `|` into headings, lists and tables, so reading a log or a `.env` through the
 * markdown pipeline would show the reader something other than the file.
 *
 * The path detection below is deliberately strict. Nothing here asks the disk
 * whether a path exists — `doc:probe` answers that on the click (2.1), so an
 * answer never pays a round trip to render and never reflows when one returns;
 * a wrong guess costs one `文件不在了`. Every rule is there to remove something
 * ordinary prose is full of.
 */

import type { BundledLanguage } from 'shiki'
import type { MessageNode, ToolCall, WireToolCall } from '../../shared/types'

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx'])

/**
 * Shiki's language per extension. A name that is not here is plain text: a
 * grammar guessed wrong is worse than no colour, and every entry is a language
 * shiki bundles, so highlighting never has to reach the network.
 */
const LANG_EXTENSIONS: Record<string, BundledLanguage> = {
  ts: 'ts',
  tsx: 'tsx',
  js: 'js',
  jsx: 'jsx',
  py: 'python',
  rs: 'rust',
  go: 'go',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  kt: 'kotlin',
  scala: 'scala',
  sql: 'sql',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  css: 'css',
  scss: 'scss',
  html: 'html',
  xml: 'xml',
  vue: 'vue',
  svelte: 'svelte',
  csv: 'csv',
  log: 'log',
  diff: 'diff',
  patch: 'diff'
}

/** Lowercase extension without the dot; '' for a name with none (a dotfile is not an extension). */
export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).slice(path.lastIndexOf('\\') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export function markdownFile(path: string): boolean {
  return MARKDOWN_EXTENSIONS.has(extensionOf(path))
}

/** The shiki language for a path, or `text` when the extension is unknown. */
export function codeLang(path: string): BundledLanguage | 'text' {
  return LANG_EXTENSIONS[extensionOf(path)] ?? 'text'
}

/** A path found in running text: where it is, and what a click would open. */
export interface PathMention {
  /** Project-relative, without a leading `./` and without a trailing `/`. */
  path: string
  /** Offsets in the text node, so only the path itself becomes a link. */
  start: number
  end: number
  /** The reader wrote `docs/`: the click is a folder. */
  dir: boolean
}

/** A place in the project a tool row was pointed at. */
export interface ToolTarget {
  /** Project-relative; '' is the project root the page keys it by. */
  path: string
  /** What the tool asked for; the click still lets the main process decide. */
  kind: 'file' | 'dir'
}

/** One text node can mention a lot of paths; a log pasted into an answer cannot. */
const MAX_MENTIONS = 40
/** Nothing in a project has a path this long that is worth a link. */
const MAX_PATH = 200

/**
 * Where a mention ends. Whitespace and punctuation, ASCII and full-width: a
 * sentence puts `，` or `）` right against the path. `*`, `?`, `\` and `~` stay
 * inside the mention on purpose — they are how one is refused (a glob such as
 * `a` + slash + `**` + slash + `x.ts`), and splitting on them would leave
 * `a/` looking like a folder.
 */
const BREAKS = new Set(
  '!"#$%&\'()+,:;<=>@[]^`{|}' + '。，、；：？！…—～·「」『』【】〔〕（）《》〈〉“”‘’　'
)

const isBreak = (char: string): boolean => BREAKS.has(char) || /\s/.test(char)

/** The rules every clickable path obeys, however it was written. */
function openable(path: string): boolean {
  if (path === '' || path.length > MAX_PATH) return false
  // A URL, an absolute path or a glob names something other than a project file.
  if (path.includes('://')) return false
  if (path.startsWith('/') || path.startsWith('~')) return false
  if (/[\\*?]/.test(path)) return false
  return !path.split('/').includes('..')
}

/**
 * The last segment ends in an extension: 1–8 letters or digits that start with
 * a letter. `README.md` is a place; `src/main`, `and/or` and `24/7` are words,
 * and a number after the dot (`3.14`, `v1.2.3`) is a version.
 */
function looksLikeFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return false
  const extension = name.slice(dot + 1)
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,7}$/.test(extension)) return false
  // `e.g` and `a.c`: one character either side of the dot is an abbreviation or
  // the end of a sentence far more often than it is a file, and prose is full
  // of them (`e.g.` is in half the answers a model writes).
  return !(extension.length === 1 && name.length === 3)
}

/**
 * One candidate cut out of the text, as the rules see it. `start`/`end` are
 * where its label sits, so the anchor underlines what the reader wrote (`./a.md`
 * or `docs/`) and the href carries the normalized path.
 */
function mentionAt(written: string, start: number, end: number): PathMention | undefined {
  let path = written
  while (path.startsWith('./')) path = path.slice(2)
  if (path === '') return undefined
  const dir = path.endsWith('/')
  if (dir) path = path.replace(/\/+$/, '')
  if (!openable(path)) return undefined
  if (!dir && !looksLikeFile(path)) return undefined
  return { path, start, end, dir }
}

/**
 * How much of a run's first segment is Chinese prose glued to an ASCII path.
 *
 * `见src/a.ts` and `用entropy.py` are a word and a path in one segment (no `/`
 * between them), so the path starts at the first ASCII character. A first
 * segment that is Chinese throughout (`归档/NOBLE说明.md`) or that starts with
 * ASCII (`NOBLE说明.md`) is a name and is kept whole.
 */
function prosePrefixLength(run: string): number {
  if (run.charCodeAt(0) <= 0x7f) return 0
  const slash = run.indexOf('/')
  const first = slash < 0 ? run : run.slice(0, slash)
  let at = 0
  while (at < first.length && first.charCodeAt(at) > 0x7f) at++
  return at > 0 && at < first.length ? at : 0
}

/**
 * One run of non-break characters, or nothing when it is not a path.
 *
 * A run that starts with a non-ASCII character may be a Chinese file name
 * (`想法和思路.md`), but only when something delimits its left edge: whitespace
 * or punctuation, which is how a name is written into a sentence
 * (`打开「想法和思路.md」`, `见 归档/NOBLE说明.md`). A run glued to the prose
 * before it is not guessed at: `见想法和思路.md` keeps the old rule and only
 * its ASCII tail can link (`见src/a.ts` → `src/a.ts`). The very start of the
 * text counts as glued, because `见想法和思路.md` and `想法和思路.md` are the
 * same run there.
 */
function mentionIn(text: string, start: number, end: number): PathMention | undefined {
  // A full stop ends the sentence, not the path: `see src/a.ts.` names a file.
  while (end > start && text[end - 1] === '.') end--
  if (end <= start) return undefined
  if (text.charCodeAt(start) > 0x7f) {
    const run = text.slice(start, end)
    if (start > 0 && isBreak(text[start - 1])) {
      // A word and a path in one segment: the Chinese is prose, the path is
      // what follows it, and only that can be a file.
      const cut = prosePrefixLength(run)
      if (cut > 0) {
        const tail = mentionAt(run.slice(cut), start + cut, end)
        if (tail) return tail
      }
      const whole = mentionAt(run, start, end)
      if (whole) return whole
    }
    // The old rule: what follows the Chinese may still be an ASCII path.
    while (start < end && text.charCodeAt(start) > 0x7f) start++
    if (start >= end) return undefined
  }
  return mentionAt(text.slice(start, end), start, end)
}

/**
 * A path written as inline code, where the backticks say where the name begins
 * and ends: `` `想法和思路.md` `` needs no delimiter and may be Chinese
 * throughout. Whitespace is the one thing they do not bound — it makes a
 * command (`npm run build -- src/a.ts`), not a name, so nothing is linked.
 */
export function codePath(text: string): PathMention | undefined {
  if (/\s/.test(text)) return undefined
  return mentionAt(text, 0, text.length)
}

/**
 * Every path mentioned in one run of text, in reading order.
 *
 * Runs are cut at whitespace and punctuation, never across a line, and a run
 * only survives if its last segment has an extension or it ends in `/`. A
 * Chinese name is taken whole only where the text delimits it; inline code has
 * no such doubt and goes through `codePath` instead.
 */
export function findPathMentions(text: string): PathMention[] {
  const mentions: PathMention[] = []
  let at = 0
  while (at < text.length && mentions.length < MAX_MENTIONS) {
    while (at < text.length && isBreak(text[at])) at++
    let end = at
    while (end < text.length && !isBreak(text[end])) end++
    if (end > at) {
      const mention = mentionIn(text, at, end)
      if (mention) mentions.push(mention)
    }
    at = end
  }
  return mentions
}

/** The tools whose `args.path` is a place in the project, and what they name. */
const TOOL_PATH_KIND: Record<string, ToolTarget['kind']> = {
  read: 'file',
  write: 'file',
  edit: 'file',
  ls: 'dir',
  grep: 'dir',
  find: 'dir'
}

/** The `path` the model passed, still raw JSON in `node.wire`. */
function pathArgument(args: string): string | undefined {
  try {
    const value: unknown = JSON.parse(args || '{}')
    if (!value || typeof value !== 'object') return undefined
    const path = (value as { path?: unknown }).path
    return typeof path === 'string' ? path : undefined
  } catch {
    return undefined
  }
}

/**
 * Before `node.wire` a row kept only its pretty-printed arguments. `read` and
 * `ls` print exactly that one argument, so those two stay clickable; `grep`
 * prints `pattern · path · glob` and a file name may itself hold ` · `, so the
 * rest get no link rather than a guessed one.
 */
function legacyPath(row: ToolCall): string | undefined {
  return row.name === 'read' || row.name === 'ls' ? row.args : undefined
}

/** A project-relative spelling, with `.` folded to the page's key for the root. */
function relativePath(raw: string): string | undefined {
  let path = raw.trim()
  while (path.startsWith('./')) path = path.slice(2)
  if (path === '.' || path === '') return ''
  path = path.replace(/\/+$/, '')
  return openable(path) ? path : undefined
}

/**
 * The place each tool row of one answer was pointed at.
 *
 * The row's own `args` is a line written for the reader (`describeArgs`), not a
 * path: `grep` joins three fields with ` · `. The raw call in `node.wire` is
 * matched by `ToolCall.id`, which is the wire call's id, so the path comes from
 * the JSON the model actually sent.
 */
export function toolPaths(
  node: Pick<MessageNode, 'wire' | 'parts' | 'tools'>
): Record<string, ToolTarget> {
  const wire = new Map<string, WireToolCall>()
  for (const message of node.wire ?? []) {
    if (message.role !== 'assistant') continue
    for (const call of message.toolCalls ?? []) wire.set(call.id, call)
  }
  // Legacy nodes kept every call in one list; a node with parts has them there.
  const rows = node.parts?.length
    ? node.parts.flatMap((part) => (part.kind === 'tool' ? [part.call] : []))
    : node.tools ?? []
  const targets: Record<string, ToolTarget> = {}
  for (const row of rows) {
    const kind = TOOL_PATH_KIND[row.name]
    if (!kind) continue
    const call = wire.get(row.id)
    const raw = call ? pathArgument(call.args) : legacyPath(row)
    if (raw === undefined) continue
    const path = relativePath(raw)
    if (path !== undefined) targets[row.id] = { path, kind }
  }
  return targets
}
