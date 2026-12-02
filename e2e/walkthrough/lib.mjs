import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { launchApp } from '../harness.mjs'

/**
 * Helpers for the reader walkthrough.
 *
 * These scripts are not part of the test suite: they drive the real app the way
 * a person would, stop to look at screenshots, and leave the pictures in
 * out-e2e-walk/shots/ for the report. Every script launches its own throwaway
 * profile under /tmp/aside-e2e.
 */

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '')
export const SHOTS = join(ROOT, 'out-e2e-walk', 'shots')

export async function shot(page, name) {
  await mkdir(SHOTS, { recursive: true })
  // A hidden window may park animations on their first frame; finish them so
  // the picture is the settled screen, not a fade at opacity 0.
  await page
    .evaluate(() => {
      for (const animation of document.getAnimations()) {
        try {
          animation.finish()
        } catch {
          // Infinite animations cannot finish; leave them.
        }
      }
    })
    .catch(() => undefined)
  const path = join(SHOTS, `${name}.png`)
  await page.screenshot({ path })
  return path
}

/** A one-line orientation dump: what a person would see on this screen. */
export async function seen(page) {
  return page.evaluate(() => {
    const visible = (el) => {
      const box = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return box.width > 1 && box.height > 1 && style.visibility !== 'hidden' && style.opacity !== '0'
    }
    const text = (el) => (el.innerText ?? el.getAttribute('aria-label') ?? '').trim().replace(/\s+/g, ' ')
    const headings = [...document.querySelectorAll('h1,h2,h3,.rail-mark,.page-title')]
      .filter(visible)
      .map(text)
      .filter(Boolean)
    const buttons = [...document.querySelectorAll('button,[role="button"]')]
      .filter(visible)
      .map((el) => {
        const label = el.getAttribute('aria-label') || text(el)
        return label ? `${label}${el.disabled ? '（禁用）' : ''}` : ''
      })
      .filter(Boolean)
    const fields = [...document.querySelectorAll('input,textarea,select')]
      .filter(visible)
      .map((el) => {
        const label = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.className
        return `${el.tagName.toLowerCase()}:${label}`
      })
    const notice = [...document.querySelectorAll('.notice,.msg-error,.boot-failed')].filter(visible).map(text)
    return { headings, buttons, fields, notice, dark: document.documentElement.dataset.theme ?? null }
  })
}

export async function launch(options) {
  return launchApp({ ...options, env: { ASIDE_E2E_OUT: 'out-e2e-walk', ...options?.env } })
}

/**
 * Run one story, and start it over if another worker's harness launch reaped
 * our app.
 *
 * `reapLeftovers` in e2e/harness.mjs kills every Electron whose command line
 * mentions /tmp/aside-e2e, which is every worker's build, not just its own. A
 * long walkthrough therefore dies under a SIGKILL that has nothing to do with
 * the product. The story is deterministic from its seeded profile, so the cure
 * is another run.
 */
export async function story(label, options, run) {
  for (let attempt = 1; ; attempt++) {
    const app = await launch({ ...options, label: `${label}-${attempt}` })
    let signal = null
    let done = false
    app.app.process().on('exit', (_code, received) => {
      if (!done) signal = received
    })
    try {
      await run(app, attempt)
      done = true
      return
    } catch (error) {
      // A reap is a SIGKILL nobody in this script sent. The story runs from its
      // seeded profile again; its own bugs throw on the first pass anyway.
      if (!signal || attempt >= 4) throw error
      console.log(`[walkthrough] ${label}: 被别的 worker 的 harness 清掉了（${signal}），重来（第 ${attempt + 1} 次）`)
    } finally {
      done = true
      await app.close().catch(() => undefined)
    }
  }
}

/** Sets the window's content size, the way a reader drags its corner. */
export async function resize(app, width, height) {
  await app.app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0]
    win?.setContentSize(size.width, size.height)
  }, { width, height })
}

/** Everything the page wrote to the console, for a failure's evidence. */
export function consoleTail(app, count = 25) {
  return app.consoleLines.slice(-count).join('\n')
}
