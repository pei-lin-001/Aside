import { useLayoutEffect, useRef } from 'react'
import {
  DEFAULT_PROMPTS,
  hasNewerBuiltin,
  settledOverrides,
  type PromptOverrides
} from '../../../shared/prompts'
import { Icon } from '../icons/Icon'
import { estimateTokens } from '../session'
import { useChat } from '../store'
import { fmtExact } from './charts/scale'

/**
 * The three slots a reader may rewrite, in the order the system prompt sends
 * them: the task, then the two notes. What is shown in a box is what the model
 * is actually told right now — not a placeholder — so the page needs no
 * explanation of the difference between "empty" and "default". The style layer
 * used to be a fourth box; it is one built-in now, so it has no row here.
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
  const basis = settings.preferences?.promptBasis

  /**
   * Every write stores today's built-in stamp beside the override, so editing a
   * slot settles it: the page keeps asking for a migration only until the reader
   * writes. An emptied box drops its override, which is what "restore" does.
   */
  const store = (overrides: PromptOverrides) =>
    update({
      preferences: {
        ...settings.preferences,
        ...settledOverrides(overrides, prompt, basis)
      }
    })

  const write = (key: keyof PromptOverrides, value: string) =>
    store(value.trim() ? { ...prompt, [key]: value } : without(prompt, key))

  const clear = (key: keyof PromptOverrides) => store(without(prompt, key))

  return (
    <>
      {SLOTS.map(({ key, label }) => {
        // "Empty string" and "no override" must look different: one is a box the
        // reader just cleared, the other is the built-in text they have not seen.
        const stored = prompt[key]
        const text = stored ?? DEFAULT_PROMPTS[key]
        const modified = stored !== undefined && stored !== DEFAULT_PROMPTS[key]
        // The built-in may have been rewritten after this override was saved.
        // The recorded stamp is the only way to know; the page says so and the
        // reader decides — an override is never rewritten here.
        const newer = hasNewerBuiltin(key, prompt, basis)
        return (
          <section className="sheet-section prompt-slot" key={key}>
            <div className="slot-head">
              <h3>{label}</h3>
              <span className={`slot-tag${modified ? ' is-modified' : ''}`}>
                {newer ? '有新的内置版本' : modified ? '已修改' : '内置'}
              </span>
              <span className="slot-count">约 {fmtExact(estimateTokens(text))} token</span>
              <button
                type="button"
                className="btn btn-quiet"
                disabled={stored === undefined}
                onClick={() => clear(key)}
              >
                <Icon name="restore" size="sm" />
                {newer ? '改用内置' : '恢复内置'}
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

/** The overrides minus one slot, so the key is gone rather than empty. */
function without(prompt: PromptOverrides, key: keyof PromptOverrides): PromptOverrides {
  const next: PromptOverrides = { ...prompt }
  delete next[key]
  return next
}
