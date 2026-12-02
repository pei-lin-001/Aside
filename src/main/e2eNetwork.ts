/**
 * Under `ASIDE_E2E`, the app is not allowed to reach anything off this
 * machine (docs/plan/debug-harness.md, the harness's own rule: "tests may not
 * contact third-party services").
 *
 * The seed writes real provider addresses (`https://api.anthropic.com`), and
 * opening 设置 asks every provider for its model list. On a machine with
 * internet that round trip costs a second and fails with a 401; with no
 * internet it fails at once. A test whose duration depends on the runner's
 * network is not a test: it is a coin flip that behaves differently in a
 * sandbox and on a person's desk, and it asks a service the test does not own.
 *
 * So the rule is installed here, at the choke points, once, before any feature
 * registers a handler:
 *
 * - `globalThis.fetch` — the one HTTP client in `src/main` (grep: `fetch(` in
 *   `providers.ts`, `models.ts`, `openaiCapability.ts`, `papers/mineru.ts`,
 *   `writing/references/lookup.ts`, all of them this global);
 * - every Electron session's `webRequest.onBeforeRequest`, registered for the
 *   default session and for any session created later, because a renderer's
 *   `img`, `fetch`, `WebSocket` or a paper's remote asset never touch the main
 *   process's `fetch`.
 *
 * No other client exists in this app's main process: no `node:http`,
 * `node:https`, `node:net`, `WebSocket`, `EventSource` or undici import
 * (checked with grep before this file was written, and the unit test asserts
 * the decision, not the grep).
 *
 * The decision itself is a pure function (`isLocalURL`) so it can be checked
 * without a process; everything else here is the wiring.
 *
 * Nothing in this file runs outside E2E: `installNetworkGuard` is called from
 * one place, behind `if (E2E)`, and a shipped build does not import it.
 */

/** A loopback host, by name or by address. `hostname` strips the brackets of IPv6. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** Protocols that never leave the machine, whatever their host. */
const LOCAL_PROTOCOLS = new Set(['file:', 'data:', 'blob:', 'aside:', 'devtools:'])

export interface Verdict {
  allowed: boolean
  /** What to name in the loud line: the host, or the whole URL when it has none. */
  host: string
}

/**
 * Whether a URL may be reached under the guard.
 *
 * `new URL` does the parsing, so the checks are about the result and not about
 * the text: `LOCALHOST` is lowercased, `localhost.evil.com` is a host of its
 * own (it does not end in a dot-separated `localhost`), and a URL carrying
 * credentials (`https://user:pass@evil.com`) still names `evil.com` as the
 * host. A value `new URL` refuses is blocked: an unparsable URL is not
 * something to be curious about in a test.
 */
export function isLocalURL(raw: string): Verdict {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { allowed: false, host: String(raw).slice(0, 120) || '(空)' }
  }
  const host = url.hostname
  if (LOCAL_PROTOCOLS.has(url.protocol)) return { allowed: true, host }
  // An http(s)/ws(s) URL is local only on a loopback host and port-carrying
  // spelling. Anything else is off the machine, by whatever protocol.
  if (LOOPBACK.has(host)) return { allowed: true, host }
  return { allowed: false, host: host || url.protocol }
}

/** What one blocked attempt says on the main process's stdout. */
export function blockedLine(host: string, caller: string): string {
  return `[e2e] network blocked: ${host} ${caller}`
}

/** The parts of `fetch` this wrapper needs; the tests pass a fake. */
type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface InstallOptions {
  /** Where the loud line goes; the main process's stdout in the app. */
  log?: (line: string) => void
  /** Gate, so a non-E2E run can call this and change nothing. */
  enabled?: boolean
}

/**
 * Replaces `fetch` with one that refuses anything but a local address, at once
 * and with a message that says what was blocked. A blocked call rejects like a
 * network failure does — the callers here already have a path for that (an
 * unreachable model list leaves the snapshot standing, a failed stream ends the
 * turn) — so no feature needs to learn a new error.
 *
 * The wrapper is anonymous so a stack trace still reads as a call site above it.
 */
export function guardFetch<H extends { fetch: FetchLike }>(
  target: H,
  options: InstallOptions = {}
): () => void {
  const original = target.fetch
  const log = options.log ?? ((line: string) => console.log(line))

  const guarded: FetchLike = async (input, init) => {
    const raw =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : ((input as unknown as { url?: string })?.url ?? String(input))
    const verdict = isLocalURL(raw)
    if (!verdict.allowed) {
      log(blockedLine(verdict.host, 'fetch'))
      throw new TypeError(`e2e: network blocked: ${verdict.host}`)
    }
    return original(input, init)
  }

  target.fetch = guarded
  return () => {
    if (target.fetch === guarded) target.fetch = original
  }
}

/** The slice of Electron's `session` module this needs; the tests pass a fake. */
export interface SessionLike {
  webRequest: {
    onBeforeRequest(
      listener:
        | ((details: { url: string }, callback: (response: { cancel: boolean }) => void) => void)
        | null
    ): void
  }
}

/** How a renderer's request is named in the loud line: its own scheme and host. */
function callerOf(url: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) return `renderer ${url.split('/')[2]}`
  if (url.startsWith('ws://') || url.startsWith('wss://')) return 'renderer websocket'
  try {
    return `renderer ${new URL(url).protocol}`
  } catch {
    return 'renderer'
  }
}

/**
 * Cancels every renderer request that is not local. Only `http(s)` and `ws(s)`
 * are examined: `aside://`, `file://` and `devtools://` are the app's own
 * traffic, and a `data:`/`blob:` URL never leaves the page.
 */
export function guardSession(
  session: SessionLike,
  options: InstallOptions = {}
): void {
  const log = options.log ?? ((line: string) => console.log(line))
  session.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url
    if (!/^(https?|wss?):/i.test(url)) {
      callback({ cancel: false })
      return
    }
    const verdict = isLocalURL(url)
    if (verdict.allowed) {
      callback({ cancel: false })
      return
    }
    log(blockedLine(verdict.host, callerOf(url)))
    callback({ cancel: true })
  })
}

/** The slice of Electron's `app` this needs: `session-created` is on `app`. */
export interface SessionHostLike {
  on?(event: 'session-created', listener: (sessionIn: SessionLike) => void): unknown
}

/** The slice of Electron's `session` module. */
export interface SessionModuleLike {
  defaultSession: SessionLike
}

/**
 * The renderer half, once the app is ready: `session.defaultSession` only
 * exists after `ready`, and every session created later must be caught too.
 *
 * Callers register this from `app.whenReady()` before the window is created, so
 * the very first page load is already behind the guard.
 */
export function guardSessions(
  sessions: SessionModuleLike,
  host: SessionHostLike,
  options: InstallOptions = {}
): void {
  if (options.enabled === false) return
  guardSession(sessions.defaultSession, { log: options.log })
  // A window opened with a partition, or a `session.fromPartition` later, gets
  // its own session and would otherwise be unguarded. Electron raises this on
  // `app`, not on the `session` module.
  host.on?.('session-created', (created) => guardSession(created, { log: options.log }))
}
