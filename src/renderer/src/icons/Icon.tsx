import { ICONS, type IconName } from './icons'

/** The three rendered sizes, in CSS pixels. Tokens arrive in styles.css later. */
const PX = { sm: 14, md: 16, lg: 20 } as const

interface Props {
  name: IconName
  size?: keyof typeof PX
  /** Give a name only when the icon is the whole control; otherwise it is decoration. */
  label?: string
  className?: string
}

/**
 * One icon from the set. The SVG owns the shared pen (24 grid, 1.6 stroke,
 * round caps and joins); the markup only supplies shapes. `currentColor`
 * everywhere means colour is decided by the button that holds it.
 */
export function Icon({ name, size = 'md', label, className }: Props) {
  const px = PX[size]
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      width={px}
      height={px}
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
