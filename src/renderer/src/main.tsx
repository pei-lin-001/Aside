// Type first: the four families the reading preference can pick, and Inter for
// the interface. Every face is unicode-range split, so only the chunks a page
// actually shows are decoded.
import '@fontsource-variable/inter'
import '@fontsource/noto-serif-sc/chinese-simplified-400.css'
import '@fontsource/noto-serif-sc/chinese-simplified-600.css'
import '@fontsource/noto-serif-sc/latin-400.css'
import '@fontsource/noto-serif-sc/latin-600.css'
import '@fontsource/noto-sans-sc/chinese-simplified-400.css'
import '@fontsource/noto-sans-sc/chinese-simplified-500.css'
import '@fontsource/noto-sans-sc/chinese-simplified-600.css'
import '@fontsource/noto-sans-sc/latin-400.css'
import '@fontsource/noto-sans-sc/latin-500.css'
import '@fontsource/noto-sans-sc/latin-600.css'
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
