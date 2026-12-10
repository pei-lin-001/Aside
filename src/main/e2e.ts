import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The e2e build's stand-ins for the two things a hidden window cannot show:
 * a native dialog and Finder. They are read from the environment the harness
 * sets, so a test run never puts a dialog or a Finder window on the screen.
 */

export const E2E = process.env.ASIDE_E2E === '1'

export interface OpenAnswer {
  canceled: boolean
  filePaths: string[]
}

export interface SaveAnswer {
  canceled: boolean
  filePath?: string
}

/** Null outside e2e; there the environment names the file, or the dialog is cancelled. */
export function e2eOpenDialog(): OpenAnswer | null {
  if (!E2E) return null
  const path = process.env.ASIDE_E2E_OPEN_PATH
  return path ? { canceled: false, filePaths: [path] } : { canceled: true, filePaths: [] }
}

export function e2eSaveDialog(): SaveAnswer | null {
  if (!E2E) return null
  const path = process.env.ASIDE_E2E_SAVE_PATH
  return path ? { canceled: false, filePath: path } : { canceled: true }
}

/** One JSON line per call that would otherwise have opened a window. */
export async function recordE2ECall(userData: string, call: Record<string, unknown>): Promise<void> {
  if (!E2E) return
  await mkdir(userData, { recursive: true })
  await appendFile(join(userData, 'e2e-calls.log'), `${JSON.stringify(call)}\n`)
}
