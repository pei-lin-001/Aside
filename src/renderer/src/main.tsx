// Type first: the four families the reading preference can pick, and Inter for
// the interface. fonts.css carries the Noto and Inter faces (woff2 only); WenKai
// ships its own unicode-range chunks, already woff2 only.
import './fonts.css'
import 'lxgw-wenkai-screen-webfont/lxgwwenkaigbscreen.css'
import 'katex/dist/katex.min.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { installFigureKit } from './figureKit'
import './styles.css'

// The window has no native title bar on macOS; CSS needs to know the platform
// to lay out drag regions.
document.documentElement.dataset.platform = window.api.platform

// Figures are declared in markup; this is the one place that makes them move.
installFigureKit()

createRoot(document.getElementById('root')!).render(<App />)
