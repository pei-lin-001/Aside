import { useEffect, useState } from 'react'
import type { Preset, Provider, ThinkingFormat } from '../../shared/types'
import { isLoopbackBaseURL, thinkingFormatOf } from '../../shared/providerConfig'
import { askConfirm } from './Confirm'
import { ModelField } from './ModelField'
import { ProviderAccount } from './ProviderAccount'
import { Select } from './Select'
import { ThinkSelect } from './ThinkSelect'
import { uid } from './session'
import { useChat } from './store'

/** One entry per way of reaching a model; the address comes with it. */
const CONNECTIONS = [
  { value: 'ollama-cloud', label: 'Ollama Cloud', kind: 'ollama', name: 'Ollama Cloud', baseURL: 'https://ollama.com' },
  { value: 'ollama', label: 'Ollama 本机', kind: 'ollama', name: 'Ollama (本机)', baseURL: 'http://localhost:11434' },
  { value: 'openai', label: 'OpenAI 兼容', kind: 'openai', name: 'OpenAI', baseURL: 'https://api.openai.com/v1' },
  { value: 'anthropic', label: 'Anthropic', kind: 'anthropic', name: 'Anthropic', baseURL: 'https://api.anthropic.com/v1' }
] as const

const STOCK_NAMES = ['新供应商', ...CONNECTIONS.map((item) => item.name)]

/** How a compatible endpoint expects thinking to be written into the request. */
const THINKING_FORMATS: { value: ThinkingFormat; label: string }[] = [
  { value: 'reasoning_effort', label: '思考强度' },
  { value: 'qwen', label: 'Qwen' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'none', label: '不支持' }
]

/** Ollama Cloud and a local daemon speak one protocol, differ only in address. */
const connectionOf = (provider: Provider) => {
  if (provider.kind !== 'ollama') return provider.kind
  try {
    return new URL(provider.baseURL).origin === 'https://ollama.com'
      ? 'ollama-cloud'
      : 'ollama'
  } catch {
    return 'ollama'
  }
}

