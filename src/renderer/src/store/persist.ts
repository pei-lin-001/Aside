import type { Session } from '../../../shared/types'
import { reportError } from './notice'

const sessionSaveTimers = new Map<string, number>()
/** The snapshot behind each debounced timer, so it can be landed on demand. */
const pendingSaves = new Map<string, Session>()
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

export function persist(session: Session, immediate = false): Promise<boolean> {
  if (deletedSessions.has(session.id)) return Promise.resolve(false)
  const pending = sessionSaveTimers.get(session.id)
  if (pending !== undefined) {
    window.clearTimeout(pending)
    sessionSaveTimers.delete(session.id)
  }
  pendingSaves.delete(session.id)
  if (immediate) return enqueueSessionSave(session)
  return new Promise((resolve) => {
    pendingSaves.set(session.id, session)
    const timer = window.setTimeout(() => {
      sessionSaveTimers.delete(session.id)
      pendingSaves.delete(session.id)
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
  pendingSaves.delete(id)
  deletedSessions.add(id)
}

/** An undo brought the file back: saves for it must write again. */
export function resumeSessionSaves(id: string): void {
  deletedSessions.delete(id)
}

/**
 * Lands an id's debounced save now. A caller that edits the file through
 * another channel (rename, pin) needs this first: `savesSettled()` cannot see
 * a save that is still only a timer, and that old snapshot would write the
 * previous value back after the new one landed.
 */
export function flushSessionSave(id: string): Promise<void> {
  const pending = sessionSaveTimers.get(id)
  const session = pendingSaves.get(id)
  if (pending !== undefined && session) {
    window.clearTimeout(pending)
    sessionSaveTimers.delete(id)
    pendingSaves.delete(id)
    void enqueueSessionSave(session)
  }
  return savesSettled()
}

/** Resolves once every save already asked for has settled. */
export function savesSettled(): Promise<void> {
  return sessionSaveQueue.catch(() => undefined)
}
