import type { ErrorAction } from '../../shared/errors'
import type { Notice } from '../../shared/notice'
import type { Preset, Session, Settings, Thread } from '../../shared/types'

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
    usesMainPreset(threadId, session.mainThreadId, Boolean(session.doc)),
    settings
  )
}

/**
 * Whether this thread is the conversation's own main thread.
 *
 * A document has no main conversation: its root thread carries the preset and
 * thinking level chosen for the whole-file aside until that aside exists, and
 * after that the aside owns them. So a document's root follows the branch
 * preset, and only a plain conversation's main thread takes the main one.
 */
export function usesMainPreset(
  threadId: string,
  mainThreadId: string,
  hasDoc: boolean
): boolean {
  return threadId === mainThreadId && !hasDoc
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
