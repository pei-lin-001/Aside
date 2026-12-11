/**
 * Test-only hooks for the writing scenarios (`e2e/writing*.e2e.mjs`).
 *
 * The manifest: the native dialogs answer a queued path instead of opening on
 * the reader's screen, and the scenario can read a folder the renderer only sees
 * through the app. Loaded by `src/main/index.ts` when `ASIDE_E2E=1`; imported by
 * nothing else, so a shipped build never contains it.
 */
import { mkdir, readFile, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { IpcMain } from 'electron'

/** One queue of dialog answers; `filePath` for save, `paths` for open. */
const answers: Array<{ filePath?: string; paths?: string[] }> = []

function next(): { canceled: false; filePath: string; filePaths: string[] } {
  const answer = answers.shift()
  // Never fall through to the real dialog: a hidden window would block on a
  // window nobody can see, and the run would hang until the harness gives up.
  // A scenario that reaches a dialog without queueing an answer is a bug in the
  // scenario, and it should read like one.
  if (!answer)
    throw new Error('e2e：没有排队中的对话框答案（先调用 window.api.e2e.dialog）')
  const filePath = answer.filePath ?? answer.paths?.[0] ?? ''
  return { canceled: false, filePath, filePaths: answer.paths ?? (filePath ? [filePath] : []) }
}

/**
 * Wires the module-level dialog queue into Electron's own dialog module, and
 * gives `shell.trashItem` somewhere it is allowed to write.
 *
 * The macOS trash is TCC-protected: a test process has no permission to move a
 * file into it, and the app would report a failure that a reader would never
 * see. The stub moves the folder into `<userData>/e2e-trash` instead — still a
 * move out of the project, never a delete — so the stored trash is where the
 * scenario can check it.
 */
export function installWritingHooks(
  ipc: IpcMain,
  dialog: { showSaveDialog: unknown; showOpenDialog: unknown },
  shell: { trashItem: unknown },
  trashDir: string
): void {
  dialog.showSaveDialog = async () => next()
  dialog.showOpenDialog = async () => next()

  shell.trashItem = async (path: string) => {
    await mkdir(trashDir, { recursive: true })
    const name = `${Date.now()}-${path.split('/').pop() ?? 'item'}`
    await rename(path, join(trashDir, name))
  }

  ipc.handle('e2e:trash', async () => {
    try {
      return await readdir(trashDir)
    } catch {
      return []
    }
  })

  ipc.handle('e2e:dialog', (_event, answer: { filePath?: string; paths?: string[] }) => {
    answers.push(answer)
    return true
  })

  ipc.handle('e2e:readFile', async (_event, path: string) => readFile(path, 'utf8'))

  ipc.handle('e2e:dir', async (_event, dir: string) => {
    try {
      return await readdir(dir)
    } catch {
      return []
    }
  })

  ipc.handle('e2e:remove', async (_event, dir: string) => {
    await rm(dir, { recursive: true, force: true })
    return true
  })

  /**
   * An IPC call whose duration the scenario chooses, for the diagnostics log's
   * own test: a slow call is the one thing an e2e cannot ask of a real channel
   * without slowing the app down on purpose. It resolves with the time it took,
   * so the scenario has the number the log should agree with.
   */
  ipc.handle('e2e:slow', async (_event, ms: unknown) => {
    const wait = Math.min(10_000, Math.max(0, Number(ms) || 0))
    const started = Date.now()
    await new Promise<void>((resolve) => setTimeout(resolve, wait))
    return Date.now() - started
  })
}
