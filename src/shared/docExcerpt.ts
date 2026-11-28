/**
 * The passage of a file a file aside carries with its first question.
 *
 * A file is not in the system prompt: every thread of a conversation shares one
 * prompt, and a provider's prompt cache is only a hit when the prefix is byte
 * for byte what it was. So the file travels with the aside's first question
 * instead, planned when the aside is created (`planExcerpt`) and stored on the
 * thread so later turns replay exactly the same bytes.
 *
 * The type, its storage validation and the text it becomes live together here
 * because the saved form and the sent form must not drift: an excerpt that
 * reads back differently is a lost cache prefix and a question about text the
 * model no longer has.
 */

/**
 * The longest excerpt a session file keeps. A planned window is hard-cut to it,
 * and a stored excerpt longer than this is dropped on load instead of turning a
 * conversation file into a document copy.
 */
export const EXCERPT_MAX_CHARS = 12000

/** The file text a file aside's first question carries. */
export interface DocumentExcerpt {
  /** Project-relative path, so the model knows which file this is. */
  title: string
  text: string
  /** The whole text fit the budget (`whole`), or only a window around the anchor (`lines`). */
  mode: 'whole' | 'lines'
  /** 1-based, inclusive; only `lines` carries them. */
  fromLine?: number
  toLine?: number
  /** PDF only: the 1-based page these lines come from. */
  page?: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const filled = (value: unknown): value is string => typeof value === 'string' && value !== ''

const line = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 1

/**
 * An excerpt read from disk, or undefined when it is not one. A bad excerpt is
 * dropped on its own: the thread keeps its quote, its anchor and its messages,
 * and only the first question loses the file block.
 */
export function normalizeExcerpt(value: unknown): DocumentExcerpt | undefined {
  if (!isRecord(value)) return undefined
  const { title, text, mode, page } = value
  if (!filled(title) || typeof text !== 'string') return undefined
  // The cap is a storage rule: a file longer than this is not an excerpt.
  if (text.length > EXCERPT_MAX_CHARS) return undefined
  // A page is either absent (a text file) or a real page number.
  if (page !== undefined && !line(page)) return undefined
  const paged = page === undefined ? {} : { page }
  if (mode === 'whole') return { title, text, mode: 'whole', ...paged }
  if (mode !== 'lines') return undefined
  const { fromLine, toLine } = value
  if (!line(fromLine) || !line(toLine) || toLine < fromLine) return undefined
  return { title, text, mode: 'lines', fromLine, toLine, ...paged }
}

/**
 * The block a first question opens with, before the quote. One path line, the
 * page when the excerpt is from a PDF, the lines it covers when it is a
 * window, then the text itself — the same shape whether it was planned today
 * or read from a file written months ago.
 */
export function excerptText(excerpt: DocumentExcerpt): string {
  const head = `文件：${excerpt.title}`
  const page = excerpt.page === undefined ? '' : `第 ${excerpt.page} 页`
  if (excerpt.mode === 'whole')
    return page ? `${head}\n${page}：\n${excerpt.text}` : `${head}\n${excerpt.text}`
  const lines = `第 ${excerpt.fromLine}–${excerpt.toLine} 行`
  return `${head}\n${page ? `${page} · ` : ''}${lines}：\n${excerpt.text}`
}
