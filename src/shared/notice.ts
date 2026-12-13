import type { DescribedError, ErrorAction } from './errors.ts'

/**
 * One notice line, with a lifetime. States ("已清除", "已保存") leave on their
 * own after a couple of seconds; an error stays long enough to read, and longer
 * still when it carries the action that fixes it.
 *
 * The clock is pure so the lifetimes, the pause and the replace rules are
 * tested without a browser: the component only schedules a timeout for
 * `deadline` and calls `pauseNotice` / `resumeNotice` on hover.
 */

export type NoticeKind = 'state' | 'error'

export interface Notice extends DescribedError {
  kind: NoticeKind
}

export const NOTICE_LIFETIME = {
  state: 2500,
  /** A state with an action (删除 → 撤销) has to stay long enough to use it. */
  stateAction: 8000,
  error: 6000,
  errorAction: 12000
} as const

export function noticeLifetime(notice: Notice): number {
  if (notice.kind === 'state')
    return notice.action ? NOTICE_LIFETIME.stateAction : NOTICE_LIFETIME.state
  return notice.action ? NOTICE_LIFETIME.errorAction : NOTICE_LIFETIME.error
}

/**
 * How much room a quoted name gets in the line: one line's worth, measured in
 * half-widths (a Han character is two, a Latin letter one). This is roughly 24
 * Han characters — enough to recognise a title, narrow enough that the line
 * never turns into two rows or half a window. The full text stays in the
 * element's `title`.
 */
export const NOTICE_QUOTE_WIDTH = 48

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/

function widthOf(char: string): number {
  return WIDE.test(char) ? 2 : 1
}

/** The first 「…」 in a notice, cut to `NOTICE_QUOTE_WIDTH` half-widths with an ellipsis. */
export function shortNoticeText(text: string, budget = NOTICE_QUOTE_WIDTH): string {
  return text.replace(/「([^」]*)」/, (whole, inner: string) => {
    let used = 0
    const kept: string[] = []
    for (const char of inner) {
      const width = widthOf(char)
      if (used + width > budget) return `「${kept.join('')}…」`
      used += width
      kept.push(char)
    }
    return whole
  })
}

export interface NoticeClock {
  /** Changes when a different notice takes the line; the component keys its timer on it. */
  id: number
  entry: Notice | null
  /** Epoch ms when it expires; null while paused or empty. */
  deadline: number | null
  /** What is left to live while paused. */
  remaining: number
  paused: boolean
}

export const EMPTY_NOTICE_CLOCK: NoticeClock = {
  id: 0,
  entry: null,
  deadline: null,
  remaining: 0,
  paused: false
}

function targetKey(notice: Notice): string {
  const target = notice.action?.target
  if (!target) return ''
  return target.kind === 'provider-settings' ? `provider:${target.providerId}` : target.kind
}

/** The same line again restarts the timer instead of stacking a second notice. */
function sameEntry(a: Notice | null, b: Notice): boolean {
  return (
    !!a &&
    a.kind === b.kind &&
    a.text === b.text &&
    (a.detail ?? '') === (b.detail ?? '') &&
    (a.action?.label ?? '') === (b.action?.label ?? '') &&
    targetKey(a) === targetKey(b)
  )
}

export function showNotice(clock: NoticeClock, entry: Notice, now: number): NoticeClock {
  const life = noticeLifetime(entry)
  if (sameEntry(clock.entry, entry))
    return {
      ...clock,
      entry,
      remaining: life,
      // A repeat while the reader is hovering must not unpause it.
      deadline: clock.paused ? null : now + life
    }
  return { id: clock.id + 1, entry, remaining: life, deadline: now + life, paused: false }
}

export function pauseNotice(clock: NoticeClock, now: number): NoticeClock {
  if (!clock.entry || clock.paused) return clock
  return {
    ...clock,
    paused: true,
    remaining: clock.deadline === null ? clock.remaining : Math.max(0, clock.deadline - now),
    deadline: null
  }
}

export function resumeNotice(clock: NoticeClock, now: number): NoticeClock {
  if (!clock.entry || !clock.paused) return clock
  return { ...clock, paused: false, deadline: now + clock.remaining }
}

/** Runs out only when its deadline passed; a paused notice never expires. */
export function expireNotice(clock: NoticeClock, now: number): NoticeClock {
  if (!clock.entry || clock.paused || clock.deadline === null || now < clock.deadline) return clock
  return { ...EMPTY_NOTICE_CLOCK, id: clock.id + 1 }
}

export function clearNoticeClock(clock: NoticeClock): NoticeClock {
  return { ...EMPTY_NOTICE_CLOCK, id: clock.id + 1 }
}

/**
 * The provider row an action should open, or undefined when the target is gone
 * (the reader deleted it while the notice was on screen) — the caller then
 * opens plain settings rather than a row that no longer exists.
 */
export function noticeProviderId(
  action: ErrorAction,
  providerIds: readonly string[]
): string | undefined {
  const target = action.target
  if (target.kind !== 'provider-settings') return undefined
  return providerIds.includes(target.providerId) ? target.providerId : undefined
}
