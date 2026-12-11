/**
 * `./node_modules/.bin/electron experiments/style-v3/native/shoot.mjs`
 *
 * One hidden 1440×900 window. Writes every screen, six settings pages, the
 * purple-accent pass and six frozen mid-animation frames into shots/, then
 * composes overview.png. Never shows a window, never touches the real profile.
 */

import { app, BrowserWindow, dialog, nativeImage } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE = join(HERE, 'index.html')
const OUT = join(HERE, 'shots')
const W = 1440
const H = 900

const problems = []
const written = []
let captureCount = 0

dialog.showErrorBox = (title, content) => console.error('[dialog]', title, content)
process.on('uncaughtException', (error) => {
  console.error('[shoot] uncaughtException', error)
  app.exit(1)
})
process.on('unhandledRejection', (error) => {
  console.error('[shoot] unhandledRejection', error)
  app.exit(1)
})

app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const profile = mkdtempSync(join(tmpdir(), 'aside-native-'))
app.setPath('userData', join(profile, 'data'))

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const SCREENS = [
  ['empty', '01-empty'],
  ['conversation', '02-conversation'],
  ['branch', '03-branch'],
  ['streaming', '04-streaming'],
  ['menu-preset', '05a-preset-menu'],
  ['menu-context', '05b-context-menu'],
  ['file', '06-file'],
  ['pdf', '07-paper'],
  ['notes', '08-notes'],
  ['search', '10-search'],
  ['controls', '11-controls']
]
const PAGES = [
  ['模型预设', 'presets'],
  ['供应商', 'providers'],
  ['指令', 'instructions'],
  ['阅读', 'reading'],
  ['用量', 'usage'],
  ['数据', 'data']
]
const MOTIONS = [
  ['branch', 'motion-branch-mid'],
  ['preset', 'motion-preset-mid'],
  ['settings-page', 'motion-settings-page-mid'],
  ['streaming', 'motion-streaming-mid'],
  ['selection', 'motion-selection-mid'],
  ['palette', 'motion-palette-mid']
]

