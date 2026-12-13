/**
 * The export command: one format, one exporter, the files written beside the
 * path the reader chose.
 *
 * The four exporters each answer `ExportOutput` — the main file first, then its
 * companions (.bib, figures) — so this module is the only place that knows a
 * filesystem is involved. Nothing is written until every exporter has answered:
 * a failure in the middle must not leave a half export that looks finished, and
 * a reader who picks a path and gets an error must still be able to pick it
 * again without cleaning up by hand.
 */
import { mkdir, open, rm } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { Node as PMNode } from 'prosemirror-model'
import { manuscriptSchema } from '../../../shared/writing/schema/schema.ts'
import { migrateDocJson } from '../../../shared/writing/schema/json.ts'
import type { Reference } from '../../../shared/writing/schema/json.ts'
import type { ExportFormat, ExportOutput } from './types.ts'
import { exportDocx } from './word/index.ts'
import { exportPdf } from './typst/index.ts'
import { exportTex } from './text/latex.ts'
import { exportMarkdown } from './text/markdown.ts'

/** What the reader asked for, from the view: a path they just chose. */
export interface ExportRequest {
  format: ExportFormat
  /** Absolute path of the manuscript folder; its `assets/` is the exporter's input. */
  manuscriptPath: string
  /** The document as the editor holds it, not the last save: an export is of what is on screen. */
  doc: unknown
  references: Reference[]
  /** Absolute path the reader picked; its extension follows the format. */
  target: string
  /** Base file name without extension, e.g. the title. */
  baseName: string
}

export interface ExportResult {
  /** Absolute path of the main file. */
  path: string
  /** Every file written, main file first. */
  files: string[]
  warnings: string[]
}

/**
 * A write that failed after the reader chose a folder. The window needs the
 * folder name for its line ("无法写入「导出」：没有权限"); the exporter itself
 * never throws this, so an asset or layout failure keeps its own sentence.
 */
export class ExportWriteError extends Error {
  constructor(error: unknown) {
    super(error instanceof Error ? error.message : String(error))
    this.name = 'ExportWriteError'
  }
}

/** The extension each format writes; `target` is corrected to it. */
export const EXPORT_EXTENSION: Record<ExportFormat, string> = {
  docx: 'docx',
  pdf: 'pdf',
  tex: 'tex',
  md: 'md'
}

/** The exporter for one format. A plain table, so a test can see the mapping. */
export function exporterFor(format: ExportFormat): (input: {
  doc: PMNode
  references: Reference[]
  assetsDir: string
  baseName: string
}) => Promise<ExportOutput> {
  switch (format) {
    case 'docx':
      return exportDocx
    case 'pdf':
      return exportPdf
    case 'tex':
      return exportTex
    case 'md':
      return exportMarkdown
  }
}

/**
 * A chosen path with this format's extension. The save dialog filters by it, so
 * this only answers the two cases it cannot: a reader who typed another
 * extension, and a path with none.
 */
export function targetWithExtension(target: string, format: ExportFormat): string {
  const want = EXPORT_EXTENSION[format]
  const have = extname(target).replace(/^\./, '').toLowerCase()
  if (have === want) return target
  // Only another export's extension is replaced: `开题报告.v2` is a name with a
  // dot in it, and turning it into `开题报告.md` would drop a word the reader
  // typed.
  const switches = Object.values(EXPORT_EXTENSION).includes(have)
  if (switches) return `${target.slice(0, target.length - have.length - 1)}.${want}`
  return `${target}.${want}`
}

/** `开题报告` from `/…/开题报告.docx`; companions are named after it. */
export function baseNameOf(target: string): string {
  return basename(target).replace(/\.[^.]+$/, '')
}

/**
 * Writes every file an export answered with, main file first.
 *
 * Each path is relative to the output folder and checked again here: an
 * exporter that answers `../x` must not be able to write outside what the
 * reader chose. A write that fails halfway removes what it already wrote.
 */
export async function writeExportFiles(folder: string, files: ExportOutput['files']): Promise<string[]> {
  const base = resolve(folder)
  const written: string[] = []
  try {
    for (const file of files) {
      const full = resolve(base, file.path)
      if (full !== base && !full.startsWith(`${base}/`)) {
        throw new Error(`导出路径跑到目标文件夹外面了：${file.path}`)
      }
      await mkdir(dirname(full), { recursive: true })
      await writeBytes(full, file.data)
      written.push(full)
    }
    return written
  } catch (error) {
    for (const full of written) await rm(full, { force: true }).catch(() => undefined)
    throw error
  }
}

/** `open` + `write` + `close`, so a failure to write leaves no empty file. */
async function writeBytes(full: string, data: Uint8Array): Promise<void> {
  const handle = await open(full, 'w')
  try {
    await handle.writeFile(data)
  } finally {
    await handle.close()
  }
}

/**
 * Runs one export.
 *
 * The exporter is called before any file is touched; its failure is the
 * reader's error message and nothing on disk changed. `assetsDir` points at the
 * manuscript's own `assets/`, because an image's `src` is relative to the
 * manuscript folder and the exporter needs the bytes beside the document.
 */
export async function runExport(request: ExportRequest): Promise<ExportResult> {
  const target = targetWithExtension(request.target, request.format)
  const folder = dirname(target)
  const baseName = request.baseName.trim() || baseNameOf(target)
  // The document crosses IPC as JSON; decoding it here is what makes an
  // export of unsaved text possible without a second save. A file an older build
  // wrote is repaired on the way in, exactly as `parseManuscript` does it.
  const doc = request.doc instanceof PMNode
    ? request.doc
    : PMNode.fromJSON(manuscriptSchema, migrateDocJson(request.doc))
  const output = await exporterFor(request.format)({
    doc,
    references: request.references,
    assetsDir: join(request.manuscriptPath, 'assets'),
    baseName
  })
  if (!output.files.length) throw new Error('导出器没有给出任何文件')
  // The main file is what the dialog's name said; an exporter may answer with a
  // sanitised name of its own, and the reader's chosen name wins.
  const files = [{ path: basename(target), data: output.files[0].data }, ...output.files.slice(1)]
  let written: string[]
  try {
    written = await writeExportFiles(folder, files)
  } catch (error) {
    throw new ExportWriteError(error)
  }
  return { path: written[0], files: written, warnings: output.warnings }
}

