import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import test from 'node:test'

import { CHANNEL_FILES, wrapIpc } from '../src/main/diagnostics/ipc.ts'
import { installProcessHooks } from '../src/main/diagnostics/process.ts'

/**
 * The IPC half of the diagnostics log: one wrapper, installed once, before any
 * channel is registered (docs/plan/debug-harness.md §D and the plan's
 * "从唯一来源推出来" rule — a new channel that escapes the log has to be a
 * failing test, not a missed habit).
 *
 * The second half of this file reads `src/main` itself: the wrapper only works
 * because `src/main/index.ts` imports it first, and because every module that
 * registers a channel does it on the same `ipcMain` object, after that import.
 */

const MAIN = resolve(import.meta.dirname, '../src/main')

/** An `ipcMain` stand-in with the two methods under test. */
function fakeIpc() {
  const handlers = new Map()
  const listeners = new Map()
  const ipc = {
    handlers,
    listeners,
    handle(channel, listener) {
      handlers.set(channel, listener)
    },
    on(channel, listener) {
      listeners.set(channel, listener)
      return ipc
    }
  }
  return ipc
}

/** A clock the test moves; `now` is read before and after every call. */
function clock() {
  const state = { at: 0 }
  return { state, now: () => state.at }
}

test('快的、成功的那一半不记录；结果原样返回', async () => {
  const ipc = fakeIpc()
  const time = clock()
  const entries = []
  wrapIpc(ipc, (entry) => entries.push(entry), { now: time.now })

  ipc.handle('settings:get', () => ({ theme: 'light' }))
  time.state.at = 12
  assert.deepEqual(await ipc.handlers.get('settings:get')(), { theme: 'light' })
  assert.deepEqual(entries, [])
})

test('超过 200ms 的记录通道名和用时，不记录参数和结果', async () => {
  const ipc = fakeIpc()
  const time = clock()
  const entries = []
  wrapIpc(ipc, (entry) => entries.push(entry), { now: time.now })

  ipc.handle('paper:import', async () => {
    time.state.at += 312
    return { secret: '开题报告' }
  })
  const result = await ipc.handlers.get('paper:import')({}, ['/tmp/机密正文.pdf'])
  assert.equal(result.secret, '开题报告')
  assert.equal(entries.length, 1)
  assert.ok(entries[0].ms > 200 && entries[0].ms < 400, String(entries[0].ms))
  assert.deepEqual(Object.keys(entries[0]).sort(), ['channel', 'kind', 'ms', 'ok'])
  assert.equal(entries[0].channel, 'paper:import')
  assert.equal(entries[0].ok, true)
  assert.equal(JSON.stringify(entries[0]).includes('机密正文'), false)
})

test('失败的那一半记录 ok:false，并且把同一个错误抛回去', async () => {
  const ipc = fakeIpc()
  const time = clock()
  const entries = []
  wrapIpc(ipc, (entry) => entries.push(entry), { now: time.now })

  const failure = new Error('保存失败')
  ipc.handle('writing:save', async () => {
    time.state.at += 3
    throw failure
  })
  await assert.rejects(ipc.handlers.get('writing:save')({}, {}), (error) => error === failure)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].ok, false)
  assert.equal(entries[0].kind, 'save')
  assert.equal(JSON.stringify(entries[0]).includes('保存失败'), false)
})

test('保存与导出有自己的 kind；导出带扩展名', async () => {
  const ipc = fakeIpc()
  const time = clock()
  const entries = []
  wrapIpc(ipc, (entry) => entries.push(entry), { now: time.now })

  assert.deepEqual(CHANNEL_FILES['writing:save'], { kind: 'save' })
  assert.equal(CHANNEL_FILES['writing:export'].kind, 'export')

  time.state.at = 900
  ipc.handle('writing:export', () => {
    time.state.at += 450
    return { path: '/tmp/开题报告.docx' }
  })
  await ipc.handlers.get('writing:export')({}, { format: 'docx' })
  assert.equal(entries.length, 1)
  assert.equal(entries[0].kind, 'export')
  assert.equal(entries[0].format, 'docx')
  assert.equal(JSON.stringify(entries[0]).includes('开题报告'), false)
})

test('只包一次：重复安装不会记两遍', async () => {
  const ipc = fakeIpc()
  const time = clock()
  const entries = []
  wrapIpc(ipc, (entry) => entries.push(entry), { now: time.now })
  wrapIpc(ipc, (entry) => entries.push(entry), { now: time.now })

  ipc.handle('paper:list', async () => {
    time.state.at += 300
    return []
  })
  await ipc.handlers.get('paper:list')()
  assert.equal(entries.length, 1)
})

test('on 也包：同步失败和慢调用都记录', () => {
  const ipc = fakeIpc()
  const time = clock()
  const entries = []
  wrapIpc(ipc, (entry) => entries.push(entry), { now: time.now })

  ipc.on('chat:abort', () => {
    time.state.at += 250
  })
  ipc.listeners.get('chat:abort')({})
  assert.equal(entries.length, 1)
  assert.equal(entries[0].channel, 'chat:abort')
  assert.equal(entries[0].ok, true)

  const failure = new Error('x')
  ipc.on('link:open', () => {
    throw failure
  })
  assert.throws(() => ipc.listeners.get('link:open')({}), (error) => error === failure)
  assert.equal(entries.length, 2)
  assert.equal(entries[1].ok, false)
})

