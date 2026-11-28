import { ICONS, type IconName } from './icons'

interface Props {
  name: IconName
  size?: 'sm' | 'md' | 'lg'
  /** Give a name only when the icon is the whole control; otherwise it is decoration. */
  label?: string
  className?: string
}

/**
 * One icon from the set. The SVG owns the shared pen (24 grid, 1.6 stroke,
 * round caps and joins); the markup only supplies shapes. `currentColor`
 * everywhere means colour is decided by the button that holds it, and the
 * three sizes are CSS tokens so a component never writes a pixel value.
 */
export function Icon({ name, size = 'md', label, className }: Props) {
  const classes = `icon icon-${size}${className ? ` ${className}` : ''}`
  return (
    <svg
      className={classes}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  )
}
