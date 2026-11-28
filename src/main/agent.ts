import type { ChatEvent, ChatMessage, ChatRequest, ToolCall, ToolSchema, WireToolCall } from '../shared/types'
import { streamChat } from './providers'
import { keyForProvider } from './store'
import { systemPromptFor } from '../shared/prompts'
import { mutates, previewMutation, runTool } from './tools'
import { toolSchemas } from '../shared/toolSchemas'
import { toolSchemaTokens } from '../shared/tokens'
import { MessageTokens, ToolResultBudget, roundCalls, stoppedRound, storedWire } from './turn'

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
  if (name === 'find')
    return `${String(args.pattern ?? '')}${args.path ? ` · ${String(args.path)}` : ''}`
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
  // A document aside is a reading desk: it may look things up in the project
  // but never change it. Without its document this is a project conversation
  // and keeps every tool.
  const readOnly = req.document !== undefined
  const tools: ToolSchema[] | undefined = root ? toolSchemas({ readOnly }) : undefined
  // One system prompt for main and branch alike: a branch inherits the main
  // column's messages, and providers only cache a prefix they have seen whole.
  const system: ChatMessage = {
    role: 'system',
    content: systemPromptFor({
      root,
      prompts: req.prompts,
      ...(req.document ? { document: req.document } : {})
    })
  }
  const history: ChatMessage[] = [system, ...req.messages]
  // What this turn added to the conversation, in the order it was sent. Reported
  // whole rounds at a time so the renderer can replay it verbatim next turn.
  const added: ChatMessage[] = []
  const reportWire = () =>
    hooks.onEvent({ requestId, type: 'wire', messages: storedWire(added) })
  // The key cannot change mid-answer, and reading it re-opens secrets.json and
  // asks the keychain to decrypt: once per turn, not once per tool round.
  const apiKey = await keyForProvider(req.provider)
  // Only new messages are tokenised, and the schema block is measured once.
  const tokens = new MessageTokens()
  const schemaTokens = toolSchemaTokens(tools ?? [])

  for (let round = 0; round < MAX_ROUNDS; round++) {
    let text = ''
    let thinking = ''
    const result = await streamChat(
      { ...req, messages: history },
      apiKey,
      (channel, chunk) => {
        if (channel === 'answer') text += chunk
        else thinking += chunk
        hooks.onEvent({ requestId, type: 'delta', channel, text: chunk })
      },
      signal,
      tools
    )

    // Cost is reported before the round is judged: a turn that calls tools
    // was still paid for.
    if (result.usage) hooks.onEvent({ requestId, type: 'usage', usage: result.usage })

    // Ids are normalised before anything is stored: every later turn replays
    // them, possibly to another provider, and a provider that reuses its ids
    // (Ollama does, on every round and every turn) would otherwise replay a
    // broken pairing.
    const calls = roundCalls(requestId, round, result.calls)
    if (!calls.length) {
      // An empty closing message would be an invalid turn on some protocols.
      if (text.trim()) {
        added.push({ role: 'assistant', content: text })
        reportWire()
      }
      return
    }
    if (!root) throw new Error('这个模型要调用工具，在项目对话里再问')

    const assistant: ChatMessage = {
      role: 'assistant',
      content: text,
      toolCalls: calls,
      ...(thinking ? { reasoning: thinking } : {}),
      ...(result.reasoningItem ? { reasoningItem: result.reasoningItem } : {})
    }
    history.push(assistant)
    // What every result of this round may spend, against the window and what
    // the conversation already costs (system, schemas and history included).
    const budget = new ToolResultBudget({
      limit: req.contextLimit,
      used: tokens.total(history) + schemaTokens
    })
    const answers: ChatMessage[] = []
    // The calls that produced a result, in order. A stopped round keeps these
    // in the wire; a call that never ran is dropped instead of left dangling.
    const completed: WireToolCall[] = []
    const answer = (call: WireToolCall, content: string) => {
      const message: ChatMessage = {
        role: 'tool',
        toolCallId: call.id,
        name: call.name,
        content
      }
      history.push(message)
      answers.push(message)
    }

    for (const [index, call] of calls.entries()) {
      // Stop means stop: never park on an approval nobody will answer. The
      // results already in hand still go into the wire below.
      if (signal.aborted) break
      const args = parseArgs(call.args)
      const row: ToolCall = {
        id: call.id,
        name: call.name,
        args: describeArgs(call.name, args),
        status: mutates(call.name) ? 'pending' : 'running'
      }
      const left = calls.length - index

      // The list already leaves the writing tools out; a model can still name
      // one from memory, and that one must not open an approval dialog.
      if (readOnly && mutates(call.name)) {
        const denied: ToolCall = { ...row, status: 'denied', output: '只读旁问' }
        hooks.onEvent({ requestId, type: 'tool', call: denied })
        answer(call, budget.take('这是关于正文的旁问，只能读项目文件，不能改。', left))
        completed.push(call)
        continue
      }

      let outcome = { ok: false, text: '' }
      if (row.status === 'pending') {
        let previewFingerprint: string
        try {
          const preview = await previewMutation(root, call.name, args)
          row.preview = preview.text
          previewFingerprint = preview.fingerprint
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          // Previewing reads the file, so a stop can land meanwhile; a row
          // emitted now would show buttons that nothing is waiting on.
          if (signal.aborted) break
          const failed: ToolCall = { ...row, status: 'error', output: message }
          hooks.onEvent({ requestId, type: 'tool', call: failed })
          answer(call, budget.take(`工具参数未通过安全校验：${message}`, left))
          completed.push(call)
          continue
        }
        if (signal.aborted) break
        hooks.onEvent({ requestId, type: 'tool', call: row })
        const allow = await hooks.approve(row)
        if (!allow) {
          // A stop is not a refusal: stop() already settled the row, and the
          // call never ran, so it does not belong in the wire.
          if (signal.aborted) break
          const denied = { ...row, status: 'denied' as const, output: '已拒绝' }
          hooks.onEvent({ requestId, type: 'tool', call: denied })
          answer(call, budget.take('用户拒绝了这次写入，文件没有改动', left))
          completed.push(call)
          continue
        }
        row.status = 'running'
        hooks.onEvent({ requestId, type: 'tool', call: row })
        // The allow click and the stop button can race: an aborted turn must
        // not write after the reader has stopped it.
        if (signal.aborted) {
          hooks.onEvent({
            requestId,
            type: 'tool',
            call: { ...row, status: 'error', output: '已停止，没有执行' }
          })
          break
        }
        outcome = await runTool(root, call.name, args, {
          signal,
          fingerprint: previewFingerprint
        })
      } else {
        hooks.onEvent({ requestId, type: 'tool', call: row })
        outcome = await runTool(root, call.name, args, { signal })
      }

      const done: ToolCall = {
        ...row,
        status: outcome.ok ? 'ok' : 'error',
        // Kept whole-ish so the row can expand; the model gets the clipped text.
        output: outcome.text.split('\n').slice(0, 24).join('\n').slice(0, 4000)
      }
      hooks.onEvent({ requestId, type: 'tool', call: done })
      answer(call, budget.take(outcome.text, left))
      completed.push(call)
      if (signal.aborted) break
    }

    if (signal.aborted) {
      // The model must know a write that already ran; calls that never got a
      // result are dropped, so no tool call is left without one.
      const wire = stoppedRound(assistant, completed, answers)
      if (wire.length) {
        added.push(...wire)
        reportWire()
      }
      return
    }
    added.push(assistant, ...answers)
    reportWire()
  }

  // Out of rounds: say so, rather than leaving the last narration as the answer.
  hooks.onEvent({
    requestId,
    type: 'delta',
    channel: 'answer',
    text: `\n\n> 工具调用到了 ${MAX_ROUNDS} 轮上限，这一轮没有收尾。`
  })
}
