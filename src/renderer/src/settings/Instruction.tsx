import { useLayoutEffect, useRef } from 'react'
import { DEFAULT_PROMPTS, type PromptOverrides } from '../../../shared/prompts'
import { Icon } from '../icons/Icon'
import { estimateTokens } from '../session'
import { useChat } from '../store'
import { fmtExact } from './charts/scale'

/**
 * The three slots a reader may rewrite. What is shown in a box is what the
 * model is actually told right now — not a placeholder — so the page needs no
 * explanation of the difference between "empty" and "default".
 */
const SLOTS = [
  { key: 'main', label: '主对话' },
  { key: 'branch', label: '分支' },
  { key: 'figure', label: '图示' }
] as const

/** A box that is exactly as tall as its text, up to the CSS max-height, then scrolls. */
function GrowBox({
  value,
  label,
  onChange,
  onBlur
}: {
  value: string
  label: string
  onChange: (value: string) => void
  onBlur: (value: string) => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    // Reset first, or a box that was tall once can never get shorter again.
    box.style.height = 'auto'
    box.style.height = `${box.scrollHeight}px`
  }, [value])
  return (
    <textarea
      ref={ref}
      className="prompt-box"
      aria-label={label}
      spellCheck={false}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={(event) => onBlur(event.target.value)}
    />
  )
}

export function InstructionPage() {
  const settings = useChat((s) => s.settings)
  const update = useChat((s) => s.updateSettings)
  if (!settings) return null
  const prompt = settings.preferences?.prompt ?? {}

  const write = (key: keyof PromptOverrides, value: string) =>
    update({
      preferences: { ...settings.preferences, prompt: { ...prompt, [key]: value } }
    })

  /** Drops the slot entirely, so the built-in text comes back. */
  const clear = (key: keyof PromptOverrides) => {
    const next = { ...prompt }
    delete next[key]
    update({ preferences: { ...settings.preferences, prompt: next } })
  }

  return (
    <>
      {SLOTS.map(({ key, label }) => {
        // "Empty string" and "no override" must look different: one is a box the
        // reader just cleared, the other is the built-in text they have not seen.
        const stored = prompt[key]
        const text = stored ?? DEFAULT_PROMPTS[key]
        const modified = stored !== undefined && stored !== DEFAULT_PROMPTS[key]
        return (
          <section className="sheet-section prompt-slot" key={key}>
            <div className="slot-head">
              <h3>{label}</h3>
              <span className={`slot-tag${modified ? ' is-modified' : ''}`}>
                {modified ? '已修改' : '内置'}
              </span>
              <span className="slot-count">约 {fmtExact(estimateTokens(text))} token</span>
              <button
                type="button"
                className="btn btn-quiet"
                disabled={stored === undefined}
                onClick={() => clear(key)}
              >
                <Icon name="restore" size="sm" />
                恢复内置
              </button>
            </div>
            <GrowBox
              label={`${label}的提示词`}
              value={text}
              onChange={(value) => write(key, value)}
              // A box emptied on purpose falls back to the built-in text, and
              // says so by refilling rather than sitting there blank.
              onBlur={(value) => {
                if (!value.trim()) clear(key)
              }}
            />
          </section>
        )
      })}
    </>
  )
}
