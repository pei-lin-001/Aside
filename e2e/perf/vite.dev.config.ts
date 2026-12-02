/**
 * The same app as `pnpm dev` runs it: React's development build.
 *
 * `electron-vite build` pins `process.env.NODE_ENV` to production, so the mode
 * flag alone still ships `react.production.min.js` — byte for byte the shipping
 * bundle (same content hash). `process.env.NODE_ENV` is what React's entry looks
 * at to choose its development build, so this config defines it explicitly and
 * turns the renderer's minifier off with it: the reader's daily `pnpm dev` runs
 * the development build *through Vite's dev server*, unminified and unmangled,
 * and a performance number for it has to be taken from that build.
 *
 *   pnpm exec electron-vite build -c e2e/perf/vite.dev.config.ts --outDir out-e2e-perf-dev
 *   ASIDE_E2E_OUT=out-e2e-perf-dev node e2e/perf/measure.mjs --label=dev
 */
import base from '../../electron.vite.config'

const renderer = (base as { renderer?: Record<string, unknown> }).renderer ?? {}
const build = (renderer.build as Record<string, unknown> | undefined) ?? {}

export default {
  ...base,
  renderer: {
    ...renderer,
    mode: 'development',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    build: { ...build, minify: false }
  }
}
