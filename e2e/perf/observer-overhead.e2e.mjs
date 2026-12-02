/**
 * 观察器的定量开销 —— 按需基准，不是套件的一部分 (docs/plan/gate-selfproof.md §四.3)。
 *
 * `e2e/perf/` is not scanned by `pnpm e2e` (`scripts/debug/shard.mjs` reads
 * `e2e/*.e2e.mjs`): this file measures the renderer main thread's task time, and
 * on a machine that is doing anything else that number moves by more than the
 * thing it is measuring. It is run on an idle machine when someone asks for the
 * figure, and it says 「量不准」 and exits non-zero rather than passing quietly.
 *
 *     ASIDE_E2E_OUT=out-e2e-<名字> node --test e2e/perf/observer-overhead.e2e.mjs
 *     ASIDE_E2E_OUT=out-e2e-<名字> ASIDE_OVERHEAD_NEGATIVE=1 node --test e2e/perf/observer-overhead.e2e.mjs
 *
 * ## 指标
 *
 * The renderer main thread's own task time — CDP `Performance.getMetrics` →
 * `TaskDuration` — over a workload both windows run *exactly*. Frame intervals
 * were the earlier metric and cannot answer the question: vsync quantises them
 * to 8.3/8.4ms, so even a 5% per-frame load leaves the median where it was.
 * Task time is what the observers spend.
 *
 * ## 同一个工作负载
 *
 * Five presses of the reader's own doors (对话 → 论文库 → 论文 → 文稿列表 →
 * 文稿) and 30 frames after each, identical on both sides. Not `goto`: its last
 * step is `settle()`, which waits for pending timers — a signal only the
 * observers can see — so the observed window would wait longer and do more work
 * (measured: 922 vs 819ms of task time on the same `goto` sequence). Here the
 * frame count and each step's landing are asserted, so "the same sequence" is a
 * checked fact and not a claim.
 *
 * ## 噪声底与判定
 *
 * Every round measures 关, 开, 关. The two 关 measurements are the *same thing*
 * measured twice, so how far apart they are is this machine's floor today, at
 * this moment, on this workload. A 2% decision is only made when that floor is
 * under 1%; below that the number is reported with its floor and the test passes
 * or fails on it. Above it the test fails saying it cannot measure — not
 * "passed", and not "failed because the observers are too expensive".
 *
 * ## 逐项消融
 *
 * `src/renderer/src/debug/index.ts` has one switch per observer
 * (`OBSERVERS`: console / performance / store / timers / ipc). The ablation
 * reports the total share and each observer's own share: the round's baseline
 * is the *all-off* window, and each item is measured as all-off + that one item.
 *
 * Four of the five are switched inside the running document
 * (`window.__asideObservers.set`), which is what keeps the comparison free of
 * reload drift — a reload is a new document with new JIT, font and module costs.
 * `ipc` is the exception: the preload starts its log once and has no stop door,
 * so it is only decided at boot, by a reload. Its two measurements therefore
 * both go through a reload (baseline and item alike, so neither side has an
 * advantage), and its cost is read as (all-off − total) rather than as a
 * standalone row — see `ipcShare` below.
 *
 * ## 负向自证
 *
 * `ASIDE_OVERHEAD_NEGATIVE=1` makes the 开 side burn ~5% of the 关 side's task
 * time, spread over the frames. A criterion that works has to go red. Without
 * it a criterion that never fires would look like a passing one.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { launchApp } from '../harness.mjs'
import { seedTour, TOUR } from '../tourFixtures.mjs'
import { VIEWPORT_HEIGHT } from '../../src/shared/debug.ts'

const WIDTH = 1280
/** Frames waited after each press: part of the workload, not a wait for state. */
const FRAMES_PER_STEP = 30
/** A place that has not drawn by now is a failed step, not a slow one. */
const STEP_TIMEOUT_MS = 5000
/** Where the next document reads its observer configuration from. */
const OBSERVERS_KEY = 'aside-overhead-observers'
/** The plan's 2% target, and the noise a 2% decision may be made on. */
const OVERHEAD_LIMIT = 2
const NOISE_LIMIT = 1
/** Rounds when the floor is already inside the limit, and the ceiling. */
const MIN_ROUNDS = 2
const MAX_ROUNDS = 5
/** How much of the 关 side's task time the reverse proof injects. */
const NEGATIVE_SHARE = 0.05

