/**
 * The crash log's format and its one housekeeping rule.
 *
 * A record is the time, where it came from, what happened, then the first few
 * stack frames. Never the reader's words, a key or a file body: errors only.
 */

export const LOG_LIMIT_BYTES = 1024 * 1024
export const LOG_FILE = 'aside.log'
export const LOG_PREVIOUS = 'aside.log.1'

export interface CrashRecord {
  at?: number | Date
  source: string
  message: string
  stack?: string
}

/** One newline-terminated record; the stack is capped so one error is one entry. */
export function formatLogLine(record: CrashRecord): string {
  const when = new Date(record.at ?? Date.now()).toISOString()
  const source = record.source.replace(/[\r\n]+/g, ' ').trim() || 'main'
  const message = record.message.replace(/\r?\n/g, ' ').trim().slice(0, 500) || '(无消息)'
  const stack = (record.stack ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 4)
  const lines = [`${when} [${source}] ${message}`]
  for (const line of stack) lines.push(`  ${line}`)
  return `${lines.join('\n')}\n`
}

/** The append that would cross the limit starts the next file. */
export function shouldRotate(size: number, limit = LOG_LIMIT_BYTES): boolean {
  return Number.isFinite(size) && size >= limit
}
