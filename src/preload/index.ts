import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { PaperApi, PaperEvent } from '../shared/paper'
import type {
  Api,
  AttachmentRef,
  AttachmentUpload,
  ChatEvent,
  ChatRequest,
  Note,
  Provider,
  Session,
  Settings,
  WritingApi
} from '../shared/types'

// --- the one ipc wrapper ---
/**
 * Every channel of this window goes through `ipc` below, and through nothing
 * else. The debug bridge (`window.__asideDebug`, only under ASIDE_E2E /
 * ASIDE_DEBUG) records what the window asked main and when, so a failing
 * scenario can say "this request never came back" instead of guessing. One
 * door is what makes that complete: a channel written against `ipcRenderer`
 * directly would be invisible to the event ring, and the unit test
 * (`tests/debugContract.test.mjs`) fails on one.
 *
 * Nothing is buffered until the bridge calls `start()`: the reader's app pays
 * one `started` check per call and nothing else.
 */

/** One recorded call: the channel, how long it took, and whether it answered. */
interface IpcCall {
  channel: string
  ms: number
  ok: boolean
  /** When it was sent, in epoch milliseconds (the same clock the ring uses). */
  t: number
}

/** The last calls kept for the bridge; the ring's own limit is 500 there too. */
const IPC_RING = 500

const bridge = { started: false, inFlight: 0 }
const calls: IpcCall[] = []

function recordCall(channel: string, ms: number, ok: boolean, t: number): void {
  if (!bridge.started) return
  calls.push({ channel, ms, ok, t })
  if (calls.length > IPC_RING) calls.splice(0, calls.length - IPC_RING)
}

const ipc = {
  invoke<T = any>(channel: string, ...args: unknown[]): Promise<T> {
    bridge.inFlight += 1
    const started = Date.now()
    const done = (ok: boolean) => {
      bridge.inFlight -= 1
      recordCall(channel, Date.now() - started, ok, started)
    }
    return ipcRenderer.invoke(channel, ...args).then(
      (value: T) => {
        done(true)
        return value
      },
      (error: unknown) => {
        done(false)
        throw error
      }
    )
  },
  send(channel: string, ...args: unknown[]): void {
    // A send has no answer to wait for: it is recorded as finished at once and
    // never counts as in flight.
    recordCall(channel, 0, true, Date.now())
    ipcRenderer.send(channel, ...args)
  },
  on(channel: string, listener: (...args: any[]) => void): void {
    ipcRenderer.on(channel, listener)
  },
  off(channel: string, listener: (...args: any[]) => void): void {
    ipcRenderer.off(channel, listener)
  },
  removeAll(channel: string): void {
    ipcRenderer.removeAllListeners(channel)
  }
}

/** What the bridge reads: start recording, how many are in flight, and the log. */
const debugIpc = {
  start(): void {
    bridge.started = true
  },
  pending(): number {
    return bridge.inFlight
  },
  take(): IpcCall[] {
    const taken = calls.splice(0, calls.length)
    return taken
  }
}
// --- end ipc wrapper ---

/**
 * The paper half of `window.api`.
 *
 * One subscriber, ever, for the same reason `onChatEvent` has one: a store
 * re-created by a reload would otherwise apply every event twice. The event
 * carries the paper id, so a reader who is looking at another paper drops it.
 */
const papers: PaperApi = {
  list: () => ipc.invoke('paper:list'),
  get: (id: string) => ipc.invoke('paper:get', id),
  import: (paths: string[]) => ipc.invoke('paper:import', paths),
  pickAndImport: () => ipc.invoke('paper:pick'),
  retry: (id: string) => ipc.invoke('paper:retry', id),
  retryBlock: (id: string, blockId: string) => ipc.invoke('paper:retry-block', id, blockId),
  delete: (id: string) => ipc.invoke('paper:delete', id),
  setProjects: (id: string, projectIds: string[]) =>
    ipc.invoke('paper:projects', id, projectIds),
  source: (id: string) => ipc.invoke('paper:source', id),
  // A URL, not a read: the bytes go over `aside://paper`, so a figure is not
  // copied through IPC into a string first.
  assetUrl: (id: string, src: string) =>
    `aside://paper/${encodeURIComponent(id)}/${String(src)
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/')}`,
  onChanged: (listener: (event: PaperEvent) => void) => {
    const handler = (_e: unknown, payload: PaperEvent) => listener(payload)
    ipc.removeAll('papers:changed')
    ipc.on('papers:changed', handler)
    return () => ipc.off('papers:changed', handler)
  },
  mineruKeyStatus: () => ipc.invoke('paper:mineru-status'),
  setMineruKey: (key: string) => ipc.invoke('paper:mineru-key', key)
}

