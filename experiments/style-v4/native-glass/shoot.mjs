// Shoots screens (or ONLY=2,3 of them) in light and dark from a hidden window and measures the six budgets.
// Run: ONLY=2,3 perl -e 'alarm 600; exec @ARGV' ../../../node_modules/.bin/electron shoot.mjs
import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

process.on('uncaughtException', (error) => {
  console.error(error)
  app.exit(1)
})
process.on('unhandledRejection', (error) => {
  console.error(error)
  app.exit(1)
})

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.commandLine.appendSwitch('use-mock-keychain')
// Hidden windows still get their frames throttled to ~1 Hz on macOS, which stretches the glass
// springs' settle over seconds. A visible window runs at full rate, so measure like one.
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.setPath('userData', path.join(os.tmpdir(), 'aside-v4-shoot-profile'))

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const INDEX = path.join(ROOT, 'dist', 'index.html')
const SHOTS = path.join(ROOT, 'shots')
const PERF = path.join(ROOT, 'perf.json')
const WIDTH = 1520
const HEIGHT = 980
const ONLY = (process.env.ONLY ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

const PRELOAD_SOURCE = String.raw`
const perf = { drawCalls: 0, drawTimes: [], webglContexts: 0, longTasks: [] }
window.__perf = perf
const getContext = HTMLCanvasElement.prototype.getContext
HTMLCanvasElement.prototype.getContext = function patched(type, ...rest) {
  if (type === 'webgl2' || type === 'webgl') perf.webglContexts += 1
  return getContext.call(this, type, ...rest)
}
for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
  const proto = window.WebGL2RenderingContext && window.WebGL2RenderingContext.prototype
  if (!proto || !proto[name]) continue
  const original = proto[name]
  proto[name] = function counted(...args) {
    perf.drawCalls += 1
    if (perf.drawTimes.length < 200) perf.drawTimes.push(Math.round(performance.now()))
    return original.apply(this, args)
  }
}
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) perf.longTasks.push({ startTime: entry.startTime, duration: entry.duration })
}).observe({ type: 'longtask', buffered: true })
`

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function withTimeout(promise, ms, label) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms: ${label}`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

async function evaluate(win, expression) {
  return win.webContents.executeJavaScript(expression, true)
}

async function waitFor(win, expression, timeout = 10000, label = expression) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try {
      if (await evaluate(win, expression)) return true
    } catch {
      // A navigation in flight; ask again.
    }
    await sleep(80)
  }
  throw new Error(`timeout waiting for ${label}`)
}

async function capture(win, file) {
  const image = await withTimeout(win.webContents.capturePage(), 20000, `capture ${path.basename(file)}`)
  fs.writeFileSync(file, image.toPNG())
}

const normalize = (value) => (/^\d+$/.test(value) ? String(Number(value)) : value)

function matchesOnly(meta) {
  if (!ONLY.length) return true
  return ONLY.some((value) => value === meta.id || normalize(value) === normalize(meta.id) || value === meta.name)
}

function suffix(page) {
  return page ? `${page}-` : ''
}

async function loadScreen(win, id, theme, page) {
  await win.loadFile(INDEX, { query: { screen: id, theme, bar: '0', ...(page ? { page } : {}) } })
  await waitFor(win, 'Array.isArray(window.__screens) && window.__screens.length > 0', 15000, 'window.__screens')
  await evaluate(win, 'document.fonts.ready.then(() => true)')
  try {
    await waitFor(
      win,
      `(() => {
        const hosts = [...document.querySelectorAll('[data-glass-host]')]
        // GlassTabs draws its lens straight into a canvas and never marks the host ready.
        const isReady = (host) => host.hasAttribute('data-glass-ready') || !!host.querySelector('canvas')
        return hosts.length > 0 && hosts.every(isReady)
      })()`,
      10000,
      'glass ready',
    )
  } catch {
    const state = await evaluate(
      win,
      `(() => {
        const hosts = [...document.querySelectorAll('[data-glass-host]')]
        return {
          total: hosts.length,
          ready: hosts.filter((host) => host.hasAttribute('data-glass-ready')).length,
          unready: hosts
            .filter((host) => !host.hasAttribute('data-glass-ready') && !host.querySelector('canvas'))
            .map((host) => host.tagName.toLowerCase() + '.' + String(host.className).slice(0, 60)),
        }
      })()`,
    )
    return { glassFallback: true, ...state }
  }
  return { glassFallback: false }
}

// The kit's glass settles once after load (a short burst of draws, then it stops). Wait until
// the draw counter has been quiet for 1.3 s (longer than the ~1 Hz frame rate macOS still gives a
// hidden window; at most 6 s), then measure the 2 s idle window.
async function waitForQuiet(win, quietMs = 1300, maxMs = 6000) {
  const start = Date.now()
  let last = await evaluate(win, 'window.__perf.drawCalls')
  let quietSince = Date.now()
  while (Date.now() - start < maxMs) {
    await sleep(100)
    const now = await evaluate(win, 'window.__perf.drawCalls')
    if (now !== last) {
      last = now
      quietSince = Date.now()
    } else if (Date.now() - quietSince >= quietMs) {
      return
    }
  }
}

async function measure(win) {
  await sleep(300)
  await waitForQuiet(win, 1300, Number(process.env.QUIET_MAX_MS) || 6000)
  await evaluate(win, 'window.__perf.drawCalls = 0; window.__perf.drawTimes = []; window.__perf.idleStart = Math.round(performance.now())')
  await sleep(2000)
  // Read the idle draw count first, in its own evaluate, before the style scan below.
  const idle = await evaluate(win, '({ drawCalls: window.__perf.drawCalls, drawAt: window.__perf.drawTimes.map((t) => t - window.__perf.idleStart) })')
  const rest = await evaluate(
    win,
    `(() => {
      const hosts = [...document.querySelectorAll('[data-glass-host]')]
      const ready = hosts.filter((host) => host.hasAttribute('data-glass-ready')).length
      let backdrop = 0
      for (const el of document.querySelectorAll('*')) {
        const style = getComputedStyle(el)
        const filter = style.backdropFilter || style.webkitBackdropFilter
        if (filter && filter !== 'none') backdrop += 1
      }
      return {
        webglContexts: window.__perf.webglContexts,
        backdropFilters: backdrop,
        glassHosts: hosts.length,
        glassReady: ready,
      }
    })()`,
  )
  return { ...rest, drawCalls: idle.drawCalls, idleDrawAtMs: idle.drawAt }
}

async function runAction(win, action) {
  await evaluate(win, 'window.__perf.longTasks.length = 0')
  const result = await evaluate(win, action)
  await sleep(400)
  const tasks = await evaluate(win, 'window.__perf.longTasks.map((task) => task.duration)')
  return { tasks, result }
}

async function freezeCursorOn(win) {
  const hasCursor = await evaluate(win, `!!document.querySelector('.stream-cursor')`)
  if (!hasCursor) return
  const isOn = `(() => {
    const cursor = document.querySelector('.stream-cursor')
    return !!cursor && Number.parseFloat(getComputedStyle(cursor).opacity) > 0.5
  })()`
  await waitFor(win, `!${isOn}`, 1200, 'cursor off').catch(() => undefined)
  await waitFor(win, isOn, 1200, 'cursor on').catch(() => undefined)
  await sleep(100)
  await evaluate(
    win,
    `(() => {
      const cursor = document.querySelector('.stream-cursor')
      if (!cursor) return false
      for (const animation of cursor.getAnimations()) {
        animation.currentTime = 0
        animation.pause()
      }
      cursor.style.opacity = '1'
      cursor.style.visibility = 'visible'
      cursor.style.display = 'none'
      void cursor.offsetWidth
      cursor.style.display = 'inline-block'
      return true
    })()`,
  )
}

const scrollAction = `new Promise((resolve) => {
  const el = document.querySelector('[data-reading]')
  if (!el) return resolve(false)
  const max = Math.max(0, el.scrollHeight - el.clientHeight)
  const from = el.scrollTop
  const distance = Math.min(260, Math.max(0, max - from))
  const start = performance.now()
  function step(now) {
    const k = Math.min(1, (now - start) / 1000)
    el.scrollTop = from + distance * k
    if (k < 1) requestAnimationFrame(step)
    else resolve({ max, distance })
  }
  requestAnimationFrame(step)
})`

function summarize(tasks) {
  return { longest: tasks.length ? Math.max(...tasks) : 0, count: tasks.length, durations: tasks }
}

function screenShotFiles() {
  const names = fs.readdirSync(SHOTS)
  const bases = new Map()
  for (const name of names) {
    if (name.startsWith('motion-') || name === 'overview.png') continue
    const match = /^(.+)-(light|dark)\.png$/.exec(name)
    if (!match) continue
    if (!bases.has(match[1])) bases.set(match[1], {})
    bases.get(match[1])[match[2]] = path.join(SHOTS, name)
  }
  const ordered = [...bases.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const files = []
  for (const base of ordered) {
    const pair = bases.get(base)
    if (pair.light) files.push(pair.light)
    if (pair.dark) files.push(pair.dark)
  }
  return files
}

async function composeOverview() {
  const files = screenShotFiles()
  if (!files.length) return
  const columns = files.length <= 4 ? 2 : 4
  const gap = 8
  const pad = 8
  const tileWidth = (WIDTH - pad * 2 - gap * (columns - 1)) / columns
  const tileHeight = Math.round((tileWidth * HEIGHT) / WIDTH)
  const rows = Math.ceil(files.length / columns)
  const height = pad * 2 + rows * tileHeight + (rows - 1) * gap
  const html = `<!doctype html><meta charset="utf-8">
<style>
  html, body { margin: 0; height: 100%; background: #f2f2f5; font: 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; color: #6b6b70; }
  .grid { box-sizing: border-box; height: 100%; padding: ${pad}px; display: grid; grid-template-columns: repeat(${columns}, minmax(0, 1fr)); grid-auto-rows: ${tileHeight}px; gap: ${gap}px; }
  figure { position: relative; margin: 0; border-radius: 10px; overflow: hidden; background: #ddd; box-shadow: 0 0 0 0.5px rgba(0,0,0,.12); }
  img { display: block; width: 100%; height: 100%; object-fit: cover; }
  figcaption { position: absolute; left: 10px; bottom: 8px; padding: 3px 8px; border-radius: 20px; background: rgba(0,0,0,.55); color: #fff; font-size: 11px; }
</style>
<div class="grid">
  ${files
    .map(
      (file) =>
        `<figure><img src="${pathToFileURL(file).href}" alt=""><figcaption>${path.basename(file, '.png').replace(/-light$|-dark$/, (m) => (m === '-light' ? ' · light' : ' · dark'))}</figcaption></figure>`,
    )
    .join('\n  ')}
</div>`
  const htmlPath = path.join(os.tmpdir(), 'aside-v4-overview.html')
  fs.writeFileSync(htmlPath, html)
  const win = new BrowserWindow({
    width: WIDTH,
    height: Math.max(HEIGHT, height),
    frame: false,
    show: false,
    useContentSize: true,
    paintWhenInitiallyHidden: true,
    webPreferences: { backgroundThrottling: false },
  })
  await win.loadFile(htmlPath)
  await evaluate(win, `Promise.all([...document.images].map((image) => image.decode())).then(() => true)`)
  await evaluate(win, 'document.fonts.ready.then(() => true)')
  await sleep(300)
  await capture(win, path.join(SHOTS, 'overview.png'))
  win.destroy()
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true })
  const preload = path.join(os.tmpdir(), 'aside-v4-shoot-preload.cjs')
  fs.writeFileSync(preload, PRELOAD_SOURCE)

  let report = { generatedAt: '', size: {}, controls: {}, screens: {} }
  try {
    report = JSON.parse(fs.readFileSync(PERF, 'utf8'))
  } catch {
    // First run.
  }
  report.screens ??= {}
  report.controls ??= {}
  report.warnings = []
  const failures = []

  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    frame: false,
    useContentSize: true,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#f6f6f8',
    webPreferences: {
      backgroundThrottling: false,
      preload,
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  try {
    await loadScreen(win, '2', 'light')
    const screens = await evaluate(win, 'window.__screens')
    const selected = screens.filter(matchesOnly)
    if (!selected.length) {
      throw new Error(`ONLY=${ONLY.join(',')} matched no screen (have ${screens.map((screen) => screen.id).join(',')})`)
    }

    report.generatedAt = new Date().toISOString()
    report.size = { distIndexBytes: fs.statSync(INDEX).size }

    await evaluate(
      win,
      `(() => {
        window.__perf.longTasks.length = 0
        const started = performance.now()
        while (performance.now() - started < 90) {}
        return true
      })()`,
    )
    await sleep(350)
    const controlTasks = await evaluate(win, 'window.__perf.longTasks.map((task) => task.duration)')
    report.controls.longTask = { blockMs: 90, observedMax: controlTasks.length ? Math.max(...controlTasks) : 0 }
    if (report.controls.longTask.observedMax <= 50) failures.push('longtask observer missed a deliberate 90ms block')

    let drawControlDone = false
    const shotKeys = new Set()

    for (const screen of selected) {
      const pages = screen.pages?.length ? screen.pages : [null]
      const actionName =
        screen.motions?.find((motion) => motion.name.includes('tab-slide'))?.name ?? screen.motions?.[0]?.name
      const motionAction = actionName ? `window.__motion[${JSON.stringify(actionName)}]()` : '0'

      for (const page of pages) {
        for (const theme of ['light', 'dark']) {
          const key = `${screen.id}-${suffix(page)}${theme}`
          const loaded = await loadScreen(win, screen.id, theme, page)
          if (loaded.glassFallback) {
            report.warnings.push(`${key}: glass fallback ${loaded.ready}/${loaded.total} ${JSON.stringify(loaded.unready)}`)
            console.log(`${key}: unready ${JSON.stringify(loaded.unready)}`)
          }

          const metrics = await measure(win)
          await freezeCursorOn(win)
          await withTimeout(win.webContents.capturePage(), 20000, 'warm capture')
          await sleep(120)
          const file = path.join(SHOTS, `${screen.id}-${suffix(page)}${theme}.png`)
          await capture(win, file)

          const menu = await runAction(win, motionAction)
          const segmented = await runAction(win, motionAction)
          const scroll = await runAction(win, scrollAction)
          const actions = {
            menuStandIn: summarize(menu.tasks),
            segmented: summarize(segmented.tasks),
            scroll: summarize(scroll.tasks),
          }
          const scrollInfo = typeof scroll.result === 'object' && scroll.result ? scroll.result : null
          const maxLongTask = Math.max(actions.menuStandIn.longest, actions.segmented.longest, actions.scroll.longest)
          const drawCallsDuringActions = await evaluate(win, 'window.__perf.drawCalls')

          if (!drawControlDone && theme === 'light' && screen.motions?.some((motion) => motion.name.includes('tab-slide'))) {
            drawControlDone = true
            if (actionName) {
              report.controls.draw = { callsDuringActions: drawCallsDuringActions }
              if (drawCallsDuringActions === 0) failures.push('draw-call counter saw nothing during the motion action')
            }
          }

          const screenFailures = []
          if (metrics.drawCalls !== 0) screenFailures.push(`idle WebGL draw calls ${metrics.drawCalls}`)
          if (metrics.webglContexts > 2) screenFailures.push(`WebGL contexts ${metrics.webglContexts}`)
          if (metrics.backdropFilters > 1) screenFailures.push(`backdrop-filter elements ${metrics.backdropFilters}`)
          if (maxLongTask > 50) screenFailures.push(`long task ${maxLongTask.toFixed(1)}ms`)
          if (metrics.glassHosts > 14) screenFailures.push(`glass hosts ${metrics.glassHosts}`)

          shotKeys.add(key)
          report.screens[key] = {
            page,
            drawCalls: metrics.drawCalls,
            idleDrawAtMs: metrics.idleDrawAtMs,
            webglContexts: metrics.webglContexts,
            backdropFilters: metrics.backdropFilters,
            glassHosts: metrics.glassHosts,
            glassReady: metrics.glassReady,
            drawCallsDuringActions,
            longTasks: actions,
            scroll: scrollInfo,
            maxLongTaskMs: Number(maxLongTask.toFixed(1)),
            failures: screenFailures,
            pass: screenFailures.length === 0,
          }
          if (screenFailures.length) failures.push(...screenFailures.map((failure) => `${key}: ${failure}`))
          console.log(`${key}: draws=${metrics.drawCalls} contexts=${metrics.webglContexts} backdrop=${metrics.backdropFilters} glass=${metrics.glassHosts} longtask=${maxLongTask.toFixed(1)}ms`)
        }
      }

      if (screen.motions?.length) {
        const page = screen.pages?.[0] ?? null
        await loadScreen(win, screen.id, 'light', page)
        for (const motion of screen.motions) {
          await waitFor(
            win,
            `typeof window.__motion?.[${JSON.stringify(motion.name)}] === 'function'`,
            4000,
            `motion ${motion.name}`,
          )
          await evaluate(win, `window.__motion[${JSON.stringify(motion.name)}]()`)
          await sleep(motion.delayMs ?? 100)
          await capture(win, path.join(SHOTS, `motion-${motion.name}.png`))
          console.log(`motion-${motion.name}.png`)
        }
      }
    }

    await composeOverview()

    // The exit code speaks for this run: a parallel worker's stale red key must not block ONLY=2,3.
    const screensOk = [...shotKeys].every((key) => report.screens[key]?.pass !== false)
    const controlsOk =
      report.controls.longTask.observedMax > 50 &&
      (!report.controls.draw || report.controls.draw.callsDuringActions > 0)
    const preservedFailures = Object.entries(report.screens)
      .filter(([key, entry]) => !shotKeys.has(key) && entry.pass === false)
      .map(([key]) => key)
    report.pass = screensOk && controlsOk
    report.lastRun = {
      only: ONLY,
      screens: [...shotKeys],
      pass: report.pass,
      preservedFailures,
    }
    if (!controlsOk && report.controls.longTask.observedMax <= 50) failures.push('longtask control failed')
    if (report.controls.draw && report.controls.draw.callsDuringActions === 0) failures.push('draw control failed')

    fs.writeFileSync(PERF, `${JSON.stringify(report, null, 2)}\n`)
    console.log(`perf: ${PERF} (merged ${selected.length} screen${selected.length === 1 ? '' : 's'})`)
    if (preservedFailures.length) console.log(`preserved red keys (not shot this run): ${preservedFailures.join(', ')}`)
    console.log(report.pass ? 'PASS' : `FAIL\n${failures.join('\n')}`)
  } finally {
    win.destroy()
  }

  return report.pass
}

app.whenReady().then(async () => {
  app.dock?.hide()
  let ok = false
  try {
    ok = await main()
  } catch (error) {
    console.error(error)
  } finally {
    app.exit(ok ? 0 : 1)
  }
})

app.on('window-all-closed', () => undefined)
