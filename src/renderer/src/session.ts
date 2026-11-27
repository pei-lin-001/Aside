import { systemPromptFor, type PromptOverrides } from '../../shared/prompts.ts'
import type { MessageNode, Session, Thread, Usage } from '../../shared/types'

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
        forkFromNodeId: null,
        nodeIds: [],
        createdAt: now
      }
    },
    mainThreadId,
    ...(projectId ? { projectId } : {})
  }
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

/**
 * Walks every ancestor thread, taking the messages up to and including the
 * node the next thread forked from, then the thread's own messages.
 */
function walk(
  session: Session,
  threadId: string,
  includeOwn: boolean,
  excludeNodeId?: string
): MessageNode[] {
  const chain = threadChain(session, threadId)
  const out: MessageNode[] = []
  chain.forEach((thread, index) => {
    if (index === chain.length - 1 && !includeOwn) return
    const forkPoint = chain[index + 1]?.forkFromNodeId
    const stopAt = forkPoint ? thread.nodeIds.indexOf(forkPoint) : -1
    let ids = stopAt >= 0 ? thread.nodeIds.slice(0, stopAt + 1) : thread.nodeIds
    const excludedAt = excludeNodeId ? ids.indexOf(excludeNodeId) : -1
    if (excludedAt >= 0) ids = ids.slice(0, excludedAt)
    for (const id of ids) {
      const node = session.nodes[id]
      // An interrupted or failed answer is not worth replaying to the model.
      if (node && node.content.trim()) out.push(node)
    }
  })
  return out
}

