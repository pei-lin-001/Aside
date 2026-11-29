/**
 * What was typed into a composer but not sent.
 *
 * Module-level on purpose: opening a file or another conversation unmounts the
 * composer, and a half-written question is the reader's own words — losing it
 * to a view switch is worse than keeping one string alive for the window's
 * lifetime. The key names one composer (session and thread, since a session's
 * main thread id repeats across sessions). Attachments are deliberately not
 * kept this way: their classification is asynchronous and reviving them under
 * another conversation would be a different tray.
 */
const drafts = new Map<string, string>()

/** The one composer a session and thread share. */
export function draftKey(sessionId: string | undefined, threadId: string): string {
  return `${sessionId ?? ''}:${threadId}`
}

export function readDraft(key: string): string {
  return drafts.get(key) ?? ''
}

/** An empty text drops the entry instead of storing a blank. */
export function writeDraft(key: string, text: string): void {
  if (!key) return
  if (text) drafts.set(key, text)
  else drafts.delete(key)
}

/** The draft was sent or cleared; the next mount starts empty. */
export function clearDraft(key: string): void {
  drafts.delete(key)
}

/** Whether this conversation's composer holds an unsent sentence. */
export function hasDraftForSession(sessionId: string): boolean {
  if (!sessionId) return false
  const prefix = `${sessionId}:`
  for (const [key, text] of drafts) if (key.startsWith(prefix) && text.trim()) return true
  return false
}
