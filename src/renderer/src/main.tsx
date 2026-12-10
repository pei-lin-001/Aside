// Type first: fonts.css carries the Noto and Inter faces (woff2 only). WenKai's
// hundred-odd @font-face rules load only once it is picked (webfonts.ts); the
// default reading face is the system's own.
import './fonts.css'
import 'katex/dist/katex.min.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startDraftPersistence } from './draftPersistence'
import { installFigureKit } from './figureKit'
import './styles.css'
import { TRAFFIC_LIGHTS_END } from '../../shared/windowChrome'

// The window has no native title bar on macOS; CSS needs to know the platform
// to lay out drag regions.
document.documentElement.dataset.platform = window.api.platform
// The title band starts after the traffic lights; the main process places them
// from the same numbers.
if (window.api.platform === 'darwin') {
  document.documentElement.style.setProperty('--lights-end', `${TRAFFIC_LIGHTS_END}px`)
}

// Figures are declared in markup; this is the one place that makes them move.
installFigureKit()

// Unsent text outlives the window; the debounce starts with the first keystroke.
startDraftPersistence()

// Uncaught errors leave one line in the local crash log. The hook forwards the
// error only; page errors are rare enough that this never becomes a busy path.
window.addEventListener('error', (event) => {
  window.api?.logError({
    source: 'renderer',
    message: event.message || '脚本错误',
    ...(event.error instanceof Error && event.error.stack
      ? { stack: event.error.stack }
      : {})
  })
})
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason
  window.api?.logError({
    source: 'renderer',
    message:
      reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : '未处理的拒绝',
    ...(reason instanceof Error && reason.stack ? { stack: reason.stack } : {})
  })
})

// The hook has to live in this world: an error thrown from the preload's
// isolated world never reaches this window's `error` listener.
if (window.api.e2e) {
  ;(window as unknown as { __asideE2ECrash?: (message: string) => void }).__asideE2ECrash = (
    message: string
  ) => {
    setTimeout(() => {
      throw new Error(message)
    }, 0)
  }
}

createRoot(document.getElementById('root')!).render(<App />)
