/**
 * The writing channels: manuscripts on disk, their assets, export, and the two
 * file pickers.
 *
 * The renderer names a project by id and a manuscript by its folder name; every
 * folder comes from the project list here, so a path the window invents never
 * becomes a root — the same rule the document channels follow.
 *
 * Export is the only command here with more than one step, so it is the only
 * one that can be half done: the dialog, the exporter, the writes. `runExport`
 * touches nothing on disk until the exporter has answered, and a failed write
 * removes what it wrote.
 */
import { ipcMain, shell } from 'electron'
import { dirname } from 'node:path'
import type { Reference } from '../../shared/writing/schema/json.ts'
import type { ManuscriptFilter } from '../../shared/writing/manuscripts.ts'
import { projectRootOf } from '../docRead.ts'
import { listProjects } from '../store.ts'
import { sha256Hex } from '../hashing.ts'
import { normalizeDocPath } from '../../shared/docRef.ts'
import {
  createManuscript,
  listManuscripts,
  manuscriptExists,
  manuscriptPath,
  readManuscript,
  saveAsset,
  saveManuscript,
  type SaveManuscriptInput
} from './store.ts'
import { ExportWriteError, runExport, type ExportRequest, type ExportResult } from './export/index.ts'
import { registerRewriteIpc } from './rewrite.ts'
import { registerReferenceIpc } from './references/ipc.ts'
import { askDraftFile, askExportTarget, askReferenceFile, loadLastExportDir } from './dialogs.ts'
import { importManuscript } from './importDocx.ts'
import {
  listSnapshots,
  readSnapshot,
  takeAutoSnapshot,
  takeSnapshot,
  type SnapshotReason
} from './history/index.ts'
import {
  parseManuscript,
  serializeManuscript,
  type ManuscriptFile
} from '../../shared/writing/schema/json.ts'

/** Every project's folder, resolved the one way that trusts only the list. */
async function projectRoot(projectId: string): Promise<string> {
  return projectRootOf(await listProjects(), projectId)
}

/** One export as the window receives it: the folder is what 在访达中显示 needs. */
export interface ExportReply extends Partial<ExportResult> {
  canceled?: boolean
  folder?: string
  /** A filesystem write that failed; the window turns it into the reader's line. */
  failed?: { message: string; folder: string }
}

