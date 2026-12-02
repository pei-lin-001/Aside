// Type first: fonts.css carries the Noto faces (woff2 only). WenKai's
// hundred-odd @font-face rules load only once it is picked (webfonts.ts); the
// default reading face is the system's own, and so is the interface face.
import './fonts.css'
import 'katex/dist/katex.min.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { installDiagReporter } from './diagnostics'
import { installFigureKit } from './figureKit'
import './styles.css'

// The window has no native title bar on macOS; CSS needs to know the platform
// to lay out drag regions.
document.documentElement.dataset.platform = window.api.platform

// Figures are declared in markup; this is the one place that makes them move.
installFigureKit()

// Local diagnostics (content-free, userData/diagnostics): on in every build.
installDiagReporter()

// The debug bridge (docs/plan/debug-harness.md §A) exists only under ASIDE_E2E /
// ASIDE_DEBUG. The import is dynamic so the reader's app never loads bridge code;
// main decides, not the page, so a packaged build has no way to turn it on.
window.api.debug.enabled().then((on) => {
  if (on) void import('./debug').then((module) => module.installDebug())
})

createRoot(document.getElementById('root')!).render(<App />)
