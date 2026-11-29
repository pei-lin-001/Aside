/**
 * When the selection chip is allowed on screen. Pure, so the race that made it
 * linger can be replayed without a browser.
 *
 * The chip used to be shown from the `mouseup` of the press that made the
 * selection, and hidden from the `mouseup` of the press that dismissed it. A
 * press on chrome that does not clear the selection — a button, an icon, any
 * `user-select: none` row — leaves the selection untouched, so the second
 * `mouseup` saw a live selection again and put the chip straight back. Whether
 * it stayed depended on whether anything in between had collapsed the
 * selection: that is the timing the reader noticed.
 *
 * So a press decides, not the release:
 *
 * - every press starts a new generation, which retires any scheduled show;
 * - a press outside the chip dismisses the selection it happened on, by its
 *   mark, and that same mark never comes back on its own;
 * - a scheduled show re-reads the live selection when it fires and must still
 *   be of the current generation, live, supported and not the dismissed one.
 */

/** What a scheduled show saw when it was scheduled. */
export interface PickSchedule {
  /** The gate's generation at scheduling time; a later press retires it. */
  generation: number
}

/** The live selection, as the show time reads it. */
export interface PickReading {
  /** Something is selected and is not just whitespace. */
  live: boolean
  /** It sits in a pane that offers a chip (a settled reply, a document body). */
  supported: boolean
}

export interface PickGate {
  /** Bumped by every press and every dismissal. */
  generation: number
  /** The selection the reader dismissed; equal marks do not appear again. */
  dismissed: string
}

export const newPickGate = (): PickGate => ({ generation: 0, dismissed: '' })

/** The generation to hand a scheduled show; it must still match when it fires. */
export function pickSchedule(gate: PickGate): PickSchedule {
  return { generation: gate.generation }
}

/**
 * The selection collapsed (the reader clicked, or cleared it). Whatever they
 * had dismissed is gone with it, so choosing the same words again may show the
 * chip again.
 */
export function pickCollapsed(gate: PickGate): PickGate {
  return gate.dismissed ? { generation: gate.generation, dismissed: '' } : gate
}

/**
 * A pointerdown. `outside` is whether it landed outside the chip, and `mark`
 * identifies the selection as it was at that moment (empty when there was
 * none). A press inside the chip keeps the selection it is about to act on.
 */
export function pickPressed(
  gate: PickGate,
  press: { outside: boolean; mark: string }
): PickGate {
  return {
    generation: gate.generation + 1,
    dismissed: press.outside ? press.mark : gate.dismissed
  }
}

/**
 * Whether a show scheduled at `schedule` may appear now.
 *
 * `mark` is the live selection at fire time: a selection the reader dismissed
 * stays away until they choose something else. A generation mismatch means a
 * press happened after this show was scheduled, so it describes a selection
 * that may no longer exist.
 */
export function pickShows(
  gate: PickGate,
  schedule: PickSchedule,
  reading: PickReading,
  mark: string
): boolean {
  if (schedule.generation !== gate.generation) return false
  if (!reading.live || !reading.supported) return false
  if (mark && mark === gate.dismissed) return false
  return true
}

/**
 * Escape, a window blur: the chip goes and the selection it stood on does not
 * bring it back until the reader selects something else.
 */
export function pickHidden(gate: PickGate, mark: string): PickGate {
  return { generation: gate.generation + 1, dismissed: mark }
}

/**
 * Whether a selection can offer a chip at all: non-collapsed with something in
 * it. A selection of one space is not a passage.
 */
export function selectionUsable(selection: {
  isCollapsed: boolean
  text: string
} | null): boolean {
  return Boolean(selection && !selection.isCollapsed && selection.text.trim())
}
