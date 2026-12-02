#!/usr/bin/env node
/**
 * 旁问 performance baseline — measured, not guessed.
 *
 *   ASIDE_E2E_OUT=out-e2e-perf node e2e/perf/measure.mjs [--label=before]
 *                                                       [--out=/tmp/…/m.json]
 *                                                       [--profiles=/tmp/…/p]
 *
 * Run it alone: it takes wall-clock times off a real Electron window, so a
 * parallel build or another worker's e2e makes every number worse than it is.
 * The build is rebuilt with `pnpm exec electron-vite build --outDir out-e2e-perf`
 * (never the shared out-e2e), and the app is launched through `e2e/harness.mjs`
 * — hidden window, throwaway profile, fake model, no provider traffic.
 *
 * What it measures, and how:
 *
 * - **Opening** — a real pointer press (`page.click`, which hit-tests) stamped
 *   inside the page, then a `requestAnimationFrame` poll for the state that
 *   means "usable" (the editor holds focus / the thread is on screen). The
 *   number is press → usable, so it contains the IPC read, the parse, the
 *   first layout and React's commit.
 * - **Typing** — `keydown` (capture) → the next `requestAnimationFrame`
 *   timestamp, i.e. when the input has been handled and the frame that shows
 *   it is about to paint. Reported as p50 / p95 / max over the burst, next to
 *   Event Timing's own `duration` (input → next paint) where the browser
 *   reports it.
 * - **Scrolling** — wheel events over the real scroller while a
 *   `longtask` PerformanceObserver runs; the report is count / worst / total,
 *   because one 400 ms task hurts more than forty 60 ms ones.
 * - **Saving** — renderer long tasks between the last keystroke and 已保存, and
 *   the same for one snapshot write.
 * - **Selection** — mouse press → the chip's first paint.
 * - **Streaming** — frames (`rAF` deltas) and long tasks across a 2 000-token
 *   fake answer, plus render counts per component. The counters live in
 *   `store/perfRender.ts` and are inert unless this script installs
 *   `window.__asidePerf`.
 * - **Switching** — same press → usable rule for a session row, the branch bar,
 *   the manuscript list and the manuscript ↔ conversation pair.
 * - **Startup** — wall clock from `launchApp` to the first screen that can be
 *   clicked (the rail list, not just the rail mark), plus the renderer's own
 *   `performance.now()` at that point.
 *
 * CPU profiles come from CDP `Profiler` (200 µs sampling) around the four
 * slowest scenarios; `topFunctions` sums self time per function so the hot
 * entries are the functions themselves rather than their callers.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { cpus, loadavg, platform, release } from 'node:os'
import { join } from 'node:path'

import { launchApp, settle } from '../harness.mjs'
import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from '../fixtures.mjs'
import { makeFolder, writeManuscript } from '../../scripts/e2eWriting.mjs'
import {
  dailyConversation,
  longConversation,
  manuscriptDocument,
  manuscriptReferences
} from './fixtures.mjs'

const args = new Map(
  process.argv
    .slice(2)
    .filter((item) => item.startsWith('--'))
    .map((item) => {
      const [key, ...rest] = item.replace(/^--/, '').split('=')
      return [key, rest.join('=') || 'true']
    })
)
const LABEL = args.get('label') ?? 'run'
const OUT_FILE = args.get('out') ?? `/tmp/aside-e2e/perf/measure-${LABEL}.json`
const PROFILE_DIR = args.get('profiles') ?? `/tmp/aside-e2e/perf/profiles-${LABEL}`
const BUILD = process.env.ASIDE_E2E_OUT || 'out-e2e-perf'

/** 200 characters of ordinary Chinese prose, no markdown punctuation. */
const TYPED =
  (
    '这一段用于测量输入延迟，内容本身没有意义，只是让每个按键都要走一遍同样的路径，' +
    '包括记录建议、重新推导编号、刷新目录、更新格式栏与参考文献，' +
    '以及在两次去抖之间把整份文稿交给右栏的提问使用，' +
    '所以它必须足够长，长到每一次输入都能暴露出与全文相关的开销，' +
    '而不是仅仅把一个字符插进段落里就结束。'
  ).repeat(3).slice(0, 200)

/** Wall-clock helper for the driver side. */
const now = () => performance.now()

const round = (value, digits = 1) => Number(value.toFixed(digits))

function stats(values) {
  if (!values.length) return { n: 0, p50: 0, p95: 0, max: 0, mean: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  const at = (fraction) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))]
  return {
    n: sorted.length,
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(sorted[sorted.length - 1]),
    mean: round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length)
  }
}

function longTaskSummary(tasks) {
  const durations = tasks.map((task) => task.duration)
  return {
    count: tasks.length,
    over50: tasks.filter((task) => task.duration > 50).length,
    max: round(durations.length ? Math.max(...durations) : 0),
    total: round(durations.reduce((sum, value) => sum + value, 0))
  }
}

// --- in-page instrumentation ------------------------------------------------

/**
 * Installs the observers and the frame clock, and hangs the controls off
 * `window.__asidePerf`. Runs once per window, from `page.evaluate`, so it must
 * be self-contained.
 */
