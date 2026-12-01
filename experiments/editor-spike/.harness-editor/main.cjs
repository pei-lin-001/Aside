/**
 * A headless Electron window for the Playwright harness.
 *
 * Playwright cannot drive Electron as a plain browser, and it has no Chromium
 * download in this sandbox, so the project's own Electron is launched with a
 * remote-debugging port and Playwright attaches over CDP. The window is never
 * shown; the process exits when the harness says so, and on any uncaught error.
 */
const { app, BrowserWindow, dialog } = require('electron')

const url = process.env.EDITOR_URL ?? 'http://localhost:5199/'

// A hidden automation window must never put a dialog on the user's screen.
dialog.showErrorBox = (...args) => console.log('[errorBox]', ...args)
process.on('uncaughtException', (error) => {
  console.log('[uncaught]', error)
  app.exit(1)
})
process.on('unhandledRejection', (error) => {
  console.log('[unhandled]', error)
  app.exit(1)
})

app.commandLine.appendSwitch('disable-gpu')

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 960,
    webPreferences: { offscreen: false, backgroundThrottling: false }
  })
  await window.loadURL(url)
  console.log('[ready]', window.webContents.getURL())
  // The harness closes the window; this keeps the process from lingering if it
  // does not.
  setTimeout(() => app.exit(0), Number(process.env.HARNESS_TTL_MS ?? 100_000))
})
