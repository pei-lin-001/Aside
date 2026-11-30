import type { Note, Session } from '../../shared/types'
import { inlinePieces, stripInlineMarkdown } from './inlineText.ts'

/**
 * A passage of a conversation kept in the notebook.
 *
 * The note is a page the reader already keeps: an excerpt goes to its end, with
 * a link back to the answer it came from. Nothing about the answer is copied
 * out of shape — the markdown is stored as it was written, figures and fences
 * included, because a note is written in the same markdown.
 *
 * The link is `aside://answer/<sessionId>/<nodeId>`, a scheme nothing outside
 * the window answers: the note editor and the note preview intercept it and ask
 * the window to open that conversation at that answer. It is never handed to the
 * system, so a deleted target can only ever show a notice.
 */

export type AnswerRef = { sessionId: string; nodeId: string }

/** The link a note carries back to one answer. */
export function answerLink({ sessionId, nodeId }: AnswerRef): string {
  // Only the characters an id may use reach a URL; a hand-edited session file
  // cannot smuggle a path or a query into the link.
  const clean = (value: string) => value.replace(/[^\w-]/g, '')
  return `aside://answer/${clean(sessionId)}/${clean(nodeId)}`
}

/** The answer a link names, or null when the text is not one of these links. */
export function answerTarget(href: string | undefined): AnswerRef | null {
  if (!href) return null
  const match = /^aside:\/\/answer\/([\w-]+)\/([\w-]+)\/?$/.exec(href.trim())
  return match ? { sessionId: match[1], nodeId: match[2] } : null
}

/**
 * The one line that names the answer in a note: the question it answered, or
 * the answer's first words when no question is on record. Read as a label, so
 * markdown is stripped and a formula keeps its TeX.
 */
export function answerLabel(session: Session, nodeId: string, question?: string): string {
  if (question?.trim()) return plainLine(question)
  return plainLine(session.nodes[nodeId]?.content ?? '') || '一条回答'
}

/**
 * A link's text is plain: it is read in the editor's own preview, which does
 * not typeset formulas, so a formula's delimiters come off with its marks.
 */
function plainLine(source: string): string {
  const line = inlinePieces(stripInlineMarkdown(source, 40), 40)
    .map((piece) => (piece.kind === 'text' ? piece.text : piece.tex))
    .join('')
  // A short body the math guard refused as money is still a formula here: a
  // link's text lives in a preview that draws no math, and `$1$` in a label
  // reads as its own source.
  return line
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Whether the excerpt already sits at the end of the note (a second press). */
export function alreadyKept(note: Pick<Note, 'text'>, href: string): boolean {
  return (note.text ?? '').includes(href)
}

export interface AppendPlan {
  /** The note's new body, ready to be saved. */
  text: string
  /** Where the excerpt starts in that body. */
  at: number
}

/**
 * Appends an excerpt to a note: a blank line between what was there and what
 * arrives, the excerpt as it was written, then the way back. A note that is
 * still empty takes the excerpt without a leading gap.
 */
export function appendExcerpt(
  note: Pick<Note, 'text'>,
  markdown: string,
  href: string,
  label: string
): AppendPlan {
  const body = markdown.replace(/\r\n?/g, '\n').trim()
  const existing = (note.text ?? '').replace(/\r\n?/g, '\n')
  const lead = !existing.trim() ? '' : existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n'
  const at = existing.length + lead.length
  const link = `[${label}](${href})`
  return { text: `${existing}${lead}${body}\n\n— ${link}\n`, at }
}
