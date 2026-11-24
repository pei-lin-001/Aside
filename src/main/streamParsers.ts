export type StreamObject = Record<string, any>

const excerpt = (value: string) => value.slice(0, 180).replace(/\s+/g, ' ')

/** Ollama streams newline-delimited JSON. Malformed complete lines are errors. */
export async function readNDJSON(
  body: ReadableStream<Uint8Array>,
  onObject: (value: StreamObject) => void
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let lineNumber = 0

  const parseLine = (line: string) => {
    lineNumber += 1
    const trimmed = line.trim()
    if (!trimmed) return
    let value: unknown
    try {
      value = JSON.parse(trimmed)
    } catch {
      throw new Error(`Ollama 返回了无法解析的 NDJSON（第 ${lineNumber} 行）：${excerpt(trimmed)}`)
    }
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error(`Ollama 返回了非对象的 NDJSON（第 ${lineNumber} 行）。`)
    // Keep callback failures outside the parser's catch: `{ error: ... }` and
    // other protocol errors must reach the caller.
    onObject(value as StreamObject)
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      parseLine(line)
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) parseLine(buffer)
}

/** Reads SSE payloads, including a final event that lacks a trailing blank line. */
export async function readSSE(
  body: ReadableStream<Uint8Array>,
  onData: (payload: string) => void
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const emit = (chunk: string) => {
    const data = chunk
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n')
    if (data) onData(data)
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let match: RegExpExecArray | null
    while ((match = /\r?\n\r?\n/.exec(buffer))) {
      const chunk = buffer.slice(0, match.index)
      buffer = buffer.slice(match.index + match[0].length)
      emit(chunk)
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) emit(buffer)
}
