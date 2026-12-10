/**
 * Unsent composer text as it is written to `drafts.json`.
 *
 * A draft is the reader's own words, so it outlives a quit the same way the
 * conversation does. The file is keyed by composer (`session:thread`, the same
 * key `composerDraft` uses in memory), which makes pruning a deleted
 * conversation a question about the key's first part.
 *
 * Pure: the main process owns the path and the atomic write, the renderer owns
 * the in-memory maps. Reading and writing the shape is here so both sides agree
 * and a test can exercise it without Electron.
 */

import type { DocLocator, DocRef, DraftQuote, StoredDrafts } from './types'

export type { DraftQuote, StoredDraft, StoredDrafts } from './types'

/** First version of the file; the field lets a later shape be recognised. */
export const DRAFTS_FILE_VERSION = 1

export interface DraftsFile {
  version: number
  drafts: StoredDrafts
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const filled = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** A quote in the shape it is written: a file, a position in it, and its text. */
function quoteOf(value: unknown): DraftQuote | undefined {
  if (!isRecord(value) || !isRecord(value.doc) || !isRecord(value.locator)) return undefined
  // A file or a paper: both are places a passage can be quoted from.
  if (value.doc.kind === 'file') {
    if (!filled(value.doc.projectId) || !filled(value.doc.path)) return undefined
  } else if (value.doc.kind === 'paper') {
    if (!filled(value.doc.paperId)) return undefined
  } else if (value.doc.kind === 'draft') {
    if (!filled(value.doc.draftId)) return undefined
  } else return undefined
  if (!filled(value.locator.kind)) return undefined
  if (typeof value.text !== 'string' || typeof value.id !== 'string' || !value.id) return undefined
  return {
    id: value.id,
    doc: value.doc as unknown as DocRef,
    locator: value.locator as unknown as DocLocator,
    text: value.text
  }
}

/**
 * Whatever the file holds, as drafts. A single damaged entry is dropped alone:
 * one half-written quote must not cost every other composer its words.
 */
export function parseDraftsFile(raw: unknown): StoredDrafts {
  const source = isRecord(raw) && isRecord(raw.drafts) ? raw.drafts : isRecord(raw) ? raw : {}
  const drafts: StoredDrafts = {}
  for (const [key, value] of Object.entries(source)) {
    if (!key || !isRecord(value)) continue
    const text = typeof value.text === 'string' ? value.text : ''
    const quotes = Array.isArray(value.quotes)
      ? value.quotes.map(quoteOf).filter((quote): quote is DraftQuote => quote !== undefined)
      : undefined
    if (!text && !quotes?.length) continue
    drafts[key] = { text, ...(quotes?.length ? { quotes } : {}) }
  }
  return drafts
}

/**
 * Drops the drafts of conversations that are gone. A key whose session part is
 * empty names a composer outside any conversation, which the app has no screen
 * for on launch either.
 */
export function pruneDrafts(drafts: StoredDrafts, sessionIds: Iterable<string>): StoredDrafts {
  const known = new Set(sessionIds)
  const kept: StoredDrafts = {}
  for (const [key, value] of Object.entries(drafts)) {
    const cut = key.indexOf(':')
    const sessionId = cut < 0 ? key : key.slice(0, cut)
    if (!sessionId || !known.has(sessionId)) continue
    kept[key] = value
  }
  return kept
}

/** The file's own shape, so the version is always the current one. */
export function draftsFile(drafts: StoredDrafts): DraftsFile {
  return { version: DRAFTS_FILE_VERSION, drafts }
}
