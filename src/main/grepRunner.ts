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

/** How a worker is started; a test injects a fake one to count the starts. */
export type SpawnGrep = () => Worker | Promise<Worker>

/** A search that outlives this has stopped being useful; partial hits are kept. */
export const GREP_TIMEOUT_MS = 10_000
/** How long a finished search keeps its thread warm for the next one. */
export const GREP_IDLE_MS = 60_000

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

function emptyOutcome(): GrepOutcome {
  return {
    hits: [],
    visited: 0,
    cappedByFiles: false,
    cappedByHits: false,
    timedOut: false,
    aborted: false
  }
}

async function spawnWorker(): Promise<Worker> {
  // The built main process is CJS and gets the worker's path from the
  // ?modulePath transform; tests run the .ts sources directly instead.
  if (typeof __dirname === 'string') {
    const { default: workerPath } = await import('./grepWorkerPath.ts')
    return new Worker(workerFile(workerPath))
  }
  const source = './grepWorker.ts'
  return new Worker(new URL(source, import.meta.url))
}

interface Parked {
  worker: Worker
  timer: NodeJS.Timeout
}

export interface GrepRunner {
  run(job: GrepJob, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<GrepOutcome>
  /** Ends the idle thread; the next search starts a fresh one. */
  stop(): void
}

/**
 * Runs greps on worker threads. Spawning the thread is most of an empty search
 * (33 ms measured), so the last one is kept idle for a minute and the next call
 * reuses it; a search that timed out, was stopped, or failed is never reused —
 * a pathological regex leaves a thread in a state nothing can inspect.
 *
 * A thread serves one search at a time: a second search arriving while the idle
 * one is busy gets a worker of its own, so concurrency and results stay exactly
 * as they were when every call had its own thread.
 */
export function createGrepRunner(spawn: SpawnGrep, idleMs = GREP_IDLE_MS): GrepRunner {
  let idle: Parked | null = null

  const forget = (worker: Worker) => {
    if (idle?.worker !== worker) return
    clearTimeout(idle.timer)
    idle = null
  }

  const start = async (): Promise<Worker> => {
    const worker = await spawn()
    // Kept for the whole life of the thread: an idle thread that crashes must
    // not leave a dead worker in the pool, nor an unhandled 'error' event.
    worker.on('exit', () => forget(worker))
    worker.on('error', () => forget(worker))
    return worker
  }

  const takeIdle = (): Worker | null => {
    const parked = idle
    if (!parked) return null
    clearTimeout(parked.timer)
    idle = null
    // A worker is unref'd while parked so it cannot hold the app (or a test)
    // open; it must count as running work while it searches.
    parked.worker.ref()
    return parked.worker
  }

  const kill = (worker: Worker) => {
    void worker.terminate().catch(() => undefined)
  }

  const park = (worker: Worker) => {
    if (idle) {
      kill(worker)
      return
    }
    worker.unref()
    const timer = setTimeout(() => {
      if (idle?.worker !== worker) return
      idle = null
      kill(worker)
    }, idleMs)
    timer.unref()
    idle = { worker, timer }
  }

  const execute = async (
    worker: Worker,
    job: GrepJob,
    timeoutMs: number,
    signal: AbortSignal | undefined
  ): Promise<GrepOutcome> => {
    const outcome = emptyOutcome()
    // Only a search that reported its own summary leaves a thread worth reusing.
    let reusable = false
    await new Promise<void>((resolve) => {
      let finished = false
      let timer: NodeJS.Timeout
      const cleanup = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        worker.off('message', onMessage)
        worker.off('error', onError)
        worker.off('exit', onExit)
      }
      const finish = () => {
        if (finished) return
        finished = true
        cleanup()
        resolve()
      }
      function onAbort() {
        outcome.aborted = true
        finish()
      }
      function onMessage(message: GrepMessage) {
        if (message?.type === 'hit' && typeof message.text === 'string') outcome.hits.push(message.text)
        else if (message?.type === 'done') {
          outcome.visited = message.visited ?? 0
          outcome.cappedByFiles = message.cappedByFiles === true
          outcome.cappedByHits = message.cappedByHits === true
          reusable = true
          finish()
        } else if (message?.type === 'error') {
          outcome.error = message.message ?? 'grep 失败'
          finish()
        }
      }
      // The worker's own error event: a crash before it could report anything.
      function onError(error: Error) {
        outcome.error = error instanceof Error ? error.message : String(error)
        finish()
      }
      function onExit() {
        if (!finished) {
          outcome.error = outcome.error ?? 'grep 进程意外退出'
          finish()
        }
      }

      timer = setTimeout(() => {
        outcome.timedOut = true
        finish()
      }, timeoutMs)
      signal?.addEventListener('abort', onAbort, { once: true })
      worker.on('message', onMessage)
      worker.on('error', onError)
      worker.on('exit', onExit)
      // The job travels over the port: the same thread takes the next one too.
      try {
        worker.postMessage({ type: 'job', job })
      } catch (error) {
        // A thread that died between parking and reuse cannot take it.
        outcome.error = error instanceof Error ? error.message : String(error)
        finish()
      }
    })

    if (reusable) park(worker)
    else kill(worker)
    return outcome
  }

  const run = async (
    request: GrepJob,
    options: { signal?: AbortSignal; timeoutMs?: number } = {}
  ): Promise<GrepOutcome> => {
    const timeoutMs = options.timeoutMs ?? GREP_TIMEOUT_MS
    if (options.signal?.aborted) return { ...emptyOutcome(), aborted: true }
    const reused = takeIdle()
    if (reused) return execute(reused, request, timeoutMs, options.signal)
    let worker: Worker
    try {
      worker = await start()
    } catch (error) {
      return { ...emptyOutcome(), error: error instanceof Error ? error.message : String(error) }
    }
    return execute(worker, request, timeoutMs, options.signal)
  }

  return {
    run,
    stop() {
      const parked = idle
      idle = null
      if (!parked) return
      clearTimeout(parked.timer)
      kill(parked.worker)
    }
  }
}

const defaultSpawn: SpawnGrep = () => spawnWorker()
const defaultRunner = createGrepRunner(defaultSpawn)

/** Runners are per spawn function, so an injected fake never sees the real pool. */
const runners = new WeakMap<SpawnGrep, GrepRunner>()

function runnerFor(spawn: SpawnGrep): GrepRunner {
  let runner = runners.get(spawn)
  if (!runner) {
    runner = createGrepRunner(spawn)
    runners.set(spawn, runner)
  }
  return runner
}

/**
 * Runs one grep in a worker thread. A stop or the deadline terminates the
 * thread — which is the only way out of a pathological regex — and resolves
 * with everything that was found up to that point. A clean search keeps its
 * thread idle for the next call.
 */
export function runGrep(
  job: GrepJob,
  options: { signal?: AbortSignal; timeoutMs?: number; spawn?: SpawnGrep } = {}
): Promise<GrepOutcome> {
  const runner = options.spawn ? runnerFor(options.spawn) : defaultRunner
  return runner.run(job, options)
}

/** Ends the shared idle thread, if any; the next search starts a new one. */
export function stopIdleGrep(spawn?: SpawnGrep): void {
  if (spawn) runnerFor(spawn).stop()
  else defaultRunner.stop()
}
