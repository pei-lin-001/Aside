/**
 * A passage the reader quoted into a question.
 *
 * Same material as a file aside, sent differently: an aside carries the file
 * with its own first question, while a quote rides on the reader's message. The
 * block the model sees is built here, next to the path and line wording the
 * message shows, so what is displayed and what is sent cannot drift.
 */

import { docLabel, normalizeDocPath, normalizeDocRef } from './docRef.ts'
import type { DocLocator, DocRef, MessageQuote } from './types'

/** The name a quote is written under: a file's path, or another document's label. */
export function quotePath(doc: DocRef): string {
  return doc.kind === 'file' ? normalizeDocPath(doc.path) : docLabel(doc)
}

/** `L12` / `L12–18`; the locator's lines are already 1-based and inclusive. */
function linesOf(locator: Extract<DocLocator, { kind: 'text' | 'pdfText' }>): string {
  const { lineStart, lineEnd } = locator
  if (!Number.isFinite(lineStart) || lineStart < 1) return ''
  if (!Number.isFinite(lineEnd) || lineEnd <= lineStart) return `L${lineStart}`
  return `L${lineStart}–${lineEnd}`
}

/**
 * The passage's place, as data: a line range, a page, or a page's lines. Empty
 * for a whole-document or a rectangle, where there is no line to name.
 */
export function quotePlace(locator: DocLocator): string {
  switch (locator.kind) {
    case 'text':
      return linesOf(locator)
    case 'pdfText':
      return [pageOf(locator.page), linesOf(locator)].filter(Boolean).join(' · ')
    case 'pdfRegion':
      return pageOf(locator.page)
    case 'paperText':
      return locator.lang === 'zh' ? '' : '(原文)'
    case 'manuscriptText':
      // A manuscript has no stable line numbering: its section is the place a
      // reader can name, and the whole section without marks is no place at all.
      return locator.anchor.headingPath.at(-1) ?? ''
    default:
      return ''
  }
}

/** `第 3 页` for a real page number; empty for a locator that has none. */
function pageOf(page: number): string {
  return Number.isInteger(page) && page > 0 ? `第 ${page} 页` : ''
}

/**
 * One quote as the model reads it: the file, where in it, then the passage as a
 * blockquote so it is not mistaken for the reader's own question. The passage
 * is markdown — a formula stays `$…$`, a fence stays fenced — because that is
 * what the reader saw and what the answer should talk about.
 */
export function quoteBlock(quote: MessageQuote): string {
  const place = quotePlace(quote.locator)
  const head = place ? `文件：${quotePath(quote.doc)}\n${place}：` : `文件：${quotePath(quote.doc)}：`
  const quoted = quote.text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n')
  return `${head}\n${quoted}`
}

/**
 * The question as the model sees it. With no quotes it is the reader's words
 * unchanged; with quotes they open the message, after nothing that depends on
 * the conversation, so the inherited prefix stays what it was.
 */
export function withQuotes(content: string, quotes: unknown): string {
  const list = quotesOf({ quotes })
  if (!list.length) return content
  const head = `${list.length > 1 ? '针对这几段：' : '针对这段：'}\n${list
    .map(quoteBlock)
    .join('\n\n')}`
  return content ? `${head}\n\n${content}` : head
}

/** A quote read from a session file, or undefined when it is not one. */
export function normalizeMessageQuote(value: unknown): MessageQuote | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const quote = value as Record<string, unknown>
  const doc = normalizeDocRef(quote.doc)
  const locator = quote.locator as DocLocator | undefined
  if (!doc || typeof quote.text !== 'string') return undefined
  if (!locator || typeof locator !== 'object' || typeof locator.kind !== 'string') return undefined
  return { doc, locator, text: quote.text }
}

/**
 * The quotes on a node, read defensively: `normalizeSession` passes nodes
 * through untouched, so a hand-edited file must lose its quotes rather than
 * take the message down with them.
 */
export function quotesOf(value: { quotes?: unknown }): MessageQuote[] {
  if (!Array.isArray(value.quotes)) return []
  return value.quotes
    .map(normalizeMessageQuote)
    .filter((quote): quote is MessageQuote => quote !== undefined)
}