/**
 * The places the workload walks, each with the evidence that its step landed.
 *
 * A cycle: every walk starts where the previous one ended, so the first press
 * always changes something (文稿 → 对话 → 论文库 → 论文 → 文稿列表 → 文稿). The
 * presses are the reader's own doors, the same ones `goto` uses.
 */
const SEQUENCE = [
  {
    label: '对话',
    selector: `.rail-item[data-session-id="${TOUR.session.long}"] .rail-open`,
    ready: '.composer-page'
  },
  { label: '论文库', selector: '.rail-entry[aria-label="论文库"]', ready: '.library-sheet' },
  {
    label: '论文',
    selector: `.library-row[data-paper-id="${TOUR.paperId}"] .library-main`,
    ready: '.pdf-pages, .file-sheet'
  },
  { label: '文稿列表', selector: '.rail-entry[aria-label="文稿"]', ready: '.library-sheet' },
  {
    label: '文稿',
    selector: `.manuscript-row[data-manuscript-folder="${TOUR.manuscript}"] .library-main`,
    ready: '.we-page'
  }
]

async function boot(page) {
  await page.waitForSelector('.rail-mark', { timeout: 30_000 })
  await page.waitForFunction(() => Boolean(window.__asideDebug), undefined, { timeout: 20_000 })
}

async function atSize(page, width, height = VIEWPORT_HEIGHT) {
  await page.setViewportSize({ width, height })
  await page.waitForFunction(
    ({ w, h }) => window.innerWidth === w && window.innerHeight === h,
    { w: width, h: height },
    { timeout: 10_000 }
  )
}

/**
 * One walk of `SEQUENCE`, timed in the page.
 *
 * Two waits per step, and why each is what it is:
 *
 * - a frame poll until the place is drawn (`step.ready`), because a press whose
 *   result lands in the next step is a different amount of work in each window,
 *   and that is the variance this metric has to be free of. The poll is a DOM
 *   condition, not `settle`: `settle` consults the observers (pending timers, the
 *   IPC log), so waiting on it would make the two windows wait differently.
 * - `// time-is-the-subject:` then a fixed number of frames, because that wait is
 *   part of the workload being compared.
 *
 * The frames spent polling are returned next to the fixed ones: the fixed count
 * is what the test asserts (the workload), the polled count is what the page
 * needed to draw the place (reported, because it may differ by a frame).
 */
const runSequence = (page) =>
  page.evaluate(
    async ({ steps, framesPerStep, timeoutMs }) => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      const waitFrames = async (count) => {
        for (let index = 0; index < count; index += 1) await frame()
      }
      const landed = []
      let polled = 0
      const started = performance.now()
      for (const step of steps) {
        const target = document.querySelector(step.selector)
        if (!target) throw new Error(`序列：找不到「${step.label}」(${step.selector})`)
        target.click()
        const began = performance.now()
        while (!document.querySelector(step.ready)) {
          if (performance.now() - began > timeoutMs) {
            throw new Error(`序列：「${step.label}」${timeoutMs}ms 内没有出现（${step.ready}）`)
          }
          await frame()
          polled += 1
        }
        await waitFrames(framesPerStep)
        landed.push({ label: step.label, ready: true })
      }
      return {
        frames: steps.length * framesPerStep,
        polled,
        wallMs: performance.now() - started,
        landed
      }
    },
    { steps: SEQUENCE, framesPerStep: FRAMES_PER_STEP, timeoutMs: STEP_TIMEOUT_MS }
  )

/** The main thread's task time so far, in milliseconds, from the browser itself. */
async function taskMs(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics')
  const metric = metrics.find((entry) => entry.name === 'TaskDuration')
  return metric ? metric.value * 1000 : Number.NaN
}

/**
 * The reverse proof's load: `ms` of a busy loop on every frame, on the 开 side
 * only. It is injected from the page, so it costs the main thread exactly what
 * the metric reads and nothing else changes.
 */
