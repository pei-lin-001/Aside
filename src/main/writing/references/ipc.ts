/**
 * The reference channels: one DOI lookup, one title search, one autofill.
 *
 * Each request carries an id, and the newest request under that id wins: the
 * sheet closes, switches manuscripts or presses 查找 again, and the answer that
 * arrives late has nobody waiting for it. A cancel is a `send`, not an
 * `invoke` — the reader pressing Esc has nothing to wait for — and the pending
 * call resolves `canceled` on its own.
 *
 * Autofill is silent by contract: a paper with no DOI, an unparsed paper, a
 * dead network all answer `none`, because the citation is already in the text
 * and the missing-fields tag under the bibliography is the state the reader
 * sees. Only a reader-initiated lookup reports an error.
 */
import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { PaperStore, safeId } from '../../papers/library.ts'
import type {
  ReferenceFillReply,
  ReferenceLookupReply,
  ReferenceSearchReply
} from '../../../shared/writing/citations/lookup.ts'
import { crossrefBaseUrl, doiBaseUrl, doiOfDoc, lookupDoi, searchCrossref } from './lookup.ts'

/** The app's own name and version; no e-mail, no reader information. */
export function referenceUserAgent(version = app.getVersion()): string {
  return `Aside/${version}`
}

export function registerReferenceIpc(): void {
  const running = new Map<string, AbortController>()

  const run = async <T>(
    event: IpcMainInvokeEvent,
    requestId: string,
    task: (signal: AbortSignal) => Promise<T>
  ): Promise<T | { status: 'canceled' }> => {
    running.get(requestId)?.abort()
    const controller = new AbortController()
    running.set(requestId, controller)
    // Closing the window is a cancel: nothing is waiting for the answer.
    const stopOnDestroy = (): void => controller.abort()
    event.sender.once('destroyed', stopOnDestroy)
    if (event.sender.isDestroyed()) controller.abort()
    try {
      return await task(controller.signal)
    } catch (error) {
      if (controller.signal.aborted) return { status: 'canceled' as const }
      throw error
    } finally {
      if (!event.sender.isDestroyed()) event.sender.removeListener('destroyed', stopOnDestroy)
      if (running.get(requestId) === controller) running.delete(requestId)
    }
  }

  ipcMain.handle(
    'writing:reference-doi',
    async (
      event,
      request: { requestId: string; doi: string }
    ): Promise<ReferenceLookupReply> => {
      return run(event, request.requestId, async (signal) => {
        const reference = await lookupDoi(request.doi, {
          userAgent: referenceUserAgent(),
          baseUrl: doiBaseUrl(),
          signal
        })
        return { status: 'ok' as const, reference }
      })
    }
  )

  ipcMain.handle(
    'writing:reference-search',
    async (
      event,
      request: {
        requestId: string
        title: string
        author?: string
        year?: number | string | null
      }
    ): Promise<ReferenceSearchReply> => {
      return run(event, request.requestId, async (signal) => {
        const items = await searchCrossref(
          { title: request.title, author: request.author, year: request.year },
          { userAgent: referenceUserAgent(), baseUrl: crossrefBaseUrl(), signal }
        )
        return { status: 'ok' as const, items }
      })
    }
  )

  ipcMain.handle(
    'writing:reference-fill',
    async (
      event,
      request: { requestId: string; paperId: string }
    ): Promise<ReferenceFillReply> => {
      return run(event, request.requestId, async (signal) => {
        try {
          // A fresh store per request: it only holds the library path, and the
          // app's data folder is the one place papers are ever read from.
          const store = new PaperStore(join(app.getPath('userData'), 'library'))
          const id = safeId(request.paperId)
          const doc = await store.readDoc(id)
          if (!doc) return { status: 'none' as const }
          const doi = doiOfDoc(doc)
          if (!doi) return { status: 'none' as const }
          const metadata = await lookupDoi(doi, {
            userAgent: referenceUserAgent(),
            baseUrl: doiBaseUrl(),
            signal
          })
          // Keep the library's identity: the same paper cited twice is one
          // reference, and the id is what the citation nodes point at.
          return { status: 'ok' as const, reference: { ...metadata, id: `paper-${id}` } }
        } catch (error) {
          if (signal.aborted) throw error
          // A paper without metadata is the normal state, not a failure the
          // reader should be interrupted for.
          return { status: 'none' as const }
        }
      })
    }
  )

  ipcMain.on('writing:reference-cancel', (_event, requestId: string) => {
    running.get(requestId)?.abort()
  })
}
