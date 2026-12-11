import { ArrowUp02Icon, Attachment01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassCard,
} from '@/components/liquid-glass'
import { composer as composerCopy } from '@/content'

type ComposerProps = {
  placeholder?: string
  preset?: string
  thinking?: string
  context?: number
  shortcut?: string
  /** Kept for phase 2's preset menu; the trigger is the group's first item. */
  onPresetClick?: () => void
  onSend?: () => void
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
}: ComposerProps) {
  return (
    <GlassCard className="composer rounded-[var(--radius-composer)]" tint={0.74} blur={8}>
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
        <GlassButtonGroup
          aria-label="输入设置"
          className="bg-white/85 text-neutral-900 dark:bg-white/15 dark:text-white"
        >
          <GlassButtonGroupItem onClick={onPresetClick}>{preset}</GlassButtonGroupItem>
          <GlassButtonGroupSeparator />
          <GlassButtonGroupItem>{thinking}</GlassButtonGroupItem>
          <GlassButtonGroupSeparator />
          <GlassButtonGroupItem aria-label="添加附件">
            <HugeiconsIcon icon={Attachment01Icon} />
          </GlassButtonGroupItem>
        </GlassButtonGroup>
        <ContextRing value={context} />
        <span className="flex-1" />
        <span className="shortcut-hint">{shortcut}</span>
        <GlassButton
          material="tinted"
          aria-label="发送"
          className="w-10 !px-0 bg-accent text-[var(--on-accent)]"
          icon={<HugeiconsIcon icon={ArrowUp02Icon} />}
          onClick={onSend}
        />
      </div>
    </GlassCard>
  )
}

export default Composer
