import type { Preferences, ReadingFont } from './types'

/** The reading fonts in the order 阅读 lists them; labels are set in the face they name. */
export const READING_FONTS: readonly { value: ReadingFont; label: string }[] = [
  { value: 'system', label: '系统字体' },
  { value: 'wenkai', label: '霞鹜文楷' },
  { value: 'serif', label: '思源宋体' },
  { value: 'sans', label: '思源黑体' }
]

/**
 * Each platform's own face (PingFang on macOS, Microsoft YaHei on Windows, Noto
 * Sans CJK on Linux): nothing to download, and it reads like the rest of the OS.
 */
export const DEFAULT_READING_FONT: ReadingFont = 'system'

/** Every reading preference with the built-in default filled in. */
export interface Reading {
  fontScale: number
  leading: number
  col: number
  font: ReadingFont
}

export const isReadingFont = (value: unknown): value is ReadingFont =>
  READING_FONTS.some((font) => font.value === value)

/** A range check, not a menu: a hand-edited file must not set prose to 2px. */
const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback

/**
 * Profiles saved before the reading font existed simply lack the field, so it is
 * defaulted here instead of being migrated: absent means the system face.
 */
export function normalizeReading(raw: Preferences['reading'] | undefined): Reading {
  return {
    fontScale: clamp(raw?.fontScale, 0.85, 1.25, 1),
    leading: clamp(raw?.leading, 1.5, 2.1, 1.78),
    col: clamp(raw?.col, 560, 880, 700),
    font: isReadingFont(raw?.font) ? raw.font : DEFAULT_READING_FONT
  }
}