const startBurn = (page, ms) =>
  page.evaluate((ms) => {
    const state = { running: true }
    window.__asideOverheadBurn = state
    const tick = () => {
      const deadline = performance.now() + ms
      // time-is-the-subject: this loop is the injected load being measured.
      while (performance.now() < deadline) {
        /* burn the frame's budget on purpose */
      }
      if (state.running) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, ms)

const stopBurn = (page) =>
  page.evaluate(() => {
    if (window.__asideOverheadBurn) window.__asideOverheadBurn.running = false
    delete window.__asideOverheadBurn
  })

/**
 * Records the observer configuration the *next* document will boot with.
 *
 * The observers install while `main.tsx` boots, so the value has to exist before
 * the document does: it goes into `localStorage` (which the init script reads),
 * and then the document is reloaded. `null` clears it, which is the reader's own
 * configuration — all observers on.
 */
async function setNextConfig(page, value) {
  await page.evaluate(
    ({ key, value }) => {
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, JSON.stringify(value))
    },
    { key: OBSERVERS_KEY, value }
  )
}

/** Reloads the document and waits for the bridge and the reader configuration. */
async function reloadWith(page, value) {
  await setNextConfig(page, value)
  await page.reload()
  await boot(page)
  await atSize(page, WIDTH)
  await runSequence(page)
}

/** Turns observers on or off in the *running* document, reading the result back. */
async function switchRuntime(page, next) {
  const applied = await page.evaluate((next) => window.__asideObservers.set(next), next)
  const wanted = Object.entries(next)
  for (const [key, on] of wanted) {
    assert.equal(applied[key], on, `运行时切换 ${key}=${on} 没有生效（读到 ${applied[key]}）`)
  }
  return applied
}

/** One measured walk: the task time the page spent between the two reads. */
async function sample(cdp, page, mode, { burnMs = 0 } = {}) {
  if (burnMs > 0) await startBurn(page, burnMs)
  const before = await taskMs(cdp)
  const run = await runSequence(page)
  const after = await taskMs(cdp)
  if (burnMs > 0) await stopBurn(page)
  return { mode, burnMs, taskMs: after - before, ...run }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

/** 关 vs 关: how far apart two measurements of the same thing are, in percent. */
function roundNoise(round) {
  const { offA, offB } = round
  const mean = (offA.taskMs + offB.taskMs) / 2
  return mean > 0 ? (Math.abs(offA.taskMs - offB.taskMs) / mean) * 100 : Number.NaN
}

/** The share `on` is above `base`, in percent. */
function share(on, base) {
  return base > 0 ? ((on - base) / base) * 100 : Number.NaN
}

test('观察器开销（按需基准）：同一序列上的主线程任务时间，逐项消融', { timeout: 600_000 }, async (t) => {
  const negative = process.env.ASIDE_OVERHEAD_NEGATIVE === '1'
  const app = await launchApp({ seed: seedTour, label: 'observer-overhead', motion: 'real' })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.addInitScript(
      ({ key }) => {
        const stored = localStorage.getItem(key)
        if (stored === null) return
        try {
          window.__asideDebugObservers = JSON.parse(stored)
        } catch {
          window.__asideDebugObservers = false
        }
      },
      { key: OBSERVERS_KEY }
    )
    // The browser's own accounting of the renderer's main thread. `Performance`
    // is enabled once, outside every measured window.
    const cdp = await app.app.context().newCDPSession(page)
    await cdp.send('Performance.enable')

    // --- 1. 总份额：每轮 关 / 开 / 关，量噪声底与总开销 ------------------
    //
    // The 开 side is the reader's own configuration (the key cleared), and each
    // of the three measurements lives in its own document so the drift between
    // reloads cancels within a round rather than across the whole run.
    const rounds = []
    const offSamples = []
    const onSamples = []
    let burnMs = 0
    for (let index = 0; index < MAX_ROUNDS; index += 1) {
      // All off: every observer key false, so the ablation baseline and the
      // total share are read against the same thing.
      await reloadWith(page, { console: false, performance: false, store: false, timers: false, ipc: false })
      const offA = await sample(cdp, page, 'off')
      if (negative && burnMs === 0) {
        // 5% of this window's own task time, spread over its frames: the load is
        // sized from the thing it is measured against, so the share is 5% on any
        // machine instead of 5% of a guessed per-frame budget.
        burnMs = (NEGATIVE_SHARE * offA.taskMs) / offA.frames
      }
      await reloadWith(page, null)
      const on = await sample(cdp, page, 'on', { burnMs: negative ? burnMs : 0 })
      await reloadWith(page, { console: false, performance: false, store: false, timers: false, ipc: false })
      const offB = await sample(cdp, page, 'off')

      rounds.push({ index: index + 1, offA, on, offB })
      offSamples.push(offA, offB)
      onSamples.push(on)
      const noise = median(rounds.map(roundNoise))
      console.log(
        `第 ${index + 1} 轮：关 ${offA.taskMs.toFixed(0)} / 关 ${offB.taskMs.toFixed(0)}ms，` +
          `噪声 ${roundNoise({ offA, offB }).toFixed(2)}%（累计中位 ${noise.toFixed(2)}%）；` +
          `开 ${on.taskMs.toFixed(0)}ms`
      )
      if (rounds.length >= MIN_ROUNDS && noise <= NOISE_LIMIT) break
    }

    const offMedian = median(offSamples.map((entry) => entry.taskMs))
    const onMedian = median(onSamples.map((entry) => entry.taskMs))
    const noiseFloor = median(rounds.map(roundNoise))
    const overhead = share(onMedian, offMedian)
    const all = [...offSamples, ...onSamples]
    const frames = [...new Set(all.map((entry) => entry.frames))]
    const notLanded = all.flatMap((entry) =>
      entry.landed.filter((step) => !step.ready).map((step) => `${entry.mode}:${step.label}`)
    )

    console.log(
      `指标：主线程任务时间（CDP Performance.getMetrics → TaskDuration），` +
        `序列 = ${SEQUENCE.length} 步 × ${FRAMES_PER_STEP} 帧 = ${SEQUENCE.length * FRAMES_PER_STEP} 帧，` +
        `墙钟约 ${Math.round(median(all.map((entry) => entry.wallMs)))}ms`
    )
    console.log(
      `关：${offSamples.map((entry) => entry.taskMs.toFixed(0)).join(' / ')}ms` +
        `（中位 ${offMedian.toFixed(0)}ms，${offSamples.length} 次；` +
        `每次额外轮询 ${offSamples.map((entry) => entry.polled).join('/')} 帧）`
    )
    console.log(
      `开：${onSamples.map((entry) => entry.taskMs.toFixed(0)).join(' / ')}ms` +
        `（中位 ${onMedian.toFixed(0)}ms，${onSamples.length} 次）`
    )
    console.log(
      `噪声底（关 vs 关）：中位 ${noiseFloor.toFixed(2)}%` +
        `${noiseFloor <= NOISE_LIMIT ? '（判据可用）' : '（超过 1%，量不准）'}`
    )
    console.log(`总份额：${overhead.toFixed(2)}%（目标 ≤ ${OVERHEAD_LIMIT}%）`)
    // The same comparison done by round, against that round's own two 关
    // windows: a document that was slow as a whole moves its two 关 samples and
    // its 开 sample together, so this cancels drift the pooled median keeps.
    // Reported as evidence, not as the verdict.
    const paired = rounds.map((round) => share(round.on.taskMs, (round.offA.taskMs + round.offB.taskMs) / 2))
    console.log(
      `总份额（逐轮配对：开 vs 该轮两个关的均值）：${paired.map((value) => value.toFixed(2)).join(' / ')}%，` +
        `中位 ${median(paired).toFixed(2)}%`
    )
    if (negative) {
      console.log(
        `反向自证：开那一侧每帧额外忙 ${burnMs.toFixed(3)}ms（目标份额 ${(NEGATIVE_SHARE * 100).toFixed(0)}%），` +
          `合计约 ${(burnMs * rounds[0].on.frames).toFixed(0)}ms`
      )
    }

    // The workload really was the same: the same fixed number of frames
    // everywhere, and every press reached its place. Without this the comparison
    // is of two different walks.
    assert.deepEqual(frames, [SEQUENCE.length * FRAMES_PER_STEP], `两边的帧数不同：${frames.join(' / ')}`)
    assert.deepEqual(notLanded, [], `有一步没有到：${notLanded.join('、')}`)

    // --- 2. 逐项消融：运行时切换，同一份文档内交替 ----------------------
    //
    // The baseline is the running document with all five off; each item is
    // switched on for one measurement and off again, so a round is
    // 关 → (console) → (performance) → (store) → (timers) → 关 and the drift of
    // one document cancels within it. `ipc` cannot be switched here (the
    // preload's log has no stop door), so its row is "all off + ipc, by reload"
    // and is measured with the reload on *both* sides.
    const ablation = await measureAblation(cdp, page)
    console.log(
      `逐项份额（同一份文档内运行时切换，基线 = 全关；每项一次关一次开）：\n` +
        ablation.items
          .map(
            (item) =>
              `  ${item.key.padEnd(12)} ${item.share >= 0 ? '+' : ''}${item.share.toFixed(2)}%` +
              `（关 ${item.offMedian.toFixed(0)}ms / 开 ${item.onMedian.toFixed(0)}ms，${item.pairs} 对）` +
              `${item.note ? `，${item.note}` : ''}`
          )
          .join('\n')
    )
    console.log(
      `ipc（按启动配置，两次都经过重载）：开 ${ablation.ipc.on.toFixed(0)}ms / ` +
        `关 ${ablation.ipc.off.toFixed(0)}ms（按全关基线算是 ${share(ablation.ipc.on, ablation.ipc.off).toFixed(2)}%，` +
        '两次测量各在不同文档，误差不小于噪声底）'
    )

    // A difference above the target is the more specific verdict, so it is
    // asserted first: the reverse proof fails here, naming the share it found.
    const worst = ablation.items.reduce((a, b) => (b.share > a.share ? b : a), { share: -Infinity, key: '—' })
    assert.ok(
      overhead <= OVERHEAD_LIMIT,
      `观察器让主线程任务时间多了 ${overhead.toFixed(2)}%，超过 ${OVERHEAD_LIMIT}% 的目标` +
        `（开 ${onMedian.toFixed(0)}ms / 关 ${offMedian.toFixed(0)}ms，噪声底 ${noiseFloor.toFixed(2)}%）。` +
        `逐项份额：${ablation.items.map((item) => `${item.key} ${item.share.toFixed(2)}%`).join('、')}；` +
        `最大的一项是 ${worst.key} ${Number.isFinite(worst.share) ? worst.share.toFixed(2) : '—'}%`
    )
    assert.ok(
      noiseFloor <= NOISE_LIMIT,
      `量不准：关 vs 关 的噪声底 ${noiseFloor.toFixed(2)}%，超过 ${NOISE_LIMIT}% 的判据；` +
        `${rounds.length} 轮（上限 ${MAX_ROUNDS}）仍然如此，这个指标分辨不了 ${OVERHEAD_LIMIT}%。` +
        `本次量到的总份额是 ${overhead.toFixed(2)}%，落在这个噪声里——` +
        '只能说「没有证据超过 2%」，不能说「开销 ≤ 2%」，所以这次不判通过'
    )
  } catch (error) {
    console.log(await app.screenshot('observer-overhead-fail'))
    console.log(app.consoleLines.slice(-20).join('\n'))
    throw error
  }
})

/**
 * The per-observer shares, measured in one document where possible.
 *
 * `PAIRS` short sequences: each pair is one measurement with the baseline (all
 * five off) and one with a single observer back on. The pairs alternate, so a
 * document whose whole pace drifts moves both halves of every pair and the
 * difference stays the observer's. `RUNTIME` is the four the bridge can switch
 * live; `ipc` is measured separately, by reload, because it only exists from the
 * moment the preload's log starts.
 */
const ABLATION_PAIRS = 3
const RUNTIME = ['console', 'performance', 'store', 'timers']
const ALL_OFF = { console: false, performance: false, store: false, timers: false, ipc: false }

async function measureAblation(cdp, page) {
  await reloadWith(page, ALL_OFF)
  const before = await page.evaluate(() => window.__asideObservers.state())
  assert.deepEqual(
    RUNTIME.filter((key) => before[key]),
    [],
    `全关的文档里这些观察器还开着：${RUNTIME.filter((key) => before[key]).join('、')}`
  )

  const items = []
  for (const key of RUNTIME) {
    const offs = []
    const ons = []
    for (let index = 0; index < ABLATION_PAIRS; index += 1) {
      // Baseline first, then the one observer: the two samples are neighbours in
      // time, which is what makes their difference readable on a busy machine.
      const off = await sample(cdp, page, `off:${key}`)
      await switchRuntime(page, { [key]: true })
      const on = await sample(cdp, page, `on:${key}`)
      await switchRuntime(page, { [key]: false })
      offs.push(off.taskMs)
      ons.push(on.taskMs)
    }
    const offMedian = median(offs)
    const onMedian = median(ons)
    items.push({
      key,
      share: share(onMedian, offMedian),
      offMedian,
      onMedian,
      pairs: ABLATION_PAIRS
    })
  }

  // ipc: both sides reload, so the comparison pays the same reload cost. Its
  // share is read against the all-off document it is compared with.
  await reloadWith(page, ALL_OFF)
  const ipcOff = await sample(cdp, page, 'off:ipc')
  await reloadWith(page, { console: false, performance: false, store: false, timers: false, ipc: true })
  const ipcOn = await sample(cdp, page, 'on:ipc')

  return { items, ipc: { off: ipcOff.taskMs, on: ipcOn.taskMs } }
}
