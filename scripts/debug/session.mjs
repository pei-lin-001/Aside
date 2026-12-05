/**
 * The standing sessions: where they live, how one is started, listed and
 * stopped.
 *
 * A session is a background node process (`server.mjs`) that owns one hidden
 * Electron built from `out-e2e` and one unix socket. Everything about it is a
 * file under `/tmp/aside-dbg`:
 *
 *   <id>.sock   the socket the commands go to
 *   <id>.json   who it is: pid, seed, size, theme, when it started, when it was
 *               last used
 *   <id>.log    the server's own output, for when a start fails
 *
 * A session that is not used for 30 minutes stops itself. A session whose
 * process is gone is not listed, and its files are removed the next time
 * anybody looks: a dead socket left behind would make the next `goto` hang on a
 * connection nobody answers.
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createConnection } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = join(HERE, '..', '..')
export const DBG_DIR = process.env.ASIDE_DBG_DIR || '/tmp/aside-dbg'

/** The build the session runs: the e2e build, in this worker's own folder. */
export const OUT_NAME = process.env.ASIDE_E2E_OUT || 'out-e2e'
export const OUT_DIR = join(ROOT, OUT_NAME)

export const IDLE_MS = 30 * 60 * 1000

export const socketPath = (id) => join(DBG_DIR, `${id}.sock`)
export const metaPath = (id) => join(DBG_DIR, `${id}.json`)
export const logPath = (id) => join(DBG_DIR, `${id}.log`)

function ensureDir() {
  mkdirSync(DBG_DIR, { recursive: true })
}

/** Every `<id>.json` in the session folder, newest first. */
export function readMetas() {
  ensureDir()
  const metas = []
  for (const name of readdirSync(DBG_DIR)) {
    if (!name.endsWith('.json')) continue
    try {
      metas.push(JSON.parse(readFileSync(join(DBG_DIR, name), 'utf8')))
    } catch {
      // Not parsable right now: leave it. It is another worker's file, and a
      // reader that deletes what it cannot read is why a live session's id went
      // missing — the write is atomic now, so this is a foreign or damaged file
      // and skipping it for one round costs nothing.
    }
  }
  return metas.sort((a, b) => b.startedAt - a.startedAt)
}

/** Whether a pid is alive. `EPERM` is a process this user cannot signal, so it exists. */
function processAlive(pid) {
  if (!Number.isFinite(pid)) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/** Whether something is listening on the socket, i.e. the server is alive. */
export function socketAlive(path, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = createConnection(path)
    const done = (alive) => {
      socket.destroy()
      resolve(alive)
    }
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.setTimeout(timeoutMs, () => done(false))
  })
}

/** Remove a session's files. Only ever called for one id at a time. */
export function removeSessionFiles(id) {
  rmSync(socketPath(id), { force: true })
  rmSync(metaPath(id), { force: true })
}

/** `pid command` lines from pgrep; nothing when it cannot run (EPERM, no binary). */
function pgrepLines(args) {
  const result = spawnSync('pgrep', args, { encoding: 'utf8', timeout: 5000 })
  if (result.error || result.status !== 0 || typeof result.stdout !== 'string') return []
  return result.stdout.split('\n').map((line) => line.trim()).filter(Boolean)
}

/**
 * The hidden app a session's server left behind when it died without closing it.
 *
 * Playwright's Electron child is tied to the server by a pipe and usually goes
 * with it, but "usually" is not a cleanup rule. What is precise: this launch's
 * own temp root, a `mkdtemp` name that appears in the app's command line
 * (`--user-data-dir=<root>/chromium`) and in nobody else's process. Only pids
 * whose command line carries exactly that root are killed — never a pattern
 * over all Electron processes, which on this machine would include the
 * reader's own app and every other worker's test.
 */
export function reapSessionApp(meta) {
  if (!meta?.root) return []
  const killed = []
  for (const line of pgrepLines(['-lf', meta.root])) {
    const [pid, ...rest] = line.split(/\s+/)
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue
    if (!rest.join(' ').includes(meta.root)) continue
    try {
      process.kill(Number(pid), 'SIGKILL')
      killed.push(Number(pid))
    } catch {
      // Gone in between.
    }
  }
  return killed
}

