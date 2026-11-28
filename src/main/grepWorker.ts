import { parentPort, workerData } from 'node:worker_threads'
import { grepWalk, type GrepJob } from './grepCore.ts'

/**
 * The worker side of grep: walk, decode and test every line off the main
 * thread, so a catastrophic regular expression cannot freeze the app. Hits are
 * posted as they are found, so a deadline in the runner can terminate the
 * thread and still keep what the reader already has.
 */
const port = parentPort
if (port) {
  const job = workerData as GrepJob
  grepWalk({ ...job, onHit: (text) => port.postMessage({ type: 'hit', text }) })
    .then((summary) => port.postMessage({ type: 'done', ...summary }))
    .catch((error) =>
      port.postMessage({
        type: 'error',
        message: error instanceof Error ? error.message : String(error)
      })
    )
}
