/**
 * 改写: one passage of a manuscript, sent to the model the main conversation is
 * using, answered as a whole rewritten passage.
 *
 * The answer never touches the document here. It is returned as text; the
 * renderer parses it (`parseModelFragment`), plans the fine-grained steps
 * (`planRewrite`) and lands them as suggestions the reader accepts or rejects
 * one at a time. Keeping the parse in the renderer is deliberate: the plan is
 * built against the *live* document, which only the editor has — a parse done
 * here would be planned against a copy that may already be one keystroke old.
 *
 * Shape of the request, and why:
 *
 * - `REWRITE_SUGGEST_PROMPT` is the task layer and `WRITING_STYLE` the shared
 *   style layer, in that order; nothing else is in the system prompt.
 * - The manuscript module renders both the selection and its surroundings
 *   (`manuscriptContext`), so the model sees the chapter the passage lives in.
 * - Only the answer channel is collected. A reasoning model that streams its
 *   thinking first would otherwise hand back half a thought as the passage.
 * - No `max_tokens` is set: this app never sets one on a chat request, and a
 *   thinking model given a small cap spends it all on thinking and answers with
 *   an empty body (`finish_reason: length`).
 *
 * Cancellation belongs to the caller: the signal aborts the stream, and an
 * aborted request resolves to `{status: 'canceled'}` rather than an error, so
 * Esc is not reported as a failure.
 */
import { ipcMain } from 'electron'
import type { Provider } from '../../shared/types.ts'
import { REWRITE_SUGGEST_PROMPT, WRITING_STYLE } from '../../shared/writingPrompts.ts'
import { streamChat } from '../providers.ts'
import { keyForProvider } from '../store.ts'

export interface RewriteRequest {
  /** Identifies the request for `writing:rewrite-cancel`. */
  requestId: string
  provider: Provider
  model: string
  /** `manuscriptContext`'s prose: the selection marked with ⟦选中⟧, plus its chapter. */
  context: string
  /** The reader's own instruction (润色 / 精简 / a free sentence), already trimmed. */
  instruction: string
}

export type RewriteReply =
  | { status: 'ok'; text: string }
  | { status: 'canceled' }
  | { status: 'empty' }

/**
 * The system prompt the two layers make. Exported so the tests can assert the
 * order and that `STYLE_RULES` never rides along: the two style layers disagree
 * on voice, and sending both would make one of them ignored at random.
 */
export function rewriteSystemPrompt(): string {
  return `${REWRITE_SUGGEST_PROMPT}\n\n${WRITING_STYLE}`
}

/**
 * The user message: the material, then the requirement. The requirement goes
 * last because that is what the task layer's 「三种强度，按读者在问题里说的来」
 * refers to, and because it is the only part that changes between presses.
 */
export function rewriteUserMessage(request: Pick<RewriteRequest, 'context' | 'instruction'>): string {
  return `${request.context}\n\n要求：${request.instruction}`
}

export async function runRewrite(request: RewriteRequest, signal: AbortSignal): Promise<RewriteReply> {
  const apiKey = await keyForProvider(request.provider)
  if (!String(apiKey ?? '').trim()) throw new Error('这个服务商还没有填 key')
  let answer = ''
  await streamChat(
    {
      requestId: request.requestId,
      provider: request.provider,
      model: request.model,
      // Rewriting is not a creative task: the default the presets use (0) keeps
      // the model from inventing a second wording for text it already wrote.
      temperature: 0,
      messages: [
        { role: 'system', content: rewriteSystemPrompt() },
        { role: 'user', content: rewriteUserMessage(request) }
      ]
    },
    apiKey,
    (channel, text) => {
      if (channel === 'answer') answer += text
    },
    signal,
    undefined,
    undefined,
    // 重试 is the reader's button in the request row; an automatic retry would
    // consume the next plan and hide the failure they are looking at.
    false
  )
  if (signal.aborted) return { status: 'canceled' }
  if (!answer.trim()) return { status: 'empty' }
  return { status: 'ok', text: answer }
}

/**
 * The rewrite channels. Registered from `ipc.ts`, which owns the writing
 * namespace; the handlers live here because 改写 is one module's business and
 * the shared file only needs the one call.
 *
 * 取消 is a `send`, not an `invoke`: the reader pressing Esc has nothing to
 * wait for, and the request that was running answers `canceled` on its own.
 */
export function registerRewriteIpc(): void {
  const running = new Map<string, AbortController>()

  ipcMain.handle('writing:rewrite', async (event, request: RewriteRequest) => {
    // A second request under the same id would orphan the first stream, which
    // would then never be aborted by 取消; the newest one wins and the old is
    // cancelled, the way a repeated press on one passage means one rewrite.
    running.get(request.requestId)?.abort()
    const controller = new AbortController()
    running.set(request.requestId, controller)
    // Closing the window is a cancel: nothing is waiting for the text anymore.
    const stopOnDestroy = () => controller.abort()
    event.sender.once('destroyed', stopOnDestroy)
    try {
      const reply = await runRewrite(request, controller.signal)
      if (reply.status === 'ok') return reply
      if (reply.status === 'canceled') return { status: 'canceled' as const }
      throw new Error('模型没有返回改写结果')
    } finally {
      if (!event.sender.isDestroyed()) event.sender.removeListener('destroyed', stopOnDestroy)
      if (running.get(request.requestId) === controller) running.delete(request.requestId)
    }
  })

  ipcMain.on('writing:rewrite-cancel', (_e, requestId: string) => {
    running.get(requestId)?.abort()
  })
}
