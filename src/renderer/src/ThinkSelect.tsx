import { useEffect, useState } from 'react'
import { RetryIcon } from './Icons'
import { Select } from './Select'
import { useChat } from './store'

const LABELS: Record<string, string> = { true: '开', false: '关' }

interface Props {
  providerId: string
  model: string
  value: string
  onChange: (value: string) => void
  variant?: 'field' | 'quiet'
  /** Rendered before the control when given (composer). */
  label?: string
  /** Composer: disappear entirely instead of showing a placeholder. */
  hideWhenUnavailable?: boolean
}

/**
 * Thinking levels are whatever the model itself declares (`/api/show`); nothing
 * is hard-coded here. Providers that publish no metadata get no control.
 */
export function ThinkSelect({
  providerId,
  model,
  value,
  onChange,
  variant = 'field',
  label,
  hideWhenUnavailable
}: Props) {
  const meta = useChat((s) => s.modelMeta[`${providerId}:${model}`])
  const error = useChat((s) => s.modelMetaError[`${providerId}:${model}`])
  const cacheVersion = useChat((s) => s.cacheVersion)
  const ensure = useChat((s) => s.ensureModelMeta)
  const refresh = useChat((s) => s.refreshModelMeta)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    void ensure(providerId, model)
  }, [providerId, model, cacheVersion, ensure])

  useEffect(() => {
    if (meta?.values && value && !meta.values.includes(value)) onChange('')
  }, [meta, value, onChange])

  let control = null
  if (meta?.values) {
    const values = ['', ...meta.values]
    control = (
      <div className="think-control">
        <Select
          variant={variant}
          ariaLabel={label ?? '思考等级'}
          value={value}
          options={values.map((item) => ({
            value: item,
            label: item === '' ? '默认' : (LABELS[item] ?? item)
          }))}
          onChange={onChange}
        />
        {variant === 'field' && (
          <button
            type="button"
            className={`think-refresh${refreshing ? ' is-refreshing' : ''}`}
            aria-label="重新读取思考档位"
            title={error ? `刷新失败：${error}` : '重新读取思考档位'}
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true)
              void refresh(providerId, model).finally(() => setRefreshing(false))
            }}
          >
            <RetryIcon />
          </button>
        )}
      </div>
    )
  } else if (error && !hideWhenUnavailable) {
    control = (
      <button
        type="button"
        className="model-error"
        onClick={() => refresh(providerId, model)}
        title={error}
      >
        读取思考能力失败 · 重试
      </button>
    )
  } else if (meta === null && !hideWhenUnavailable) {
    control = <span className="muted">—</span>
  }

  if (!control) return null

  return label ? (
    <div className="think-pick">
      <span className="picker-label">{label}</span>
      {control}
    </div>
  ) : (
    control
  )
}
