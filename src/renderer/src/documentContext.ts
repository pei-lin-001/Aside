import {
  branchNote,
  captureNote,
  docAsideNote,
  type PromptOverrides
} from '../../shared/prompts.ts'
import { EXCERPT_MAX_CHARS, excerptText, type DocumentExcerpt } from '../../shared/docExcerpt.ts'
import { estimateTokens } from '../../shared/tokens.ts'
import type { DocLocator } from '../../shared/types'
import { promptReserve, type ContextOptions } from './session.ts'

/**
 * What a request costs before its messages, and what a file aside carries with
 * its first question.
 *
 * The file is not part of the system prompt: every thread of a conversation
 * shares one prompt, byte for byte, so that a branch inheriting the main
 * column's history is a cache hit. The file therefore travels inside the
 * aside's first question, planned once when the aside is opened and then stored
 * on the thread (`Thread.excerpt`) so later turns replay the same bytes.
 */

/** A file aside's excerpt budget: enough for a window of about 120 lines. */
export const EXCERPT_TOKENS = 2000

/** The passage window spans at most this many lines around the anchor. */
export const WINDOW_LINES = 120

/** ...and at most this many tokens, so long lines cannot blow it up. */
export const WINDOW_TOKENS = 2000

/** Everything a request spends before its messages are walked. */
export interface RequestPlan {
  /** The system prompt and tools alone. */
  base: number
  /** The whole fixed cost; equal to `base` now that no text rides in the prompt. */
  reserve: number
  /** What `contextMessages`/`contextSize` add around the history. */
  options: ContextOptions
}

/**
 * One request's fixed cost, shared by the attachment gate, the request itself
 * and the stats line.
 *
 * They must not price the prompt apart: a reserve computed differently would
 * let the gate pass a file the request then trims away, and the ring under the
 * composer would measure a request other than the one sent. The prompt depends
 * only on the root and the reader's overrides, never on a thread or a file, so
 * the main column and every aside produce the same plan.
 */
export function requestPlan(input: {
  root?: string
  prompts?: PromptOverrides
  instructions?: string
}): RequestPlan {
  const system = {
    ...(input.root ? { root: input.root } : {}),
    ...(input.prompts ? { prompts: input.prompts } : {}),
    ...(input.instructions ? { instructions: input.instructions } : {})
  }
  const base = promptReserve(system)
  return {
    base,
    reserve: base,
    options: {
      note: branchNote(input.prompts),
      documentNote: docAsideNote(),
      captureNote: captureNote()
    }
  }
}

/**
 * The text a file aside's first question carries.
 *
 * The whole file wins when it fits the excerpt budget; otherwise the window
 * around the anchor travels, widened to a nearby heading and capped by tokens.
 * An empty file has nothing to carry, and a whole-file anchor (only old data has
 * one) cannot be narrowed to a passage. The result is stored, never recomputed:
 * a second turn of the same aside has to replay the first question's bytes.
 */
export function planExcerpt(input: {
  /** Project-relative path; the model needs to know which file this is. */
  title: string
  /** The file's text as it is open now (decoded, newlines folded). */
  text: string
  locator: DocLocator
}): DocumentExcerpt | undefined {
  if (!input.text) return undefined
  // Price the block exactly as it will be sent, path line included.
  const whole: DocumentExcerpt = { title: input.title, text: input.text, mode: 'whole' }
  if (estimateTokens(excerptText(whole)) <= EXCERPT_TOKENS) return whole
  if (input.locator.kind !== 'text') return undefined

  const lines = input.text.split('\n')
  const headings = headingLines(lines)
  const window = windowAround(lines, headings, input.locator)
  if (!window) return undefined
  let text = window.text
  let toLine = window.toLine
  if (text.length > EXCERPT_MAX_CHARS) {
    text = text.slice(0, EXCERPT_MAX_CHARS)
    // The line row has to describe the lines that really travel: a hard cut in
    // the middle of the window drops everything after it.
    toLine = Math.min(toLine, window.fromLine + text.split('\n').length - 1)
  }
  return {
    title: input.title,
    text,
    mode: 'lines',
    fromLine: window.fromLine,
    toLine
  }
}

