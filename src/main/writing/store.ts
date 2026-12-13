/**
 * Manuscripts on disk: listing a project's folders, reading one, creating one,
 * saving one, and deciding which files an `aside://manuscript` request may serve.
 *
 * A manuscript is one folder inside its project (`<root>/文稿/<folder>/`), so it
 * belongs to the reader the way every other file there does: visible in Finder,
 * backupable, committable. This module owns every read and write of it; IPC
 * (`ipc.ts`) owns the dialogs and the export command, and neither imports the
 * other's Electron bits.
 *
 * Two rules matter more than the code:
 *
 * - A save is atomic and validated. `atomicJson` writes a temp file and renames
 *   it, so a crash mid-save leaves the previous version on disk, never half a
 *   file. Nothing is written before the document has been checked against the
 *   shared schema, and a version this build does not know is refused *before*
 *   any write: overwriting a newer manuscript with an old build would lose the
 *   reader's writing, which is the one thing this app must not do.
 * - A name is never taken from another manuscript. Two windows creating at the
 *   same moment cannot both win: the folder is created exclusively (`mkdir`
 *   without `recursive`) and a name that already exists is stepped over.
 */
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inside } from '../docProtocol.ts'
import { readJSONFile, writeJSONFile } from '../atomicJson.ts'
import { SCHEMA_VERSION, validateFile, type ManuscriptFile, type Reference } from '../../shared/writing/schema/json.ts'
import { repairDocumentIds } from '../../shared/writing/schema/ids.ts'
import {
  MANUSCRIPTS_DIR,
  UNTITLED,
  emptyDocument,
  titleOf,
  uniqueFolderName,
  wordCount,
  type DocumentJson,
  type ManuscriptSummary
} from '../../shared/writing/manuscripts.ts'

/** A manuscript as the window receives it, with the bytes read off disk. */
export interface ManuscriptRecord {
  projectId: string
  folder: string
  title: string
  /** Absolute path of the manuscript folder; the view's assets URL is built from it. */
  path: string
  document: ManuscriptFile
  references: Reference[]
  assets: string[]
  updatedAt: number
}

/** Which status a read ended in; the view shows each one differently. */
export type ManuscriptRead =
  | { status: 'missing' }
  | { status: 'version'; found: unknown }
  | {
      status: 'invalid'
      problems: Array<{ path: string; message: string }>
      /** The file is readable; the editor opens it so the problem can be fixed. */
      record: ManuscriptRecord
    }
  | { status: 'ready'; record: ManuscriptRecord }

/** A folder name may hold anything but a separator; it is the reader's title. */
export function safeFolderName(raw: string): string {
  const name = String(raw ?? '')
    .split(/[\\/]/)
    .join(' ')
    .trim()
    // A leading dot would hide the folder from the reader's own Finder.
    .replace(/^\.+/, '')
  if (!name || name === '.' || name === '..') return UNTITLED
  return name.slice(0, 64)
}

/** The folder every manuscript of a project lives in. */
export function manuscriptsDir(root: string): string {
  return join(root, MANUSCRIPTS_DIR)
}

/** One manuscript's folder; the path is checked against the project again. */
export function manuscriptPath(root: string, folder: string): string {
  const name = safeFolderName(folder)
  const full = join(manuscriptsDir(root), name)
  if (!inside(manuscriptsDir(root), full)) throw new Error(`文稿路径跑到项目外面了：${folder}`)
  return full
}

function documentPath(dir: string): string {
  return join(dir, 'document.json')
}

function referencesPath(dir: string): string {
  return join(dir, 'references.json')
}

export function assetsDir(dir: string): string {
  return join(dir, 'assets')
}

/** The `assets/` names of one manuscript, sorted; missing folder reads empty. */
export async function listAssets(dir: string): Promise<string[]> {
  try {
    const names = await readdir(assetsDir(dir))
    return names.filter((name) => !name.startsWith('.')).sort()
  } catch {
    return []
  }
}

/**
 * Every manuscript of one project, read for the list's columns.
 *
 * A folder without a readable `document.json` is not a manuscript (it may be a
 * folder the reader made by hand), so it is skipped here rather than shown as a
 * row that cannot be opened. The title and word count come from the document
 * itself, so the list says what the manuscript says.
 */
export async function listManuscripts(root: string, projectId: string): Promise<ManuscriptSummary[]> {
  const base = manuscriptsDir(root)
  let names: string[]
  try {
    const entries = await readdir(base, { withFileTypes: true })
    names = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name)
  } catch {
    return []
  }
  const rows: ManuscriptSummary[] = []
  for (const folder of names) {
    const dir = join(base, folder)
    try {
      const file = await readJSONFile<ManuscriptFile | null>(documentPath(dir), null)
      if (!file) continue
      const info = await stat(documentPath(dir))
      rows.push({
        projectId,
        folder,
        title: titleOf(file.doc as DocumentJson, folder),
        words: wordCount(file.doc as DocumentJson),
        updatedAt: info.mtimeMs
      })
    } catch {
      // Broken JSON or an unreadable folder: a list row would be a page that
      // cannot open. The view says what is wrong when the reader opens it.
    }
  }
  return rows
}

