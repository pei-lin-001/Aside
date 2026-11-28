import { parentPort } from 'node:worker_threads'
import { grepWalk, type GrepJob } from './grepCore.ts'

/**
 * The worker side of grep: walk, decode and test every line off the main
 * thread, so a catastrophic regular expression cannot freeze the app. Hits are
 * posted as they are found, so a deadline in the runner can terminate the
 * thread and still keep what the reader already has.
 *
 * Jobs arrive over the port one at a time: the runner keeps a finished thread
 * idle and hands the next search to the same one.
 */
const port = parentPort
if (port) {
  const run = (job: GrepJob) => {
    grepWalk({ ...job, onHit: (text) => port.postMessage({ type: 'hit', text }) })
      .then((summary) => port.postMessage({ type: 'done', ...summary }))
      .catch((error) =>
        port.postMessage({
          type: 'error',
          message: error instanceof Error ? error.message : String(error)
        })
      )
  }
  port.on('message', (message: { type?: string; job?: GrepJob } | null) => {
    if (message?.type === 'job' && message.job) run(message.job)
  })
}
