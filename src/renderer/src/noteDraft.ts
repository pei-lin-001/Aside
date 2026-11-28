/**
 * The unsaved draft of a note, one per conversation.
 *
 * The card can be folded away, another conversation opened, the app restarted:
 * the words stay. localStorage carries no model data, so this is the one place
 * a draft is allowed to live rather than in the session file.
 */

const PREFIX = 'study-note-draft:'

export const draftKey = (sessionId: string) => `${PREFIX}${sessionId}`

export function readDraft(sessionId: string): string {
  try {
    return localStorage.getItem(draftKey(sessionId)) ?? ''
  } catch {
    // Storage can be unavailable; a lost draft must not break the card.
    return ''
  }
}

export function writeDraft(sessionId: string, text: string): void {
  try {
    if (text) localStorage.setItem(draftKey(sessionId), text)
    else localStorage.removeItem(draftKey(sessionId))
  } catch {
    // Same as above: the draft in memory is still usable.
  }
}
