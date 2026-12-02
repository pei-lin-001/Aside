import {
  branchNote,
  captureNote,
  systemPromptFor,
  type PromptOverrides
} from '../../shared/prompts.ts'
import {
  isLocalEndpoint,
  requestKind
} from '../../shared/providerConfig.ts'
import { excerptText, type DocumentExcerpt } from '../../shared/docExcerpt.ts'
import { withQuotes } from '../../shared/messageQuotes.ts'
import { manuscriptAskNote } from '../../shared/writingPrompts.ts'
import { docKey } from '../../shared/docRef.ts'
import { TOOL_SCHEMA_TOKENS, estimateTokens } from '../../shared/tokens.ts'
import { stripInlineMarkdown } from './inlineText.ts'
import { attachmentsTokens } from '../../shared/attachments.ts'
import type { PermissionMode } from '../../shared/permissions.ts'
import type {
  Anchor,
  AttachmentRef,
  ChatMessage,
  DocLocator,
  DocRef,
  MessageManuscript,
  MessageNode,
  Provider,
  Session,
  Thread,
  ToolCall,
  Usage
} from '../../shared/types'

export const uid = () =>
  Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4)

export function createSession(projectId?: string): Session {
  const mainThreadId = uid()
  const now = Date.now()
  return {
    id: uid(),
    title: '',
    createdAt: now,
    updatedAt: now,
    nodes: {},
    threads: {
      [mainThreadId]: {
        id: mainThreadId,
        parentThreadId: null,
        nodeIds: [],
        createdAt: now
      }
    },
    mainThreadId,
    ...(projectId ? { projectId } : {})
  }
}

/** What a conversation owns outside its own file, for the delete guard. */
export interface ConversationExtras {
  /** Notes written in this conversation; they outlive it and are still a loss. */
  notes?: number
  /** An unsent sentence in this conversation's composer. */
  draft?: boolean
}

/**
 * A conversation with nothing to lose: no message, no aside, no attachment on
 * either, no note written from it, no unsent sentence in its composer.
 * Deleting one of these can skip the confirmation, because the only thing lost
 * is an empty file.
 *
 * Attachments live on message nodes and on capture threads, so an empty
 * `nodes`/`threads` already covers them; notes and drafts live outside the
 * session and have to be counted by the caller.
 */
export function isEmptyConversation(
  session: Pick<Session, 'nodes' | 'threads' | 'mainThreadId'>,
  extras: ConversationExtras = {}
): boolean {
  if (Object.keys(session.nodes).length > 0) return false
  for (const id of Object.keys(session.threads)) if (id !== session.mainThreadId) return false
  if ((extras.notes ?? 0) > 0) return false
  return !extras.draft
}

/** Root-first list of threads: [main, ..., threadId]. */
export function threadChain(session: Session, threadId: string): Thread[] {
  const chain: Thread[] = []
  let current: Thread | undefined = session.threads[threadId]
  while (current) {
    chain.unshift(current)
    current = current.parentThreadId ? session.threads[current.parentThreadId] : undefined
  }
  return chain
}

/** A node on the way into a request, with what a branch's first question adds. */
interface Entry {
  node: MessageNode
  /** Set on a branch's first question: the passage that question is about. */
  quote?: string
  /** Set on a branch's first question: the note that says what kind of thread it is. */
  note?: string
  /** Set on a file aside's first question: the text the reader selected it in. */
  file?: DocumentExcerpt
}

/** The notes a thread's first question may open with, chosen by its own anchor. */
interface ThreadNotes {
  /** A branch forked from a message. */
  note?: string
  /** An aside anchored in a file's text. */
  documentNote?: string
  /** An aside anchored in a framed region; the material is an image. */
  captureNote?: string
}

/**
 * Where the next thread cuts this one. A message anchor names a node; a file
 * anchor names the parent's last message when it was opened (`after`), which
 * keeps the aside's context frozen at its birth; a file anchor without `after`
 * comes from a file written before this rule and inherits the parent whole.
 * A parent that no longer holds the named message falls back to the whole
 * parent too: a hand-edited file must not silently cut a history in half.
 */
function cutOf(thread: Thread, anchor: Anchor | undefined): string[] {
  if (anchor?.kind === 'node') {
    const at = thread.nodeIds.indexOf(anchor.nodeId)
    return at >= 0 ? thread.nodeIds.slice(0, at + 1) : thread.nodeIds
  }
  if (anchor?.kind === 'doc') {
    if (anchor.after === null) return []
    if (anchor.after) {
      const at = thread.nodeIds.indexOf(anchor.after)
      if (at >= 0) return thread.nodeIds.slice(0, at + 1)
    }
  }
  return thread.nodeIds
}

/**
 * Walks every ancestor thread, taking the messages up to the anchor the next
 * thread grew from, then the thread's own messages. A file aside's anchor
 * carries the parent's last message at creation, so the aside sees the
 * conversation as it stood when it was opened and nothing said afterwards.
 *
 * The note rides on the first question of every branch and never on the main
 * thread: the thread's own voice has to sit after the inherited history, or the
 * request diverges from the main column's cache prefix at its first token. Each
 * thread picks its note by its own anchor, so a file aside is not given a
 * branch's voice and a branch inside one still is.
 *
 * The file excerpt rides with the first question too, read from the thread row
 * itself: it is that thread's own bytes, and a caller must not be able to
 * change what a second turn replays.
 */
