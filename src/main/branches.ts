import type { MessageNode, Session, Thread } from '../shared/types.ts'
import { threadChain, threadLabel } from '../renderer/src/session.ts'

/**
 * What the model is told when it asks about the conversation's branches.
 *
 * The data is the session a conversation already stores: every thread but the
 * main one is a branch, its first question names what it was opened on, and its
 * nodes are the questions and answers the reader saw. Reading it is the same
 * operation the renderer performs, so a branch looks the same from both sides.
 *
 * Kept pure and Electron-free: the main process reads the session file and this
 * turns it into the answer, and a test can hand it a session directly.
 */

/** A branch's id, where it hung off, its title and size, for the listing. */
export interface BranchRow {
  id: string
  /** The passage the reader selected, or the file locator, at creation. */
  on: string
  title: string
  rounds: number
  updatedAt: number
}

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/**
 * What this branch was opened on, as one short line. A message anchor carries
 * the passage that was selected; a file anchor carries the file and a place in
 * it; the capture variants say what was framed.
 */
export function branchOrigin(session: Session, thread: Thread): string {
  if (thread.anchor?.kind === 'node') {
    const node = session.nodes[thread.anchor.nodeId]
    if (thread.quote?.trim()) return `「${clip(thread.quote, 40)}」`
    if (node) return `${node.role === 'user' ? '问' : '答'}：${clip(node.content, 40)}`
    return '（原句已不在这条对话里）'
  }
  if (thread.anchor?.kind === 'doc') {
    const locator = thread.anchor.locator
    const doc = thread.anchor.doc
    const where =
      doc.kind === 'file'
        ? doc.path
        : doc.kind === 'paper'
          ? '论文'
          : '草稿'
    if (locator.kind === 'whole') return `${where} · 整篇`
    if (locator.kind === 'text') return `${where} · 第 ${locator.lineStart}–${locator.lineEnd} 行`
    if (locator.kind === 'pdfText')
      return `${where} · 第 ${locator.page} 页 · 第 ${locator.lineStart}–${locator.lineEnd} 行`
    if (locator.kind === 'pdfRegion') return `${where} · 第 ${locator.page} 页框选`
    if (locator.kind === 'imageRegion') return `${where} · 框选`
    return `${where} · 一段正文`
  }
  return '（没有锚点）'
}

/** One row per branch, in the order they were opened. */
export function branchRows(session: Session): BranchRow[] {
  const rows: BranchRow[] = []
  for (const thread of Object.values(session.threads)) {
    if (thread.id === session.mainThreadId) continue
    const rounds = thread.nodeIds.filter((id) => session.nodes[id]?.role === 'user').length
    rows.push({
      id: thread.id,
      on: branchOrigin(session, thread),
      title: threadLabel(session, thread),
      rounds,
      updatedAt: threadUpdatedAt(session, thread)
    })
  }
  return rows.sort((a, b) => a.updatedAt - b.updatedAt)
}

/** The newest moment this branch changed: its own answer, or its creation. */
function threadUpdatedAt(session: Session, thread: Thread): number {
  let newest = thread.createdAt
  for (const id of thread.nodeIds) {
    const node = session.nodes[id]
    if (node && node.createdAt > newest) newest = node.createdAt
  }
  return newest
}

/**
 * The listing as one tool result: one line per branch, oldest first. Empty is
 * said plainly rather than by an empty string, because "nothing" and "not
 * loaded" read the same otherwise.
 */
export function describeBranches(session: Session): string {
  const rows = branchRows(session)
  if (!rows.length) return '这场对话还没有分支。'
  return [
    `${rows.length} 个分支：`,
    ...rows.map(
      (row) => `${row.id}｜${row.on}｜${row.title}｜${row.rounds} 轮`
    )
  ].join('\n')
}

/**
 * One branch's whole text: every question and answer, marked, in the order the
 * reader saw it. Inherited history is not repeated — the model already has the
 * prefix — and a passage the branch was opened on opens the text instead.
 *
 * `max` clips the whole answer, so a long thread cannot crowd out the turn; the
 * caller passes the same token budget it gives any other tool result.
 */
export function describeBranch(
  session: Session,
  threadId: string,
  max: number
): { ok: boolean; text: string } {
  const thread = session.threads[threadId]
  if (!thread) return { ok: false, text: `没有这个分支：${threadId}. 调 branches 看可用的 id。` }
  if (threadId === session.mainThreadId)
    return { ok: false, text: '这条线程是主对话，不是分支。' }
  if (!thread.nodeIds.length)
    return { ok: true, text: `分支 ${threadId}（${threadLabel(session, thread)}）还没有内容。` }

  const chain = threadChain(session, threadId)
  const depth = chain.length - 1
  const head = [
    `分支 ${threadId}｜${branchOrigin(session, thread)}｜${threadLabel(session, thread)}｜${
      thread.nodeIds.filter((id) => session.nodes[id]?.role === 'user').length
    } 轮${depth > 1 ? `｜在第 ${depth} 层` : ''}`
  ]
  if (thread.excerpt) {
    const { title, text } = thread.excerpt
    const range =
      thread.excerpt.mode === 'lines'
        ? `第 ${thread.excerpt.fromLine ?? 1}–${thread.excerpt.toLine ?? ''} 行`
        : '整篇'
    head.push(`摘录：文件 ${title} 的 ${range}`)
    head.push(clip(text, 600))
  }
  const body: string[] = []
  for (const id of thread.nodeIds) {
    const node: MessageNode | undefined = session.nodes[id]
    if (!node) continue
    // An empty answer (a failed or stopped round) is not worth reading, but a
    // question the reader asked always is.
    if (node.role === 'user') body.push(`问：${node.content}`)
    else if (node.content.trim()) body.push(`答：${node.content}`)
  }
  const text = [...head, '', ...body].join('\n')
  return {
    ok: true,
    text: text.length > max ? `${text.slice(0, max)}\n…（已截断，原文 ${text.length} 字）` : text
  }
}