/**
 * The sessions that are alive right now.
 *
 * A session is listed when its socket answers, and also when its server process
 * is still running but the socket does not answer *this instant* — a boot that has
 * written its meta and not yet listened, a server in the middle of a command, or a
 * sandbox that shares the files but not the sockets. The second case is
 * `reachable: false`: it has an id and a pid, which is what `ls` exists to say.
 *
 * Deleting a session's files here is reserved for the case where the process is
 * gone too. Deleting on one unanswered connect is what made `ls` report an empty
 * array while a session was running: two workers' commands overlapped, one of them
 * read the other's meta in the boot window, and removed the meta and the socket of
 * a session that was about to answer.
 */
export async function liveSessions() {
  const alive = []
  for (const meta of readMetas()) {
    if (!meta?.id) continue
    if (await socketAlive(socketPath(meta.id))) {
      alive.push({ ...meta, reachable: true })
      continue
    }
    if (processAlive(meta.pid)) {
      alive.push({ ...meta, reachable: false })
      continue
    }
    // The server is gone, so nothing can answer on that socket any more. Its
    // files go now (a stale socket makes the next command hang), and so does
    // the app it may have left running.
    reapSessionApp(meta)
    removeSessionFiles(meta.id)
  }
  return alive
}

/**
 * The session a command goes to: `--id`, or the most recently started one.
 *
 * A session whose socket does not answer cannot run a command, so it is not a
 * candidate — unless the caller is `stop`, which has to be able to shut one down
 * (`reachableOnly: false`). The error names them instead of saying 「没有会话」: an
 * id and a pid are what a person needs to look at the log.
 */
export async function resolveSession(id, { reachableOnly = true } = {}) {
  const live = await liveSessions()
  if (id) {
    const found = live.find((meta) => meta.id === id || meta.id.startsWith(id))
    if (!found)
      throw new Error(
        `没有 id 为 ${id} 的会话，正在运行的是：${live.map((meta) => meta.id).join('、') || '（没有）'}`
      )
    if (reachableOnly && found.reachable === false)
      throw new Error(
        `会话 ${found.id} 的进程 ${found.pid} 还在，但它的 socket 连不上；用 pnpm dbg stop --id ${found.id} 结束它`
      )
    return found
  }
  const candidates = reachableOnly ? live.filter((meta) => meta.reachable !== false) : live
  if (!candidates.length) {
    const stuck = live.map((meta) => `${meta.id}（进程 ${meta.pid} 还在，socket 连不上）`)
    throw new Error(
      stuck.length
        ? `有会话但连不上：${stuck.join('、')}。用 pnpm dbg stop --id <id> 结束它`
        : '没有正在运行的调试会话，先运行 pnpm dbg start'
    )
  }
  return candidates[0]
}

/**
 * The newest mtime under a folder, skipping the build output and dependencies.
 *
 * `accept` narrows what counts as a source file; the provenance line asks only
 * about `src/**` extensions, while `ensureBuild` counts everything under `src/`.
 * Exported so both read the same tree the same way.
 */
export function newestSource(dir, accept = null, seen = { at: 0, path: '' }) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) newestSource(path, accept, seen)
    else {
      if (accept && !accept(path)) continue
      const { mtimeMs } = statSync(path)
      if (mtimeMs > seen.at) {
        seen.at = mtimeMs
        seen.path = path
      }
    }
  }
  return seen
}

/**
 * The e2e build, built first when it is missing or older than `src/`.
 *
 * Only `src/` is compared: the app's own build inputs. A stale bundle is the
 * one failure mode that looks like a broken product (the old worker notes: a
 * bundle from before an export fix still reported the placeholder), so it is
 * never used silently.
 */
