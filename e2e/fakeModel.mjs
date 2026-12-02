import { createServer } from 'node:http'

/**
 * The model the scenarios talk to.
 *
 * It speaks the two dialects this app can reach without a network: an
 * OpenAI-compatible `chat/completions` with SSE streaming, which is what the
 * preset's provider uses, and Anthropic's `messages` (kept for a scenario that
 * wants the other side of the protocol switch). Every request is recorded
 * verbatim, so a scenario can assert on what the app actually sent — a quote's
 * path, a model id, the attachment blocks.
 *
 * Scripting is per request, not per server: `plan` names the reply for the next
 * calls, and a call with no plan left uses `defaultPlan`. A test that wants
 * "the second question fails" pushes two plans.
 */

/** @typedef {{ text?: string, reasoning?: string, chunks?: number, delay?: number,
 *   error?: { status: number, body: string }, usage?: object,
 *   toolCalls?: object[] }} Plan */

const DEFAULT_PLAN = () => ({ text: '好的。', chunks: 3, delay: 0 })

function json(res, status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) })
  res.end(text)
}

/** Split a reply into the chunks a stream would deliver, without cutting a surrogate pair. */
export function chunkText(text, count) {
  const size = Math.max(1, Math.ceil([...text].length / Math.max(1, count)))
  const out = []
  let current = ''
  let units = 0
  for (const char of text) {
    current += char
    units += 1
    if (units >= size) {
      out.push(current)
      current = ''
      units = 0
    }
  }
  if (current) out.push(current)
  return out.length ? out : ['']
}

// The fake server's answer delay: the slow stream a scenario asks for with
// `plan({ delay })` is the thing under test, so the wait is the subject.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) // time-is-the-subject: 假服务器按 plan.delay 故意慢的流

/** One SSE data frame; the blank line is what the app's parser splits on. */
function frame(res, payload) {
  res.write(`data: ${typeof payload === 'string' ? payload : JSON.stringify(payload)}\n\n`)
}

function openAIChunk(delta, extra = {}) {
  return {
    id: 'chatcmpl-e2e',
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'e2e-model',
    choices: [{ index: 0, delta, finish_reason: null }],
    ...extra
  }
}

/**
 * A streamed OpenAI-compatible answer. Reasoning, when asked for, arrives first
 * so a scenario can see the thinking fold before the text.
 */
async function streamOpenAI(req, res, plan, signal) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive'
  })
  const delay = plan.delay ?? 0
  const send = async (payload) => {
    if (signal.aborted) return false
    if (delay) await sleep(delay)
    if (signal.aborted || res.writableEnded) return false
    frame(res, payload)
    return true
  }

  if (plan.reasoning) {
    for (const piece of chunkText(plan.reasoning, plan.chunks ?? 3)) {
      if (!(await send(openAIChunk({ reasoning_content: piece })))) return
    }
  }
  for (const piece of chunkText(plan.text ?? '', plan.chunks ?? 3)) {
    if (!(await send(openAIChunk({ content: piece })))) return
  }
  for (const call of plan.toolCalls ?? []) {
    const payload = {
      ...openAIChunk({
        tool_calls: [
          {
            index: call.index ?? 0,
            id: call.id ?? 'call_e2e',
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) }
          }
        ]
      })
    }
    if (!(await send(payload))) return
  }
  if (plan.usage && (await send(openAIChunk({}, { choices: [], usage: plan.usage })))) {
    // usage rides on a choice-less frame, as the real API sends it
  }
  frame(res, '[DONE]')
  res.end()
}

/** The two Anthropic events the app acts on for a text answer. */
async function streamAnthropic(res, plan, signal) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive'
  })
  const event = (name, data) => {
    if (signal.aborted || res.writableEnded) return false
    res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
    return true
  }
  event('message_start', {
    type: 'message_start',
    message: { id: 'msg_e2e', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 12 } }
  })
  event('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  for (const piece of chunkText(plan.text ?? '', plan.chunks ?? 3)) {
    if (signal.aborted) return
    if (plan.delay) await sleep(plan.delay)
    event('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } })
  }
  event('content_block_stop', { type: 'content_block_stop', index: 0 })
  event('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 8 } })
  event('message_stop', { type: 'message_stop' })
  res.end()
}

/**
 * Start the server. Resolves once it is listening, with the port the app's
 * provider must be pointed at.
 */
export async function startFakeModel() {
  const requests = []
  const plans = []
  let defaultPlan = DEFAULT_PLAN()
  const active = new Set()

  const takePlan = () => plans.shift() ?? { ...defaultPlan }

  const server = createServer((req, res) => {
    const controller = new AbortController()
    active.add(controller)
    // `req`'s 'close' is the request body finishing, not the reader leaving;
    // the response is what reports a client that hung up mid-stream.
    res.on('close', () => {
      controller.abort()
      active.delete(controller)
    })
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      void (async () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        let body = null
        try {
          body = raw ? JSON.parse(raw) : null
        } catch {
          body = { unparsed: raw }
        }
        const record = {
          method: req.method,
          url: req.url,
          headers: req.headers,
          body,
          raw,
          at: Date.now()
        }
        requests.push(record)

        // The capability probe asks with a placeholder level and a one-token
        // body. Answering 400 "unsupported parameter" is what a real relay
        // that has no reasoning levels does, and keeps the app's modelMeta at
        // "unknown" instead of retrying forever.
        if (body && body.reasoning_effort === '__probe__') {
          json(res, 400, { error: { message: 'Unsupported parameter: reasoning_effort' } })
          return
        }
        if (record.url?.includes('/models')) {
          json(res, 200, { data: [{ id: 'e2e-model', object: 'model' }] })
          return
        }

        const plan = takePlan()
        if (plan.error) {
          json(res, plan.error.status, plan.error.body)
          return
        }
        try {
          if (record.url?.includes('/messages')) await streamAnthropic(res, plan, controller.signal)
          else await streamOpenAI(req, res, plan, controller.signal)
        } catch (error) {
          if (!res.writableEnded) {
            try {
              res.end()
            } catch {
              // the socket is already gone
            }
          }
        }
      })()
    })
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address()

  return {
    port,
    baseURL: `http://127.0.0.1:${port}/v1`,
    requests,
    /** The next answer(s), in order. Each is consumed by one chat request. */
    plan(...list) {
      plans.push(...list)
      return this
    },
    /** What every request without a scripted plan answers. */
    default(next) {
      defaultPlan = { ...DEFAULT_PLAN(), ...next }
      return this
    },
    /** Every chat request, including the app's own title question. */
    chats() {
      return requests.filter((r) => r.url?.includes('/chat/completions') || r.url?.includes('/messages'))
    },
    /**
     * Only the requests a turn sent: a naming request carries one user message
     * and no system prompt, so the count here is one per question the reader
     * actually asked.
     */
    turns() {
      return this.chats().filter((r) =>
        Array.isArray(r.body?.messages) && r.body.messages.some((m) => m.role === 'system')
      )
    },
    reset() {
      requests.length = 0
      plans.length = 0
      defaultPlan = DEFAULT_PLAN()
    },
    close() {
      for (const controller of active) controller.abort()
      active.clear()
      return new Promise((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      })
    }
  }
}
