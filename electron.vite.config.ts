import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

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

/**
 * The pdf.js resources that are files, not imports: CMaps, standard fonts,
 * wasm decoders and ICC profiles. Which one a document needs is only known at
 * runtime, so they cannot be `?url` imports; the build copies the four folders
 * beside the renderer bundle and `aside://pdfjs` serves them from there.
 *
 * The source is resolved through the package, never a hard-coded node_modules
 * path: pnpm's store layout is not the project's to know. `out/**` is already
 * in electron-builder's `files`, so the copy rides into the app archive.
 */
const pdfjsAssets = (): Plugin => ({
  name: 'pdfjs-assets',
  apply: 'build',
  writeBundle(options) {
    const outDir = options.dir ?? (options.file ? dirname(options.file) : undefined)
    if (!outDir) return
    const source = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
    const target = join(outDir, 'pdfjs')
    // Rebuild from a clean folder: a file removed from a newer pdf.js must not
    // survive from the previous build.
    rmSync(target, { recursive: true, force: true })
    mkdirSync(target, { recursive: true })
    for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs'])
      cpSync(join(source, folder), join(target, folder), { recursive: true })
  }
})

// electron-vite already knows where main / preload / renderer live.
// electron-vite only builds the sections declared here; empty objects mean
// "use the default entry" (src/main/index.ts, src/preload/index.ts).
//
// electron-vite presets `build.minify: false` for all three sections, so a
// production build ships the bundles as written. Its presets are `apply:
// 'build'`, so this only affects `electron-vite build`; `dev` is untouched.
// Source maps stay off (Vite's default).
//
// `keepNames` is not needed: nothing reads a function or class name at runtime
// (no `.name`, no `Function.prototype.toString`), and the figure frame's script
// is a literal string in Figure.tsx, not a serialized function.
export default defineConfig({
  main: { build: { minify: 'oxc' } },
  preload: { build: { minify: 'oxc' } },
  renderer: {
    plugins: [react(), woff2Only(), pdfjsAssets()],
    build: { minify: 'oxc', cssMinify: 'lightningcss' }
  }
})
