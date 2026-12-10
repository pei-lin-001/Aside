import { useEffect, type RefObject } from 'react'

/**
 * The keyboard stays inside a dialog.
 *
 * A dialog covers the page but nothing native stops Tab from walking into the
 * rail or the composer behind it, where the reader would type into a field they
 * cannot see. This keeps the cycle inside the container and wraps at both ends.
 * It does not move focus on open or put it back on close: `useDismiss` already
 * owns both, and a second owner would fight it.
 */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]'
].join(',')

function visible(element: HTMLElement): boolean {
  if (element.hidden) return false
  const style = getComputedStyle(element)
  if (style.display === 'none' || style.visibility === 'hidden') return false
  const rect = element.getBoundingClientRect()
  return rect.width > 0 || rect.height > 0
}

/** The elements Tab may land on, in document order. */
export function focusablesIn(root: HTMLElement | null): HTMLElement[] {
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(visible)
}

export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
      const root = ref.current
      if (!root) return
      const items = focusablesIn(root)
      // The dialog itself may hold focus; Tab from there goes to an end of the
      // list rather than to whatever follows the dialog in the document.
      event.preventDefault()
      if (!items.length) {
        root.focus()
        return
      }
      const at = items.indexOf(document.activeElement as HTMLElement)
      const step = event.shiftKey ? -1 : 1
      const next =
        at < 0
          ? event.shiftKey
            ? items.length - 1
            : 0
          : (at + step + items.length) % items.length
      items[next]?.focus()
    }
    // Capture, so a field inside the dialog that handles Tab itself cannot
    // hand the keyboard back to the page.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active, ref])
}
