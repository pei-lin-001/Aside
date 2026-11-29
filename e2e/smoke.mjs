import { launchApp } from './harness.mjs'

/**
 * `node e2e/smoke.mjs` — a one-launch health check.
 *
 * Useful when a scenario fails at boot: it prints the window's state, whether
 * the composer is there, and closes. It does not run a scenario, so
 * `pnpm e2e` never calls it.
 */
const app = await launchApp({ label: 'smoke' })
try {
  await app.page.waitForSelector('.rail-mark', { timeout: 20000 })
  const window = await app.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    return { visible: win?.isVisible(), focused: win?.isFocused() }
  })
  console.log('boot:', app.page.url())
  console.log('window:', window)
  console.log('composers:', await app.page.locator('textarea.composer-input').count())
} finally {
  await app.close()
}
