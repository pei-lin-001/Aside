import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { launchApp } from '../../harness.mjs'

/**
 * Helpers for the second reader walkthrough (写作区).
 *
 * Same shape as ../lib.mjs, with the pictures going where this report collects
 * them: /tmp/aside-e2e/shots/walk2. The profile is rebuilt for every story, so
 * each one starts from the state its reader would have.
 */

export const SHOTS = '/tmp/aside-e2e/shots/walk2'

export async function shot(page, name) {
  await mkdir(SHOTS, { recursive: true })
  // A hidden window parks animations on their first frame; finish them so the
  // picture is the settled screen, not a fade at opacity 0.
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

export async function launch(options) {
  return launchApp({ ...options, env: { ASIDE_E2E_OUT: 'out-e2e-walk', ...options?.env } })
}

/** Run one story, retrying when another worker's harness launch reaped ours. */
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
      if (!signal || attempt >= 4) throw error
      console.log(`[walk2] ${label}: 被别的 worker 的 harness 清掉了（${signal}），重来`)
    } finally {
      done = true
      await app.close().catch(() => undefined)
    }
  }
}

/** What a person would see on this screen, one line. */
export async function seen(page) {
  return page.evaluate(() => {
    const visible = (el) => {
      const box = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return box.width > 1 && box.height > 1 && style.visibility !== 'hidden' && style.opacity !== '0'
    }
    const text = (el) => (el.innerText ?? el.getAttribute('aria-label') ?? '').trim().replace(/\s+/g, ' ')
    return {
      headings: [...document.querySelectorAll('h1,h2,h3,.rail-mark,.page-title')].filter(visible).map(text).filter(Boolean),
      buttons: [...document.querySelectorAll('button,[role="button"]')]
        .filter(visible)
        .map((el) => {
          const label = el.getAttribute('aria-label') || text(el)
          return label ? `${label}${el.disabled ? '（禁用）' : ''}` : ''
        })
        .filter(Boolean),
      notice: [...document.querySelectorAll('.notice,.msg-error,.boot-failed')].filter(visible).map(text),
      theme: document.documentElement.dataset.theme ?? null
    }
  })
}

export function consoleTail(app, count = 30) {
  return app.consoleLines.slice(-count).join('\n')
}