function install(page) {
  return page.evaluate(() => {
    const perf = {
      counts: {},
      longTasks: [],
      keys: [],
      events: [],
      frames: [],
      t0: 0
    }
    window.__asidePerf = perf

    // Long tasks are the browser's own verdict on "the main thread was blocked
    // long enough that a frame could not be served".
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          perf.longTasks.push({ start: entry.startTime, duration: entry.duration })
      }).observe({ entryTypes: ['longtask'] })
    } catch {
      // A build without the entry type simply reports no long tasks.
    }

    // Event Timing: input → next paint, as the browser measured it. Only slow
    // events are recorded (the API's own floor is 16 ms).
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          perf.events.push({ name: entry.name, duration: entry.duration })
      }).observe({ type: 'event', durationThreshold: 16 })
    } catch {
      // Optional; the rAF-based measurement stands on its own.
    }

    document.addEventListener(
      'keydown',
      (event) => {
        const target = event.target
        if (!(target instanceof Element) || !target.closest('.we-prose')) return
        const start = performance.now()
        // `performance.now()` inside the callback, not the frame's own
        // timestamp: the timestamp is the moment the frame was scheduled, which
        // precedes a key that arrived while that same frame was running, and the
        // difference would come out negative. This is "key handled → the frame
        // that shows it is about to lay out", the delay the reader feels.
        requestAnimationFrame(() => {
          perf.keys.push(performance.now() - start)
        })
      },
      true
    )

    let raf = 0
    let last = 0
    const tick = (stamp) => {
      if (last) perf.frames.push(stamp - last)
      last = stamp
      raf = requestAnimationFrame(tick)
    }
    window.__framesStart = () => {
      perf.frames.length = 0
      last = 0
      if (!raf) raf = requestAnimationFrame(tick)
    }
    window.__framesStop = () => {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      last = 0
      return perf.frames.slice()
    }
    window.__takeLongTasks = () => {
      const list = perf.longTasks.slice()
      perf.longTasks.length = 0
      return list
    }
    window.__takeKeys = () => {
      const list = perf.keys.slice()
      perf.keys.length = 0
      return list
    }
    window.__takeEvents = () => {
      const list = perf.events.slice()
      perf.events.length = 0
      return list
    }
    window.__takeCounts = () => {
      const counts = { ...perf.counts }
      for (const key of Object.keys(perf.counts)) delete perf.counts[key]
      return counts
    }
  })
}

/** Stamps `performance.now()` on the next press of `selector`. */
function arm(page, selector, type = 'pointerdown') {
  return page.evaluate(
    ({ selector, type }) => {
      window.__asidePerf.t0 = 0
      const target = document.querySelector(selector)
      if (!target) return false
      target.addEventListener(
        type,
        () => {
          window.__asidePerf.t0 = performance.now()
        },
        { capture: true, once: true }
      )
      return true
    },
    { selector, type }
  )
}

/**
 * Waits inside the page until `kind` is true, then reports the elapsed time
 * from the stamped press — plus how long until the frame after it, which is
 * when the reader could actually see it.
 */
function elapsed(page, kind, options = {}) {
  return page.evaluate(
    async ({ kind, count, exact, timeout }) => {
      const perf = window.__asidePerf
      const wait = (ms) =>
        new Promise((resolve) => {
          const until = performance.now() + ms
          const step = () => {
            if (performance.now() >= until) resolve()
            else setTimeout(step, 1)
          }
          step()
        })
      // The press may still be in flight; without its stamp there is nothing
      // to measure from.
      const armedAt = performance.now()
      while (!perf.t0) {
        if (performance.now() - armedAt > 2000) return { ms: -1, error: 'press never landed' }
        await wait(4)
      }
      const ready = () => {
        switch (kind) {
          case 'manuscript': {
            const prose = document.querySelector('.we-prose')
            return Boolean(prose) && document.activeElement === prose
          }
          case 'library':
            return (
              Boolean(document.querySelector('.library-sheet')) &&
              document.querySelectorAll('.manuscript-row').length >= count
            )
          case 'thread': {
            const replies = document.querySelectorAll('.msg-reply').length
            return exact ? replies === count : replies >= count
          }
          case 'chip':
            return Boolean(document.querySelector('.chip-body'))
          case 'margin':
            return Boolean(document.querySelector('.margin'))
          case 'margin-gone':
            return !document.querySelector('.margin')
          case 'conversation':
            return Boolean(document.querySelector('.composer-input'))
          default:
            return false
        }
      }
      const started = performance.now()
      while (!ready()) {
        if (performance.now() - started > timeout) return { ms: -1, error: `timeout: ${kind}` }
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
      const at = performance.now()
      // Two frames: the paint that shows it has happened by the second.
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      )
      return { ms: at - perf.t0, painted: performance.now() - perf.t0 }
    },
    { kind, count: options.count ?? 0, exact: options.exact === true, timeout: options.timeout ?? 30000 }
  )
}

/** Press → usable, as one record. Throws on a timeout so a run cannot lie. */
async function pressTo(page, selector, kind, options = {}) {
  const armed = await arm(page, selector)
  if (!armed) throw new Error(`没有找到 ${selector}`)
  await page.locator(selector).first().click({ timeout: 10000 })
  const result = await elapsed(page, kind, options)
  if (result.error) throw new Error(`${selector}: ${result.error}`)
  return result
}

/**
 * Press → usable for an element that may sit outside its scroller's visible
 * area (a rail row under the fold): the row is centred instantly, then pressed
 * by coordinates. Playwright's own click refuses such a press — it hit-tests and
 * finds the scroller's padding — and `force: true` would press whatever is on
 * top, which is how a measurement ends up timing a click that never happened.
 * The readiness condition is still the proof that the press landed.
 */
async function pressAt(page, selector, kind, options = {}) {
  // A rail group folds by animating its height, so for a few frames the row has
  // a layout box that the clipping container still covers. Waiting until the
  // press would really land on the row is the difference between measuring the
  // switch and timing a click that hit a chevron.
  const deadline = Date.now() + 5000
  let point = null
  for (;;) {
    await page.evaluate((selector) => {
      document.querySelector(selector)?.scrollIntoView({ block: 'center', behavior: 'instant' })
    }, selector)
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
    const box = await page.locator(selector).first().boundingBox()
    if (!box) throw new Error(`没有找到 ${selector}`)
    const candidate = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const inside = await page.evaluate(({ x, y, selector }) => {
      const element = document.elementFromPoint(x, y)
      return Boolean(element?.closest(selector))
    }, { ...candidate, selector })
    if (inside) {
      point = candidate
      break
    }
    if (Date.now() > deadline) throw new Error(`${selector} 一直是被遮住的，点不到`)
    // The fold is an animation, so the page being quiet is the fold being over;
    // the loop re-scrolls in case the fold moved the row out from under the
    // pointer. A page that never settles leaves the deadline above to fail,
    // with the row's own name in the message.
    await settle(page).catch(() => undefined)
  }
  await arm(page, selector)
  await page.mouse.click(point.x, point.y)
  const result = await elapsed(page, kind, options)
  if (result.error) throw new Error(`${selector}: ${result.error}`)
  return result
}

