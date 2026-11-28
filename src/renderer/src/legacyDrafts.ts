import { parseDraftKey } from '../../shared/notes'

/**
 * The first version kept one unsaved draft per conversation in localStorage.
 * They are the only notes that never reached disk, so the notebook adopts them
 * once on start and then forgets the keys. A draft is only forgotten after the
 * note it became has been saved; a failed save leaves it for the next run.
 */

export interface LegacyDraft {
  key: string
  sessionId: string
  text: string
}

export function readLegacyDrafts(): LegacyDraft[] {
  const drafts: LegacyDraft[] = []
  try {
    // Keys are collected first: removing one while indexing shifts the list.
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (key) keys.push(key)
    }
    for (const key of keys) {
      const sessionId = parseDraftKey(key)
      if (!sessionId) continue
      const text = localStorage.getItem(key) ?? ''
      if (!text.trim()) {
        forgetLegacyDraft(key)
        continue
      }
      drafts.push({ key, sessionId, text })
    }
  } catch {
    // Storage can be unavailable; there is nothing to migrate then.
  }
  return drafts
}

export function forgetLegacyDraft(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // Same as above: the note on disk is what matters.
  }
}
