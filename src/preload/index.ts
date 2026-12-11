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
  ShortcutAction,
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

  rewrite: (request) => ipcRenderer.invoke('writing:rewrite', request),
  cancelRewrite: (requestId: string) => ipcRenderer.send('writing:rewrite-cancel', requestId),

  lookupReference: (request) => ipcRenderer.invoke('writing:reference-doi', request),
  searchReferences: (request) => ipcRenderer.invoke('writing:reference-search', request),
  fillReference: (request) => ipcRenderer.invoke('writing:reference-fill', request),
  cancelReference: (requestId: string) => ipcRenderer.send('writing:reference-cancel', requestId),

  pickDraft: () => ipcRenderer.invoke('writing:import-pick'),
  importDraft: (request) => ipcRenderer.invoke('writing:import', request),
  listHistory: (request) => ipcRenderer.invoke('writing:history-list', request),
  readHistory: (request) => ipcRenderer.invoke('writing:history-read', request),
  snapshotHistory: (request) => ipcRenderer.invoke('writing:history-snapshot', request)
}

const api: Api = {
  platform: process.platform,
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
  renameSession: (id: string, title: string) =>
    ipcRenderer.invoke('session:rename', id, title),
  setPinned: (id: string, pinned: boolean) => ipcRenderer.invoke('session:pin', id, pinned),
  moveSession: (id: string, projectId: string | null) =>
    ipcRenderer.invoke('session:move', id, projectId),
  deleteSession: (id: string) => ipcRenderer.invoke('session:delete', id),
  restoreSession: (id: string) => ipcRenderer.invoke('session:restore', id),
  searchSessions: (query: string) => ipcRenderer.invoke('session:search', query),
  onSearchToggle: (listener: () => void) => {
    // One subscriber, ever: boot can run again (a reload, a retried boot), and a
    // second listener would open the overlay twice for one press of the menu.
    const handler = () => listener()
    ipcRenderer.removeAllListeners('search:toggle')
    ipcRenderer.on('search:toggle', handler)
    return () => ipcRenderer.off('search:toggle', handler)
  },
  onShortcut: (listener: (action: ShortcutAction) => void) => {
    const handler = (_e: unknown, action: ShortcutAction) => listener(action)
    // Two owners (the app-wide router and the find bar) listen at once, so each
    // removes only its own handler.
    ipcRenderer.on('shortcut:action', handler)
    return () => ipcRenderer.off('shortcut:action', handler)
  },
  listDrafts: () => ipcRenderer.invoke('drafts:list'),
  // A closing window cannot await a handler; the main process queues the write.
  saveDrafts: (drafts) => ipcRenderer.send('drafts:save', drafts),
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
  saveProjectInstructions: (id: string, instructions: string) =>
    ipcRenderer.invoke('project:instructions', id, instructions),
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
  importSessions: () => ipcRenderer.invoke('data:import'),
  exportSessionMarkdown: (id: string) => ipcRenderer.invoke('session:markdown', id),
  openLogs: () => ipcRenderer.invoke('data:open-logs'),
  logError: (entry: { source: string; message: string; stack?: string }) =>
    ipcRenderer.send('log:error', entry),
  clearCapabilityCache: () => ipcRenderer.invoke('cache:clear'),
  clearSessions: () => ipcRenderer.invoke('session:clear'),
  pickAttachments: () => ipcRenderer.invoke('attachment:pick'),
  saveAttachment: (file: AttachmentUpload) => ipcRenderer.invoke('attachment:save', file),
  readAttachmentImage: (ref: AttachmentRef) => ipcRenderer.invoke('attachment:image', ref),
  openAttachment: (ref: AttachmentRef) => ipcRenderer.invoke('attachment:open', ref),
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
  onLeaving: (listener) => {
    const handler = () => {
      void Promise.resolve(listener()).finally(() => ipcRenderer.send('writing:left'))
    }
    ipcRenderer.removeAllListeners('writing:leaving')
    ipcRenderer.on('writing:leaving', handler)
    return () => ipcRenderer.off('writing:leaving', handler)
  },
  // Only the e2e build gets this flag: the renderer then installs a hook that
  // raises a real uncaught error, and the scenario checks it reached the log.
  ...(process.env.ASIDE_E2E === '1'
    ? {
        e2e: {
          readFile: (path: string) => ipcRenderer.invoke('e2e:readFile', path),
          dir: (path: string) => ipcRenderer.invoke('e2e:dir', path),
          remove: (path: string) => ipcRenderer.invoke('e2e:remove', path),
          trash: () => ipcRenderer.invoke('e2e:trash'),
          slow: (ms: number) => ipcRenderer.invoke('e2e:slow', ms),
          dialog: (answer: { filePath?: string; paths?: string[] }) =>
            ipcRenderer.invoke('e2e:dialog', answer)
        }
      }
    : {})
}

contextBridge.exposeInMainWorld('api', api)
