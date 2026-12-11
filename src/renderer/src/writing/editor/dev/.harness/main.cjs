// A hidden Electron window for the screenshot harness. Never shown, never
// lingers: it exits on its own after HARNESS_TTL_MS and on any uncaught error.
const { app, BrowserWindow, dialog } = require('electron')
const url = process.env.EDITOR_URL || 'http://localhost:5210/'
dialog.showErrorBox = (...args) => console.log('[errorBox]', ...args)
process.on('uncaughtException', (error) => { console.log('[uncaught]', error); app.exit(1) })
process.on('unhandledRejection', (error) => { console.log('[unhandled]', error); app.exit(1) })
app.commandLine.appendSwitch('disable-gpu')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1100, height: 1000, webPreferences: { backgroundThrottling: false } })
  // The debugging client drives the navigation; loading here only races it.
  await win.loadURL('about:blank')
  console.log('[ready]', url)
  setTimeout(() => app.exit(0), Number(process.env.HARNESS_TTL_MS || 90000))
})
