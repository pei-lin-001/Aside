/**
 * Screenshots of the editor, driven through a hidden Electron window.
 *
 * This is a development tool, not a test: it opens the dev page, does one named
 * thing to it (type with an input method, insert a table, merge two cells…) and
 * saves a picture of the result so it can be looked at. The window is never
 * shown, the process exits on its own, and nothing outside `out-dev-editor/` is
 * written.
 *
 *   pnpm vite --config src/renderer/src/writing/editor/dev/vite.config.mts
 *   node --experimental-strip-types src/renderer/src/writing/editor/dev/shots.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const here = import.meta.dirname
const repo = resolve(here, '../../../../../..')
const out = join(repo, 'out-dev-editor', 'shots')
const electron = join(repo, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')
const port = Number(process.env.EDITOR_CDP_PORT ?? 9340)

const shots = [
  { name: 'zh-proposal', query: 'doc=zh-proposal', action: null },
  {
    name: 'zh-proposal-dark',
    query: 'doc=zh-proposal&theme=dark',
    action: null,
    dark: true
  },
  { name: 'stress', query: 'doc=stress', action: null },
  { name: 'stress-table', query: 'doc=stress', action: 'table' },
  { name: 'suggestions', query: 'doc=zh-proposal', action: 'suggest' },
  { name: 'formula', query: 'doc=zh-proposal', action: 'formula' },
  { name: 'long', query: 'doc=long', action: null }
]

const child = spawn(electron, [join(here, '.harness', 'main.cjs'), '--no-sandbox', `--remote-debugging-port=${port}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, EDITOR_URL: 'http://localhost:5210/', HARNESS_TTL_MS: '150000' }
})
child.stdout.on('data', (chunk) => process.stdout.write(`[electron] ${chunk}`))

async function main() {
  mkdirSync(out, { recursive: true })
  let up = false
  for (let attempt = 0; attempt < 100 && !up; attempt += 1) {
    try {
      up = (await fetch(`http://127.0.0.1:${port}/json/version`)).ok
    } catch {
      await new Promise((done) => setTimeout(done, 200))
    }
  }
  if (!up) throw new Error('Electron did not open a debugging port')

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  try {
    const context = browser.contexts()[0]
    const page = context.pages()[0]
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })

    for (const shot of shots) {
      await page.setViewportSize({ width: 1100, height: 1000 })
      await page.goto(`http://localhost:5210/?${shot.query}`, { waitUntil: 'load' })
      await page.waitForFunction(() => Boolean(window.writingEditor), null, { timeout: 30000 })
      await page.waitForTimeout(400)

      if (shot.action === 'suggest') {
        await page.evaluate(() => {
          const api = window.writingEditor
          api.setRecording(true)
          api.selectText('长文档的排版')
        })
        await page.waitForTimeout(300)
      }
      if (shot.action === 'formula') {
        await page.evaluate(() => {
          const api = window.writingEditor
          api.selectText('国内')
        })
        // Open the formula panel through its own button, as a reader would.
        await page.evaluate(() => window.writingEditor.pressButton('公式'))
        await page.waitForTimeout(900)
      }
      if (shot.action === 'table') {
        // A caret inside a merged table, so the shot shows both the fixture's
        // own spans and the table strip that belongs to that context. The
        // table is below the fold; a click only lands on what is on screen.
        const cells = page.locator('.we-sheet table tr:first-child > th, .we-sheet table tr:first-child > td')
        await cells.nth(1).scrollIntoViewIfNeeded()
        await page.waitForTimeout(200)
        const box = await cells.nth(1).boundingBox()
        if (box) {
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
          await page.waitForTimeout(250)
        }
      }

      await page.screenshot({ path: join(out, `${shot.name}.png`) })
      console.log('shot', shot.name)
    }

    if (errors.length) {
      console.log('page errors:')
      for (const error of errors) console.log('  ' + error)
    } else {
      console.log('no page errors')
    }
  } finally {
    await browser.close()
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    child.kill('SIGTERM')
    setTimeout(() => child.kill('SIGKILL'), 2000)
  })
