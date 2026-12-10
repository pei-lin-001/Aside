import { useEffect, useRef } from 'react'
import {
  claimTransient,
  escapeCloses,
  ownsEscape as escapeOwned,
  focusLeft,
  isClaimed,
  ownsEscape,
  pressIsOutside,
  releaseTransient,
  scrolledAway,
  type SurfaceKind
} from './transient'

/**
 * The one place a pointerdown, an Escape, a focus loss and a scroll are read for
 * a transient surface. Every popover, menu, hover card, sheet and dialog in the
 * app goes through here instead of adding listeners of its own, so the contract
 * is one piece of code rather than a dozen near-copies:
 *
 * 1. Click the trigger to open.
 * 2. Click the trigger again to close. The trigger counts as inside, so the
 *    pointerdown that precedes the click never closes it first — the click is
 *    the single thing that toggles.
 * 3. A pointerdown on anything else closes it.
 * 4. Escape closes it, once, and gives the keyboard back to its trigger.
 * 5. One transient surface at a time: opening one closes the popover beneath it
 *    through that surface's own close path.
 * 6. The caller renders `open` on the trigger's `aria-expanded`.
 *
 * `open` is the surface's rendered state, not a local copy: a surface closed by
 * the store, or by another surface opening, must not believe it is still open.
 *
 * The three axes are independent, because the app's surfaces are not all the
 * same kind of thing:
 *
 * - `outside` — does a press elsewhere close it? False for the notebook, which
 *   is a sheet the reader folds, not a menu.
 * - `registry` — is it one of the transient popovers? False for a surface that
 *   stands inside something else (a quote card) or is pinned (the notebook).
 * - `escape` — when does Escape close it? Always, or only while the keyboard is
 *   inside it (the notebook, so a stray key in the page does not fold a note).
 */
export interface DismissOptions {
  open: boolean
  /** Closes the surface through its own path (a store flag, saving, focus). */
  setOpen: (open: boolean) => void
  /** The trigger. A press inside it is not an outside press. */
  trigger?: { current: HTMLElement | null }
  /** The panel; null while it is not mounted. */
  panel?: { current: HTMLElement | null }
  /** Where Escape returns the keyboard, when it is not the trigger itself. */
  refocus?: { current: HTMLElement | null }
  kind?: SurfaceKind
  /** A press elsewhere closes it. */
  outside?: boolean
  /** One popover at a time; it closes the popovers beneath and claims Escape. */
  registry?: boolean
  /** `always` closes on Escape, `inside` only when the keyboard is in it. */
  escape?: 'always' | 'inside' | 'off'
  /** Close once the whole surface has been scrolled out of the window. */
  closeOffscreen?: boolean
  /**
   * Close on any scroll that is not the panel's own. A popup placed against its
   * trigger at open time no longer points at it once the page has moved.
   */
  closeOnScrollOutside?: boolean
  /** Close when focus leaves both the panel and its trigger (a hover card). */
  closeOnBlur?: boolean
  /** A press that is already dragging a selection is not a command. */
  guardSelection?: boolean
  /**
   * Another trigger of the same surface: the rail's other project rows switch
   * the popover instead of closing it, and the press on one is not an outside
   * press.
   */
  exemptPress?: (target: Node) => boolean
  /** After Escape closed it, for work the close itself does not cover. */
  onEscape?: () => void
  /** Focus a control inside the panel when it opens. */
  focusOnOpen?: { current: HTMLElement | null }
}

/**
 * Wires one transient surface. With `open` false nothing is attached and no
 * claim is held.
 */
