/**
 * The one busy mark: a ring with a quarter arc. It is drawn on the icon grid
 * (1.6 stroke, round caps) and turns at 0.8s linear, after HeroUI's default
 * spinner. Reduced motion keeps the arc still.
 */
export function Spinner({
  size = 'sm',
  label,
  className
}: {
  size?: 'sm' | 'md'
  /** A state, not decoration: pass one when the mark is the only sign of work. */
  label?: string
  className?: string
}) {
  // r stays clear of the 12-unit box by half the stroke on each side.
  const radius = 4.6
  const circumference = 2 * Math.PI * radius
  return (
    <svg
      className={`spinner spinner-${size}${className ? ` ${className}` : ''}`}
      viewBox="0 0 12 12"
      fill="none"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      focusable="false"
    >
      <circle className="spinner-track" cx="6" cy="6" r={radius} />
      <circle
        className="spinner-arc"
        cx="6"
        cy="6"
        r={radius}
        strokeDasharray={`${circumference / 4} ${circumference}`}
      />
    </svg>
  )
}
