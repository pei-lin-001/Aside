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
  return presetFor(session.threads[threadId], threadId === session.mainThreadId, settings)
}

export function resolveThinking(
  session: Session,
  settings: Settings,
  threadId: string
): string {
  const thread = session.threads[threadId]
  return thread?.thinking ?? resolvePreset(session, settings, threadId)?.thinking ?? ''
}