export function registerWritingIpc(): void {
  // The first export reads the remembered folder; every later one has it already.
  loadLastExportDir()
  // rewrite: 改写 runs on the main conversation's provider; its handlers live in
  // `rewrite.ts` so this file only wires the namespace.
  registerRewriteIpc()
  // Reference lookups (DOI, Crossref, autofill) are their own module: network
  // addresses, cancellation and the paper scan all live under `references/`.
  registerReferenceIpc()

  ipcMain.handle('writing:list', async (_e, filter: ManuscriptFilter) => {
    const projects = await listProjects()
    const wanted =
      filter && filter.kind === 'project'
        ? projects.filter((project) => project.id === filter.projectId)
        : projects
    const rows: Array<Awaited<ReturnType<typeof listManuscripts>>[number]> = []
    for (const project of wanted) {
      // A project whose folder moved is skipped: its rows cannot be opened, and
      // one broken project must not empty the whole list.
      const root = await projectRootOf(projects, project.id).catch(() => null)
      if (!root) continue
      rows.push(...(await listManuscripts(root, project.id)))
    }
    return rows
  })

  ipcMain.handle('writing:create', async (_e, projectId: string) => {
    const root = await projectRoot(projectId)
    return createManuscript(root, projectId)
  })

  ipcMain.handle('writing:read', async (_e, request: { projectId: string; folder: string }) => {
    const root = await projectRoot(request.projectId)
    return readManuscript(root, request.folder, request.projectId)
  })

  ipcMain.handle(
    'writing:save',
    async (
      _e,
      request: {
        projectId: string
        folder: string
        document: SaveManuscriptInput['document']
        references?: Reference[]
        /**
         * Take a version of the text being replaced, with this reason. The
         * editor sets `before-restore` for the save it makes just before a
         * restore: the version a reader is about to overwrite is exactly the one
         * worth keeping.
         */
        snapshot?: SnapshotReason
      }
    ) => {
      const root = await projectRoot(request.projectId)
      const saved = await saveManuscript(root, {
        folder: request.folder,
        document: request.document,
        references: request.references
      })
      // A version of every autosave, throttled inside `takeAutoSnapshot`; a
      // failed snapshot never fails the save it follows, because the reader's
      // words are already on disk at this point.
      const references = request.references ?? (await readReferences(root, request.folder))
      const manuscript = parseManuscript(request.document, references)
      const dir = manuscriptPath(root, request.folder)
      if (request.snapshot) {
        await takeSnapshot(dir, { manuscript, references }, request.snapshot).catch(() => null)
      } else {
        await takeAutoSnapshot(dir, { manuscript, references }).catch(() => null)
      }
      return saved
    }
  )

  // The bytes of a pasted or dropped image. The hash is taken here rather than
  // trusted from the renderer: it is the file's name, and two writers agreeing
  // on the name is what makes pasting the same picture twice cost one file.
  ipcMain.handle(
    'writing:asset',
    async (
      _e,
      request: { projectId: string; folder: string; name: string; mime: string; bytes: Uint8Array }
    ) => {
      const root = await projectRoot(request.projectId)
      const hash = await sha256Hex(request.bytes)
      return saveAsset(root, request.folder, hash, request.mime, request.bytes, request.name)
    }
  )

  /**
   * Whether a project path is a manuscript: the folder itself (it holds a
   * `document.json`) or that file. A project browser opens a folder as a
   * listing, so this is what turns "the reader clicked 文稿/开题报告" into the
   * manuscript view.
   */
  ipcMain.handle(
    'writing:probe',
    async (_e, request: { projectId: string; path: string }) => {
      const root = await projectRoot(request.projectId)
      const relative = normalizeDocPath(request.path)
      const segments = relative.split('/').filter(Boolean)
      // `<something>/document.json` → the folder above it; anything else is
      // tried as a folder name.
      const folder =
        segments.at(-1) === 'document.json' ? segments.slice(0, -1).join('/') : relative
      const name = folder.slice(folder.lastIndexOf('/') + 1)
      if (!name) return { kind: 'none' }
      return (await manuscriptExists(root, name))
        ? { kind: 'manuscript', folder: name }
        : { kind: 'none' }
    }
  )

  ipcMain.handle('writing:reveal', async (_e, request: { projectId: string; folder: string }) => {
    const root = await projectRoot(request.projectId)
    await shell.openPath(manuscriptPath(root, request.folder))
  })

  ipcMain.handle('writing:trash', async (_e, request: { projectId: string; folder: string }) => {
    const root = await projectRoot(request.projectId)
    // Into the trash, not `rm`: the folder is the reader's writing, and a
    // mistaken 删除 must be undoable from Finder.
    await shell.trashItem(manuscriptPath(root, request.folder))
  })

  // 在访达中显示 for an exported file: `shell.showItemInFolder` selects it.
  ipcMain.handle('writing:reveal-file', (_e, path: string) => {
    if (typeof path === 'string' && path) shell.showItemInFolder(path)
  })

  ipcMain.handle('writing:reference-file', () => askReferenceFile())

  ipcMain.handle(
    'writing:export',
    async (
      _e,
      request: {
        format: ExportRequest['format']
        projectId: string
        folder: string
        doc: unknown
        references: Reference[]
        baseName: string
        /** A path already chosen, when the caller retries the same target. */
        target?: string
      }
    ): Promise<ExportReply> => {
      const root = await projectRoot(request.projectId)
      const dir = manuscriptPath(root, request.folder)
      const target =
        request.target ??
        (await askExportTarget({
          format: request.format,
          baseName: request.baseName,
          manuscriptPath: dir
        }))
      if (!target) return { canceled: true }
      // The document the editor is showing is what must be exported; the file
      // on disk may be one debounced keystroke behind.
      let result: ExportResult
      try {
        result = await runExport({
          format: request.format,
          manuscriptPath: dir,
          doc: request.doc,
          references: request.references,
          target,
          baseName: request.baseName
        })
      } catch (error) {
        // Only the write path answers with ExportWriteError; the folder the
        // export was going to is known here, not in the error's own words.
        if (error instanceof ExportWriteError)
          return { failed: { message: error.message, folder: dirname(target) } }
        throw error
      }
      return { ...result, folder: dirname(result.path) }
    }
  )

  // import & history ---------------------------------------------------------
  // Same rule as every other channel here: the window names a project and a
  // manuscript folder, and both are resolved against the project list.

  ipcMain.handle('writing:import-pick', () => askDraftFile())

  ipcMain.handle(
    'writing:import',
    async (_e, request: { projectId: string; path: string }) => {
      const root = await projectRoot(request.projectId)
      const imported = await importManuscript(root, request.projectId, request.path)
      const dir = manuscriptPath(root, imported.folder)
      const references = await readReferences(root, imported.folder)
      // The first version is the draft as Word had it: a restore back to it is
      // the same thing as importing again, and it is the only version that
      // exists before anyone types.
      await takeSnapshot(
        dir,
        {
          manuscript: parseManuscript(await documentOf(root, imported.folder), references),
          references
        },
        'before-import'
      ).catch(() => null)
      return imported
    }
  )

  ipcMain.handle(
    'writing:history-list',
    async (_e, request: { projectId: string; folder: string }) => {
      const root = await projectRoot(request.projectId)
      return listSnapshots(manuscriptPath(root, request.folder))
    }
  )

  ipcMain.handle(
    'writing:history-read',
    async (_e, request: { projectId: string; folder: string; id: string }) => {
      const root = await projectRoot(request.projectId)
      const snapshot = await readSnapshot(manuscriptPath(root, request.folder), request.id)
      return serializeManuscript(snapshot.manuscript)
    }
  )

  ipcMain.handle(
    'writing:history-snapshot',
    async (
      _e,
      request: {
        projectId: string
        folder: string
        document: ManuscriptFile
        references?: Reference[]
        reason: SnapshotReason
      }
    ) => {
      const root = await projectRoot(request.projectId)
      const references = request.references ?? (await readReferences(root, request.folder))
      const manuscript = parseManuscript(request.document, references)
      const meta = await takeSnapshot(
        manuscriptPath(root, request.folder),
        { manuscript, references },
        request.reason
      )
      return { written: meta !== null }
    }
  )
}

/**
 * A manuscript's `document.json` as the main process reads it, for the one
 * caller that needs the stored text (the import's first version). The file was
 * just written by the import, so a read failure here is a disk problem, not a
 * missing manuscript, and it is reported as such.
 */
async function documentOf(root: string, folder: string): Promise<ManuscriptFile> {
  const read = await readManuscript(root, folder)
  if (read.status === 'missing') throw new Error(`导入后的文稿不见了：${folder}`)
  if (read.status === 'version')
    throw new Error(`导入后的文稿是版本 ${String(read.found)}，这一版读不了`)
  return read.record.document
}

/** `references.json` when the caller did not send one; a broken file reads empty. */
async function readReferences(root: string, folder: string): Promise<Reference[]> {
  const read = await readManuscript(root, folder).catch(() => null)
  if (!read || read.status === 'missing' || read.status === 'version') return []
  return read.record.references
}
