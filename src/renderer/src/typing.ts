/**
 * Whether an element is a field the reader is typing into.
 *
 * Escape and the plain letters of a shortcut belong to a field while the
 * keyboard is in it: Escape there closes a candidate list, clears a search, or
 * is a word being typed in a composer. Shared so a new listener state does not
 * invent its own copy of the check.
 */
export function isTypingElsewhere(active: HTMLElement): boolean {
  if (active.isContentEditable) return true
  const tag = active.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}