async function main() {
  if (!existsSync(PAGE)) throw new Error(`没有找到 ${PAGE}`)
  mkdirSync(OUT, { recursive: true })

  await app.whenReady()
  const win = new BrowserWindow({
    width: W,
    height: H,
    useContentSize: true,
    frame: false,
    show: false,
    paintWhenInitiallyHidden: true,
    webPreferences: { sandbox: false, contextIsolation: true, backgroundThrottling: false }
  })
  win.setMenu(null)

  win.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) problems.push(`console.error: ${event.message}`)
  })
  win.webContents.on('did-fail-load', (_e, code, description) => problems.push(`加载失败 ${code}: ${description}`))
  win.webContents.on('render-process-gone', (_e, details) => problems.push(`渲染进程退出: ${details.reason}`))

  await win.loadFile(PAGE, { search: 'bar=0' })
  win.webContents.debugger.attach('1.3')
  const js = (code) => win.webContents.executeJavaScript(code, true)

  for (let i = 0; i < 120; i++) {
    if (await js('Boolean(window.__native && window.__native.ready)')) break
    await wait(50)
  }
  if (!(await js('Boolean(window.__native && window.__native.ready)'))) throw new Error('页面没有就绪')
  await js('document.fonts.ready')
  await js("document.body.classList.add('shooting')")

  const size = win.getContentSize()
  if (size[0] !== W || size[1] !== H) problems.push(`窗口内容区是 ${size.join('×')}，应为 ${W}×${H}`)

  async function capture(name, opts = {}) {
    await wait(opts.settle ?? 160)
    const shot = await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: Boolean(opts.beyond),
      clip: { x: 0, y: 0, width: W, height: opts.height ?? H, scale: 1 }
    })
    let image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
    if (image.isEmpty()) problems.push(`${name}: 截图为空`)
    const px = image.getSize()
    if (px.width !== W || px.height !== (opts.height ?? H)) {
      image = image.resize({ width: W, height: opts.height ?? H, quality: 'best' })
    }
    writeFileSync(join(OUT, `${name}.png`), image.toPNG())
    written.push(`${name}.png`)
    captureCount++
  }

  async function setState(screen, theme, extra = '') {
    await js(`(() => {
      const n = window.__native
      n.clearMotion()
      n.state.accent = '${extra === 'purple' ? 'purple' : 'blue'}'
      n.state.theme = '${theme}'
      n.state.screen = '${screen}'
      n.render()
      window.scrollTo(0, 0)
    })()`)
    await wait(380)
  }

  // ── contrast, both themes ────────────────────────────────────────────
  console.log('\n对比度')
  for (const theme of ['light', 'dark']) {
    await setState('conversation', theme)
    const rows = await js('window.__native.contrastAudit()')
    for (const row of rows) {
      console.log(
        `  ${row.theme.padEnd(5)} ${row.surface.padEnd(4)} ${row.pair.padEnd(4)} ${String(row.ratio).padStart(6)}:1  ≥ ${row.required}  ${row.pass ? '✓' : '✗'}`
      )
      if (!row.pass) problems.push(`对比度不达标 ${row.theme}/${row.surface} ${row.pair}: ${row.ratio}:1 < ${row.required}:1`)
    }
  }

  // ── all screens, both themes ─────────────────────────────────────────
  for (const theme of ['light', 'dark']) {
    for (const [screen, name] of SCREENS) {
      await setState(screen, theme)
      const overflow = await js('window.__native.overflowAudit()')
      const ellipsis = await js('window.__native.ellipsisAudit()')
      for (const item of overflow) problems.push(`${name}-${theme} 溢出: ${item}`)
      for (const item of ellipsis) problems.push(`${name}-${theme} 省略号: ${item}`)
      await capture(`${name}-${theme}`)
    }
    for (const [page, slug] of PAGES) {
      await js(`window.__native.setPage('${page}')`)
      await wait(360)
      const overflow = await js('window.__native.overflowAudit()')
      const ellipsis = await js('window.__native.ellipsisAudit()')
      for (const item of overflow) problems.push(`settings-${slug}-${theme} 溢出: ${item}`)
      for (const item of ellipsis) problems.push(`settings-${slug}-${theme} 省略号: ${item}`)
      await capture(`09-settings-${slug}-${theme}`)
    }
  }

  // ── purple accent, main conversation ─────────────────────────────────
  await setState('conversation', 'light', 'purple')
  await capture('12-conversation-purple-light')
  await setState('conversation', 'dark', 'purple')
  await capture('12-conversation-purple-dark')

  // ── geometry, light ──────────────────────────────────────────────────
  await setState('conversation', 'light')
  const geo = await js('window.__native.geometryAudit()')
  const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol
  const check = (ok, message) => {
    if (!ok) problems.push(message)
  }
  if (geo.sidebar && geo.toolbar && geo.row) {
    check(near(geo.sidebar.left, 8), `侧栏左边距 ${geo.sidebar.left}，应为 8`)
    check(near(geo.sidebar.width, 232), `侧栏宽 ${geo.sidebar.width}，应为 232`)
    check(near(geo.row.height, 28), `侧栏行高 ${geo.row.height}，应为 28`)
    check(near(geo.toolbar.height, 52), `工具栏高 ${geo.toolbar.height}，应为 52`)
    check(near(geo.content.left - (geo.sidebar.left + geo.sidebar.width), 8), '侧栏与内容间距应为 8')
    check(geo.selectedRow === 'rgb(0, 122, 255)', `侧栏选中行底色 ${geo.selectedRow}，应为系统蓝实心`)
  } else {
    problems.push('没有量到侧栏/工具栏几何')
  }
  if (geo.type) {
    check(geo.type.title === '15px', `工具栏标题字号 ${geo.type.title}`)
    check(geo.type.body === '14px', `正文字号 ${geo.type.body}`)
    check(geo.type.heading === '15px', `小标题字号 ${geo.type.heading}`)
    check(geo.type.row === '13px', `侧栏行字号 ${geo.type.row}`)
    check(geo.type.stats === '11px', `统计行字号 ${geo.type.stats}`)
    check(geo.type.code === '12px', `代码字号 ${geo.type.code}`)
  } else {
    problems.push('没有量到排版')
  }

  await js(`window.__native.setPage('模型预设')`)
  await wait(360)
  const setGeo = await js('window.__native.geometryAudit()')
  if (setGeo.sheet) {
    check(near(setGeo.sheet.width, 1120), `设置面板宽 ${setGeo.sheet.width}，应为 1120`)
    check(near(setGeo.setSide.width, 236), `设置侧栏宽 ${setGeo.setSide.width}，应为 236`)
    check(setGeo.group && setGeo.group.radius === '10px', `分组框圆角 ${setGeo.group?.radius}，应为 10px`)
  } else {
    problems.push('没有量到设置面板几何')
  }
  if (setGeo.primary) check(near(parseFloat(setGeo.primary), 28), `常规控件高 ${setGeo.primary}，应为 28`)

  // ── reduced motion: mid frame must be a plain fade ───────────────────
  await setState('conversation', 'light')
  await js("window.__native.state.rm = true; window.__native.render()")
  await js("window.__native.playMotion('branch', 0.45)")
  await wait(150)
  const rmAudit = await js('window.__native.motionAudit()')
  if (!rmAudit.inspector || rmAudit.inspector.animation !== 'fadeIn') {
    problems.push(`减少动态效果下检查器动画是 ${rmAudit.inspector?.animation}，应为 fadeIn`)
  } else if (rmAudit.inspector.transform !== 'none' && rmAudit.inspector.transform !== 'matrix(1, 0, 0, 1, 0, 0)') {
    problems.push(`减少动态效果下仍有位移 ${rmAudit.inspector.transform}`)
  }
  await capture('motion-branch-mid-reduced')
  await js("window.__native.state.rm = false; window.__native.render(); window.__native.clearMotion()")

  // ── six mid-animation frames, light ──────────────────────────────────
  const midExpect = {
    branch: 'inspector',
    preset: 'popover',
    'settings-page': 'sheetContent',
    streaming: 'send',
    selection: 'selection',
    palette: 'palette'
  }
  for (const [motion, name] of MOTIONS) {
    await setState(motion === 'settings-page' ? 'settings' : 'conversation', 'light')
    if (motion === 'settings-page') await js("window.__native.setPage('供应商')")
    await js(`window.__native.playMotion('${motion}', 0.24)`)
    await wait(160)
    const audit = await js('window.__native.motionAudit()')
    const el = audit[midExpect[motion]]
    if (!el) {
      problems.push(`${name}: 没有量到动画元素`)
    } else {
      const mid = isMid(el, motion)
      if (!mid.ok) problems.push(`${name}: ${mid.why}`)
      console.log(`  动效 ${motion.padEnd(13)} ${el.animation.padEnd(12)} opacity ${el.opacity.toFixed(2)}  ${mid.ok ? '✓' : '✗'}`)
    }
    await capture(name)
    await js('window.__native.clearMotion()')
  }

  // ── overview: 4-column contact sheet ─────────────────────────────────
  const list = written.filter((f) => f.endsWith('.png'))
  const cells = list
    .map((file) => `<figure><img src="${file}" alt=""><figcaption>${file.replace(/\.png$/, '')}</figcaption></figure>`)
    .join('')
  const rows = Math.ceil(list.length / 4)
  const sheetHeight = 92 + rows * 240
  const overviewPath = join(OUT, 'overview.html')
  writeFileSync(
    overviewPath,
    `<!doctype html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box}body{margin:0;background:#101114;color:#e6e6eb;font:12px -apple-system,'PingFang SC',sans-serif;padding:28px 32px 32px}
      h1{font-size:20px;font-weight:600;margin:0 0 4px;letter-spacing:-.01em}
      p{margin:0 0 20px;color:#8b8b93;font-size:11px}
      .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:18px 16px}
      figure{margin:0;background:#1a1b1f;border-radius:10px;overflow:hidden;border:1px solid #26272c}
      img{display:block;width:100%;aspect-ratio:1440/900;object-fit:cover}
      figcaption{padding:6px 8px;color:#a9a9b2;font-size:10px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    </style></head><body><h1>旁问 · 乙 原生</h1><p>${list.length} 张 · 1440 × 900 · light / dark · SF Pro + 苹方 · macOS 26 系统配色</p><div class="grid">${cells}</div></body></html>`
  )
  win.setContentSize(W, sheetHeight)
  await win.loadFile(overviewPath)
  await wait(700)
  for (let i = 0; i < 60; i++) {
    const done = await win.webContents.executeJavaScript(
      `Array.from(document.images).every((img) => img.complete)`,
      true
    )
    if (done) break
    await wait(100)
  }
  await wait(250)
  const pageHeight = await win.webContents.executeJavaScript('document.documentElement.scrollHeight', true)
  const shot = await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: W, height: pageHeight, scale: 1 }
  })
  let image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
  const px = image.getSize()
  if (px.width !== W) image = image.resize({ width: W, quality: 'best' })
  writeFileSync(join(OUT, 'overview.png'), image.toPNG())
  written.push('overview.png')

  win.webContents.debugger.detach()
  console.log(`\n截图 ${captureCount + 1} 张 · ${OUT}`)
  if (problems.length) {
    console.error(`\n失败 ${problems.length} 项：`)
    for (const problem of [...new Set(problems)]) console.error(' -', problem)
  } else {
    console.log('\n通过：对比度、溢出、省略号、几何、减少动态效果与六个中段帧')
  }
  win.destroy()
  return problems.length ? 1 : 0
}

