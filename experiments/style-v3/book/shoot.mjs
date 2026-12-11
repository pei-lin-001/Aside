/**
 * `./node_modules/.bin/electron experiments/style-v3/book/shoot.mjs`
 *
 * One hidden 1440×900 window. No menu, no dialogs, no visible window. Writes
 * the shields for 甲 · 书页 into shots/, then checks contrast, overflow,
 * clipping and the middle of each animation geometrically.
 */

import { app, BrowserWindow, dialog, nativeImage } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE = join(HERE, 'index.html')
const OUT = join(HERE, 'shots')
const W = 1440
const H = 900

const problems = []
const written = []
const log = (...args) => console.log(...args)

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

const profile = mkdtempSync(join(tmpdir(), 'aside-book-'))
app.setPath('userData', join(profile, 'data'))

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const SCREENS = [
  ['empty', '01-empty', '01 空白启动'],
  ['conversation', '02-conversation', '02 主对话'],
  ['branch', '03-branch', '03 分支展开'],
  ['generating', '04-generating', '04 生成中'],
  ['preset-menu', '05a-preset-menu', '05a 预设菜单'],
  ['context-menu', '05b-context-menu', '05b 右键菜单'],
  ['file', '06-file', '06 项目文件'],
  ['pdf', '07-pdf', '07 PDF 论文'],
  ['notes', '08-notes', '08 笔记'],
  ['command', '10-command', '10 搜索'],
  ['controls', '11-controls', '11 控件一览']
]
const SETTINGS_PAGES = [
  ['presets', '09-settings-presets', '模型预设'],
  ['providers', '09-settings-providers', '供应商'],
  ['instruction', '09-settings-instruction', '指令'],
  ['reading', '09-settings-reading', '阅读'],
  ['usage', '09-settings-usage', '用量'],
  ['data', '09-settings-data', '数据']
]
const ANIMS = [
  ['annotation', '打开批注'],
  ['preset', '打开预设菜单'],
  ['settings-page', '切换设置分页'],
  ['send', '发送到生成中'],
  ['selection', '出现选区工具条'],
  ['palette', '打开命令面板']
]
const OVERVIEW = [
  ['01-empty', '01 空白启动'],
  ['02-conversation', '02 主对话'],
  ['03-branch', '03 分支展开'],
  ['04-generating', '04 生成中'],
  ['05a-preset-menu', '05 预设菜单'],
  ['06-file', '06 项目文件'],
  ['07-pdf', '07 PDF 论文'],
  ['08-notes', '08 笔记'],
  ['09-settings-usage', '09 设置 · 用量'],
  ['10-command', '10 搜索']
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
    webPreferences: {
      sandbox: false,
      contextIsolation: true,
      backgroundThrottling: false
    }
  })
  win.setMenu(null)
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) problems.push(`console.error: ${event.message}`)
  })
  win.webContents.on('did-fail-load', (_event, code, description) => {
    problems.push(`加载失败 ${code}: ${description}`)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    problems.push(`渲染进程退出: ${details.reason}`)
  })

  await win.loadFile(PAGE)
  win.webContents.debugger.attach('1.3')
  const js = (code) => win.webContents.executeJavaScript(code, true)

  for (let i = 0; i < 160; i++) {
    try {
      if (await js('Boolean(window.__book && window.__book.ready)')) break
    } catch {
      /* page still loading */
    }
    await wait(50)
  }
  if (!(await js('Boolean(window.__book && window.__book.ready)'))) {
    const error = await js('window.__book && window.__book.error')
    throw new Error(`页面没有就绪${error ? `: ${error}` : ''}`)
  }
  await js('document.fonts.ready')
  await wait(500)

  const size = win.getContentSize()
  if (size[0] !== W || size[1] !== H) problems.push(`窗口内容区是 ${size.join('×')}，应为 ${W}×${H}`)
  await js('window.__book.setShooting(true)')

  async function capture(name) {
    // Paused Web Animations are composited on the next frame; a hidden window
    // does not always produce one by itself, so ask for the surface explicitly.
    try { win.webContents.invalidate() } catch { /* surface gone */ }
    await wait(180)
    const shot = await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
      clip: { x: 0, y: 0, width: W, height: H, scale: 1 }
    })
    let image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
    if (image.isEmpty()) problems.push(`${name}: 截图为空`)
    const imgSize = image.getSize()
    if (imgSize.width !== W || imgSize.height !== H) {
      image = image.resize({ width: W, height: H, quality: 'best' })
    }
    writeFileSync(join(OUT, `${name}.png`), image.toPNG())
    written.push(`${name}.png`)
  }

  async function show(screen, theme, page) {
    await js(`window.__book.theme(${JSON.stringify(theme)})`)
    await js(`window.__book.show(${JSON.stringify(screen)})`)
    if (screen === 'settings' && page) await js(`window.__book.page(${JSON.stringify(page)})`)
    await wait(260)
  }

  // ── every static screen, both themes, with layout audits ────────────────
  for (const theme of ['light', 'dark']) {
    for (const [screen, name] of SCREENS) {
      await show(screen, theme)
      const pageOverflow = await js('document.documentElement.scrollWidth')
      if (pageOverflow > W) problems.push(`${theme}/${name}: 页面横向溢出 ${pageOverflow}`)
      const issues = await js('window.__book.overflowAudit()')
      for (const issue of issues) problems.push(`${theme}/${name}: ${issue}`)
      await capture(`${name}-${theme}`)
    }
    for (const [page, name] of SETTINGS_PAGES) {
      await show('settings', theme, page)
      const issues = await js('window.__book.overflowAudit()')
      for (const issue of issues) problems.push(`${theme}/${name}: ${issue}`)
      await capture(`${name}-${theme}`)
    }
  }

  // ── contrast: the three inks on paper and desk, both themes ─────────────
  log('\n对比度')
  const contrastRows = []
  for (const theme of ['light', 'dark']) {
    await show('conversation', theme)
    const rows = await js('window.__book.contrastAudit()')
    for (const row of rows) {
      contrastRows.push({ theme, ...row })
      log(`  ${theme.padEnd(5)} ${row.pair.padEnd(10)} ${String(row.ratio).padStart(5)}:1  ≥ ${row.required}  ${row.pass ? '✓' : '✗'}`)
      if (!row.pass) problems.push(`对比度不达标 ${theme} ${row.pair}: ${row.ratio}:1 < ${row.required}:1`)
    }
  }
  writeFileSync(join(OUT, 'contrast.csv'), [
    'theme,pair,ratio,required,pass',
    ...contrastRows.map((r) => [r.theme, r.pair, r.ratio, r.required, r.pass].join(','))
  ].join('\n'))
  written.push('contrast.csv')

  // ── animation middle frames ─────────────────────────────────────────────
  await js('window.__book.theme("light")')
  for (const [name, label] of ANIMS) {
    const result = await js(`window.__book.mid(${JSON.stringify(name)})`)
    await wait(160)
    await capture(`anim-${name}`)
    const checks = result?.checks || []
    if (!checks.length) problems.push(`动效 ${label}: 没有拿到中段检查`)
    for (const check of checks) {
      const ok = typeof check.value === 'number'
        ? check.value > check.min && check.value < check.max
        : check.ok
      log(`  动效 ${label} · ${check.label}: ${typeof check.value === 'number' ? check.value.toFixed(3) : check.value} ${ok ? '✓' : '✗'}`)
      if (!ok) problems.push(`动效 ${label} 中段不在中间状态：${check.label} = ${check.value}`)
    }
    await js('window.__book.finish()')
    await wait(220)
  }

  // ── reduced motion: fades, no displacement ──────────────────────────────
  await js('window.__book.rm(true)')
  const rmResult = await js('window.__book.mid("annotation")')
  await js('window.__book.finish()')
  for (const check of rmResult.checks || []) {
    if (!check.ok) problems.push(`减少动态效果：${check.label} = ${check.value}`)
  }
  await js('window.__book.rm(false)')

  // ── the overview sheet ──────────────────────────────────────────────────
  const cells = OVERVIEW.map(([file, label]) => {
    const src = pathToFileURL(join(OUT, `${file}-light.png`)).href
    return `<figure><img src="${src}" alt=""><figcaption>${label}</figcaption></figure>`
  }).join('')
  const overviewHtml = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}
    html,body{margin:0;width:1440px;height:560px;overflow:hidden;background:#e7e8e4;
      font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#15181d;
      -webkit-font-smoothing:antialiased}
    .head{height:74px;display:flex;align-items:baseline;justify-content:space-between;padding:26px 28px 0}
    .head b{font-family:"Noto Serif SC",serif;font-size:19px;font-weight:600;letter-spacing:.03em}
    .head span{font-size:10px;letter-spacing:.16em;color:#7a8087}
    .grid{display:grid;grid-template-columns:repeat(5,268px);grid-auto-rows:193px;gap:14px 16px;padding:18px 28px 0}
    figure{margin:0}
    img{display:block;width:268px;height:167.5px;object-fit:cover;border-radius:2px;
      box-shadow:0 1px 1px rgba(30,35,43,.08),0 10px 24px -12px rgba(30,35,43,.35)}
    figcaption{margin-top:7px;font-size:9.5px;letter-spacing:.08em;color:#464c55}
    .foot{position:absolute;left:28px;right:28px;bottom:18px;display:flex;justify-content:space-between;
      font-size:9px;letter-spacing:.08em;color:#7a8087;border-top:1px solid rgba(21,24,29,.09);padding-top:9px}
  </style></head><body>
    <div class="head"><b>旁问 · 书页</b><span>甲 / 10 SCREENS / 1440 × 900</span></div>
    <div class="grid">${cells}</div>
    <div class="foot"><span>纸 · 墨 · 群青</span><span>侧栏目录 / 衬线正文 / 页边批注</span></div>
  </body></html>`
  const overviewPath = join(tmpdir(), 'aside-book-overview.html')
  writeFileSync(overviewPath, overviewHtml)
  win.setContentSize(1440, 560)
  await win.loadFile(overviewPath)
  await js('Promise.all([...document.images].map((img) => img.decode()))').catch(() => {})
  await wait(400)
  const overview = await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: false,
    clip: { x: 0, y: 0, width: 1440, height: 560, scale: 1 }
  })
  let overviewImage = nativeImage.createFromBuffer(Buffer.from(overview.data, 'base64'))
  if (overviewImage.getSize().width !== 1440) {
    overviewImage = overviewImage.resize({ width: 1440, height: 560, quality: 'best' })
  }
  writeFileSync(join(OUT, 'overview.png'), overviewImage.toPNG())
  written.push('overview.png')

  win.webContents.debugger.detach()

  log(`\n截图 ${written.filter((f) => f.endsWith('.png')).length} 张 · ${OUT}`)
  for (const name of written) log(' -', name)

  if (problems.length) {
    console.error(`\n失败 ${problems.length} 项：`)
    for (const problem of problems) console.error(' -', problem)
  } else {
    log('\n通过：对比度、溢出、截断、动效中段全部达标')
  }
  win.destroy()
  return problems.length ? 1 : 0
}

const guard = setTimeout(() => {
  console.error('[shoot] 超时退出')
  app.exit(3)
}, 115000)

main()
  .then((code) => {
    clearTimeout(guard)
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch { /* temp */ }
    try { rmSync(join(tmpdir(), 'aside-book-overview.html'), { force: true }) } catch { /* temp */ }
    app.exit(code)
  })
  .catch((error) => {
    clearTimeout(guard)
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch { /* temp */ }
    console.error('[shoot]', error)
    app.exit(1)
  })
