import { readdir } from 'node:fs/promises'
import { join as joinPath, relative, sep } from 'node:path'

/**
 * Walking a project folder without leaving it: symlinks are never followed, so
 * a link inside the tree cannot lead a walk (or its reader) outside, and the
 * build/dependency folders every project has are skipped by name.
 */
export const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  'dist',
  'build',
  '.next',
  '.cache',
  '.idea',
  '.vscode'
])

/** A project-relative path in the form the tools show: forward slashes, "." for the root. */
export function showPath(root: string, full: string): string {
  const rel = relative(root, full)
  return rel ? rel.split(sep).join('/') : '.'
}

export interface WalkOptions {
  root: string
  from: string
  /** Also descend into folders whose name starts with a dot. */
  hidden?: boolean
  /** Stop after this many files, so a huge tree cannot hold the turn. */
  maxFiles: number
  /** Receives every regular file; return false to stop the walk. */
  onFile: (full: string, rel: string) => boolean | void | Promise<boolean | void>
  /** Checked before every entry: a deadline or an abort stops the walk here. */
  stopped?: () => boolean
}

export interface WalkSummary {
  visited: number
  /** Gave up at maxFiles; there may be more. */
  capped: boolean
  /** The caller's stopped() said yes. */
  stopped: boolean
}

export async function walkFiles(options: WalkOptions): Promise<WalkSummary> {
  let visited = 0
  let capped = false
  let stopped = false

  const walk = async (dir: string): Promise<boolean> => {
    if (options.stopped?.()) {
      stopped = true
      return false
    }
    // Sorted so grep/find results do not depend on directory order.
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (options.stopped?.()) {
        stopped = true
        return false
      }
      const full = joinPath(dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        if (!options.hidden && entry.name.startsWith('.')) continue
        if (!(await walk(full))) return false
        continue
      }
      // Symlinks are skipped throughout the walk; read/ls handle an explicit
      // target, and following one here could loop or leave the project.
      if (!entry.isFile() || entry.isSymbolicLink()) continue
      if (visited >= options.maxFiles) {
        capped = true
        return false
      }
      visited += 1
      if ((await options.onFile(full, showPath(options.root, full))) === false) return false
    }
    return true
  }

  await walk(options.from)
  return { visited, capped, stopped }
}
