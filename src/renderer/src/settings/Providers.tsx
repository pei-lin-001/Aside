import { useEffect, useRef, useState } from 'react'
import type { Provider, ProviderKind, ThinkingFormat } from '../../../shared/types'
import { catalogEntry, catalogEntryById, catalogGroups } from '../../../shared/providerCatalog'
import {
  defaultThinkingFormat,
  hasAddressPlaceholder,
  isLoopbackBaseURL,
  thinkingFormatOf
} from '../../../shared/providerConfig'
import { askConfirm } from '../Confirm'
import { useDismiss } from '../dismiss'
import { Icon } from '../icons/Icon'
import { ProviderAccount } from '../ProviderAccount'
import { Select } from '../Select'
import { uid } from '../session'
import { useChat } from '../store'
import { Field, Fold } from './Fold'
import {
  CUSTOM_PROVIDER,
  KEY_STATE_LABELS,
  KIND_LABELS,
  STOCK_URLS,
  THINKING_FORMAT_LABELS,
  hostOf,
  keyRequired,
  keyState,
  needsKey,
  providerFromCatalog,
  providerFromTemplate,
  thinkingFormatEditable,
  thinkingLevelsEditable
} from './providerView'

const KINDS = (Object.keys(KIND_LABELS) as ProviderKind[]).map((value) => ({
  value,
  label: KIND_LABELS[value]
}))

const isStockURL = (url: string) => !url.trim() || Object.values(STOCK_URLS).includes(url.trim())

/** Anchor each provider row so another surface can open and reveal it. */
const foldId = (providerId: string) => `provider-${providerId}`

