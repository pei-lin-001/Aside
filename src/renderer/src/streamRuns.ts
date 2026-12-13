import { CONTINUE_SCAN_MAX, stripRepeatedStart } from '../../shared/continuation.ts'
import type { ChatEvent, ChatMessage, Part, Session, ToolCall, Usage } from '../../shared/types'
import { processDuration } from './answerParts.ts'
import * as tree from './session.ts'

/**
 * One request in flight, and the conversation, aside and node it writes into.
 *
 * A run belongs to its session, not to what the window happens to show: the
 * reader can switch conversations, or work in another one, while it streams.
 * Events are routed by `requestId` to this record, never to "the current
 * session".
 */
export interface StreamRun {
  requestId: string
  sessionId: string
  threadId: string
  nodeId: string
  /** When the first token arrived; the live tok/s clock starts here. */
  firstTokenAt?: number
  /**
   * The reader stopped it. The UI no longer calls it running, but the turn's
   * tail (a final tool row, the last wire) still belongs to it until the main
   * process reports the end.
   */
  stopped?: boolean
  /** The request reached the main process. A run stopped before this sends nothing. */
  started?: boolean
  /** A tool ran since the last prose, so the next prose starts a new paragraph. */
  afterTool?: boolean
  /** An automatic retry is waiting; the live label reads 重试 1/2. */
  retry?: { attempt: number; max: number }
  /**
   * The words already in the answer when the reader pressed 继续. Deltas append
   * to them; `continueDecided` records that the opening was compared once (a
   * repeated start is only ever a prefix, so later chunks cannot add one).
   */
  continueFrom?: string
  continueDecided?: boolean
}

export type RunMap = Record<string, StreamRun>

/** The three pieces of store state a run writes through. */
export interface RunState {
  session: Session | null
  /** Conversations with a run that are not on screen; events keep writing here. */
  liveSessions: Record<string, Session>
  runs: RunMap
}

export function runsOfSession(runs: RunMap, sessionId: string): StreamRun[] {
  return Object.values(runs).filter((run) => run.sessionId === sessionId)
}

export function hasRuns(runs: RunMap, sessionId: string): boolean {
  return Object.values(runs).some((run) => run.sessionId === sessionId)
}

/** This thread's run, if it is still producing. A stopped tail is not running. */
export function activeRunForThread(
  runs: RunMap,
  sessionId: string | undefined,
  threadId: string
): StreamRun | undefined {
  if (!sessionId) return undefined
  return Object.values(runs).find(
    (run) => run.sessionId === sessionId && run.threadId === threadId && !run.stopped
  )
}

/** Whether any thread of the conversation has a live request. */
export function isGenerating(runs: RunMap, sessionId: string): boolean {
  return Object.values(runs).some((run) => run.sessionId === sessionId && !run.stopped)
}

/** Whether any conversation has a live request (the usage page's idle check). */
export function anyRunning(runs: RunMap): boolean {
  return Object.values(runs).some((run) => !run.stopped)
}

/**
 * A node whose streamed growth the context walk may skip. With two runs in one
 * conversation this names only the first; a delta in the other then costs a
 * recompute, which is the safe answer.
 */
export function liveNodeForSession(
  runs: RunMap,
  sessionId: string | undefined
): string | undefined {
  if (!sessionId) return undefined
  for (const run of Object.values(runs))
    if (run.sessionId === sessionId && !run.stopped) return run.nodeId
  return undefined
}

/** The conversations whose rail row should show the busy mark. */
export function generatingSessionIds(runs: RunMap): Set<string> {
  const ids = new Set<string>()
  for (const run of Object.values(runs)) if (!run.stopped) ids.add(run.sessionId)
  return ids
}

/**
 * The session a run writes into: the open one, or the copy kept for a
 * conversation the reader has switched away from.
 */
export function runSession(state: RunState, run: StreamRun): Session | undefined {
  if (state.session?.id === run.sessionId) return state.session
  return state.liveSessions[run.sessionId]
}

/** The store patch that writes a changed session back where it lives. */
export function writeRunSession(state: RunState, next: Session): Partial<RunState> {
  if (state.session?.id === next.id) return { session: next }
  if (!state.liveSessions[next.id]) return {}
  return { liveSessions: { ...state.liveSessions, [next.id]: next } }
}

export function addRun(state: RunState, run: StreamRun): Partial<RunState> {
  return { runs: { ...state.runs, [run.requestId]: run } }
}

export function patchRun(state: RunState, run: StreamRun): Partial<RunState> {
  return { runs: { ...state.runs, [run.requestId]: run } }
}

/**
 * Before another conversation takes the screen: keep the open one readable by
 * its runs. Without this, a run would find neither the open slot nor a copy
 * once the switch rendered someone else.
 */
