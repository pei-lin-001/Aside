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

// The window has no native title bar on macOS; CSS needs to know the platform
// to lay out drag regions.
document.documentElement.dataset.platform = window.api.platform

// Figures are declared in markup; this is the one place that makes them move.
installFigureKit()

// Unsent text outlives the window; the debounce starts with the first keystroke.
startDraftPersistence()

createRoot(document.getElementById('root')!).render(<App />)
