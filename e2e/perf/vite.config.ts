/**
 * The same app, built without minification, so a CPU profile says
 * `pendingSuggestions` instead of `Ee`.
 *
 * The numbers in `docs/plan/performance.md` come from the shipping build
 * (`pnpm exec electron-vite build --outDir out-e2e-perf`, minified by oxc).
 * A profile is read for *which function* is hot, and a minified bundle answers
 * with `Ee assets/index-…js:661` — a name that changes with every build. This
 * config only turns the renderer's minifier off; every other decision stays the
 * project's own.
 *
 *   pnpm exec electron-vite build -c e2e/perf/vite.config.ts --outDir out-e2e-perf-src
 *   ASIDE_E2E_OUT=out-e2e-perf-src node e2e/perf/measure.mjs --label=baseline-src
 */
import base from '../../electron.vite.config'

const renderer = (base as { renderer?: Record<string, unknown> }).renderer ?? {}
const build = (renderer.build as Record<string, unknown> | undefined) ?? {}

export default {
  ...base,
  renderer: {
    ...renderer,
    build: { ...build, minify: false }
  }
}
