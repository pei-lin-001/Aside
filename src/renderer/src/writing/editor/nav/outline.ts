/**
 * The manuscript's outline: the section tree beside the paper, and the one
 * switch that decides whether it is there.
 *
 * The audit (`docs/plan/writing-friction.md`, 10) found a 261-block manuscript
 * with no outline and no way to jump: the reader scrolled and nothing said
 * which section they were in. What this module decides — and what the panel
 * (`outlinePanel.ts`) and the page head (`ManuscriptView.tsx`) both read — is
 * three things:
 *
 * - the tree: every heading 1–3 in document order, with the number the rest of
 *   the app would print for it (`numberDocument`, the same walk the exporters
 *   run) and the position a jump lands on;
 * - the section the reader is in: the last heading whose top edge is above the
 *   reading line;
 * - where the tree may stand: beside the paper when the paper leaves it 200px
 *   of desk, otherwise only as a one-off panel over the paper.
 *
 * The state is the reader's switch — `outlinePinned`, remembered in
 * `localStorage`, false until they ask — and one one-off panel, which is never
 * remembered. The paper comes first: the outline never pushes it narrower, so
 * the desk's width is the only thing that can make the tree resident.
 *
 * Pure except for the switch's memory: the tree, the section and the room are
 * arithmetic, and `tests/writing/writingNavOutline.test.mjs` walks them without
 * a DOM.
 */
import type { Node as PMNode } from 'prosemirror-model'

import { numberDocument, plainText } from '../../../../../shared/writing/schema/numbering.ts'

/** One row of the tree: a heading, as the outline prints it. */
export interface OutlineHeading {
  id: string | null
  /** 1–3; the schema stops at 3. */
  level: number
  /** "2.1" — empty for a heading that stands outside the count (摘要, 致谢). */
  number: string
  text: string
  /** In front of the heading node, the position a jump lands on. */
  pos: number
}

/**
 * The outline of one document, in document order.
 *
 * Headings are top-level blocks; a heading inside a table cell is not a section
 * of the page and is not in the tree. An empty heading is skipped: it has no
 * words to read and no row to press.
 */
export function outlineOf(doc: PMNode): OutlineHeading[] {
  // The same switch the paper prints by (`decorations.ts`): a document that
  // turned numbering off has unnumbered sections, and the tree says the same.
  const numbering = numberDocument(doc, {
    headingNumbering: doc.attrs.headingNumbering !== false
  })
  const rows: OutlineHeading[] = []
  doc.forEach((node, pos) => {
    if (node.type.name !== 'heading') return
    const level = Number(node.attrs.level) || 1
    if (level < 1 || level > 3) return
    const text = plainText(node).replace(/\s+/g, ' ').trim()
    if (!text) return
    const id = node.attrs.id ? String(node.attrs.id) : null
    rows.push({
      id,
      level,
      // An unnumbered heading has no number to print; the walk above leaves the
      // counters alone for it, which is why the sections after it stay in order.
      number: (id ? numbering.objects.get(id)?.number : '') ?? '',
      text,
      pos
    })
  })
  return rows
}

/** Whether two trees print the same rows, so a rebuild can be skipped. */
export function sameOutline(a: readonly OutlineHeading[], b: readonly OutlineHeading[]): boolean {
  if (a.length !== b.length) return false
  return a.every(
    (row, index) =>
      row.id === b[index].id &&
      row.level === b[index].level &&
      row.number === b[index].number &&
      row.text === b[index].text &&
      row.pos === b[index].pos
  )
}

/**
 * The section the reader is in: the last heading whose top edge is at or above
 * the reading line, in viewport pixels.
 *
 * `tops` is one number per row, in document order, and `line` is the top of the
 * pane plus the line the reader is reading (a heading exactly under the line has
 * been reached). Above the first heading the first section is the answer: the
 * reader is in the document's opening, which is the first section's own ground.
 */
export function activeHeadingIndex(tops: readonly number[], line: number): number {
  let active = 0
  for (let index = 0; index < tops.length; index += 1) {
    if (tops[index] <= line) active = index
    else break
  }
  return active
}

/** The width the tree is drawn at, and the gap it keeps from the paper. */
export const OUTLINE_WIDTH = 200
/** The desk the paper must leave before the tree can stand in it: 200 + 16. */
export const OUTLINE_GAP = OUTLINE_WIDTH + 16

export interface OutlineRoom {
  /** The paper's desk is wide enough for a 200px tree. */
  resident: boolean
  /** The width the tree is drawn at: `min(200, desk − gap)`, never negative. */
  width: number
}

/**
 * How much of the tree fits in the desk beside the paper.
 *
 * `gap` is the paper's own left edge less the pane's left edge, in client
 * pixels — the desk the reader can see, measured, not the pane's arithmetic.
 */
export function outlineRoom(gap: number): OutlineRoom {
  const width = Math.max(0, Math.min(OUTLINE_WIDTH, gap - 16))
  return { resident: gap >= OUTLINE_GAP && width >= 40, width }
}

/** What the reader sees: nothing, the tree in the desk, or the one-off panel. */
export type OutlineMode = 'hidden' | 'resident' | 'overlay'

/**
 * The state machine of the switch and the panel.
 *
 * - wide desk + pinned → resident;
 * - wide desk + not pinned → nothing (a pinned tree comes back by itself when
 *   the window widens again);
 * - narrow desk → never automatic: only a panel the reader asked for, and it
 *   does not touch the switch.
 *
 * Narrow wins over `overlay`: a panel is only drawn where the desk is too
 * narrow for the tree, which is what makes it a panel and not a second copy.
 */
