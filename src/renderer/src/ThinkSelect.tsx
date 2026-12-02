import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from './icons/Icon'
import { Select } from './Select'
import { describeError } from '../../shared/errors'
import { catalogEntryFacts } from '../../shared/providerCatalogIndex'
import { catalogBorrowsLevels } from '../../shared/providerCatalogBorrow'
import { failureIsMissingKey, thinkingLevelsEditable } from './settings/providerView'
import { useChat } from './store'

const LABELS: Record<string, string> = { true: '开', false: '关' }

interface Props {
  providerId: string
  model: string
  value: string
  onChange: (value: string) => void
  variant?: 'field' | 'quiet'
  /** Rendered before the control when given. */
  label?: string
  /** Composer: a glyph in place of the label, so the picker stays compact. */
  icon?: ReactNode
  /** Composer, narrowest: one character in place of the glyph (默 / 高 / 关). */
  initial?: string
  /** Names the control when no visible label is rendered. */
  ariaLabel?: string
  /** Composer: disappear entirely instead of showing a placeholder. */
  hideWhenUnavailable?: boolean
  /** Preset editor: the model field right above already says the key is missing. */
  hideMissingKeyHint?: boolean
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
  icon,
  initial,
  ariaLabel,
  hideWhenUnavailable,
  hideMissingKeyHint
}: Props) {
  const meta = useChat((s) => s.modelMeta[`${providerId}:${model}`])
  const error = useChat((s) => s.modelMetaError[`${providerId}:${model}`])
  const provider = useChat((s) => s.settings?.providers.find((item) => item.id === providerId))
  const keyStatus = useChat((s) => s.keyStatus[providerId])
  const cacheVersion = useChat((s) => s.cacheVersion)
  const ensure = useChat((s) => s.ensureModelMeta)
  const refresh = useChat((s) => s.refreshModelMeta)
  const openProviderSettings = useChat((s) => s.openProviderSettings)
  const [refreshing, setRefreshing] = useState(false)
  // A catalog model's levels come from the built-in data, not from a probe, so
  // there is nothing for the re-read button to ask the server about. That
  // includes a custom provider whose model id resolves in the catalog.
  const fromCatalog =
    !!catalogEntryFacts(provider) ||
    (!!provider &&
      (provider.kind === 'openai' ||
        provider.kind === 'openai-responses' ||
        provider.kind === 'google') &&
      catalogBorrowsLevels(model, provider.kind))

  useEffect(() => {
    void ensure(providerId, model)
  }, [providerId, model, cacheVersion, ensure])

  useEffect(() => {
    if (meta?.values && value && !meta.values.includes(value)) onChange('')
  }, [meta, value, onChange])

  let control = null
  // The composer's glyph belongs inside the button, so a narrow column can
  // drop the level's word and keep one control — not a glyph beside an empty
  // pill. The settings rows keep their label outside, where there is room.
  let glyphInside = false
  if (meta?.values) {
    const values = ['', ...meta.values]
    const level = value === '' ? '默认' : (LABELS[value] ?? value)
    glyphInside = Boolean(icon)
    control = (
      <div className="think-control">
        <Select
          variant={variant}
          ariaLabel={ariaLabel ?? label ?? '思考等级'}
          {...(icon ? { icon } : {})}
          {...(icon ? { title: `${ariaLabel ?? label ?? '思考'}：${level}` } : {})}
          initial={(initial ?? level).slice(0, 1)}
          value={value}
          options={values.map((item) => ({
            value: item,
            label: item === '' ? '默认' : (LABELS[item] ?? item)
          }))}
          onChange={onChange}
        />
        {variant === 'field' && !fromCatalog && (
          <button
            type="button"
            className={`think-refresh${refreshing ? ' is-refreshing' : ''}`}
            aria-label="重新读取思考档位"
            data-name="重新读取"
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true)
              void refresh(providerId, model).finally(() => setRefreshing(false))
            }}
          >
            <Icon name="retry" size="sm" />
          </button>
        )}
      </div>
    )
  } else if (error && hideWhenUnavailable && thinkingLevelsEditable(provider)) {
    // The probe left nothing to pick. The row that declares levels is one click
    // away rather than an error the composer has no space to explain.
    control = (
      <button
        type="button"
        className="think-setup"
        onClick={() => openProviderSettings(providerId)}
      >
        设置档位
      </button>
    )
  } else if (error && !hideWhenUnavailable && failureIsMissingKey(provider, keyStatus)) {
    // The preset editor's model field sits right above and says this already.
    control = hideMissingKeyHint ? null : (
      <span className="model-hint">先在供应商里保存 Key</span>
    )
  } else if (error && !hideWhenUnavailable) {
    control = (
      <button
        type="button"
        className="model-error"
        onClick={() => refresh(providerId, model)}
        title={
          describeError(error, {
            ...(provider ? { provider } : {}),
            what: '读取思考能力'
          }).text
        }
      >
        读取思考能力失败 · 重试
      </button>
    )
  } else if (meta === null && !hideWhenUnavailable) {
    control = <span className="muted">—</span>
  }

  if (!control) return null

  if (icon && !glyphInside)
    return (
      <div className="think-pick">
        <span className="think-glyph" aria-hidden="true">
          {icon}
        </span>
        {control}
      </div>
    )

  if (glyphInside) return <div className="think-pick">{control}</div>

  return label ? (
    <div className="think-pick">
      <span className="picker-label">{label}</span>
      {control}
    </div>
  ) : (
    control
  )
}
