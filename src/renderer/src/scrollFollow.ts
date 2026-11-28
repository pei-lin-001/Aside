/**
 * Whether output should keep the pane at its tail, and where the reader last
 * left it.
 */
export interface Follow {
  /** True while new output should stay in view. */
  stick: boolean
  /** The last `scrollTop` read, to tell the reader's scroll from a layout one. */
  top: number
}

/**
 * What one scroll event means for following the tail.
 *
 * A downward move while following is not read as the reader leaving the tail:
 * `content-visibility` makes the height of a message an estimate until the
 * browser lays it out, so opening a conversation or a skipped answer below the
 * viewport moving the end further away must not stop the follow. Only an upward
 * move is the reader going back through the history; coming back down resumes
 * following as soon as the tail is within reach again.
 */
export function followAfterScroll(state: Follow, top: number, nearTail: boolean): Follow {
  if (state.stick && top >= state.top) return { stick: true, top }
  return { stick: nearTail, top }
}
