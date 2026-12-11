import { Menu, MenuTrigger } from '@ui-sdk/react/menu'
import type { ReactNode } from 'react'
import { ComposerTextButton } from '@/shell/Composer'
import { GlassMenuPanel } from './GlassMenuPanel'

type PresetMenuProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  label: string
  /** Bumped to replay the open motion from the trigger's corner. */
  playKey: number
  children: ReactNode
}

/** The composer's preset menu: a GlassCard surface growing out of the plain text button. */
export function PresetMenu({ open, onOpenChange, label, playKey, children }: PresetMenuProps) {
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <MenuTrigger render={<ComposerTextButton>{label}</ComposerTextButton>} />
      <GlassMenuPanel
        key={playKey}
        side="top"
        align="start"
        container={document.body}
        className="conv-menu-from-top"
      >
        {children}
      </GlassMenuPanel>
    </Menu>
  )
}