export function parkSession(state: RunState): Partial<RunState> {
  const session = state.session
  if (!session || !hasRuns(state.runs, session.id)) return {}
  if (state.liveSessions[session.id] === session) return {}
  return { liveSessions: { ...state.liveSessions, [session.id]: session } }
}

/**
 * The conversation the reader switched back to. Its live copy is fresher than
 * the file on disk (the last frame may not be saved), so it is adopted as is
 * and leaves the background map; events now write to the open slot.
 */
export function adoptSession(state: RunState, sessionId: string): Partial<RunState> | undefined {
  const live = state.liveSessions[sessionId]
  if (!live) return undefined
  const rest = { ...state.liveSessions }
  delete rest[sessionId]
  return { session: live, liveSessions: rest }
}

/** The run is over: later events are not its own. */
export function removeRun(state: RunState, requestId: string): Partial<RunState> {
  if (!state.runs[requestId]) return {}
  const runs = { ...state.runs }
  delete runs[requestId]
  return { runs }
}

/** Mark a run stopped without forgetting where its tail still lands. */
export function stopRun(state: RunState, requestId: string): Partial<RunState> {
  const run = state.runs[requestId]
  if (!run || run.stopped) return {}
  return { runs: { ...state.runs, [requestId]: { ...run, stopped: true } } }
}

/** A conversation is gone: its runs go with it, and so does any background copy. */
export function forgetSession(state: RunState, sessionId: string): Partial<RunState> {
  const runs: RunMap = {}
  for (const [requestId, run] of Object.entries(state.runs))
    if (run.sessionId !== sessionId) runs[requestId] = run
  const liveSessions = { ...state.liveSessions }
  delete liveSessions[sessionId]
  return { runs, liveSessions }
}

/** A stream keeps flowing into whichever part of its own kind is currently last. */
export function appendPart(parts: Part[] | undefined, kind: 'text' | 'reasoning', text: string): Part[] {
  const list = parts ?? []
  if (!text) return list
  const last = list[list.length - 1]
  if (last?.kind === kind) return [...list.slice(0, -1), { kind, text: last.text + text }]
  return [...list, { kind, text }]
}

export interface DeltaChunk {
  answer: string
  thinking: string
}

/**
 * One frame of output for one run. Thinking lands before the prose it produced,
 * and prose after a tool call starts a new paragraph.
 */
export function applyDelta(
  session: Session,
  run: StreamRun,
  chunk: DeltaChunk
): { session: Session; run: StreamRun } {
  const node = session.nodes[run.nodeId]
  if (!node || (!chunk.answer && !chunk.thinking)) return { session, run }
  // 继续: a model that restarted from the top repeats the tail of what was
  // already written. The opening is compared before anything is appended, so
  // the repeated run never reaches the answer (neither its text nor its parts),
  // and only the text that is really new is accepted. A repeat is a prefix, so
  // a model that has written a screenful without one has none.
  let decided = run.continueDecided
  let accepted = chunk.answer
  if (chunk.answer && run.continueFrom) {
    const written = node.content
    const incoming = accepted
    const trimmed = decided ? incoming : stripRepeatedStart(written, incoming)
    if (trimmed.length !== incoming.length) {
      accepted = trimmed
      decided = true
    } else if (!decided && incoming.length >= CONTINUE_SCAN_MAX) {
      decided = true
    }
  }
  let parts = node.parts
  if (chunk.thinking) parts = appendPart(parts, 'reasoning', chunk.thinking)
  if (accepted) parts = appendPart(parts, 'text', accepted)
  const joiner = accepted ? tree.roundJoiner(node.content, accepted, run.afterTool === true) : ''
  // The first prose after the process ends the clock the header was showing;
  // write it once so a settled message keeps its 用时.
  const processMs = accepted
    ? processDuration({ createdAt: node.createdAt, parts, processMs: node.processMs }, Date.now())
    : undefined
  const content = node.content + joiner + accepted
  const next = tree.patchNode(session, run.nodeId, {
    content,
    reasoning: (node.reasoning ?? '') + chunk.thinking,
    ...(parts ? { parts } : {}),
    ...(processMs !== undefined ? { processMs } : {}),
    // Words arriving mean the failure that a retry row was naming is past; the
    // error line would otherwise outlive the answer it was about.
    ...(chunk.answer && node.error ? { error: undefined } : {})
  })
  return {
    session: next,
    run: chunk.answer ? { ...run, afterTool: false, continueDecided: decided } : run
  }
}

/** What one round cost, added to the answer it belongs to. */
export function applyUsage(session: Session, run: StreamRun, usage: Usage): Session {
  const node = session.nodes[run.nodeId]
  if (!node) return session
  const next = tree.patchNode(session, run.nodeId, {
    usage: tree.addUsage(node.usage, usage)
  })
  // Not saved here: a tool loop reports usage between rounds, and each save
  // clones the whole session over IPC for a figure the turn's own save carries.
  return { ...next, usage: tree.totalUsage(next) }
}