/**
 * One manuscript, read and checked.
 *
 * The order of the checks is the point: the file is parsed, its version is
 * compared to the one this build writes, and only then is the document decoded
 * against the schema. A version this build does not know stops here — the
 * editor is not opened on it, because saving would rewrite the file in an older
 * shape.
 */
export async function readManuscript(
  root: string,
  folder: string,
  projectId = ''
): Promise<ManuscriptRead> {
  const dir = manuscriptPath(root, folder)
  let file: ManuscriptFile
  try {
    file = await readJSONFile<ManuscriptFile>(documentPath(dir), null as unknown as ManuscriptFile)
  } catch (error) {
    // Corrupt JSON is not a missing manuscript: the reader has to be told the
    // file is there and unreadable instead of being offered a new document.
    throw new Error(
      `document.json 损坏：${folder}（${(error as Error).message}）；改好或换一份再打开`
    )
  }
  if (!file) return { status: 'missing' }
  if (file.schemaVersion !== SCHEMA_VERSION) {
    return { status: 'version', found: file.schemaVersion }
  }
  // A file from an older build or an importer can be missing the ids the schema
  // requires. Repairing here, before validation, is what keeps such a document
  // openable and saveable: the alternative was a read-only page and a banner of
  // `doc.content[9]` paths nobody can act on. The first save writes the ids.
  const repaired = repairDocumentIds(file.doc as DocumentJson)
  if (repaired.changed) file = { ...file, doc: repaired.doc }
  const references = await readJSONFile<Reference[]>(referencesPath(dir), [])
  const assets = await listAssets(dir)
  const result = validateFile(file, references, new Set(assets))
  const info = await stat(documentPath(dir)).catch(() => ({ mtimeMs: Date.now() }))
  const record: ManuscriptRecord = {
    projectId,
    folder: safeFolderName(folder),
    title: titleOf(file.doc as DocumentJson, safeFolderName(folder)),
    path: dir,
    document: file,
    references,
    assets,
    updatedAt: info.mtimeMs
  }
  if (!result.ok) return { status: 'invalid', problems: result.errors, record }
  return { status: 'ready', record }
}

/**
 * One `aside://manuscript` request resolved to the file it names, or undefined
 * when it names nothing this app serves.
 *
 * `rootOf` answers a project's folder from the project id the URL carries; a
 * project that is gone, or a path that leaves the manuscript's `assets/`, is
 * the same "nothing" as a file that was deleted.
 */
export async function resolveAssetUrl(
  rootOf: (projectId: string) => Promise<string>,
  url: URL
): Promise<{ path: string; mime: string } | undefined> {
  // `/＜projectId＞/＜folder＞/assets/＜name＞`: the renderer chose neither the
  // project's folder nor the manuscript's; both are looked up again here.
  let segments: string[]
  try {
    segments = url.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part))
  } catch {
    return undefined
  }
  if (segments.length < 4) return undefined
  const [projectId, folder, ...rest] = segments
  let root: string
  try {
    root = await rootOf(projectId)
  } catch {
    return undefined
  }
  const full = assetPathOf(root, folder, rest.join('/'))
  if (!full) return undefined
  try {
    const info = await stat(full)
    if (!info.isFile()) return undefined
  } catch {
    return undefined
  }
  return { path: full, mime: contentTypeOf(full) }
}

/** An image's MIME, from its extension; only the kinds a manuscript stores. */
export function contentTypeOf(full: string): string {
  const name = full.slice(full.lastIndexOf('/') + 1).toLowerCase()
  const ext = name.slice(name.lastIndexOf('.') + 1)
  const known: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    avif: 'image/avif'
  }
  return known[ext] ?? 'application/octet-stream'
}

/**
 * Creates a manuscript folder and returns it. The name is chosen here, once,
 * and the folder is created exclusively: a name that appears between listing
 * and creating is stepped over instead of being written into.
 */