export function Settings() {
  const open = useChat((s) => s.settingsOpen)
  const setOpen = useChat((s) => s.setSettingsOpen)
  const settings = useChat((s) => s.settings)
  const keyStatus = useChat((s) => s.keyStatus)
  const update = useChat((s) => s.updateSettings)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [secretAvailable, setSecretAvailable] = useState(true)

  useEffect(() => {
    void window.api.secretAvailable().then(setSecretAvailable).catch(() => setSecretAvailable(false))
  }, [])

  // Declared before the early return: a hook after it changes the hook count
  // when the sheet opens, and React unmounts the whole app.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  if (!open || !settings) return null

  const setProvider = (id: string, patch: Partial<Provider>) =>
    update({
      providers: settings.providers.map((p) => (p.id === id ? { ...p, ...patch } : p))
    })

  // Keep the text as typed ("0.9", "0.") and only commit a usable number —
  // rebuilding the value from Number() eats the dot and silently sends 9.
  const updateTemperature = (id: string, text: string) => {
    setDrafts((current) => ({ ...current, [`temp:${id}`]: text }))
    const value = Number(text)
    if (text.trim() && Number.isFinite(value) && value >= 0 && value <= 2)
      setPreset(id, { temperature: value })
  }
  const setPreset = (id: string, patch: Partial<Preset>) => {
    const current = settings.presets.find((preset) => preset.id === id)
    if (!current) return
    const next = { ...patch }
    if (patch.providerId !== undefined && patch.providerId !== current.providerId) {
      next.model = ''
      next.thinking = ''
    } else if (patch.model !== undefined && patch.model !== current.model) {
      next.thinking = ''
    }
    update({ presets: settings.presets.map((p) => (p.id === id ? { ...p, ...next } : p)) })
  }

  /** A new key changes what the server will tell us about its models. */
  const forgetMeta = (id: string) => useChat.getState().invalidateProvider(id)

  const saveKey = async (provider: Provider) => {
    const key = drafts[provider.id]?.trim() ?? ''
    if (!key) {
      useChat.setState({ notice: '先输入 API key。' })
      return
    }
    try {
      await window.api.setKey(provider, key)
      setDrafts((prev) => ({ ...prev, [provider.id]: '' }))
      useChat.setState({
        keyStatus: await window.api.keyStatus(settings.providers)
      })
      forgetMeta(provider.id)
    } catch (error) {
      useChat.setState({
        notice: `API key 保存失败：${error instanceof Error ? error.message : String(error)}`
      })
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
      useChat.setState({
        notice: `API key 移除失败：${error instanceof Error ? error.message : String(error)}`
      })
    }
  }

  const removeProvider = async (provider: Provider) => {
    const used = settings.presets.filter((p) => p.providerId === provider.id)
    const yes = await askConfirm({
      title: `删除供应商「${provider.name}」？`,
      detail: used.length
        ? `${used.length} 个预设会改指第一个剩下的供应商，模型与思考档位清空。`
        : '对应的 API key 会一起删除。'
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
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[provider.id]
        return next
      })
      useChat.setState((state) => {
        const keyStatus = { ...state.keyStatus }
        delete keyStatus[provider.id]
        return { keyStatus }
      })
      forgetMeta(provider.id)
    } catch (error) {
      useChat.setState({
        notice: `删除供应商失败：${error instanceof Error ? error.message : String(error)}`
      })
    }
  }

  return (
    <div className="scrim" onClick={() => setOpen(false)}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label="模型与设置"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sheet-head">
          <h2>模型与设置</h2>
          <button className="close" onClick={() => setOpen(false)} aria-label="关闭设置">
            ×
          </button>
        </header>

        <div className="sheet-scroll">
        <section className="sheet-section">
          <h3>预设</h3>
          <div className="group">
            <div className="group-head preset-grid">
              <span>名称</span>
              <span>供应商</span>
              <span>模型</span>
              <span className="in-num">温度</span>
              <span className="in-num">上下文</span>
              <span>思考</span>
              <span />
            </div>
            {settings.presets.map((preset) => (
              <div className="group-cell preset-grid" key={preset.id}>
                <input
                  className="in"
                  value={preset.name}
                  aria-label="预设名"
                  onChange={(event) => setPreset(preset.id, { name: event.target.value })}
                />
                <Select
                  ariaLabel={`${preset.name} 使用的供应商`}
                  value={preset.providerId}
                  options={settings.providers.map((provider) => ({
                    value: provider.id,
                    label: provider.name
                  }))}
                  onChange={(providerId) => setPreset(preset.id, { providerId })}
                />
                <ModelField
                  providerId={preset.providerId}
                  value={preset.model}
                  ariaLabel="模型 id"
                  onChange={(model) => setPreset(preset.id, { model })}
                />
                <input
                  className="in in-num"
                  type="text"
                  inputMode="decimal"
                  value={drafts[`temp:${preset.id}`] ?? String(preset.temperature)}
                  aria-label="温度"
                  onChange={(event) => updateTemperature(preset.id, event.target.value)}
                  onBlur={() => {
                    // Typing "0." is a valid intermediate state; the committed
                    // number is what the request uses, so resync the text here.
                    setDrafts(({ [`temp:${preset.id}`]: _drop, ...rest }) => rest)
                  }}
                />
                <input
                  className="in in-num"
                  type="number"
                  step="1000"
                  min="0"
                  value={preset.contextLimit || ''}
                  placeholder="不限"
                  aria-label="上下文上限（token）"
                  onChange={(event) =>
                    setPreset(preset.id, { contextLimit: Number(event.target.value) || 0 })
                  }
                />
                <ThinkSelect
                  providerId={preset.providerId}
                  model={preset.model}
                  value={preset.thinking}
                  onChange={(level) => setPreset(preset.id, { thinking: level })}
                />
                <button
                  className="btn btn-quiet"
                  onClick={() => {
                    void askConfirm({
                      title: `删除预设「${preset.name}」？`,
                      detail: '用它提问的对话会改指第一个剩下的预设。'
                    }).then((yes) => {
                      if (!yes) return
                      const rest = settings.presets.filter((p) => p.id !== preset.id)
                      const fallback = rest[0]?.id ?? ''
                      update({
                        presets: rest,
                        ...(settings.mainPresetId === preset.id ? { mainPresetId: fallback } : {}),
                        ...(settings.branchPresetId === preset.id ? { branchPresetId: fallback } : {})
                      })
                    })
                  }}
                >
                  删除预设
                </button>
              </div>
            ))}
            <button
              className="btn-add"
              onClick={() =>
                update({
                  presets: [
                    ...settings.presets,
                    {
                      id: uid(),
                      name: '新预设',
                      providerId: settings.providers[0]?.id ?? '',
                      model: '',
                      temperature: 0.7,
                      contextLimit: 0,
                      thinking: ''
                    }
                  ]
                })
              }
            >
              <span aria-hidden="true">＋</span> 添加预设
            </button>
          </div>
        </section>

        <section className="sheet-section">
          <h3>默认</h3>
          <div className="group">
            <div className="defaults">
              <label className="field">
                <span>主对话所用</span>
                <Select
                  ariaLabel="主对话所用预设"
                  value={settings.mainPresetId}
                  options={settings.presets.map((preset) => ({
                    value: preset.id,
                    label: `${preset.name} · ${preset.model}`
                  }))}
                  onChange={(mainPresetId) => update({ mainPresetId })}
                />
              </label>
              <label className="field">
                <span>分支与命名所用</span>
                <Select
                  ariaLabel="新分支所用预设"
                  value={settings.branchPresetId}
                  options={settings.presets.map((preset) => ({
                    value: preset.id,
                    label: `${preset.name} · ${preset.model}`
                  }))}
                  onChange={(branchPresetId) => update({ branchPresetId })}
                />
              </label>
            </div>
          </div>
        </section>

        <section className="sheet-section">
          <h3>供应商</h3>
          {!secretAvailable && (
            <p className="settings-warning">
              系统安全存储不可用，当前不能保存 API key。请启用钥匙串或系统凭据存储。
            </p>
          )}
          <div className="group">
            {settings.providers.map((provider) => (
              <div className="group-block" key={provider.id}>
                <div className="group-cell provider-grid">
                  <input
                    className="in"
                    value={provider.name}
                    aria-label="供应商名"
                    onChange={(event) => setProvider(provider.id, { name: event.target.value })}
                  />
                  <Select
                    ariaLabel={`${provider.name} 的接入方式`}
                    value={connectionOf(provider)}
                    options={CONNECTIONS.map((item) => ({ value: item.value, label: item.label }))}
                    onChange={(value) => {
                      const next = CONNECTIONS.find((item) => item.value === value)
                      if (!next) return
                      setProvider(provider.id, {
                        kind: next.kind,
                        baseURL: next.baseURL,
                        ...(STOCK_NAMES.includes(provider.name) ? { name: next.name } : {})
                      })
                    }}
                  />
                  <input
                    className="in"
                    value={provider.baseURL}
                    placeholder="https://api.example.com/v1"
                    aria-label="接口地址"
                    onChange={(event) => setProvider(provider.id, { baseURL: event.target.value })}
                  />
                </div>
                {provider.kind === 'openai' && (
                  <div className="group-cell provider-think">
                    <Select
                      ariaLabel={`${provider.name} 的思考写法`}
                      value={thinkingFormatOf(provider)}
                      options={THINKING_FORMATS}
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
                    <input
                      className="in"
                      value={(provider.thinking?.levels ?? []).join(', ')}
                      placeholder="low, medium, high"
                      aria-label="思考档位"
                      onChange={(event) =>
                        setProvider(provider.id, {
                          thinking: {
                            format: thinkingFormatOf(provider),
                            levels: event.target.value
                              .split(',')
                              .map((level) => level.trim())
                              .filter(Boolean)
                          }
                        })
                      }
                    />
                  </div>
                )}
                {provider.baseURL.trim().toLowerCase().startsWith('http://') &&
                  !isLoopbackBaseURL(provider.baseURL) && (
                    <p className="settings-warning">
                      此地址使用 HTTP，API key 与对话内容会明文经过网络。请只在可信局域网中使用。
                    </p>
                  )}
                <div className="group-cell key-grid">
                  <input
                    className="in"
                    type="password"
                    value={drafts[provider.id] ?? ''}
                    placeholder={
                      keyStatus[provider.id]?.saved
                        ? keyStatus[provider.id]?.usable
                          ? '已保存'
                          : 'Key 不可用，重新保存'
                        : '粘贴 API key'
                    }
                    aria-label={`${provider.name} 的 API key`}
                    onChange={(event) =>
                      setDrafts((prev) => ({ ...prev, [provider.id]: event.target.value }))
                    }
                  />
                  <div className="key-actions">
                    <button className="btn btn-secondary" onClick={() => void saveKey(provider)}>
                      {keyStatus[provider.id]?.saved ? '更新' : '保存'}
                    </button>
                    {keyStatus[provider.id]?.saved && (
                      <button className="btn btn-quiet" onClick={() => void clearKey(provider)}>
                        移除 Key
                      </button>
                    )}
                    <button
                      className="btn btn-quiet"
                      onClick={() => void removeProvider(provider)}
                    >
                      删除供应商
                    </button>
                  </div>
                </div>
                {keyStatus[provider.id]?.reason && (
                  <p
                    className={`key-note${
                      keyStatus[provider.id].usable ? ' key-note-info' : ''
                    }`}
                  >
                    {keyStatus[provider.id].reason}
                  </p>
                )}
                <ProviderAccount providerId={provider.id} />
              </div>
            ))}
            <button
              className="btn-add"
              onClick={() =>
                update({
                  providers: [
                    ...settings.providers,
                    { id: uid(), name: '新供应商', kind: 'openai', baseURL: 'https://api.openai.com/v1' }
                  ]
                })
              }
            >
              <span aria-hidden="true">＋</span> 添加供应商
            </button>
          </div>
        </section>
        </div>
      </div>
    </div>
  )
}
