import { useRef, useState } from 'react'
import { SendIcon, StopIcon } from './Icons'
import { Select } from './Select'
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
    // Keep the draft when the send was refused (no preset, deleted provider).
    void send(threadId, text).then((sent) => {
      if (!sent) return
      setText('')
      if (area.current) area.current.style.height = 'auto'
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
                  label: `${item.name} · ${item.model}`
                }))}
                onChange={(id) => setPreset(threadId, id)}
              />
              <ThinkSelect
                variant="quiet"
                label="思考"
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
          {!text.trim() && !streaming && (
            <span className="composer-hint">Enter 发送 · Shift+Enter 换行</span>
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
    </div>
  )
}