export async function createManuscript(root: string, projectId: string): Promise<ManuscriptRecord> {
  const dir = manuscriptsDir(root)
  await mkdir(dir, { recursive: true })
  let folder = ''
  let full = ''
  for (;;) {
    const taken = await readdir(dir)
    folder = uniqueFolderName(taken)
    full = join(dir, folder)
    try {
      // Not recursive: `EEXIST` is exactly the race this loop answers.
      await mkdir(full)
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  const document = emptyDocument() as ManuscriptFile
  await writeJSONFile(documentPath(full), document)
  await writeJSONFile(referencesPath(full), [])
  await mkdir(assetsDir(full), { recursive: true })
  const info = await stat(documentPath(full))
  return {
    projectId,
    folder,
    title: folder,
    path: full,
    document,
    references: [],
    assets: [],
    updatedAt: info.mtimeMs
  }
}

export interface SaveManuscriptInput {
  folder: string
  document: ManuscriptFile
  references?: Reference[]
}

/**
 * Writes one manuscript. The document and its references are validated first
 * and refused if they cannot be read back — a save that would make the file
 * unopenable must fail loudly, not replace a good version with a bad one.
 *
 * The folder is never created here: saving into a folder the reader deleted
 * outside the app must not quietly bring it back. `ENOENT` says so.
 */
export async function saveManuscript(root: string, input: SaveManuscriptInput): Promise<{ title: string; updatedAt: number }> {
  const dir = manuscriptPath(root, input.folder)
  const document = input.document
  if (document?.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`这份文稿的版本是 ${String(document?.schemaVersion)}，当前版本只能保存 ${SCHEMA_VERSION}`)
  }
  // The folder has to be there. `writeJSONFile` creates parents, so without
  // this a save into a folder the reader deleted outside the app would quietly
  // bring back an empty manuscript folder.
  if (!(await manuscriptExists(root, input.folder))) {
    throw new Error(`文稿文件夹不在了：${input.folder}`)
  }
  // A newer file on disk is never overwritten by this build: the editor should
  // not have opened it, and if it somehow did, the reader's words from that
  // build are the ones worth keeping.
  const stored = await readJSONFile<ManuscriptFile | null>(documentPath(dir), null).catch(() => null)
  if (stored && stored.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(
      `磁盘上的文稿是版本 ${String(stored.schemaVersion)}，这一版不能覆盖它`
    )
  }
  // One item per id, in first-seen order: the editor appends a reference when
  // it is cited, and citing the same paper in three places is one entry, not
  // three. Deduplicated here rather than in the editor, so a hand-edited
  // `references.json` that repeats an id is repaired by the next save.
  const incoming = input.references ?? (await readJSONFile<Reference[]>(referencesPath(dir), []))
  const seen = new Set<string>()
  const references = incoming.filter((reference) => {
    if (!reference || typeof reference !== 'object') return false
    const id = String(reference.id ?? '')
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
  const result = validateFile(document, references)
  // Warnings are not a reason to refuse a save: the editor is allowed to hold a
  // heading without an id until the reader writes into it. Errors are.
  if (!result.ok) {
    const first = result.errors[0]
    throw new Error(`文稿有 ${result.errors.length} 处错误，先修好再保存：${first.message}`)
  }
  await writeJSONFile(documentPath(dir), document)
  await writeJSONFile(referencesPath(dir), references)
  const info = await stat(documentPath(dir))
  return { title: titleOf(document.doc as DocumentJson, input.folder), updatedAt: info.mtimeMs }
}

/** Whether a folder still holds a manuscript; the view asks before saving. */
export async function manuscriptExists(root: string, folder: string): Promise<boolean> {
  try {
    const info = await stat(documentPath(manuscriptPath(root, folder)))
    return info.isFile()
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

/** The extension a pasted image is stored under, from its MIME type. */
const EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/avif': 'avif'
}

export function assetExtension(mime: string, name = ''): string {
  // The MIME type is what the bytes are; the file name only answers when the
  // clipboard did not say (a generic `application/octet-stream`).
  const byMime = EXTENSION[String(mime ?? '').toLowerCase()]
  if (byMime) return byMime
  const dot = name.lastIndexOf('.')
  const byName = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  return /^[a-z0-9]{1,5}$/.test(byName) ? byName : 'bin'
}

/**
 * Stores one pasted image inside the manuscript and answers the `src` to put in
 * the document: `assets/<content hash>.<ext>`.
 *
 * The name is the hash, so the same picture pasted twice is one file and a
 * document can never point at a name that a later paste overwrites.
 */
export async function saveAsset(
  root: string,
  folder: string,
  hash: string,
  mime: string,
  bytes: Uint8Array,
  /** The reader's file name, for an extension the MIME does not name. */
  fileName = ''
): Promise<string> {
  const dir = manuscriptPath(root, folder)
  const target = assetsDir(dir)
  await mkdir(target, { recursive: true })
  const name = `${hash}.${assetExtension(mime, fileName)}`
  await writeFile(join(target, name), bytes)
  return `assets/${name}`
}

/**
 * Whether an `aside://manuscript` path may be served.
 *
 * `path` is relative to the manuscript folder and already URL-decoded; `..`,
 * absolute paths, NUL bytes and backslash tricks are refused before anything
 * touches the disk, and the resolved path is checked against the folder again
 * so a symlink cannot lead out of it either. `null` means no.
 */
export function assetPathOf(root: string, folder: string, path: string): string | null {
  const raw = String(path ?? '')
  if (!raw || raw.includes('\u0000')) return null
  // Split on one separator, not a run: `assets//a.png` is a spelling nothing
  // here writes, and accepting it would mean two addresses for one file.
  const parts = raw.split(/[\\/]/)
  if (parts.some((part) => part === '' || part === '..' || part === '.')) return null
  if (parts[0] !== 'assets') return null
  const base = manuscriptPath(root, folder)
  const full = join(base, ...parts)
  return inside(assetsDir(base), full) ? full : null
}

