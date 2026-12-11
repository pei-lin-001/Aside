/**
 * `./node_modules/.bin/electron experiments/style-v2/shoot.mjs`
 *
 * A throwaway Electron main: one hidden 1440×900 window, no menu, no dialogs.
 * Writes the ten comparison shots into shots/, audits contrast on the page's
 * own tokens, checks the layout geometrically and for elements that leave the
 * canvas, and exits non-zero if anything fails.
 *
 * Nothing touches the reader's profile: userData lives in an OS temp folder
 * that is removed in the finally block. The window is never shown.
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
// The worker sandbox forbids Chromium's own sandbox helpers; without these the
// hidden window dies before the first frame. This sample has no remote content.
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const profile = mkdtempSync(join(tmpdir(), 'aside-style-v2-'))
app.setPath('userData', join(profile, 'data'))

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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
    if (event.level === 'error' || event.level === 3) {
      problems.push(`console.error: ${event.message}`)
    }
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

  for (let i = 0; i < 120; i++) {
    try {
      if (await js('Boolean(window.__styleV2 && window.__styleV2.ready)')) break
    } catch {
      /* page still loading */
    }
    await wait(50)
  }
  if (!(await js('Boolean(window.__styleV2 && window.__styleV2.ready)'))) {
    throw new Error('页面没有就绪')
  }
  await js('document.fonts.ready')
  await wait(300)

  const size = win.getContentSize()
  if (size[0] !== W || size[1] !== H) problems.push(`窗口内容区是 ${size.join('×')}，应为 ${W}×${H}`)

  async function capture(name) {
    await wait(120)
    const shot = await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
      clip: { x: 0, y: 0, width: W, height: H, scale: 1 }
    })
    let image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
    if (image.isEmpty()) problems.push(`${name}: 截图为空`)
    const size = image.getSize()
    if (size.width !== W || size.height !== H) {
      // Retina capture is 2×; the deliverable is exactly 1440×900.
      image = image.resize({ width: W, height: H, quality: 'best' })
    }
    writeFileSync(join(OUT, `${name}.png`), image.toPNG())
    written.push(`${name}.png`)
    return image.getSize()
  }

  async function setState(patch) {
    await js(`(() => {
      document.body.classList.remove('shooting')
      delete document.body.dataset.shot
      const s = window.__styleV2.state
      Object.assign(s, ${JSON.stringify(patch)})
      window.__styleV2.paint()
      window.__styleV2.setSegment(0, true)
      window.scrollTo(0, 0)
    })()`)
    await wait(420)
  }

  async function show(shot) {
    await js(`(() => {
      document.body.classList.add('shooting')
      document.body.dataset.shot = ${JSON.stringify(shot)}
      window.scrollTo(0, 0)
    })()`)
    await wait(220)
  }

  // ── contrast: required pairs only, exactly the brief's thresholds ────────
  const contrast = await js('window.__styleV2.contrastAudit()')
  const failedContrast = contrast.filter((row) => !row.pass)
  console.log('\n对比度')
  for (const row of contrast) {
    console.log(
      `  ${row.dir.toUpperCase()}/${row.theme.padEnd(5)} ${row.pair.padEnd(16)} ${String(row.ratio).padStart(5)}:1  ≥ ${row.required}  ${row.pass ? '✓' : '✗'}`
    )
  }
  for (const row of failedContrast) {
    problems.push(
      `对比度不达标 ${row.dir}/${row.theme} ${row.pair}: ${row.ratio}:1 < ${row.required}:1`
    )
  }
  const csv = [
    'dir,theme,surface,pair,ratio,required,pass',
    ...contrast.map((r) => [r.dir, r.theme, r.surface, r.pair, r.ratio, r.required, r.pass].join(','))
  ].join('\n')
  writeFileSync(join(OUT, 'contrast.csv'), csv)
  written.push('contrast.csv')

  // ── four combinations × conversation / settings ──────────────────────────
  for (const dir of ['a', 'b']) {
    for (const theme of ['light', 'dark']) {
      const tag = `${dir}-${theme}`

      await setState({ dir, theme, view: 'single', rm: false })
      await show('conversation')
      const convOverflow = await js(
        'window.__styleV2.overflowAudit(document.querySelector(\'[data-screen="conversation"]\'))'
      )
      for (const item of convOverflow) problems.push(`${tag}/对话溢出画布: ${item}`)
      await capture(`${tag}-conversation`)

      await show('settings')
      const settingsOverflow = await js(
        'window.__styleV2.overflowAudit(document.querySelector(\'[data-screen="settings"]\'))'
      )
      for (const item of settingsOverflow) problems.push(`${tag}/设置溢出画布: ${item}`)
      await capture(`${tag}-settings`)
    }
  }

  // ── geometry + type on A light ───────────────────────────────────────────
  await setState({ dir: 'a', theme: 'light', view: 'single' })
  await show('conversation')
  const conv = await js('window.__styleV2.geometryAudit()')
  const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol
  const check = (ok, message) => {
    if (!ok) problems.push(message)
  }
  if (conv.main) {
    check(near(conv.main.top, 8), `主卡片上边距 ${conv.main.top}，应为 8`)
    check(near(conv.win.bottom - conv.main.bottom, 8), `主卡片下边距 ${conv.win.bottom - conv.main.bottom}，应为 8`)
    check(near(conv.main.left - conv.sidebar.right, 8), `主卡片与侧栏间距 ${conv.main.left - conv.sidebar.right}，应为 8`)
    check(near(conv.sidebar.width, 248), `侧栏宽 ${conv.sidebar.width}，应为 248`)
    check(near(conv.branch.width, 400), `分支卡片宽 ${conv.branch.width}，应为 400`)
    check(near(conv.branch.left - conv.main.right, 8), `两张卡片间距 ${conv.branch.left - conv.main.right}，应为 8`)
    check(near(conv.win.right - conv.branch.right, 8), `分支卡片右边距 ${conv.win.right - conv.branch.right}，应为 8`)
    check(near(conv.paper.width, 680), `正文列宽 ${conv.paper.width}，应为 680`)
    const left = conv.paper.left - conv.main.left
    const right = conv.main.right - conv.paper.right
    check(near(left, right), `正文列没有居中：左 ${left} / 右 ${right}`)
    const titleCenter = conv.title.left + conv.title.width / 2
    const mainCenter = conv.main.left + conv.main.width / 2
    check(near(titleCenter, mainCenter), `标题没有居中：${titleCenter} vs ${mainCenter}`)
    check(near(conv.composer.width, 680), `输入框宽 ${conv.composer.width}，应为 680`)
    check(near(conv.composer.bottom, conv.main.bottom - 34), '输入框没有贴在统计行上方')
    check(conv.menu.bottom <= conv.preset.top - 4, '预设菜单压住了触发按钮')
    check(conv.menu.bottom <= conv.composer.bottom - conv.composer.height - 4, '预设菜单压住了输入框')
    check(conv.menu.bottom < conv.win.height, '预设菜单超出画布')
    check(conv.menu.width === 240, `预设菜单宽 ${conv.menu.width}，应为 240`)
    check(conv.menu.top > conv.main.top + 48, '预设菜单伸进了页头')
    check(conv.radii.main === '12px', `主卡片圆角 ${conv.radii.main}，应为 12px`)
    check(conv.radii.branch === '12px', `分支卡片圆角 ${conv.radii.branch}，应为 12px`)
    check(conv.radii.composer === '16px', `输入框圆角 ${conv.radii.composer}，应为 16px`)
    const t = conv.type
    check(t.title === '13px', `页头标题字号 ${t.title}`)
    check(t.body === '15px', `正文字号 ${t.body}`)
    check(t.heading === '17px', `回答小标题字号 ${t.heading}`)
    check(t.row === '13px', `侧栏行字号 ${t.row}`)
    check(t.quote === '13px', `引文字号 ${t.quote}`)
    check(t.code === '13px', `代码字号 ${t.code}`)
    check(t.stats === '11px', `统计行字号 ${t.stats}`)
  } else {
    problems.push('没有量到主卡片几何')
  }

  await show('settings')
  const set = await js('window.__styleV2.geometryAudit()')
  if (set.dialog) {
    check(near(set.dialog.width, 720), `设置对话框宽 ${set.dialog.width}，应为 720`)
    check(near(set.dialog.height, 520), `设置对话框高 ${set.dialog.height}，应为 520`)
    check(near(set.dialog.left, 360), `设置对话框左边 ${set.dialog.left}，应为 360`)
    check(near(set.dialog.top, 190), `设置对话框上边 ${set.dialog.top}，应为 190`)
    check(set.radii.dialog === '12px', `设置对话框圆角 ${set.radii.dialog}，应为 12px`)
    check(near(set.dialogNav.width, 180), `设置导航列宽 ${set.dialogNav.width}，应为 180`)
    check(near(set.seg.width, 240), `分段控件宽 ${set.seg.width}，应为 240`)
    check(set.rows.length === 4 && set.rows.every((h) => h === 44), `设置行高 ${set.rows.join(', ')}，应为 44`)
    check(set.type.dialog === '22px', `设置标题字号 ${set.type.dialog}`)
  } else {
    problems.push('没有量到设置对话框几何')
  }

  // ── branch card mid-animation ────────────────────────────────────────────
  await setState({ dir: 'a', theme: 'light', view: 'single' })
  await show('conversation')
  await js("document.body.classList.add('toast-hidden')")
  const animated = await js('window.__styleV2.shotBranchMid()')
  if (!animated) problems.push('分支出现动效没有产生可冻结的动画')
  await capture('branch-mid')
  await js("document.body.classList.remove('toast-hidden')")
  await js('window.__styleV2.finishBranchMid()')
  await wait(300)

  // ── 2×2 comparison ───────────────────────────────────────────────────────
  await setState({ dir: 'a', theme: 'light', view: 'compare' })
  await show('compare')
  await wait(500)
  const cells = await js('document.querySelectorAll(".compare-cell").length')
  if (cells !== 4) problems.push(`并排图只有 ${cells} 格，应为 4`)
  const cellSizes = await js(`[...document.querySelectorAll('.compare-cell')].map((el) => {
    const r = el.getBoundingClientRect()
    return [Math.round(r.width), Math.round(r.height)]
  })`)
  if (cellSizes.some(([w, h]) => w !== 720 || h !== 450)) {
    problems.push(`并排格子尺寸 ${JSON.stringify(cellSizes)}，应为 720×450`)
  }
  await capture('compare')

  win.webContents.debugger.detach()

  console.log(`\n截图 ${written.filter((f) => f.endsWith('.png')).length} 张 · ${OUT}`)
  for (const name of written) console.log(' -', name)

  if (problems.length) {
    console.error(`\n失败 ${problems.length} 项：`)
    for (const problem of problems) console.error(' -', problem)
  } else {
    console.log('\n通过：对比度、溢出、几何、排版和动效帧全部达标')
  }
  win.destroy()
  return problems.length ? 1 : 0
}

// Hard stop: a hanging hidden window must never outlive the task.
const guard = setTimeout(() => {
  console.error('[shoot] 超时退出')
  app.exit(3)
}, 105000)

main()
  .then((code) => {
    clearTimeout(guard)
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch { /* temp dir */ }
    app.exit(code)
  })
  .catch((error) => {
    clearTimeout(guard)
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch { /* temp dir */ }
    console.error('[shoot]', error)
    app.exit(1)
  })
