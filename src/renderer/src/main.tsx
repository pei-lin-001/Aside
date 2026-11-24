import 'katex/dist/katex.min.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

// The window has no native title bar on macOS; CSS needs to know the platform
// to lay out drag regions.
document.documentElement.dataset.platform = window.api.platform

createRoot(document.getElementById('root')!).render(<App />)
