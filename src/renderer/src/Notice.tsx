import { useEffect, useRef, useState } from 'react'
import { Icon } from './icons/Icon'
import { CopyTextButton } from './ErrorNote'
import {
  EMPTY_NOTICE_CLOCK,
  clearNoticeClock,
  pauseNotice,
  resumeNotice,
  showNotice,
  type NoticeClock
} from '../../shared/notice'
import { Presence } from './Presence'
import { useChat } from './store'

/**
 * One line about something that just happened. The store owns the notice; this
 * component owns only its lifetime: a state leaves after a couple of seconds,
 * an error stays long enough to read, and hovering or tabbing into it pauses
 * the countdown. Clicking anywhere but a control, Esc or × closes it.
 */
export function NoticeBar() {
  const notice = useChat((s) => s.notice)
  const dismiss = useChat((s) => s.dismissNotice)
  const runAction = useChat((s) => s.runNoticeAction)
  const [clock, setClock] = useState<NoticeClock>(EMPTY_NOTICE_CLOCK)
  const [openDetail, setOpenDetail] = useState(false)
  const shownId = useRef(0)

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

  const pause = () => setClock((current) => pauseNotice(current, Date.now()))
  const resume = () => setClock((current) => resumeNotice(current, Date.now()))

  return (
    <Presence
      open={Boolean(shown)}
      kind="rise"
      // Always mounted, opened by data: without `initial` the notice would
      // appear instead of arriving.
      initial
      className={shown ? `notice is-${shown.kind}` : 'notice'}
      role={shown?.kind === 'error' ? 'alert' : 'status'}
      onClick={dismiss}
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
            <span className="notice-text">{shown.text}</span>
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
