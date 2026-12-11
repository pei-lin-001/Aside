/**
 * The development page's vite config.
 *
 * Only used by `pnpm dev:editor` and by the screenshot harness — the app's own
 * build goes through `electron.vite.config.ts` and never looks at this file.
 *
 * The root is this folder so the page needs no public assets of its own; the two
 * things it does need from outside are mapped here: the shared fixtures under
 * `tests/fixtures/writing`, and `node_modules` for KaTeX's and MathLive's fonts.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const here = import.meta.dirname
const repo = resolve(here, '../../../../../..')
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
    name: 'writing-editor-fixtures',
    configureServer(server) {
      server.middlewares.use(async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
        const url = request.url ?? ''
        const prefix = '/fixtures/'
        if (!url.startsWith(prefix)) return next()
        const name = decodeURIComponent(url.slice(prefix.length).split('?')[0])
        // A bare file name or one inside `assets/`; nothing that could leave the
        // fixtures folder.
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
  server: { port: 5210, strictPort: false, fs: { allow: [repo] } },
  build: { outDir: join(repo, 'out-dev-editor'), emptyOutDir: true },
  resolve: { alias: { '/node_modules': join(repo, 'node_modules') } }
})
