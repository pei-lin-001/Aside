import type { MessageNode, Part, ToolCall } from '../../shared/types'
import type { IconName } from './icons/icons'

/** Interface names for the tools the model can call. */
export const TOOL_NAME: Record<string, string> = {
  ls: '列目录',
  read: '读取',
  grep: '搜索',
  find: '查找',
  write: '写入',
  edit: '修改'
}

/** One mark per tool, so a long transcript can be scanned by verb. */
export const TOOL_ICON: Record<string, IconName> = {
  ls: 'folder',
  read: 'file',
  grep: 'search',
  find: 'find',
  write: 'file-plus',
  edit: 'edit'
}

export interface ProcessSummary {
  /** Reasoning blocks in the process. */
  thinking: number
  /** Calls made before the final answer. */
  calls: number
  failed: number
}

export interface LiveStatus {
  /** What is happening now, in the same voice as the finished summary. */
  label: string
  /** The path or pattern a running tool is pointed at, when it has one. */
  target?: string
  /** The wait before an automatic retry; it keeps its own label even mid-step. */
  retry?: boolean
}

export interface LiveStep {
  /** The part's index: the same step keeps it while it grows, so rows can move. */
  id: number
  kind: 'reasoning' | 'text' | 'tool'
  /** One line of the model's own words, or a tool's verb and target. */
  text: string
  /** The tool's mark, as ToolRow uses it; absent for prose and reasoning. */
  icon?: IconName
  state: 'running' | 'done' | 'failed'
  /** A short result a finished tool's output gives up cheaply. */
  detail?: string
}

export interface AnswerPartition {
  /** Thinking, tool calls and prose a later call interrupted, in order. */
  process: Part[]
  /** Only the text after the last call; all text when no call was made. */
  answer: Array<{ kind: 'text'; text: string }>
  /** The answer flattened for the copy button. */
  answerText: string
  summary: ProcessSummary
  /** The live line while a request is still running; null once it settles. */
  liveStatus: LiveStatus | null
  /** Approval calls, kept out of the fold so their buttons stay reachable. */
  pending: ToolCall[]
}

const failed = (call: ToolCall) => call.status === 'error' || call.status === 'denied'

/**
 * Splits what the reader came for from how the model got there. The answer is
 * the trailing prose after the last tool call, so a narration a later call
 * interrupts is process even though it arrived as ordinary text.
 */
export function partitionAnswer(parts: Part[], streaming: boolean): AnswerPartition {
  let lastCall = -1
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (parts[index].kind === 'tool') {
      lastCall = index
      break
    }
  }

  const process: Part[] = []
  const answer: AnswerPartition['answer'] = []
  parts.forEach((part, index) => {
    // Thinking is always process. Text is answer only when no call follows it.
    if (part.kind === 'text' && index > lastCall) answer.push(part)
    else process.push(part)
  })

  const summary: ProcessSummary = { thinking: 0, calls: 0, failed: 0 }
  for (const part of process) {
    if (part.kind === 'reasoning') summary.thinking += 1
    else if (part.kind === 'tool') {
      summary.calls += 1
      if (failed(part.call)) summary.failed += 1
    }
  }

  return {
    process,
    answer,
    answerText: answer.map((part) => part.text).join('\n\n'),
    summary,
    liveStatus: liveStatus(parts, streaming),
    pending: process.flatMap((part) =>
      part.kind === 'tool' && part.call.status === 'pending' ? [part.call] : []
    )
  }
}

/* --- the live preview: the last few steps in one line each ----------------- */

