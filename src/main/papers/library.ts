import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type {
  PaperDoc,
  PaperMeta,
  PaperRecord,
  PaperTranslation,
  PaperUnit
} from '../../shared/paper.ts'
import { readJSONFile, writeJSONFile } from '../atomicJson.ts'
import { MAX_FILE_BYTES, MAX_PAGES, pickZipFiles, zipTarget } from './mineru.ts'
import { readZip } from './zip.ts'

/**
 * The paper library on disk: `userData/library/<paperId>/`.
 *
 * ```
 * <paperId>/source.pdf
 * <paperId>/mineru/<content_list>.json, layout.json, images/…
 * <paperId>/paper.json          the structured text
 * <paperId>/translation.json     block id → translation
 * <paperId>/meta.json            the row, plus what the job needs to resume
 * library/index.json             the list, rebuildable from meta.json
 * ```
 *
 * Everything is written through `atomicJson` (temp file, then rename) and the
 * index is derived data: deleting it costs one pass over the meta files, and a
 * crash between a meta write and an index write is repaired by the next read.
 */

export const INDEX_FILE = 'index.json'
const INDEX_VERSION = 1

/** The row the list shows, plus the job's own bookkeeping (never sent to the window). */
export interface StoredMeta extends PaperMeta {
  job?: {
    /** The MinerU batch, kept so a restart continues the same upload. */
    batchId?: string
    /** The step that was running; a `failed` paper resumes from here. */
    step?: 'parse' | 'translate'
    /** Total units of the current translation pass, for the progress bar. */
    units?: number
  }
}

interface StoredIndex {
  version: number
  papers: PaperMeta[]
}

/** The fields the window may see: the job's own state stays on disk. */
export function metaOf(stored: StoredMeta): PaperMeta {
  const { job: _job, ...meta } = stored
  return meta
}

export class PaperStore {
  private readonly libraryDir: string

  constructor(libraryDir: string) {
    this.libraryDir = libraryDir
  }

  /** `library/`; created on first write. */
  get root(): string {
    return this.libraryDir
  }

  paperDir(id: string): string {
    return join(this.libraryDir, safeId(id))
  }

  sourcePath(id: string): string {
    return join(this.paperDir(id), 'source.pdf')
  }

  mineruDir(id: string): string {
    return join(this.paperDir(id), 'mineru')
  }

  docPath(id: string): string {
    return join(this.paperDir(id), 'paper.json')
  }

  translationPath(id: string): string {
    return join(this.paperDir(id), 'translation.json')
  }

  metaPath(id: string): string {
    return join(this.paperDir(id), 'meta.json')
  }

  private indexPath(): string {
    return join(this.libraryDir, INDEX_FILE)
  }

  async readMeta(id: string): Promise<StoredMeta | null> {
    return readJSONFile<StoredMeta | null>(this.metaPath(id), null)
  }

  async writeMeta(meta: StoredMeta): Promise<void> {
    await writeJSONFile(this.metaPath(meta.id), meta)
    await this.touchIndex(metaOf(meta))
  }

  async readDoc(id: string): Promise<PaperDoc | null> {
    return readJSONFile<PaperDoc | null>(this.docPath(id), null)
  }

  async writeDoc(doc: PaperDoc): Promise<void> {
    await writeJSONFile(this.docPath(doc.paperId), doc)
  }

  async readTranslation(id: string): Promise<PaperTranslation> {
    const stored = await readJSONFile<PaperTranslation | null>(this.translationPath(id), null)
    return stored ?? { paperId: id, blocks: {}, tableHeaders: {}, model: '' }
  }

  async writeTranslation(translation: PaperTranslation): Promise<void> {
    await writeJSONFile(this.translationPath(translation.paperId), translation)
  }

  async readRecord(id: string): Promise<PaperRecord | null> {
    const meta = await this.readMeta(id).catch(() => null)
    if (!meta) return null
    const [doc, translation] = await Promise.all([
      this.readDoc(id).catch(() => null),
      this.readTranslation(id).catch(() => ({
        paperId: id,
        blocks: {},
        tableHeaders: {},
        model: ''
      }))
    ])
    return { meta: metaOf(meta), doc, translation }
  }

  /**
   * The list. The index is trusted when it is there; a missing or unreadable one
   * is rebuilt from the meta files, which is the only way it is ever produced.
   */
  async list(): Promise<PaperMeta[]> {
    const index = await readJSONFile<StoredIndex | null>(this.indexPath(), null).catch(() => null)
    if (index && index.version === INDEX_VERSION && Array.isArray(index.papers))
      return index.papers.filter(isMeta).sort(byAddedAt)
    return this.rebuildIndex()
  }

