import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { PaperEvent } from '../../shared/paper.ts'
import type { DocBinaryFile, Provider, Settings } from '../../shared/types.ts'
import { PDF_MIME } from '../docKind.ts'
import { contentType, inside } from '../docProtocol.ts'
import { sha256File } from '../hashing.ts'
import { PaperService, translationTarget, type PaperServiceOptions } from './service.ts'
import { safeId } from './library.ts'

/**
 * The thin main-process layer: IPC channels, the `aside://paper` asset route and
 * the start-up resume. All the decisions live in `service.ts`; this file only
 * translates between the wire and those calls, so a test never needs Electron.
 */

export interface PapersHostOptions extends Omit<PaperServiceOptions, 'emit'> {
  /** Sends one event to the window; no-ops when there is no window. */
  send: (event: PaperEvent) => void
}

/** What translating needs: a provider, its model, and that provider's key. */
export type TranslationTarget = { provider: Provider; model: string; apiKey: string }

export interface PaperIpcHandlers {
  'paper:list': () => Promise<unknown>
  'paper:get': (id: string) => Promise<unknown>
  'paper:import': (paths: string[]) => Promise<unknown>
  'paper:pick': () => Promise<unknown>
  'paper:retry': (id: string) => Promise<void>
  'paper:retry-block': (id: string, blockId: string) => Promise<void>
  'paper:delete': (id: string) => Promise<void>
  'paper:projects': (id: string, projectIds: string[]) => Promise<void>
  'paper:mineru-status': () => Promise<unknown>
  'paper:mineru-key': (key: string) => Promise<void>
}

export function createPapers(host: PapersHostOptions): {
  service: PaperService
  handlers: Omit<PaperIpcHandlers, 'paper:mineru-status' | 'paper:mineru-key'> & {
    [key: string]: unknown
  }
  resume: () => Promise<void>
  dispose: () => void
} {
  const service = new PaperService({ ...host, emit: host.send })
  return {
    service,
    handlers: {
      'paper:list': () => service.list(),
      'paper:get': (id: string) => service.get(id),
      'paper:import': (paths: string[]) =>
        service.import(Array.isArray(paths) ? paths.filter((path) => typeof path === 'string') : []),
      'paper:pick': () => service.import([]),
      'paper:retry': (id: string) => service.retry(id),
      'paper:retry-block': (id: string, blockId: string) => service.retryBlock(id, blockId),
      'paper:delete': (id: string) => service.delete(id),
      'paper:projects': (id: string, projectIds: string[]) => service.setProjects(id, projectIds),
      'paper:source': (id: string) => paperSource(host.userData, id)
    },
    resume: () => service.resume(),
    dispose: () => service.dispose()
  }
}

/**
 * A paper's own PDF, handed to the file view the way a project file is: the
 * bytes stay behind an `aside://paper` URL, and the hash in it makes a replaced
 * source miss Chromium's cache. It lives in the main layer's half of `ipc.ts`
 * only because it needs the data folder; the route itself is `servePaper`.
 */
export async function paperSource(userData: string, id: unknown): Promise<DocBinaryFile> {
  const paperId = safeId(id)
  const path = join(userData, 'library', paperId, 'source.pdf')
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) throw new Error('这篇论文的原 PDF 不在了')
  const hash = await sha256File(path)
  return {
    kind: 'pdf',
    mime: PDF_MIME,
    hash,
    bytes: info.size,
    url: `aside://paper/${paperId}/source.pdf?v=${encodeURIComponent(hash)}`
  }
}

/**
 * The translation model with its key, resolved from the settings. The key is
 * read here rather than in `service.ts`: only this layer may import the secret
 * store, and the service has to stay loadable by a test without Electron.
 */
export async function resolveTranslationModel(
  settings: Settings,
  keyFor: (provider: Provider) => Promise<string>
): Promise<TranslationTarget | null> {
  const target = translationTarget(settings)
  if (!target) return null
  return { ...target, apiKey: await keyFor(target.provider) }
}

/**
 * `aside://paper/<paperId>/<relative path>`: one file inside one paper's own
 * folder. The id is checked against the hash shape and the resolved path
 * against the paper folder, so a figure in a paper cannot read anything else on
 * disk; a missing id, an escaping path and a missing file all answer the same
 * nothing.
 */
export function paperAssetPath(
  libraryDir: string,
  url: URL
): { path: string; mime: string } | null {
  const parts = url.pathname.replace(/^\/+/, '').split('/').filter(Boolean)
  const id = parts[0]
  if (!id || !/^[a-f0-9]{16}$/.test(id)) return null
  let relative: string
  try {
    relative = decodeURIComponent(parts.slice(1).join('/'))
  } catch {
    return null
  }
  if (!relative) return null
  const root = join(libraryDir, safeId(id))
  const target = join(root, relative)
  if (!inside(root, target)) return null
  return { path: target, mime: contentType(target) }
}