export function ProvidersPage() {
  const settings = useChat((s) => s.settings)
  const keyStatus = useChat((s) => s.keyStatus)
  const update = useChat((s) => s.updateSettings)
  const notify = useChat((s) => s.notify)
  const notifyError = useChat((s) => s.notifyError)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [secretAvailable, setSecretAvailable] = useState(true)
  const target = useChat((s) => s.settingsTarget)
  const [openId, setOpenId] = useState<string | null>(target)
  const [picking, setPicking] = useState(false)
  const [query, setQuery] = useState('')
  // The template list is a panel, not an accordion: it replaces the add button
  // while it is open, so a press elsewhere and Escape close it like any popover.
  const addButton = useRef<HTMLButtonElement>(null)
  const picker = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.api.secretAvailable().then(setSecretAvailable).catch(() => setSecretAvailable(false))
  }, [])

  // Reached from the composer's 设置档位: unfold the row, then bring it into view
  // once the body has been laid out.
  useEffect(() => {
    if (!target) return
    setOpenId(target)
    const frame = requestAnimationFrame(() => {
      document.getElementById(foldId(target))?.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [target])

  if (!settings) return null

  const setProvider = (id: string, patch: Partial<Provider>) =>
    update({ providers: settings.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) })

  /** A new key changes what the server will tell us about its models. */
  const forgetMeta = (id: string) => useChat.getState().invalidateProvider(id)

  const saveKey = async (provider: Provider) => {
    const key = drafts[provider.id]?.trim() ?? ''
    if (!key) {
      notify('先输入 API key', { kind: 'error' })
      return
    }
    try {
      await window.api.setKey(provider, key)
      setDrafts((prev) => ({ ...prev, [provider.id]: '' }))
      useChat.setState({ keyStatus: await window.api.keyStatus(settings.providers) })
      forgetMeta(provider.id)
    } catch (error) {
      notifyError(error, { what: '保存 Key', provider })
    }
  }

  const clearKey = async (provider: Provider) => {
    // The stored secret is unrecoverable; every other destructive action confirms.
    const yes = await askConfirm({
      title: `移除「${provider.name}」的 API key？`,
      detail: '移除后要重新粘贴，才能再连上这个供应商。'
    })
    if (!yes) return
    try {
      await window.api.setKey(provider, '')
      useChat.setState({ keyStatus: await window.api.keyStatus(settings.providers) })
      forgetMeta(provider.id)
    } catch (error) {
      notifyError(error, { what: '移除 Key', provider })
    }
  }

  const removeProvider = async (provider: Provider) => {
    const used = settings.presets.filter((p) => p.providerId === provider.id)
    const yes = await askConfirm({
      title: `删除供应商「${provider.name}」？`,
      detail: used.length
        ? `${used.length} 个预设会改指第一个剩下的供应商，模型与思考档位清空；对应的 API key 一并删除。`
        : '对应的 API key 会一起删除。',
      confirmLabel: '删除'
    })
    if (!yes) return
    try {
      await window.api.setKey(provider, '')
      const rest = settings.providers.filter((p) => p.id !== provider.id)
      const fallback = rest[0]?.id ?? ''
      update({
        providers: rest,
        presets: used.length
          ? settings.presets.map((preset) =>
              preset.providerId === provider.id
                ? { ...preset, providerId: fallback, model: '', thinking: '' }
                : preset
            )
          : settings.presets
      })
      setOpenId(null)
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[provider.id]
        return next
      })
      useChat.setState((state) => {
        const next = { ...state.keyStatus }
        delete next[provider.id]
        return { keyStatus: next }
      })
      forgetMeta(provider.id)
    } catch (error) {
      notifyError(error, { what: '删除供应商', provider })
    }
  }

  const closePicker = () => {
    setPicking(false)
    setQuery('')
  }

  const add = (provider: Provider) => {
    update({ providers: [...settings.providers, provider] })
    closePicker()
    // Open it straight away: the next step is pasting the key.
    setOpenId(provider.id)
  }

  const addFromCatalog = (entryId: string) => {
    const entry = catalogEntryById(entryId)
    if (entry) add(providerFromCatalog(entry, uid()))
  }

  const addCustom = () => add(providerFromTemplate(CUSTOM_PROVIDER, uid()))

  useDismiss({
    open: picking,
    setOpen: (next) => {
      if (!next) closePicker()
    },
    trigger: addButton,
    panel: picker
  })

  return (
    <>
      <section className="sheet-section">
        <h3>供应商</h3>
        {!secretAvailable && (
          <p className="settings-warning">
            系统安全存储不可用，当前不能保存 API key。请启用钥匙串或系统凭据存储。
          </p>
        )}
        <div className="fold-list">
          {settings.providers.map((provider) => {
            const state = keyState(keyStatus[provider.id])
            const status = keyStatus[provider.id]
            const open = openId === provider.id
            const insecure =
              provider.baseURL.trim().toLowerCase().startsWith('http://') &&
              !isLoopbackBaseURL(provider.baseURL)
            return (
              <Fold
                key={provider.id}
                elementId={foldId(provider.id)}
                open={open}
                onToggle={() => setOpenId(open ? null : provider.id)}
                summary={
                  <>
                    <span className="sum-main">
                      <span className="sum-name">{provider.name || '未命名'}</span>
                      <span className="sum-meta">
                        {KIND_LABELS[provider.kind]} · {hostOf(provider.baseURL)}
                      </span>
                    </span>
                    {/* A local endpoint takes no key, so there is no state to
                        report: a dot and 「未填 Key」 would ask for something
                        the provider does not want. */}
                    {keyRequired(provider) && (
                      <span className={`key-state is-${state}`}>
                        <span className="key-dot" aria-hidden="true" />
                        {KEY_STATE_LABELS[state]}
                      </span>
                    )}
                  </>
                }
              >
                <div className="form-grid">
                  <Field label="名称">
                    <input
                      className="in"
                      aria-label={`${provider.name} 的名称`}
                      value={provider.name}
                      onChange={(event) => setProvider(provider.id, { name: event.target.value })}
                    />
                  </Field>
                  <Field label="协议" plain>
                    <Select
                      ariaLabel={`${provider.name} 的协议`}
                      value={provider.kind}
                      options={KINDS}
                      onChange={(value) => {
                        const kind = value as ProviderKind
                        const levels = provider.thinking?.levels
                        // An address nobody edited follows the protocol; a typed one stays.
                        // A protocol with a fixed thinking dialect cannot inherit another's.
                        setProvider(provider.id, {
                          kind,
                          ...(isStockURL(provider.baseURL) ? { baseURL: STOCK_URLS[kind] } : {}),
                          ...(provider.thinking && !thinkingFormatEditable(kind)
                            ? {
                                thinking: {
                                  format: defaultThinkingFormat(kind),
                                  ...(levels?.length ? { levels } : {})
                                }
                              }
                            : {})
                        })
                      }}
                    />
                  </Field>
                  <Field
                    label="地址"
                    wide
                    hint={
                      hasAddressPlaceholder(provider.baseURL) ? '地址里还有 <…>' : undefined
                    }
                  >
                    <input
                      className="in"
                      aria-label={`${provider.name} 的地址`}
                      value={provider.baseURL}
                      placeholder="https://api.example.com/v1"
                      spellCheck={false}
                      onChange={(event) => setProvider(provider.id, { baseURL: event.target.value })}
                    />
                  </Field>
                  {insecure && (
                    <p className="settings-warning is-wide">
                      此地址使用 HTTP，API key 与对话内容会明文经过网络。请只在可信局域网中使用。
                    </p>
                  )}
                  <Field
                    label="API Key"
                    wide
                    plain
                    hint={
                      !needsKey(provider)
                        ? '无需 Key'
                        : status?.reason && (
                            <span className={state === 'ok' ? '' : 'is-warn'}>{status.reason}</span>
                          )
                    }
                  >
                    <span className="key-row">
                      <input
                        className="in"
                        type="password"
                        aria-label={`${provider.name} 的 API key`}
                        autoComplete="off"
                        value={drafts[provider.id] ?? ''}
                        placeholder={
                          state === 'ok'
                            ? '已保存'
                            : state === 'stale'
                              ? 'Key 不可用'
                              : '粘贴 API key'
                        }
                        onChange={(event) =>
                          setDrafts((prev) => ({ ...prev, [provider.id]: event.target.value }))
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => void saveKey(provider)}
                      >
                        {status?.saved ? '更新' : '保存'}
                      </button>
                      {status?.saved && (
                        <button
                          type="button"
                          className="btn btn-quiet"
                          onClick={() => void clearKey(provider)}
                        >
                          移除 Key
                        </button>
                      )}
                    </span>
                  </Field>
                  {catalogEntry(provider)?.zdr && (
                    <Field label="零数据保留" plain>
                      <button
                        type="button"
                        role="switch"
                        className="switch"
                        aria-checked={provider.zdr === true}
                        aria-label={`${provider.name} 的零数据保留`}
                        onClick={() => setProvider(provider.id, { zdr: !provider.zdr })}
                      />
                    </Field>
                  )}
                  {thinkingLevelsEditable(provider) && (
                    <>
                      {thinkingFormatEditable(provider.kind) && (
                        <Field label="思考格式" plain>
                          <Select
                            ariaLabel={`${provider.name} 的思考格式`}
                            value={thinkingFormatOf(provider)}
                            options={THINKING_FORMAT_LABELS}
                            onChange={(format) =>
                              setProvider(provider.id, {
                                thinking: {
                                  format: format as ThinkingFormat,
                                  ...(provider.thinking?.levels?.length
                                    ? { levels: provider.thinking.levels }
                                    : {})
                                }
                              })
                            }
                          />
                        </Field>
                      )}
                      <Field label="可选档位">
                        <input
                          className="in"
                          aria-label={`${provider.name} 的可选档位`}
                          value={(provider.thinking?.levels ?? []).join(', ')}
                          placeholder="low, medium, high"
                          spellCheck={false}
                          onChange={(event) =>
                            setProvider(provider.id, {
                              thinking: {
                                format: thinkingFormatEditable(provider.kind)
                                  ? thinkingFormatOf(provider)
                                  : defaultThinkingFormat(provider.kind),
                                levels: event.target.value
                                  .split(',')
                                  .map((level) => level.trim())
                                  .filter(Boolean)
                              }
                            })
                          }
                        />
                      </Field>
                    </>
                  )}
                </div>
                <ProviderAccount providerId={provider.id} />
                <div className="fold-foot">
                  <button
                    type="button"
                    className="btn btn-danger-quiet"
                    onClick={() => void removeProvider(provider)}
                  >
                    <Icon name="trash" size="sm" />
                    删除供应商
                  </button>
                </div>
              </Fold>
            )
          })}
        </div>

        {picking ? (
          <div
            ref={picker}
            className="template-picker"
            role="group"
            aria-label="选择一个供应商"
          >
            <div className="template-head">
              <span className="search-field template-search">
                <Icon name="search" size="sm" />
                <input
                  className="in"
                  placeholder="搜索"
                  aria-label="搜索供应商"
                  autoFocus
                  value={query}
                  spellCheck={false}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </span>
              <button type="button" className="btn btn-quiet" onClick={closePicker}>
                取消
              </button>
            </div>
            <div className="catalog-list">
              {catalogGroups(query).map((group) => (
                <div className="catalog-group" key={group.id}>
                  <div className="catalog-group-name">{group.label}</div>
                  <div className="template-grid">
                    {group.providers.map((entry) => (
                      <button
                        type="button"
                        key={entry.id}
                        className="template"
                        onClick={() => addFromCatalog(entry.id)}
                      >
                        <span className="template-name">{entry.name}</span>
                        <span className="template-hint">{hostOf(entry.baseURL)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <div className="template-grid catalog-custom">
                <button type="button" className="template" onClick={addCustom}>
                  <span className="template-name">{CUSTOM_PROVIDER.label}</span>
                  <span className="template-hint">{CUSTOM_PROVIDER.hint}</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <button
            ref={addButton}
            type="button"
            className="btn-add"
            aria-expanded={picking}
            onClick={() => (picking ? closePicker() : setPicking(true))}
          >
            <Icon name="plus" size="sm" />
            添加供应商
          </button>
        )}
      </section>
    </>
  )
}
