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
 *
 * Quotes of file passages are kept the same way and for the same reason: they
 * are part of the question being written, so they leave and come back with the
 * words. A quote is also what a file selection produces, which is why an add
 * can arrive while the composer is already mounted — hence the listeners.
 */

import type { MessageQuote } from '../../shared/types'

/** A quote in a draft: the sent shape plus an id for removing it again. */
export interface DraftQuote extends MessageQuote {
  id: string
}

const drafts = new Map<string, string>()
const quotes = new Map<string, DraftQuote[]>()
const listeners = new Set<() => void>()
const EMPTY: readonly DraftQuote[] = []

/** One quote id per window is enough: ids only separate quotes in a tray. */
let seq = 0

/**
 * Where the next quote should land, when its composer is not on screen yet:
 * adding a quote while the conversation layer is closed first opens it.
 */
let focusRequest: string | null = null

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
  // A quoted passage waiting to be sent is unsent work too.
  for (const [key, list] of quotes) if (key.startsWith(prefix) && list.length) return true
  return false
}

/** The quotes of one composer; the same array until that composer changes. */
export function readQuotes(key: string): readonly DraftQuote[] {
  return quotes.get(key) ?? EMPTY
}

function publish(key: string, next: DraftQuote[]): void {
  if (next.length) quotes.set(key, next)
  else quotes.delete(key)
  for (const listener of listeners) listener()
}

export function addQuote(key: string, quote: Omit<DraftQuote, 'id'>): void {
  if (!key) return
  seq += 1
  publish(key, [...readQuotes(key), { ...quote, id: `q${seq}` }])
}

export function removeQuote(key: string, id: string): void {
  const current = readQuotes(key)
  if (!current.some((quote) => quote.id === id)) return
  publish(
    key,
    current.filter((quote) => quote.id !== id)
  )
}

/** Puts a tray back after a refused send, unless newer quotes took its place. */
export function restoreQuotes(key: string, list: readonly DraftQuote[]): void {
  if (!key || readQuotes(key).length) return
  publish(key, [...list])
}

export function clearQuotes(key: string): void {
  if (!quotes.has(key)) return
  publish(key, [])
}

/** A quote change in any composer; the tray subscribes to this. */
export function subscribeQuotes(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The composer that should take the keyboard once it is on screen. */
export function requestQuoteFocus(key: string): void {
  focusRequest = key
}

/** Consumes the request for this composer; true exactly once. */
export function takeQuoteFocus(key: string): boolean {
  if (focusRequest !== key) return false
  focusRequest = null
  return true
}

/** A quote of a file passage, in the shape the message stores. */
export function messageQuotes(list: readonly DraftQuote[]): MessageQuote[] {
  return list.map(({ doc, locator, text }) => ({ doc, locator, text }))
}
