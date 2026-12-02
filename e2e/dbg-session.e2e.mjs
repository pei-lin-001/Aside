import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { BUDGET_MS } from '../src/shared/debug.ts'
import { parseRecords } from '../scripts/debug/records.mjs'
import { socketPath } from '../scripts/debug/session.mjs'

/**
 * The standing session, as a person uses it.
 *
 * Every command here goes through the real CLI (`node scripts/debug/cli.mjs`)
 * in its own process, prints JSON, and is judged by what it says: the start
 * budget, the reload budget, the cell budget, and the socket file that must be
 * gone after `stop`. The point of the session is speed and reliability, so the
 * budgets are assertions, not notes.
 *
 * The seed is `empty`: this file is about the session, and a five-row library
 * would only make the launch slower than the thing being measured.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(ROOT, 'scripts', 'debug', 'cli.mjs')
const SHOT = join('/tmp', 'aside-e2e', 'dbg-session-shot.png')

/**
 * The budgets this file asserts, with one deliberate exception.
 *
 * `ASIDE_DBG_NEGATIVE=budget` is this file's reverse self-proof
 * (`docs/plan/gate-selfproof.md` §五): the `start` budget is replaced here, in the
 * test, with 1ms. A budget that is only ever met is not shown to be a check —
 * the run has to go red and say the measured value. The constant in
 * `src/shared/debug.ts` and the CLI that uses it stay as they are; only this
 * assertion's expectation moves, and the failure text carries both numbers
 * (`start 用了 xms，预算 1ms`), so the red cannot be mistaken for a slow machine.
 */
const NEGATIVE = process.env.ASIDE_DBG_NEGATIVE === 'budget'
const BUDGET = NEGATIVE ? { ...BUDGET_MS, start: 1 } : BUDGET_MS

/** One command through the CLI, as `{ ok, data, ms, overBudget, stdout, stderr }`. */
function dbg(args, { timeout = 120_000 } = {}) {
  const result = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout,
    env: { ...process.env, ASIDE_E2E_OUT: process.env.ASIDE_E2E_OUT || 'out-e2e' }
  })
  const stdout = result.stdout ?? ''
  let reply = null
  try {
    reply = JSON.parse(stdout)
  } catch {
    reply = null
  }
  return {
    ...(reply ?? {}),
    status: result.status,
    stdout,
    stderr: result.stderr ?? '',
    signal: result.signal
  }
}

