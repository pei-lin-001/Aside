import { create } from 'zustand'
import { bootSlice } from './boot'
import { browseSlice, initialRailOpen } from './browse'
import { clampRailWidth, readRailWidth } from '../railWidth'
import { fileSlice } from './file'
import { manuscriptSlice } from './manuscripts'
import { ALL_MANUSCRIPTS } from '../../../shared/writing/manuscripts'
import { modelsSlice } from './models'
import { bindNoticeSink, noticeSlice } from './notice'
import { projectsSlice } from './projects'
import { sessionsSlice } from './sessions'
import { settingsSlice } from './settings'
import { streamSlice } from './stream'
import { threadsSlice } from './threads'
import type { Store } from './types'

const initialState = {
  ready: false,
  settings: null,
  keyStatus: {},
  sessions: [],
  projects: [],
  session: null,
  ownerReturn: null,
  focusThreadId: null,
  view: { kind: 'conversation' } as const,
  openDoc: null,
  docJump: null,
  trails: {},
  openDir: null,
  browser: null,
  quickOpen: false,
  searchOpen: false,
  railOpen: initialRailOpen(),
  railWidth: clampRailWidth(
    readRailWidth(globalThis.localStorage),
    typeof window === 'undefined' ? 1440 : window.innerWidth
  ),
  convoOpen: false,
  runs: {},
  liveSessions: {},
  settingsOpen: false,
  settingsTarget: null,
  settingsProject: null,
  notice: null,
  undo: null,
  modelMeta: {},
  modelMetaError: {},
  catalogs: {},
  catalogError: {},
  accounts: {},
  cacheVersion: 0,
  bootError: null,
  manuscripts: [],
  manuscriptsReady: false,
  manuscriptFilter: ALL_MANUSCRIPTS,
  manuscriptDoc: null,
  manuscriptSave: { state: 'idle' } as const,
  manuscriptImport: null
}

export const useChat = create<Store>()((set, get, api) => ({
  ...initialState,
  ...noticeSlice(set, get, api),
  ...bootSlice(set, get, api),
  ...sessionsSlice(set, get, api),
  ...fileSlice(set, get, api),
  ...browseSlice(set, get, api),
  ...streamSlice(set, get, api),
  ...threadsSlice(set, get, api),
  ...settingsSlice(set, get, api),
  ...modelsSlice(set, get, api),
  ...projectsSlice(set, get, api),
  ...manuscriptSlice(set, get, api)
}))

// `reportError` lives in notice.ts and slices import it, so it cannot import
// `useChat` back without a cycle; hand it the store's setter once here.
bindNoticeSink(useChat.setState)

export { sendBlocker } from '../presets'
