/**
 * Importing a Word draft: the rules that decide *whether* and *where*, plus the
 * one function that puts a draft on disk.
 *
 * `import/docx/` reads a `.docx` into a manuscript, its pictures and its
 * warnings. That module knows nothing about projects, folders or the reader;
 * this one does, and it is the only place an import touches the disk. So the
 * rules an import has to answer — what a refused file says, what the folder is
 * called, what the list's placeholder row says — live here as pure functions
 * with a test, and the write below is the thin part that uses them.
 *
 * The project is not decided here: the window picks it the same way 新建 does
 * (`createManuscript` in the store) and names it in the request, so the list's
 * placeholder row can say which project the draft is landing in. This module is
 * handed a project id and writes inside it.
 *
 * Two rules this file exists to keep:
 *
 * - A failed import leaves nothing behind. The folder is built under a
 *   temporary name and renamed only once `document.json`, `references.json` and
 *   `assets/` are all written, so a corrupt or protected `.docx` never leaves
 *   half a manuscript the list would show and the editor could not open.
 * - The folder is created exclusively, exactly as 新建 does it: two windows
 *   importing at once pick different names instead of writing into one folder.
 */
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { writeJSONFile } from '../atomicJson.ts'
import { serializeManuscript } from '../../shared/writing/schema/json.ts'
import type { ImportPlaceholder } from '../../shared/types.ts'
import { manuscriptsDir } from './store.ts'
import { importDocx } from './import/docx/index.ts'

/** The one extension drafts are imported from. */
export const DOCX_EXTENSION = 'docx'

// ---------------------------------------------------------------------------
// Pure rules
// ---------------------------------------------------------------------------

export type DraftCheck = { kind: 'ok' } | { kind: 'refused'; reason: string }

/**
 * Whether a chosen path is one this app imports.
 *
 * Read from the extension rather than from the dialog's filter: a dragged file
 * never went through the dialog, and macOS hands over `.DOCX` as happily as
 * `.docx`. `.doc` is refused by name, because "save it as .docx first" is the
 * next step the reader needs, and a generic "not a .docx" would not say so.
 */
export function checkDraftPath(path: string): DraftCheck {
  const ext = extensionOf(path)
  if (ext === DOCX_EXTENSION) return { kind: 'ok' }
  if (ext === 'doc') return { kind: 'refused', reason: '`.doc` 是旧格式：在 Word 里另存为 `.docx` 再导入' }
  return { kind: 'refused', reason: '只能导入 `.docx` 文件' }
}

/**
 * The file's own name, without folders or extension: a title of last resort.
 *
 * Split on both separators rather than `basename` alone: a path a scenario or a
 * Windows build hands over can carry `\`, and `basename` on macOS would then
 * answer the whole path as one name.
 */
