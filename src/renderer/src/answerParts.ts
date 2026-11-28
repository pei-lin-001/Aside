import type { Part, ToolCall } from '../../shared/types'

/** Interface names for the tools the model can call. */
export const TOOL_NAME: Record<string, string> = {
  ls: '列目录',
  read: '读取',
  grep: '搜索',
  find: '查找',
  write: '写入',
  edit: '修改'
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
