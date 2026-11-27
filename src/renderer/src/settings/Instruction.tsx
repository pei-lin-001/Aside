import { DEFAULT_PROMPTS, type PromptOverrides } from '../../../shared/prompts'
import { useChat } from '../store'

/**
 * The three slots a reader may rewrite. What is shown in a box is what the
 * model is actually told right now — not a placeholder — so the page needs no
 * explanation of the difference between "empty" and "default".
 */
const SLOTS = [
  {
    key: 'main',
    label: '主对话',
    hint: '正文这一列怎么讲：先给直觉，再给定义。'
  },
  {
    key: 'branch',
    label: '分支',
    hint: '边注怎么接话：已经从主对话接上了上下文，不从头讲。'
  },
  {
    key: 'figure',
    label: '图示',
    hint: '什么时候画、怎么放、哪些写法和颜色不许用。'
  }
] as const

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
      <p className="sheet-note">改动从下一次提问开始生效；空白处填回内置版本。</p>
      {SLOTS.map(({ key, label, hint }) => {
        // "Empty string" and "no override" must look different: one is a box the
        // reader just cleared, the other is the built-in text they have not seen.
        const overridden = prompt[key] !== undefined
        return (
          <section className="sheet-section" key={key}>
            <h3>
              {label}
              {overridden && (
                <button className="btn btn-quiet prompt-reset" onClick={() => clear(key)}>
                  恢复默认
                </button>
              )}
            </h3>
            <div className="group">
              <p className="prompt-hint">{hint}</p>
              <textarea
                className="prompt-box"
                aria-label={`${label}的提示词`}
                spellCheck={false}
                value={overridden ? prompt[key] : DEFAULT_PROMPTS[key]}
                onChange={(event) => write(key, event.target.value)}
                // A box emptied on purpose falls back to the built-in text, and
                // says so by refilling rather than sitting there blank.
                onBlur={(event) => {
                  if (!event.target.value.trim()) clear(key)
                }}
              />
            </div>
          </section>
        )
      })}
    </>
  )
}
