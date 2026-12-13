import type { CSSProperties } from 'react'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/icons'

interface Option<T extends string> {
  value: T
  label: string
  icon?: IconName
  /** Set the sample in its own face (the reading font picker). */
  font?: string
}

/**
 * One choice out of a few, with the selected plate sliding between them.
 *
 * Every option takes the same width, so the plate is one fixed fraction of the
 * track and moving it is a single `translateX`. No width is animated and no
 * scale is used: a stretching plate would stretch the glyphs sitting on it.
 * A click during the slide retargets the same transition, so it continues from
 * where the plate is rather than jumping back to the previous option.
 *
 * The shape follows ibelick/motion-primitives' animated-background (MIT), but
 * this is a CSS implementation: its layoutId animates a shared box, and here
 * the equal-width track lets one translateX do the same without any layout
 * projection, which would animate width by scale.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel
}: {
  options: readonly Option<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel: string
}) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  )
  const style = {
    '--seg-count': options.length,
    '--seg-index': index
  } as CSSProperties

  return (
    <div className="seg-picks" role="group" aria-label={ariaLabel} style={style}>
      <span className="seg-thumb" aria-hidden="true" />
      {options.map((option, optionIndex) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={index === optionIndex}
          data-on={index === optionIndex}
          className="seg-pick"
          data-font={option.font}
          data-value={option.value}
          onClick={() => onChange(option.value)}
        >
          {option.icon && <Icon name={option.icon} size="sm" />}
          {option.label}
        </button>
      ))}
    </div>
  )
}
