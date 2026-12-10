import { quotePath, quotePlace } from './messageQuotes.ts'
import type { MessageNode, MessageQuote, Session, Thread } from './types.ts'

/**
 * One conversation as Markdown a person reads outside the app.
 *
 * Only what the reader saw: questions, answers and the passages they quoted.
 * Reasoning, tool calls and wire data are process, not conversation. Branches
 * follow the main thread, each under its own heading.
 */

const BRANCH_LIMIT = 60

function quoteLines(quote: MessageQuote): string[] {
  const head = [quotePath(quote.doc), quotePlace(quote.locator)].filter(Boolean).join(' · ')
  const text = quote.text.replace(/\r\n?/g, '\n').trim()
  const lines = [`> ${head}`]
  for (const line of text.split('\n')) lines.push(line ? `> ${line}` : '>')
  return lines
}

function turn(node: MessageNode): string | null {
  if (node.role === 'user') {
    const quotes = (node.quotes ?? []).flatMap((quote) => [...quoteLines(quote), ''])
    const body = [quotes.join('\n'), node.content.trim()].filter(Boolean).join('\n')
    if (!body) return null
    return `**你**\n\n${body}`
  }
  const speaker = node.model?.trim() || '助手'
  const body = node.content.trim() || (node.error?.trim() ? `错误：${node.error.trim()}` : '')
  if (!body) return null
  return `**${speaker}**\n\n${body}`
}

function threadBody(session: Session, thread: Thread): string {
  return thread.nodeIds
    .map((nodeId) => session.nodes[nodeId])
    .filter((node): node is MessageNode => Boolean(node))
    .map(turn)
    .filter((text): text is string => Boolean(text))
    .join('\n\n')
}

/** A branch has no title field; its first question (or quote) names it. */
function branchTitle(session: Session, thread: Thread): string {
  for (const nodeId of thread.nodeIds) {
    const node = session.nodes[nodeId]
    if (node?.role !== 'user') continue
    const first = node.content.trim().split('\n')[0].trim()
    if (first) return first.slice(0, BRANCH_LIMIT)
  }
  const quote = thread.quote?.trim().split('\n')[0].trim()
  return quote ? quote.slice(0, BRANCH_LIMIT) : '新分支'
}

/** A save dialog name. Path separators and marks the file system refuses are dropped. */
export function markdownFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80)
    .trim()
  return `${cleaned || '对话'}.md`
}

export function sessionMarkdown(session: Session): string {
  const parts: string[] = [`# ${session.title.trim() || '未命名的钻研'}`]
  const main = session.threads[session.mainThreadId]
  const body = main ? threadBody(session, main) : ''
  if (body) parts.push(body)
  const branches = Object.values(session.threads)
    .filter((thread) => thread.id !== session.mainThreadId)
    .sort((a, b) => a.createdAt - b.createdAt)
  for (const thread of branches) {
    const text = threadBody(session, thread)
    if (!text && !thread.quote?.trim()) continue
    parts.push(`## 分支：${branchTitle(session, thread)}`)
    if (thread.quote?.trim()) {
      parts.push(
        thread.quote
          .trim()
          .split('\n')
          .map((line) => (line ? `> ${line}` : '>'))
          .join('\n')
      )
    }
    if (text) parts.push(text)
  }
  return `${parts.join('\n\n')}\n`
}
