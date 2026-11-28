/**
 * Splits a streaming answer into the top-level markdown blocks that are already
 * complete and the block that is still arriving.
 *
 * Only the tail has to be parsed on every frame; each completed block above it
 * is rendered once and memoised, so the cost of a streamed frame stops growing
 * with the answer. A block is called complete only at a blank line that nothing
 * can continue:
 *
 * - no fenced code block, display math (`$$` or `\[…\]`) or HTML block is open;
 * - the next non-blank line is not a list item and is not indented, so a loose
 *   list, a list item's second paragraph, a nested list or an indented code
 *   block keeps its blank line inside the tail;
 * - the block before the blank line cannot be continued by it: a setext heading
 *   needs its `===` line directly under the text, so a block is never committed
 *   while that line is missing.
 *
 * Reference-style link definitions and footnote definitions can change how an
 * earlier block renders, so a committed block can show `[a]` as text for a while
 * after the stream has written `[a]: /url` further down. That is accepted: the
 * message's settle render is the full answer, and it fixes the block once. When
 * the splitter is unsure it keeps more in the tail — a late split only costs a
 * frame, a wrong one would change how the markdown parses.
 */

/** A reference or footnote definition: it can change how an earlier block parses. */
const DEFINITION = /^ {0,3}\[[^\]\n]+\]:/m

export function hasDefinitions(content: string): boolean {
  return DEFINITION.test(content)
}

export interface AnswerSplit {
  /** Blocks completed since `from`, in source order. */
  blocks: string[]
  /** From the end of the last completed block to the end of the source. */
  tail: string
  /** Where the tail starts; pass it back as `from` to keep the earlier blocks. */
  tailAt: number
}

export interface SplitState extends AnswerSplit {
  /** The content this state was built from. */
  source: string
}

export const emptySplit = (): SplitState => ({ source: '', blocks: [], tail: '', tailAt: 0 })

/**
 * Grows a split by one frame. A stream only appends, so earlier blocks are kept
 * as they are; anything else (a retry, a replaced answer) starts over.
 */
export function advanceSplit(state: SplitState, content: string): SplitState {
  if (state.source === content) return state
  const appends = content.startsWith(state.source)
  const next = appends ? splitAnswer(content, state.tailAt) : splitAnswer(content)
  return {
    source: content,
    blocks: appends ? [...state.blocks, ...next.blocks] : next.blocks,
    tail: next.tail,
    tailAt: next.tailAt
  }
}

type BlockKind = 'other' | 'list' | 'indented'

interface Fence {
  char: string
  length: number
}

const BLANK = /^[ \t]*$/
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/
const INDENTED = /^(?: {4}|\t)/
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/
const CLOSES = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
const HTML_LINE = /^ {0,3}</

/** Blocks that end only at their closing token, never at a blank line. */
const RAW_BLOCKS: Array<{ start: RegExp; end: string }> = [
  { start: /^ {0,3}<!--/, end: '-->' },
  { start: /^ {0,3}<!\[CDATA\[/, end: ']]>' },
  { start: /^ {0,3}<\?/, end: '?>' },
  { start: /^ {0,3}<![A-Z]/, end: '>' }
]

const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g
const VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr'
])

