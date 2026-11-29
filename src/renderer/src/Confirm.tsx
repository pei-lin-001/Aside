import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useDismiss } from './dismiss'
import { pressIsBackdrop } from './transient'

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

  // Escape answers no, and only this question hears it: it is the innermost
  // surface, so the settings sheet underneath keeps its own Escape for later.
  useDismiss({
    open: Boolean(request),
    setOpen: (next) => {
      if (!next) settle(false)
    },
    panel: dialog,
    kind: 'alert'
  })

  useEffect(() => {
    if (!request) return
    // Focus the dialog itself, not a button: Enter then does nothing, which is
    // the right default for a destructive question, and no button wears a ring.
    dialog.current?.focus()
  }, [request])

  if (!request) return null
  const { title, detail, confirmLabel = '删除', danger = true } = request

  return (
    <div
      className="scrim scrim-confirm"
      onPointerDown={(event) => {
        if (pressIsBackdrop(event.target, event.currentTarget)) settle(false)
      }}
    >
      <div
        className="confirm"
        ref={dialog}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby={detail ? 'confirm-detail' : undefined}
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