// --- keyboard ---------------------------------------------------------------

/**
 * A press point on real prose: the first words of a paragraph near `fraction`
 * of the document, scrolled into view.
 *
 * A formula is a MathLive field of its own, so a press on one focuses that
 * editor and the keystrokes would never reach the document; a suggestion mark
 * wraps its words in an element, so the first *text* node is found by walking
 * rather than by asking for `firstChild`.
 */
function textSpot(page, fraction = 0.5) {
  return page.evaluate((fraction) => {
    const paragraphs = [...document.querySelectorAll('.we-doc p')]
    if (!paragraphs.length) return null
    const start = Math.floor(paragraphs.length * fraction)
    const order = [...paragraphs.slice(start), ...paragraphs.slice(0, start)]
    for (const paragraph of order) {
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
      const texts = []
      for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node)
      const text = texts.find(
        (node) =>
          (node.textContent ?? '').trim().length >= 4 &&
          !node.parentElement?.closest('.math-atom, .math-field, [contenteditable="false"]')
      )
      if (!text) continue
      // `instant` overrides the sheet's `scroll-behavior: smooth`: a smooth
      // scroll would hand back the old rectangle and the press would land
      // thousands of pixels away.
      paragraph.scrollIntoView({ block: 'center', behavior: 'instant' })
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, Math.min(12, text.textContent.length))
      const box = range.getBoundingClientRect()
      if (!box.height) continue
      const x = Math.min(box.left + 2, box.right - 1)
      const y = box.top + box.height / 2
      const hit = document.elementFromPoint(x, y)
      if (!hit || !hit.closest('.we-prose') || hit.closest('.math-atom, .math-field')) continue
      return { x, y }
    }
    return null
  }, fraction)
}

/**
 * Types one character per key press, the way a keyboard reports them.
 *
 * `page.keyboard.type` sends CJK through `Input.insertText`, which produces no
 * `keydown` at all — a p95 over zero samples would be a lie. A real key press
 * carries its text with the key, which is what this sends.
 */
async function typeCharacters(cdp, text) {
  for (const character of text) {
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      text: character,
      unmodifiedText: character,
      key: character
    })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: character })
  }
}

// --- CPU profiles -----------------------------------------------------------

async function startProfile(cdp) {
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
  await cdp.send('Profiler.start')
}

