import { open, readFile, readdir, stat } from 'node:fs/promises'
import type {
  DocEntry,
  DocFile,
  DocIndex,
  DocListing,
  DocProbe,
  DocTextFile,
  Project
} from '../shared/types.ts'
import { normalizeDocPath } from '../shared/docRef.ts'
import { SKIP_DIRS, showPath, walkFiles } from './fileWalk.ts'
import { sha256File, sha256Hex } from './hashing.ts'
import {
  TOO_LARGE,
  binaryKindOf,
  maxBytesOf,
  mimeOf,
  readHead
} from './docKind.ts'
import { docTokens, docUrl } from './docProtocol.ts'
import { decodeBytes } from './textEncoding.ts'
import { MAX_BYTES, MAX_FILES, ToolError, existingInside } from './tools.ts'

/**
 * Reading a project file for the file view. The bounds are the tools' own
 * (`resolveInside` / `existingInside`): nothing outside the project is
 * reachable, symlinks are resolved before the check, and a file too large to
 * decode is refused here rather than after a wasted read. No Electron: the
 * IPC layer supplies the project list and this stays testable.
 */

/** The read tool's own ceiling; decoding 20 MB only to throw it away is waste. */
const MAX_READ_BYTES = 2_000_000
/** Enough of a big file to see a binary signature, and cheap to read. */
const SNIFF_BYTES = 8 * 1024
/** The longest multi-byte sequence in UTF-8 or GB18030. */
const MAX_CHAR_BYTES = 4
/** Same count as the ls tool, so the page and the model see the same listing. */
const MAX_ENTRIES = 300

/**
 * A project's folder as the document reader sees it. The list comes from the
 * settings store, never from the renderer, so a path the window invents cannot
 * become a root. A project whose folder moved or was removed is an error the
 * reader can act on, not a silent empty page.
 */
export async function projectRootOf(
  projects: readonly Project[],
  projectId: string
): Promise<string> {
  const project = projects.find((item) => item.id === projectId)
  if (!project) throw new ToolError('当前文件夹不在项目列表里，重新加入项目')
  try {
    // existingInside canonicalises the root and proves it is still a folder.
    return (await existingInside(project.root, '.')).root
  } catch {
    throw new ToolError('项目文件夹不在了，重新加入项目')
  }
}

/**
 * Whether a file's opening bytes decode as text, read through a handle so a
 * file that is too big to open is never loaded whole.
 *
 * A multi-byte character can straddle the end of the chunk, so the tail is
 * trimmed up to one character's width before giving up: a cut character is
 * evidence of where the chunk ended, not of binary content.
 */
async function firstChunkIsText(full: string): Promise<boolean> {
  const handle = await open(full, 'r')
  try {
    const chunk = Buffer.alloc(SNIFF_BYTES)
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, 0)
    for (let cut = 0; cut < MAX_CHAR_BYTES && cut <= bytesRead; cut += 1) {
      if (decodeBytes(chunk.subarray(0, bytesRead - cut))) return true
    }
    return false
  } finally {
    await handle.close()
  }
}

/**
 * The decode-and-normalise half of `doc:read`. The offsets a locator stores
 * are offsets in `text`, so the bytes are decoded once and their line endings
 * folded to `\n` here; a CRLF file and its LF twin must read as the same
 * document.
 */
async function readTextFile(full: string, size: number, path: string): Promise<DocTextFile> {
  if (size > MAX_READ_BYTES) {
    // A PDF, an image or an archive over the ceiling is not a text file that
    // happens to be large; telling the reader to shrink it sends them off to
    // make a file this view still cannot open. Only text gets the size answer.
    if (!(await firstChunkIsText(full))) {
      throw new ToolError(`这不是文本文件：${path}`)
    }
    throw new ToolError(TOO_LARGE)
  }
  const decoded = decodeBytes(await readFile(full))
  if (!decoded) throw new ToolError(`这不是文本文件：${path}`)
  // `decodeBytes` leaves the file's own line endings alone (a write round trip
  // depends on that); a document position does not, so the view's text is
  // normalised once here.
  const whole = decoded.text.replace(/\r\n/g, '\n')
  const truncated = whole.length > MAX_BYTES
  const text = truncated ? whole.slice(0, MAX_BYTES) : whole
  return {
    kind: 'text',
    text,
    encoding: decoded.encoding,
    // The hash names this exact text, so a locator resolved against it can say
    // whether the file changed without reading the bytes again.
    hash: await sha256Hex(Buffer.from(text, 'utf8')),
    bytes: size,
    truncated
  }
}

