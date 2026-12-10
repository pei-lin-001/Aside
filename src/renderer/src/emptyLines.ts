/**
 * The sentences an empty conversation shows above the composer, and the
 * timeline of showing them: type a character, hold, erase, wait, next.
 *
 * Pure on purpose. The component only owns a timer and a piece of state; which
 * character comes next, and how long it stays, is decided here and can be read
 * without a window.
 */

export const EMPTY_LINES: readonly string[] = [
  '今天想弄懂什么？',
  '卡在哪一行了？',
  '从哪个问题开始？',
  '读到哪儿了？',
  '有什么还没想通？'
]

/** A character that ends a phrase: the next one waits a beat longer. */
export const PUNCTUATION = '，。？！、'

export const TYPE_MIN = 70
export const TYPE_SPAN = 60
export const PUNCTUATION_PAUSE = 200
export const HOLD_MS = 3800
export const ERASE_MS = 34
export const GAP_MS = 420

/**
 * What the caret does over the step that follows: lit while the words are
 * moving, blinking once the sentence stands still, dark in the pause between
 * two sentences.
 */
export type Caret = 'on' | 'blink' | 'off'

export interface LineStep {
  /** How many characters of the sentence are on screen after this step. */
  shown: number
  /** How long this step lasts, in milliseconds. */
  delay: number
  caret: Caret
}

/**
 * Where a new empty conversation starts. `random` is the only source of
 * chance: a test can hand it a fixed number, the component hands it Math.random.
 */
export function startIndex(random: () => number, count = EMPTY_LINES.length): number {
  if (count <= 0) return 0
  const index = Math.floor(random() * count)
  return index >= 0 && index < count ? index : 0
}

/** Order, not randomness: after the first sentence the rest follow in turn. */
export function nextIndex(index: number, count = EMPTY_LINES.length): number {
  if (count <= 0) return 0
  return (index + 1) % count
}

/**
 * One full showing of `text`: a step per character typed, the hold, a step per
 * character erased, then the pause before the next sentence.
 */
export function lineSteps(text: string, random: () => number): LineStep[] {
  const steps: LineStep[] = []
  const chars = Array.from(text)
  for (let at = 1; at <= chars.length; at++) {
    const typed = chars[at - 1]
    steps.push({
      shown: at,
      delay: Math.round(TYPE_MIN + random() * TYPE_SPAN) + (PUNCTUATION.includes(typed) ? PUNCTUATION_PAUSE : 0),
      caret: 'on'
    })
  }
  steps.push({ shown: chars.length, delay: HOLD_MS, caret: 'blink' })
  for (let at = chars.length - 1; at >= 0; at--) {
    steps.push({ shown: at, delay: ERASE_MS, caret: 'on' })
  }
  steps.push({ shown: 0, delay: GAP_MS, caret: 'off' })
  return steps
}

/**
 * The reduced-motion showing: the whole sentence at once, a longer hold, and
 * no character ever moves. The caret is never part of it.
 */
export const FADE_IN_MS = 400
export const FADE_HOLD_MS = 5000
export const FADE_OUT_MS = 300
