/**
 * Lock detection.
 *
 * Word keeps an owner file next to an open document: "~$" + the file name
 * minus its first two characters ("提案.docx" -> "~$案.docx").  Writing while
 * that file exists means Word will overwrite our changes when it saves (or we
 * corrupt its in-memory copy), so the writer refuses and asks the user to
 * close the document first.  The "write to a copy" path uses the same check
 * but targets a different file name.
 */
import { existsSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export interface LockInfo {
  locked: boolean
  /** Owner file that was found, when locked. */
  ownerFile?: string
}

/** Word's owner-file name for a given document name. */
export function ownerFileName(filePath: string): string {
  const name = basename(filePath)
  // Word drops the first two characters when the name is long enough; short
  // names keep the whole name.  Both forms exist in the wild (LibreOffice
  // writes "~$" + full name), so callers check both.
  const trimmed = name.length > 2 ? name.slice(2) : name
  return `~$${trimmed}`
}

/** All plausible lock names for a document, in the same directory. */
export function lockCandidates(filePath: string): string[] {
  const name = basename(filePath)
  const dir = dirname(filePath)
  const names = new Set<string>([`~$${name}`, ownerFileName(filePath)])
  return [...names].map((n) => join(dir, n))
}

/** True when Word (or LibreOffice) has the file open. */
export function isLocked(filePath: string): LockInfo {
  for (const candidate of lockCandidates(filePath)) {
    if (existsSync(candidate)) return { locked: true, ownerFile: candidate }
  }
  // Some synced folders hide the owner file but leave a stale one with a
  // different case; a case-insensitive directory scan catches those.
  const dir = dirname(filePath)
  if (existsSync(dir)) {
    const owner = ownerFileName(filePath).toLowerCase()
    for (const entry of readdirSync(dir)) {
      if (entry.toLowerCase() === owner.toLowerCase()) return { locked: true, ownerFile: join(dir, entry) }
    }
  }
  return { locked: false }
}

export class DocumentLockedError extends Error {
  ownerFile: string
  constructor(filePath: string, ownerFile: string) {
    super(`「${basename(filePath)}」正在 Word 里打开，请先关掉再写`)
    this.name = 'DocumentLockedError'
    this.ownerFile = ownerFile
  }
}

/** Throws when the document is open; called before any write. */
export function assertUnlocked(filePath: string): void {
  const info = isLocked(filePath)
  if (info.locked && info.ownerFile) throw new DocumentLockedError(filePath, info.ownerFile)
}

/** "Write to a copy": same folder, "（旁问）" suffix, never touches the original. */
export function copyPath(filePath: string): string {
  const name = basename(filePath)
  const dot = name.lastIndexOf('.')
  const dir = dirname(filePath)
  if (dot <= 0) return join(dir, `${name}（旁问）`)
  return join(dir, `${name.slice(0, dot)}（旁问）${name.slice(dot)}`)
}