/** The longest tail kept for one preview row; CSS ellipsis is the safety net. */
const STEP_CHARS = 48
/** A tail shorter than this borrows its previous sentence for context. */
const SHORT_TAIL = 8

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Drops the markdown that would read as noise on a single line. */
export function stripMarkdown(text: string): string {
  return text.replace(/[*#`$]/g, '')
}

const isBreak = (char: string) => '。！？.!?\n'.includes(char)

function lastBreak(text: string, from: number): number {
  for (let index = Math.min(from, text.length - 1); index >= 0; index -= 1) {
    if (isBreak(text[index])) return index
  }
  return -1
}

/**
 * The sentence a streaming block is currently writing. A tail under eight
 * characters borrows the sentence before it, so a row never reads as a stray
 * fragment while the model is still typing.
 */
export function lastSentence(raw: string): string {
  const text = stripMarkdown(raw)
  if (!text.trim()) return ''
  const end = lastBreak(text, text.length - 1)
  if (end < 0) return collapse(text)
  let tail = collapse(text.slice(end + 1))
  if (tail.length < SHORT_TAIL) tail = collapse(text.slice(lastBreak(text, end - 1) + 1))
  return tail
}

/** Keeps the newest words in a long row and marks the missing start. */
function tailCut(text: string): string {
  const chars = [...text]
  return chars.length > STEP_CHARS ? `…${chars.slice(-STEP_CHARS).join('')}` : text
}

function toolText(call: ToolCall): string {
  const name = TOOL_NAME[call.name] ?? call.name
  const target = collapse(call.args)
  return target ? `${name} ${target}` : name
}

function hitCount(output: string): number {
  let count = 0
  for (const line of output.split('\n').slice(1)) {
    const trimmed = line.trim()
    if (trimmed && !/^…?（/.test(trimmed)) count += 1
  }
  return count
}

function readCount(output: string): number {
  let count = 0
  for (const line of output.split('\n')) if (/^\s*\d+│/.test(line)) count += 1
  return count
}

/** Only the results worth a glance; anything else leaves the row unadorned. */
function toolDetail(call: ToolCall): string | undefined {
  if (call.status !== 'ok' || !call.output) return undefined
  if (call.name === 'grep') return `${hitCount(call.output)} 处`
  if (call.name === 'find') return `${hitCount(call.output)} 个`
  if (call.name === 'read') {
    const lines = readCount(call.output)
    return lines ? `${lines} 行` : undefined
  }
  return undefined
}

function stepOf(part: Part, id: number, current: boolean): LiveStep | null {
  if (part.kind === 'tool') {
    const { call } = part
    // An approval stands outside the fold, so it never previews inside it.
    if (call.status === 'pending') return null
    const state = call.status === 'running' ? 'running' : call.status === 'ok' ? 'done' : 'failed'
    return {
      id,
      kind: 'tool',
      text: toolText(call),
      icon: TOOL_ICON[call.name] ?? 'process',
      state,
      ...(state === 'done' ? { detail: toolDetail(call) } : {})
    }
  }
  const text = tailCut(lastSentence(part.text))
  if (!text) return null
  return { id, kind: part.kind, text, state: current ? 'running' : 'done' }
}

/**
 * The newest steps for the collapsed fold, oldest first and newest last.
 * Walks backwards and stops once `max` rows are found, so a long transcript is
 * never stringified or re-split for a preview three lines tall.
 */
export function liveSteps(parts: Part[], max = 3): LiveStep[] {
  if (max <= 0) return []
  const steps: LiveStep[] = []
  for (let index = parts.length - 1; index >= 0 && steps.length < max; index -= 1) {
    const step = stepOf(parts[index], index, index === parts.length - 1)
    if (step) steps.push(step)
  }
  return steps.reverse()
}

/** The header's clock starts when the answer's node was created. */
export function elapsedSeconds(startedAt: number, now: number): number {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return 0
  return Math.max(0, Math.floor((now - startedAt) / 1000))
}

/** Milliseconds from the answer's start to the process giving way or settling. */
export function processDuration(
  node: Pick<MessageNode, 'createdAt' | 'parts' | 'processMs'>,
  now: number
): number | undefined {
  if (node.processMs !== undefined) return undefined
  const hasProcess = (node.parts ?? []).some(
    (part) => part.kind === 'reasoning' || part.kind === 'tool'
  )
  return hasProcess ? Math.max(0, now - node.createdAt) : undefined
}

/** Stored milliseconds → the whole seconds the summary prints; absent stays absent. */
export function processSeconds(processMs: number | undefined): number | undefined {
  if (processMs === undefined || !Number.isFinite(processMs)) return undefined
  return Math.max(0, Math.floor(processMs / 1000))
}

function liveStatus(parts: Part[], streaming: boolean): LiveStatus | null {
  if (!streaming) return null
  const last = parts[parts.length - 1]
  if (!last) return null
  if (last.kind === 'reasoning') return { label: '思考中' }
  if (last.kind === 'text') return { label: '回答中' }
  if (last.call.status === 'pending')
    return { label: '等待批准', target: last.call.args }
  if (last.call.status === 'running')
    return { label: TOOL_NAME[last.call.name] ?? last.call.name, target: last.call.args }
  // The call is done and the next round has not spoken yet.
  return { label: '思考中' }
}