function walk(
  session: Session,
  threadId: string,
  includeOwn: boolean,
  excludeNodeId?: string,
  notes?: ThreadNotes
): Entry[] {
  const chain = threadChain(session, threadId)
  const out: Entry[] = []
  chain.forEach((thread, index) => {
    if (index === chain.length - 1 && !includeOwn) return
    const anchor = chain[index + 1]?.anchor
    let ids = cutOf(thread, anchor)
    const excludedAt = excludeNodeId ? ids.indexOf(excludeNodeId) : -1
    if (excludedAt >= 0) ids = ids.slice(0, excludedAt)
    // A branch says what it is and what it was opened on in its first question:
    // both have to come after the inherited history, never before it.
    const firstUser =
      index > 0
        ? thread.nodeIds.find((id) => session.nodes[id]?.role === 'user')
        : undefined
    const threadNote =
      index > 0
        ? thread.anchor?.kind === 'doc'
          ? isCaptureLocator(thread.anchor.locator)
            ? notes?.captureNote
            : notes?.documentNote
          : notes?.note
        : undefined
    for (const id of ids) {
      const node = session.nodes[id]
      // An interrupted or failed answer is not worth replaying to the model, but
      // one that ran tools before failing still has results worth keeping. A
      // question that is nothing but a file passage still carries the passage.
      if (
        node &&
        (node.content.trim() || node.wire?.length || node.attachments?.length || node.quotes?.length)
      )
        out.push(
          id === firstUser
            ? {
                node,
                ...(thread.quote ? { quote: thread.quote } : {}),
                ...(threadNote?.trim() ? { note: threadNote } : {}),
                ...(thread.excerpt ? { file: thread.excerpt } : {})
              }
            : { node }
        )
    }
  })
  // Dropping a failed answer leaves its question right before the next one, and
  // a question with no answer node at all does the same. Providers refuse two
  // user messages in a row (DeepSeek's reasoning models answer 400), so the gap
  // is filled here rather than after flattening: the note costs what it sends.
  const spaced: Entry[] = []
  for (const entry of out) {
    const previous = spaced[spaced.length - 1]
    if (previous?.node.role === 'user' && entry.node.role === 'user')
      spaced.push({ node: noAnswerNode(previous.node) })
    spaced.push(entry)
  }
  return spaced
}

/** Whether this locator's material is a framed image rather than text. */
export function isCaptureLocator(locator: Pick<DocLocator, 'kind'>): boolean {
  return locator.kind === 'pdfRegion' || locator.kind === 'imageRegion'
}

/** What a branch's first question opens with: its note, the file text, then the passage. */
export function withQuote(
  content: string,
  quote?: string,
  note?: string,
  file?: DocumentExcerpt,
  manuscript?: MessageManuscript
): string {
  const head: string[] = []
  if (note?.trim()) head.push(note.trim())
  if (file) head.push(excerptText(file))
  // The draft goes in before the passage it contains: the model reads the
  // chapter, then the words the question is about, marked inside it.
  if (manuscript?.text.trim()) head.push(manuscript.text.trim())
  if (quote?.trim()) {
    const quoted = quote
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n')
    head.push(`针对这段：\n${quoted}`)
  }
  if (!head.length) return content
  // A region aside's first question may be nothing but its screenshot; adding
  // the separator then would leave a trailing blank line in the request.
  return content ? `${head.join('\n\n')}\n\n${content}` : head.join('\n\n')
}

/**
 * Rounds are joined in `content` (`parts` keep them apart already). Without a
 * break, one round's last sentence runs into the next round's first.
 */
export function roundJoiner(content: string, next: string, afterTool: boolean): string {
  return afterTool && content && !content.endsWith('\n') && !next.startsWith('\n') ? '\n\n' : ''
}

/**
 * A stored round that ended on a tool result has no closing message. That can
 * be a stop or the model simply writing nothing more, so the note names
 * neither: it only keeps the next user message off a bare tool result.
 */
export const INTERRUPTED_NOTE = '（这一轮没有收尾。）'

/**
 * Stands in for an answer that failed or was never asked. Consecutive user
 * messages are refused by some providers (DeepSeek's reasoning models with a
 * 400), and a synthetic entry keeps `contextSize` and the trimming counting the
 * note exactly as it is sent.
 */
export const NO_ANSWER_NOTE = '（这一轮没有回答。）'

/**
 * One note object per unanswered question: `nodeCosts` is keyed by object, and
 * a fresh node every render would be measured again every time.
 */
const noAnswerNodes = new WeakMap<MessageNode, MessageNode>()

/** Notes are not stored messages, so the reader must never be shown them. */
const syntheticNodes = new WeakSet<MessageNode>()

