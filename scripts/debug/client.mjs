/**
 * The client half of the socket protocol: one JSON line out, one back.
 *
 * A command that never gets an answer is the worst kind of failure here (the
 * check hangs, and the person reruns it), so every call has a deadline and a
 * timeout is a message naming the command and the session.
 */
import { createConnection } from 'node:net'
import { socketPath } from './session.mjs'

export const DEFAULT_TIMEOUT_MS = 60_000

/**
 * Send one `DbgCommand` to `socket` and resolve its `DbgReply`.
 *
 * The reply may arrive in several chunks; the line ends it. Whatever is left
 * when the socket closes without a newline is an error, not a partial parse.
 */
export function send(socket, command, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const client = createConnection(socket)
    let buffer = ''
    let settled = false
    const finish = (error, reply) => {
      if (settled) return
      settled = true
      client.destroy()
      if (error) rejectPromise(error)
      else resolvePromise(reply)
    }
    client.setTimeout(timeoutMs, () => finish(new Error(`${command.cmd} 在 ${timeoutMs}ms 内没有回复`)))
    client.once('error', (error) => finish(error))
    client.once('connect', () => client.write(`${JSON.stringify(command)}\n`))
    client.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      const newline = buffer.indexOf('\n')
      if (newline < 0) return
      try {
        finish(null, JSON.parse(buffer.slice(0, newline)))
      } catch (error) {
        finish(new Error(`回复不是 JSON：${error.message}`))
      }
    })
    client.once('close', () => {
      if (!settled) finish(new Error('会话在回复前关闭了连接'))
    })
  })
}

/** `send` to a session by id. */
export function call(meta, command, options) {
  return send(socketPath(meta.id), command, options)
}

/**
 * The bridge is optional while it is being built (`docs/plan/debug-harness.md`,
 * phase 2): a command that needs it replies with this instead of failing in a
 * way that looks like a product bug.
 */
export const BRIDGE_MISSING = 'bridge missing'
