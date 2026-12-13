import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './icons/Icon'
import { CopyTextButton } from './ErrorNote'
import {
  EMPTY_NOTICE_CLOCK,
  clearNoticeClock,
  pauseNotice,
  resumeNotice,
  showNotice,
  shortNoticeText,
  type NoticeClock
} from '../../shared/notice'
import { Presence } from './Presence'
import { useChat } from './store'

/**
 * One line about something that just happened. The store owns the notice; this
 * component owns only its lifetime: a state leaves after a couple of seconds,
 * an error stays long enough to read, and hovering or tabbing into its controls
 * pauses the countdown. The line itself lets pointers through: only its buttons
 * and its 详情 are surfaces, so it can never take a press aimed at the page under
 * it. Esc or × closes it.
 */
export function NoticeBar() {
  const notice = useChat((s) => s.notice)
  const dismiss = useChat((s) => s.dismissNotice)
  const runAction = useChat((s) => s.runNoticeAction)
  const [clock, setClock] = useState<NoticeClock>(EMPTY_NOTICE_CLOCK)
  const [openDetail, setOpenDetail] = useState(false)
  const shownId = useRef(0)
  // The x of the middle column's centre. The line belongs to the page, not to
  // the window: the rail and the margin are not the page, and centring between
  // them would make the line look off to the reader.
  const [middleCenter, setMiddleCenter] = useState<number | null>(null)

  useLayoutEffect(() => {
    const middle = document.querySelector<HTMLElement>('[data-landmark="middle"]')
    if (!middle) return
    const measure = (): void => {
      const box = middle.getBoundingClientRect()
      setMiddleCenter(box.left + box.width / 2)
    }
    measure()
    // The rail folds and the margin drags: the middle column changes width
    // under a fixed notice, and the observer follows it. `left` alone would
    // not, because the element's position is fixed.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(middle)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  useEffect(() => {
    setClock((current) =>
      notice ? showNotice(current, notice, Date.now()) : clearNoticeClock(current)
    )
  }, [notice])

  // A repeat of the same line only restarts the timer: keep the reader's `详情`
  // open. A different line starts folded.
  useEffect(() => {
    if (clock.id === shownId.current) return
    shownId.current = clock.id
    setOpenDetail(false)
  }, [clock.id])

  // The deadline is the only thing scheduled; pause/resume move it, and every
  // change to the clock clears the previous timer before a new one is set.
  useEffect(() => {
    if (!clock.entry || clock.deadline === null) return
    const timer = window.setTimeout(dismiss, Math.max(0, clock.deadline - Date.now()))
    return () => window.clearTimeout(timer)
  }, [clock, dismiss])

  // The line sits on top of everything but is not a surface the reader opened:
  // it closes on Escape only when no dialog or popover owns the key, so a
  // question's "no" is not also a notice dismissal. The shared surfaces stop
  // the event when they take it.
  useEffect(() => {
    if (!notice) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      dismiss()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [notice, dismiss])

  // The clock's entry is the line on screen: it changes together with the
  // lifetime, so the text and the detail toggle can never belong to different
  // notices for a frame.
  const shown = clock.entry
  // A quoted title is one line, not the reader's whole title: the full text
  // stays in the element's `title`, and the line is measured in half-widths so
  // a Chinese title and a Latin one end at about the same place.
  const line = shown ? shortNoticeText(shown.text) : ''

  const pause = () => setClock((current) => pauseNotice(current, Date.now()))
  const resume = () => setClock((current) => resumeNotice(current, Date.now()))

  return (
    <Presence
      open={Boolean(shown)}
      kind="rise"
      // Always mounted, opened by data: without `initial` the notice would
      // appear instead of arriving.
      initial
      // Measured on every resize; the CSS 50% is the frame before that.
      style={middleCenter === null ? undefined : { left: middleCenter }}
      className={shown ? `notice is-${shown.kind}` : 'notice'}
      role={shown?.kind === 'error' ? 'alert' : 'status'}
      // The container is pointer-transparent (styles.css); React still sees the
      // enter/leave of a button inside it, which is the only place hovering
      // pauses the countdown.
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocusCapture={pause}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) resume()
      }}
    >
      {shown && (
        <>
          <div className="notice-line">
            <span className="notice-text" title={shown.text}>
              {line}
            </span>
            {shown.action && (
              <button
                type="button"
                className="notice-action"
                onClick={(event) => {
                  event.stopPropagation()
                  runAction(shown.action!)
                }}
              >
                {shown.action.label}
              </button>
            )}
            {shown.detail && (
              <button
                type="button"
                className="notice-more"
                aria-expanded={openDetail}
                onClick={(event) => {
                  event.stopPropagation()
                  setOpenDetail(!openDetail)
                }}
              >
                详情
              </button>
            )}
            <button
              type="button"
              className="notice-close"
              aria-label="关闭"
              data-name="关闭"
              onClick={(event) => {
                event.stopPropagation()
                dismiss()
              }}
            >
              <Icon name="close" />
            </button>
          </div>
          {openDetail && shown.detail && (
            <div className="notice-detail" onClick={(event) => event.stopPropagation()}>
              <pre>{shown.detail}</pre>
              <CopyTextButton text={shown.detail} />
            </div>
          )}
        </>
      )}
    </Presence>
  )
}