/**
 * The manuscript half of `window.api`.
 *
 * An asset URL is built here rather than in the view so the renderer never
 * concatenates a project-relative path into an address: each segment is
 * encoded, and the main process reads the project id and the manuscript folder
 * back out of it.
 */
const writing: WritingApi = {
  list: (filter) => ipc.invoke('writing:list', filter),
  create: (projectId) => ipc.invoke('writing:create', projectId),
  read: (request) => ipc.invoke('writing:read', request),
  save: (request) => ipc.invoke('writing:save', request),
  saveAsset: (request) => ipc.invoke('writing:asset', request),
  assetUrl: (projectId, folder, src) =>
    `aside://manuscript/${encodeURIComponent(projectId)}/${encodeURIComponent(folder)}/${String(src)
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/')}`,
  probe: (request) => ipc.invoke('writing:probe', request),
  reveal: (request) => ipc.invoke('writing:reveal', request),
  trash: (request) => ipc.invoke('writing:trash', request),
  revealFile: (path: string) => ipc.invoke('writing:reveal-file', path),
  pickReferenceFile: () => ipc.invoke('writing:reference-file'),
  export: (request) => ipc.invoke('writing:export', request),

  // rewrite ------------------------------------------------------------------
  // 改写 is one request and one 取消; the answer is the whole rewritten passage
  // as text, which the editor turns into suggestions and never applies itself.
  rewrite: (request) => ipc.invoke('writing:rewrite', request),
  cancelRewrite: (requestId: string) => ipc.send('writing:rewrite-cancel', requestId),

  // references ---------------------------------------------------------------
  // Three lookups, one per surface: a DOI, a Crossref title search, and the
  // silent autofill after a library paper is cited. 取消 stops whichever one is
  // running under that id; its pending call answers `canceled` on its own.
  lookupReference: (request) => ipc.invoke('writing:reference-doi', request),
  searchReferences: (request) => ipc.invoke('writing:reference-search', request),
  fillReference: (request) => ipc.invoke('writing:reference-fill', request),
  cancelReference: (requestId: string) => ipc.send('writing:reference-cancel', requestId),

  // import & history ---------------------------------------------------------
  // The dialog answers a path, the import reads it: two calls rather than one,
  // so a cancelled dialog is not an import that never finished, and a dropped
  // file takes the same path as a picked one.
  pickDraft: () => ipc.invoke('writing:import-pick'),
  importDraft: (request) => ipc.invoke('writing:import', request),
  listHistory: (request) => ipc.invoke('writing:history-list', request),
  readHistory: (request) => ipc.invoke('writing:history-read', request),
  snapshotHistory: (request) => ipc.invoke('writing:history-snapshot', request)
}