function noAnswerNode(unanswered: MessageNode): MessageNode {
  const hit = noAnswerNodes.get(unanswered)
  if (hit) return hit
  const note: MessageNode = {
    id: `no-answer:${unanswered.id}`,
    role: 'assistant',
    content: NO_ANSWER_NOTE,
    createdAt: unanswered.createdAt
  }
  noAnswerNodes.set(unanswered, note)
  syntheticNodes.add(note)
  return note
}

/** What one settled node becomes on the wire. */
function nodeMessages(entry: Entry): ChatMessage[] {
  const { node } = entry
  if (node.role === 'user')
    return [
      {
        role: 'user',
        // The reader's words, with the file passages they quoted above them;
        // a branch's own note, excerpt and passage still open the question.
        content: withQuote(
          withQuotes(node.content, node.quotes),
          entry.quote,
          // The writing-adviser note belongs to the message that carries
          // manuscript material, not to the system prompt: the prompt stays
          // byte-identical for the cache.
          entry.note ?? (node.manuscript ? manuscriptAskNote() : undefined),
          entry.file,
          node.manuscript
        ),
        // Refs only: the main process reads the bytes and the protocol expands
        // them. A text file's blocks are added there in a fixed order.
        ...(node.attachments?.length ? { attachments: node.attachments } : {})
      }
    ]
  if (!node.wire?.length) return [{ role: 'assistant', content: node.content }]
  const wire = node.wire
  // An answer that stopped right after its tools would leave the next user
  // message directly after a tool result, which several protocols refuse.
  return wire[wire.length - 1].role === 'tool'
    ? [...wire, { role: 'assistant', content: INTERRUPTED_NOTE }]
    : wire
}

