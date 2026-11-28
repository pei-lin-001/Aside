import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

/**
 * Drop the legacy `.woff` and `.ttf` sources from every @font-face rule.
 *
 * Chromium has taken `.woff2` since v36, so the older files next to it are dead
 * weight — and packages (katex, the fontsource css) list all three formats, so
 * the build copies every one of them. Removing them here keeps the renderer's
 * font payload to what it actually loads, for every stylesheet, ours included.
 */
const woff2Only = (): Plugin => ({
  name: 'woff2-only-fonts',
  enforce: 'pre',
  transform(code, id) {
    if (!/\.css(?:$|\?)/.test(id)) return null
    const trimmed = code.replace(
      /,\s*url\([^)]*?\.(?:woff|ttf)\)\s*format\(\s*(['"])(?:woff|truetype)\1\s*\)/g,
      ''
    )
    return trimmed === code ? null : { code: trimmed, map: null }
  }
})

// electron-vite already knows where main / preload / renderer live.
// electron-vite only builds the sections declared here; empty objects mean
// "use the default entry" (src/main/index.ts, src/preload/index.ts).
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react(), woff2Only()]
  }
})
