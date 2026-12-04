/**
 * A hidden Electron window, driven over CDP, for the spike's measurements.
 *
 * Never shown, never lingers: `harness/main.cjs` shows nothing and exits on its
 * own after `HARNESS_TTL_MS`, and the child is killed by PID when the script is
 * done. The page is the spike's vite server.
 */
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const here = import.meta.dirname
const repo = resolve(here, '../../..')

export const ORIGIN = process.env.SPIKE_URL ?? 'http://localhost:5231'
export const OUT = resolve(here, '..', 'out')

export interface Session {
  page: import('playwright-core').Page
  errors: string[]
  close: () => Promise<void>
}

export async function open(width = 1100, height = 1000): Promise<Session> {
  const electron = resolve(repo, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
  const port = Number(process.env.SPIKE_CDP_PORT ?? 9351)
  const child = spawn(
    electron,
    [resolve(here, 'main.cjs'), '--no-sandbox', `--remote-debugging-port=${port}`],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, EDITOR_URL: ORIGIN, HARNESS_TTL_MS: process.env.SPIKE_TTL ?? '240000' }
    }
  )
  child.stdout.on('data', (chunk) => process.stdout.write(`[electron] ${chunk}`))
  child.stderr.on('data', (chunk) => {
    const text = String(chunk)
    if (/error/i.test(text)) process.stdout.write(`[electron:err] ${text}`)
  })

  let up = false
  for (let attempt = 0; attempt < 120 && !up; attempt += 1) {
    try {
      up = (await fetch(`http://127.0.0.1:${port}/json/version`)).ok
    } catch {
      await new Promise((done) => setTimeout(done, 200))
    }
  }
  if (!up) {
    child.kill('SIGTERM')
    throw new Error('Electron did not open a debugging port')
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  const page = browser.contexts()[0].pages()[0]
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.setViewportSize({ width, height })
  return {
    page,
    errors,
    async close() {
      try {
        await browser.close()
      } finally {
        child.kill('SIGTERM')
        setTimeout(() => child.kill('SIGKILL'), 2000)
      }
    }
  }
}

/** Opens the spike page and waits until the first paginated layout is drawn. */
export async function visit(page: import('playwright-core').Page, query: string): Promise<void> {
  await page.goto(`${ORIGIN}/?${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => Boolean(window.spike), null, { timeout: 40000 })
  await page.waitForFunction(() => window.spike.runs() > 0, null, { timeout: 20000 })
  await page.waitForTimeout(300)
}