/** Self time per function, from the profile's samples and their deltas. */
export function topFunctions(profile, limit = 14) {
  const nodes = new Map((profile.nodes ?? []).map((node) => [node.id, node]))
  const self = new Map()
  const samples = profile.samples ?? []
  const deltas = profile.timeDeltas ?? []
  for (let index = 0; index < samples.length; index += 1) {
    const id = samples[index]
    self.set(id, (self.get(id) ?? 0) + (deltas[index] ?? 0))
  }
  const rows = new Map()
  for (const [id, micros] of self) {
    const node = nodes.get(id)
    if (!node || !micros) continue
    const frame = node.callFrame
    const url = (frame.url ?? '').replace(/^.*\/out-e2e[^/]*\/renderer\//, '')
    const key = `${frame.functionName || '(anonymous)'}|${url}|${(frame.lineNumber ?? 0) + 1}`
    const row = rows.get(key) ?? {
      name: frame.functionName || '(anonymous)',
      url,
      line: (frame.lineNumber ?? 0) + 1,
      ms: 0
    }
    row.ms += micros / 1000
    rows.set(key, row)
  }
  return [...rows.values()]
    .sort((a, b) => b.ms - a.ms)
    .slice(0, limit)
    .map((row) => ({ ...row, ms: round(row.ms) }))
}

// --- the run ----------------------------------------------------------------

async function main() {
  const results = { label: LABEL, build: BUILD, at: new Date().toISOString(), scenarios: {}, profiles: {} }
  /** The raw CDP profiles, written beside the summary for later inspection. */
  const raw = {}
  const t0 = now()
  const app = await launchApp({
    label: 'perf',
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      const short = manuscriptDocument({ chars: 20000, sections: 24, suggestions: 40, seed: 7 })
      const long = manuscriptDocument({ chars: 60000, sections: 32, suggestions: 60, seed: 9 })
      const references = manuscriptReferences()
      await writeManuscript(project, '短稿', short, references)
      await writeManuscript(project, '长稿', long, references)
      const big = longConversation({ rounds: 100 })
      await writeSession(
        userData,
        makeSession({
          id: 'conv-perf',
          title: '长对话：线性代数与实现',
          projectId: 'p1',
          nodes: big.nodes,
          threads: big.threads,
          threadId: 'th-main',
          nodeIds: big.threads['th-main'].nodeIds
        })
      )
      await writeSession(
        userData,
        makeSession({
          id: 'conv-small',
          title: '短对话',
          projectId: 'p1',
          nodes: {
            u1: { id: 'u1', role: 'user', content: '一句问题。', createdAt: 1 },
            a1: { id: 'a1', role: 'assistant', content: '一句回答。', createdAt: 2 }
          }
        })
      )
      // The reader's own shape: 64 messages of up to 15 000 characters with
      // reasoning four to six times longer, and the second-largest session (ten
      // messages, 743 KB) — the pair the round-one fixtures never had.
      const daily = dailyConversation({ nodes: 64, seed: 23 })
      await writeSession(
        userData,
        makeSession({
          id: 'conv-daily',
          title: '日常会话：一个长回答',
          projectId: 'p1',
          nodes: daily.nodes,
          threads: daily.threads,
          threadId: 'th-main',
          nodeIds: daily.threads['th-main'].nodeIds
        })
      )
      const daily10 = dailyConversation({
        nodes: 10,
        seed: 47,
        content: [6500, 10000],
        reasoningFactor: [7, 11]
      })
      await writeSession(
        userData,
        makeSession({
          id: 'conv-daily10',
          title: '日常会话：十个长回答',
          projectId: 'p1',
          nodes: daily10.nodes,
          threads: daily10.threads,
          threadId: 'th-main',
          nodeIds: daily10.threads['th-main'].nodeIds
        })
      )
      return {
        stats: {
          short: { chars: 20000, content: short.doc.content.length },
          long: { chars: 60000, content: long.doc.content.length },
          conversation: { rounds: 100, nodes: Object.keys(big.nodes).length },
          daily: {
            nodes: Object.keys(daily.nodes).length,
            bytes: JSON.stringify(daily).length,
            answers: Object.values(daily.nodes).filter((node) => node.role === 'assistant').length
          },
          daily10: { nodes: Object.keys(daily10.nodes).length, bytes: JSON.stringify(daily10).length }
        }
      }
    }
  })

  const page = app.page
  const cdp = await app.app.context().newCDPSession(page)
  const record = (key, value) => {
    results.scenarios[key] = value
    return value
  }

  try {
    // --- startup -----------------------------------------------------------
    await page.waitForSelector('.rail-mark', { timeout: 30000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.rail-item').length >= 2,
      undefined,
      { timeout: 30000 }
    )
    await page.evaluate(
      () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
    record('startup.cold', {
      wall: round(now() - t0),
      renderer: round(await page.evaluate(() => performance.now()))
    })

    await install(page)
    results.fixture = app.seed?.stats ?? null

    // The list is the way in to every manuscript: one press on 文稿, then a row.
    const openList = async () => {
      await page.locator('.rail-entry[aria-label="文稿"]').click()
      await page.waitForSelector('.library-sheet', { timeout: 10000 })
      await page.waitForFunction(
        () => document.querySelectorAll('.manuscript-row').length >= 2,
        undefined,
        { timeout: 10000 }
      )
    }
    const open = (folder) =>
      pressTo(page, `.manuscript-row[data-manuscript-folder="${folder}"] .library-main`, 'manuscript')
    const backToList = async () => {
      await page.locator('.manuscript-back').click({ timeout: 5000 })
      await page.waitForSelector('.library-sheet', { timeout: 10000 })
    }

    // --- conversation ------------------------------------------------------

    await startProfile(cdp)
    const openBig = await pressAt(page, '.rail-item[data-session-id="conv-perf"] .rail-open', 'thread', {
      count: 100
    })
    const profileThread = await cdp.send('Profiler.stop')
    record('convo.open.200', openBig)
    results.profiles['convo.open.200'] = topFunctions(profileThread.profile)
    raw['convo.open.200'] = profileThread.profile

    const conversationScroll = async () => {
      const box = await page.locator('.pane-scroll').first().boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.evaluate(() => {
        window.__framesStart()
        window.__asidePerf.longTasks.length = 0
      })
      const moved = await page.evaluate(() => document.querySelector('.pane-scroll').scrollTop)
      for (let step = 0; step < 40; step += 1) {
        await page.mouse.wheel(0, -1200)
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
      }
      await page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      const [frames, longTasks, after] = await page.evaluate(() => [
        window.__framesStop(),
        window.__takeLongTasks(),
        document.querySelector('.pane-scroll').scrollTop
      ])
      if (Math.abs(after - moved) < 100) throw new Error(`对话没有滚动（${moved} → ${after}）`)
      return { scrolled: Math.round(after - moved), frames: stats(frames), longTasks: longTaskSummary(longTasks) }
    }
    record('convo.scroll.200', await conversationScroll())

    // Streaming: a 2 000-token answer in 500 chunks. The frames are the point;
    // the counters say which components paid for them.
    const streamPass = async () => {
      const text = await page.evaluate(() => {
        const sentence =
          '这个结论依赖三个前提：矩阵可对角化、特征值互不相同、并且求和的顺序不影响结果。'
        const body = []
        for (let index = 0; index < 24; index += 1) {
          body.push(`### 第 ${index + 1} 段`, '', sentence.repeat(3), '')
          if (index % 6 === 3) body.push('$$ \\sum_{i=1}^{n} \\lambda_i = \\operatorname{tr}(A) $$', '')
          if (index % 8 === 5) body.push('```ts', 'const trace = (m: number[][]) => m.reduce((s, r, i) => s + r[i], 0)', '```', '')
        }
        return body.join('\n')
      })
      app.fake.plan({ text, chunks: 500, delay: 3 })
      const box = page.locator('.composer-page textarea.composer-input')
      await box.click()
      await box.fill('请把上面的推导再讲一遍，尽量详细。')
      await page.evaluate(() => {
        window.__framesStart()
        window.__asidePerf.longTasks.length = 0
        window.__asidePerf.events.length = 0
        window.__takeCounts()
      })
      const started = now()
      await box.press('Enter')
      await page.waitForFunction(() => Boolean(document.querySelector('.msg-reply .caret')), undefined, {
        timeout: 20000
      })
      await page.waitForFunction(
        () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
        undefined,
        { timeout: 120000 }
      )
      const wall = now() - started
      await page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      const [frames, longTasks, counts, events] = await page.evaluate(() => [
        window.__framesStop(),
        window.__takeLongTasks(),
        window.__takeCounts(),
        window.__takeEvents()
      ])
      return {
        wall: round(wall),
        answerChars: text.length,
        frames: stats(frames),
        longTasks: longTaskSummary(longTasks),
        event: stats(events.map((entry) => entry.duration)),
        renders: counts
      }
    }
    await startProfile(cdp)
    const streaming = await streamPass()
    const profileStream = await cdp.send('Profiler.stop')
    record('convo.stream', streaming)
    results.profiles['convo.stream'] = topFunctions(profileStream.profile)
    raw['convo.stream'] = profileStream.profile

    // --- the reader's own sessions: few nodes, each enormous ---------------
    //
    // A 64-node session is 2.2 MB and a 10-node one 743 KB; each answer is a
    // screenful of markdown with formulas, code and tables, and the reasoning
    // behind it is four to six times longer. These are the shapes the reader
    // actually opens — the 200-small-message conversation above measures a
    // different thing.

    /** A wheel pass over the pane's scroller, the same as `conversationScroll`. */
    const threadScroll = async (steps = 40) => {
      const box = await page.locator('.pane-scroll').first().boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.evaluate(() => {
        window.__framesStart()
        window.__asidePerf.longTasks.length = 0
      })
      const moved = await page.evaluate(() => document.querySelector('.pane-scroll').scrollTop)
      for (let step = 0; step < steps; step += 1) {
        await page.mouse.wheel(0, -1200)
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
      }
      await page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      const [frames, longTasks, after] = await page.evaluate(() => [
        window.__framesStop(),
        window.__takeLongTasks(),
        document.querySelector('.pane-scroll').scrollTop
      ])
      if (Math.abs(after - moved) < 100) throw new Error(`会话没有滚动（${moved} → ${after}）`)
      return { scrolled: Math.round(after - moved), frames: stats(frames), longTasks: longTaskSummary(longTasks) }
    }

    await startProfile(cdp)
    const dailyOpen = await pressAt(page, '.rail-item[data-session-id="conv-daily"] .rail-open', 'thread', {
      count: 32,
      exact: true
    })
    const profileDailyOpen = await cdp.send('Profiler.stop')
    record('daily.open.64', dailyOpen)
    results.profiles['daily.open.64'] = topFunctions(profileDailyOpen.profile)
    raw['daily.open.64'] = profileDailyOpen.profile
    record('daily.scroll.64', await threadScroll())

    await startProfile(cdp)
    record(
      'daily.open.10',
      await pressAt(page, '.rail-item[data-session-id="conv-daily10"] .rail-open', 'thread', {
        count: 5,
        exact: true
      })
    )
    const profileDaily10 = await cdp.send('Profiler.stop')
    results.profiles['daily.open.10'] = topFunctions(profileDaily10.profile)
    raw['daily.open.10'] = profileDaily10.profile
    record('daily.scroll.10', await threadScroll())

    // Streaming into a session that already holds 743 KB: the answer itself is
    // a long one, and every frame re-renders it beside the four it follows.
    const dailyStream = async () => {
      const text = await page.evaluate(() => {
        const sentence = '这一段的推导依赖三个前提，并且每一步都要在正文里说清楚，读者才能复核。'
        const body = []
        for (let index = 0; index < 30; index += 1) {
          body.push(`### 第 ${index + 1} 步`, '', sentence.repeat(4), '')
          if (index % 5 === 2) body.push('$$ \\sum_{i=1}^{n} \\lambda_i = \\operatorname{tr}(A) $$', '')
          if (index % 7 === 3) body.push('```ts', 'const trace = (m: number[][]) => m.reduce((s, r, i) => s + r[i], 0)', '```', '')
          if (index % 6 === 4) body.push('| 方法 | 复杂度 |', '| --- | --- |', '| 直接 | O(n) |', '')
        }
        return body.join('\n')
      })
      app.fake.plan({ text, chunks: 420, delay: 3 })
      const box = page.locator('.composer-page textarea.composer-input')
      await box.click()
      await box.fill('把上面这条再展开讲一遍。')
      await page.evaluate(() => {
        window.__framesStart()
        window.__asidePerf.longTasks.length = 0
        window.__asidePerf.events.length = 0
        window.__takeCounts()
      })
      const started = now()
      await box.press('Enter')
      await page.waitForFunction(() => Boolean(document.querySelector('.msg-reply .caret')), undefined, {
        timeout: 20000
      })
      await page.waitForFunction(
        () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
        undefined,
        { timeout: 120000 }
      )
      const wall = now() - started
      await page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      const [frames, longTasks, counts, events] = await page.evaluate(() => [
        window.__framesStop(),
        window.__takeLongTasks(),
        window.__takeCounts(),
        window.__takeEvents()
      ])
      return {
        wall: round(wall),
        answerChars: text.length,
        frames: stats(frames),
        longTasks: longTaskSummary(longTasks),
        event: stats(events.map((entry) => entry.duration)),
        renders: counts
      }
    }
    await startProfile(cdp)
    record('daily.stream', await dailyStream())
    const profileDailyStream = await cdp.send('Profiler.stop')
    results.profiles['daily.stream'] = topFunctions(profileDailyStream.profile)
    raw['daily.stream'] = profileDailyStream.profile

    // Streaming an answer the way the reader's own arrive: thirty thousand
    // characters of reasoning first, then the answer. `reasoning` is the largest
    // field in every real session (p50 15 400, p90 61 900 characters) and it
    // streams before the text does, so it is measured on its own.
    const reasonPass = async () => {
      const reasoning = await page.evaluate(() => {
        const sentence = '先把条件写清楚：这里的矩阵可对角化，特征值两两不同，求和顺序不影响结果。'
        const body = []
        for (let index = 0; index < 120; index += 1) body.push(`${index + 1}. ${sentence}`)
        return body.join('\n')
      })
      const text = await page.evaluate(() => {
        const sentence = '结论是迹等于特征值之和，证明见上。'
        return Array.from({ length: 40 }, (_, index) => `${sentence}（第 ${index + 1} 步）`).join('\n\n')
      })
      app.fake.plan({ reasoning, text, chunks: 600, delay: 2 })
      const box = page.locator('.composer-page textarea.composer-input')
      await box.click()
      await box.fill('再推一遍。')
      await page.evaluate(() => {
        window.__framesStart()
        window.__asidePerf.longTasks.length = 0
        window.__asidePerf.events.length = 0
        window.__takeCounts()
      })
      const started = now()
      await box.press('Enter')
      await page.waitForFunction(() => Boolean(document.querySelector('.msg-reply .caret')), undefined, {
        timeout: 20000
      })
      await page.waitForFunction(
        () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
        undefined,
        { timeout: 180000 }
      )
      const wall = now() - started
      await page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      const [frames, longTasks, counts, events] = await page.evaluate(() => [
        window.__framesStop(),
        window.__takeLongTasks(),
        window.__takeCounts(),
        window.__takeEvents()
      ])
      return {
        wall: round(wall),
        reasoningChars: reasoning.length,
        answerChars: text.length,
        frames: stats(frames),
        longTasks: longTaskSummary(longTasks),
        event: stats(events.map((entry) => entry.duration)),
        renders: counts
      }
    }
    await startProfile(cdp)
    record('daily.reason', await reasonPass())
    const profileReason = await cdp.send('Profiler.stop')
    results.profiles['daily.reason'] = topFunctions(profileReason.profile)
    raw['daily.reason'] = profileReason.profile

    // Opening one answer's 过程 fold: the reasoning text mounts, and the parts
    // that ran before the answer parse as markdown. A reader does this on the
    // answer they are reading, several times a session.
    const foldPass = async () => {
      const toggles = page.locator('.msg-reply .process-toggle')
      const count = await toggles.count()
      if (!count) throw new Error('这一条没有过程可展开')
      await toggles.first().scrollIntoViewIfNeeded()
      await page.evaluate(() => {
        window.__asidePerf.longTasks.length = 0
      })
      const started = now()
      await toggles.first().click({ timeout: 5000 })
      await page.waitForFunction(() => Boolean(document.querySelector('.process-open .process-body')), undefined, {
        timeout: 20000
      })
      await page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      const ms = now() - started
      const longTasks = await page.evaluate(() => window.__takeLongTasks())
      return { ms: round(ms), longTasks: longTaskSummary(longTasks) }
    }
    await startProfile(cdp)
    record('daily.fold', await foldPass())
    const profileFold = await cdp.send('Profiler.stop')
    results.profiles['daily.fold'] = topFunctions(profileFold.profile)
    raw['daily.fold'] = profileFold.profile

    // The branch bar over the same session: 17 ms in, and the exit the reader
    // waits for on the way out.
    record('daily.branch-on', await pressTo(page, '.branch-bar-toggle', 'margin'))
    await startProfile(cdp)
    record('daily.branch-off', await pressTo(page, '.branch-bar-toggle', 'margin-gone'))
    const profileBranchOff = await cdp.send('Profiler.stop')
    results.profiles['daily.branch-off'] = topFunctions(profileBranchOff.profile)
    raw['daily.branch-off'] = profileBranchOff.profile

    // Back to the 200-message conversation, as a switch away from a big one.
    record(
      'switch.from-daily',
      await pressAt(page, '.rail-item[data-session-id="conv-perf"] .rail-open', 'thread', { count: 100 })
    )

    // --- switching ---------------------------------------------------------
    record('switch.session', await pressAt(page, '.rail-item[data-session-id="conv-small"] .rail-open', 'thread', { count: 1, exact: true }))
    record('switch.session-back', await pressAt(page, '.rail-item[data-session-id="conv-perf"] .rail-open', 'thread', { count: 100 }))

    // The branch bar opens the right column over the same thread.
    record('switch.branch-on', await pressTo(page, '.branch-bar-toggle', 'margin'))
    record('switch.branch-off', await pressTo(page, '.branch-bar-toggle', 'margin-gone'))


    // Manuscript ↔ conversation, the pair the reader uses when a draft and its
    // conversation are both in play.
    await openList()
    record('switch.manuscript-open', await open('长稿'))
    record('switch.to-list', await pressTo(page, '.manuscript-back', 'library', { count: 2 }))
    record('switch.from-list', await pressAt(page, '.rail-item[data-session-id="conv-perf"] .rail-open', 'thread', { count: 100 }))

    // --- writing: 20 000 字 ------------------------------------------------
    await openList()
    record('writing.open.20k', await open('短稿'))
    await page.waitForSelector('.we-prose', { timeout: 5000 })

    const typeBurst = async () => {
      // A paragraph in the middle, pressed on its words rather than its middle:
      // a formula is an input of its own, and pressing one would measure typing
      // into MathLive instead of into the document.
      const spot = await textSpot(page, 0.5)
      if (!spot) throw new Error('没有找到可点的正文段落')
      await page.mouse.click(spot.x, spot.y)
      const focused = await page.evaluate(() =>
        Boolean(document.activeElement?.classList.contains('we-prose'))
      )
      if (!focused) throw new Error('按下之后编辑器没有拿到焦点')
      await page.evaluate(() => {
        window.__framesStart()
        window.__asidePerf.keys.length = 0
        window.__asidePerf.events.length = 0
        window.__asidePerf.longTasks.length = 0
      })
      const started = now()
      await typeCharacters(cdp, TYPED)
      const wall = now() - started
      const [keys, events, frames, longTasks] = await page.evaluate(() => [
        window.__takeKeys(),
        window.__takeEvents(),
        window.__framesStop(),
        window.__takeLongTasks()
      ])
      // A burst that never reached the document would report a wonderful p95.
      if (keys.length < TYPED.length - 2)
        throw new Error(`只收到 ${keys.length}/${TYPED.length} 个 keydown，这一轮不算数`)
      return {
        typed: TYPED.length,
        wall: round(wall),
        key: stats(keys),
        event: stats(events.map((entry) => entry.duration)),
        frames: stats(frames),
        longTasks: longTaskSummary(longTasks)
      }
    }

    record('writing.type.20k', await typeBurst())

    // --- writing: 60 000 字 ------------------------------------------------
    await backToList()
    await startProfile(cdp)
    const openLong = await open('长稿')
    const profileOpen = await cdp.send('Profiler.stop')
    record('writing.open.60k', openLong)
    results.profiles['writing.open.60k'] = topFunctions(profileOpen.profile)
    raw['writing.open.60k'] = profileOpen.profile
    await page.waitForSelector('.we-prose', { timeout: 5000 })

    await startProfile(cdp)
    const typing = await typeBurst()
    const profileType = await cdp.send('Profiler.stop')
    record('writing.type.60k', typing)
    results.profiles['writing.type.60k'] = topFunctions(profileType.profile)
    raw['writing.type.60k'] = profileType.profile

    // Scrolling the sheet: wheel over the scroller, one frame between events.
    const writingScroll = async () => {
      const box = await page.locator('.we-scroll').first().boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.evaluate(() => {
        window.__framesStart()
        window.__asidePerf.longTasks.length = 0
      })
      const moved = await page.evaluate(() => document.querySelector('.we-scroll').scrollTop)
      for (let step = 0; step < 40; step += 1) {
        await page.mouse.wheel(0, 900)
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
      }
      await page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      const [frames, longTasks, after] = await page.evaluate(() => [
        window.__framesStop(),
        window.__takeLongTasks(),
        document.querySelector('.we-scroll').scrollTop
      ])
      // A wheel pass that never moved the sheet measured an idle page.
      if (Math.abs(after - moved) < 100) throw new Error(`文稿没有滚动（${moved} → ${after}）`)
      return { scrolled: Math.round(after - moved), frames: stats(frames), longTasks: longTaskSummary(longTasks) }
    }
    record('writing.scroll.60k', await writingScroll())

    // Saving: one keystroke, then the debounce and the write.
    const savePass = async () => {
      await typeCharacters(cdp, '好')
      // The keystroke's own cost belongs to the typing numbers above; this
      // window is the debounce and the write. Waiting one frame first also
      // keeps the previous scroll pass's last paint out of it.
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      await page.evaluate(() => {
        window.__asidePerf.longTasks.length = 0
      })
      const started = now()
      await page.waitForFunction(
        () => (document.querySelector('.manuscript-save')?.textContent ?? '').includes('保存中'),
        undefined,
        { timeout: 8000 }
      )
      const saving = now() - started
      await page.waitForFunction(
        () => (document.querySelector('.manuscript-save')?.textContent ?? '').includes('已保存'),
        undefined,
        { timeout: 15000 }
      )
      const longTasks = await page.evaluate(() => window.__takeLongTasks())
      return { toSaving: round(saving), toSaved: round(now() - started), longTasks: longTaskSummary(longTasks) }
    }
    await startProfile(cdp)
    record('writing.save.60k', await savePass())
    const profileSave = await cdp.send('Profiler.stop')
    results.profiles['writing.save.60k'] = topFunctions(profileSave.profile)
    raw['writing.save.60k'] = profileSave.profile

    // A snapshot write: the reader's 历史 gets one, and the autosave writes one
    // every few minutes; this is the same IPC payload and the same gzip.
    const snapshotPass = async () => {
      const payload = await page.evaluate(async () =>
        window.api.writing.read({ projectId: 'p1', folder: '长稿' })
      )
      if (!payload?.record) throw new Error('读不回文稿，无法测量快照')
      await page.evaluate(() => {
        window.__asidePerf.longTasks.length = 0
      })
      const started = now()
      await page.evaluate(
        async (record) =>
          window.api.writing.snapshotHistory({
            projectId: 'p1',
            folder: '长稿',
            document: record.document,
            references: record.references,
            reason: 'manual'
          }),
        payload.record
      )
      const elapsedMs = now() - started
      const longTasks = await page.evaluate(() => window.__takeLongTasks())
      return { ms: round(elapsedMs), longTasks: longTaskSummary(longTasks) }
    }
    record('writing.snapshot.60k', await snapshotPass())

    // The selection chip: press inside a word, then wait for the chip's paint.
    const chipPass = async () => {
      const spot = await textSpot(page, 0.2)
      if (!spot) throw new Error('没有找到可拖选的正文段落')
      await arm(page, '.we-doc', 'mouseup')
      await page.mouse.move(spot.x, spot.y)
      await page.mouse.down()
      // A drag across a phrase is what a reader does before 改写/问.
      await page.mouse.move(spot.x + 220, spot.y + 2, { steps: 6 })
      await page.mouse.up()
      const result = await elapsed(page, 'chip', { timeout: 5000 })
      if (result.error) throw new Error(`chip: ${result.error}`)
      return result
    }
    record('writing.select.60k', await chipPass())
    await page.keyboard.press('Escape')
    await page.mouse.click(8, 200)

  } catch (error) {
    // A failed run leaves the numbers nobody can compare; what it must leave is
    // the state it failed in, so the next attempt starts from a fact.
    try {
      const shot = await app.screenshot('perf-fail')
      const state = await page.evaluate(() => {
        const describe = (node) => {
          const box = node.getBoundingClientRect()
          return `${node.tagName}.${node.className} ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)} ${node.getAttribute('data-session-id') ?? ''}`
        }
        const rows = [...document.querySelectorAll('.rail-item')].map(describe)
        const wanted = document.querySelector('.rail-item[data-session-id="conv-perf"]')
        const box = wanted?.getBoundingClientRect()
        const hit = box
          ? document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          : null
        return {
          view: document.querySelector('.page')?.className ?? null,
          railRows: rows,
          railList: document.querySelector('.rail-list')
            ? describe(document.querySelector('.rail-list'))
            : null,
          wanted: box ? describe(wanted) : 'not in the rail',
          hit: hit ? describe(hit) : null,
          active: document.activeElement?.className ?? null
        }
      })
      console.log(`[perf] 失败时的界面：${shot}`)
      console.log(state)
      console.log(`[perf] 渲染进程最后几行：\n${app.consoleLines.slice(-25).join('\n')}`)
    } catch {
      // The window may already be gone; the original error still stands.
    }
    throw error
  } finally {
    try {
      await app.close()
    } catch {
      // The harness reports a close that hangs; a killed process is fine here.
    }
  }

  // --- report --------------------------------------------------------------
  await mkdir(PROFILE_DIR, { recursive: true })
  await writeFile(join(PROFILE_DIR, 'summary.json'), JSON.stringify(results, null, 2))
  for (const [name, profile] of Object.entries(raw)) {
    const file = join(PROFILE_DIR, 'raw', `${name}.json`)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify(profile))
  }
  await mkdir(dirname(OUT_FILE), { recursive: true })
  await writeFile(
    OUT_FILE,
    JSON.stringify(
      {
        ...results,
        environment: {
          platform: `${platform()} ${release()}`,
          cpus: cpus().length,
          cpu: cpus()[0]?.model ?? '',
          // A shared machine: another worker's build shows up here and in the
          // wall-clock numbers, never in the frame times alone.
          load: loadavg().map((value) => Math.round(value * 10) / 10),
          build: BUILD,
          note: 'single run, app hidden; run alone for stable numbers'
        }
      },
      null,
      2
    )
  )

  console.log(`\n旁问 performance · ${LABEL} · ${BUILD}`)
  console.log(`${cpus()[0]?.model ?? ''} · ${cpus().length} cores · ${platform()} ${release()}\n`)
  printTable(results)
  console.log(`\nJSON  ${OUT_FILE}`)
  console.log(`profile 汇总  ${join(PROFILE_DIR, 'summary.json')}`)
  for (const [name, rows] of Object.entries(results.profiles)) {
    console.log(`\n— ${name} 热点（self time）`)
    for (const row of rows.slice(0, 8)) {
      console.log(`  ${String(row.ms).padStart(8)} ms  ${row.name}  ${row.url}:${row.line}`)
    }
  }
}

function printTable(results) {
  const rows = []
  const add = (name, detail) => rows.push([name, detail])
  const s = results.scenarios
  const keyText = (key) => `p50 ${key.p50}  p95 ${key.p95}  max ${key.max}  n ${key.n}`
  const ltText = (lt) => `long ${lt.count}（>50 ms ${lt.over50}）max ${lt.max}  total ${lt.total}`
  if (s['startup.cold']) add('startup.cold', `${s['startup.cold'].wall} ms（renderer ${s['startup.cold'].renderer}）`)
  for (const name of ['writing.open.20k', 'writing.open.60k', 'switch.manuscript-open'])
    if (s[name]) add(name, `${s[name].ms} ms（paint ${s[name].painted}）`)
  for (const name of ['writing.type.20k', 'writing.type.60k'])
    if (s[name]) add(name, `${keyText(s[name].key)} · ${ltText(s[name].longTasks)}`)
  for (const name of ['writing.scroll.60k', 'convo.scroll.200'])
    if (s[name]) add(name, `${ltText(s[name].longTasks)} · frame p95 ${s[name].frames.p95}`)
  if (s['writing.save.60k'])
    add(
      'writing.save.60k',
      `保存中 ${s['writing.save.60k'].toSaving} ms · 已保存 ${s['writing.save.60k'].toSaved} ms · ${ltText(s['writing.save.60k'].longTasks)}`
    )
  if (s['writing.snapshot.60k'])
    add('writing.snapshot.60k', `${s['writing.snapshot.60k'].ms} ms · ${ltText(s['writing.snapshot.60k'].longTasks)}`)
  if (s['writing.select.60k']) add('writing.select.60k', `${s['writing.select.60k'].ms} ms`)
  if (s['convo.open.200']) add('convo.open.200', `${s['convo.open.200'].ms} ms（paint ${s['convo.open.200'].painted}）`)
  for (const name of ['daily.open.64', 'daily.open.10'])
    if (s[name]) add(name, `${s[name].ms} ms（paint ${s[name].painted}）`)
  for (const name of ['daily.scroll.64', 'daily.scroll.10'])
    if (s[name]) add(name, `${ltText(s[name].longTasks)} · frame p95 ${s[name].frames.p95}`)
  if (s['daily.stream'])
    add(
      'daily.stream',
      `frame p50 ${s['daily.stream'].frames.p50} p95 ${s['daily.stream'].frames.p95} max ${s['daily.stream'].frames.max} · ${ltText(s['daily.stream'].longTasks)}`
    )
  if (s['daily.stream']) add('daily.stream renders', JSON.stringify(s['daily.stream'].renders))
  if (s['daily.reason'])
    add(
      'daily.reason',
      `frame p50 ${s['daily.reason'].frames.p50} p95 ${s['daily.reason'].frames.p95} max ${s['daily.reason'].frames.max} · ${ltText(s['daily.reason'].longTasks)}`
    )
  if (s['daily.reason']) add('daily.reason renders', JSON.stringify(s['daily.reason'].renders))
  if (s['daily.fold']) add('daily.fold', `${s['daily.fold'].ms} ms · ${ltText(s['daily.fold'].longTasks)}`)
  for (const name of ['daily.branch-on', 'daily.branch-off', 'switch.from-daily'])
    if (s[name]) add(name, `${s[name].ms} ms`)

  if (s['convo.stream'])
    add(
      'convo.stream',
      `frame p50 ${s['convo.stream'].frames.p50} p95 ${s['convo.stream'].frames.p95} max ${s['convo.stream'].frames.max} · ${ltText(s['convo.stream'].longTasks)}`
    )
  if (s['convo.stream'])
    add('convo.stream renders', JSON.stringify(s['convo.stream'].renders))
  for (const name of [
    'switch.session',
    'switch.session-back',
    'switch.branch-on',
    'switch.branch-off',
    'switch.to-list',
    'switch.from-list'
  ])
    if (s[name]) add(name, `${s[name].ms} ms`)

  const width = Math.max(...rows.map((row) => row[0].length)) + 2
  for (const [name, detail] of rows) console.log(`${name.padEnd(width)}${detail}`)
}

await main()
