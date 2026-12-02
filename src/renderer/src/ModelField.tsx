import { useEffect } from 'react'
import { Select } from './Select'
import { describeError } from '../../shared/errors'
import { catalogEntryFacts } from '../../shared/providerCatalogIndex'
import { defaultModelId } from './presets'
import { fmtTokens } from './settings/charts/scale'
import { failureIsMissingKey } from './settings/providerView'
import { useChat } from './store'

interface Props {
  providerId: string
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  /**
   * Preset editing: a preset with no model must store the first known one, so
   * the field never displays a model the request does not send.
   */
  autoPick?: boolean
}

/** Model ids come from the provider's own list; falls back to typing. */
export function ModelField({ providerId, value, onChange, ariaLabel, autoPick }: Props) {
  const catalog = useChat((s) => s.catalogs[providerId])
  const error = useChat((s) => s.catalogError[providerId])
  const provider = useChat((s) => s.settings?.providers.find((item) => item.id === providerId))
  const keyStatus = useChat((s) => s.keyStatus[providerId])
  const cacheVersion = useChat((s) => s.cacheVersion)
  const ensure = useChat((s) => s.ensureCatalog)
  const refresh = useChat((s) => s.refreshCatalog)

  useEffect(() => {
    void ensure(providerId)
  }, [providerId, cacheVersion, ensure])

  const known = catalog ?? []
  // An endpoint whose model id is the reader's own (Azure's deployment name)
  // keeps the list as suggestions, but always takes typed text.
  const free = catalogEntryFacts(provider)?.freeModel === true

  // A picker that displays its first row while the preset stores nothing is
  // lying about what will be sent. Write that row back, once the list answers.
  useEffect(() => {
    if (!autoPick || free) return
    const id = defaultModelId(known, value)
    if (id) onChange(id)
  }, [autoPick, free, known, value, onChange])

  if (known.length === 0 || free) {
    const listId = `model-list-${providerId}`
    return (
      <div className="model-fallback">
        <input
          className="in"
          value={value}
          placeholder={free ? '部署名' : '未选模型'}
          aria-label={ariaLabel}
          list={free && known.length ? listId : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        {free && known.length > 0 && (
          <datalist id={listId}>
            {known.map((model) => (
              <option key={model.id} value={model.id}>
                {`${model.name ?? model.id}${model.contextWindow ? ` · ${fmtTokens(model.contextWindow)}` : ''}`}
              </option>
            ))}
          </datalist>
        )}
        {/* No key yet is the expected reason a list is missing: say what to do, not "failed". */}
        {error && failureIsMissingKey(provider, keyStatus) && (
          <span className="model-hint">先在供应商里保存 Key</span>
        )}
        {error && !failureIsMissingKey(provider, keyStatus) && (
          <button
            type="button"
            className="model-error"
            onClick={() => refresh(providerId)}
            title={
              describeError(error, {
                ...(provider ? { provider } : {}),
                what: '读取模型列表'
              }).text
            }
          >
            取不到模型列表 · 重试
          </button>
        )}
      </div>
    )
  }

  // The window is known up front for a catalog model, so the picker can show it
  // and the context ring has its budget before the first send.
  const options = known.map((model) => ({
    value: model.id,
    label: model.name && model.name !== model.id ? model.name : model.id,
    ...(model.contextWindow ? { hint: fmtTokens(model.contextWindow) } : {})
  }))
  // A preset may point at a model the list no longer offers; show it so the
  // field is not silently empty, and let the reader pick another.
  if (value && !known.some((model) => model.id === value))
    options.unshift({ value, label: value })

  return (
    <Select
      ariaLabel={ariaLabel}
      value={value}
      options={options}
      searchable={options.length > 12}
      onChange={onChange}
    />
  )
}