/** Sums the fields both sides reported; a field nobody reported stays out. */
export function addUsage(a: Usage | undefined, b: Usage | undefined): Usage | undefined {
  if (!a) return b
  if (!b) return a
  const out: Usage = {}
  for (const key of ['input', 'output', 'cached'] as const) {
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

/** Measured JSON size of the project tool block, in tokens. */
export const TOOL_SCHEMA_TOKENS = 520

/** CJK is roughly one token per character; latin roughly four characters. */
export function estimateTokens(text: string): number {
  let cjk = 0
  for (const char of text) if (/[\u3000-\u9fff\uff00-\uffef]/.test(char)) cjk += 1
  return Math.ceil(cjk + (text.length - cjk) / 4)
}

/**
 * With a context budget set, the oldest messages are dropped until the rest
 * fits. The newest message always survives, even if it alone overflows.
 * shortcut: whole-message trimming, no summary of what was dropped.
 */
/**
 * Nodes are immutable and replaced on every patch, so the cost of a settled
 * message is computed once no matter how often a stream re-renders the header.
 */
const nodeCosts = new WeakMap<MessageNode, number>()

function nodeCost(node: MessageNode): number {
  const hit = nodeCosts.get(node)
  if (hit !== undefined) return hit
  const cost = estimateTokens(node.content) + 4
  nodeCosts.set(node, cost)
  return cost
}

function keptNodes(
  session: Session,
  threadId: string,
  limitTokens: number,
  excludeNodeId?: string,
  reserveTokens = 0
): MessageNode[] {
  const all = walk(session, threadId, true, excludeNodeId)
  // The prompt is charged to the same budget as the messages: trimming that
  // ignores it overshoots the window by whatever the prompt costs.
  const budget = limitTokens > 0 ? Math.max(1, limitTokens - reserveTokens) : 0
  if (budget <= 0) return all

  let used = 0
  let index = all.length
  while (index > 0) {
    const cost = nodeCost(all[index - 1])
    // The newest message always survives, even if it alone overflows.
    if (index < all.length && used + cost > budget) break
    used += cost
    index -= 1
  }
  return all.slice(index)
}

/**
 * Tokens every request spends before its first message. Without this the budget
 * is a promise the request cannot keep: the system prompt alone is over a
 * thousand tokens.
 */
export function promptReserve(input: {
  voice: 'main' | 'branch'
  root?: string
  prompts?: PromptOverrides
}): number {
  const system = systemPromptFor({
    voice: input.voice,
    root: input.root,
    prompts: input.prompts
  })
  // `TOOL_SCHEMA_TOKENS` is the measured JSON size of the project tool block.
  return estimateTokens(system) + (input.root ? TOOL_SCHEMA_TOKENS : 0)
}

export function contextMessages(
  session: Session,
  threadId: string,
  limitTokens = 0,
  excludeNodeId?: string,
  reserveTokens = 0
): { role: 'user' | 'assistant'; content: string }[] {
  return keptNodes(session, threadId, limitTokens, excludeNodeId, reserveTokens).map(
    ({ role, content }) => ({ role, content })
  )
}

/** Tokens the next request would actually send, system prompt included. */
export function contextSize(
  session: Session,
  threadId: string,
  limitTokens = 0,
  excludeNodeId?: string,
  reserveTokens = 0
): number {
  return (
    reserveTokens +
    keptNodes(session, threadId, limitTokens, excludeNodeId, reserveTokens).reduce(
      (total, node) => total + nodeCost(node),
      0
    )
  )
}

/** The same ceiling is used by the header and by the next request. */
export function effectiveContextLimit(presetLimit: number, modelLength?: number): number {
  const configured = Number.isFinite(presetLimit) && presetLimit > 0 ? Math.floor(presetLimit) : 0
  const published =
    modelLength !== undefined && Number.isFinite(modelLength) && modelLength > 0
      ? Math.floor(modelLength)
      : 0
  return configured || published
}

/** Context minus the thread's own messages — what the margin inherits. */
export function inheritedNodes(session: Session, threadId: string): MessageNode[] {
  return walk(session, threadId, false)
}


export function threadsForkedAt(session: Session, nodeId: string): Thread[] {
  return Object.values(session.threads)
    .filter((t) => t.forkFromNodeId === nodeId)
    .sort((a, b) => a.createdAt - b.createdAt)
}

export function threadLabel(session: Session, thread: Thread): string {
  for (const id of thread.nodeIds) {
    const node = session.nodes[id]
    if (node?.role === 'user' && node.content.trim()) return node.content.trim().slice(0, 28)
  }
  return '新分支'
}

export interface ThreadRow {
  id: string
  depth: number
  label: string
  nodeCount: number
  /** Forked but nothing asked yet — worth finding in a long list. */
  empty: boolean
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
  const descend = (id: string, depth: number) => {
    const thread = session.threads[id]
    if (!thread || seen.has(id)) return
    seen.add(id)
    rows.push({
      id,
      depth,
      label: depth === 0 ? '主对话' : threadLabel(session, thread),
      nodeCount: thread.nodeIds.length,
      empty: thread.nodeIds.length === 0
    })
    for (const child of children.get(id) ?? []) descend(child.id, depth + 1)
  }

  descend(session.mainThreadId, 0)
  for (const id of Object.keys(session.threads)) if (!seen.has(id)) descend(id, 0)
  return rows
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
  return touch({ ...session, nodes: { ...session.nodes, [nodeId]: { ...node, ...patch } } })
}

export function forkThread(
  session: Session,
  parentThreadId: string,
  forkFromNodeId: string,
  presetId: string | undefined,
  quote?: string
): { session: Session; threadId: string } {
  const thread: Thread = {
    id: uid(),
    parentThreadId,
    forkFromNodeId,
    ...(quote ? { quote } : {}),
    nodeIds: [],
    presetId,
    createdAt: Date.now()
  }
  return {
    threadId: thread.id,
    session: touch({ ...session, threads: { ...session.threads, [thread.id]: thread } })
  }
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

export function setThreadThinking(session: Session, threadId: string, thinking: string): Session {
  const thread = session.threads[threadId]
  if (!thread) return session
  return touch({ ...session, threads: { ...session.threads, [threadId]: { ...thread, thinking } } })
}
