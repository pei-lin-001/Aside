import { Worker } from 'node:worker_threads'
import type { GrepJob } from './grepCore.ts'

export interface GrepOutcome {
  /** Formatted `path:line:text`, in the order the walk found them. */
  hits: string[]
  visited: number
  cappedByFiles: boolean
  cappedByHits: boolean
  timedOut: boolean
  aborted: boolean
  error?: string
}

/** How the worker is started; a test injects a source-file worker. */
export type SpawnGrep = (job: GrepJob) => Worker | Promise<Worker>

/** A search that outlives this has stopped being useful; partial hits are kept. */
export const GREP_TIMEOUT_MS = 10_000

interface GrepMessage {
  type?: string
  text?: string
  visited?: number
  cappedByFiles?: boolean
  cappedByHits?: boolean
  message?: string
}

/**
 * The worker's file name is already absolute (electron-vite joins it with the
 * importing module's `__dirname`). A packaged app keeps `out/**` inside app.asar, but
 * node's Worker reads with its own fs and cannot see an archive, so
 * electron-builder unpacks this one file and the path is redirected to it.
 */
export function workerFile(file: string): string {
  return file.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
}

async function spawnDefault(job: GrepJob): Promise<Worker> {
  // The built main process is CJS and gets the worker's path from the
  // ?modulePath transform; tests run the .ts sources directly instead.
  if (typeof __dirname === 'string') {
    const { default: workerPath } = await import('./grepWorkerPath.ts')
    return new Worker(workerFile(workerPath), { workerData: job })
  }
  const source = './grepWorker.ts'
  return new Worker(new URL(source, import.meta.url), { workerData: job })
}

/**
 * Runs one grep in a worker thread. A stop or the deadline terminates the
 * thread — which is the only way out of a pathological regex — and resolves
 * with everything that was found up to that point.
 */
export async function runGrep(
  job: GrepJob,
  options: { signal?: AbortSignal; timeoutMs?: number; spawn?: SpawnGrep } = {}
): Promise<GrepOutcome> {
  const outcome: GrepOutcome = {
    hits: [],
    visited: 0,
    cappedByFiles: false,
    cappedByHits: false,
    timedOut: false,
    aborted: false
  }
  const timeoutMs = options.timeoutMs ?? GREP_TIMEOUT_MS
  let worker: Worker
  try {
    worker = await (options.spawn ?? spawnDefault)(job)
  } catch (error) {
    return { ...outcome, error: error instanceof Error ? error.message : String(error) }
  }

  await new Promise<void>((resolve) => {
    let finished = false
    let timer: NodeJS.Timeout
    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      void worker.terminate()
      resolve()
    }
    const onAbort = () => {
      outcome.aborted = true
      finish()
    }
    timer = setTimeout(() => {
      outcome.timedOut = true
      finish()
    }, timeoutMs)
    options.signal?.addEventListener('abort', onAbort, { once: true })
    if (options.signal?.aborted) {
      outcome.aborted = true
      finish()
      return
    }

    worker.on('message', (message: GrepMessage) => {
      if (message?.type === 'hit' && typeof message.text === 'string') outcome.hits.push(message.text)
      else if (message?.type === 'done') {
        outcome.visited = message.visited ?? 0
        outcome.cappedByFiles = message.cappedByFiles === true
        outcome.cappedByHits = message.cappedByHits === true
        finish()
      } else if (message?.type === 'error') {
        outcome.error = message.message ?? 'grep 失败'
        finish()
      }
    })
    // The worker's own error event: a crash before it could report anything.
    worker.on('error', (error) => {
      outcome.error = error instanceof Error ? error.message : String(error)
      finish()
    })
    worker.on('exit', () => {
      if (!finished) {
        outcome.error = outcome.error ?? 'grep 进程意外退出'
        finish()
      }
    })
  })
  return outcome
}