const api: Api = {
  platform: process.platform,
  // A dropped File is backed by a path on disk; only the preload may ask for it.
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  getSettings: () => ipc.invoke('settings:get'),
  saveSettings: (settings: Settings) => ipc.invoke('settings:save', settings),
  keyStatus: (providers: Provider[]) => ipc.invoke('key:status', providers),
  setKey: (provider: Provider, key: string) => ipc.invoke('key:set', provider, key),
  secretAvailable: () => ipc.invoke('secret:available'),
  listSessions: () => ipc.invoke('session:list'),
  usageHistory: () => ipc.invoke('usage:history'),
  loadSession: (id: string) => ipc.invoke('session:load', id),
  saveSession: (session: Session) => ipc.invoke('session:save', session),
  deleteSession: (id: string) => ipc.invoke('session:delete', id),
  listNotes: () => ipc.invoke('notes:list'),
  getNote: (id: string) => ipc.invoke('notes:get', id),
  searchNotes: (query: string) => ipc.invoke('notes:search', query),
  saveNote: (note: Note) => ipc.invoke('notes:save', note),
  deleteNote: (id: string) => ipc.invoke('notes:delete', id),
  modelMeta: (provider: Provider, model: string, refresh = false) =>
    ipc.invoke('model:meta', provider, model, refresh),
  modelCatalog: (provider: Provider) => ipc.invoke('model:catalog', provider),
  cloudAccount: (provider: Provider) => ipc.invoke('cloud:account', provider),
  chat: (request: ChatRequest) => ipc.invoke('chat:start', request),
  approveTool: (requestId: string, callId: string, allow: boolean) =>
    ipc.send('chat:approve', requestId, callId, allow),
  listProjects: () => ipc.invoke('project:list'),
  openProject: () => ipc.invoke('project:add'),
  removeProject: (id: string) => ipc.invoke('project:remove', id),
  readDoc: (request: { projectId: string; path: string }) =>
    ipc.invoke('doc:read', request),
  releaseDoc: (request: { projectId: string; path: string }) =>
    ipc.invoke('doc:release', request),
  listDocDir: (request: { projectId: string; path: string }) =>
    ipc.invoke('doc:list', request),
  indexDocFiles: (request: { projectId: string }) =>
    ipc.invoke('doc:index', request),
  probeDocPaths: (request: { projectId: string; paths: string[] }) =>
    ipc.invoke('doc:probe', request),
  watchDoc: (target: { projectId: string; path: string } | null) =>
    ipc.invoke('doc:watch', target),
  onDocChanged: (listener: (change: { projectId: string; path: string }) => void) => {
    const handler = (_e: unknown, payload: { projectId: string; path: string }) => listener(payload)
    // One subscriber, ever: a re-created store would otherwise apply every
    // change twice. Same rule as onChatEvent.
    ipc.removeAll('doc:changed')
    ipc.on('doc:changed', handler)
    return () => ipc.off('doc:changed', handler)
  },
  suggestTitle: (request: { provider: Provider; model: string; text: string }) =>
    ipc.invoke('session:title', request),
  abort: (requestId: string) => ipc.send('chat:abort', requestId),
  appInfo: () => ipc.invoke('app:info'),
  openLink: (url: string) => ipc.send('link:open', url),
  revealData: () => ipc.invoke('data:reveal'),
  exportSessions: () => ipc.invoke('data:export'),
  clearCapabilityCache: () => ipc.invoke('cache:clear'),
  clearSessions: () => ipc.invoke('session:clear'),
  pickAttachments: () => ipc.invoke('attachment:pick'),
  saveAttachment: (file: AttachmentUpload) => ipc.invoke('attachment:save', file),
  readAttachmentImage: (ref: AttachmentRef) => ipc.invoke('attachment:image', ref),
  openAttachment: (ref: AttachmentRef) => ipc.invoke('attachment:open', ref),
  /**
   * The window is about to close. The renderer flushes what the editor has
   * queued and then answers `writing:left`, which is what lets the close
   * proceed (`createWindow` in the main process owns the handshake).
   */
  onLeaving: (listener: () => Promise<void> | void) => {
    const handler = () => {
      void Promise.resolve(listener()).finally(() => ipc.send('writing:left'))
    }
    ipc.removeAll('writing:leaving')
    ipc.on('writing:leaving', handler)
    return () => ipc.off('writing:leaving', handler)
  },
  onChatEvent: (listener: (event: ChatEvent) => void) => {
    const handler = (_e: unknown, payload: ChatEvent) => listener(payload)
    // One subscriber, ever. boot() subscribes and can run again (the retry
    // button, a dev hot reload re-running App's effect, a re-created store);
    // a second listener would apply every delta twice and garble the answer.
    ipc.removeAll('chat:event')
    ipc.on('chat:event', handler)
    return () => ipc.off('chat:event', handler)
  },
  papers,
  writing,
  // The debug bridge asks whether it may install (only under ASIDE_E2E /
  // ASIDE_DEBUG); the local diagnostics log takes renderer entries (DiagEntry in
  // src/shared/debug.ts — never any content).
  debug: {
    enabled: (): Promise<boolean> => ipc.invoke('debug:enabled'),
    ipc: debugIpc
  },
  diag: {
    report: (entry: unknown) => ipc.send('diag:report', entry),
    export: (): Promise<string | null> => ipc.invoke('diag:export'),
    stats: (): Promise<{ days: number; bytes: number }> => ipc.invoke('diag:stats')
  },
  // e2e only: the harness reads files and answers dialogs. Present in every
  // build because the preload cannot know, and harmless — the channels only
  // exist under ASIDE_E2E.
  e2e: {
    readFile: (path: string) => ipc.invoke('e2e:readFile', path),
    dir: (path: string) => ipc.invoke('e2e:dir', path),
    remove: (path: string) => ipc.invoke('e2e:remove', path),
    trash: () => ipc.invoke('e2e:trash'),
    /** A call whose duration the scenario chooses; resolves with that duration. */
    slow: (ms: number) => ipc.invoke('e2e:slow', ms),
    dialog: (answer: { filePath?: string; paths?: string[] }) =>
      ipc.invoke('e2e:dialog', answer)
  }
}

contextBridge.exposeInMainWorld('api', api)