test('调试会话：一条命令查一次，stop 之后 socket 不留', { timeout: 180_000 }, async (t) => {
  const started = dbg(['start', '--seed', 'empty', '--w', '1280'])
  assert.equal(started.ok, true, `start 失败：${started.stdout}\n${started.stderr}`)
  const id = started.data.id
  assert.ok(id, 'start 没有给出会话 id')
  const socket = socketPath(id)
  t.after(() => {
    // Whatever the test did, the machine keeps no session of ours: `stop` on an
    // id that is already gone is a no-op with an error, which is fine here.
    dbg(['stop', '--id', id])
  })
  assert.equal(existsSync(socket), true, 'start 之后应该有 socket 文件')
  assert.ok(
    started.ms <= BUDGET.start,
    `start 用了 ${started.ms}ms，预算 ${BUDGET.start}ms${NEGATIVE ? '（注入 ASIDE_DBG_NEGATIVE=budget）' : ''}`
  )
  assert.notEqual(started.overBudget, true, 'start 不该超预算')

  // ls names the session it just started.
  const listed = dbg(['ls'])
  assert.equal(listed.ok, true)
  assert.ok(
    listed.data.some((session) => session.id === id),
    `ls 里没有 ${id}：${listed.stdout}`
  )
  // The human table is the same answer, not a second path.
  assert.match(dbg(['ls', '--md']).stdout, /^\| id \|/)

  // eval answers the page's own value, not a cached one.
  const evaluated = dbg(['eval', '1 + 1', '--id', id])
  assert.equal(evaluated.ok, true, evaluated.stdout)
  assert.equal(evaluated.data, 2)

  // size is what the page is laid out in.
  const sized = dbg(['size', '900x800', '--id', id])
  assert.equal(sized.ok, true, sized.stdout)
  assert.deepEqual(sized.data, { w: 900, h: 800 })
  const measured = dbg([
    'eval',
    'window.innerWidth + "x" + window.innerHeight + " " + document.documentElement.dataset.theme',
    '--id',
    id
  ])
  assert.equal(measured.data, '900x800 light')

  // theme goes through the app's own settings path, and both ways work.
  const dark = dbg(['theme', 'dark', '--id', id])
  assert.equal(dark.ok, true, dark.stdout)
  assert.equal(dark.data.painted, 'dark')
  assert.equal(dbg(['eval', 'document.documentElement.dataset.theme', '--id', id]).data, 'dark')
  const light = dbg(['theme', 'light', '--id', id])
  assert.equal(light.data.painted, 'light')

  // shot writes a real PNG where it was asked to.
  const shot = dbg(['shot', SHOT, '--id', id])
  assert.equal(shot.ok, true, shot.stdout)
  assert.equal(shot.data.path, SHOT)
  assert.ok(existsSync(SHOT), '没有写出截图')
  assert.ok(statSync(SHOT).size > 10_000, `截图太小：${statSync(SHOT).size}`)

  // reload keeps the session: same id, new page, within the reload budget.
  const reloaded = dbg(['reload', '--id', id])
  assert.equal(reloaded.ok, true, reloaded.stdout)
  assert.ok(
    reloaded.ms <= BUDGET.reload,
    `reload 用了 ${reloaded.ms}ms，预算 ${BUDGET.reload}ms`
  )
  assert.notEqual(reloaded.overBudget, true, 'reload 不该超预算')
  assert.equal(dbg(['eval', '1 + 1', '--id', id]).data, 2, 'reload 之后命令还要能跑')
  assert.ok(dbg(['ls']).data.some((session) => session.id === id), 'reload 不该换会话')

  // The bridge, when it is there: one command, three widths, three snapshots.
  const bridge = dbg(['eval', 'typeof window.__asideDebug', '--id', id])
  if (bridge.data === 'object') {
    const matrix = dbg(['goto', 'library', '--widths', '900,1280,1600', '--snapshot', '--id', id])
    assert.equal(matrix.ok, true, matrix.stdout)
    const cells = matrix.data.cells
    assert.deepEqual(
      cells.map((cell) => cell.cell),
      ['900x800/light', '1280x800/light', '1600x800/light']
    )
    for (const cell of cells) {
      assert.equal(cell.ok, true, `${cell.cell} 失败：${cell.error}`)
      assert.ok(cell.ms <= BUDGET.cell, `${cell.cell} 用了 ${cell.ms}ms，预算 ${BUDGET.cell}ms`)
      assert.equal(cell.overBudget, false)
      const snapshot = cell.data[1]
      assert.equal(snapshot.place, 'library', `${cell.cell} 没到论文库`)
      assert.equal(snapshot.viewport.w, cell.width)
      assert.ok(snapshot.landmarks.length > 0, `${cell.cell} 没有地标`)
      // The library's own landmarks are there, so the snapshot is of the place
      // and not of whatever was on screen before the goto.
      assert.ok(
        snapshot.landmarks.some((box) => box.id === 'library-row' || box.id === 'sheet'),
        `${cell.cell} 的快照里没有论文库的地标`
      )
      // The cell says which viewport it was measured at, so a reader can see the
      // resize really happened instead of trusting the cell's own name.
      assert.deepEqual(
        cell.viewport,
        { w: cell.width, h: cell.height, theme: cell.theme },
        `${cell.cell} 报的视口不是它自己的`
      )
    }
    // A matrix leaves the session as it found it: the original size and theme.
    const back = dbg(['eval', 'window.innerWidth + "x" + window.innerHeight + " " + document.documentElement.dataset.theme', '--id', id])
    assert.equal(back.data, '1280x800 light', `矩阵跑完之后会话没有复原：${back.data}`)
    assert.equal(matrix.restored.width, 1280)
    assert.equal(matrix.restored.theme, 'light')

    // `act` sends real input at a coordinate the bridge hit-checked, and it is
    // the one command whose plumbing nothing else in this suite touches:
    // `commands.mjs` destructures `needBridge` off the session object, and a
    // session that did not export it answered every `act` with 「TypeError:
    // needBridge is not a function」 (fixed in d2782d2). No test sent a
    // `{cmd:'act'}` before this one, so `goto`, `snapshot` and `audit` stayed
    // green through it — they reach the bridge through `viaBridge`, which calls
    // `needBridge` inside the closure rather than through the session object.
    //
    // Both shapes are exercised because the two branches differ: `hover` names a
    // row and lands the pointer on it, and `select` is a double click on text.
    // What each one did is read back from the page, so a reply of `ok` that
    // moved nothing would not pass.
    //
    // `--id` is passed on every command: a second session on this machine (a
    // person's `pnpm dbg start`, another worker's) would otherwise be the one
    // `resolveSession` picks, and this test would act in somebody else's window.
    const rows = `[...document.querySelectorAll('[data-landmark="rail-row"]')]`
    const beforeHover = dbg(['eval', `${rows}.filter((node) => node.matches(':hover')).length`, '--id', id])
    assert.equal(beforeHover.data, 0, `鼠标本来就在对话行上：${beforeHover.stdout}`)
    const hovered = dbg(['act', 'hover:rail-row', '--id', id])
    assert.equal(hovered.ok, true, `act hover 失败：${hovered.stdout}\n${hovered.stderr}`)
    assert.equal(hovered.data.skipped, false, `act hover 被跳过了：${JSON.stringify(hovered.data)}`)
    assert.equal(hovered.data.settle.ok, true, `act hover 之后没有静止：${JSON.stringify(hovered.data.settle)}`)
    assert.deepEqual(hovered.data.settle.pending, [], `act hover 之后还有没停的东西：${JSON.stringify(hovered.data.settle)}`)
    const afterHover = dbg(['eval', `${rows}.filter((node) => node.matches(':hover')).length`, '--id', id])
    assert.equal(afterHover.data, 1, `act hover 之后指针不在对话行上：${afterHover.stdout}`)

    // `select` on the title: the reader's own gesture for "this word", and the
    // selection is read back from the page — a double click that landed
    // somewhere else would leave nothing selected.
    const selected = dbg(['act', 'select:page-title', '--id', id])
    assert.equal(selected.ok, true, `act select 失败：${selected.stdout}\n${selected.stderr}`)
    assert.equal(selected.data.skipped, false, `act select 被跳过了：${JSON.stringify(selected.data)}`)
    assert.equal(selected.data.settle.ok, true, `act select 之后没有静止：${JSON.stringify(selected.data.settle)}`)
    assert.deepEqual(selected.data.settle.pending, [], `act select 之后还有没停的东西：${JSON.stringify(selected.data.settle)}`)
    const picked = dbg([
      'eval',
      `(() => { const s = window.getSelection(); const anchor = s.anchorNode; const node = anchor?.nodeType === 3 ? anchor.parentElement : anchor; return JSON.stringify({ text: s.toString(), in: node?.closest('[data-landmark]')?.dataset.landmark ?? null }) })()`,
      '--id',
      id
    ])
    const selection = JSON.parse(picked.data)
    assert.ok(selection.text.length > 0, `act select 之后页面上没有选中的文字：${picked.stdout}`)
    assert.equal(selection.in, 'page-title', `选中的不是标题里的文字：${picked.stdout}`)
    console.log(
      `[dbg] act：hover 落在 (${hovered.data.at.x},${hovered.data.at.y})（${hovered.data.settle.waitedMs}ms），` +
        `select 选中「${selection.text}」（${selected.data.settle.waitedMs}ms）`
    )

    // Both acts are in the bridge's event ring, which is the other half of the
    // wiring: an `act` that never reached the page has no event, and a plan that
    // found something in the way records `ok: false` instead of pressing.
    const ring = dbg(['events', '--id', id])
    assert.equal(ring.ok, true, ring.stdout)
    const acts = (ring.data ?? []).filter((event) => event.kind === 'act')
    assert.deepEqual(
      acts.map((event) => event.act?.kind),
      ['hover', 'selectText'],
      `事件环里的 act 不是这两次：${JSON.stringify(acts.map((event) => event.act))}`
    )
    assert.ok(
      acts.every((event) => event.ok === true),
      `有一次 act 的命中检查没通过：${JSON.stringify(acts.filter((event) => !event.ok))}`
    )

    // A theme flip is a reload, and a reload lands in a plain conversation
    // (§四 rule 7). The session remembers the last goto, so the next audit is
    // still about the library — the bug this task fixed.
    const themed = dbg(['goto', 'library', '--themes', 'dark,light', '--id', id])
    assert.equal(themed.ok, true, themed.stdout)
    for (const cell of themed.data.cells) assert.equal(cell.data[1].place, 'library', `${cell.cell} 丢了地方`)
    // `--md` prints a table, not JSON: the exit code is its verdict.
    const audit = dbg(['audit', '--widths', '900,1600', '--md', '--id', id])
    assert.equal(audit.status, 0, audit.stdout)
    assert.match(audit.stdout, /\| library \|/, '违例表说的地方是论文库')
    assert.match(audit.stdout, /\| 检查 \| 地方 \| 目标 \| 格 \| 实测 \| 期望 \|/, '矩阵的 audit --md 是违例表')
    assert.match(audit.stdout, /900x800\/light/, '表里有 900 宽的那一格')
    assert.match(audit.stdout, /1600x800\/light/, '表里有 1600 宽的那一格')
  }

  // stop takes the socket with it.
  const stopped = dbg(['stop', '--id', id])
  assert.equal(stopped.ok, true, stopped.stdout)
  assert.equal(existsSync(socket), false, 'stop 之后 socket 文件还在')
  assert.equal(
    dbg(['ls']).data.some((session) => session.id === id),
    false,
    'stop 之后 ls 里还有这个会话'
  )
  // A command for a session that is gone is a message, not a hang. The message
  // differs with the machine: with no other session on it, the CLI says there is
  // none running; with somebody else's session standing, it names the id it does
  // not have. Both are the same fact, so only that is asserted.
  const afterStop = dbg(['snapshot', '--id', id])
  assert.equal(afterStop.ok, false)
  assert.match(afterStop.error, /没有.*会话/)
})

