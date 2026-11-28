import { useRef, useState } from 'react'
import { SendIcon, StopIcon, ThinkIcon } from './Icons'
import { Select } from './Select'
import { StatsLine } from './StatsLine'
import { ThinkSelect } from './ThinkSelect'
import { resolvePreset, resolveThinking, useChat } from './store'

interface Props {
  threadId: string
  voice: 'page' | 'margin'
  placeholder: string
}

export function Composer({ threadId, voice, placeholder }: Props) {
  const [text, setText] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const send = useChat((s) => s.send)
  const stop = useChat((s) => s.stop)
  const streaming = useChat((s) => s.stream !== null)
  const session = useChat((s) => s.session)
  const settings = useChat((s) => s.settings)
  const setPreset = useChat((s) => s.setPreset)
  const setThinking = useChat((s) => s.setThinking)
  const openSettings = useChat((s) => s.setSettingsOpen)

  const preset = session && settings ? resolvePreset(session, settings, threadId) : undefined
  const thinking = session && settings ? resolveThinking(session, settings, threadId) : ''

  const grow = () => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }

  const submit = () => {
    if (streaming || !text.trim()) return
    // The draft is cleared now, not when the answer finishes: `send` resolves
    // only at the end of the stream, and clearing then would wipe whatever the
    // reader typed while watching it arrive.
    const draft = text
    setText('')
    if (area.current) area.current.style.height = 'auto'
    void send(threadId, draft).then((sent) => {
      // Refused (no preset, deleted provider): put it back, unless newer words
      // have already taken its place.
      if (!sent) setText((current) => current || draft)
    })
  }

  return (
    <div className={`composer composer-${voice}`}>
      <div className="composer-box">
        <textarea
          ref={area}
          className="composer-input"
          rows={1}
          value={text}
          placeholder={placeholder}
          onChange={(event) => {
            setText(event.target.value)
            grow()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              submit()
            }
          }}
        />
        <div className="composer-foot">
          {settings && settings.presets.length > 0 ? (
            <div className="composer-picks">
              <Select
                variant="quiet"
                ariaLabel="这次回答使用哪个模型"
                value={preset?.id ?? ''}
                options={settings.presets.map((item) => ({
                  value: item.id,
                  // The trigger stays one word wide; the model is told apart in
                  // the open menu, where there is room for it.
                  label: item.name || item.model,
                  ...(item.model ? { hint: item.model } : {})
                }))}
                onChange={(id) => setPreset(threadId, id)}
              />
              <ThinkSelect
                variant="quiet"
                icon={<ThinkIcon />}
                ariaLabel="思考强度"
                hideWhenUnavailable
                providerId={preset?.providerId ?? ''}
                model={preset?.model ?? ''}
                value={thinking}
                onChange={(level) => setThinking(threadId, level)}
              />
            </div>
          ) : (
            <button type="button" className="ghost" onClick={() => openSettings(true)}>
              配置模型
            </button>
          )}
          {streaming ? (
            <button
              type="button"
              className="send send-stop"
              onClick={stop}
              title="停止生成"
              aria-label="停止生成"
            >
              <StopIcon />
            </button>
          ) : (
            <button
              type="button"
              className="send"
              onClick={submit}
              disabled={!text.trim()}
              title="发送"
              aria-label="发送"
            >
              <SendIcon />
            </button>
          )}
        </div>
      </div>
      <StatsLine threadId={threadId} />
    </div>
  )
}
