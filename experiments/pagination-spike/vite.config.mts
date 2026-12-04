/**
 * The spike page's vite config.
 *
 * Stands in for the editor's dev page (`src/renderer/src/writing/editor/dev/`):
 * the same fixture middleware, so the spike reads the shared manuscripts, and
 * the real editor's own `dev.css` for the frame. Nothing here is part of the
 * app build; `electron.vite.config.ts` never looks at this file.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const here = import.meta.dirname
const repo = resolve(here, '../..')
const fixtures = join(repo, 'tests', 'fixtures', 'writing')

/** `/fixtures/<name>.json` and `/fixtures/assets/<file>` from the shared fixtures. */
function fixturesPlugin(): Plugin {
  const types: Record<string, string> = {
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml'
  }
  return {
    name: 'pagination-spike-fixtures',
    configureServer(server) {
      server.middlewares.use(async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
        const url = request.url ?? ''
        const prefix = '/fixtures/'
        if (!url.startsWith(prefix)) return next()
        const name = decodeURIComponent(url.slice(prefix.length).split('?')[0])
        if (!/^(?:[\w.-]+\.(?:json|png|jpe?g|svg)|assets\/[\w.-]+\.(?:png|jpe?g|svg))$/.test(name)) return next()
        try {
          const body = await readFile(join(fixtures, name))
          response.setHeader('content-type', types[extname(name)] ?? 'application/octet-stream')
          response.end(body)
        } catch {
          next()
        }
      })
    }
  }
}

export default defineConfig({
  root: here,
  plugins: [fixturesPlugin()],
  server: { port: 5231, strictPort: true, fs: { allow: [repo] } },
  resolve: { alias: { '/node_modules': join(repo, 'node_modules') } }
})
