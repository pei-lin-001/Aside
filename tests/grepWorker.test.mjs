import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { Worker } from 'node:worker_threads'

import {
  GREP_IDLE_MS,
  GREP_TIMEOUT_MS,
  createGrepRunner,
  runGrep,
  stopIdleGrep,
  workerFile
} from '../src/main/grepRunner.ts'
import { runTool } from '../src/main/tools.ts'
import { minDuration } from './helpers/timing.mjs'

async function workspace(t) {
  const base = await mkdtemp(join(tmpdir(), 'study-chat-grep-'))
  const root = join(base, 'project')
  await mkdir(root)
  t.after(() => rm(base, { recursive: true, force: true }))
  return root
}

const job = (root, pattern, extra = {}) => ({
  root,
  from: root,
  pattern,
  maxHits: 80,
  maxFiles: 4000,
  ...extra
})

test('grep 在 worker 里跑完整流程，命中按行走', async (t) => {
  const root = await workspace(t)
  await writeFile(join(root, 'a.md'), 'alpha one\nbeta\nALPHA two\n')
  await writeFile(join(root, 'b.txt'), 'nothing\n')

  const outcome = await runGrep(job(root, 'alpha'))
  assert.equal(outcome.error, undefined)
  assert.equal(outcome.timedOut, false)
  assert.equal(outcome.aborted, false)
  assert.equal(outcome.visited, 2)
  assert.deepEqual(outcome.hits, ['a.md:1:alpha one', 'a.md:3:ALPHA two'])
  assert.equal(GREP_TIMEOUT_MS, 10_000)
})

test('灾难性正则在期限内终止，进程和部分结果都还在', async (t) => {
  const root = await workspace(t)
  await writeFile(join(root, 'slow.txt'), `${'a'.repeat(40)}b\n`)
  const { ms, result: outcome } = await minDuration(() =>
    runGrep(job(root, '(a+)+$'), { timeoutMs: 300 })
  )

  assert.equal(outcome.timedOut, true)
  assert.equal(outcome.aborted, false)
  // Still responsive: the deadline, not the regex, ended it.
  assert.ok(ms < 5000, `took ${ms}ms`)
  assert.deepEqual(outcome.hits, [])
})

test('停止信号会杀掉正在跑的正则，并保留之前的命中', async (t) => {
  const root = await workspace(t)
  await writeFile(join(root, 'first.txt'), 'needle\n')
  await writeFile(join(root, 'slow.txt'), `${'a'.repeat(40)}b needle\n`)

  // The stop fires on the first hit arriving, not after a fixed delay. A busy
  // machine can spend longer than any delay just starting the thread, and the
  // stop would then land before there was a hit to keep — the case this test
  // exists to check would be gone, and it would fail on an empty list.
  let stop = null
  const spawn = () => {
    const worker = new Worker(new URL('../src/main/grepWorker.ts', import.meta.url))
    worker.on('message', (message) => {
      // One macrotask after the hit: the runner's own listener has recorded it
      // by then, so the list asserted on already holds it when the stop lands.
      if (message?.type === 'hit') setImmediate(() => stop?.abort())
    })
    return worker
  }
  t.after(() => stopIdleGrep(spawn))

  const controller = new AbortController()
  stop = controller
  const started = performance.now()
  const outcome = await runGrep(job(root, 'needle|(a+)+$'), {
    spawn,
    signal: controller.signal
  })
  const elapsed = performance.now() - started

  assert.equal(outcome.aborted, true)
  assert.equal(outcome.timedOut, false)
  // A single run, so the bound only says the stop ended the search instead of
  // the pathological regex running to completion: 5 s is far above the cost of
  // one thread start even on a loaded machine, and the case cannot be repeated
  // because each repetition would need its own stop.
  assert.ok(elapsed < 5000, `took ${elapsed.toFixed(0)}ms`)
  // Work finished before the stop is kept, not thrown away.
  assert.deepEqual(outcome.hits, ['first.txt:1:needle'])
})

test('打包后把 worker 路径改到 app.asar.unpacked，开发构建保持不变', () => {
  const packaged =
    '/Applications/旁问.app/Contents/Resources/app.asar/out/main/chunks/grepWorker-ab.js'
  assert.equal(
    workerFile(packaged),
    '/Applications/旁问.app/Contents/Resources/app.asar.unpacked/out/main/chunks/grepWorker-ab.js'
  )
  // The dev build has the worker next to the main bundle.
  const dev = '/repo/out/main/chunks/grepWorker-ab.js'
  assert.equal(workerFile(dev), dev)
  // Windows separators are kept as they are.
  assert.equal(
    workerFile('C:\\App\\resources\\app.asar\\out\\main\\chunks\\grepWorker-ab.js'),
    'C:\\App\\resources\\app.asar.unpacked\\out\\main\\chunks\\grepWorker-ab.js'
  )
  // Already unpacked: leave it alone.
  const unpacked = '/x/app.asar.unpacked/out/main/chunks/grepWorker-ab.js'
  assert.equal(workerFile(unpacked), unpacked)
  // Only a path segment named app.asar counts.
  assert.equal(workerFile('/x/app.asarchive/worker.js'), '/x/app.asarchive/worker.js')
})

