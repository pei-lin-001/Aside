import type { ScreenMeta } from '@/content'

export type Theme = 'light' | 'dark'

export type MotionHandlers = {
  openInspector?: () => void
  closeInspector?: () => void
  slideTab?: () => void
}

export type ScreenProps = {
  native: boolean
  theme: Theme
  page: string | null
  reducedMotion: boolean
  barVisible: boolean
  screens: ScreenMeta[]
  onSelectScreen: (id: string) => void
  onThemeChange: (theme: Theme) => void
  registerMotion: (handlers: MotionHandlers) => void
}

export type ScreenModule = {
  default: React.ComponentType<ScreenProps>
  meta: ScreenMeta
}

declare global {
  interface Window {
    __screens?: ScreenMeta[]
    __motion?: {
      openInspector: () => void
      closeInspector: () => void
      slideTab: () => void
    }
  }
}
