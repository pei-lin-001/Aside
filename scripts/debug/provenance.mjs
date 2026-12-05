/**
 * What a command's answer is made of — printed with the answer, so a reading
 * says whether it is the reader's own situation or a substitute for it.
 *
 * Why this exists: the debug ledger's worst readings were true about the wrong
 * thing. A click sent by CDP was reported as a click; a selection built inside a
 * hidden window was reported as a selection; a bundle from before the fix was
 * reported as the fix (docs/plan/debug-reform.md, principle 1). Each of the four
 * fields below is one of those ways a measurement stops being about the app:
 *
 * - `input`: `cdp` is trusted input through the browser protocol but never
 *   passes the window's drag regions; `os` is a real mouse press; `eval` is a
 *   synthesized value and not input at all; `store` calls the same store action
 *   a control calls; `none` is a read-only command.
 * - `window`: a hidden window lays out, selects and focuses differently from the
 *   one on the reader's screen. Read from the app's own BrowserWindow.
 * - `build`: a bundle older than `src/` answers about code nobody is editing.
 * - `offline`: whether main's e2e network guard is installed and has not been
 *   released; without it a fixture can reach the internet and an answer can
 *   depend on a network nobody described.
 */

import { existsSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { OUT_DIR, ROOT, newestSource } from './session.mjs'

/** The app's own sources: the newest of these decides `stale`. */
const SRC = join(ROOT, 'src')

/** The source extensions whose mtime decides whether a build is stale. */
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.css', '.js'])

/**
 * The kind of input a command sends. Pure: `command` is the `DbgCommand` the
 * session received, which is how a `run` script's eval step arrives as its own
 * `eval` command.
 */
export function inputOf(command) {
  switch (command?.cmd) {
    case 'act':
      return command.os ? 'os' : 'cdp'
    case 'eval':
      return 'eval'
    case 'goto':
      return 'store'
    default:
      return 'none'
  }
}

/**
 * Whether the network guard is in place, from the two places that decide it:
 * main installs it only under `ASIDE_E2E` (`src/main/index.ts`), and
 * `e2e/harness.mjs` takes it off for a whole run under
 * `ASIDE_E2E_NETWORK_GUARD=0`. The dbg server launches its app through that same
 * harness, so this is the guard's own switch and not a second copy of it.
 *
 * `null` when the app could not say whether it is an e2e launch: unknown is
 * printed as unknown, never as "guarded".
 */
export function offlineState({ guarded, guardEnv }) {
  if (typeof guarded !== 'boolean') return null
  if (!guarded) return false
  return guardEnv !== '0'
}

/**
 * `fresh` when neither the main bundle nor anything in the renderer build is
 * older than the newest source file, `stale` otherwise.
 *
 * `outDir` and `srcDir` are arguments so a test can build both trees in a temp
 * folder; the session passes its own build output.
 */
export function buildState(outDir = OUT_DIR, srcDir = SRC) {
  const entry = join(outDir, 'main', 'index.js')
  const builtMain = existsSync(entry) ? statSync(entry).mtimeMs : 0
  // A build that is not there is not up to date: nothing was measured with it.
  if (!builtMain) return 'stale'
  const built = Math.max(builtMain, newestAt(join(outDir, 'renderer')))
  const source = newestAt(srcDir, (path) => SOURCE_EXTENSIONS.has(extname(path)))
  return source > built ? 'stale' : 'fresh'
}

/** The newest mtime under `dir`, 0 when there is nothing to read there. */
function newestAt(dir, accept = null) {
  return existsSync(dir) ? newestSource(dir, accept).at : 0
}

/** One `evaluate` in the app's main process: the window, and whether main is an e2e launch. */
const readApp = ({ BrowserWindow }) => ({
  visible: BrowserWindow.getAllWindows().some((win) => win.isVisible()),
  guarded: process.env.ASIDE_E2E === '1'
})

/**
 * The four fields for one command, measured when the command answers.
 *
 * `session` is the server's own handle: `{ app }` is the `launchApp` handle, and
 * `.app` is the Electron application whose main process holds the window. A read
 * that fails leaves `window` / `offline` unknown rather than guessing — a command
 * whose answer is useful must not fail over its own provenance line.
 */
export async function provenance(session, command) {
  const input = inputOf(command)
  const build = buildState()
  let window = 'unknown'
  let offline = offlineState({ guarded: null, guardEnv: process.env.ASIDE_E2E_NETWORK_GUARD })
  try {
    const state = await session.app.app.evaluate(readApp)
    window = state.visible ? 'visible' : 'hidden'
    offline = offlineState({
      guarded: state.guarded,
      guardEnv: process.env.ASIDE_E2E_NETWORK_GUARD
    })
  } catch {
    // No main process to ask (a closed app, a bridge-only session): unknown.
  }
  return { input, window, build, offline }
}