test('worker 文件不见了是工具错误，不会让主进程崩掉', async (t) => {
  const root = await workspace(t)
  const outcome = await runGrep(job(root, 'needle'), {
    spawn: () => new Worker('/tmp/definitely-missing-grep-worker-xyz.js')
  })
  assert.ok(outcome.error)
  assert.deepEqual(outcome.hits, [])
})

test('已经停止的回合不会启动工具，更不会搜整个项目', async (t) => {
  const root = await workspace(t)
  await writeFile(join(root, 'a.md'), 'needle\n')
  const controller = new AbortController()
  controller.abort()

  const grep = await runTool(root, 'grep', { pattern: 'needle' }, { signal: controller.signal })
  assert.deepEqual(grep, { ok: false, text: '已停止，没有执行' })
  const find = await runTool(root, 'find', { pattern: '*.md' }, { signal: controller.signal })
  assert.deepEqual(find, { ok: false, text: '已停止，没有执行' })
})

test('worker 起不来时返回错误，不把异常抛给对话', async () => {
  const outcome = await runGrep(job('/tmp', 'x'), {
    spawn: () => {
      throw new Error('worker 启动失败')
    }
  })
  assert.equal(outcome.error, 'worker 启动失败')
  assert.deepEqual(outcome.hits, [])
})

// A worker that speaks the runner's protocol without touching the disk, so a
// test can count thread starts instead of timing them.
const FAKE_WORKER = `
import { parentPort } from 'node:worker_threads'
parentPort.on('message', (message) => {
  if (message?.type !== 'job') return
  if (message.job.pattern === 'hang') return
  parentPort.postMessage({ type: 'hit', text: 'fake:' + message.job.pattern })
  parentPort.postMessage({ type: 'done', visited: 1, cappedByFiles: false, cappedByHits: false })
})
`

async function fakeWorker(t, root) {
  const file = join(root, 'fake-worker.mjs')
  await writeFile(file, FAKE_WORKER)
  let starts = 0
  const spawn = () => {
    starts += 1
    return new Worker(file)
  }
  t.after(() => stopIdleGrep(spawn))
  return { spawn, starts: () => starts }
}

test('干净的搜索留着线程给下一次，结果和上限与一次一线程时一致', async (t) => {
  const root = await workspace(t)
  const fake = await fakeWorker(t, root)
  assert.equal(GREP_IDLE_MS, 60_000)

  const first = await runGrep(job(root, 'one'), { spawn: fake.spawn })
  const second = await runGrep(job(root, 'two'), { spawn: fake.spawn })
  assert.deepEqual(first, {
    hits: ['fake:one'],
    visited: 1,
    cappedByFiles: false,
    cappedByHits: false,
    timedOut: false,
    aborted: false
  })
  assert.deepEqual(second.hits, ['fake:two'])
  // One thread served both searches.
  assert.equal(fake.starts(), 1)
})

test('超时或停止的线程不再复用，下一次起新线程', async (t) => {
  const root = await workspace(t)
  const fake = await fakeWorker(t, root)

  const timedOut = await runGrep(job(root, 'hang'), { spawn: fake.spawn, timeoutMs: 100 })
  assert.equal(timedOut.timedOut, true)
  assert.equal(timedOut.aborted, false)
  assert.equal(fake.starts(), 1)

  const recovered = await runGrep(job(root, 'ok'), { spawn: fake.spawn })
  assert.deepEqual(recovered.hits, ['fake:ok'])
  assert.equal(fake.starts(), 2)

  const controller = new AbortController()
  const running = runGrep(job(root, 'hang'), { spawn: fake.spawn, signal: controller.signal })
  controller.abort()
  const stopped = await running
  assert.equal(stopped.aborted, true)
  // The stopped thread was killed, not parked.
  const afterStop = await runGrep(job(root, 'again'), { spawn: fake.spawn })
  assert.deepEqual(afterStop.hits, ['fake:again'])
  assert.equal(fake.starts(), 3)
})

test('空闲超过期限后线程自己退出，下一次再起一个', async (t) => {
  const root = await workspace(t)
  const file = join(root, 'fake-worker.mjs')
  await writeFile(file, FAKE_WORKER)
  let starts = 0
  const runner = createGrepRunner(() => {
    starts += 1
    return new Worker(file)
  }, 40)
  t.after(() => runner.stop())

  assert.deepEqual((await runner.run(job(root, 'one'))).hits, ['fake:one'])
  assert.equal(starts, 1)
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.deepEqual((await runner.run(job(root, 'two'))).hits, ['fake:two'])
  assert.equal(starts, 2)
})

test('已经停止的搜索不启动线程', async (t) => {
  const root = await workspace(t)
  const fake = await fakeWorker(t, root)
  const controller = new AbortController()
  controller.abort()
  const outcome = await runGrep(job(root, 'needle'), { spawn: fake.spawn, signal: controller.signal })
  assert.equal(outcome.aborted, true)
  assert.deepEqual(outcome.hits, [])
  assert.equal(fake.starts(), 0)
})
