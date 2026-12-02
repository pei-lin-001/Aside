/**
 * The windows the writing commands open: choose where an export goes, choose a
 * `.bib` / `.ris` to import. One file rather than one per call site, so the two
 * commands that both need "pick a file to read" tell the reader the same thing.
 *
 * Every dialog here answers `null` on cancel; nothing throws for a reader
 * closing a window.
 */
import { app, dialog } from 'electron'
import { basename, dirname, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { writeJSONText } from '../atomicJson.ts'
import type { ExportFormat } from './export/types.ts'
import { EXPORT_EXTENSION } from './export/index.ts'
import type { Reference } from '../../shared/writing/schema/json.ts'
import { parseBibTeX, parseRis } from '../../shared/writing/citations/import.ts'

/** What the save dialog shows for each format. */
const FORMAT_FILTER: Record<ExportFormat, { name: string; extensions: string[] }> = {
  docx: { name: 'Word', extensions: ['docx'] },
  pdf: { name: 'PDF', extensions: ['pdf'] },
  tex: { name: 'LaTeX', extensions: ['tex'] },
  md: { name: 'Markdown', extensions: ['md'] }
}

export interface ExportTargetQuery {
  format: ExportFormat
  /** The manuscript's title; the dialog's default file name. */
  baseName: string
  /** The manuscript folder, whose parent is the last resort for a directory. */
  manuscriptPath: string
}

/**
 * Where the reader wants the export written.
 *
 * The default folder is the last one an export went to (kept in the app's data
 * folder, not per window: the reader's habit is theirs, not this window's), and
 * before the first export it is the manuscript's own parent — which is where a
 * file next to the writing belongs, and what makes the folder visible in the
 * project tree afterwards.
 */
export async function askExportTarget(query: ExportTargetQuery): Promise<string | null> {
  const target = await dialog.showSaveDialog({
    title: '导出',
    defaultPath: join(lastExportDir() ?? dirname(query.manuscriptPath), `${query.baseName}.${EXPORT_EXTENSION[query.format]}`),
    filters: [FORMAT_FILTER[query.format], { name: '全部文件', extensions: ['*'] }],
    properties: ['createDirectory', 'showOverwriteConfirmation']
  })
  if (target.canceled || !target.filePath) return null
  rememberExportDir(dirname(target.filePath))
  return target.filePath
}

// The last export folder lives beside the window's own preferences rather than
// in settings.json: it is a convenience, and a settings file this build cannot
// read must not stop an export.
const LAST_EXPORT_FILE = 'last-export.json'

function lastExportPath(): string {
  return join(app.getPath('userData'), LAST_EXPORT_FILE)
}

let rememberedDir: string | null = null

function lastExportDir(): string | null {
  return rememberedDir
}

function rememberExportDir(dir: string): void {
  rememberedDir = dir
  // Written by the next export, not awaited by this one: a failed bookkeeping
  // write must never fail the export the reader asked for.
  void writeJSONText(lastExportPath(), JSON.stringify({ dir })).catch(() => undefined)
}

/** Reads the remembered folder once, at the first export; missing reads none. */
export async function loadLastExportDir(): Promise<void> {
  try {
    const text = await readFile(lastExportPath(), 'utf8')
    const parsed = JSON.parse(text) as { dir?: unknown }
    rememberedDir = typeof parsed.dir === 'string' && parsed.dir ? parsed.dir : null
  } catch {
    rememberedDir = null
  }
}

/**
 * The Word draft to import: one `.docx`, or null when the reader cancelled.
 *
 * Only the path is answered here. Reading it is the import's job, so a file
 * that turns out to be corrupt or protected reaches the same error path a
 * dropped file does, and the dialog never appears to have succeeded.
 */
export async function askDraftFile(): Promise<string | null> {
  const picked = await dialog.showOpenDialog({
    title: '导入 Word',
    properties: ['openFile'],
    filters: [
      { name: 'Word', extensions: ['docx'] },
      { name: '全部文件', extensions: ['*'] }
    ]
  })
  if (picked.canceled || !picked.filePaths.length) return null
  return picked.filePaths[0]
}

/**
 * A `.bib` or `.ris` the reader picked, parsed into CSL-JSON. `null` when the
 * dialog was cancelled; an unreadable or empty file throws a reader-facing line.
 */
export async function askReferenceFile(): Promise<Reference[] | null> {
  const picked = await dialog.showOpenDialog({
    title: '导入文献',
    properties: ['openFile'],
    filters: [{ name: '文献', extensions: ['bib', 'ris'] }]
  })
  if (picked.canceled || !picked.filePaths.length) return null
  const path = picked.filePaths[0]
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    throw new Error(`读不了「${basename(path)}」：换一个文件，或检查文件权限`)
  }
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  const references = extension === 'ris' ? parseRis(text) : parseBibTeX(text)
  if (!references.length) throw new Error(`「${basename(path)}」里没有可读的文献`)
  return references
}
