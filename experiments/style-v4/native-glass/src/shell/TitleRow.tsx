import { Add01Icon, SidebarRightIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import type { ReactNode } from 'react'
import { GlassButtonGroup, GlassButtonGroupItem, GlassTabs } from '@/components/liquid-glass'

export type InspectorTab = 'branches' | 'notes'

type TitleRowProps = {
  title: string
  /** The secondary line after the title. `meta` stays as the old name for it. */
  subtitle?: string
  meta?: string
  /** `none` leaves the right side to `trailing`. Default: new, inspector, tabs. */
  controls?: 'conversation' | 'none'
  /** Screen-specific content on the right, after the default controls if they are on. */
  trailing?: ReactNode
  /** The native runner lets the system draw its own traffic lights. */
  native: boolean
  tab: InspectorTab
  onTabChange: (tab: InspectorTab) => void
  inspectorOpen: boolean
  onToggleInspector: () => void
  onNewConversation: () => void
}

export function TitleRow({
  title,
  subtitle,
  meta,
  controls = 'conversation',
  trailing,
  native,
  tab,
  onTabChange,
  inspectorOpen,
  onToggleInspector,
  onNewConversation,
}: TitleRowProps) {
  return (
    <header className="title-row">
      {!native && (
        <div className="traffic-lights" aria-hidden>
          <span className="traffic-light" style={{ background: 'var(--traffic-close)' }} />
          <span className="traffic-light" style={{ background: 'var(--traffic-minimize)' }} />
          <span className="traffic-light" style={{ background: 'var(--traffic-zoom)' }} />
        </div>
      )}
      <span className="title-name">{title}</span>
      {(subtitle ?? meta) && <span className="title-meta">{subtitle ?? meta}</span>}
      <div className="flex-1" />
      {controls !== 'none' && (
        <>
          <GlassButtonGroup aria-label="对话操作" material="clear" className="title-actions">
            <GlassButtonGroupItem aria-label="新建对话" onClick={onNewConversation}>
              <HugeiconsIcon icon={Add01Icon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label="检视盘" aria-pressed={inspectorOpen} onClick={onToggleInspector}>
              <HugeiconsIcon icon={SidebarRightIcon} />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
          <GlassTabs<InspectorTab>
            aria-label="检视盘"
            value={tab}
            onValueChange={onTabChange}
            options={[
              { value: 'branches', label: '分支' },
              { value: 'notes', label: '笔记' },
            ]}
          />
        </>
      )}
      {trailing}
    </header>
  )
}

export default TitleRow