/**
 * The environment one shard run gets: the repo's own minus this run's markers.
 *
 * A shard is a test run of its own, and node refuses to start a runner inside a
 * runner (`node:test run() is being called recursively`), which silently runs
 * nothing. `ASIDE_TEST_RUN` is deleted so the runner's own id is the only one,
 * and the records go to `runs` — the real `.test-runs` is the history of the
 * suite, and a proof run is not part of it.
 */
function shardEnv(runs) {
  const env = { ...process.env, ASIDE_TEST_RUNS_DIR: runs }
  delete env.NODE_TEST_CONTEXT
  delete env.NODE_TEST_WORKER_ID
  delete env.ASIDE_TEST_RUN
  return env
}

/**
 * `pnpm e2e`'s shard runner, against real files.
 *
 * The arithmetic is unit-tested (`tests/harnessHelpers.test.mjs`, 「shard
 * balancer」). What only a real run can show is that the contract the runner
 * makes with `pnpm test:stats` holds: every shard inherits one `ASIDE_TEST_RUN`,
 * so the records of four files written by two processes group as one run of the
 * suite.
 *
 * The files are the two cheapest scenarios in the suite, so this costs about
 * fifteen seconds and proves the run's shape rather than re-running the suite:
 * `--shards 2` with two files is exactly one file per shard, which is the
 * property a merged summary depends on.
 */