/** Sums the fields both sides reported; a field nobody reported stays out. */
export function addUsage(a: Usage | undefined, b: Usage | undefined): Usage | undefined {
  if (!a) return b
  if (!b) return a
  const out: Usage = {}
  for (const key of ['input', 'output', 'cached', 'cacheWrite'] as const) {
    const sum = (a[key] ?? 0) + (b[key] ?? 0)
    if (sum) out[key] = sum
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * The session total is derived, never incremented: a retry replaces a node's
 * usage, and an increment would leave the old round counted forever.
 */
export function totalUsage(session: Session): Usage | undefined {
  let total: Usage | undefined
  for (const node of Object.values(session.nodes)) total = addUsage(total, node.usage)
  return total
}

// The estimator and the tool block's measured size come from the shared layer:
// the agent prices the same bytes when it clips a tool result.
export { TOOL_SCHEMA_TOKENS, estimateTokens }

/**
 * Nodes are immutable and replaced on every patch, so the cost of a settled
 * message is computed once no matter how often a stream re-renders the header.
 */
const nodeCosts = new WeakMap<MessageNode, number>()

export function nodeCost(node: MessageNode): number {
  const hit = nodeCosts.get(node)
  if (hit !== undefined) return hit
  let cost = 0
  if (node.wire?.length) {
    // What is replayed is the wire, not the prose the reader sees.
    for (const message of node.wire) {
      cost += estimateTokens(message.content) + 4
      if (message.role === 'assistant')
        for (const call of message.toolCalls ?? [])
          cost += estimateTokens(call.args) + estimateTokens(call.name) + 4
    }
    if (node.wire[node.wire.length - 1].role === 'tool')
      cost += estimateTokens(INTERRUPTED_NOTE) + 4
  } else cost = estimateTokens(withQuotes(node.content, node.quotes)) + 4
  cost += attachmentsTokens(node.attachments)
  // Manuscript material is paid for by the message that carries it, so the
  // reserve a request builds includes the excerpt it will actually attach.
  if (node.manuscript) cost += estimateTokens(node.manuscript.text) + estimateTokens(manuscriptAskNote()) + 8
  nodeCosts.set(node, cost)
  return cost
}

function entryCost(entry: Entry): number {
  const base = nodeCost(entry.node)
  if (!entry.quote && !entry.note && !entry.file) return base
  return base + estimateTokens(withQuote('', entry.quote, entry.note, entry.file))
}

/** What `contextMessages`/`contextSize` add before a branch's first question. */
export interface ContextOptions {
  /**
   * The note a message-anchored branch's first question opens with, as the
   * reader's branch slot now reads. Defaults to the built-in text so a caller
   * that forgets it still sends a branch its voice.
   */
  note?: string
  /**
   * The note a document-anchored aside opens with. Absent means none, so a
   * caller that predates the document prompt sends exactly what it did before.
   */
  documentNote?: string
  /** The note a region aside opens with; defaults to the built-in text. */
  captureNote?: string
}

/** Where trimming settles once the budget is crossed, as a share of the budget. */
export const TRIM_TARGET = 0.6

/**
 * With a context budget set, the oldest messages are dropped to fit. The
 * newest message always survives, even if it alone overflows.
 *
 * Dropping "one more from the front" every turn would change the prefix on
 * every turn and the provider's cache would never hit. So the cut is a
 * function of the whole history instead: replay it growing, and when the
 * window overflows move the cut forward until the rest is down to
 * TRIM_TARGET of the budget. The cut then moves once per ~40% of growth, and
 * between moves the prefix is identical. It needs no stored state, so retries
 * and branches land on the same cut as the original run did. The cut sits on a
 * user message so the request still starts with one.
 * shortcut: whole-message trimming, no summary of what was dropped.
 */
function keptEntries(
  session: Session,
  threadId: string,
  limitTokens: number,
  excludeNodeId?: string,
  reserveTokens = 0,
  notes?: ThreadNotes
): Entry[] {
  const all = walk(session, threadId, true, excludeNodeId, notes)
  // The prompt is charged to the same budget as the messages: trimming that
  // ignores it overshoots the window by whatever the prompt costs.
  const budget = limitTokens > 0 ? Math.max(1, limitTokens - reserveTokens) : 0
  if (budget <= 0) return all

  const costs = all.map(entryCost)
  let cut = 0
  let sum = 0
  for (let at = 0; at < all.length; at++) {
    sum += costs[at]
    if (sum <= budget) continue
    while (sum > budget * TRIM_TARGET) {
      let next = cut + 1
      while (next <= at && all[next].node.role !== 'user') next += 1
      if (next > at) break
      for (let drop = cut; drop < next; drop++) sum -= costs[drop]
      cut = next
    }
  }
  return all.slice(cut)
}

/**
 * The newest manuscript material already sent in this thread's history, cuts
 * included: what a question may rely on without attaching the draft again.
 */
export function lastManuscript(
  session: Session,
  threadId: string,
  folder: string
): MessageManuscript | undefined {
  let found: MessageManuscript | undefined
  for (const entry of walk(session, threadId, true)) {
    const material = entry.node.manuscript
    if (material && material.folder === folder) found = material
  }
  return found
}

/**
 * Tokens every request spends before its first message. Without this the budget
 * is a promise the request cannot keep: the system prompt alone is over a
 * thousand tokens. The prompt is the same for every thread of a conversation,
 * so main and aside reserve the same.
 */
export function promptReserve(input: {
  root?: string
  prompts?: PromptOverrides
}): number {
  const system = systemPromptFor({
    root: input.root,
    prompts: input.prompts
  })
  // `TOOL_SCHEMA_TOKENS` is measured from the same schemas the agent sends.
  return estimateTokens(system) + (input.root ? TOOL_SCHEMA_TOKENS : 0)
}

export function contextMessages(
  session: Session,
  threadId: string,
  limitTokens = 0,
  excludeNodeId?: string,
  reserveTokens = 0,
  options?: ContextOptions
): ChatMessage[] {
  const notes = contextNotes(options)
  return keptEntries(session, threadId, limitTokens, excludeNodeId, reserveTokens, notes).flatMap(
    nodeMessages
  )
}

/** The notes the walk may put on a first question; a custom note wins even when ''. */
function contextNotes(options?: ContextOptions): ThreadNotes {
  return {
    note: options?.note ?? branchNote(),
    documentNote: options?.documentNote,
    captureNote: options?.captureNote ?? captureNote()
  }
}

/** Tokens the next request would actually send, system prompt included. */
export function contextSize(
  session: Session,
  threadId: string,
  limitTokens = 0,
  excludeNodeId?: string,
  reserveTokens = 0,
  options?: ContextOptions
): number {
  const notes = contextNotes(options)
  return (
    reserveTokens +
    keptEntries(session, threadId, limitTokens, excludeNodeId, reserveTokens, notes).reduce(
      (total, entry) => total + entryCost(entry),
      0
    )
  )
}

/**
 * What the last patch of a session replaced, keyed by the session object it
 * produced. Nothing is stored on the session itself, so nothing extra reaches
 * the save file or the IPC copy, and the record dies with the session.
 */
const lastPatch = new WeakMap<
  Session,
  { before: Record<string, MessageNode>; nodeId: string }
>()

/**
 * True when `next` differs from `previous` at most in one node — the one that is
 * currently streaming — and in nothing else a context figure would price.
 *
 * That is what lets StatsLine keep its walk: an answer that grows every frame is
 * charged by length, while the settled part is re-priced when it really changed
 * (an appended node, another node's patch, a re-costed usage). A false negative
 * only costs a recompute; the point is that a streamed delta is not one.
 */
export function onlyLiveChanged(
  previous: Session | null,
  next: Session,
  liveId?: string
): boolean {
  if (previous === next) return true
  if (!previous || !liveId) return false
  if (previous.id !== next.id || previous.threads !== next.threads) return false
  if (previous.usage !== next.usage) return false
  const patch = lastPatch.get(next)
  // Two patches between two renders leave `before` pointing at an intermediate
  // map: reported as a change, which is the safe answer.
  return patch !== undefined && patch.before === previous.nodes && patch.nodeId === liveId
}

/**
 * Ollama's window as requested. The model's own length can be 128k or more,
 * which would not fit in memory on most machines; this is what we ask for.
 */
export const OLLAMA_CTX_CAP = 32768

/**
 * The window the next request may fill. A preset's own ceiling wins, otherwise
 * the model's published length. The cap protects the reader's own GPU, so it
 * applies only when `baseURL` is a local address: a cloud endpoint allocates
 * on its side, and capping it would trim history for nothing. A local Ollama
 * that published no length still gets the cap instead of 0 — left to itself it
 * picks a window of a few thousand tokens and drops the oldest turns silently.
 */
export function effectiveContextLimit(
  presetLimit: number,
  modelLength?: number,
  baseURL?: string
): number {
  const configured = Number.isFinite(presetLimit) && presetLimit > 0 ? Math.floor(presetLimit) : 0
  const published =
    modelLength !== undefined && Number.isFinite(modelLength) && modelLength > 0
      ? Math.floor(modelLength)
      : 0
  if (configured) return configured
  if (baseURL && isLocalEndpoint(baseURL))
    return published ? Math.min(published, OLLAMA_CTX_CAP) : OLLAMA_CTX_CAP
  return published
}

/**
 * What goes into `ChatRequest.contextLimit`. It must depend only on the preset,
 * the model and the address, never on the messages: Ollama reloads the model
 * whenever num_ctx changes between requests.
 */
export function requestContextLimit(
  presetLimit: number,
  modelLength?: number,
  baseURL?: string
): number | undefined {
  const limit = effectiveContextLimit(presetLimit, modelLength, baseURL)
  return limit > 0 ? limit : undefined
}

/**
 * Only an Ollama endpoint is told a window size (num_ctx), so only there does
 * the local cap mean anything; other protocols get no cap whatever the address.
 * The protocol is the request's, not the provider's: a catalog entry may route
 * one model to another endpoint behind the same address.
 */
export const capEndpoint = (
  provider: Pick<Provider, 'kind' | 'baseURL' | 'catalogId'>,
  model?: string
): string | undefined =>
  requestKind(provider, model) === 'ollama' ? provider.baseURL : undefined

/**
 * Which stored conversations to try on start, in order. The remembered one
 * goes first, but its file may be gone (deleted by hand, or by another build),
 * so the rest follow, most recent first. An empty result means "start fresh".
 */
export function startupCandidates(activeId: string | null | undefined, listed: string[]): string[] {
  const rest = listed.filter((id) => id !== activeId)
  return activeId ? [activeId, ...rest] : rest
}

/**
 * Clears everything a previous attempt left on an answer, so the new one is
 * counted alone: its usage, its stored wire and its tool rows. The session
 * total is derived again for the same reason.
 */
export function resetAnswer(session: Session, nodeId: string): Session {
  const next = patchNode(session, nodeId, {
    content: '',
    reasoning: '',
    // The old transcript belongs to the old attempt; keep it and the new
    // tool rows would stack underneath it.
    parts: [],
    tools: [],
    wire: undefined,
    usage: undefined,
    // A new attempt gets its own clock; the old answer's speed is not its own.
    timing: undefined,
    processMs: undefined,
    error: undefined,
    createdAt: Date.now()
  })
  return { ...next, usage: totalUsage(next) }
}

/** Context minus the thread's own messages — what the margin inherits. */
export function inheritedNodes(session: Session, threadId: string): MessageNode[] {
  // The pane lists these as messages the reader inherited; a synthetic note is
  // part of the request, not history, and would read as a fake reply.
  return walk(session, threadId, false)
    .map((entry) => entry.node)
    .filter((node) => !syntheticNodes.has(node))
}

/**
 * An approval can only be answered while its turn is live. After a stop or a
 * reload the two buttons would send a click to a request that is gone, and the
 * row would sit pending forever; the click that never happened is a refusal.
 * A row that was already running has no result coming either, so it is closed
 * as an error rather than left at 执行中.
 *
 * With `onlyNodeId`, just that answer is settled: another thread's run in the
 * same conversation is still live and its rows must not be closed under it.
 */
export function settleStoppedTools(session: Session, onlyNodeId?: string): Session {
  // A pending row never ran: the click that would allow it can no longer come.
  // A running row did start; without its result the honest state is an error,
  // not 执行中 forever after a reload.
  const open = (call: ToolCall) => call.status === 'pending' || call.status === 'running'
  const settle = (call: ToolCall): ToolCall => {
    if (call.status === 'pending')
      return { ...call, status: 'denied', output: '已停止，没有执行' }
    if (call.status === 'running')
      return { ...call, status: 'error', output: '已停止，结果没有返回' }
    return call
  }
  let changed = false
  const nodes: Record<string, MessageNode> = {}
  for (const [id, node] of Object.entries(session.nodes)) {
    if (onlyNodeId && id !== onlyNodeId) {
      nodes[id] = node
      continue
    }
    const waiting =
      node.parts?.some((part) => part.kind === 'tool' && open(part.call)) ||
      node.tools?.some(open)
    if (!waiting) {
      nodes[id] = node
      continue
    }
    changed = true
    nodes[id] = {
      ...node,
      ...(node.parts
        ? {
            parts: node.parts.map((part) =>
              part.kind === 'tool' && open(part.call)
                ? { ...part, call: settle(part.call) }
                : part
            )
          }
        : {}),
      ...(node.tools ? { tools: node.tools.map(settle) } : {})
    }
  }
  return changed ? { ...session, nodes } : session
}

/**
 * Every node's forks, built once per thread table. `threads` is immutable and
 * replaced whenever a fork is added, so the cache cannot go stale; every
 * message asks this on every store update (its own subscription), where
 * scanning every thread per message per frame is a linear cost for nothing.
 */
const forksByThreads = new WeakMap<Session['threads'], Map<string, Thread[]>>()

export function threadsForkedAt(session: Session, nodeId: string): Thread[] {
  let index = forksByThreads.get(session.threads)
  if (!index) {
    index = new Map()
    for (const thread of Object.values(session.threads)) {
      // A document anchor forks from the text, not from any message.
      if (thread.anchor?.kind !== 'node') continue
      const list = index.get(thread.anchor.nodeId)
      if (list) list.push(thread)
      else index.set(thread.anchor.nodeId, [thread])
    }
    for (const list of index.values()) list.sort((a, b) => a.createdAt - b.createdAt)
    forksByThreads.set(session.threads, index)
  }
  return index.get(nodeId) ?? []
}

/**
 * A branch's label: the first thing the reader asked in it, or the passage it
 * was opened on. It is read on one line, so the markdown a question may carry
 * is stripped and a formula keeps its TeX — the places that set it with a
 * formula draw it themselves (`InlineText`).
 */
export function threadLabel(session: Session, thread: Thread): string {
  for (const id of thread.nodeIds) {
    const node = session.nodes[id]
    if (node?.role === 'user') {
      if (node.content.trim()) return stripInlineMarkdown(node.content, 28)
      if (node.attachments?.length) return '附件'
    }
  }
  // A passage just selected has no question yet; its first quoted line names it
  // in the tree and the breadcrumb until one is asked. A framed region has no
  // quote, so its page (or the fact that it is a frame) does.
  const quote = thread.quote?.trim().split('\n')[0].trim()
  if (quote) return stripInlineMarkdown(quote, 28)
  if (thread.capture) {
    const locator = thread.anchor?.kind === 'doc' ? thread.anchor.locator : undefined
    if (locator?.kind === 'pdfRegion') return `第 ${locator.page} 页`
    return '框选'
  }
  return '新分支'
}

/**
 * Whether a branch exists only because its input box was opened: nothing was
 * ever asked in it. Such a thread is not part of the conversation — it is not
 * listed, not counted, and not written to disk; closing it (or moving away from
 * it) drops it. A branch that was never typed in but carries something worth
 * keeping is not empty: a file aside's excerpt and capture are its material.
 */
export function isBlankBranch(session: Session, thread: Thread): boolean {
  if (thread.id === session.mainThreadId) return false
  if (thread.nodeIds.length) return false
  // A branch that nothing hangs from yet: no quote, no file excerpt, no capture
  // and no child branch of its own. A child is what keeps a parent on the tree
  // when it is dropped.
  if (thread.quote?.trim()) return false
  if (thread.excerpt || thread.capture) return false
  return !Object.values(session.threads).some((other) => other.parentThreadId === thread.id)
}

/** Every thread that goes when `threadId` is deleted: it and its descendants. */
export function threadSubtree(session: Session, threadId: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const walk = (id: string) => {
    if (seen.has(id) || id === session.mainThreadId) return
    seen.add(id)
    out.push(id)
    for (const thread of Object.values(session.threads))
      if (thread.parentThreadId === id) walk(thread.id)
  }
  walk(threadId)
  return out
}

/**
 * The aside a deleted branch leaves behind: its parent layer, which is the main
 * conversation when the branch hung off it. Null when the parent is gone too,
 * which the caller treats as "no focus".
 */
export function parentFocus(session: Session, threadId: string): string | null {
  const parent = session.threads[threadId]?.parentThreadId ?? null
  if (!parent || parent === session.mainThreadId) return null
  return session.threads[parent] ? parent : null
}


/** Every thread no branch hangs from, and nothing was asked in. */
export function blankBranches(session: Session): string[] {
  return Object.values(session.threads)
    .filter((thread) => isBlankBranch(session, thread))
    .map((thread) => thread.id)
}

/**
 * Removes branches and their descendants from the tree. The nodes they own go
 * with them (they are that thread's messages), everything else stays: a branch
 * is one path through the conversation, not a copy of it.
 */
export function removeThreads(session: Session, ids: readonly string[]): Session {
  if (!ids.length) return session
  const gone = new Set(ids)
  const threads: Session['threads'] = {}
  for (const [id, thread] of Object.entries(session.threads)) if (!gone.has(id)) threads[id] = thread
  const nodes: Session['nodes'] = {}
  const kept = new Set<string>()
  for (const thread of Object.values(threads)) for (const id of thread.nodeIds) kept.add(id)
  for (const [id, node] of Object.entries(session.nodes)) if (kept.has(id)) nodes[id] = node
  return touch({ ...session, threads, nodes })
}

export interface ThreadRow {
  id: string
  depth: number
  label: string
  nodeCount: number
  /** Forked but nothing asked yet — worth finding in a long list. */
  empty: boolean
  /** Last among its siblings: the row draws └ instead of ├. */
  last: boolean
  /**
   * One flag per ancestor above the parent, telling the tree whether that
   * ancestor's stem still runs down (true) or stops at its └ (false). The row's
   * own cell is drawn separately, so the length is max(0, depth - 1).
   */
  guides: boolean[]
}

/**
 * Depth-first outline of every thread, oldest fork first, for the branch tree.
 * Threads whose parent is missing still get a row instead of disappearing.
 */
export function threadOutline(session: Session): ThreadRow[] {
  const children = new Map<string, Thread[]>()
  for (const thread of Object.values(session.threads)) {
    const parent = thread.parentThreadId
    if (!parent) continue
    const list = children.get(parent)
    if (list) list.push(thread)
    else children.set(parent, [thread])
  }
  for (const list of children.values()) list.sort((a, b) => a.createdAt - b.createdAt)

  const rows: ThreadRow[] = []
  const seen = new Set<string>()
  const descend = (id: string, depth: number, guides: boolean[], last: boolean) => {
    const thread = session.threads[id]
    if (!thread || seen.has(id)) return
    seen.add(id)
    const root = id === session.mainThreadId
    // The root is the conversation, whatever file the session may have been
    // opened from: a file is not a thread's name any more.
    const label = root ? rootThreadLabel(session) : threadLabel(session, thread)
    rows.push({
      id,
      depth,
      label,
      nodeCount: thread.nodeIds.length,
      // The root of a document session never takes messages; it is not an
      // unfinished branch and must not be marked like one.
      empty: !(root && session.doc) && thread.nodeIds.length === 0,
      last,
      guides
    })
    const kids = children.get(id) ?? []
    // A root row draws no cell of its own, so its children start at the first
    // column; below that, each child repeats whether its parent's stem ran on.
    const childGuides = depth === 0 ? [] : [...guides, !last]
    kids.forEach((child, index) =>
      descend(child.id, depth + 1, childGuides, index === kids.length - 1)
    )
  }

  descend(session.mainThreadId, 0, [], true)
  for (const id of Object.keys(session.threads)) if (!seen.has(id)) descend(id, 0, [], true)
  return rows
}

/**
 * The question directly before an answer in its own thread. A note's link
 * labels itself with it, so the line reads as the question the excerpt answers
 * rather than as the excerpt's own first words.
 */
export function questionBefore(session: Session, nodeId: string): string {
  return questionsOf(session).get(nodeId) ?? ''
}

/**
 * The question for every answer, one map per session object.
 *
 * `questionBefore` is read from a store selector, i.e. once per message on
 * every store update — and a streamed frame is a store update. Indexing a
 * thread's node list each time made that quadratic in the conversation (200
 * answers × 200 frames × a linear `indexOf`). A session is immutable: every
 * delta builds a new one, so the map lives exactly as long as the session it
 * describes and is thrown away with it.
 *
 * Only answers that follow something are recorded, which is what the linear
 * walk returned: a node at the head of its thread has no question.
 */
const questions = new WeakMap<Session, Map<string, string>>()

function questionsOf(session: Session): Map<string, string> {
  const cached = questions.get(session)
  if (cached) return cached
  const map = new Map<string, string>()
  for (const thread of Object.values(session.threads)) {
    thread.nodeIds.forEach((id, index) => {
      if (index === 0 || map.has(id)) return
      const before = session.nodes[thread.nodeIds[index - 1]]
      map.set(id, before?.role === 'user' && before.content.trim() ? before.content : '')
    })
  }
  questions.set(session, map)
  return map
}

/** The thread itself or its nearest ancestor that is anchored in the document. */
function docThreadOf(session: Session, thread: Thread): Thread | undefined {
  let current: Thread | undefined = thread
  // A hand-edited file may name a cycle, and this walk runs for every thread.
  const seen = new Set<string>()
  while (current && current.id !== session.mainThreadId && !seen.has(current.id)) {
    if (current.anchor?.kind === 'doc') return current
    seen.add(current.id)
    current = current.parentThreadId ? session.threads[current.parentThreadId] : undefined
  }
  return undefined
}

/**
 * Every aside on this file: the threads anchored in its text and the branches
 * opened inside them. A file may be one of several in a conversation, so the
 * filter is the anchor's own doc, never the session's. A line number is what
 * the reader scrolls past, so it is also the order they read in; whole-file
 * asides have no position and come last. A branch inside an aside follows the
 * aside it grew from — it points into an answer, which sits beside the passage.
 */
export function asidesForDoc(session: Session, doc: DocRef): Thread[] {
  const key = docKey(doc)
  const rows: { thread: Thread; start: number | null; createdAt: number }[] = []
  for (const thread of Object.values(session.threads)) {
    if (thread.id === session.mainThreadId) continue
    const root = docThreadOf(session, thread)
    if (!root || root.anchor?.kind !== 'doc') continue
    if (docKey(root.anchor.doc) !== key) continue
    const locator = root.anchor.locator
    rows.push({
      thread,
      start: locator.kind === 'text' ? locator.start : null,
      createdAt: thread.createdAt
    })
  }
  rows.sort((a, b) => {
    if (a.start !== b.start) {
      if (a.start === null) return 1
      if (b.start === null) return -1
      return a.start - b.start
    }
    return a.createdAt - b.createdAt
  })
  return rows.map((row) => row.thread)
}

/**
 * The file anchor a thread inherits: the last one on its chain, root first.
 * A branch opened inside an aside keeps pointing at the aside's passage, so
 * the request and the marks know which file and which text the chain is about.
 * The root has none.
 */
export function docAnchorOf(
  session: Session,
  threadId: string
): Extract<Anchor, { kind: 'doc' }> | undefined {
  const chain = threadChain(session, threadId)
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const anchor = chain[index].anchor
    if (anchor?.kind === 'doc') return anchor
  }
  return undefined
}

export function depthOf(session: Session, threadId: string): number {
  return Math.max(0, threadChain(session, threadId).length - 1)
}

const touch = (session: Session): Session => ({ ...session, updatedAt: Date.now() })

export function appendNode(session: Session, threadId: string, node: MessageNode): Session {
  const thread = session.threads[threadId]
  if (!thread) return session
  return touch({
    ...session,
    nodes: { ...session.nodes, [node.id]: node },
    threads: { ...session.threads, [threadId]: { ...thread, nodeIds: [...thread.nodeIds, node.id] } },
    title:
      session.title ||
      (node.role === 'user' ? node.content.trim().slice(0, 40) : session.title)
  })
}

export function patchNode(session: Session, nodeId: string, patch: Partial<MessageNode>): Session {
  const node = session.nodes[nodeId]
  if (!node) return session
  const next = touch({ ...session, nodes: { ...session.nodes, [nodeId]: { ...node, ...patch } } })
  lastPatch.set(next, { before: session.nodes, nodeId })
  return next
}

/** Everything a file aside's first question may carry beyond its quote. */
export interface ForkExtras {
  quote?: string
  excerpt?: DocumentExcerpt
  capture?: AttachmentRef
}

/** One new thread on the tree; the anchor says where it grew from. */
function addFork(
  session: Session,
  parentThreadId: string,
  anchor: Anchor,
  presetId: string | undefined,
  extras: ForkExtras = {}
): { session: Session; threadId: string } {
  const { quote, excerpt, capture } = extras
  const thread: Thread = {
    id: uid(),
    parentThreadId,
    anchor,
    ...(quote ? { quote } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(capture ? { capture } : {}),
    nodeIds: [],
    presetId,
    createdAt: Date.now()
  }
  return {
    threadId: thread.id,
    session: touch({ ...session, threads: { ...session.threads, [thread.id]: thread } })
  }
}

export function forkThread(
  session: Session,
  parentThreadId: string,
  forkFromNodeId: string,
  presetId: string | undefined,
  quote?: string
): { session: Session; threadId: string } {
  return addFork(session, parentThreadId, { kind: 'node', nodeId: forkFromNodeId }, presetId, {
    quote
  })
}

/**
 * An aside opened in a file. The anchor carries the file, the passage and the
 * parent's last message at creation; the excerpt — and, for a framed region,
 * the screenshot — are the material its first question will carry, planned
 * once so every later turn replays the same bytes.
 */
export function forkDocThread(
  session: Session,
  parentThreadId: string,
  anchor: Omit<Extract<Anchor, { kind: 'doc' }>, 'kind'>,
  presetId: string | undefined,
  extras: ForkExtras = {}
): { session: Session; threadId: string } {
  return addFork(session, parentThreadId, { kind: 'doc', ...anchor }, presetId, extras)
}

export function setThreadPreset(session: Session, threadId: string, presetId: string): Session {
  const thread = session.threads[threadId]
  if (!thread) return session
  // A thinking level belongs to one model, so the override is dropped — not set
  // to '', which would read as an explicit "no thinking" and mask the preset's
  // own default. `undefined` means "follow the preset".
  return touch({
    ...session,
    threads: {
      ...session.threads,
      [threadId]: { ...thread, presetId, thinking: undefined }
    }
  })
}

/**
 * The conversation's permission mode: one value the main column and every
 * branch read. A branch that set its own keeps it, so a switch made while an
 * aside was focused does not silently change the column beside it.
 */
export function setSessionPermission(session: Session, permission: PermissionMode): Session {
  return touch({ ...session, permission })
}

export function setThreadPermission(
  session: Session,
  threadId: string,
  permission: PermissionMode
): Session {
  const thread = session.threads[threadId]
  if (!thread) return session
  return touch({
    ...session,
    threads: { ...session.threads, [threadId]: { ...thread, permission } }
  })
}

export function setThreadThinking(session: Session, threadId: string, thinking: string): Session {
  const thread = session.threads[threadId]
  if (!thread) return session
  return touch({ ...session, threads: { ...session.threads, [threadId]: { ...thread, thinking } } })
}

/**
 * The name of a conversation's root thread wherever it is listed: a paper's or
 * a manuscript's own conversation says whose it is (docs/model.md §四), every
 * other one is 主对话.
 */
export function rootThreadLabel(session: { paper?: { paperId: string }; manuscript?: { folder: string } }): string {
  if (session.paper?.paperId) return '论文对话'
  if (session.manuscript?.folder) return '文稿对话'
  return '主对话'
}
