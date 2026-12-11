/**
 * `./node_modules/.bin/electron experiments/style-v3/bench/shoot.mjs`
 *
 * Hidden 1440×900 window, one screenshot per state, plus contrast, overflow,
 * truncation and mid-animation audits. Nothing is ever shown on screen and the
 * profile lives in a temp folder removed on exit.
 */

import { app, BrowserWindow, dialog, nativeImage } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const contrastRows = []
const audits = {}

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

const profile = mkdtempSync(join(tmpdir(), 'aside-workbench-'))
app.setPath('userData', join(profile, 'data'))

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const CORE = [
  ['start', '01 空白启动'],
  ['main', '02 主对话'],
  ['branch', '03 分支展开'],
  ['generating', '04 生成中'],
  ['menu-preset', '05a 预设菜单'],
  ['menu-side', '05b 右键菜单'],
  ['file', '06 项目文件'],
  ['pdf', '07 PDF 论文'],
  ['notes', '08 笔记'],
  ['palette', '10 命令面板'],
  ['controls', '11 控件一览']
]
const SETTINGS = [
  ['presets', '模型预设'],
  ['providers', '供应商'],
  ['instruction', '指令'],
  ['reading', '阅读'],
  ['usage', '用量'],
  ['data', '数据'],
  ['keys', '快捷键']
]
const ANIMS = ['branch', 'preset', 'page', 'send', 'selection', 'palette']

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

  const js = (code) => win.webContents.executeJavaScript(code, true)
  let attached = false

  async function load({ screen, theme, page = 'presets', rm = false }) {
    const query = { screen, theme, shooting: '1' }
    if (rm) query.rm = '1'
    if (screen === 'settings') query.page = page
    await win.loadFile(PAGE, { query })
    for (let i = 0; i < 160; i++) {
      try {
        if (await js('Boolean(window.__bench && window.__bench.ready)')) break
      } catch {
        /* still loading */
      }
      await wait(40)
    }
    if (!(await js('Boolean(window.__bench && window.__bench.ready)'))) throw new Error(`页面没有就绪 ${screen}/${theme}`)
    await js('document.fonts.ready.then(() => true)')
    await wait(220)
    if (!attached) {
      win.webContents.debugger.attach('1.3')
      attached = true
    }
  }

  async function capture(name) {
    await js("document.body.classList.add('shooting')")
    await wait(80)
    const shot = await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
      clip: { x: 0, y: 0, width: W, height: H, scale: 1 }
    })
    let image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
    if (image.isEmpty()) problems.push(`${name}: 截图为空`)
    const size = image.getSize()
    if (size.width !== W || size.height !== H) image = image.resize({ width: W, height: H, quality: 'best' })
    writeFileSync(join(OUT, `${name}.png`), image.toPNG())
    written.push(`${name}.png`)
  }

  async function auditScreen(name) {
    const overflow = await js('window.__bench.overflowAudit()')
    for (const item of overflow) problems.push(`${name}: ${item}`)
    const trunc = await js('window.__bench.truncationAudit()')
    for (const item of trunc) problems.push(`${name}: ${item}`)
    audits[name] = { overflow, trunc }
  }

  await load({ screen: 'main', theme: 'dark' })
  const size = win.getContentSize()
  if (size[0] !== W || size[1] !== H) problems.push(`窗口内容区是 ${size.join('×')}，应为 ${W}×${H}`)

  // contrast is a token audit: the same pairs on every page
  for (const theme of ['dark', 'light']) {
    await load({ screen: 'main', theme })
    const rows = await js('window.__bench.contrastAudit()')
    contrastRows.push(...rows)
  }
  for (const row of contrastRows) {
    if (!row.pass) problems.push(`对比度 ${row.theme}/${row.role} on ${row.surface}: ${row.value}:1 < ${row.required}:1`)
  }

  // ten screens + controls, both themes
  for (const theme of ['dark', 'light']) {
    for (const [screen, label] of CORE) {
      await load({ screen, theme })
      const name = `${screen}-${theme}`
      await auditScreen(name)
      await capture(name)
      console.log(`${label} · ${theme}`)
    }
  }

  // settings: six pages + keyboard page, both themes
  for (const theme of ['dark', 'light']) {
    for (const [page, label] of SETTINGS) {
      await load({ screen: 'settings', theme, page })
      const name = `settings-${page}-${theme}`
      await auditScreen(name)
      await capture(name)
      console.log(`设置 · ${label} · ${theme}`)
    }
  }

  // one frozen middle frame per animation
  for (const anim of ANIMS) {
    const screen = { branch: 'branch', preset: 'menu-preset', page: 'settings', send: 'generating', selection: 'main', palette: 'palette' }[anim]
    await load({ screen, theme: 'dark', page: 'presets' })
    const audit = await js(`window.__bench.startMid(${JSON.stringify(anim)})`)
    await wait(60)
    await capture(`anim-${anim}-mid`)
    audits[`anim-${anim}`] = audit
    const frames = audit?.frames || []
    if (!frames.length) {
      problems.push(`动效 ${anim}: 没有可冻结的动画`)
    } else {
      const opacityFrame = frames.find((f) => f.opacity > 0 && f.opacity < 1)
      if (!opacityFrame) problems.push(`动效 ${anim}: 中段没有半透明状态 (${frames.map((f) => f.opacity).join(', ')})`)
      if (anim === 'branch') {
        const f = frames.find((x) => x.key === 'transform' && x.tx > 0 && x.tx < 56)
        if (!f) problems.push(`动效 branch: 位移没有停在中间 (${frames.map((x) => x.tx).join(', ')})`)
      }
      if (anim === 'preset' || anim === 'selection' || anim === 'palette') {
        const f = frames.find((x) => x.key === 'transform' && x.scale > 0 && x.scale < 1)
        if (!f) problems.push(`动效 ${anim}: 缩放没有停在中间 (${frames.map((x) => x.scale).join(', ')})`)
      }
    }
    console.log(`动效 · ${anim} 中段`)
  }

  // reduced motion: movement removed, opacity retained
  await load({ screen: 'branch', theme: 'dark', rm: true })
  const rmState = await js(`({
    rm: document.documentElement.dataset.rm,
    pulse: getComputedStyle(document.querySelector('.pulse') || document.body).animationName,
    mid: window.__bench.startMid('branch')
  })`)
  if (rmState.rm !== '1') problems.push('?rm=1 没有打开减少动态效果')
  if (rmState.pulse !== 'none') problems.push(`减少动态效果下脉冲仍在播放: ${rmState.pulse}`)
  const rmFrames = rmState.mid?.frames || []
  if (!rmFrames.length || rmFrames.some((f) => f.transform !== 'none')) problems.push(`减少动态效果下仍有位移: ${JSON.stringify(rmFrames)}`)
  if (!rmFrames.some((f) => f.opacity > 0 && f.opacity < 1)) problems.push('减少动态效果下没有保留淡入')
  await capture('branch-rm-dark')
  console.log('减少动态效果 · 仅淡入')

  // overview contact sheet, drawn in the page's own canvas
  await load({ screen: 'main', theme: 'dark' })
  const tiles = CORE.filter(([s]) => ['start', 'main', 'branch', 'generating', 'menu-preset', 'file', 'pdf', 'notes'].includes(s))
  tiles.push(['settings-presets', '09 设置'])
  tiles.push(['palette', '10 命令面板'])
  const payload = tiles.map(([s, label]) => ({
    label,
    data: `data:image/png;base64,${readFileSync(join(OUT, `${s}-dark.png`)).toString('base64')}`
  }))
  const overview = await js(`(async () => {
    const tiles = ${JSON.stringify(payload)}
    const tw = 480, th = 300, gap = 14, pad = 24, labelH = 24
    const cols = 5, rows = Math.ceil(tiles.length / cols)
    const c = document.createElement('canvas')
    c.width = pad * 2 + cols * tw + (cols - 1) * gap
    c.height = pad * 2 + rows * (th + labelH) + (rows - 1) * gap
    const x = c.getContext('2d')
    x.fillStyle = '#08090b'; x.fillRect(0, 0, c.width, c.height)
    x.font = '500 12px ui-monospace, Menlo, monospace'
    for (let i = 0; i < tiles.length; i++) {
      const img = new Image()
      img.src = tiles[i].data
      await img.decode()
      const cx = pad + (i % cols) * (tw + gap)
      const cy = pad + Math.floor(i / cols) * (th + labelH + gap)
      x.save(); x.beginPath(); x.roundRect(cx, cy, tw, th, 8); x.clip()
      x.drawImage(img, cx, cy, tw, th); x.restore()
      x.strokeStyle = 'rgba(255,255,255,.09)'; x.lineWidth = 1
      x.beginPath(); x.roundRect(cx + .5, cy + .5, tw - 1, th - 1, 8); x.stroke()
      x.fillStyle = '#7b7f8b'; x.fillText(tiles[i].label, cx + 2, cy + th + 16)
    }
    return c.toDataURL('image/png')
  })()`)
  writeFileSync(join(OUT, 'overview.png'), Buffer.from(overview.split(',')[1], 'base64'))
  written.push('overview.png')

  writeFileSync(
    join(OUT, 'audit.json'),
    JSON.stringify({ contrast: contrastRows, screens: audits, problems, shots: written }, null, 2)
  )
  written.push('audit.json')

  win.webContents.debugger.detach()

  console.log('\n对比度')
  const seen = new Set()
  for (const row of contrastRows) {
    const key = `${row.theme}/${row.role}/${row.surface}`
    if (seen.has(key)) continue
    seen.add(key)
    console.log(
      `  ${row.theme.padEnd(5)} ${row.role.padEnd(9)} on ${row.surface.padEnd(8)} ${String(row.value).padStart(5)}:1  ≥ ${row.required}  ${row.pass ? '✓' : '✗'}`
    )
  }

  const uniqueProblems = [...new Set(problems)]
  console.log(`\n截图 ${written.filter((f) => f.endsWith('.png')).length} 张 · ${OUT}`)
  if (uniqueProblems.length) {
    console.error(`\n失败 ${uniqueProblems.length} 项：`)
    for (const problem of uniqueProblems) console.error(' -', problem)
  } else {
    console.log('\n通过：对比度、横向溢出、截断省略号、动效中段帧')
  }
  win.destroy()
  return uniqueProblems.length ? 1 : 0
}

const guard = setTimeout(() => {
  console.error('[shoot] 超时退出')
  app.exit(3)
}, 120000)

main()
  .then((code) => {
    clearTimeout(guard)
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch { /* temp */ }
    app.exit(code)
  })
  .catch((error) => {
    clearTimeout(guard)
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch { /* temp */ }
    console.error('[shoot]', error)
    app.exit(1)
  })