test('分片：两个片、一份 ASIDE_TEST_RUN，记录能合成一轮', { timeout: 600_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'aside-shard-'))
  const runs = join(dir, 'runs')
  mkdirSync(runs, { recursive: true })
  const started = Date.now()
  try {
    const result = spawnSync(
      process.execPath,
      [
        '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
        join(ROOT, 'scripts', 'debug', 'shard.mjs'),
        '--shards',
        '2',
        '--no-build',
        'toggles',
        'delete'
      ],
      {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 540_000,
        env: shardEnv(runs)
      }
    )
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
    assert.equal(result.status, 0, `分片跑失败：\n${output}`)
    // The merged summary: one line per shard, the total, and the wall time
    // against the suite's own budget.
    assert.match(output, /e2e 分片：2 片，2 个文件/)
    assert.match(output, /片 1： 1 个文件/)
    assert.match(output, /片 2： 1 个文件/)
    assert.match(output, /墙钟 [\d.]+s（预算 480\.0s）/)

    // One suite id for both shards, which is what makes the records one run.
    const records = parseRecords(readFileSync(join(runs, 'runs.jsonl'), 'utf8'))
    const files = new Set(records.map((record) => record.file))
    assert.deepEqual([...files].sort(), ['e2e/delete.e2e.mjs', 'e2e/toggles.e2e.mjs'])
    const suites = new Set(records.map((record) => record.suite))
    assert.equal(suites.size, 1, `两片的记录分成了 ${suites.size} 轮：${[...suites].join('、')}`)
    assert.equal([...suites][0], String(Number([...suites][0])), 'suite id 是这一轮的启动时间戳')
    assert.ok(
      records.every((record) => record.ok),
      `有记录是失败的：${records.filter((record) => !record.ok).map((record) => record.file).join('、')}`
    )
    // Two processes: the `run` ids differ per shard, so a per-file median still
    // groups by process and not by suite.
    const perFileRuns = new Set(records.map((record) => `${record.file}\u0000${record.run}`))
    assert.ok(perFileRuns.size >= 2, '两个片的记录用了同一个 run id')
    console.log(
      `分片跑：${(Date.now() - started) / 1000}s，${records.length} 条记录，suite ${[...suites][0]}`
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/**
 * A tiny scenario that launches the app and fails on purpose: the shape of
 * every e2e failure, in ten lines.
 *
 * The same file is written under `os.tmpdir()` by the test below, never here:
 * a deliberately failing `.e2e.mjs` inside `e2e/` would join the suite and
 * `pnpm e2e` would never be green again.
 */
const FAILING = `
import assert from 'node:assert/strict'
import test from 'node:test'
import { launchApp } from ${JSON.stringify(join(ROOT, 'e2e', 'harness.mjs'))}

test('故意失败的现场打包', { timeout: 120_000 }, async (t) => {
  const app = await launchApp({ label: 'fail-bundle' })
  t.after(() => app.close())
  await app.page.waitForSelector('.rail-mark', { timeout: 20_000 })
  // One settle, so the event ring has something in it.
  await app.page.evaluate(() => window.__asideDebug?.settle())
  assert.equal(1, 2, '这条失败是故意的：它必须留下现场')
})
`

const readText = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

test(
  '失败的 e2e 在预算内留下现场：截图、快照、事件、两边的控制台、错误，并记一条 ok:false',
  { timeout: 300_000 },
  async () => {
    // The machinery is the one `pnpm e2e` wires: the hook through `--import`
    // (records + bundle) and the reporter (a file that never got as far as a
    // test). This test is the only place that proves the two work with a real
    // window, and that the bundle is taken before `t.after(() => app.close())`
    // runs — a moment later and every screenshot would be of a closed window.
    const dir = mkdtempSync(join(tmpdir(), 'aside-fail-bundle-'))
    const scenario = join(dir, 'fail-bundle.e2e.mjs')
    const runs = join(dir, 'runs')
    mkdirSync(runs, { recursive: true })
    writeFileSync(scenario, FAILING)
    const started = Date.now()
    try {
      // The child is a test run of its own, not a nested one: without clearing
      // the runner's own marker, node refuses to start it and silently runs
      // nothing (`node:test run() is being called recursively`).
      const env = { ...process.env, ASIDE_TEST_RUNS_DIR: runs, ASIDE_TEST_RUN: String(started) }
      delete env.NODE_TEST_CONTEXT
      delete env.NODE_TEST_WORKER_ID
      const result = spawnSync(
        process.execPath,
        [
          '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
          '--test',
          '--test-reporter=spec',
          '--test-reporter-destination=stdout',
          '--test-reporter=./scripts/debug/reporter.mjs',
          '--test-reporter-destination=/dev/null',
          scenario
        ],
        { cwd: ROOT, encoding: 'utf8', timeout: 240_000, env }
      )
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `这个场景本来就该失败：\n${output}`)

      const records = parseRecords(readText(join(runs, 'runs.jsonl')))
      const failed = records.filter((record) => !record.ok)
      assert.equal(failed.length, 1, `应该恰好一条失败记录：\n${JSON.stringify(records, null, 2)}`)
      const record = failed[0]
      assert.equal(record.test, '故意失败的现场打包')
      assert.match(record.file, /fail-bundle\.e2e\.mjs$/)
      assert.match(record.error, /这条失败是故意的/, `记录里的错误：${record.error}`)
      assert.ok(record.build && record.build !== 'unknown', `记录要写明构建：${record.build}`)
      assert.ok(record.ms > 0)
      assert.equal(record.suite, String(started), '记录带着这一轮的 id')
      assert.ok(record.bundle, '失败记录必须指向现场')

      // The bundle: where the record says, with the pieces in it.
      assert.ok(existsSync(record.bundle), `现场目录不存在：${record.bundle}`)
      const files = readdirSync(record.bundle).sort()
      for (const name of ['error.txt', 'events.json', 'snapshot.json', 'screenshot.png']) {
        assert.ok(files.includes(name), `现场少了 ${name}：${files.join('、')}`)
      }
      // Both console logs: a launch that fails in main leaves nothing in the
      // renderer's log, and the other way round.
      for (const name of ['console-renderer.log', 'console-main.log']) {
        assert.ok(files.includes(name), `现场少了 ${name}：${files.join('、')}`)
      }

      // A real screenshot of the window, not an empty file: the page was still
      // open when the hook took it.
      const shot = statSync(join(record.bundle, 'screenshot.png'))
      assert.ok(shot.size > 10_000, `截图太小，页面可能已经关了：${shot.size} 字节`)

      // The scene, not a blank: landmarks of the place the seed lands in.
      const snapshot = readJson(join(record.bundle, 'snapshot.json'))
      assert.ok(snapshot?.landmarks?.length > 0, '快照里没有地标')
      assert.ok(snapshot.viewport?.w > 0, '快照里没有视口')

      // The event ring: one settle was asked for, so it has to be in there.
      const events = readJson(join(record.bundle, 'events.json'))
      assert.ok(Array.isArray(events) && events.length > 0, '事件环是空的')
      assert.ok(
        events.some((event) => event.kind === 'settle'),
        `事件环里没有 settle：${events.map((event) => event.kind).join('、')}`
      )

      // The error text is the scenario's own message.
      assert.match(readText(join(record.bundle, 'error.txt')), /这条失败是故意的/)

      // The budget: writing the scene has to fit in 2 s, or nobody waits for it.
      assert.equal(typeof record.bundleMs, 'number', '记录里没有打包用时')
      assert.ok(
        record.bundleMs <= BUDGET.failBundle,
        `打包用了 ${record.bundleMs}ms，预算 ${BUDGET.failBundle}ms`
      )

      // The reader still sees what the failure was: the bundle is a side effect,
      // not a replacement for node's own output.
      assert.match(output, /✖ 故意失败的现场打包/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
)
