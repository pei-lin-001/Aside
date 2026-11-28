import type { Session } from '../../../shared/types'
import { blankDocumentSession } from '../session'
import { reportError } from './notice'

const sessionSaveTimers = new Map<string, number>()
let sessionSaveQueue: Promise<void> = Promise.resolve()

/** Ids whose delete is in flight or done; a late save must not resurrect them. */
const deletedSessions = new Set<string>()

function enqueueSessionSave(session: Session): Promise<boolean> {
  const operation = sessionSaveQueue
    .catch(() => undefined)
    .then(() => window.api.saveSession(session))
  sessionSaveQueue = operation
  return operation.then(
    () => true,
    (error) => {
      reportError(error, { what: '保存对话' })
      return false
    }
  )
}

export function persist(
  session: Session,
  immediate = false,
  options?: { force?: boolean }
): Promise<boolean> {
  if (deletedSessions.has(session.id)) return Promise.resolve(false)
  // A document session with nothing asked yet is not a conversation: opening a
  // file and switching away must not leave an empty file on disk. The condition
  // is "no aside at all", not "no messages", so a passage the reader selected
  // and walked away from still reaches the disk.
  if (!options?.force && blankDocumentSession(session)) {
    const pending = sessionSaveTimers.get(session.id)
    if (pending !== undefined) window.clearTimeout(pending)
    sessionSaveTimers.delete(session.id)
    // Nothing was written and nothing failed; there is simply nothing to save.
    return Promise.resolve(true)
  }
  const pending = sessionSaveTimers.get(session.id)
  if (pending !== undefined) {
    window.clearTimeout(pending)
    sessionSaveTimers.delete(session.id)
  }
  if (immediate) return enqueueSessionSave(session)
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      sessionSaveTimers.delete(session.id)
      void enqueueSessionSave(session).then(resolve)
    }, 400)
    sessionSaveTimers.set(session.id, timer)
  })
}

/** A pending 400 ms save would write the file back after the delete. */
export function cancelSessionSave(id: string): void {
  const pending = sessionSaveTimers.get(id)
  if (pending !== undefined) window.clearTimeout(pending)
  sessionSaveTimers.delete(id)
  deletedSessions.add(id)
}
