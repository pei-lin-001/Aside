import type { ChatEvent, ChatMessage, ChatRequest, ToolCall, ToolSchema } from '../shared/types'
import { streamChat } from './providers'
import { keyForProvider } from './store'
import { systemPromptFor } from '../shared/prompts'
import { TOOL_SPECS, mutates, previewMutation, runTool } from './tools'

/** How many tool round-trips one answer may take before we stop it. */
const MAX_ROUNDS = 24

export interface AgentHooks {
  onEvent: (event: ChatEvent) => void
  /** Asked before a write; resolves false when the reader says no or aborts. */
  approve: (call: ToolCall) => Promise<boolean>
}

/** A short, human-readable argument line for the tool row. */
function describeArgs(name: string, args: Record<string, unknown>) {
  if (name === 'read' || name === 'ls') return String(args.path ?? '.')
  if (name === 'grep')
    return `${String(args.pattern ?? '')}${args.path ? ` · ${String(args.path)}` : ''}${args.glob ? ` · ${String(args.glob)}` : ''}`
  if (name === 'write' || name === 'edit') return String(args.path ?? '').trim() || '（未给出路径）'
  return JSON.stringify(args)
}

function parseArgs(raw: string) {
  try {
    const value = JSON.parse(raw || '{}')
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/**
 * Runs one answer to completion: streams it, executes whatever filesystem
 * tools the model asked for, and feeds the results back until it stops asking.
 */
export async function runTurn(
  req: ChatRequest,
  hooks: AgentHooks,
  signal: AbortSignal
): Promise<void> {
  const { requestId } = req
  const root = req.root
  const tools: ToolSchema[] | undefined = root
    ? TOOL_SPECS.map(({ name, description, parameters }) => ({ name, description, parameters }))
    : undefined
  // Every turn carries its voice: the main column explains, a branch continues
  // from context the reader already has.
  const system: ChatMessage = {
    role: 'system',
    content: systemPromptFor({
      voice: req.voice === 'branch' ? 'branch' : 'main',
      root,
      prompts: req.prompts
    })
  }
  const history: ChatMessage[] = [system, ...req.messages]
  let settled = false

  for (let round = 0; round < MAX_ROUNDS; round++) {
    let text = ''
    const round = await streamChat(
      { ...req, messages: history },
      await keyForProvider(req.provider),
      (channel, chunk) => {
        if (channel === 'answer') text += chunk
        hooks.onEvent({ requestId, type: 'delta', channel, text: chunk })
      },
      signal,
      tools
    )

    // Cost is reported before the round is judged: a turn that calls tools
    // was still paid for.
    if (round.usage) hooks.onEvent({ requestId, type: 'usage', usage: round.usage })

    const calls = round.calls
    if (!calls.length) {
      settled = true
      return
    }
    if (!root) throw new Error('这个模型要求调用工具，但当前对话不在项目里。')

    history.push({ role: 'assistant', content: text, toolCalls: calls })

    for (const call of calls) {
      // Stop means stop: never park on an approval nobody will answer.
      if (signal.aborted) return
      const args = parseArgs(call.args)
      const row: ToolCall = {
        id: `r${round}_${call.id}`,
        name: call.name,
        args: describeArgs(call.name, args),
        status: mutates(call.name) ? 'pending' : 'running'
      }

      let result = { ok: false, text: '' }
      if (row.status === 'pending') {
        let previewFingerprint: string
        try {
          const preview = await previewMutation(root, call.name, args)
          row.preview = preview.text
          previewFingerprint = preview.fingerprint
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          const failed: ToolCall = { ...row, status: 'error', output: message }
          hooks.onEvent({ requestId, type: 'tool', call: failed })
          history.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: `工具参数未通过安全校验：${message}`
          })
          continue
        }
        hooks.onEvent({ requestId, type: 'tool', call: row })
        const allow = await hooks.approve(row)
        if (!allow) {
          const denied = { ...row, status: 'denied' as const, output: '已拒绝' }
          hooks.onEvent({ requestId, type: 'tool', call: denied })
          history.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: '用户拒绝了这次写入，文件没有改动。'
          })
          continue
        }
        row.status = 'running'
        hooks.onEvent({ requestId, type: 'tool', call: row })
        result = await runTool(root, call.name, args, previewFingerprint)
      } else {
        hooks.onEvent({ requestId, type: 'tool', call: row })
        result = await runTool(root, call.name, args)
      }

      const done: ToolCall = {
        ...row,
        status: result.ok ? 'ok' : 'error',
        // Kept whole-ish so the row can expand; the model already has the full text.
        output: result.text.split('\n').slice(0, 24).join('\n').slice(0, 4000)
      }
      hooks.onEvent({ requestId, type: 'tool', call: done })
      history.push({
        role: 'tool',
        toolCallId: call.id,
        name: call.name,
        content: result.text
      })
      if (signal.aborted) return
    }
  }

  // Out of rounds: say so, rather than leaving the last narration as the answer.
  if (!settled)
    hooks.onEvent({
      requestId,
      type: 'delta',
      channel: 'answer',
      text: `\n\n> 工具调用到了 ${MAX_ROUNDS} 轮上限，这一轮没有收尾。`
    })
}
