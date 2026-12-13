import { useEffect, useLayoutEffect, useRef } from 'react'
import {
  DEFAULT_PROMPTS,
  hasNewerBuiltin,
  settledOverrides,
  PROJECT_INSTRUCTIONS_MAX,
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
  onBlur,
  id,
  maxLength
}: {
  value: string
  label: string
  onChange: (value: string) => void
  onBlur?: (value: string) => void
  id?: string
  maxLength?: number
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
      id={id}
      maxLength={maxLength}
      onChange={(event) => onChange(event.target.value)}
      onBlur={(event) => onBlur?.(event.target.value)}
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
            <div className="set-row prompt-row">
              <h3 className="set-label">{label}</h3>
              <div className="set-control">
                <div className="prompt-field">
                  <div className="slot-head">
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
                    // A box emptied on purpose falls back to the built-in text,
                    // and says so by refilling rather than sitting there blank.
                    onBlur={(value) => {
                      if (!value.trim()) clear(key)
                    }}
                  />
                </div>
              </div>
            </div>
          </section>
        )
      })}
      <ProjectPrompts />
    </>
  )
}

/**
 * One editor per project. The text is saved on every change, the way a global
 * slot is; clearing it removes the field, so the next request carries no project
 * block at all. Its editor is the same box and head as the slots above.
 */
function ProjectPrompts() {
  const projects = useChat((s) => s.projects)
  const target = useChat((s) => s.settingsProject)
  const save = useChat((s) => s.saveProjectInstructions)

  // Deep link from the rail: land on this project's box, scrolled into view.
  // Focus waits one frame: the menu that opened the sheet returns focus to its
  // trigger as it unmounts, and that must not take the caret back from the box.
  useEffect(() => {
    if (!target) return
    const frame = requestAnimationFrame(() => {
      const box = document.getElementById(`project-prompt-${target}`)
      box?.scrollIntoView({ block: 'center' })
      box?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [target])

  if (!projects.length) return null
  return (
    <>
      {projects.map((project) => {
        const text = project.instructions ?? ''
        const set = Boolean(text.trim())
        return (
          <section className="sheet-section prompt-slot" key={project.id}>
            <div className="set-row prompt-row">
              <h3 className="set-label">项目 · {project.name}</h3>
              <div className="set-control">
                <div className="prompt-field">
                  <div className="slot-head">
                    <span className={`slot-tag${set ? ' is-modified' : ''}`}>
                      {set ? '已设置' : '未设置'}
                    </span>
                    <span className="slot-count">约 {fmtExact(estimateTokens(text))} token</span>
                    <button
                      type="button"
                      className="btn btn-quiet"
                      disabled={!set}
                      onClick={() => void save(project.id, '')}
                    >
                      <Icon name="restore" size="sm" />
                      清除
                    </button>
                  </div>
                  <GrowBox
                    id={`project-prompt-${project.id}`}
                    label={`${project.name}的项目指令`}
                    value={text}
                    maxLength={PROJECT_INSTRUCTIONS_MAX}
                    onChange={(value) => void save(project.id, value)}
                  />
                </div>
              </div>
            </div>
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
