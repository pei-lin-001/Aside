import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildState, inputOf, offlineState } from '../scripts/debug/provenance.mjs'
import { provenanceLine, renderMarkdown } from '../scripts/debug/render.mjs'

/**
 * The provenance line: what a `dbg` answer is made of.
 *
 * `input` and `build` are pure here (a command shape, two file trees in a temp
 * folder); the window and the network guard are read from a running app, so their
 * real values are only ever checked by an acceptance run against the app.
 */

test('inputOf：act 是 CDP，act --os 是系统级，eval 是合成，goto 是 store', () => {
  assert.equal(inputOf({ cmd: 'act', act: { kind: 'click' } }), 'cdp')
  assert.equal(inputOf({ cmd: 'act', act: { kind: 'click' }, os: true }), 'os')
  assert.equal(inputOf({ cmd: 'eval', js: '1+1' }), 'eval')
  // A `run` script's eval step arrives at the session as its own eval command.
  assert.equal(inputOf({ cmd: 'goto', place: { kind: 'library' } }), 'store')
})

test('inputOf：只读命令是 none', () => {
  for (const command of [
    { cmd: 'snapshot' },
    { cmd: 'audit' },
    { cmd: 'doc' },
    { cmd: 'geom', target: { kind: 'selector', selector: '.rail' } },
    { cmd: 'shot', path: '/tmp/x.png' },
    { cmd: 'size', w: 900, h: 800 },
    { cmd: 'events' }
  ])
    assert.equal(inputOf(command), 'none', command.cmd)
})

test('offlineState：守卫只在 e2e 主进程里，且被 ASIDE_E2E_NETWORK_GUARD=0 摘掉', () => {
  assert.equal(offlineState({ guarded: true, guardEnv: undefined }), true)
  assert.equal(offlineState({ guarded: true, guardEnv: '1' }), true)
  assert.equal(offlineState({ guarded: true, guardEnv: '0' }), false)
  assert.equal(offlineState({ guarded: false, guardEnv: undefined }), false)
  // The app could not say: unknown, never "guarded".
  assert.equal(offlineState({ guarded: null, guardEnv: undefined }), null)
})

/** A build tree and a source tree, so `buildState` reads files rather than mocks. */
async function trees(t) {
  const root = await mkdtemp(join(tmpdir(), 'aside-prov-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const out = join(root, 'out-e2e')
  const src = join(root, 'src')
  await mkdir(join(out, 'main'), { recursive: true })
  await mkdir(join(out, 'renderer', 'assets'), { recursive: true })
  await mkdir(join(src, 'main'), { recursive: true })
  await writeFile(join(out, 'main', 'index.js'), '')
  await writeFile(join(out, 'renderer', 'assets', 'index.js'), '')
  await writeFile(join(src, 'main', 'index.ts'), '')
  return { root, out, src }
}

/** Give a file a mtime, in seconds since the epoch. */
const stamp = (path, at) => utimes(path, at, at)

test('buildState：构建比源码新是 fresh，源码更新是 stale', async (t) => {
  const { out, src } = await trees(t)
  const now = Date.now() / 1000
  await stamp(join(out, 'main', 'index.js'), now)
  await stamp(join(out, 'renderer', 'assets', 'index.js'), now)
  await stamp(join(src, 'main', 'index.ts'), now - 60)
  assert.equal(buildState(out, src), 'fresh')

  // One source file newer than every build file: the bundle answers about code
  // nobody is editing.
  await stamp(join(src, 'main', 'index.ts'), now + 60)
  assert.equal(buildState(out, src), 'stale')
})

test('buildState：renderer 的最新文件也算构建时间', async (t) => {
  const { out, src } = await trees(t)
  const now = Date.now() / 1000
  await stamp(join(out, 'main', 'index.js'), now - 120)
  await stamp(join(src, 'main', 'index.ts'), now - 60)
  // main is older than the source, but the renderer bundle was rebuilt after it.
  await stamp(join(out, 'renderer', 'assets', 'index.js'), now + 60)
  assert.equal(buildState(out, src), 'fresh')
})

test('buildState：只看 .ts/.tsx/.css/.js，别的文件不算源码', async (t) => {
  const { out, src } = await trees(t)
  const now = Date.now() / 1000
  await stamp(join(out, 'main', 'index.js'), now)
  await stamp(join(out, 'renderer', 'assets', 'index.js'), now)
  await stamp(join(src, 'main', 'index.ts'), now - 60)
  await writeFile(join(src, 'NOTES.md'), '')
  await stamp(join(src, 'NOTES.md'), now + 60)
  assert.equal(buildState(out, src), 'fresh')
})

test('buildState：没有构建就是 stale', async (t) => {
  const { out, src } = await trees(t)
  await rm(join(out, 'main', 'index.js'))
  assert.equal(buildState(out, src), 'stale')
})

test('provenanceLine：一行四段，离线未知时不写成「是」', () => {
  assert.equal(
    provenanceLine({ input: 'cdp', window: 'hidden', build: 'fresh', offline: true }),
    '出处：输入 cdp · 窗口 hidden · 构建 fresh · 离线 是'
  )
  assert.equal(
    provenanceLine({ input: 'none', window: 'unknown', build: 'stale', offline: null }),
    '出处：输入 none · 窗口 unknown · 构建 stale · 离线 未知'
  )
  assert.equal(provenanceLine(null), null)
})

test('renderMarkdown：有出处时放在表格上方，没有时输出不变', () => {
  const via = { input: 'eval', window: 'hidden', build: 'fresh', offline: false }
  const withLine = renderMarkdown({ command: 'size', via, data: { w: 900, h: 800 } })
  const lines = withLine.split('\n')
  assert.equal(lines[0], '出处：输入 eval · 窗口 hidden · 构建 fresh · 离线 否')
  assert.equal(lines[1], '')
  assert.match(lines[2], /^\| 项 \| 值 \|$/)
  // The old shape, for the readers that never ask where an answer came from.
  assert.equal(renderMarkdown({ command: 'size', data: { w: 900, h: 800 } }), '| 项 | 值 |\n| --- | --- |\n| w | 900 |\n| h | 800 |')
})
