/**
 * The editor spike's own page, served by the project's vite.
 *
 * `root` is `editor/` so the page can be opened directly, `node_modules` is
 * aliased because KaTeX's stylesheet and MathLive's fonts are loaded by URL,
 * and a tiny middleware serves `samples/` from the parent directory — that is
 * outside the root, and the editor fetches its samples by path.
 */
import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { defineConfig } from 'vite'

const spike = import.meta.dirname

/** Serves `samples/*.json` from beside the vite root. */
function samplesPlugin() {
  return {
    name: 'editor-spike-samples',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = request.url ?? ''
        // Samples are fetched as `/samples/x.json`, while the image `src` inside
        // a sample is a document-relative `assets/photo.png` — both have to
        // resolve, so both prefixes are served from `samples/`.
        const prefix = url.startsWith('/samples/') ? '/samples/' : url.startsWith('/assets/') ? '/' : null
        if (!prefix) return next()
        const name = url.slice(prefix.length).split('?')[0]
        // Only a bare file name, or one inside `assets/`; no traversal.
        if (!/^([\w.-]+\.(json|png|jpg|jpeg|svg)|assets\/[\w.-]+\.(png|jpg|jpeg|svg))$/.test(name)) return next()
        try {
          const body = await readFile(join(spike, 'samples', name))
          const type = name.endsWith('.json') ? 'application/json; charset=utf-8' : name.endsWith('.svg') ? 'image/svg+xml' : `image/${name.endsWith('.png') ? 'png' : 'jpeg'}`
          response.setHeader('content-type', type)
          response.end(body)
        } catch {
          next()
        }
      })
    }
  }
}

export default defineConfig({
  root: resolve(spike, 'editor'),
  plugins: [samplesPlugin()],
  server: { port: 5199, strictPort: false, fs: { allow: [resolve(spike, '../..')] } },
  build: { outDir: resolve(spike, 'out/editor'), emptyOutDir: true },
  resolve: { alias: { '/node_modules': resolve(spike, '../../node_modules') } }
})

void extname