/** The cumulative wire of a tool round; the caller decides whether to save it. */
export function applyWire(session: Session, run: StreamRun, messages: ChatMessage[]): Session {
  if (!session.nodes[run.nodeId]) return session
  return tree.patchNode(session, run.nodeId, { wire: messages })
}

/**
 * A tool row appears or changes state. A row that arrives after the reader
 * stopped the turn has no request to answer it any more, so a pending one is
 * settled here instead of showing two dead buttons.
 */
export function applyToolCall(
  session: Session,
  run: StreamRun,
  incoming: ToolCall,
  stopped: boolean
): Session {
  const node = session.nodes[run.nodeId]
  if (!node) return session
  const call =
    stopped && incoming.status === 'pending'
      ? { ...incoming, status: 'denied' as const, output: '已停止，没有执行' }
      : incoming
  const parts = node.parts ?? []
  const index = parts.findIndex((part) => part.kind === 'tool' && part.call.id === call.id)
  const next =
    index >= 0
      ? parts.map((part, at) => (at === index ? { kind: 'tool' as const, call } : part))
      : [...parts, { kind: 'tool' as const, call }]
  return tree.patchNode(session, run.nodeId, { parts: next })
}

/**
 * The node a reader's stop leaves behind: every open tool row is closed, the
 * process clock stops, and a turn that produced nothing says why. Only this
 * node is touched, so a run in another thread of the same conversation keeps
 * its rows.
 */
export function settleStoppedNode(session: Session, run: StreamRun, now: number): Session {
  const settled = tree.settleStoppedTools(session, run.nodeId)
  let next = tree.patchNode(settled, run.nodeId, { stopped: true, streaming: undefined })
  const node = next.nodes[run.nodeId]
  if (!node) return next
  const processMs = processDuration(node, now)
  if (processMs !== undefined) next = tree.patchNode(next, run.nodeId, { processMs })
  if (!node.content.trim()) next = tree.patchNode(next, run.nodeId, { error: '已停止生成' })
  return next
}

/**
 * Answers a crash left mid-stream. A loaded node still carrying `streaming` was
 * never closed by a final save, so it is closed here exactly as the stop button
 * would close it: open tool rows settled, the clock stopped, no spinner, and
 * the same 已停止 marker the button writes. A conversation that never crashed
 * has no such node and is returned untouched.
 */
export function settleInterrupted(session: Session, now = Date.now()): Session {
  const interrupted = Object.entries(session.nodes).filter(([, node]) => node.streaming)
  if (!interrupted.length) return session
  let next = tree.settleStoppedTools(session)
  for (const [id, node] of interrupted) {
    const processMs = processDuration(node, now)
    next = tree.patchNode(next, id, {
      streaming: undefined,
      stopped: true,
      ...(processMs !== undefined ? { processMs } : {}),
      ...(!node.content.trim() ? { error: '已停止生成' } : {})
    })
  }
  return next
}

export interface Finished {
  session: Session
  /** The model produced an answer: only such a turn is worth naming. */
  answered: boolean
  /** The answer is on the conversation's main thread. */
  onMain: boolean
}

/**
 * The turn is over. The final node keeps its clock, a turn that produced
 * nothing says why, and a completed answer records the pair of stamps the idle
 * tok/s figure is recomputed from after a reload.
 */
export function finishSession(
  session: Session,
  run: StreamRun,
  event: Extract<ChatEvent, { type: 'done' | 'aborted' | 'error' }>,
  now: number
): Finished {
  const node = session.nodes[run.nodeId]
  if (!node) return { session, answered: false, onMain: false }
  const processMs = processDuration(node, now)
  // The final save is what ends the on-disk "still streaming" state. An aborted
  // turn also keeps the marker the stop button writes, so a reload can still
  // tell it apart from a finished answer.
  let next = tree.patchNode(session, run.nodeId, {
    streaming: undefined,
    ...(event.type === 'aborted' ? { stopped: true as const } : {}),
    ...(processMs !== undefined ? { processMs } : {})
  })
  if (event.type === 'error') {
    next = tree.patchNode(next, run.nodeId, { error: event.message })
  } else {
    if (!node.content.trim())
      next = tree.patchNode(next, run.nodeId, {
        error: event.type === 'aborted' ? '已停止生成' : '模型没有返回内容'
      })
    if (
      event.type === 'done' &&
      node.content.trim() &&
      node.usage?.output !== undefined &&
      run.firstTokenAt !== undefined
    )
      next = tree.patchNode(next, run.nodeId, {
        timing: { firstTokenAt: run.firstTokenAt, doneAt: now }
      })
  }
  return {
    session: next,
    answered: event.type === 'done' && Boolean(node.content.trim()),
    onMain: Boolean(session.threads[session.mainThreadId]?.nodeIds.includes(run.nodeId))
  }
}
