// Opens the sample with the real system material behind it (macOS).
// Run from this folder: ../../../node_modules/.bin/electron run.mjs
// This is the user's preview window; shoot.mjs is the hidden capture runner.
import { app, BrowserWindow } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const INDEX = path.join(ROOT, 'dist', 'index.html')

// Never leave an error dialog on the user's screen.
process.on('uncaughtException', (error) => {
  console.error(error)
  app.exit(1)
})
process.on('unhandledRejection', (error) => {
  console.error(error)
  app.exit(1)
})

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    useContentSize: true,
    show: false,
    transparent: true,
    vibrancy: 'under-window',
    visualEffectState: 'active',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 20, y: 20 },
    backgroundColor: '#00000000',
  })

  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('render process gone:', details.reason)
    app.exit(1)
  })
  win.webContents.on('did-fail-load', (_event, code, description) => {
    console.error('load failed:', code, description)
    app.exit(1)
  })

  win.once('ready-to-show', () => win.show())
  win.on('closed', () => app.quit())

  win.loadFile(INDEX, { query: { base: 'native', screen: '2' } })
})

app.on('window-all-closed', () => app.quit())