/**
 * The text a PDF text aside's first question carries: this one page, not the
 * whole document. The whole page travels when it fits the excerpt budget; a
 * 300-page book cannot, and an attachment is a different pipeline. Otherwise
 * the window around the anchor travels, capped by lines, tokens and characters.
 *
 * Page text has no Markdown headings, so there is no heading to snap the window
 * to; only the line window and the token budget decide its edges.
 */
export function planPdfExcerpt(input: {
  /** Project-relative path, so the model knows which file this is. */
  title: string
  /** 1-based page number. */
  page: number
  /** `buildPageText().text` for that page. */
  pageText: string
  locator: Extract<DocLocator, { kind: 'pdfText' }>
}): DocumentExcerpt | undefined {
  const page = input.page
  if (!Number.isInteger(page) || page < 1) return undefined
  const text = input.pageText
  if (!text) return undefined
  const whole: DocumentExcerpt = { title: input.title, text, mode: 'whole', page }
  if (estimateTokens(excerptText(whole)) <= EXCERPT_TOKENS) return whole

  const lines = text.split('\n')
  const clamp = (line: number) => Math.max(1, Math.min(lines.length, Math.floor(line)))
  const from = clamp(input.locator.lineStart)
  const to = Math.max(from, clamp(input.locator.lineEnd))
  const half = Math.floor(WINDOW_LINES / 2)
  let start = clamp(from - half)
  let end = clamp(to + half)
  const windowText = () => lines.slice(start - 1, end).join('\n')
  while (estimateTokens(windowText()) > WINDOW_TOKENS && (start < from || end > to)) {
    // Take lines from the side with more slack so the anchor stays in the
    // middle; the anchor's own lines are never dropped.
    if (end > to && (end - to >= from - start || start === from)) end -= 1
    else start += 1
  }
  let out = windowText()
  let toLine = end
  if (out.length > EXCERPT_MAX_CHARS) {
    out = out.slice(0, EXCERPT_MAX_CHARS)
    // The line row describes the lines that really travel.
    toLine = Math.min(end, start + out.split('\n').length - 1)
  }
  return { title: input.title, text: out, mode: 'lines', fromLine: start, toLine, page }
}

/** 1-based line numbers of markdown headings; a heading is `# ` through `###### `. */
function headingLines(lines: string[]): number[] {
  const found: number[] = []
  lines.forEach((line, index) => {
    if (/^#{1,6} /.test(line)) found.push(index + 1)
  })
  return found
}

/**
 * The lines around the anchor, widened to the nearest heading boundary when one
 * is within reach. A heading far above the window would drag in a whole section
 * and the token cap would have to cut it right back, so only a nearby one snaps
 * the start; the same for the next heading after the end.
 */
function windowAround(
  lines: string[],
  headings: number[],
  locator: Extract<DocLocator, { kind: 'text' }>
): { text: string; fromLine: number; toLine: number } | undefined {
  if (!lines.length) return undefined
  const clamp = (line: number) => Math.max(1, Math.min(lines.length, Math.floor(line)))
  const from = clamp(locator.lineStart)
  const to = Math.max(from, clamp(locator.lineEnd))
  const half = Math.floor(WINDOW_LINES / 2)
  let start = clamp(from - half)
  let end = clamp(to + half)

  const before = headings.filter((line) => line <= start).at(-1)
  if (before !== undefined && before >= from - WINDOW_LINES) start = before
  const next = headings.find((line) => line > end)
  if (next !== undefined && next - 1 <= to + WINDOW_LINES) end = next - 1

  const text = () => lines.slice(start - 1, end).join('\n')
  while (estimateTokens(text()) > WINDOW_TOKENS && (start < from || end > to)) {
    // Take lines from the side with more slack so the anchor stays in the
    // middle; the anchor's own lines are never dropped.
    if (end > to && (end - to >= from - start || start === from)) end -= 1
    else start += 1
  }
  return { text: text(), fromLine: start, toLine: end }
}