export function draftBaseName(path: string): string {
  const raw = String(path ?? '')
  const name = raw.slice(Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return (dot > 0 ? name.slice(0, dot) : name).trim()
}

/**
 * A folder name may hold anything but a separator, a control character, or a
 * leading dot — the last would hide the folder from the reader's own Finder.
 */
export function draftFolderBase(raw: string): string {
  const name = String(raw ?? '')
    .split(/[\\/]/)
    .join(' ')
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim()
  return name.slice(0, 64).trim()
}

/**
 * The folder a draft is written into.
 *
 * The document's own title is the folder, because that is what the reader sees
 * in Finder and in the list; an empty title falls back to the file name, so a
 * draft whose title node is empty does not land in 导入的文稿 while the file it
 * came from had a good name. A taken name gets ` 2`, ` 3`…, and the caller
 * still creates the folder exclusively: two windows read the same list.
 */
export function draftFolderName(input: {
  title: string
  /** The draft's file name; its extension is dropped, not kept in a folder name. */
  fileName: string
  taken: Iterable<string>
}): string {
  const base =
    draftFolderBase(input.title) || draftFolderBase(draftBaseName(input.fileName)) || '导入的文稿'
  const used = new Set(input.taken)
  if (!used.has(base)) return base
  for (let n = 2; ; n += 1) {
    const next = `${base} ${n}`
    if (!used.has(next)) return next
  }
}

/**
 * What the list's placeholder row says. The reader sees one line: the file
 * being read, and either that it is still going or why it stopped. No sentence
 * about what an import is.
 */
export function importRowText(placeholder: Pick<ImportPlaceholder, 'fileName' | 'error'>): {
  label: string
  state: 'running' | 'failed'
} {
  if (placeholder.error) return { label: placeholder.error, state: 'failed' }
  return { label: placeholder.fileName, state: 'running' }
}

function extensionOf(path: string): string {
  const raw = String(path ?? '')
  const name = raw.slice(Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

// ---------------------------------------------------------------------------
// Reading the draft and writing the folder
// ---------------------------------------------------------------------------

/** What one import produced, in the shape the window already reads. */
export interface ImportedManuscript {
  projectId: string
  folder: string
  title: string
  path: string
  /** How many pictures were written into `assets/`. */
  assets: number
  /** Chinese, already fit for the UI. */
  warnings: string[]
}

/**
 * Reads `<path>` as a draft and writes it into `<root>/文稿/<folder>/`.
 *
 * `folder` is left out on purpose: the name comes from the draft's own title,
 * so the caller cannot land two different drafts in one folder by naming it
 * twice.
 *
 * Throws a Chinese `Error` for everything that stops an import (a corrupt or
 * protected package, a `.doc` under another name, a disk that refused the
 * write); the message is what the reader is shown. Whatever was written is
 * removed again before the throw, so the folder either exists complete or not at
 * all.
 */
export async function importManuscript(
  root: string,
  projectId: string,
  path: string
): Promise<ImportedManuscript> {
  const check = checkDraftPath(path)
  if (check.kind === 'refused') throw new Error(check.reason)

  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await readFile(path))
  } catch {
    throw new Error(`读不了「${basename(path)}」：文件可能已被移走或没有权限`)
  }
  if (!bytes.length) throw new Error(`「${basename(path)}」是空文件`)

  // Reading happens before any folder exists: everything that can reject the
  // draft (encryption, a truncated zip, a package with no body) rejects it here.
  const imported = await importDocx(bytes, { revisions: 'suggest' })
  const document = serializeManuscript(imported.manuscript).document
  const title = titleOfDocument(document.doc) || draftBaseName(path)

  const parent = manuscriptsDir(root)
  await mkdir(parent, { recursive: true })
  // The fallback is the file's name without `.docx`: a folder called
  // `开题报告.docx` would be a manuscript whose own title reads like a file.
  const folder = await createFolderExclusively(parent, title, draftBaseName(path))
  const dir = join(parent, folder)
  // The staging directory is beside the real one, so the last step is a rename
  // inside one filesystem — never a copy that could half finish.
  const staging = join(parent, `.${folder}.${process.pid}.importing`)
  try {
    await rm(staging, { recursive: true, force: true })
    await mkdir(join(staging, 'assets'), { recursive: true })
    for (const asset of imported.assets) {
      // The importer names each picture `assets/<hash>.<ext>`; only the name
      // after `assets/` is written, and it is checked again here because a
      // document that points outside its folder must never be created.
      const name = asset.src.startsWith('assets/') ? asset.src.slice('assets/'.length) : ''
      if (!name || name.includes('/') || name.includes('\\') || name.startsWith('.'))
        throw new Error(`导入失败：图片路径不合法（${asset.src}）`)
      await writeFile(join(staging, 'assets', name), asset.data)
    }
    await writeJSONFile(join(staging, 'document.json'), document)
    await writeJSONFile(join(staging, 'references.json'), imported.manuscript.references)
    await rename(staging, dir)
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  return {
    projectId,
    folder,
    title,
    path: dir,
    assets: imported.assets.length,
    warnings: imported.warnings
  }
}

/**
 * Creates the draft's folder exclusively and answers its name.
 *
 * `mkdir` without `recursive` refuses an existing name with `EEXIST`, which is
 * exactly the race two windows are in; the loser re-reads the list and takes
 * the next number. Nothing is written into a folder this function did not make.
 */
async function createFolderExclusively(
  parent: string,
  title: string,
  fileName: string
): Promise<string> {
  for (;;) {
    const taken = await readdir(parent).catch(() => [] as string[])
    const folder = draftFolderName({ title, fileName, taken })
    try {
      await mkdir(join(parent, folder))
      return folder
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/** The title node's text, from the stored document JSON. */
function titleOfDocument(doc: unknown): string {
  let text = ''
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const item = node as { type?: string; text?: string; content?: unknown[] }
    if (item.type === 'text' && typeof item.text === 'string') text += item.text
    if (Array.isArray(item.content)) for (const child of item.content) visit(child)
  }
  const root = doc as { type?: string; content?: unknown[] } | null
  if (root?.type === 'title') visit(root)
  for (const child of root?.content ?? []) {
    const item = child as { type?: string } | null
    if (item?.type === 'title') {
      visit(child)
      break
    }
  }
  return text.replace(/\s+/g, ' ').trim()
}
