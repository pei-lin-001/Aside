/**
 * Third-party packages used by the spike.
 *
 * The spike lives outside src/, so it must not add anything to the app's
 * dependencies.  These are the three packages the plan already lists; when the
 * real feature lands they move into src/main/ and are imported normally.  The
 * .pnpm path keeps the spike runnable while the project's own node_modules
 * links are being reshuffled by another task.
 */
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..', '..', '..')

function pick(dir: string, id: string): string {
  const store = join(ROOT, 'node_modules', '.pnpm')
  const preferred = join(ROOT, 'node_modules', id)
  if (existsSync(preferred)) return preferred
  return join(store, dir, 'node_modules', id)
}

const localRequire = createRequire(join(ROOT, 'package.json'))

const fflatePath = pick('fflate@0.8.3', 'fflate')
const mammothPath = pick('mammoth@1.13.0', 'mammoth')

interface Fflate {
  unzipSync(data: Uint8Array): Record<string, Uint8Array>
  zipSync(data: Record<string, [Uint8Array, { mtime: number }] | Uint8Array>, opts?: { level?: number; mtime?: number }): Uint8Array
  strToU8(text: string): Uint8Array
  strFromU8(data: Uint8Array): string
}

export type Zippable = Record<string, Uint8Array>

export const fflate = localRequire(fflatePath) as Fflate
export const mammoth = localRequire(mammothPath) as unknown

export const { unzipSync, zipSync, strToU8, strFromU8 } = fflate
