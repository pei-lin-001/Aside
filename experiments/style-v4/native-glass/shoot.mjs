// Shoots every screen in light and dark from a hidden window and measures the six budgets.
// Run: perl -e 'alarm 600; exec @ARGV' ../../../node_modules/.bin/electron shoot.mjs
import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Chromium cannot nest its sandbox inside this environment; keep its profile in /tmp.
// A runtime failure must exit, never leave an error dialog on the user's screen.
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
app.setPath('userData', path.join(os.tmpdir(), 'aside-v4-shoot-profile'))

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const INDEX = path.join(ROOT, 'dist', 'index.html')
const SHOTS = path.join(ROOT, 'shots')
const PERF = path.join(ROOT, 'perf.json')
const WIDTH = 1520
const HEIGHT = 980

const PRELOAD_SOURCE = String.raw`
const perf = { drawCalls: 0, webglContexts: 0, longTasks: [] }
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
  const image = await withTimeout(win.webContents.capturePage(), 15000, `capture ${path.basename(file)}`)
  fs.writeFileSync(file, image.toPNG())
}

async function loadScreen(win, id, theme) {
  await win.loadFile(INDEX, { query: { screen: id, theme, bar: '0' } })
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

async function measure(win) {
  await sleep(1000)
  await evaluate(win, 'window.__perf.drawCalls = 0')
  await sleep(2000)
  return evaluate(
    win,
    `(() => {
      const hosts = [...document.querySelectorAll('[data-glass-host]')]
      const isReady = (host) => host.hasAttribute('data-glass-ready') || !!host.querySelector('canvas')
      const ready = hosts.filter(isReady).length
      let backdrop = 0
      for (const el of document.querySelectorAll('*')) {
        const style = getComputedStyle(el)
        const filter = style.backdropFilter || style.webkitBackdropFilter
        if (filter && filter !== 'none') backdrop += 1
      }
      return {
        drawCalls: window.__perf.drawCalls,
        webglContexts: window.__perf.webglContexts,
        backdropFilters: backdrop,
        glassHosts: hosts.length,
        glassReady: ready,
      }
    })()`,
  )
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
  // Wait for an off → on edge: the painted frame must already be the on half,
  // because a hidden window stops painting once the animation is frozen.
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
      // Rebuild the inline box: the opacity animation promoted it to a layer that keeps its old frame.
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

async function composeOverview(files) {
  const html = `<!doctype html><meta charset="utf-8">
