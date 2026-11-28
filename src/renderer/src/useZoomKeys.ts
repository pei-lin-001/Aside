import { useEffect } from 'react'
import { useChat } from './store'

/**
 * ⌘= / ⌘- / ⌘0 for the file on screen. The file view is the only thing that
 * mounts this hook, so the keys are scoped to a PDF or an image; a text field,
 * a sheet or a question on top keeps them, exactly as Esc and ⌘P already do.
 * The menu no longer carries webContents zoom items, so this handler is the
 * only zoom a key can trigger.
 */
export function useZoomKeys(input: {
  step: (direction: 1 | -1) => void
  fit: () => void
}): void {
  const { step, fit } = input

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      )
        return
      const state = useChat.getState()
      if (
        state.settingsOpen ||
        document.querySelector(
          '.scrim-confirm, .thread-tree, .note-panel.is-open, [aria-modal="true"]'
        )
      )
        return

      const key = event.key
      if (key === '=' || key === '+') {
        event.preventDefault()
        step(1)
      } else if (key === '-' || key === '_') {
        event.preventDefault()
        step(-1)
      } else if (key === '0') {
        event.preventDefault()
        fit()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step, fit])
}
