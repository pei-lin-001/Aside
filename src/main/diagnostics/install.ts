/**
 * The diagnostics log, wired to Electron (docs/plan/debug-harness.md §D).
 *
 * Imported as a side effect, first, from `src/main/index.ts`: patching
 * `ipcMain` has to happen before any other module of the app evaluates, and a
 * plain import at the top of the file is the only position that guarantees it
 * (ES modules evaluate their imports in source order, before the body).
 *
 * What is logged here, and why it is here rather than at the feature:
 * - every IPC call that fails or is slower than `ipcSlowMs` (`./ipc.ts`);
 * - the model requests, timed in `providers.ts`, the one module they all go
 *   through (`./sink.ts` + this file's sink);
 * - main-process uncaught exceptions and unhandled rejections;
 * - startup (process start to the first window's `ready-to-show`);
 * - memory, main and renderers, every ten minutes.
 *
 * The log lives in `userData/diagnostics`, never leaves the machine, and holds
 * no content: every entry, from here or from the renderer, passes
 * `validateEntry` (`./validate.ts`) before it is written.
 */
import { app, dialog, ipcMain } from 'electron'
import { join } from 'node:path'
import { DIAG_THRESHOLDS } from '../../shared/debug.ts'
import type { DiagEntry } from '../../shared/debug.ts'
import { dayFiles, diagStats, exportName, writeDiagZip } from './export.ts'
import { wrapIpc } from './ipc.ts'
import { installProcessHooks } from './process.ts'
import { setDiagSink } from './sink.ts'
import { validateEntry, type EntrySource } from './validate.ts'
import { createDiagWriter, type DiagWriter } from './writer.ts'

/** Where the log lives; resolved late, because `ASIDE_USER_DATA` is applied in index.ts. */
function diagDir(): string {
  return join(app.getPath('userData'), 'diagnostics')
}

/**
 * The root a stack frame has to be inside to be kept. A build written to
 * another folder (`--outDir out-e2e`) still reports paths inside the project,
 * which is the folder the harness sets.
 */
function stackRoot(): string {
  return process.env.ASIDE_PROJECT_ROOT ?? app.getAppPath()
}

let writer: DiagWriter | null = null

function log(): DiagWriter {
  writer ??= createDiagWriter({
    dir: diagDir(),
    maxTotalMb: DIAG_THRESHOLDS.maxTotalMb
  })
  return writer
}

/**
 * The one function every entry passes, from either process: validate (which
 * scrubs) and buffer. Nothing here may throw into the caller.
 */
function record(raw: unknown, source: EntrySource): void {
  try {
    const entry: DiagEntry | null = validateEntry(raw, { source, root: stackRoot() })
    if (entry) log().append(entry)
  } catch {
    // Swallowed on purpose: the log must never be the error the reader sees.
  }
}

/** A main-process error as an entry; the message and stack are scrubbed later. */
function errorEntry(error: unknown, name?: string): unknown {
  const value = error instanceof Error ? error : new Error(String(error))
  return {
    kind: 'error',
    process: 'main',
    name: name ?? value.name,
    message: value.message,
    ...(value.stack ? { stack: value.stack } : {})
  }
}

// --- IPC: patched before anything registers a channel ------------------------

wrapIpc(ipcMain, (entry) => record(entry, 'main'))

// Renderer entries (uncaught errors, long tasks, the place they happened in).
ipcMain.on('diag:report', (_event, entry: unknown) => record(entry, 'renderer'))

// 导出诊断: the folder as one zip, so the reader can send us what happened.
//
// Under E2E the save dialog answers from the harness's queue (e2eWriting.ts
// replaces `dialog.showSaveDialog`), so a scenario drives this exactly as the
// reader does and then reads the zip off the disk. Nothing here knows about
// tests: one path of code, two answers from the dialog.
ipcMain.handle('diag:export', async (): Promise<string | null> => {
  const dir = diagDir()
  if (!(await dayFiles(dir)).length) return null
  const target = await dialog.showSaveDialog({
    title: '导出诊断',
    defaultPath: join(app.getPath('downloads'), exportName(new Date())),
    filters: [{ name: 'Zip', extensions: ['zip'] }]
  })
  if (target.canceled || !target.filePath) return null
  await writeDiagZip(dir, target.filePath)
  return target.filePath
})

// What the 数据 page shows beside the button: how many days are on disk and how
// big they are, from the folder's own stat. No entry is read.
ipcMain.handle('diag:stats', async () => diagStats(diagDir()))

// --- Main-process failures ---------------------------------------------------
//
// `process.ts` logs a crash or an unhandled rejection and then hands it back to
// whatever would have handled it, so the log adds a line and changes nothing.
installProcessHooks(process, (error, name) => record(errorEntry(error, name), 'main'))

// --- Startup and memory ------------------------------------------------------

let startupLogged = false

/** Process start to the first window actually ready to paint something. */
app.on('browser-window-created', (_event, win) => {
  win.once('ready-to-show', () => {
    if (startupLogged) return
    startupLogged = true
    record({ kind: 'startup', ms: process.uptime() * 1000 }, 'main')
  })
})

/**
 * Memory of the main process and of every renderer, every ten minutes. The
 * process kind is the only thing that differs; nothing here names a window.
 */
function sampleMemory(): void {
  for (const metric of app.getAppMetrics()) {
    if (metric.type !== 'Browser' && metric.type !== 'Tab') continue
    record(
      {
        kind: 'memory',
        process: metric.type === 'Browser' ? 'main' : 'renderer',
        // Both are kilobytes in Electron's own report.
        rssMb: metric.memory.workingSetSize / 1024,
        heapMb: (metric.memory.privateBytes ?? 0) / 1024
      },
      'main'
    )
  }
}

app.whenReady().then(() => {
  // `unref` so the sampler never holds the process open on the way out.
  setInterval(sampleMemory, DIAG_THRESHOLDS.memoryEveryMin * 60_000).unref()
})

// --- The way out -------------------------------------------------------------

/** A quit cannot await a promise, so what is buffered is written synchronously. */
app.on('will-quit', () => {
  writer?.flushSync()
})

// The model requests are timed in `providers.ts`; this is where their entries
// meet the same validation as everything else.
setDiagSink((entry) => record(entry, 'main'))
