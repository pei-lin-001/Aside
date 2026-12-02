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

/**
 * The paper half of `window.api`.
 *
 * One subscriber, ever, for the same reason `onChatEvent` has one: a store
 * re-created by a reload would otherwise apply every event twice. The event
 * carries the paper id, so a reader who is looking at another paper drops it.
 */
const papers: PaperApi = {
  list: () => ipcRenderer.invoke('paper:list'),
  get: (id: string) => ipcRenderer.invoke('paper:get', id),
  import: (paths: string[]) => ipcRenderer.invoke('paper:import', paths),
  pickAndImport: () => ipcRenderer.invoke('paper:pick'),
  retry: (id: string) => ipcRenderer.invoke('paper:retry', id),
  retryBlock: (id: string, blockId: string) => ipcRenderer.invoke('paper:retry-block', id, blockId),
  delete: (id: string) => ipcRenderer.invoke('paper:delete', id),
  setProjects: (id: string, projectIds: string[]) =>
    ipcRenderer.invoke('paper:projects', id, projectIds),
  source: (id: string) => ipcRenderer.invoke('paper:source', id),
  // A URL, not a read: the bytes go over `aside://paper`, so a figure is not
  // copied through IPC into a string first.
  assetUrl: (id: string, src: string) =>
    `aside://paper/${encodeURIComponent(id)}/${String(src)
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/')}`,
  onChanged: (listener: (event: PaperEvent) => void) => {
    const handler = (_e: unknown, payload: PaperEvent) => listener(payload)
    ipcRenderer.removeAllListeners('papers:changed')
    ipcRenderer.on('papers:changed', handler)
    return () => ipcRenderer.off('papers:changed', handler)
  },
  mineruKeyStatus: () => ipcRenderer.invoke('paper:mineru-status'),
  setMineruKey: (key: string) => ipcRenderer.invoke('paper:mineru-key', key)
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
  list: (filter) => ipcRenderer.invoke('writing:list', filter),
  create: (projectId) => ipcRenderer.invoke('writing:create', projectId),
  read: (request) => ipcRenderer.invoke('writing:read', request),
  save: (request) => ipcRenderer.invoke('writing:save', request),
  saveAsset: (request) => ipcRenderer.invoke('writing:asset', request),
  assetUrl: (projectId, folder, src) =>
    `aside://manuscript/${encodeURIComponent(projectId)}/${encodeURIComponent(folder)}/${String(src)
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/')}`,
  probe: (request) => ipcRenderer.invoke('writing:probe', request),
  reveal: (request) => ipcRenderer.invoke('writing:reveal', request),
  trash: (request) => ipcRenderer.invoke('writing:trash', request),
  revealFile: (path: string) => ipcRenderer.invoke('writing:reveal-file', path),
  pickReferenceFile: () => ipcRenderer.invoke('writing:reference-file'),
  export: (request) => ipcRenderer.invoke('writing:export', request),

  // rewrite ------------------------------------------------------------------
  // 改写 is one request and one 取消; the answer is the whole rewritten passage
  // as text, which the editor turns into suggestions and never applies itself.
  rewrite: (request) => ipcRenderer.invoke('writing:rewrite', request),
  cancelRewrite: (requestId: string) => ipcRenderer.send('writing:rewrite-cancel', requestId),

  // references ---------------------------------------------------------------
  // Three lookups, one per surface: a DOI, a Crossref title search, and the
  // silent autofill after a library paper is cited. 取消 stops whichever one is
  // running under that id; its pending call answers `canceled` on its own.
  lookupReference: (request) => ipcRenderer.invoke('writing:reference-doi', request),
  searchReferences: (request) => ipcRenderer.invoke('writing:reference-search', request),
  fillReference: (request) => ipcRenderer.invoke('writing:reference-fill', request),
  cancelReference: (requestId: string) => ipcRenderer.send('writing:reference-cancel', requestId),

  // import & history ---------------------------------------------------------
  // The dialog answers a path, the import reads it: two calls rather than one,
  // so a cancelled dialog is not an import that never finished, and a dropped
  // file takes the same path as a picked one.
  pickDraft: () => ipcRenderer.invoke('writing:import-pick'),
  importDraft: (request) => ipcRenderer.invoke('writing:import', request),
  listHistory: (request) => ipcRenderer.invoke('writing:history-list', request),
  readHistory: (request) => ipcRenderer.invoke('writing:history-read', request),
  snapshotHistory: (request) => ipcRenderer.invoke('writing:history-snapshot', request)
}

