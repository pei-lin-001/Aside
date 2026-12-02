import type { ErrorAction } from '../../shared/errors'
import type { Notice } from '../../shared/notice'
import type { KeyStatus, Preset, Provider, Session, Settings, Thread } from '../../shared/types'
// The suffix is what Node needs to load this module in a test; `providerView`
// is pure (no React), so a pure module may depend on it.
import { keyRequired } from './settings/providerView.ts'

/**
 * Which preset a thread uses, from its own row alone.
 *
 * Kept out of the store so it is a pure function a test can call: the composer
 * resolves one thread's preset from that row instead of subscribing to the whole
 * session, which a streamed delta replaces every frame.
 */
export function presetFor(
  thread: Pick<Thread, 'presetId'> | undefined,
  isMain: boolean,
  settings: Settings
): Preset | undefined {
  const id = thread?.presetId ?? (isMain ? settings.mainPresetId : settings.branchPresetId)
  return settings.presets.find((p) => p.id === id) ?? settings.presets[0]
}

export function resolvePreset(
  session: Session,
  settings: Settings,
  threadId: string
): Preset | undefined {
  return presetFor(
    session.threads[threadId],
    usesMainPreset(threadId, session.mainThreadId),
    settings
  )
}

/** Whether this thread is the conversation's own main thread. */
export function usesMainPreset(threadId: string, mainThreadId: string): boolean {
  return threadId === mainThreadId
}

export function resolveThinking(
  session: Session,
  settings: Settings,
  threadId: string
): string {
  const thread = session.threads[threadId]
  return thread?.thinking ?? resolvePreset(session, settings, threadId)?.thinking ?? ''
}

/**
 * Why the preset in this composer cannot send yet, or null when it can. These
 * are the two things the composer's foot can point at — a key that is not
 * there, or a model id that was never chosen — and each has one page that
 * fixes it.
 *
 * A loopback endpoint answers without a key (`keyStatus` marks it usable), so
 * it is not a gap even for a protocol that normally takes one — including a
 * provider that was just added and has no stored status yet.
 */
export type PresetGap = { kind: 'key'; providerId: string } | { kind: 'model' }

export function presetGap(
  preset: Preset | undefined,
  provider: Provider | undefined,
  status: KeyStatus | undefined
): PresetGap | null {
  if (!preset) return null
  if (!provider) return { kind: 'model' }
  if (!preset.model.trim()) return { kind: 'model' }
  if (keyRequired(provider) && !status?.usable)
    return { kind: 'key', providerId: provider.id }
  return null
}

/**
 * The model a field saves once its provider's list has answered: the id the
 * reader already chose, or the first known one. The field shows that first row,
 * so the preset has to store it too — a control may never display a model the
 * request does not use.
 *
 * Null means "nothing to change": the list is empty, or the field already has
 * a value of its own.
 */
export function defaultModelId(known: readonly { id: string }[], value: string): string | null {
  if (value.trim() || !known.length) return null
  return known[0].id
}

/**
 * Why this thread cannot send right now, or null when it can. A deleted preset
 * must not silently fall back to presets[0]: that would send this branch's
 * transcript to a different, possibly paid, provider. Retry uses this too, so
 * it can refuse before it clears the answer it was about to replace.
 */
export function sendBlocker(
  session: Session,
  settings: Settings,
  threadId: string
): Notice | null {
  const goToSettings: ErrorAction = { label: '去设置', target: { kind: 'settings' } }
  const chosen = session.threads[threadId]?.presetId
  if (chosen && !settings.presets.some((preset) => preset.id === chosen))
    return {
      kind: 'error',
      text: '这条对话使用的预设已被删除，重新选一个再发',
      action: goToSettings
    }
  const preset = resolvePreset(session, settings, threadId)
  if (!preset) return { kind: 'error', text: '没有可用的模型预设', action: goToSettings }
  const provider = settings.providers.find((item) => item.id === preset.providerId)
  if (!provider)
    return {
      kind: 'error',
      text: `预设「${preset.name}」的供应商已被删除，重新选一个`,
      action: goToSettings
    }
  return null
}
