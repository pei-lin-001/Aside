import { useState } from 'react'
import {
  DEFAULT_PERMISSION_MODE,
  PERMISSION_LABELS,
  PERMISSION_MODES,
  normalizePermissionMode
} from '../../../shared/permissions'
import type { Preset } from '../../../shared/types'
import { askConfirm } from '../Confirm'
import { Icon } from '../icons/Icon'
import { ModelField } from '../ModelField'
import { Select } from '../Select'
import { ThinkSelect } from '../ThinkSelect'
import { uid } from '../session'
import { useChat } from '../store'
import { fmtTokens } from './charts/scale'
import { Field, Fold } from './Fold'

export function PresetsPage() {
  const settings = useChat((s) => s.settings)
  const update = useChat((s) => s.updateSettings)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [openId, setOpenId] = useState<string | null>(null)
  if (!settings) return null

  const setPreset = (id: string, patch: Partial<Preset>) => {
    const current = settings.presets.find((preset) => preset.id === id)
    if (!current) return
    const next = { ...patch }
    // A model id means nothing to another provider, and a thinking level means
    // nothing to another model: both reset rather than carry over silently.
    if (patch.providerId !== undefined && patch.providerId !== current.providerId) {
      next.model = ''
      next.thinking = ''
    } else if (patch.model !== undefined && patch.model !== current.model) {
      next.thinking = ''
    }
    update({ presets: settings.presets.map((p) => (p.id === id ? { ...p, ...next } : p)) })
  }

  // Keep the text as typed ("0.9", "0.") and only commit a usable number —
  // rebuilding the value from Number() eats the dot and silently sends 9.
  const updateTemperature = (id: string, text: string) => {
    setDrafts((current) => ({ ...current, [`temp:${id}`]: text }))
    const value = Number(text)
    if (text.trim() && Number.isFinite(value) && value >= 0 && value <= 2)
      setPreset(id, { temperature: value })
  }

  const removePreset = async (preset: Preset) => {
    const yes = await askConfirm({
      title: `删除预设「${preset.name}」？`,
      detail: '用它提问的对话会改指第一个剩下的预设。',
      confirmLabel: '删除'
    })
    if (!yes) return
    const rest = settings.presets.filter((p) => p.id !== preset.id)
    const fallback = rest[0]?.id ?? ''
    setOpenId(null)
    update({
      presets: rest,
      ...(settings.mainPresetId === preset.id ? { mainPresetId: fallback } : {}),
      ...(settings.branchPresetId === preset.id ? { branchPresetId: fallback } : {})
    })
  }

  const providerName = (id: string) => settings.providers.find((p) => p.id === id)?.name ?? '供应商已删除'
  const presetOptions = settings.presets.map((preset) => ({
    value: preset.id,
    label: preset.model ? `${preset.name} · ${preset.model}` : preset.name
  }))

  return (
    <>
      <section className="sheet-section">
        <h3>默认</h3>
        <div className="set-rows">
          <div className="set-row">
            <div className="set-label">主对话</div>
            <div className="set-control">
              <Select
                ariaLabel="主对话所用预设"
                value={settings.mainPresetId}
                options={presetOptions}
                onChange={(mainPresetId) => update({ mainPresetId })}
              />
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">分支与命名</div>
            <div className="set-control">
              <Select
                ariaLabel="新分支所用预设"
                value={settings.branchPresetId}
                options={presetOptions}
                onChange={(branchPresetId) => update({ branchPresetId })}
              />
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">权限模式</div>
            <div className="set-control">
              {/* The starting point for a new conversation. Each conversation
                  can switch on its own, in the composer's foot. */}
              <Select
                ariaLabel="新对话的权限模式"
                value={normalizePermissionMode(
                  settings.preferences?.permission ?? DEFAULT_PERMISSION_MODE
                )}
                options={PERMISSION_MODES.map((mode) => ({
                  value: mode,
                  label: PERMISSION_LABELS[mode]
                }))}
                onChange={(permission) =>
                  update({
                    preferences: {
                      ...settings.preferences,
                      permission: normalizePermissionMode(permission)
                    }
                  })
                }
              />
            </div>
          </div>
        </div>
      </section>

      <section className="sheet-section">
        <h3>模型预设</h3>
        <div className="fold-list">
          {settings.presets.map((preset) => {
            const open = openId === preset.id
            return (
              <Fold
                key={preset.id}
                open={open}
                onToggle={() => setOpenId(open ? null : preset.id)}
                summary={
                  <span className="sum-main">
                    <span className="sum-name">{preset.name || '未命名'}</span>
                    <span className="sum-meta">
                      {providerName(preset.providerId)} · {preset.model || '未选模型'} · 温度{' '}
                      {preset.temperature} · 思考 {preset.thinking || '默认'} · 上下文{' '}
                      {preset.contextLimit > 0 ? fmtTokens(preset.contextLimit) : '按模型'}
                    </span>
                  </span>
                }
              >
                <div className="form-grid">
                  <Field label="名称">
                    <input
                      className="in"
                      aria-label={`${preset.name} 的名称`}
                      value={preset.name}
                      onChange={(event) => setPreset(preset.id, { name: event.target.value })}
                    />
                  </Field>
                  <Field label="供应商" plain>
                    <Select
                      ariaLabel={`${preset.name} 使用的供应商`}
                      value={preset.providerId}
                      options={settings.providers.map((provider) => ({
                        value: provider.id,
                        label: provider.name
                      }))}
                      onChange={(providerId) => setPreset(preset.id, { providerId })}
                    />
                  </Field>
                  <Field label="模型" wide plain>
                    <ModelField
                      providerId={preset.providerId}
                      value={preset.model}
                      ariaLabel={`${preset.name} 的模型 id`}
                      autoPick
                      onChange={(model) => setPreset(preset.id, { model })}
                    />
                  </Field>
                  <Field label="温度" hint="0–2">
                    <input
                      className="in in-num"
                      type="text"
                      inputMode="decimal"
                      aria-label={`${preset.name} 的温度`}
                      value={drafts[`temp:${preset.id}`] ?? String(preset.temperature)}
                      onChange={(event) => updateTemperature(preset.id, event.target.value)}
                      onBlur={() => {
                        // Typing "0." is a valid intermediate state; the committed
                        // number is what the request uses, so resync the text here.
                        setDrafts(({ [`temp:${preset.id}`]: _drop, ...rest }) => rest)
                      }}
                    />
                  </Field>
                  <Field label="上下文上限（token）">
                    <input
                      className="in in-num"
                      type="number"
                      step="1000"
                      min="0"
                      aria-label={`${preset.name} 的上下文上限（token）`}
                      value={preset.contextLimit || ''}
                      placeholder="按模型"
                      onChange={(event) =>
                        setPreset(preset.id, { contextLimit: Number(event.target.value) || 0 })
                      }
                    />
                  </Field>
                  <Field label="思考" plain>
                    <ThinkSelect
                      providerId={preset.providerId}
                      model={preset.model}
                      value={preset.thinking}
                      hideMissingKeyHint
                      onChange={(level) => setPreset(preset.id, { thinking: level })}
                    />
                  </Field>
                </div>
                <div className="fold-foot">
                  <button
                    type="button"
                    className="btn btn-danger-quiet"
                    onClick={() => void removePreset(preset)}
                  >
                    <Icon name="trash" size="sm" />
                    删除预设
                  </button>
                </div>
              </Fold>
            )
          })}
        </div>
        <button
          type="button"
          className="btn-add"
          onClick={() => {
            const preset: Preset = {
              id: uid(),
              name: '新预设',
              providerId: settings.providers[0]?.id ?? '',
              model: '',
              temperature: 0.7,
              contextLimit: 0,
              thinking: ''
            }
            update({ presets: [...settings.presets, preset] })
            setOpenId(preset.id)
          }}
        >
          <Icon name="plus" size="sm" />
          添加预设
        </button>
      </section>
    </>
  )
}