// --- the import order, read off the source ----------------------------------

/**
 * The code of a source file without its comments: a doc comment that mentions
 * `ipcMain.handle(…)` is not a registration, and this scan is about what runs.
 * `//` is only taken when it does not follow a `:`, so an `https://` in a string
 * survives.
 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/** Every `.ts` file under src/main, as paths relative to it. */
async function mainSources(dir = MAIN) {
  const out = []
  for (const name of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, name.name)
    if (name.isDirectory()) out.push(...(await mainSources(full)))
    else if (name.name.endsWith('.ts')) out.push(full)
  }
  return out
}

/** The relative modules a file imports, resolved the way electron-vite does. */
async function importsOf(file) {
  const text = await readFile(file, 'utf8')
  const specs = [...text.matchAll(/(?:from|import)\s+['"](\.[^'"]+)['"]/g)].map((m) => m[1])
  const out = []
  for (const spec of specs) {
    const base = resolve(dirname(file), spec)
    for (const candidate of [base, `${base}.ts`, join(base, 'index.ts')]) {
      if (!candidate.endsWith('.ts')) continue
      try {
        await readFile(candidate, 'utf8')
        out.push(candidate)
        break
      } catch {
        // not that one
      }
    }
  }
  return out
}

test('每一条 ipcMain.handle / ipcMain.on 都在包装之后执行', async () => {
  const index = join(MAIN, 'index.ts')
  const install = join(MAIN, 'diagnostics/install.ts')
  const indexText = await readFile(index, 'utf8')

  // 1. The wrapper is the first thing index.ts evaluates.
  const firstImport = indexText.match(/^import\s.*$/m)[0]
  assert.equal(firstImport, "import './diagnostics/install'", `第一行 import 是：${firstImport}`)

  // 2. It patches the shared ipcMain there and then, at module level.
  const installText = await readFile(install, 'utf8')
  assert.match(installText, /^wrapIpc\(ipcMain,/m, 'install.ts 没有在顶层包装 ipcMain')

  // 3. Nothing the wrapper imports registers a channel: the patch is in place
  //    before the first registration in the whole process.
  const installImports = await importsOf(install)
  for (const file of installImports) {
    const text = stripComments(await readFile(file, 'utf8'))
    assert.equal(
      /ipcMain\.(handle|on)\(/.test(text),
      false,
      `${relative(MAIN, file)} 在包装之前注册了通道`
    )
  }

  // 4. Every file that registers a channel is in index.ts's import graph (so it
  //    evaluates after the first import) and goes through the shared object.
  const reachable = new Set()
  const queue = [index]
  while (queue.length) {
    const file = queue.shift()
    if (reachable.has(file)) continue
    reachable.add(file)
    queue.push(...(await importsOf(file)))
  }
  const found = []
  for (const file of await mainSources()) {
    const text = stripComments(await readFile(file, 'utf8'))
    if (!/ipcMain\.(handle|on)\(/.test(text)) continue
    found.push(file)
    assert.ok(reachable.has(file), `${relative(MAIN, file)} 不在 index.ts 的 import 图里，运行时可能先于包装`)
    assert.match(
      text,
      /import\s*\{[^}]*ipcMain[^}]*\}\s*from\s*'electron'|import\s*\{[^}]*ipcMain[^}]*\}\s*from\s*"electron"/,
      `${relative(MAIN, file)} 用的不是共享的 ipcMain`
    )
  }
  // The scan would pass on an empty set; the app has these two at least.
  assert.ok(found.some((file) => file.endsWith('index.ts')), '没有扫到 index.ts 的通道')
  assert.ok(found.some((file) => file.endsWith('writing/ipc.ts')), '没有扫到 writing/ipc.ts 的通道')
})

// --- the main process's own crashes -----------------------------------------

/**
 * A process stand-in: listeners, and the two queues a real Node process has.
 * `nextTick` and `setImmediate` are separate lists because the order between
 * them is the whole point of the re-arm: ticks run first, immediates after.
 */
function fakeProcess() {
  const listeners = new Map()
  const ticks = []
  const immediates = []
  const timers = []
  return {
    ticks,
    immediates,
    timers,
    on(event, listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener])
    },
    off(event, listener) {
      listeners.set(event, (listeners.get(event) ?? []).filter((item) => item !== listener))
    },
    listenerCount(event) {
      return (listeners.get(event) ?? []).length
    },
    nextTick(callback) {
      ticks.push(callback)
    },
    setImmediate(callback) {
      immediates.push(callback)
    },
    setTimeout(callback) {
      timers.push(callback)
    },
    emit(event, ...args) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(...args)
    }
  }
}

