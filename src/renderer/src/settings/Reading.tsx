import { useEffect } from 'react'
import { Icon } from '../icons/Icon'
import { MarkdownView } from '../Markdown'
import { Select } from '../Select'
import { READING_FONTS, normalizeReading } from '../../../shared/reading'
import { THEME_PREFERENCES, normalizeTheme } from '../../../shared/theme'
import type { ReadingFont } from '../../../shared/types'
import { useChat } from '../store'
import { loadWenkai } from '../webfonts'

/** A specimen, not a promise: the same prose pipeline the answers go through. */
const SPECIMEN = [
  '梯度下降每次只沿着最陡的方向走一小步：$\\theta \\leftarrow \\theta - \\eta \\nabla L(\\theta)$，其中 $\\eta$ 是步长。',
  '',
  '步长太大，会跨过谷底来回震荡；太小，又要在原地挪很久。实际用的是 `1e-3` 这种量级，再配合学习率衰减。'
].join('\n')

/**
 * Three numbers that shape how the page reads. They are multipliers on the
 * designed values rather than new ones: the branch panel keeps its own slightly
 * smaller setting by scaling the same variable.
 */
const SIZES = [
  { value: 0.94, label: '小' },
  { value: 1, label: '标准' },
  { value: 1.08, label: '大' },
  { value: 1.16, label: '更大' }
]
const LEADINGS = [
  { value: 1.68, label: '紧' },
  { value: 1.78, label: '标准' },
  { value: 1.9, label: '松' }
]
const THEME_ICONS = { system: 'monitor', light: 'sun', dark: 'moon' } as const

const COLUMNS = [
  { value: 620, label: '窄 620' },
  { value: 700, label: '标准 700' },
  { value: 780, label: '宽 780' },
  { value: 860, label: '更宽 860' }
]

/** Nearest step, so a hand-edited profile still shows a selected row. */
const nearest = (steps: { value: number }[], value: number) =>
  steps.reduce((best, step) =>
    Math.abs(step.value - value) < Math.abs(best.value - value) ? step : best
  ).value

export function ReadingPage() {
  const settings = useChat((s) => s.settings)
  const update = useChat((s) => s.updateSettings)
  // The 霞鹜文楷 choice is set in its own face.
  useEffect(loadWenkai, [])
  if (!settings) return null
  const reading = normalizeReading(settings.preferences?.reading)
  const theme = normalizeTheme(settings.preferences?.theme)
  const size = nearest(SIZES, reading.fontScale)
  const leading = nearest(LEADINGS, reading.leading)
  const col = nearest(COLUMNS, reading.col)

  const write = (patch: { fontScale?: number; leading?: number; col?: number; font?: ReadingFont }) =>
    update({ preferences: { ...settings.preferences, reading: { ...reading, ...patch } } })

  return (
    <>
      <section className="sheet-section">
        <h3>正文</h3>
        <div className="set-rows">
          <div className="set-row">
            <div className="set-label">外观</div>
            <div className="set-control">
              <div className="seg-picks" role="group" aria-label="外观">
                {THEME_PREFERENCES.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={theme === option.value}
                    data-on={theme === option.value}
                    className="seg-pick"
                    onClick={() =>
                      update({ preferences: { ...settings.preferences, theme: option.value } })
                    }
                  >
                    <Icon name={THEME_ICONS[option.value]} size="sm" />
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">字体</div>
            <div className="set-control">
              {/* Each label is set in the face it names: the choice is the sample. */}
              <div className="seg-picks">
                {READING_FONTS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={reading.font === option.value}
                    data-font={option.value}
                    data-on={reading.font === option.value}
                    className="seg-pick"
                    onClick={() => write({ font: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">字号</div>
            <div className="set-control">
              <Select
                ariaLabel="正文字号"
                value={String(size)}
                options={SIZES.map((step) => ({ value: String(step.value), label: step.label }))}
                onChange={(value) => write({ fontScale: Number(value) })}
              />
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">行距</div>
            <div className="set-control">
              <Select
                ariaLabel="正文行距"
                value={String(leading)}
                options={LEADINGS.map((step) => ({ value: String(step.value), label: step.label }))}
                onChange={(value) => write({ leading: Number(value) })}
              />
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">栏宽</div>
            <div className="set-control">
              <Select
                ariaLabel="正文栏宽"
                value={String(col)}
                options={COLUMNS.map((step) => ({ value: String(step.value), label: step.label }))}
                onChange={(value) => write({ col: Number(value) })}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="sheet-section">
        <h3>预览</h3>
        <div className="reading-specimen">
          <MarkdownView content={SPECIMEN} scope="specimen" />
        </div>
      </section>
    </>
  )
}
