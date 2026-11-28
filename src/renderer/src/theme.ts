import { useEffect, useState, useSyncExternalStore } from 'react'
import { resolveTheme, type ResolvedTheme, type ThemePreference } from '../../shared/theme'

const DARK_QUERY = '(prefers-color-scheme: dark)'

/** The theme the page is actually painted in, as stamped on <html>. */
const paintedTheme = (): ResolvedTheme =>
  document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'

/**
 * The theme in force: the reader's choice, with 跟随系统 followed live.
 *
 * App calls this once and writes the result to `<html data-theme>`; every style
 * reads its tokens from there. A widget figure is a separate document and
 * cannot inherit those properties, so it watches the attribute and posts the
 * palette into the frame, instead of taking the theme as a prop: the markdown
 * component tree is memoised per stream, and a prop would remount every block.
 */
export function useTheme(preference: ThemePreference | null): ResolvedTheme {
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(DARK_QUERY).matches)

  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY)
    const follow = () => setSystemDark(query.matches)
    // The OS theme may have changed between the first render and this effect;
    // `change` only reports later changes.
    follow()
    query.addEventListener('change', follow)
    return () => query.removeEventListener('change', follow)
  }, [])

  const theme = preference === null ? paintedTheme() : resolveTheme(preference, systemDark)
  useEffect(() => {
    // Until the settings arrive, the stamp index.html got from main (which read
    // the same preference) is the truth; writing a guess here would flash the
    // other theme for a frame.
    if (preference !== null) document.documentElement.dataset.theme = theme
  }, [preference, theme])
  return theme
}

const themeListeners = new Set<() => void>()
let watching = false

function watchThemeAttribute() {
  if (watching) return
  watching = true
  new MutationObserver(() => {
    for (const listener of themeListeners) listener()
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
}

function subscribePaintedTheme(listener: () => void) {
  watchThemeAttribute()
  themeListeners.add(listener)
  return () => {
    themeListeners.delete(listener)
  }
}

/** Re-renders when `<html data-theme>` changes; for documents outside the page. */
export function usePaintedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribePaintedTheme, paintedTheme, () => 'light')
}
