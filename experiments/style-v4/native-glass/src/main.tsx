import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import type { ScreenMeta } from './content'
import type { MotionHandlers, ScreenModule, ScreenProps, Theme } from './shell/types'
import './styles.css'

const modules = import.meta.glob<ScreenModule>('./screens/*.tsx', { eager: true })

type Registry = {
  meta: ScreenMeta
  Component: ComponentType<ScreenProps>
  file: string
}

// Sort by file name, so 01, 02 … 10 stay in order (ids need not be zero-padded).
const registry: Registry[] = Object.entries(modules)
  .map(([file, module]) => ({ meta: module.meta, Component: module.default, file }))
  .sort((a, b) => a.file.localeCompare(b.file))

const screenMeta: ScreenMeta[] = registry.map(({ meta }) => meta)

const params = new URLSearchParams(window.location.search)

function readScreen(): string {
  const requested = params.get('screen') ?? '2'
  const normalized = /^\d+$/.test(requested) ? String(Number(requested)) : requested
  const found = registry.find(
    ({ meta }) => meta.id === requested || meta.id === normalized || meta.name === requested,
  )
  return found?.meta.id ?? registry[0].meta.id
}

function readTheme(): Theme {
  const requested = params.get('theme')
  if (requested === 'dark' || requested === 'light') return requested
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function writeParam(key: string, value: string) {
  const next = new URLSearchParams(window.location.search)
  next.set(key, value)
  window.history.replaceState(null, '', `${window.location.pathname}?${next.toString()}${window.location.hash}`)
}

function App() {
  const native = params.get('base') === 'native'
  const reducedMotion =
    params.get('rm') === '1' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const page = params.get('page')
  const [theme, setTheme] = useState<Theme>(readTheme)
  const [screenId, setScreenId] = useState<string>(readScreen)
  const [barVisible, setBarVisible] = useState(params.get('bar') !== '0')

  const motionRef = useRef<MotionHandlers>({})
  const registerMotion = useCallback((handlers: MotionHandlers) => {
    motionRef.current = handlers
  }, [])

  const selectScreen = useCallback((id: string) => {
    setScreenId(id)
    writeParam('screen', id)
  }, [])

  const changeTheme = useCallback((next: Theme) => {
    setTheme(next)
    writeParam('theme', next)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.motion = reducedMotion ? 'reduced' : 'full'
  }, [theme, reducedMotion])

  useEffect(() => {
    window.__screens = screenMeta
    window.__motion = {
      openInspector: () => motionRef.current.openInspector?.(),
      closeInspector: () => motionRef.current.closeInspector?.(),
      slideTab: () => motionRef.current.slideTab?.(),
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === '\\' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setBarVisible((visible) => !visible)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const entry = useMemo(
    () => registry.find(({ meta }) => meta.id === screenId) ?? registry[0],
    [screenId],
  )

  const Screen = entry.Component

  return (
    <Screen
      key={entry.meta.id}
      native={native}
      theme={theme}
      page={page}
      reducedMotion={reducedMotion}
      barVisible={barVisible}
      screens={screenMeta}
      onSelectScreen={selectScreen}
      onThemeChange={changeTheme}
      registerMotion={registerMotion}
    />
  )
}

createRoot(document.getElementById('root')!).render(<App />)
