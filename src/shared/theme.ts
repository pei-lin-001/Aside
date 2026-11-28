/**
 * The reader's choice of appearance, and the one place the launch colours are
 * written down outside styles.css.
 *
 * The palette itself lives in `styles.css` (`:root` and `:root[data-theme='dark']`);
 * the main process cannot read a stylesheet, so it repeats only the two --paper
 * values it needs to paint the window before the renderer has loaded. The
 * contrast test asserts those two agree with the stylesheet.
 */

export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

/** The three choices, in the order 阅读 lists them. */
export const THEME_PREFERENCES: readonly { value: ThemePreference; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' }
]

export const DEFAULT_THEME: ThemePreference = 'system'

export const isThemePreference = (value: unknown): value is ThemePreference =>
  value === 'system' || value === 'light' || value === 'dark'

/**
 * A profile written before the appearance setting existed lacks the field, so
 * it reads as 跟随系统 rather than needing a migration.
 */
export const normalizeTheme = (value: unknown): ThemePreference =>
  isThemePreference(value) ? value : DEFAULT_THEME

/** What is actually painted: the preference, with 跟随系统 resolved against the OS. */
export const resolveTheme = (preference: ThemePreference, systemDark: boolean): ResolvedTheme =>
  preference === 'system' ? (systemDark ? 'dark' : 'light') : preference

/** Mirrors --paper in both theme blocks; also used as the window's backgroundColor. */
export const LAUNCH_BACKGROUND: Record<ResolvedTheme, string> = {
  light: '#f3f0e8',
  dark: '#1d1c19'
}
