/**
 * When a transient surface stays open, and when it goes.
 *
 * Every popover in the app asks the same few questions — does a press outside
 * it close it, does a second click on its trigger close it or open it again,
 * which other surface has to close first — and each one used to answer them in
 * its own effect. The answers are here, so they are the same everywhere and can
 * be tested without a DOM; `dismiss.ts` is the one listener set that applies
 * them.
 *
 * Two rules the rest of this file is careful about:
 *
 * - A press on the trigger is *not* an outside press. The trigger's own click
 *   toggles the surface, so counting the trigger as outside would close the
 *   surface on press and the click that follows would open it again: it could
 *   never be closed. The press is ignored and the click is the only toggle.
 * - A popover cannot stand over another popover, but a question asked from
 *   inside the settings sheet must not close the sheet. So a new claim closes
 *   the popovers under it and leaves the sheets and questions alone, and Escape
 *   belongs to the innermost open surface rather than to whichever component
 *   happened to attach its listener first.
 */

/**
 * What a surface is, for stacking: `popover` hangs off a control, `modal` is the
 * settings sheet, `alert` is a question that covers everything.
 */
export type SurfaceKind = 'popover' | 'modal' | 'alert'

/** Escape reaches the innermost surface: a popover, then a question, then a sheet. */
const ESCAPE_ORDER: Record<SurfaceKind, number> = { popover: 0, alert: 1, modal: 2 }

interface Claim {
  kind: SurfaceKind
  close: () => void
  /** Opening order, so two of a kind resolve to the younger one. */
  seq: number
}

/**
 * The open transient surfaces, by identity.
 *
 * Module state rather than a store slice: this is a fact about what is on
 * screen, not about the document, and it has to be readable from the
 * synchronous pointerdown listener that closes the previous surface.
 */
const open = new Map<symbol, Claim>()
let counter = 0
/** Told whenever a surface opens or closes: the hover name goes with the first. */
const watchers = new Set<() => void>()

function changed(): void {
  for (const watcher of watchers) watcher()
}

/**
 * Watches the registry. A tooltip uses this: opening any surface means the
 * pointer (or the keyboard) has moved on to something else, so the name it was
 * showing is no longer the thing being pointed at.
 */
export function watchTransients(watcher: () => void): () => void {
  watchers.add(watcher)
  return () => {
    watchers.delete(watcher)
  }
}

/**
 * Asks to become an open transient surface. Returns `true` for the caller to
 * open; a surface must open only when this says so.
 *
 * The popovers beneath are closed first — through their own close path, not
 * merely dropped — so a store-backed popover and a component-backed one behave
 * alike, and the surface that replaced them cannot reopen on a later event.
 */
export function claimTransient(id: symbol, kind: SurfaceKind, close: () => void): boolean {
  for (const [other, claim] of [...open]) {
    if (other === id || claim.kind !== 'popover') continue
    open.delete(other)
    claim.close()
  }
  open.set(id, { kind, close, seq: ++counter })
  changed()
  return true
}

/** Releases the claim; a surface that is gone holds nothing. */
export function releaseTransient(id: symbol): void {
  if (!open.delete(id)) return
  changed()
}

/**
 * A surface that stands inside something else — a quote card expanded in the
 * message around it — is not a popover: closing everything else for it would
 * dismiss a menu the reader is using to reach it. It keeps its own press and
 * Escape handling and takes no part in the registry.
 */


/**
 * Which surface owns Escape: the open popover, which is the innermost thing on
 * screen, and otherwise the youngest question or sheet.
 */
export function escapeOwner(): symbol | null {
  let owner: symbol | null = null
  let best: { rank: number; seq: number } | null = null
  for (const [id, claim] of open) {
    const here = { rank: ESCAPE_ORDER[claim.kind], seq: claim.seq }
    if (!best || here.rank < best.rank || (here.rank === best.rank && here.seq > best.seq)) {
      best = here
      owner = id
    }
  }
  return owner
}

/** `true` when `id` is the surface Escape belongs to. */
export function ownsEscape(id: symbol): boolean {
  return escapeOwner() === id
}

/**
 * `true` when any transient surface is open and therefore owns Escape.
 *
 * A page-level Escape — the file view closes on it — must read this before it
 * acts. Two window listeners in the bubble phase run in registration order, and
 * the page's was registered long before the popover's, so it runs first: a file
 * would close on the same key that closes a menu, and on the key a question
 * means "no". The registry answers whose key it is, whatever the listener order.
 */
export function escapeTaken(): boolean {
  return open.size > 0
}

/** `true` when `id` holds a claim at all. */
export function isClaimed(id: symbol): boolean {
  return open.has(id)
}

/** Forgets everything; only a test needs this. */
export function resetTransient(): void {
  open.clear()
  counter = 0
}

/**
 * The state the trigger's click moves to, given the state as rendered.
 *
 * `open` is read at click time, so a click that arrives after something else
 * already closed the surface opens it — which is what the reader asked for by
 * pressing the trigger — and a click on an open surface closes it.
 */
export function toggleTarget(open: boolean): boolean {
  return !open
}

/**
 * Whether a key event is one the window-level Escape handler may act on: it is
 * Escape, and the window can read it. An event the window cannot read is never
 * a command — an IME is composing, another handler already claimed the key, or
 * it is the auto-repeat of a key already handled.
 */
export function escapeCloses(input: {
  key: string
  composing?: boolean
  defaultPrevented?: boolean
  repeat?: boolean
}): boolean {
  if (input.key !== 'Escape') return false
  return !(input.composing || input.defaultPrevented || input.repeat)
}

/**
 * Whether a pointerdown landed outside a surface: on neither its panel nor its
 * trigger. A press the surface cannot place — a text node, a shadow root, null
 * — is a press on the page.
 */
export function pressIsOutside(
  target: unknown,
  panel: { contains(node: Node): boolean } | null,
  trigger: { contains(node: Node): boolean } | null,
  /** A row that stands in for the trigger: another trigger of the same surface. */
  exempt?: (node: Node) => boolean
): boolean {
  // The only test for a node is that something can contain it. `instanceof Node`
  // would make this unreadable outside a browser without telling us anything a
  // missing target does not: a press the surface cannot place is on the page.
  if (target === null || typeof target !== 'object') return true
  const node = target as Node
  if (panel?.contains(node)) return false
  if (trigger?.contains(node)) return false
  if (exempt?.(node)) return false
  return true
}

/**
 * Whether a press landed on a dialog's own backdrop rather than on the dialog:
 * the paper behind a sheet, which is the sheet's dismiss target. The backdrop
 * and the dialog share one element in some surfaces and not in others, so the
 * target being the backdrop itself is the test.
 */
export function pressIsBackdrop(target: unknown, backdrop: EventTarget | null): boolean {
  return target !== null && target === backdrop
}

/**
 * Whether a surface has been scrolled out of the window and would hang over
 * unrelated text. A surface whose box is still partly visible stays: closing it
 * mid-scroll would be a dismissal the reader did not ask for.
 */
export function scrolledAway(
  box: { top: number; bottom: number },
  viewport: { top: number; bottom: number }
): boolean {
  return box.bottom <= viewport.top || box.top >= viewport.bottom
}

/**
 * Whether focus leaving `from` moved outside it. Focus going nowhere (a press
 * between two controls, the window losing focus) counts as leaving.
 */
export function focusLeft(from: { contains(node: Node | null): boolean }, to: Node | null): boolean {
  return to ? !from.contains(to) : true
}
