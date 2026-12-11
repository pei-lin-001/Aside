import { describeError, type ErrorContext } from '../../../shared/errors'
import { noticeProviderId, type Notice, type NoticeKind } from '../../../shared/notice'
import type { NoticeSlice, SliceCreator, StoreSet } from './types'

/**
 * Kept raw on purpose: node errors, probe failures and model-list failures are
 * stored as they arrived and translated at display time by `describeError`, so
 * the `detail` survives and errors saved by older builds read correctly too.
 */
export const rawErrorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A notice built from a plain string, for errors that already speak Chinese. */
export function textNotice(text: string, kind: NoticeKind = 'error'): Notice {
  return { kind, text }
}

// `reportError` is called from slices, which cannot import `useChat` without
// closing the index → slice → index cycle. Index hands the setter over once.
let setNotice: StoreSet | undefined

export function bindNoticeSink(set: StoreSet): void {
  setNotice = set
}

export function reportError(error: unknown, context: ErrorContext = {}) {
  setNotice?.({ notice: { kind: 'error', ...describeError(error, context) } })
}

export const noticeSlice: SliceCreator<NoticeSlice> = (set, get) => ({
  notify(text, options) {
    if (!text.trim()) return
    set({
      // A new line replaces the deletion the old one could take back.
      undo: null,
      notice: {
        kind: options?.kind ?? 'state',
        text,
        ...(options?.detail ? { detail: options.detail } : {}),
        ...(options?.action ? { action: options.action } : {})
      }
    })
  },

  notifyError(error, context) {
    set({ undo: null, notice: { kind: 'error', ...describeError(error, context) } })
  },

  runNoticeAction(action) {
    // An exported file: the action is the Finder, not a page in this window.
    if (action.target.kind === 'reveal-file') {
      void window.api.writing.revealFile(action.target.path).catch(() => undefined)
      set({ notice: null })
      return
    }
    if (action.target.kind === 'undo') {
      // Read the pending deletion before closing the line: `undoLast` clears
      // it once it has the snapshot in hand.
      void get().undoLast()
      set({ notice: null })
      return
    }
    // The provider may have been deleted while the notice was on screen: fall
    // back to plain settings instead of opening a row that no longer exists.
    const providerId = noticeProviderId(
      action,
      (get().settings?.providers ?? []).map((item) => item.id)
    )
    if (providerId) get().openProviderSettings(providerId)
    else get().setSettingsOpen(true)
    set({ notice: null })
  },

  dismissNotice() {
    // The notice is the undo's lifetime: once it is gone, so is the snapshot.
    set({ notice: null, undo: null })
  }
})
