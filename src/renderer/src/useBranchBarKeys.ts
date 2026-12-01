import { useEffect, useRef } from 'react'
import { isTypingElsewhere } from './typing'
import { useChat } from './store'
import { escapeTaken } from './transient'

/**
 * The branch bar's keys, in one place.
 *
 * **⌘⇧B** (Ctrl+Shift+B off macOS) opens or closes the bar from anywhere in a
 * conversation. The bar is a column, not a menu: it survives a conversation
 * switch, so the key does not check what is focused — a branch open, a list
 * open, both are "the bar is open" and the key closes it.
 *
 * **↑ / ↓** walk the list layer: a group's heading and every branch row, in the
 * order they are drawn (a parent, then its children, then the next sibling).
 * They only answer while the keyboard is inside the list; a caret in the
 * branch's composer keeps its own arrows.
 *
 * **Escape** closes it only when the keyboard is inside the column. The page's
 * own Escape (closing a file) and the notebook's read `escapeTaken()` and the
 * focused element first; this listener is registered late enough to see both
 * answers, and it yields to a field the reader is typing in.
 *
 * Both keys yield to a modal — a settings sheet or a question covers the
 * column, and moving it underneath would be a surprise on closing.
 */
export function useBranchBarKeys(): void {
  // The listener is attached once; this keeps it reading the current session
  // rather than the one that was open when the app mounted.
  const toggleRef = useRef(() => undefined as void)
  toggleRef.current = () => {
    const state = useChat.getState()
    // Nothing to list and nothing to fork from: the key does nothing, the same
    // way its button is disabled.
    const main = state.session?.threads[state.session.mainThreadId]
    if (!main || main.nodeIds.length === 0) return
    state.toggleMargin()
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return
      const state = useChat.getState()
      if (state.settingsOpen || document.querySelector('.scrim-confirm')) return

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        // The list's own order is the tree's: a group heading, its rows depth
        // first, then the next group. Only while the keyboard is inside it; a
        // branch's composer is a text field and keeps its arrows.
        const list = document.querySelector('.branch-list')
        const active = document.activeElement
        if (!list || !(active instanceof HTMLElement) || !list.contains(active)) return
        if (isTypingElsewhere(active)) return
        const items = [
          ...list.querySelectorAll<HTMLElement>('.branch-group button.branch-group-head, .branch-row')
        ]
        if (!items.length) return
        const at = items.indexOf(active)
        const next =
          at < 0
            ? items[0]
            : items[at + (event.key === 'ArrowDown' ? 1 : -1)]
        if (!next) return
        event.preventDefault()
        next.focus()
        return
      }

      if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey) {
        if (event.key.toLowerCase() !== 'b') return
        event.preventDefault()
        toggleRef.current()
        return
      }

      if (event.key !== 'Escape') return
      // A menu, a question or a sheet is above the column and answers first.
      if (state.settingsOpen || escapeTaken()) return
      if (!state.marginOpen) return
      // Only with the keyboard inside the bar: a stray key in the page must not
      // fold a column the reader opened to keep beside their reading.
      const bar = document.querySelector('.margin')
      const active = document.activeElement
      if (!bar || !(active instanceof HTMLElement) || !bar.contains(active)) return
      if (isTypingElsewhere(active)) return
      event.preventDefault()
      state.setMarginOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