export function outlineMode(state: {
  pinned: boolean
  overlay: boolean
  gap: number
}): OutlineMode {
  if (outlineRoom(state.gap).resident) return state.pinned ? 'resident' : 'hidden'
  return state.overlay ? 'overlay' : 'hidden'
}

/** What the head button and the panel each read. */
export interface OutlineState {
  pinned: boolean
  overlay: boolean
  /** The desk beside the paper, as last measured; 0 until a sheet measured it. */
  gap: number
  /** How many rows the tree has. 0 means there is nothing to open, so the head
   * draws its switch dead. */
  count: number
  mode: OutlineMode
}

/**
 * The reader's switch for one manuscript, and the one-off panel over it.
 *
 * Shared the way the zoom is (`zoom.ts`): the page head draws the switch and the
 * editor draws the tree, and both read this one object, so the two can never
 * disagree about whether the tree is open. The count comes from the editor —
 * the document is the only place the headings are — and a document without
 * headings has nothing to show, which is what `count === 0` means to the head.
 */
export interface ManuscriptOutline extends OutlineState {
  readonly key: string
  subscribe(listener: (state: OutlineState) => void): () => void
  /** The head's button: the switch where the desk is wide, a panel where it is not. */
  toggle(): void
  closeOverlay(): void
  /** The panel's measurement of the desk; the head reads the same number. */
  measure(gap: number): void
  /** The editor's count of headings; the head shows the switch from one up. */
  setCount(count: number): void
}

/**
 * Where the reader's switch is remembered. One switch, not one per manuscript:
 * a reader who wants the tree beside the paper wants it on every manuscript.
 */
export const OUTLINE_PINNED_KEY = 'outlinePinned'

/**
 * The switch, as this process last read it.
 *
 * `localStorage` is the memory across windows, and it is also the one thing a
 * window without a profile does not have (a unit test, a private profile). The
 * module keeps its own copy so the switch is still one switch there, instead of
 * silently falling back to `false` on every read.
 */
let remembered: boolean | null = null

interface Channel {
  key: string
  pinned: boolean
  overlay: boolean
  gap: number
  count: number
  listeners: Set<(state: OutlineState) => void>
}

const channels = new Map<string, Channel>()

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    // A profile with storage disabled still gets a working switch for this run.
    return null
  }
}

/** Remembered between windows; false until the reader asks for it. */
export function outlinePinned(): boolean {
  if (remembered !== null) return remembered
  try {
    remembered = storage()?.getItem(OUTLINE_PINNED_KEY) === 'true'
  } catch {
    remembered = false
  }
  return remembered
}

export function setOutlinePinned(pinned: boolean): void {
  remembered = pinned
  try {
    storage()?.setItem(OUTLINE_PINNED_KEY, pinned ? 'true' : 'false')
  } catch {
    // Quota or a private profile: this window still honours the switch.
  }
}

/** Only tests need this: a window that never chose a switch. */
export function resetOutlinePinned(): void {
  remembered = null
}

function stateOf(channel: Channel): OutlineState {
  return {
    pinned: channel.pinned,
    overlay: channel.overlay,
    gap: channel.gap,
    count: channel.count,
    mode: outlineMode(channel)
  }
}

function notify(channel: Channel): void {
  const state = stateOf(channel)
  for (const listener of channel.listeners) listener(state)
}

export function manuscriptOutline(key: string): ManuscriptOutline {
  let channel = channels.get(key)
  if (!channel) {
    channel = {
      key,
      pinned: outlinePinned(),
      overlay: false,
      gap: 0,
      count: 0,
      listeners: new Set()
    }
    channels.set(key, channel)
  }
  const owned = channel
  return {
    key: owned.key,
    get pinned() {
      return owned.pinned
    },
    get overlay() {
      return owned.overlay
    },
    get gap() {
      return owned.gap
    },
    get count() {
      return owned.count
    },
    get mode() {
      return outlineMode(owned)
    },
    subscribe(listener) {
      owned.listeners.add(listener)
      return () => {
        owned.listeners.delete(listener)
      }
    },
    toggle() {
      if (outlineRoom(owned.gap).resident) {
        owned.pinned = !owned.pinned
        // The switch's own tree and the one-off panel are never both on screen.
        owned.overlay = false
        setOutlinePinned(owned.pinned)
      } else {
        owned.overlay = !owned.overlay
      }
      notify(owned)
    },
    closeOverlay() {
      if (!owned.overlay) return
      owned.overlay = false
      notify(owned)
    },
    measure(gap) {
      const next = Math.max(0, Number.isFinite(gap) ? gap : 0)
      if (Math.abs(next - owned.gap) < 0.5) return
      owned.gap = next
      // The window widened while the one-off panel was open: the panel closes
      // and the switch decides again, so the tree never appears twice.
      if (outlineRoom(next).resident && owned.overlay) owned.overlay = false
      notify(owned)
    },
    setCount(count) {
      const next = Math.max(0, Math.trunc(Number.isFinite(count) ? count : 0))
      if (next === owned.count) return
      owned.count = next
      // No headings, nothing to open: a panel left open by an emptied document
      // would be a box with nothing in it.
      if (!next) owned.overlay = false
      notify(owned)
    }
  }
}

/** Only tests need this: a window that never opened a manuscript. */
export function resetManuscriptOutline(): void {
  channels.clear()
}
