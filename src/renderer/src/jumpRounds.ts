import type { MessageNode, Session } from '../../shared/types'
import { stripInlineMarkdown } from './inlineText.ts'

/** One tick of the rail: a question, the first line of it, the start of its answer. */
export interface Round {
  /** The user node id; also the anchor of the question in the thread. */
  id: string
  title: string
  /** Plain text of the answer. Empty while it streams and when it failed. */
  snippet: string
}

/** A card shows three clamped lines, so the text beyond that is wasted work. */
export const SNIPPET_CHARS = 180

/** The first line that says something; a question may open with a blank one. */
function firstLine(text: string): string {
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed) return trimmed
  }
  return ''
}

/**
 * Markdown reduced to what reads as prose. Only the shape matters here: a
 * snippet is a hint, so code, figures and markup go rather than being shown
 * as their source. Math keeps its body, which is short and still recognisable.
 */
export function plainText(markdown: string, maxChars: number): string {
  if (!markdown || maxChars <= 0) return ''
  const text = markdown
    // Fenced blocks (code, html figures, widgets) read as noise; their body is
    // dropped with the fence instead of leaking between the surrounding words.
    .replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm, ' ')
    // A fence still arriving has no partner yet; without this its code would
    // be shown as prose until the answer finishes.
    .replace(/^[ \t]*(?:`{3,}|~{3,})[^\n]*\n[\s\S]*/m, ' ')
    // A figure carries its own markup, ids and styles; none of it is a word.
    .replace(/<(figure|style|script|svg|iframe|object|table)\b[\s\S]*?<\/\1>/gi, ' ')
    // A formula keeps its delimiters in one form only: the card typesets `$…$`
    // again, and a backslash pair would be read as punctuation by the escape
    // step below.
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, body: string) => ` $${body.trim()}$ `)
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, body: string) => ` $${body.trim()}$ `)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, body: string) => ` $${body.trim()}$ `)
    // A bare URL in angle brackets would otherwise be taken for an html tag.
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
    .replace(/<[^>\n]+>/g, ' ')
    // Models escape punctuation; the backslash is not something to read.
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, '$1')
    // Images and links keep their words, never their target.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    // Block quotes, list markers, then headings: a quote can hold either.
    .replace(/^[ \t]{0,3}>[ \t]?/gm, '')
    .replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/gm, '')
    .replace(/^[ \t]*\[[ xX]\][ \t]+/gm, '')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]*/gm, '')
    .replace(/^[ \t]{0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/gm, '')
    // Emphasis markers. Underscores are left alone: they are far more often
    // part of an identifier than an italic in what this app answers.
    .replace(/[*~]/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= maxChars) return text
  // The ellipsis is the mark of the cut, not one of the kept characters.
  return `${text.slice(0, maxChars).trimEnd()}…`
}

interface CachedRound {
  answerId: string | undefined
  answerText: string | undefined
  round: Round
}

/**
 * Nodes are immutable and replaced on every patch, so a settled round is
 * derived once. The streaming answer is a new object on every frame, which is
 * why its content is compared as well: an unchanged text means no new work,
 * and only the answer that actually moved is parsed again.
 */
const cache = new WeakMap<MessageNode, CachedRound>()

function roundOf(question: MessageNode, answer: MessageNode | undefined): Round {
  const hit = cache.get(question)
  if (hit && hit.answerId === answer?.id && hit.answerText === answer?.content) return hit.round
  const round: Round = {
    id: question.id,
    // One line, marks off and a formula still in its dollars: the card sets it.
    title: stripInlineMarkdown(firstLine(question.content), 80) || (question.attachments?.length ? '附件' : ''),
    // A failed or still-streaming answer has nothing to summarise yet.
    snippet: answer ? plainText(answer.content, SNIPPET_CHARS) : ''
  }
  cache.set(question, { answerId: answer?.id, answerText: answer?.content, round })
  return round
}

/**
 * One round per question in this thread's own messages. A branch inherits its
 * parent's prefix through `walk`, not through `nodeIds`, so its inherited
 * questions are not on the rail: they belong to the pane that asked them.
 */
export function threadRounds(session: Session, threadId: string): Round[] {
  const thread = session.threads[threadId]
  if (!thread) return []
  const rounds: Round[] = []
  for (let index = 0; index < thread.nodeIds.length; index++) {
    const question = session.nodes[thread.nodeIds[index]]
    if (question?.role !== 'user') continue
    // The answer is stored right after its question; anything else (a second
    // question, the still-arriving node) means there is no answer to show.
    const next = session.nodes[thread.nodeIds[index + 1]]
    rounds.push(roundOf(question, next?.role === 'assistant' ? next : undefined))
  }
  return rounds
}

/**
 * Where the scroller must sit for a round to land `gap` below the pane's top.
 * The round's `top` is measured in the viewport, so it is turned back into a
 * content offset with the scroller's own position; the result never goes above
 * the first message, which is where a `scrollTop` would be clamped anyway.
 */
export function landingTop(scrollTop: number, nodeTop: number, origin: number, gap: number): number {
  return Math.max(0, scrollTop + nodeTop - origin - gap)
}

/**
 * Which round is in view: the last question whose top has reached the pane's
 * top area, or the first when the pane is above every question. `tops` are
 * content offsets in thread order and `viewportTop` is the scroller's
 * `scrollTop` plus whatever slack counts as "at the top".
 */
/**
 * One mark on the rail. A round is one mark; rounds too close to tell apart
 * share one, which still jumps to the first of them.
 */
export interface RailTick {
  /** First round of the mark: where a press lands and what the card names. */
  from: number
  /** Last round of the mark; equal to `from` when nothing was merged. */
  to: number
  /** Centre of the mark, in px from the rail's top. */
  top: number
  /** Hit area: the stretch of the rail this mark owns, in px. */
  height: number
}

/**
 * Where each round's mark sits on a rail `height` px tall, against a thread
 * `extent` px long.
 *
 * The marks are a map, not a menu: a round's place on the rail is where it is in
 * the thread, so a long exchange takes the room it deserves and the reader can
 * see the shape of what they are scrolling through. Two rounds closer than
 * `minGap` would read as one line anyway, so they become one mark; the group
 * keeps the first round's place and reaches to where the next mark begins.
 */
export function railTicks(
  tops: number[],
  extent: number,
  height: number,
  minGap = 3
): RailTick[] {
  if (!tops.length || height <= 0) return []
  const span = Math.max(1, extent)
  const atOf = (offset: number) => Math.min(height, Math.max(0, (offset / span) * height))
  const groups: { from: number; to: number }[] = []
  let previous = -Infinity
  for (let index = 0; index < tops.length; index++) {
    const at = atOf(tops[index])
    const last = groups[groups.length - 1]
    // `at - previous` is the gap to the previous mark's own place; a round that
    // could not be measured (Infinity) lands at the end and joins the last mark.
    if (last && !(at - previous >= minGap)) {
      last.to = index
      continue
    }
    groups.push({ from: index, to: index })
    previous = at
  }
  return groups.map((group, index) => {
    const top = atOf(tops[group.from])
    const next = groups[index + 1]
    const end = next ? atOf(tops[next.from]) : height
    return { ...group, top, height: Math.max(minGap, end - top) }
  })
}

export function activeRound(tops: number[], viewportTop: number): number {
  if (!tops.length) return -1
  let active = 0
  // No `break`: a round whose element could not be measured is passed over as
  // `Infinity` without hiding the ones after it.
  for (let index = 0; index < tops.length; index++) {
    if (tops[index] <= viewportTop) active = index
  }
  return active
}
