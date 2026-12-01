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
import { runExport, type ExportRequest, type ExportResult } from './export/index.ts'
import { askExportTarget, askReferenceFile, loadLastExportDir } from './dialogs.ts'

/** Every project's folder, resolved the one way that trusts only the list. */
async function projectRoot(projectId: string): Promise<string> {
  return projectRootOf(await listProjects(), projectId)
}

/** One export as the window receives it: the folder is what 在访达中显示 needs. */
export interface ExportReply extends Partial<ExportResult> {
  canceled?: boolean
  folder?: string
}

export function registerWritingIpc(): void {
  // The first export reads the remembered folder; every later one has it already.
  loadLastExportDir()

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
      }
    ) => {
      const root = await projectRoot(request.projectId)
      return saveManuscript(root, {
        folder: request.folder,
        document: request.document,
        references: request.references
      })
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
      const result = await runExport({
        format: request.format,
        manuscriptPath: dir,
        doc: request.doc,
        references: request.references,
        target,
        baseName: request.baseName
      })
      return { ...result, folder: dirname(result.path) }
    }
  )
}