export function useDismiss({
  open,
  setOpen,
  trigger,
  panel,
  refocus,
  kind = 'popover',
  outside = true,
  registry = true,
  escape = 'always',
  closeOffscreen = false,
  closeOnScrollOutside = false,
  closeOnBlur = false,
  guardSelection = false,
  exemptPress,
  onEscape,
  focusOnOpen
}: DismissOptions): void {
  // A stable identity per mount: the registry's claim belongs to this surface,
  // survives re-renders, and is given back when the surface goes.
  const id = useRef<symbol>(Symbol('dismiss'))
  // The listeners are attached once per opening and read the newest callbacks
  // through this ref, so nothing is re-attached (and no event falls between an
  // old and a new listener) when a callback identity changes.
  const latest = useRef({ setOpen, onEscape, exemptPress })
  latest.current = { setOpen, onEscape, exemptPress }

  // Without a trigger there is still somewhere to go back to: whatever had the
  // keyboard when the surface opened (the composer, the button that opened it).
  const previousFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open || !registry) return
    claimTransient(id.current, kind, () => latest.current.setOpen(false))
    return () => releaseTransient(id.current)
  }, [open, registry, kind])

  // A surface unmounted while open — a message scrolled out of sight, a file
  // closed, the sheet's lazy chunk dropped — must not hold the claim.
  useEffect(() => () => releaseTransient(id.current), [])

  // The listeners below read `trigger` and `panel`, which are refs: a surface
  // that mounts its panel conditionally hands over a new ref object each render
  // only if the caller builds one inline, so the dependency is the caller's
  // identity for it, not the DOM node inside.


  useEffect(() => {
    if (!open) return
    if (focusOnOpen) focusOnOpen.current?.focus()
    // A finder names its own search field as the trigger, and that field is
    // inside the panel: it is not where the surface came from, so the place
    // to return to still has to be recorded.
    if (!registry) return
    if (trigger?.current && !(panel?.current?.contains(trigger.current) ?? false)) return
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
  }, [open, focusOnOpen, registry, trigger])

  useEffect(() => {
    if (!open) return

    const onDown = (event: PointerEvent) => {
      if (!outside) return
      if (guardSelection && window.getSelection()?.toString()) return
      if (
        !pressIsOutside(
          event.target,
          panel?.current ?? null,
          trigger?.current ?? null,
          latest.current.exemptPress
        )
      )
        return
      // Move focus out first: the panel is about to unmount with the keyboard
      // still inside it, which would leave focus nowhere.
      const active = document.activeElement
      if (active instanceof HTMLElement && panel?.current?.contains(active)) active.blur()
      latest.current.setOpen(false)
    }

    const onKey = (event: KeyboardEvent) => {
      if (escape === 'off') return
      // A registered surface answers Escape only as the innermost one, so a
      // question over the settings sheet closes without closing the sheet.
      if (registry && (!isClaimed(id.current) || !ownsEscape(id.current))) return
      // An unregistered surface (the notebook, a quote card) still yields to
      // everything above it: a menu open over the page owns the key.
      if (!registry && escapeOwned(id.current)) return
      if (
        !escapeCloses({
          key: event.key,
          composing: event.isComposing,
          defaultPrevented: event.defaultPrevented,
          repeat: event.repeat
        })
      )
        return
      if (escape === 'inside') {
        const active = document.activeElement
        if (!active || !panel?.current?.contains(active)) return
      }
      event.preventDefault()
      // The rest of the press — its keyup, any other handler — must not reach
      // the app: Escape closed something, that is the whole answer.
      event.stopPropagation()
      latest.current.setOpen(false)
      // The trigger may be replaced by the render that closes the surface (the
      // provider picker swaps its add button for the list): focus it on the next
      // frame as well, when it exists again.
      // A finder hands its search field as the trigger, and that field is
      // inside the panel about to unmount: focusing it would drop the keyboard
      // on the body. Only a trigger outside the panel is a home; otherwise the
      // place the surface was opened from is.
      const homeOf = () => {
        if (refocus?.current) return refocus.current
        const own = trigger?.current
        if (own && !(panel?.current?.contains(own) ?? false)) return own
        return previousFocus.current
      }
      const home = homeOf()
      if (home && home.isConnected) {
        if (document.activeElement !== home) home.focus()
      } else {
        requestAnimationFrame(() => {
          const late = homeOf()
          if (late?.isConnected) late.focus()
        })
      }
      latest.current.onEscape?.()
    }

    const onScroll = (event: Event) => {
      if (closeOnScrollOutside) {
        if (!panel?.current?.contains(event.target as Node)) latest.current.setOpen(false)
        return
      }
      if (!closeOffscreen) return
      const node = panel?.current ?? trigger?.current
      if (!node) return
      if (scrolledAway(node.getBoundingClientRect(), { top: 0, bottom: window.innerHeight })) {
        latest.current.setOpen(false)
      }
    }

    const onFocusOut = (event: FocusEvent) => {
      if (!closeOnBlur) return
      const node = panel?.current ?? trigger?.current
      if (!node) return
      if (!focusLeft(node, event.relatedTarget as Node | null)) return
      latest.current.setOpen(false)
    }

    const onBlur = () => {
      if (closeOnBlur) latest.current.setOpen(false)
    }

    if (outside || closeOnScrollOutside || closeOnBlur) {
      window.addEventListener('pointerdown', onDown, true)
    }
    // Bubble phase, not capture: a field or a card inside the surface that has
    // its own meaning for Escape (a search that clears before the panel folds)
    // stops the event and keeps the key. A surface that closes on Escape has no
    // such handler, so the key reaches this one.
    if (escape !== 'off') window.addEventListener('keydown', onKey)
    if (closeOffscreen || closeOnScrollOutside) {
      window.addEventListener('scroll', onScroll, true)
    }
    if (closeOnBlur) {
      window.addEventListener('focusout', onFocusOut)
      window.addEventListener('blur', onBlur)
    }
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('focusout', onFocusOut)
      window.removeEventListener('blur', onBlur)
    }
  }, [
    open,
    outside,
    registry,
    escape,
    closeOffscreen,
    closeOnScrollOutside,
    closeOnBlur,
    guardSelection,
    panel,
    trigger,
    refocus
  ])
}

/**
 * The click a trigger needs: both halves in one place, reading the state as
 * rendered. A trigger cannot forget to close, and cannot read a stale `open`.
 */
export function toggle(open: boolean, setOpen: (open: boolean) => void): () => void {
  return () => setOpen(!open)
}
