import { useEffect, useRef, useSyncExternalStore } from 'react'

/**
 * The app's own "are you sure", instead of the OS dialog.
 *
 * `confirm()` blocks the renderer and looks like a different application. This
 * is a promise so call sites keep the shape `if (!(await askConfirm(…))) return`
 * and nothing else about them changes.
 *
 * Module state plus `useSyncExternalStore` rather than a zustand slice: the
 * question is a moment, not application state, and a store selector returning a
 * fresh object would re-render on every pass.
 */

export interface ConfirmRequest {
  title: string
  /** What it costs, in one line. */
  detail?: string
  confirmLabel?: string
  danger?: boolean
}

type Pending = { request: ConfirmRequest; resolve: (yes: boolean) => void }

let pending: Pending | null = null
let version = 0
const listeners = new Set<() => void>()

const changed = () => {
  version += 1
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function askConfirm(request: ConfirmRequest): Promise<boolean> {
  // A second question replaces the first; the reader can only answer one.
  pending?.resolve(false)
  return new Promise((resolve) => {
    pending = { request, resolve }
    changed()
  })
}

const settle = (yes: boolean) => {
  const current = pending
  pending = null
  changed()
  current?.resolve(yes)
}

export function ConfirmHost() {
  useSyncExternalStore(subscribe, () => version, () => 0)
  const dialog = useRef<HTMLDivElement>(null)
  const request = pending?.request

  useEffect(() => {
    if (!request) return
    // Escape answers no. Capture phase, so the sheet's own Escape handler does
    // not also fire and close the window underneath the question.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      settle(false)
    }
    window.addEventListener('keydown', onKey, true)
    // Focus the dialog itself, not a button: Enter then does nothing, which is
    // the right default for a destructive question, and no button wears a ring.
    dialog.current?.focus()
    return () => window.removeEventListener('keydown', onKey, true)
  }, [request])

  if (!request) return null
  const { title, detail, confirmLabel = '删除', danger = true } = request

  return (
    <div className="scrim scrim-confirm" onClick={() => settle(false)}>
      <div
        className="confirm"
        ref={dialog}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby={detail ? 'confirm-detail' : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        <p className="confirm-title" id="confirm-title">
          {title}
        </p>
        {detail && (
          <p className="confirm-detail" id="confirm-detail">
            {detail}
          </p>
        )}
        <div className="confirm-acts">
          <button type="button" className="btn btn-secondary" onClick={() => settle(false)}>
            取消
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => settle(true)}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
