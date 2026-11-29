import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

/**
 * `node experiments/style-tiles/check.mjs`
 *
 * Loads the tile page in a hidden, throwaway Electron profile and screenshots:
 *
 *   A-light, A-dark, B-light, B-dark, C-light, C-dark   the six directions
 *   B-light-glass, B-dark-glass, C-light-glass          material on, desk behind
 *   compare                                             the 并排 view
 *
 * Three rules it exists to keep:
 * - It never touches the reader's data. The profile is a temp folder under this
 *   experiment's own `.profile/`, and the harness window is created hidden, so
 *   nothing appears on the reader's screen.
 * - It leaves nothing running. One app, closed in a finally; anything still
 *   holding this run's profile path is killed by that path alone.
 * - It fails on a console error, a page error, a contrast pair the page's own
 *   audit reports below its target, or a structural check the sample must pass
 *   (the popover must not cover the card below it; the sheet must end inside
 *   the window).
 *
 * The Electron main is generated into the temp profile rather than kept beside
 * this file: the experiment folder holds only the page and this checker.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const OUT = join(HERE, 'shots')
const PAGE = join(HERE, 'index.html')
const PROFILE_ROOT = join(HERE, '.profile')

const DIRS = ['A', 'B', 'C']
const THEMES = ['light', 'dark']

/** Material on, so the desk shows through the chrome. */
const GLASS = [
  ['B', 'light'],
  ['B', 'dark'],
  ['C', 'light']
]

const require = createRequire(join(ROOT, 'package.json'))
const electronBinary = require('electron')

/** The harness main for one run. Hidden window, no dialogs, dies with the app. */
const HARNESS = `
const { app, BrowserWindow, dialog } = require('electron')
const { join } = require('node:path')

// A screenshot run must never raise a dialog over the reader's work.
dialog.showErrorBox = (title, content) => console.error('[harness]', title, content)
process.on('uncaughtException', (error) => {
  console.error('[harness] uncaughtException', error)
  app.exit(1)
})
process.on('unhandledRejection', (error) => {
  console.error('[harness] unhandledRejection', error)
  app.exit(1)
})

const page = process.env.ASIDE_TILES_PAGE
const profile = process.env.ASIDE_TILES_PROFILE
if (!page || !profile) {
  console.error('[harness] ASIDE_TILES_PAGE / ASIDE_TILES_PROFILE 缺失')
  app.exit(2)
}

app.setPath('userData', join(profile, 'data'))
app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1560,
    height: 1300,
    show: false,
    webPreferences: { sandbox: false, contextIsolation: true, backgroundThrottling: false }
  })
  win.setMenu(null)
  await win.loadFile(page)
})
app.on('window-all-closed', () => app.exit(0))
`

/** Only processes whose command line names this run's profile. */
function killLeftovers(profile) {
  let listing = ''
  try {
    listing = execFileSync('ps', ['-x', '-o', 'pid=,command='], { encoding: 'utf8' })
  } catch {
    return []
  }
  const killed = []
  for (const line of listing.split('\n')) {
    const [pid, ...rest] = line.trim().split(/\s+/)
    const command = rest.join(' ')
    if (!pid || !/^\d+$/.test(pid) || Number(pid) === process.pid) continue
    if (!command.includes(profile)) continue
    try {
      process.kill(Number(pid), 'SIGKILL')
      killed.push(Number(pid))
    } catch {
      /* already gone */
    }
  }
  return killed
}

