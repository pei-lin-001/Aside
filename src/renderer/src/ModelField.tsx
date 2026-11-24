import { useEffect } from 'react'
import { Select } from './Select'
import { useChat } from './store'

interface Props {
  providerId: string
  value: string
  onChange: (value: string) => void
  ariaLabel: string
}

/** Model ids come from the provider's own list; falls back to typing. */
export function ModelField({ providerId, value, onChange, ariaLabel }: Props) {
  const catalog = useChat((s) => s.catalogs[providerId])
  const error = useChat((s) => s.catalogError[providerId])
  const cacheVersion = useChat((s) => s.cacheVersion)
  const ensure = useChat((s) => s.ensureCatalog)
  const refresh = useChat((s) => s.refreshCatalog)

  useEffect(() => {
    void ensure(providerId)
  }, [providerId, cacheVersion, ensure])

  const ids = (catalog ?? []).map((model) => model.id)
  if (ids.length === 0)
    return (
      <div className="model-fallback">
        <input
          className="in"
          value={value}
          placeholder="model-id"
          aria-label={ariaLabel}
          onChange={(event) => onChange(event.target.value)}
        />
        {error && (
          <button
            type="button"
            className="model-error"
            onClick={() => refresh(providerId)}
            title={error}
          >
            取不到模型列表 · 重试
          </button>
        )}
      </div>
    )

  if (value && !ids.includes(value)) ids.unshift(value)
  return (
    <Select
      ariaLabel={ariaLabel}
      value={value}
      options={ids.map((id) => ({ value: id, label: id }))}
      onChange={onChange}
    />
  )
}
