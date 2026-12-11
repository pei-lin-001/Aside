/**
 * What the conversation is told about the manuscript on screen.
 *
 * The draft is not part of the system prompt and not a tool result: it travels
 * with the *question*, as a block in front of the reader's words, the way a file
 * excerpt travels with the first question of an aside. Three rules shape it:
 *
 * 1. **The prompt stays byte-identical.** A conversation with a manuscript open
 *    must still hit the provider's cache, so nothing about the draft enters the
 *    system prompt; the scenario's note (11 · 文稿选中提问) opens the message
 *    that carries the material instead.
 * 2. **One full copy per version.** Attaching 12 000 characters of chapter to
 *    every question would cost more than the conversation. The first question
 *    about a version carries the draft (or the chapter around the quoted
 *    passage); later questions about the same version carry only the passage and
 *    a line saying the rest was given earlier; a version whose text changed is
 *    new material again.
 * 3. **Stored, not rebuilt.** The material is written onto the message it was
 *    sent with, so regenerating an answer replays the same bytes instead of
 *    rendering a draft that moved on.
 */
import { Node as PMNode } from 'prosemirror-model'
import { resolveAnchor, type TextAnchor } from '../../../shared/writing/anchor/index.ts'
import { manuscriptContext } from '../../../shared/writing/context/index.ts'
import { manuscriptSchema } from '../../../shared/writing/schema/schema.ts'
import { migrateDocJson } from '../../../shared/writing/schema/json.ts'
import type { Reference } from '../../../shared/writing/schema/json.ts'
import type {
  DocRef,
  ManuscriptDocumentFile,
  MessageManuscript,
  MessageQuote,
  Session
} from '../../../shared/types.ts'
import { lastManuscript } from '../session.ts'

/**
 * The manuscript the editor is holding, as the store keeps it for the send path:
 * the document as the next save will write it, and the references its citations
 * are numbered against.
 */
export interface ManuscriptLive {
  document: ManuscriptDocumentFile
  references: Reference[]
  /** `signatureOf(document)`: what "the same version" means between two questions. */
  signature: string
}

/** The parts of the store the send path reads; a narrow shape keeps this testable. */
export interface ManuscriptSendInput {
  openDoc: { doc: DocRef; manuscript?: ManuscriptLive } | null
  session: Session
  threadId: string
  quotes?: MessageQuote[]
}

/** Said once, in selection mode: the rest of the draft is already above. */
const ALREADY_GIVEN = '（整篇文稿在前面已经给过，这次只看选中的这一段。）'

/**
 * A fingerprint of the document as the model would read it.
 *
 * Two 32-bit FNV-1a passes over the serialised JSON: 64 bits make an accidental
 * match between two drafts of one proposal implausible, and this only ever
 * decides whether to resend — the material itself always comes from the live
 * document, so a wrong answer here can cost tokens but never send stale text.
 */
export function signatureOf(document: ManuscriptDocumentFile): string {
  const text = JSON.stringify(document.doc)
  let a = 0x811c9dc5
  let b = 0x01000193 ^ text.length
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b ^ (code + index), 0x85ebca6b) >>> 0
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`
}

/** The document's own title, or '' when it has none yet. */
export function titleOfDocument(document: ManuscriptDocumentFile): string {
  const doc = PMNode.fromJSON(manuscriptSchema, migrateDocJson(document.doc))
  let title = ''
  doc.forEach((child) => {
    if (!title && child.type.name === 'title') title = child.textContent.replace(/\s+/g, ' ').trim()
  })
  return title
}

/**
 * The material one question carries, or undefined when it carries none — no
 * manuscript open, or the same version is already fully in the thread and the
 * question quotes nothing.
 */
export function manuscriptForSend(input: ManuscriptSendInput): MessageManuscript | undefined {
  const open = input.openDoc
  if (!open || open.doc.kind !== 'manuscript' || !open.manuscript) return undefined
  const folder = open.doc.folder
  const live = open.manuscript
  const doc = PMNode.fromJSON(manuscriptSchema, migrateDocJson(live.document.doc))
  const range = quotedRange(doc, input.quotes, folder)
  const previous = lastManuscript(input.session, input.threadId, folder)
  const unchanged = previous?.signature === live.signature
  if (unchanged && !range) return undefined

  // A quoted passage gets its chapter around it; a question about the draft as a
  // whole gets the draft, with no passage marked.
  const scope = unchanged ? 'selection' : range ? 'section' : 'document'
  const context = manuscriptContext(doc, live.references, range ?? { from: 0, to: 0 }, { scope })
  const text = unchanged ? `${ALREADY_GIVEN}\n\n${context.markdown}` : context.markdown
  if (!text.trim()) return undefined
  return {
    folder,
    title: titleOfDocument(live.document) || folder,
    mode: unchanged ? 'selection' : 'full',
    text,
    signature: live.signature
  }
}

/**
 * Where the question points, found again in the current draft.
 *
 * The anchors come from the quotes the composer attached, so the passage marked
 * with `⟦选中⟧` is exactly the one the reader quoted; a quote whose text is gone
 * is skipped rather than guessed at, and the question still carries the draft.
 */
function quotedRange(
  doc: PMNode,
  quotes: MessageQuote[] | undefined,
  folder: string
): { from: number; to: number } | undefined {
  for (const quote of quotes ?? []) {
    if (quote.doc.kind !== 'manuscript' || quote.doc.folder !== folder) continue
    if (quote.locator.kind !== 'manuscriptText') continue
    const anchor: TextAnchor = quote.locator.anchor
    const found = resolveAnchor(doc, anchor)
    if (found) return { from: found.from, to: found.to }
  }
  return undefined
}
