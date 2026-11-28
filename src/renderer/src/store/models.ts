import type { CloudAccount, ModelInfo, ModelMeta } from '../../../shared/types'
import { rawErrorText, reportError } from './notice'
import type { ModelsSlice, SliceCreator } from './types'

const providerRevisions = new Map<string, number>()

const providerRevision = (providerId: string) => providerRevisions.get(providerId) ?? 0
export const bumpProviderRevision = (providerId: string) =>
  providerRevisions.set(providerId, providerRevision(providerId) + 1)

// Components can ask for the same remote answer in the same tick; share it.
export const pendingModelMeta = new Map<string, Promise<ModelMeta | null>>()
export const pendingCatalogs = new Map<string, Promise<void>>()
export const pendingAccounts = new Map<string, Promise<void>>()

export const providerSignature = (provider: {
  id: string
  kind: string
  baseURL: string
  thinking?: { format: string; levels?: string[] }
}) =>
  `${provider.id}:${provider.kind}:${provider.baseURL}:${provider.thinking?.format ?? ''}:${(provider.thinking?.levels ?? []).join('/')}`

export const modelsSlice: SliceCreator<ModelsSlice> = (set, get) => ({
  async ensureModelMeta(providerId, model, refresh = false) {
    const key = `${providerId}:${model}`
    if (!model.trim()) return null
    if (!refresh && key in get().modelMeta) return get().modelMeta[key]
    const pendingKey = refresh ? `${key}:refresh` : key
    const existing = pendingModelMeta.get(pendingKey)
    if (existing) return existing
    const provider = get().settings?.providers.find((item) => item.id === providerId)
    if (!provider) return null
    const signature = providerSignature(provider)
    const revision = providerRevision(providerId)
    let request!: Promise<ModelMeta | null>
    request = (async (): Promise<ModelMeta | null> => {
      try {
        const meta = await window.api.modelMeta(provider, model, refresh)
        if (revision === providerRevision(providerId) && providerSignature(
          get().settings?.providers.find((item) => item.id === providerId) ?? provider
        ) === signature)
          set((state) => ({
            modelMeta: { ...state.modelMeta, [key]: meta },
            modelMetaError: { ...state.modelMetaError, [key]: null }
          }))
        return meta
      } catch (error) {
        if (revision === providerRevision(providerId))
          set((state) => ({
            modelMetaError: { ...state.modelMetaError, [key]: rawErrorText(error) }
          }))
        return null
      } finally {
        if (pendingModelMeta.get(pendingKey) === request) pendingModelMeta.delete(pendingKey)
      }
    })()
    pendingModelMeta.set(pendingKey, request)
    return request
  },

  async ensureCatalog(providerId) {
    if (providerId in get().catalogs) return
    const existing = pendingCatalogs.get(providerId)
    if (existing) return existing
    const provider = get().settings?.providers.find((item) => item.id === providerId)
    if (!provider) return
    const signature = providerSignature(provider)
    const revision = providerRevision(providerId)
    let request!: Promise<void>
    request = (async () => {
      let list: ModelInfo[] | null = null
      let error: string | null = null
      try {
        list = await window.api.modelCatalog(provider)
      } catch (reason) {
        error = rawErrorText(reason)
      }
      if (revision === providerRevision(providerId) && providerSignature(
        get().settings?.providers.find((item) => item.id === providerId) ?? provider
      ) === signature)
        set((state) => ({
          catalogs: { ...state.catalogs, [providerId]: list },
          catalogError: { ...state.catalogError, [providerId]: error }
        }))
      if (pendingCatalogs.get(providerId) === request) pendingCatalogs.delete(providerId)
    })()
    pendingCatalogs.set(providerId, request)
    return request
  },

  refreshCatalog(providerId) {
    bumpProviderRevision(providerId)
    pendingCatalogs.delete(providerId)
    set((state) => {
      const catalogs = { ...state.catalogs }
      const errors = { ...state.catalogError }
      delete catalogs[providerId]
      delete errors[providerId]
      return { catalogs, catalogError: errors }
    })
    void get().ensureCatalog(providerId)
  },

  async ensureAccount(providerId) {
    if (providerId in get().accounts) return
    const existing = pendingAccounts.get(providerId)
    if (existing) return existing
    const provider = get().settings?.providers.find((item) => item.id === providerId)
    if (!provider) return
    const signature = providerSignature(provider)
    const revision = providerRevision(providerId)
    let request!: Promise<void>
    request = (async () => {
      let account: CloudAccount | null = null
      try {
        account = await window.api.cloudAccount(provider)
      } catch {
        // Balance is optional; a failed optional fetch must not block chat.
      }
      if (revision === providerRevision(providerId) && providerSignature(
        get().settings?.providers.find((item) => item.id === providerId) ?? provider
      ) === signature)
        set((state) => ({ accounts: { ...state.accounts, [providerId]: account } }))
      if (pendingAccounts.get(providerId) === request) pendingAccounts.delete(providerId)
    })()
    pendingAccounts.set(providerId, request)
    return request
  },

  async refreshModelMeta(providerId, model) {
    const key = `${providerId}:${model}`
    bumpProviderRevision(providerId)
    pendingModelMeta.delete(`${key}:refresh`)
    set((state) => {
      const errors = { ...state.modelMetaError }
      errors[key] = null
      return { modelMetaError: errors }
    })
    await get().ensureModelMeta(providerId, model, true)
    const error = get().modelMetaError[key]
    if (error) {
      const provider = get().settings?.providers.find((item) => item.id === providerId)
      reportError(
        new Error(error),
        { what: '刷新思考档位', ...(provider ? { provider } : {}) }
      )
    }
  },

  invalidateProvider(providerId) {
    bumpProviderRevision(providerId)
    for (const key of pendingModelMeta.keys())
      if (key.startsWith(`${providerId}:`)) pendingModelMeta.delete(key)
    pendingCatalogs.delete(providerId)
    pendingAccounts.delete(providerId)
    set((state) => ({
      cacheVersion: state.cacheVersion + 1,
      modelMeta: Object.fromEntries(
        Object.entries(state.modelMeta).filter(([key]) => !key.startsWith(`${providerId}:`))
      ),
      modelMetaError: Object.fromEntries(
        Object.entries(state.modelMetaError).filter(([key]) => !key.startsWith(`${providerId}:`))
      ),
      catalogs: Object.fromEntries(
        Object.entries(state.catalogs).filter(([key]) => key !== providerId)
      ),
      catalogError: Object.fromEntries(
        Object.entries(state.catalogError).filter(([key]) => key !== providerId)
      ),
      accounts: Object.fromEntries(
        Object.entries(state.accounts).filter(([key]) => key !== providerId)
      )
    }))
  }
})
