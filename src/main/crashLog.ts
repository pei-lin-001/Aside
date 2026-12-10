import { app, crashReporter, ipcMain } from 'electron'
import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  formatLogLine,
  LOG_FILE,
  LOG_PREVIOUS,
  shouldRotate
} from '../shared/crashLog'

/**
 * Where a crash goes: one append-only file under the app's own data folder.
 * Minidumps stay local too. Only the error itself is written — the reader's
 * words, a key and a file body never travel through here.
 */

export const logsDirectory = (): string => join(app.getPath('userData'), 'logs')
const currentLog = (): string => join(logsDirectory(), LOG_FILE)
const previousLog = (): string => join(logsDirectory(), LOG_PREVIOUS)

/** Errors only: an unknown rejection is never serialised, it may carry content. */
function partsOf(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error)
    return { message: error.message || error.name, ...(error.stack ? { stack: error.stack } : {}) }
  if (typeof error === 'string') return { message: error }
  return { message: String(error) }
}

let writing: Promise<void> = Promise.resolve()

function appendLine(line: string): Promise<void> {
  const run = writing.catch(() => undefined).then(async () => {
    try {
      await mkdir(logsDirectory(), { recursive: true })
      const size = await stat(currentLog()).then(
        (info) => info.size,
        () => 0
      )
      if (shouldRotate(size)) {
        await rm(previousLog(), { force: true })
        await rename(currentLog(), previousLog()).catch(() => undefined)
      }
      await appendFile(currentLog(), line)
    } catch {
      // Nothing else to do: the app is already in trouble.
    }
  })
  writing = run
  return run
}

/**
 * Appends one record, rotating first when the file has reached its limit. A
 * logging failure is swallowed: it must never become the crash it describes.
 */
export function appendCrashLog(source: string, error: unknown): Promise<void> {
  const { message, stack } = partsOf(error)
  return appendLine(formatLogLine({ source, message, ...(stack ? { stack } : {}) }))
}

function rendererPayload(payload: unknown): { message: string; stack?: string } {
  if (!payload || typeof payload !== 'object') return { message: String(payload) }
  const { message, stack } = payload as { message?: unknown; stack?: unknown }
  return {
    message: typeof message === 'string' ? message : '(无消息)',
    ...(typeof stack === 'string' && stack ? { stack } : {})
  }
}

export function installCrashLogging(): void {
  // Local only: a minidump must not leave the machine on its own.
  crashReporter.start({ uploadToServer: false })

  process.on('uncaughtException', (error) => {
    void appendCrashLog('main', error)
  })
  process.on('unhandledRejection', (reason) => {
    void appendCrashLog('main', reason)
  })
  app.on('render-process-gone', (_event, _contents, details) => {
    void appendCrashLog(
      'renderer',
      new Error(`渲染进程退出：${details.reason}（退出码 ${details.exitCode}）`)
    )
  })
  app.on('child-process-gone', (_event, details) => {
    // A normal quit is not a crash; the log is for what went wrong.
    if (details.reason === 'clean-exit') return
    void appendCrashLog(
      'child',
      new Error(`${details.type} 进程退出：${details.reason}（退出码 ${details.exitCode}）`)
    )
  })
  ipcMain.on('log:error', (_event, payload: unknown) => {
    const { message, stack } = rendererPayload(payload)
    // The payload is already a plain record, not an Error: format it directly
    // so a renderer message never stringifies to "[object Object]".
    void appendLine(
      formatLogLine({ source: 'renderer', message, ...(stack ? { stack } : {}) })
    )
  })
}
