/**
 * How much of the composer's foot the three pickers can show.
 *
 * The foot narrows with the column, not with the window: the branch pane is
 * 330px wide whatever the window does, and a file open beside a conversation
 * takes room the window does not know about. So the mode is decided from widths
 * measured in the page (see `Composer`), never from a breakpoint.
 *
 * `full`        all three words as they are
 * `permission`  the permission chip is an icon; its name lives in the tooltip
 * `icons`       the thinking level is an icon too
 * `preset`      both icons, and the preset's own name finally gives way
 */
export type PicksFit = 'full' | 'permission' | 'icons' | 'preset'

const ORDER: readonly PicksFit[] = ['full', 'permission', 'icons', 'preset']

export interface PicksFitInput {
  /** The room the row has, in px. */
  available: number
  /** The row's own width in each mode, measured by rendering it. */
  full: number
  permission: number
  icons: number
  /** The mode on screen now; it is kept unless something better clearly fits. */
  current?: PicksFit
  /**
   * How much room going up a step must leave, so a row sitting exactly on the
   * edge does not flip between two modes on every frame of a drag.
   */
  slack?: number
}

/**
 * The least degraded mode that fits. `preset` is the last one: the preset's name
 * may then be ellipsised, which is the only place a name is cut.
 */
export function choosePicks(input: PicksFitInput): PicksFit {
  const { available, full, permission, icons, current = 'full', slack = 8 } = input
  const width: Record<PicksFit, number> = { full, permission, icons, preset: icons }
  const fits = (mode: PicksFit) => width[mode] <= available

  if (current !== 'full' && fits(current)) {
    const better = ORDER[ORDER.indexOf(current) - 1]
    // A step up has to leave slack; a row that is merely not overflowing stays
    // where it is.
    if (better && !(width[better] <= available - slack)) return current
  }
  for (const mode of ORDER) if (fits(mode)) return mode
  return 'preset'
}