test('未捕获异常先记录，再原样交还：监听器撤掉、错误在下一个 tick 重新抛出', () => {
  const host = fakeProcess()
  const logged = []
  // Electron's handler: it only acts when it is the only listener left.
  let electronSaw = 0
  host.on('uncaughtException', () => {
    if (host.listenerCount('uncaughtException') === 1) electronSaw += 1
  })
  installProcessHooks(host, (error, name) => logged.push({ error, name }))

  const failure = new Error('崩溃')
  host.emit('uncaughtException', failure)

  assert.deepEqual(logged, [{ error: failure, name: undefined }])
  // Our listener is gone; the app's own listener is what is left.
  assert.equal(host.listenerCount('uncaughtException'), 1)
  assert.equal(host.ticks.length, 1)
  // The rethrow becomes a new uncaught exception, with only Electron's
  // listener installed: the dialog happens, as it would without the log.
  assert.throws(() => host.ticks[0](), (error) => error === failure)
  assert.equal(electronSaw, 0)
  host.emit('uncaughtException', failure)
  assert.equal(electronSaw, 1)
})

test('真的 process 没有 setImmediate：退到计时器，重挂仍在重抛之后', () => {
  // Node's `process` object: `setImmediate` is a global, `setTimeout` is on it.
  const host = fakeProcess()
  delete host.setImmediate
  const logged = []
  const fake = { ...host }
  installProcessHooks(host, (error) => logged.push(error))

  const failure = new Error('崩溃')
  host.emit('uncaughtException', failure)
  assert.equal(host.timers.length, 0)
  assert.throws(() => host.ticks[0](), (error) => error === failure)
  // The re-arm is a timer, so it cannot run before the throw in the tick queue.
  assert.equal(fake.immediates.length, 0)
  assert.equal(host.timers.length, 1)
  host.timers[0]()
  assert.equal(host.listenerCount('uncaughtException'), 1)

  const later = new Error('第二次')
  host.emit('uncaughtException', later)
  assert.deepEqual(logged, [failure, later])
})

test('连着的两次未捕获异常都记录：交出控制权之后监听器重新挂上', () => {
  const host = fakeProcess()
  const logged = []
  // Electron's handler: it only acts when it is the last listener standing.
  let electronSaw = 0
  host.on('uncaughtException', () => {
    if (host.listenerCount('uncaughtException') === 1) electronSaw += 1
  })
  installProcessHooks(host, (error) => logged.push(error))

  const first = new Error('第一次崩溃')
  host.emit('uncaughtException', first)
  // The app keeps running after the dialog (Electron's main process does), so
  // the rethrow happens inside its own tick, as it would in the real queue.
  assert.throws(() => host.ticks[0](), (error) => error === first)
  // Re-arm runs after the throw, in the queue that comes next.
  assert.equal(host.ticks.length, 1)
  assert.equal(host.immediates.length, 1)
  host.immediates[0]()
  assert.equal(host.listenerCount('uncaughtException'), 2)

  const second = new Error('第二次崩溃')
  host.emit('uncaughtException', second)
  assert.deepEqual(logged, [first, second], '第二次崩溃没有进日志：监听器没有重新挂上')
  assert.throws(() => host.ticks[1](), (error) => error === second)
  // The default outcome holds for the second one too: during its rethrow ours
  // is off again, and Electron's handler is what is left.
  assert.equal(host.listenerCount('uncaughtException'), 1)
  host.emit('uncaughtException', second)
  assert.equal(electronSaw, 1)
})

test('没处理的拒绝：没有别人的监听器时恢复 Node 的默认（当成未捕获异常抛）', () => {
  const host = fakeProcess()
  const logged = []
  installProcessHooks(host, (error, name) => logged.push({ error, name }))

  const reason = new Error('拒绝')
  host.emit('unhandledRejection', reason)
  assert.deepEqual(logged, [{ error: reason, name: 'UnhandledRejection' }])
  assert.equal(host.listenerCount('unhandledRejection'), 0)
  assert.equal(host.ticks.length, 1)
  assert.throws(() => host.ticks[0](), (error) => error === reason)
  // The next rejection of the session is logged too: the listener comes back
  // once the rethrow has had its turn.
  assert.equal(host.immediates.length, 1)
  host.immediates[0]()
  const later = new Error('又一次拒绝')
  host.emit('unhandledRejection', later)
  assert.deepEqual(logged, [
    { error: reason, name: 'UnhandledRejection' },
    { error: later, name: 'UnhandledRejection' }
  ])
  assert.equal(host.ticks.length, 2)
  assert.throws(() => host.ticks[1](), (error) => error === later)
})

test('没处理的拒绝：还有别人的监听器时，交给它，不重抛', () => {
  const host = fakeProcess()
  const logged = []
  installProcessHooks(host, (error) => logged.push(error))
  // Electron installs its own; adding ours must not take the rejection away.
  host.on('unhandledRejection', () => undefined)

  const reason = new Error('拒绝')
  host.emit('unhandledRejection', reason)
  assert.deepEqual(logged, [reason])
  assert.equal(host.listenerCount('unhandledRejection'), 2)
  assert.equal(host.ticks.length, 0)
})