  /** Rebuilds `index.json` from `<paperId>/meta.json`; also the repair path. */
  async rebuildIndex(): Promise<PaperMeta[]> {
    const ids = await this.paperIds()
    const papers: PaperMeta[] = []
    for (const id of ids) {
      const meta = await this.readMeta(id).catch(() => null)
      if (meta?.id) papers.push(metaOf(meta))
    }
    papers.sort(byAddedAt)
    await writeJSONFile(this.indexPath(), { version: INDEX_VERSION, papers } satisfies StoredIndex)
    return papers
  }

  async delete(id: string): Promise<void> {
    await rm(this.paperDir(id), { recursive: true, force: true })
    const rest = (await this.list()).filter((paper) => paper.id !== id)
    await writeJSONFile(this.indexPath(), { version: INDEX_VERSION, papers: rest } satisfies StoredIndex)
  }

  /** Stored paper ids, from the folders; the index is not needed for this. */
  async paperIds(): Promise<string[]> {
    const entries = await readdir(this.libraryDir, { withFileTypes: true }).catch(() => [])
    return entries
      .filter((entry) => entry.isDirectory() && /^[a-f0-9]{16}$/.test(entry.name))
      .map((entry) => entry.name)
  }

  /**
   * Writes one meta into the index without reading the folder. The write is
   * queued per path inside `atomicJson`, so two papers finishing together do
   * not lose one row.
   */
  private async touchIndex(meta: PaperMeta): Promise<void> {
    const current = await readJSONFile<StoredIndex | null>(this.indexPath(), null).catch(() => null)
    const papers = current?.version === INDEX_VERSION && Array.isArray(current.papers) ? current.papers : await this.papersFromDisk()
    const next = papers.filter((paper) => paper.id !== meta.id)
    next.push(meta)
    next.sort(byAddedAt)
    await writeJSONFile(this.indexPath(), { version: INDEX_VERSION, papers: next } satisfies StoredIndex)
  }

  private async papersFromDisk(): Promise<PaperMeta[]> {
    const out: PaperMeta[] = []
    for (const id of await this.paperIds()) {
      const meta = await this.readMeta(id).catch(() => null)
      if (meta?.id) out.push(metaOf(meta))
    }
    return out
  }
}

function byAddedAt(a: PaperMeta, b: PaperMeta): number {
  return b.addedAt - a.addedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

function isMeta(value: unknown): value is PaperMeta {
  return Boolean(value) && typeof value === 'object' && typeof (value as PaperMeta).id === 'string'
}

/** Ids come from a hash, but they reach the file system: nothing else may pass. */
export function safeId(id: unknown): string {
  const value = String(id ?? '')
  if (!/^[a-f0-9]{16}$/.test(value)) throw new Error('论文 id 格式无效')
  return value
}

// --- importing ------------------------------------------------------------

export interface ImportInspection {
  paperId: string
  /** Pages counted from the PDF itself; null when the file could not be read. */
  pages: number | null
  size: number
}

export type ImportRefusal = 'not-pdf' | 'too-large' | 'too-many-pages' | 'encrypted' | 'unreadable'

export class ImportRejected extends Error {
  reason: ImportRefusal
  constructor(reason: ImportRefusal, message: string) {
    super(message)
    this.name = 'ImportRejected'
    this.reason = reason
  }
}

const PDF_MAGIC = '%PDF-'

/**
 * What the import refuses before anything is written. Page count and encryption
 * need the PDF itself, so pdf.js reads the head of the file; a file that cannot
 * be opened is refused rather than guessed at.
 */
export async function inspectPdf(path: string): Promise<ImportInspection> {
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) throw new ImportRejected('unreadable', '文件读不了')
  if (info.size > MAX_FILE_BYTES) throw new ImportRejected('too-large', '超过 200 MB')
  const head = await readFile(path).catch(() => null)
  if (!head) throw new ImportRejected('unreadable', '文件读不了')
  // A mimetype is the picker's guess; the first bytes are the file's own.
  if (!head.subarray(0, 5).toString('latin1').startsWith(PDF_MAGIC))
    throw new ImportRejected('not-pdf', '不是 PDF')
  const paperId = createHash('sha256').update(head).digest('hex').slice(0, 16)
  const pages = await countPages(head).catch((error: unknown) => {
    if (error instanceof PasswordError) throw new ImportRejected('encrypted', 'PDF 已加密')
    throw new ImportRejected('unreadable', 'PDF 读不了')
  })
  if (pages === null) throw new ImportRejected('unreadable', 'PDF 读不了')
  if (pages > MAX_PAGES) throw new ImportRejected('too-many-pages', `${pages} 页，上限 200 页`)
  return { paperId, pages, size: info.size }
}

