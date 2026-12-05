/**
 * One standing session: a hidden app, a unix socket, and nothing else.
 *
 * Started detached by `pnpm dbg start`; never by hand. Lifecycle in one place:
 *
 * - the socket is created only after the app has booted, so a successful
 *   connect from the CLI is proof that commands can run;
 * - every command answers one JSON line and bumps `lastUsedAt` in `<id>.json`;
 * - 30 minutes without a command, SIGTERM, SIGINT or the app quitting all lead
 *   to the same `shutdown`, which removes the socket and the meta file. A socket
 *   left behind would make the next command wait on a connection nobody answers.
 */
import { createServer } from 'node:net'
import { rmSync } from 'node:fs'
import { launchApp, setWindowSize, waitForApp } from '../../e2e/harness.mjs'
import { VIEWPORT_HEIGHT } from '../../src/shared/debug.ts'
import { parseArgs } from './args.mjs'
import { createCommands } from './commands.mjs'
import { paintedTheme } from './page.mjs'
import { provenance } from './provenance.mjs'
import { IDLE_MS, ensureBuild, metaPath, removeSessionFiles, socketPath, writeMeta } from './session.mjs'

const { flags } = parseArgs(process.argv.slice(2))
const id = flags.id
if (typeof id !== 'string' || !id) {
  console.error('server.mjs 需要 --id')
  process.exit(2)
}

const seedName = typeof flags.seed === 'string' ? flags.seed : 'tour'
if (flags.w !== undefined && !Number.isFinite(Number(flags.w))) {
  console.error(`--w 不是数字：${flags.w}`)
  process.exit(2)
}
const requestedWidth = flags.w === undefined ? null : Number(flags.w)
const requestedTheme = flags.theme === undefined ? null : flags.theme
if (requestedTheme !== null && requestedTheme !== 'light' && requestedTheme !== 'dark') {
  console.error(`--theme 只能是 light 或 dark，收到 ${requestedTheme}`)
  process.exit(2)
}

let app = null
let server = null
let idle = null
let leaving = false
let meta = { id, pid: process.pid, seed: seedName, startedAt: Date.now(), lastUsedAt: Date.now() }

const log = (...parts) => console.log(`[dbg ${id}]`, ...parts)

/** 30 minutes without a command is nobody's session: the app goes, the socket goes. */
function armIdle() {
  if (idle) clearTimeout(idle)
  idle = setTimeout(() => {
    log(`${Math.round(IDLE_MS / 60000)} 分钟没有命令，自己退出`)
    void shutdown('idle')
  }, IDLE_MS)
  idle.unref?.()
}

async function shutdown(reason, code = 0) {
  if (leaving) return
  leaving = true
  if (idle) clearTimeout(idle)
  log(`退出：${reason}`)
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()))
  removeSessionFiles(id)
  try {
    await app?.close()
  } catch (error) {
    console.error('[dbg] 关闭应用失败', error)
  }
  process.exit(code)
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('uncaughtException', (error) => {
  console.error('[dbg] uncaughtException', error)
  void shutdown('uncaughtException', 1)
})
process.on('unhandledRejection', (error) => {
  console.error('[dbg] unhandledRejection', error)
  void shutdown('unhandledRejection', 1)
})
// A socket and a meta file that outlive their server are what makes the next
// command hang; both are removed however the process ends.
process.on('exit', () => {
  rmSync(socketPath(id), { force: true })
  rmSync(metaPath(id), { force: true })
})

/** Start the app, give it the size and theme the session was asked for. */
async function boot() {
  app = await launchApp({ seed: seedName, label: `dbg-${seedName}` })
  const page = app.page
  app.app.on('close', () => void shutdown('app closed'))
  await waitForApp(page)
  // The bridge is installed by the renderer's own module graph, a moment after
  // the first commit. A `goto` in that gap would answer "bridge missing" for a
  // bridge that is about to exist, so the session waits for it — and carries on
  // without it when it never comes (worker A's bridge is optional).
  await page
    .waitForFunction('typeof window.__asideDebug === "object"', undefined, { timeout: 3000 })
    .catch(() => undefined)
  const launch = app.seedLaunch ?? {}
  const width = requestedWidth ?? launch.width ?? 1280
  const height = launch.height ?? VIEWPORT_HEIGHT
  if (width !== launch.width || height !== launch.height) await setWindowSize(page, width, height)
  // The launch handle goes in as well: `dbg act --os` shows the window for the
  // length of one real click and reads its content bounds from the main process.
  const run = createCommands({ page, app, root: process.cwd(), ensureBuild })
  // A theme the seed did not boot in goes through the app's own path, exactly
  // like `dbg theme` does later: settings write, one page reload.
  const theme = requestedTheme ?? launch.theme ?? (await paintedTheme(page))
  if (requestedTheme && requestedTheme !== (await paintedTheme(page))) {
    await run({ cmd: 'theme', theme: requestedTheme })
  }
  meta = {
    ...meta,
    socket: socketPath(id),
    out: process.env.ASIDE_E2E_OUT || 'out-e2e',
    width,
    height,
    theme,
    userData: app.userData,
    // The temp root this launch created: the only handle on the app after the
    // server is gone, if the server is killed rather than stopped.
    root: app.root,
    appPid: app.app.process().pid,
    log: `${id}.log`
  }
  return { run }
}

boot()
  .then(({ run }) => {
    writeMeta(meta)
    server = createServer((socket) => {
      let buffer = ''
      let answered = false
      socket.setEncoding('utf8')
      socket.on('data', (chunk) => {
        buffer += chunk
        const newline = buffer.indexOf('\n')
        if (newline < 0 || answered) return
        answered = true
        void handle(socket, run, buffer.slice(0, newline))
      })
      socket.on('error', () => undefined)
    })
    server.on('error', (error) => {
      console.error('[dbg] socket error', error)
      void shutdown('socket error', 1)
    })
    server.listen(socketPath(id), () => {
      log(`就绪：${seedName} ${meta.width}x${meta.height} ${meta.theme}`)
      armIdle()
    })
  })
  .catch((error) => {
    console.error('[dbg] 启动失败', error)
    void shutdown('boot failed', 1)
  })

/** One command in, one `DbgReply` out, timed around the handler. */
async function handle(socket, run, line) {
  const started = Date.now()
  let reply
  let command = null
  try {
    command = JSON.parse(line || '{}')
  } catch (error) {
    reply = { ok: false, error: `命令不是 JSON：${error.message}`, ms: Date.now() - started }
  }
  if (!reply) {
    // Where the answer came from, measured for every command (the plan's
    // principle 1). It never decides whether the command runs or what it
    // answers: a provenance line that failed is `null` there, not an error here.
    const via = await provenance({ app }, command).catch(() => null)
    try {
      reply = { ok: true, data: await run(command), via, ms: Date.now() - started }
    } catch (error) {
      reply = { ok: false, error: error?.message ?? String(error), via, ms: Date.now() - started }
    }
  }
  meta.lastUsedAt = Date.now()
  try {
    writeMeta(meta)
  } catch {
    // A meta file that cannot be written is not worth failing a command over.
  }
  armIdle()
  socket.end(`${JSON.stringify(reply)}\n`)
}
