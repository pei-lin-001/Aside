import { ArrowUp02Icon, Attachment01Icon, StopIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { GlassButton, GlassCard } from '@/components/liquid-glass'
import { composer as composerCopy } from '@/content'

/** The plain text button inside the composer. Export it so menus can reuse the exact look. */
export const composerTextButtonClassName = 'composer-text-button'

export const ComposerTextButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(
  function ComposerTextButton({ className = '', type = 'button', ...props }, ref) {
    return <button ref={ref} type={type} className={`${composerTextButtonClassName} ${className}`} {...props} />
  },
)

type ComposerProps = {
  placeholder?: string
  preset?: string
  thinking?: string
  context?: number
  shortcut?: string
  /** Kept for phase 2's preset menu; the trigger is the first text button. */
  onPresetClick?: () => void
  onSend?: () => void
  /** Streaming: the send button becomes a tinted stop button. */
  generating?: boolean
  onStop?: () => void
  /** Replaces the default preset button, e.g. with GlassMenuTrigger asChild around ComposerTextButton. */
  presetSlot?: ReactNode
  /** The inspector's follow-up field: one row, send inside, no preset row. */
  compact?: boolean
}

function ContextRing({ value }: { value: number }) {
  const radius = 7.5
  const circumference = 2 * Math.PI * radius
  return (
    <span className="context-ring">
      <svg width="18" height="18" viewBox="0 0 18 18" role="img" aria-label={`上下文 ${value}%`}>
        <circle cx="9" cy="9" r={radius} fill="none" stroke="var(--control-track)" strokeWidth="2" />
        <circle
          cx="9"
          cy="9"
          r={radius}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={`${(circumference * value) / 100} ${circumference}`}
          transform="rotate(-90 9 9)"
        />
      </svg>
      {value}%
    </span>
  )
}

/** The glass field that floats over the reading surface. */
export function Composer({
  placeholder = composerCopy.placeholder,
  preset = composerCopy.preset,
  thinking = composerCopy.thinking,
  context = composerCopy.context,
  shortcut = composerCopy.shortcut,
  onPresetClick,
  onSend,
  generating = false,
  onStop,
  presetSlot,
  compact = false,
}: ComposerProps) {
  const send = (
    <GlassButton
      material="tinted"
      aria-label={generating ? '停止' : '发送'}
      className="w-10 shrink-0 !px-0 bg-accent text-[var(--on-accent)]"
      icon={<HugeiconsIcon icon={generating ? StopIcon : ArrowUp02Icon} />}
      onClick={generating ? onStop : onSend}
    />
  )

  return (
    <GlassCard
      className={`composer rounded-[var(--radius-composer)]${compact ? ' composer--compact' : ''}`}
      tint={0.74}
      blur={8}
      optics={{ borderAlpha: 0, outlineAlpha: 0, dark: { borderAlpha: 0, outlineAlpha: 0 } }}
    >
      {compact ? (
        <div className="composer-compact-row">
          <textarea
            className="composer-input composer-input--compact"
            rows={1}
            placeholder={placeholder}
            aria-label="输入"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) onSend?.()
            }}
          />
          {send}
        </div>
      ) : (
        <>
          <textarea
            className="composer-input"
            rows={1}
            placeholder={placeholder}
            aria-label="输入"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) onSend?.()
            }}
          />
          <div className="composer-row">
            <div className="composer-plain-group">
              {presetSlot ?? <ComposerTextButton onClick={onPresetClick}>{preset}</ComposerTextButton>}
              <ComposerTextButton>{thinking}</ComposerTextButton>
              <button type="button" className="composer-icon-button" aria-label="添加附件">
                <HugeiconsIcon icon={Attachment01Icon} size={16} />
              </button>
            </div>
            <span className="flex-1" />
            <div className="composer-tail">
              <ContextRing value={context} />
              <span className="shortcut-hint">{shortcut}</span>
              {send}
            </div>
          </div>
        </>
      )}
    </GlassCard>
  )
}

export default Composer
