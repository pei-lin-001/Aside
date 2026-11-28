import {
  branchNote,
  docAsideNote,
  documentSectionText,
  type DocumentSection,
  type PromptOverrides
} from '../../shared/prompts.ts'
import { estimateTokens } from '../../shared/tokens.ts'
import type { DocLocator } from '../../shared/types'
import { promptReserve, type ContextOptions } from './session.ts'

/**
 * How much of the document goes into a request.
 *
 * The document is the shared system-prompt prefix of every aside on it, so the
 * section depends only on the text, the title and this plan — never on the
 * anchor. The anchor only decides which lines travel with the first question,
 * and the plan is a pure function of (text, anchor, budget): the same inputs
 * replay the same bytes, which is what keeps later turns a cache hit.
 */

/** The document may take at most this share of what is left after the prompt. */
export const DOC_SHARE = 0.6

/** Ceiling when no window is known: a few hundred pages is not a better answer. */
export const DOC_WHOLE_MAX = 48000

/** More outline rows than this are not read and only cost prefix. */
export const OUTLINE_MAX_LINES = 200

/** One outline row: its line number and the start of the line, nothing more. */
const OUTLINE_ENTRY_MAX = 200

/** The passage window spans at most this many lines around the anchor. */
export const WINDOW_LINES = 120

/** ...and at most this many tokens, so long lines cannot blow it up. */
export const WINDOW_TOKENS = 2000

/** Below this the section is a title line and the quote: nothing else fits. */
export const DOC_MIN_TOKENS = 200

/** The lines sent with an aside's first question when the prompt has the outline. */
export interface DocumentWindow {
  text: string
  /** 1-based, inclusive. */
  fromLine: number
  toLine: number
}

export interface DocumentPlan {
  /** The section the system prompt carries; never absent, at worst one line. */
  section: DocumentSection
  /** Only in outline mode: the text around the anchor, sent with the first question. */
  window?: DocumentWindow
  /** What the section itself costs; the prompt's own cost is priced elsewhere. */
  tokens: number
}

/** The open document as one request needs it, captured when the reader sends. */
export interface OpenDocument {
  /** The file's path inside the project: `docLabel` would drop what names it. */
  title: string
  text: string
  /** The locator of the aside this thread belongs to, when it has one. */
  anchor?: DocLocator
}

/** Everything a request spends or says before its messages are walked. */
export interface RequestPlan {
  /** The system prompt and tools alone, without the document section. */
  base: number
  /** The whole fixed cost, document section included. */
  reserve: number
  /** What `contextMessages`/`contextSize` add around the history. */
  options: ContextOptions
  /** The section the main process puts in the system prompt, when there is one. */
  document?: DocumentSection
}

/**
 * One request's fixed cost, shared by the attachment gate, the request itself
 * and the stats line.
 *
 * The three must not price the document apart: a reserve or a note computed
 * differently would let the gate pass a file the request then trims away, and
 * the ring under the composer would measure a request other than the one sent.
 * `snapshot` is the text read when the reader pressed send, not the store's
 * current one: a re-read between the gate and the request would change the
 * bytes the two sides agreed on.
 */
export function requestPlan(input: {
  root?: string
  prompts?: PromptOverrides
  /** The preset's window; 0 means the model published none. */
  limit: number
  /** The document captured at send time; absent for a conversation. */
  snapshot?: OpenDocument
}): RequestPlan {
  const system = {
    ...(input.root ? { root: input.root } : {}),
    ...(input.prompts ? { prompts: input.prompts } : {})
  }
  const base = promptReserve(system)
  const source = input.snapshot
  const plan = source
    ? planDocumentContext({
        title: source.title,
        text: source.text,
        ...(source.anchor ? { anchor: source.anchor } : {}),
        base,
        limit: input.limit
      })
    : undefined
  return {
    base,
    reserve: plan ? promptReserve({ ...system, document: plan.section }) : base,
    options: {
      note: branchNote(input.prompts),
      documentNote: docAsideNote(),
      ...(plan?.window ? { documentWindow: plan.window } : {})
    },
    ...(plan ? { document: plan.section } : {})
  }
}

export function planDocumentContext(input: {
  title: string
  text: string
  anchor?: DocLocator
  /** The system prompt without the document, i.e. today's `promptReserve()`. */
  base: number
  /** The preset's window; 0 means the model published none. */
  limit: number
}): DocumentPlan {
  const lines = input.text.split('\n')
  const headings = headingLines(lines)
  const available = input.limit > 0 ? input.limit - input.base : DOC_WHOLE_MAX
  const docAllow = Math.max(0, available) * DOC_SHARE

  if (docAllow < DOC_MIN_TOKENS) return titlePlan(input.title)

  const whole: DocumentSection = { title: input.title, text: input.text, mode: 'whole' }
  const wholeTokens = estimateTokens(documentSectionText(whole))
  if (wholeTokens <= docAllow) return { section: whole, tokens: wholeTokens }

  // The outline is a prefix of the document: when the budget runs out, the
  // rows that fit are the beginning of the text, which is also the order a
  // reader would look for a section in.
  const rows = outlineRows(lines, headings)
  const picked: string[] = []
  for (const row of rows) {
    const candidate: DocumentSection = {
      title: input.title,
      text: [...picked, row].join('\n'),
      mode: 'outline'
    }
    if (estimateTokens(documentSectionText(candidate)) > docAllow) break
    picked.push(row)
  }
  if (!picked.length) return titlePlan(input.title)

  const section: DocumentSection = {
    title: input.title,
    text: picked.join('\n'),
    mode: 'outline'
  }
  const window =
    input.anchor?.kind === 'text' ? windowAround(lines, headings, input.anchor) : undefined
  return {
    section,
    ...(window ? { window } : {}),
    tokens: estimateTokens(documentSectionText(section))
  }
}

function titlePlan(title: string): DocumentPlan {
  const section: DocumentSection = { title, text: '', mode: 'title' }
  return { section, tokens: estimateTokens(documentSectionText(section)) }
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
 * The outline: markdown headings when the text has them, otherwise the first
 * non-empty line of every hundred. Either way one row is one line, so a pasted
 * paragraph is cut instead of becoming the outline.
 */
function outlineRows(lines: string[], headings: number[]): string[] {
  if (headings.length) {
    return headings
      .slice(0, OUTLINE_MAX_LINES)
      .map((line) => outlineRow(line, lines[line - 1] ?? ''))
  }
  const rows: string[] = []
  for (let start = 0; start < lines.length && rows.length < OUTLINE_MAX_LINES; start += 100) {
    for (let at = start; at < Math.min(start + 100, lines.length); at += 1) {
      if (!lines[at].trim()) continue
      rows.push(outlineRow(at + 1, lines[at]))
      break
    }
  }
  return rows
}

function outlineRow(line: number, text: string): string {
  return `L${line} ${text.trim().slice(0, OUTLINE_ENTRY_MAX)}`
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
): DocumentWindow | undefined {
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