/** Inline code is not math: a `$$` inside one must not open a formula. */
const CODE_SPAN = /`[^`\n]*`/g
// Both bracket pairs count: `normalizeMath` rewrites `\[…\]` and `\(…\)`, and a
// pair that straddles a blank line must not be cut even if it never parses as math.
const OPEN_TEX = /(?<!\\)\\[\[(]/g
const CLOSE_TEX = /(?<!\\)\\[\]\)]/g

/**
 * A flow-math fence: `$$` at the start of a line, then a meta that may not
 * contain another `$` (micromark refuses it, and the line is inline math then).
 */
const MATH_OPEN = /^ {0,3}(\${2,})([^$\n]*)$/

const withoutCode = (line: string) => line.replace(CODE_SPAN, '')
const count = (line: string, pattern: RegExp) => withoutCode(line).match(pattern)?.length ?? 0

/** The closing fence is the opening `$$` at least as long, alone on its line. */
function closesMath(line: string, size: number): boolean {
  const match = /^ {0,3}(\$+)[ \t]*$/.exec(line)
  return match !== null && match[1].length >= size
}

function closesFence(line: string, fence: Fence): boolean {
  const match = CLOSES.exec(line)
  return match !== null && match[1][0] === fence.char && match[1].length >= fence.length
}

/** The open/close balance of the element tags on one line. */
function scanTags(line: string, depth: number): number {
  let next = depth
  for (const match of line.matchAll(TAG)) {
    if (match[3].trimEnd().endsWith('/')) continue
    const name = match[2].toLowerCase()
    if (VOID.has(name)) continue
    if (match[1]) next = Math.max(0, next - 1)
    else next += 1
  }
  return next
}

/** The next non-blank line, so a blank line can be judged by what follows it. */
function nextContent(content: string, from: number): { start: number; text: string } | null {
  let pos = from
  while (pos < content.length) {
    const newline = content.indexOf('\n', pos)
    const end = newline < 0 ? content.length : newline
    const text = content.slice(pos, end).replace(/\r$/, '')
    if (text.trim()) return { start: pos, text }
    pos = newline < 0 ? content.length : newline + 1
  }
  return null
}

/**
 * Blocks completed at or after `from`; `from` must be a `tailAt` from an earlier
 * call (or 0), so the source before it is already accounted for.
 */
export function splitAnswer(content: string, from = 0): AnswerSplit {
  const blocks: string[] = []
  let tailAt = Math.min(from, content.length)
  let blockStart = -1
  let kind: BlockKind = 'other'
  let fence: Fence | null = null
  let mathFence: number | null = null
  let tex = 0
  let htmlDepth = 0
  let htmlRaw: string | null = null

  let pos = tailAt
  while (pos < content.length) {
    const newline = content.indexOf('\n', pos)
    const lineEnd = newline < 0 ? content.length : newline
    const next = newline < 0 ? content.length : newline + 1
    const raw = content.slice(pos, lineEnd)
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw

    if (htmlRaw !== null) {
      if (line.includes(htmlRaw)) htmlRaw = null
      pos = next
      continue
    }
    if (fence !== null) {
      if (closesFence(line, fence)) fence = null
      pos = next
      continue
    }
    if (mathFence !== null) {
      if (closesMath(line, mathFence)) mathFence = null
      pos = next
      continue
    }
    if (tex > 0) {
      tex = Math.max(0, tex + count(line, OPEN_TEX) - count(line, CLOSE_TEX))
      pos = next
      continue
    }

    if (BLANK.test(line)) {
      if (htmlDepth === 0 && blockStart >= 0) {
        const look = nextContent(content, next)
        if (look !== null) {
          const indented = /^[ \t]/.test(look.text)
          const continues =
            (kind === 'list' && (indented || LIST_ITEM.test(look.text))) ||
            (kind === 'indented' && indented)
          if (!continues) {
            blocks.push(content.slice(blockStart, pos))
            tailAt = pos
            blockStart = -1
            kind = 'other'
            pos = look.start
            continue
          }
        }
      }
      pos = next
      continue
    }

    // A non-blank line starts a block, or tells the block it is a list.
    if (blockStart < 0) {
      blockStart = pos
      kind = LIST_ITEM.test(line) ? 'list' : INDENTED.test(line) ? 'indented' : 'other'
    } else if (kind !== 'list' && LIST_ITEM.test(line)) kind = 'list'

    const open = FENCE_OPEN.exec(line)
    if (open !== null) {
      fence = { char: open[1][0], length: open[1].length }
      pos = next
      continue
    }
    const math = MATH_OPEN.exec(line)
    if (math !== null) {
      mathFence = math[1].length
      pos = next
      continue
    }
    tex = Math.max(0, count(line, OPEN_TEX) - count(line, CLOSE_TEX))
    if (HTML_LINE.test(line)) {
      for (const block of RAW_BLOCKS) {
        if (!block.start.test(line)) continue
        const at = line.indexOf(block.end, line.indexOf('<') + 2)
        if (at < 0) htmlRaw = block.end
        break
      }
      if (htmlRaw === null) htmlDepth = scanTags(line, htmlDepth)
    }
    pos = next
  }

  return { blocks, tail: content.slice(tailAt), tailAt }
}