async function main() {
  if (!existsSync(PAGE)) throw new Error(`没有找到 ${PAGE}`)
  mkdirSync(OUT, { recursive: true })
  mkdirSync(PROFILE_ROOT, { recursive: true })
  const profile = mkdtempSync(join(PROFILE_ROOT, 'run-'))
  const userData = join(profile, 'data')
  mkdirSync(userData, { recursive: true })
  writeFileSync(join(profile, 'harness.cjs'), HARNESS)

  const problems = []
  const written = []
  let app
  try {
    app = await electron.launch({
      executablePath: electronBinary,
      args: [
        join(profile, 'harness.cjs'),
        '--no-sandbox',
        '--disable-gpu',
        `--user-data-dir=${join(profile, 'chromium')}`
      ],
      env: {
        ...process.env,
        ASIDE_E2E: '1',
        ASIDE_USER_DATA: userData,
        ASIDE_TILES_PAGE: PAGE,
        ASIDE_TILES_PROFILE: profile
      }
    })

    const page = await app.firstWindow()
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`)
    })
    page.on('pageerror', (err) => problems.push(`pageerror: ${err.stack ?? err.message}`))

    await page.waitForSelector('.win', { timeout: 20000 })
    await page.evaluate(() => document.fonts.ready)

    /** Screenshot the whole page, returning the file name. */
    const shot = async (name) => {
      await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true })
      written.push(`${name}.png`)
      return name
    }

    /** Switch direction/theme/material the way the controls do. */
    const set = async (next) => {
      await page.evaluate((next) => window.__tilesSet(next), next)
      await page.waitForTimeout(220)
    }

    const reports = []

    // --- the six directions -------------------------------------------------
    for (const dir of DIRS) {
      for (const theme of THEMES) {
        await set({ dir, theme, mat: '0', rm: '0', view: 'single' })

        const audit = await page.evaluate(() => window.__contrast)
        if (!audit) problems.push(`${dir}/${theme}: 页面没有输出对比度自检`)
        else if (audit.failures > 0) {
          const bad = audit.rows.filter((r) => r['结果'] !== '通过')
          problems.push(
            `${dir}/${theme}: 对比度不通过 — ${bad
              .map((r) => `${r['配对']} ${r['对比度']} < ${r['要求']}`)
              .join('; ')}`
          )
        }
        reports.push(...(audit?.rows ?? []).map((row) => ({ 方向: dir, 主题: theme, ...row })))

        await shot(`${dir}-${theme}`)
      }
    }

    // --- glass: the same window over a coloured desk ------------------------
    for (const [dir, theme] of GLASS) {
      await set({ dir, theme, mat: '1', rm: '0', view: 'single' })
      await shot(`${dir}-${theme}-glass`)
    }

    // --- structural checks on the sample ------------------------------------
    await set({ dir: 'A', theme: 'light', mat: '0', view: 'single' })
    for (const dir of DIRS) {
      await set({ dir })
      const geometry = await page.evaluate(() => {
        const own = (sel) => {
          const el = document.querySelector(sel)
          const r = el.getBoundingClientRect()
          return {
            top: Math.round(r.top),
            bottom: Math.round(r.bottom),
            left: Math.round(r.left),
            right: Math.round(r.right),
            width: Math.round(r.width),
            height: Math.round(r.height)
          }
        }
        const win = own('.win')
        const chev = (index) => {
          const row = document.querySelectorAll('.proj-row')[index]
          return {
            expanded: row.getAttribute('aria-expanded'),
            transform: getComputedStyle(row.querySelector('.chev')).transform
          }
        }
        return {
          win,
          paper: own('.paper'),
          pop: own('.fork-menu'),
          orig: own('.orig'),
          chevronOpen: chev(0),
          chevronClosed: chev(1),
          columns: ['.rail', '.main', '.aside-col'].map((sel) => own(sel).width),
          outside: [...document.querySelectorAll('.win *')]
            .filter((el) => {
              // Everything must stay inside the window's rounded bounds. A
              // scroll container clips its own overflow, so contents that lie
              // beyond it are measured against the window, not the clip.
              const r = el.getBoundingClientRect()
              if (!r.width && !r.height) return false
              const clip = el.closest('.paper-scroll')
              if (clip && clip !== el) {
                const c = clip.getBoundingClientRect()
                if (r.bottom > c.bottom + 1 || r.top < c.top - 1) return false
              }
              return (
                r.right > win.right + 1 ||
                r.bottom > win.bottom + 1 ||
                r.left < win.left - 1 ||
                r.top < win.top - 1
              )
            })
            .slice(0, 10)
            .map((el) => `${el.tagName.toLowerCase()}.${el.className}`)
        }
      })

      const tag = `${dir}:`
      const gap = geometry.orig.top - geometry.pop.bottom
      if (gap < 8) problems.push(`${tag} 浮层压住了原文卡片（间距 ${gap}px < 8）`)
      if (geometry.paper.bottom > geometry.win.bottom)
        problems.push(`${tag} 纸面超出窗口底部 ${geometry.paper.bottom - geometry.win.bottom}px`)
      if (geometry.paper.top < geometry.win.top)
        problems.push(`${tag} 纸面超出窗口顶部`)
      // A closed project's chevron must read as a right-pointing caret: the
      // glyph is drawn pointing down, so rotate(-90deg) gives a≈0, b≈-1.
      const closed = geometry.chevronClosed.transform.replace(/matrix\(|\)/g, '').split(',').map(Number)
      if (Math.abs(closed[0]) > 0.02 || closed[1] > -0.98)
        problems.push(`${tag} 折叠项目的箭头没有指向右（transform ${geometry.chevronClosed.transform}）`)
      const openM = geometry.chevronOpen.transform
      if (openM !== 'none' && openM !== 'matrix(1, 0, 0, 1, 0, 0)')
        problems.push(`${tag} 展开项目的箭头不是朝下（transform ${openM}）`)
      if (geometry.columns[0] + geometry.columns[1] + geometry.columns[2] !== geometry.win.width)
        problems.push(`${tag} 三栏宽度之和与窗口不等：${geometry.columns.join(' + ')}`)
      if (geometry.outside.length) problems.push(`${tag} 窗口内有元素溢出：${geometry.outside.join(', ')}`)

      if (dir === 'A') console.log('layout:', JSON.stringify(geometry, null, 2))
    }

    // --- the side-by-side comparison ---------------------------------------
    // Three 1280-wide windows need a wide viewport to stay legible; the compare
    // shot is taken on a temporary larger window and the original size restored.
    const realSize = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      return win.getContentSize()
    })
    await app.evaluate(({ BrowserWindow }) => {
      // Just wide enough for the three scaled tiles, so the comparison image is
      // mostly tiles rather than mostly empty page.
      BrowserWindow.getAllWindows()[0].setContentSize(1800, 760)
    })
    await page.waitForTimeout(400)
    await set({ dir: 'A', theme: 'light', mat: '0', view: 'side' })
    const frameHandles = []
    for (let i = 0; i < 3; i++) {
      await page.waitForFunction((n) => document.querySelectorAll('.side-frame iframe').length === n, 3, {
        timeout: 20000
      })
    }
    for (const frame of page.frames().slice(1)) {
      await frame.waitForSelector('.win', { timeout: 20000 }).catch(() => undefined)
      frameHandles.push(frame)
    }
    if (frameHandles.length !== 3) problems.push(`并排视图只加载了 ${frameHandles.length} 个 iframe`)
    for (const frame of frameHandles) {
      await frame.evaluate(() => document.fonts.ready).catch(() => undefined)
    }
    await page.waitForTimeout(700)
    // Clip to the three tiles: a full-page shot would be mostly empty desk.
    const sideBox = await page.locator('#side').boundingBox()
    await page.screenshot({
      path: join(OUT, 'compare.png'),
      clip: {
        x: Math.max(0, sideBox.x - 20),
        y: Math.max(0, sideBox.y - 20),
        width: Math.min(sideBox.width + 40, 1800),
        height: Math.min(sideBox.height + 40, 760)
      }
    })
    written.push('compare.png')
    await app.evaluate(
      ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]),
      realSize
    )
    await page.waitForTimeout(300)
    // Back to the single view so the page is left in its default state.
    await set({ view: 'single' })

    console.table(reports)

    await app.close()
    app = undefined

    if (problems.length) {
      console.error('\n失败：')
      for (const problem of problems) console.error(' -', problem)
      process.exitCode = 1
    } else {
      console.log(`\n通过：${written.length} 张截图已写入 ${OUT}`)
      for (const name of written) console.log(' -', name)
    }
  } finally {
    await app?.close().catch(() => undefined)
    killLeftovers(profile)
    rmSync(profile, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
