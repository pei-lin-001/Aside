import type { Settings } from '../../../shared/types'
import {
  bumpProviderRevision,
  pendingAccounts,
  pendingCatalogs,
  pendingModelMeta,
  providerSignature
} from './models'
import { reportError } from './notice'
import type { SettingsSlice, SliceCreator } from './types'

const emptySettings: Settings = {
  providers: [],
  presets: [],
  mainPresetId: '',
  branchPresetId: '',
  activeSessionId: null
}

let settingsTimer: number | undefined
let settingsRevision = 0
let settingsSaveQueue: Promise<void> = Promise.resolve()

function scheduleSettingsSave(settings: Settings) {
  window.clearTimeout(settingsTimer)
  const revision = ++settingsRevision
  settingsTimer = window.setTimeout(() => {
    const operation = settingsSaveQueue
      .catch(() => undefined)
      .then(() => window.api.saveSettings(settings))
    settingsSaveQueue = operation
    void operation.catch((error) => {
      if (revision === settingsRevision) reportError(error, { what: '保存设置' })
    })
  }, 350)
}

export const settingsSlice: SliceCreator<SettingsSlice> = (set, get) => ({
  updateSettings(patch) {
    const previous = get().settings ?? emptySettings
    const settings = { ...previous, ...patch }
    const previousProviders = new Map(previous.providers.map((provider) => [provider.id, provider]))
    const staleProviders = settings.providers
      .filter((provider) => {
        const before = previousProviders.get(provider.id)
        return !before || providerSignature(before) !== providerSignature(provider)
      })
      .map((provider) => provider.id)
      .filter((id) => previousProviders.has(id))
    set({ settings })
    if (staleProviders.length) {
      set((state) => {
        const keyStatus = { ...state.keyStatus }
        for (const id of staleProviders) {
          const status = keyStatus[id]
          if (status?.saved)
            keyStatus[id] = {
              ...status,
              usable: false,
              reason: '接口协议或地址已变更，重新保存 Key'
            }
        }
        return { keyStatus }
      })
      for (const id of staleProviders) get().invalidateProvider(id)
    }
    scheduleSettingsSave(settings)
  },

  setSettingsOpen(open) {
    // Re-read the cloud on every open, rather than trusting a stale cache.
    if (!open)
      return set({ settingsOpen: false, settingsTarget: null, settingsProject: null })
    const providerIds = (get().settings?.providers ?? []).map((provider) => provider.id)
    for (const id of providerIds) bumpProviderRevision(id)
    pendingCatalogs.clear()
    pendingAccounts.clear()
    // Bumping a revision discards every in-flight capability result, so the
    // dedupe map holding those promises must not hand the doomed one back.
    pendingModelMeta.clear()
    set((state) => ({
      settingsOpen: true,
      cacheVersion: state.cacheVersion + 1,
      catalogs: {},
      catalogError: {},
      accounts: {}
    }))
  },

  openProviderSettings(providerId) {
    // Same refresh as any other open, then land on the provider that needs a
    // declaration the probe could not learn.
    get().setSettingsOpen(true)
    set({ settingsTarget: providerId })
  },

  openProjectInstructions(projectId) {
    // Same refresh as any other open; the target says which editor to land on,
    // and Settings routes the page from it.
    get().setSettingsOpen(true)
    set({ settingsProject: projectId })
  }
})
