import { Icon } from './icons/Icon'
import type { IconName } from './icons/icons'

/**
 * One icon replacing another in place: the two cross-fade instead of swapping.
 *
 * A button whose glyph changes (copy → check, send → stop) used to have its
 * children replaced, which reads as a jump rather than as one state becoming
 * another. Here both glyphs are in the box and only their opacity changes, so
 * the button's size and its hit area never move.
 *
 * Both glyphs take the same box: the visible one is in flow, the other is laid
 * over it. Under reduced motion the cross-fade is the only thing left, which is
 * exactly the form the plan allows.
 */
export function SwapIcon({
  from,
  to,
  swapped,
  size = 'md',
  className
}: {
  /** The glyph at rest. */
  from: IconName
  /** The glyph while `swapped`. */
  to: IconName
  /** Which of the two is showing. */
  swapped: boolean
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const extra = className ? ` ${className}` : ''
  return (
    <span className={`swap${extra}`}>
      <span className={`swap-glyph${swapped ? ' is-gone' : ''}`}>
        <Icon name={from} size={size} />
      </span>
      <span className={`swap-glyph swap-on${swapped ? '' : ' is-gone'}`} aria-hidden="true">
        <Icon name={to} size={size} />
      </span>
    </span>
  )
}