class PasswordError extends Error {}

/** Page count, and "encrypted" as a refusal rather than an empty document. */
async function countPages(bytes: Buffer): Promise<number | null> {
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as any
  let document: any
  try {
    document = await pdfjs.getDocument({
      data: new Uint8Array(bytes),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      verbosity: 0
    }).promise
  } catch (error) {
    const name = (error as { name?: string })?.name ?? ''
    if (name === 'PasswordException') throw new PasswordError('PDF 已加密')
    throw error
  }
  try {
    return Number(document.numPages) || null
  } finally {
    // Older pdf.js builds return a document without `destroy`; a failure to
    // release it must not turn a readable PDF into a refused one.
    await document.destroy?.().catch?.(() => undefined)
  }
}

/**
 * Copies the PDF in. The id is the content hash, so the same file never lands
 * twice; the caller checks the library first and returns the existing row.
 */
export async function installSource(
  store: PaperStore,
  path: string,
  paperId: string
): Promise<void> {
  const target = store.sourcePath(paperId)
  await mkdir(dirname(target), { recursive: true })
  // Copy first, rename last: a half-copied source must not look installed.
  const temporary = `${target}.${process.pid}.tmp`
  await copyFile(path, temporary)
  await rm(target, { force: true })
  await rename(temporary, target)
}

/**
 * Extracts the files the structure step needs out of a MinerU zip, under
 * `mineru/`. The zip's own folder prefix is flattened: it varies between
 * MinerU builds and the paths stored in paper.json must not.
 */
export async function installMineruZip(
  store: PaperStore,
  paperId: string,
  zip: Buffer
): Promise<{ contentList: string; layout: string }> {
  const entries = readZip(zip)
  const names = entries.map((entry) => entry.name)
  const picked = pickZipFiles(names)
  if (!picked) throw new Error('MinerU 结果里没有 content_list 或 layout')
  const root = store.mineruDir(paperId)
  await rm(root, { recursive: true, force: true })
  const wanted = new Set([picked.contentList, picked.layout, ...picked.images, ...picked.extras])
  const written = new Map<string, string>()
  for (const entry of entries) {
    if (!wanted.has(entry.name)) continue
    const relative = zipTarget(entry.name)
    const target = join(root, relative.replace(/^mineru\//, ''))
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, entry.data)
    written.set(entry.name, relative)
  }
  const contentList = written.get(picked.contentList)
  const layout = written.get(picked.layout)
  if (!contentList || !layout) throw new Error('MinerU 结果里没有 content_list 或 layout')
  return { contentList: join(root, contentList.replace(/^mineru\//, '')), layout: join(root, layout.replace(/^mineru\//, '')) }
}

/** Reads the two MinerU files the structure step consumes. */
export async function readMineruResult(
  store: PaperStore,
  paperId: string
): Promise<{ contentList: any[]; layout: any } | null> {
  const root = store.mineruDir(paperId)
  const names = await readdir(root).catch(() => [] as string[])
  const contentName = names.find((name) => name.endsWith('_content_list.json'))
  const layoutName = names.includes('layout.json')
    ? 'layout.json'
    : names.find((name) => name.endsWith('_middle.json'))
  if (!contentName || !layoutName) return null
  const [contentList, layout] = await Promise.all([
    readFile(join(root, contentName), 'utf8').then((text) => JSON.parse(text)),
    readFile(join(root, layoutName), 'utf8').then((text) => JSON.parse(text))
  ])
  return { contentList, layout }
}

/** Does this paper already have a readable structure? */
export async function hasStructure(store: PaperStore, paperId: string): Promise<boolean> {
  return Boolean(await store.readDoc(paperId).catch(() => null))
}

/**
 * The translation state to start from: what is already on disk, keyed by block.
 * A pending entry is dropped — pending means "nothing here yet" — while a
 * `done` or `failed` entry is kept for the pass to decide about.
 */
export function settledEntries(
  translation: PaperTranslation
): Record<string, { unitId: string; text: string; status: 'done' | 'failed'; error?: string; at?: number }> {
  const out: Record<string, { unitId: string; text: string; status: 'done' | 'failed'; error?: string; at?: number }> = {}
  for (const [id, entry] of Object.entries(translation.blocks)) {
    if (entry.status === 'pending') continue
    out[id] = {
      unitId: entry.unitId ?? id,
      text: entry.text,
      status: entry.status,
      ...(entry.error ? { error: entry.error } : {}),
      ...(entry.at ? { at: entry.at } : {})
    }
  }
  return out
}

/** The units a pass will attempt: everything the doc says is translatable. */
export function translatableUnits(units: PaperUnit[]): PaperUnit[] {
  return units
}