<style>
  html, body { margin: 0; height: 100%; background: #f2f2f5; font: 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; color: #6b6b70; }
  .grid { box-sizing: border-box; height: 100%; padding: 8px; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 8px; }
  figure { position: relative; margin: 0; border-radius: 10px; overflow: hidden; background: #ddd; box-shadow: 0 0 0 0.5px rgba(0,0,0,.12); }
  img { display: block; width: 100%; height: 100%; object-fit: cover; }
  figcaption { position: absolute; left: 10px; bottom: 8px; padding: 3px 8px; border-radius: 20px; background: rgba(0,0,0,.55); color: #fff; font-size: 11px; }
</style>
<div class="grid">
  ${files
    .map(
      (file) => `<figure><img src="${pathToFileURL(file).href}" alt=""><figcaption>${path.basename(file, '.png').replace('-', ' · ')}</figcaption></figure>`,
    )
    .join('\n  ')}
</div>`
  const htmlPath = path.join(os.tmpdir(), 'aside-v4-overview.html')
  fs.writeFileSync(htmlPath, html)
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    frame: false,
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

  const report = { generatedAt: new Date().toISOString(), size: {}, controls: {}, screens: {}, pass: true }
  const failures = []
  const warnings = []
  const files = []
  const light = '2'

  try {
    await win.loadFile(INDEX, { query: { screen: light, theme: 'light', bar: '0' } })
    await waitFor(win, 'Array.isArray(window.__screens) && window.__screens.length > 0', 15000, 'screen registry')
    const screens = await evaluate(win, 'window.__screens')

    const sizeBytes = fs.statSync(INDEX).size
    report.size = { distIndexBytes: sizeBytes }

    // The long-task budget only means something if the observer reports a task we know is there.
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
    if (report.controls.longTask.observedMax <= 50) {
      report.pass = false
      failures.push('longtask observer missed a deliberate 90ms block')
    }

    for (const screen of screens) {
      for (const theme of ['light', 'dark']) {
        const key = `${screen.id}-${theme}`
        const loaded = await loadScreen(win, screen.id, theme)
        if (loaded.glassFallback) {
          warnings.push(`${key}: glass fallback ${loaded.ready}/${loaded.total} ${JSON.stringify(loaded.unready)}`)
          console.log(`${key}: unready ${JSON.stringify(loaded.unready)}`)
        }

        const metrics = await measure(win)
        await freezeCursorOn(win)
        // The first grab after a frozen animation can return the old frame; discard it, then take the still.
        await withTimeout(win.webContents.capturePage(), 15000, 'warm capture')
        await sleep(120)
        const file = path.join(SHOTS, `${key}.png`)
        await capture(win, file)
        files.push(file)

        // Mid-flight frames: the inspector reveal and the segmented lens, both on 02 light.
        if (screen.id === light && theme === 'light') {
          // Close first so the plate enters alone (an exit and an enter at once reads as two plates).
          await evaluate(win, 'window.__motion.closeInspector()')
          await sleep(650)
          await evaluate(win, 'window.__motion.openInspector()')
          await sleep(160)
          await capture(win, path.join(SHOTS, 'motion-inspector.png'))

          await sleep(900)
          await evaluate(win, 'window.__motion.slideTab()')
          await sleep(70)
          await capture(win, path.join(SHOTS, 'motion-lens.png'))
          await sleep(600)
        }

        // The three actions: preset-menu stand-in, segmented switch, one second of scrolling.
        const menu = await runAction(win, 'window.__motion.slideTab()')
        const segmented = await runAction(win, 'window.__motion.slideTab()')
        const scroll = await runAction(win, scrollAction)

        const actions = {
          menuStandIn: summarize(menu.tasks),
          segmented: summarize(segmented.tasks),
          scroll: summarize(scroll.tasks),
        }
        const scrollInfo = typeof scroll.result === 'object' && scroll.result ? scroll.result : null
        const maxLongTask = Math.max(actions.menuStandIn.longest, actions.segmented.longest, actions.scroll.longest)

        const drawCallsDuringActions = await evaluate(win, 'window.__perf.drawCalls')
        if (screen.id === light && theme === 'light') {
          report.controls.draw = { callsDuringActions: drawCallsDuringActions }
          if (drawCallsDuringActions === 0) {
            report.pass = false
            failures.push('draw-call counter saw nothing during the lens motion')
          }
        }

        const screenFailures = []
        if (metrics.drawCalls !== 0) screenFailures.push(`idle WebGL draw calls ${metrics.drawCalls}`)
        if (metrics.webglContexts > 1) screenFailures.push(`WebGL contexts ${metrics.webglContexts}`)
        if (metrics.backdropFilters > 1) screenFailures.push(`backdrop-filter elements ${metrics.backdropFilters}`)
        if (maxLongTask > 50) screenFailures.push(`long task ${maxLongTask.toFixed(1)}ms`)
        if (metrics.glassHosts > 14) screenFailures.push(`glass hosts ${metrics.glassHosts}`)

        report.screens[key] = {
          drawCalls: metrics.drawCalls,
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
        if (screenFailures.length) {
          report.pass = false
          failures.push(...screenFailures.map((failure) => `${key}: ${failure}`))
        }
        console.log(`${key}: draws=${metrics.drawCalls} contexts=${metrics.webglContexts} backdrop=${metrics.backdropFilters} glass=${metrics.glassHosts} longtask=${maxLongTask.toFixed(1)}ms`)
      }
    }

    await composeOverview(files)
    if (warnings.length) report.warnings = warnings
    fs.writeFileSync(PERF, `${JSON.stringify(report, null, 2)}\n`)
    console.log(`perf: ${PERF}`)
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
