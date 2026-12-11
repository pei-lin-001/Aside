import { Moon02Icon, Sun03Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { GlassButtonGroup, GlassButtonGroupItem, GlassTabs } from '@/components/liquid-glass'
import type { ScreenMeta } from '@/content'
import type { Theme } from './types'

type ControlBarProps = {
  screens: ScreenMeta[]
  currentId: string
  onSelectScreen: (id: string) => void
  theme: Theme
  onThemeChange: (theme: Theme) => void
  visible: boolean
}

/** A sample-runner bar: switches the screen and the theme. ⌘\ hides it. */
export function ControlBar({ screens, currentId, onSelectScreen, theme, onThemeChange, visible }: ControlBarProps) {
  // Removed while hidden: a hidden host never draws, so it would never report glass-ready.
  if (!visible) return null

  return (
    <div className="control-bar" data-hidden={visible ? 'false' : 'true'}>
      <GlassTabs<string>
        aria-label="样张屏幕"
        value={currentId}
        onValueChange={onSelectScreen}
        options={screens.map((screen) => ({ value: screen.id, label: screen.title }))}
      />
      <GlassButtonGroup
        aria-label="主题"
        className="bg-white/85 text-neutral-900 dark:bg-white/15 dark:text-white"
      >
        <GlassButtonGroupItem aria-label="浅色" aria-pressed={theme === 'light'} onClick={() => onThemeChange('light')}>
          <HugeiconsIcon icon={Sun03Icon} />
        </GlassButtonGroupItem>
        <GlassButtonGroupItem aria-label="深色" aria-pressed={theme === 'dark'} onClick={() => onThemeChange('dark')}>
          <HugeiconsIcon icon={Moon02Icon} />
        </GlassButtonGroupItem>
      </GlassButtonGroup>
    </div>
  )
}

export default ControlBar
