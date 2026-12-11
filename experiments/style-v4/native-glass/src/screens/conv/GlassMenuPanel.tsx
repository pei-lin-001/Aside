import { MenuContent } from '@ui-sdk/react/menu'
import type { ReactNode } from 'react'
import { GlassCard } from '@/components/liquid-glass'
import { SURFACE_CARD } from '@/components/liquid-glass/glass-popup'

const SURFACE =
  'min-w-44 rounded-3xl p-1.5 text-[15px] text-neutral-900 outline-none data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900'

type MenuPanelProps = {
  side: 'top' | 'bottom'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  anchor?: HTMLElement | { x: number; y: number }
  container?: Element | null
  className?: string
  /** Play the card's own open transition. Off when the screen's motion is a submenu. */
  animate?: boolean
  children: ReactNode
}

/**
 * A menu of glass without GlassPopup's page snapshot. The surface is the kit's GlassCard; the
 * open motion is a transform from the trigger's corner (see .conv-menu-surface in conv.css).
 * GlassPopup's growing surface keeps repainting the page after it has settled, which breaks the
 * still-page budget for a menu that is open in the still.
 */
export function GlassMenuPanel({
  side,
  align = 'start',
  sideOffset = 8,
  anchor,
  container,
  className = '',
  animate = true,
  children,
}: MenuPanelProps) {
  return (
    <MenuContent
      data-glass-skip=""
      side={side}
      align={align}
      sideOffset={sideOffset}
      anchor={anchor}
      container={container}
      render={
        <GlassCard
          {...SURFACE_CARD}
          tint={0.82}
          blur={16}
          className={`${SURFACE} overflow-visible! ${animate ? 'conv-menu-surface transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] data-[ending-style]:[transform:scale(0.97)] data-[ending-style]:opacity-0 data-[starting-style]:[transform:scale(0.94)] data-[starting-style]:opacity-0' : ''} ${className}`}
        />
      }
    >
      <div data-glass-list="" className="flex flex-col">
        {children}
      </div>
    </MenuContent>
  )
}
