import { contextBridge, ipcRenderer } from 'electron'
import type {
  Api,
  AttachmentRef,
  AttachmentUpload,
  ChatEvent,
  ChatRequest,
  Note,
  Provider,
  Session,
  Settings
} from '../shared/types'

const api: Api = {
  platform: process.platform,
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
  onChatEvent: (listener: (event: ChatEvent) => void) => {
    const handler = (_e: unknown, payload: ChatEvent) => listener(payload)
    // One subscriber, ever. boot() subscribes and can run again (the retry
    // button, a dev hot reload re-running App's effect, a re-created store);
    // a second listener would apply every delta twice and garble the answer.
    ipcRenderer.removeAllListeners('chat:event')
    ipcRenderer.on('chat:event', handler)
    return () => ipcRenderer.off('chat:event', handler)
  }
}

contextBridge.exposeInMainWorld('api', api)