export function ensureBuild({ force = false, quiet = false } = {}) {
  const entry = join(OUT_DIR, 'main', 'index.js')
  const source = newestSource(join(ROOT, 'src'))
  const stale = force || !existsSync(entry) || statSync(entry).mtimeMs < source.at
  if (!stale) return { built: false, ms: 0, out: OUT_DIR }
  const started = Date.now()
  if (!quiet)
    console.error(
      `[dbg] ${existsSync(entry) ? `${source.path} 比构建新` : '没有构建'}，先构建 ${OUT_NAME}…`
    )
  const result = spawnSync('pnpm', ['-s', 'exec', 'electron-vite', 'build', '--outDir', OUT_NAME], {
    cwd: ROOT,
    stdio: quiet ? 'pipe' : 'inherit',
    encoding: 'utf8'
  })
  if (result.status !== 0)
    throw new Error(`构建 ${OUT_NAME} 失败：\n${result.stderr || result.stdout || result.error?.message || ''}`)
  return { built: true, ms: Date.now() - started, out: OUT_DIR }
}

const stamp = () => {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-` +
    Math.random().toString(36).slice(2, 6)
  )
}

/** Poll a condition until it holds or the deadline passes. */
async function until(check, { timeoutMs, stepMs = 50 }) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await check()) return true
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, stepMs))
  }
}

/**
 * Start a session and wait until it answers: the socket exists and something
 * connects to it. The server opens the socket only after the app has booted, so
 * a successful connect means the session is ready for commands.
 */
export async function startSession({ seed = 'tour', width, theme, budgetMs = 15_000, build = true }) {
  if (build) ensureBuild()
  ensureDir()
  const id = stamp()
  const log = logPath(id)
  const fd = openSync(log, 'a')
  const args = [join(HERE, 'server.mjs'), '--id', id, '--seed', seed]
  if (width) args.push('--w', String(width))
  if (theme) args.push('--theme', theme)
  const started = Date.now()
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', fd, fd],
    env: { ...process.env, ASIDE_DEBUG: '1' }
  })
  child.unref()

  const ready = await until(() => socketAlive(socketPath(id), 200), { timeoutMs: budgetMs, stepMs: 100 })
  if (!ready) {
    // The server's own log says why; leave the files for the message, then take
    // them away so the next start does not see a dead session.
    let tail = ''
    try {
      tail = readFileSync(log, 'utf8').trim().split('\n').slice(-12).join('\n')
    } catch {
      // No log yet: the process died before it could write one.
    }
    try {
      process.kill(child.pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
    removeSessionFiles(id)
    throw new Error(`会话 ${id} 在 ${budgetMs}ms 内没有就绪。服务器最后的输出：\n${tail || '(空)'}`)
  }
  const meta = JSON.parse(readFileSync(metaPath(id), 'utf8'))
  return { ...meta, ms: Date.now() - started, logPath: log }
}

/**
 * Stop one session by its own pid, and wait until its files are gone. Never a
 * pattern: the reader's app and the other workers' sessions are Electron too.
 */
export async function stopSession(meta, { timeoutMs = 10_000 } = {}) {
  const started = Date.now()
  try {
    process.kill(meta.pid, 'SIGTERM')
  } catch {
    // Already gone; the cleanup below is still the right thing to do.
  }
  const gone = await until(() => !existsSync(socketPath(meta.id)), { timeoutMs, stepMs: 50 })
  if (!gone) {
    try {
      process.kill(meta.pid, 'SIGKILL')
    } catch {
      // Gone in between.
    }
    await until(() => !existsSync(socketPath(meta.id)), { timeoutMs: 3000, stepMs: 50 })
  }
  removeSessionFiles(meta.id)
  return { id: meta.id, ms: Date.now() - started, forced: !gone }
}

/**
 * The server's record of a command, so `ls` can say when it was last used.
 *
 * Written to a temp file and renamed into place: `writeFileSync` truncates first,
 * so a reader in the same millisecond would see an empty file. Two workers' `ls`
 * and commands do overlap (607 calls in one round), and the reader is not allowed
 * to mistake that for a dead session.
 */
export function writeMeta(meta) {
  ensureDir()
  const path = metaPath(meta.id)
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(meta, null, 2))
  renameSync(temp, path)
}
