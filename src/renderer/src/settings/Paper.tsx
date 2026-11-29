import { useEffect, useState } from 'react'
import type { KeyStatus } from '../../../shared/types'
import type { PaperApi } from '../../../shared/paper'
import { ModelField } from '../ModelField'
import { Select } from '../Select'
import { useChat } from '../store'
import { Field } from './Fold'
import { keyState } from './providerView'

const papersApi = (): PaperApi => window.api.papers

/**
 * The two settings the papers pipeline reads: the MinerU key (encrypted like a
 * provider's, never read back) and the model its translations are made with.
 * The same fields and the same key row a provider has, because a reader who
 * has filled one in already knows this one.
 */
export function PaperSettings() {
  const settings = useChat((s) => s.settings)
  const update = useChat((s) => s.updateSettings)
  const notify = useChat((s) => s.notify)
  const notifyError = useChat((s) => s.notifyError)
  const [status, setStatus] = useState<KeyStatus | null>(null)
  const [draft, setDraft] = useState('')

  useEffect(() => {
    void papersApi()
      .mineruKeyStatus()
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [])

  if (!settings) return null
  const chosen = settings.paperTranslateModel
  const mainPreset = settings.presets.find((preset) => preset.id === settings.mainPresetId)
  const providerId = chosen?.providerId || mainPreset?.providerId || settings.providers[0]?.id || ''
  const model = chosen?.model ?? ''
  const state = keyState(status ?? undefined)

  const save = async () => {
    const key = draft.trim()
    if (!key) return
    try {
      await papersApi().setMineruKey(key)
      setDraft('')
      setStatus(await papersApi().mineruKeyStatus())
    } catch (error) {
      notifyError(error, { what: '保存 MinerU key' })
    }
  }

  const clear = async () => {
    try {
      await papersApi().setMineruKey('')
      setStatus(await papersApi().mineruKeyStatus())
      notify('MinerU key 已移除')
    } catch (error) {
      notifyError(error, { what: '移除 MinerU key' })
    }
  }

  return (
    <section className="sheet-section">
      <h3>论文</h3>
      <div className="form-grid">
        <Field
          label="MinerU key"
          wide
          plain
          hint={
            status?.reason && (
              <span className={state === 'ok' ? '' : 'is-warn'}>{status.reason}</span>
            )
          }
        >
          <span className="key-row">
            <input
              className="in"
              type="password"
              aria-label="MinerU key"
              autoComplete="off"
              value={draft}
              placeholder={state === 'ok' ? '已保存' : state === 'stale' ? 'Key 不可用' : '粘贴 key'}
              onChange={(event) => setDraft(event.target.value)}
            />
            <button type="button" className="btn btn-secondary" onClick={() => void save()}>
              {status?.saved ? '更新' : '保存'}
            </button>
            {status?.saved && (
              <button type="button" className="btn btn-quiet" onClick={() => void clear()}>
                移除
              </button>
            )}
          </span>
        </Field>
        <Field label="供应商" plain>
          <Select
            ariaLabel="翻译所用的供应商"
            value={providerId}
            options={settings.providers.map((provider) => ({
              value: provider.id,
              label: provider.name
            }))}
            onChange={(id) => update({ paperTranslateModel: { providerId: id, model: '' } })}
          />
        </Field>
        <Field label="翻译模型" wide plain>
          <ModelField
            providerId={providerId}
            value={model}
            ariaLabel="翻译模型 id"
            onChange={(value) => update({ paperTranslateModel: { providerId, model: value } })}
          />
        </Field>
      </div>
    </section>
  )
}