/** A frozen mid frame has to sit strictly between the two ends. */
function isMid(el, motion) {
  const m = el.transform.match(/matrix\(([^)]+)\)/)
  const parts = m ? m[1].split(',').map(Number) : []
  const opacity = el.opacity
  if (!(opacity > 0.2 && opacity < 0.92)) return { ok: false, why: `中段帧不透明度 ${opacity} 不在 0.2–0.92` }
  if (motion === 'branch') {
    const tx = parts[4]
    if (!(tx > 30 && tx < 240)) return { ok: false, why: `检查器位移 ${tx} 不在 30–240` }
  }
  if (motion === 'preset' || motion === 'selection' || motion === 'palette') {
    const scale = parts[0]
    if (!(scale > 0.9 && scale < 0.99)) return { ok: false, why: `缩放 ${scale} 不在 0.9–0.985` }
  }
  if (motion === 'settings-page') {
    const ty = parts[5]
    if (!(ty > -5.5 && ty < -0.5)) return { ok: false, why: `设置分页位移 ${ty} 不在 −5.5…−0.5` }
  }
  if (motion === 'streaming' && !(opacity < 0.92)) return { ok: false, why: '发送→停止没有交叉淡化' }
  return { ok: true, why: '' }
}

const guard = setTimeout(() => {
  console.error('[shoot] 超时退出')
  app.exit(3)
}, 112000)

main()
  .then((code) => {
    clearTimeout(guard)
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 })
    } catch {
      /* temp dir */
    }
    app.exit(code)
  })
  .catch((error) => {
    clearTimeout(guard)
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 })
    } catch {
      /* temp dir */
    }
    console.error('[shoot]', error)
    app.exit(1)
  })
