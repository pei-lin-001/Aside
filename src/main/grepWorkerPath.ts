// electron-vite bundles the worker on its own and returns its absolute path; a
// self-contained bundle is what lets a packaged app unpack just this one file.
// The import is dynamic (see grepRunner.ts) so plain Node tests never load the
// build-time `?modulePath` transform.
import workerPath from './grepWorker?modulePath'

export default workerPath