const api: Api = {
  platform: process.platform,
  // A dropped File is backed by a path on disk; only the preload may ask for it.
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings: Settings) => ipcRenderer.invoke('settings:save', settings),
  keyStatus: (providers: Provider[]) => ipcRenderer.invoke('key:status', providers),
  setKey: (provider: Provider, key: string) => ipcRenderer.invoke('key:set', provider, key),
  secretAvailable: () => ipcRenderer.invoke('secret:available'),
  listSessions: () => ipcRenderer.invoke('session:list'),
  usageHistory: () => ipcRenderer.invoke('usage:history'),
  loadSession: (id: string) => ipcRenderer.invoke('session:load', id),
  saveSession: (session: Session) => ipcRenderer.invoke('session:save', session),
  deleteSession: (id: string) => ipcRenderer.invoke('session:delete', id),
  listNotes: () => ipcRenderer.invoke('notes:list'),
  getNote: (id: string) => ipcRenderer.invoke('notes:get', id),
  searchNotes: (query: string) => ipcRenderer.invoke('notes:search', query),
  saveNote: (note: Note) => ipcRenderer.invoke('notes:save', note),
  deleteNote: (id: string) => ipcRenderer.invoke('notes:delete', id),
  modelMeta: (provider: Provider, model: string, refresh = false) =>
    ipcRenderer.invoke('model:meta', provider, model, refresh),
  modelCatalog: (provider: Provider) => ipcRenderer.invoke('model:catalog', provider),
  cloudAccount: (provider: Provider) => ipcRenderer.invoke('cloud:account', provider),
  chat: (request: ChatRequest) => ipcRenderer.invoke('chat:start', request),
  approveTool: (requestId: string, callId: string, allow: boolean) =>
    ipcRenderer.send('chat:approve', requestId, callId, allow),
  listProjects: () => ipcRenderer.invoke('project:list'),
  openProject: () => ipcRenderer.invoke('project:add'),
  removeProject: (id: string) => ipcRenderer.invoke('project:remove', id),
  readDoc: (request: { projectId: string; path: string }) =>
    ipcRenderer.invoke('doc:read', request),
  releaseDoc: (request: { projectId: string; path: string }) =>
    ipcRenderer.invoke('doc:release', request),
  listDocDir: (request: { projectId: string; path: string }) =>
    ipcRenderer.invoke('doc:list', request),
  indexDocFiles: (request: { projectId: string }) =>
    ipcRenderer.invoke('doc:index', request),
  probeDocPaths: (request: { projectId: string; paths: string[] }) =>
    ipcRenderer.invoke('doc:probe', request),
  watchDoc: (target: { projectId: string; path: string } | null) =>
    ipcRenderer.invoke('doc:watch', target),
  onDocChanged: (listener: (change: { projectId: string; path: string }) => void) => {
    const handler = (_e: unknown, payload: { projectId: string; path: string }) => listener(payload)
    // One subscriber, ever: a re-created store would otherwise apply every
    // change twice. Same rule as onChatEvent.
    ipcRenderer.removeAllListeners('doc:changed')
    ipcRenderer.on('doc:changed', handler)
    return () => ipcRenderer.off('doc:changed', handler)
  },
  suggestTitle: (request: { provider: Provider; model: string; text: string }) =>
    ipcRenderer.invoke('session:title', request),
  abort: (requestId: string) => ipcRenderer.send('chat:abort', requestId),
  appInfo: () => ipcRenderer.invoke('app:info'),
  openLink: (url: string) => ipcRenderer.send('link:open', url),
  revealData: () => ipcRenderer.invoke('data:reveal'),
  exportSessions: () => ipcRenderer.invoke('data:export'),
  clearCapabilityCache: () => ipcRenderer.invoke('cache:clear'),
  clearSessions: () => ipcRenderer.invoke('session:clear'),
  pickAttachments: () => ipcRenderer.invoke('attachment:pick'),
  saveAttachment: (file: AttachmentUpload) => ipcRenderer.invoke('attachment:save', file),
  readAttachmentImage: (ref: AttachmentRef) => ipcRenderer.invoke('attachment:image', ref),
  openAttachment: (ref: AttachmentRef) => ipcRenderer.invoke('attachment:open', ref),
  /**
   * The window is about to close. The renderer flushes what the editor has
   * queued and then answers `writing:left`, which is what lets the close
   * proceed (`createWindow` in the main process owns the handshake).
   */
  onLeaving: (listener: () => Promise<void> | void) => {
    const handler = () => {
      void Promise.resolve(listener()).finally(() => ipcRenderer.send('writing:left'))
    }
    ipcRenderer.removeAllListeners('writing:leaving')
    ipcRenderer.on('writing:leaving', handler)
    return () => ipcRenderer.off('writing:leaving', handler)
  },
  onChatEvent: (listener: (event: ChatEvent) => void) => {
    const handler = (_e: unknown, payload: ChatEvent) => listener(payload)
    // One subscriber, ever. boot() subscribes and can run again (the retry
    // button, a dev hot reload re-running App's effect, a re-created store);
    // a second listener would apply every delta twice and garble the answer.
    ipcRenderer.removeAllListeners('chat:event')
    ipcRenderer.on('chat:event', handler)
    return () => ipcRenderer.off('chat:event', handler)
  },
  papers,
  writing,
  // The debug bridge asks whether it may install (only under ASIDE_E2E /
  // ASIDE_DEBUG); the local diagnostics log takes renderer entries (DiagEntry in
  // src/shared/debug.ts — never any content).
  debug: {
    enabled: (): Promise<boolean> => ipcRenderer.invoke('debug:enabled')
  },
  diag: {
    report: (entry: unknown) => ipcRenderer.send('diag:report', entry)
  },
  // e2e only: the harness reads files and answers dialogs. Present in every
  // build because the preload cannot know, and harmless — the channels only
  // exist under ASIDE_E2E.
  e2e: {
    readFile: (path: string) => ipcRenderer.invoke('e2e:readFile', path),
    dir: (path: string) => ipcRenderer.invoke('e2e:dir', path),
    remove: (path: string) => ipcRenderer.invoke('e2e:remove', path),
    trash: () => ipcRenderer.invoke('e2e:trash'),
    dialog: (answer: { filePath?: string; paths?: string[] }) =>
      ipcRenderer.invoke('e2e:dialog', answer)
  }
}

contextBridge.exposeInMainWorld('api', api)