/**
 * `doc:read`: text, a PDF, or an image. Classification happens before a text
 * decode, so a 30 MB PDF is not read as if it were text and then refused; its
 * bytes are hashed as a stream and only a token and a URL travel to the
 * renderer. The containment check is the same one every tool uses, on every
 * call — a token names a file, never a path the window supplied.
 */
export async function readDocFile(
  root: string,
  path: string,
  projectId: string
): Promise<DocFile> {
  const resolved = await existingInside(root, path)
  const info = await stat(resolved.full)
  if (!info.isFile()) throw new ToolError(`这不是文件：${path}`)
  const binary = binaryKindOf(path, await readHead(resolved.full))
  if (!binary) return readTextFile(resolved.full, info.size, path)
  if (info.size > maxBytesOf(binary)) throw new ToolError(TOO_LARGE)
  const mime = mimeOf(binary, path)
  const hash = await sha256File(resolved.full)
  // One token while the file is open; the URL's `v` names this exact content.
  const token = docTokens.issue({ projectId, path: normalizeDocPath(path), mime })
  return { kind: binary, mime, hash, bytes: info.size, url: docUrl(token, hash) }
}

/**
 * One directory of a project, for the rail's file popover. Hidden names and the
 * folders every project has but nobody browses are not listed, symlinks are not
 * either (the walk never follows one), and `total` counts what survives the
 * filter so the popover can say `300 / 1234` without a second call.
 */
export async function listProjectDir(root: string, path: string): Promise<DocListing> {
  const resolved = await existingInside(root, path)
  if (!(await stat(resolved.full)).isDirectory())
    throw new ToolError(`这不是文件夹：${path}`)
  const entries = await readdir(resolved.full, { withFileTypes: true })
  const visible = entries.filter(
    (entry) =>
      !entry.name.startsWith('.') &&
      !entry.isSymbolicLink() &&
      !(entry.isDirectory() && SKIP_DIRS.has(entry.name))
  )
  // Directories first, then by name — the same order the ls tool produces.
  visible.sort(
    (a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name)
  )
  const listing: DocEntry[] = visible.slice(0, MAX_ENTRIES).map((entry) => ({
    name: entry.name,
    kind: entry.isDirectory() ? 'dir' : 'file'
  }))
  const relative = showPath(resolved.root, resolved.full)
  return {
    // The renderer keys a directory by '' for the root, exactly like openDir.
    path: relative === '.' ? '' : relative,
    entries: listing,
    total: visible.length
  }
}

/**
 * Every file under a project root, for ⌘P. One walk with the tools' own bounds:
 * SKIP_DIRS, dot names at any level, symlinks, and the same MAX_FILES cap. The
 * order is the walk's (names sorted per directory, depth first), so a capped
 * index is the first 4000 in a predictable order rather than an arbitrary cut.
 */
export async function indexProjectFiles(root: string): Promise<DocIndex> {
  const files: string[] = []
  const summary = await walkFiles({
    root,
    from: root,
    maxFiles: MAX_FILES,
    onFile: (_full, rel) => {
      // The walk skips hidden folders; a dotfile at a visible level is hidden
      // too, exactly as find treats it.
      if (rel.split('/').some((part) => part.startsWith('.'))) return
      files.push(rel)
    }
  })
  return { files, capped: summary.capped }
}

/**
 * Whether each path names a file, a folder, or nothing. A click asks this
 * before it opens anything, so an error is not worth reporting: a path outside
 * the project is as unopenable as one that is gone, and both answer `missing`.
 */
export async function probeProjectPaths(
  root: string,
  paths: readonly string[]
): Promise<DocProbe[]> {
  return Promise.all(
    paths.map(async (path) => {
      try {
        const resolved = await existingInside(root, path)
        const info = await stat(resolved.full)
        if (info.isDirectory()) return { path, kind: 'dir' as const }
        if (info.isFile()) return { path, kind: 'file' as const }
        return { path, kind: 'missing' as const }
      } catch {
        return { path, kind: 'missing' as const }
      }
    })
  )
}
