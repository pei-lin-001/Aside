/**
 * What the reference lookups answer across IPC.
 *
 * The renderer needs three outcomes apart: a result, a reader cancelling, and
 * "there was nothing to find" (an autofill paper without a DOI, a search with
 * no candidates). Errors are thrown, so `describeError` writes the one line the
 * surface shows; these three are states, not failures.
 *
 * Pure types: the main process, the preload bridge and the renderer share them.
 */
import type { Reference } from '../schema/json.ts'

export type ReferenceLookupReply = { status: 'ok'; reference: Reference } | { status: 'canceled' }

export type ReferenceSearchReply = { status: 'ok'; items: Reference[] } | { status: 'canceled' }

export type ReferenceFillReply =
  | { status: 'ok'; reference: Reference }
  | { status: 'none' }
  | { status: 'canceled' }
