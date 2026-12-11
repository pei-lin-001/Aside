import type { ReactNode } from 'react'

type PlateProps = {
  /** `main` is the solid reading surface; `side` is the more transparent column. */
  weight: 'main' | 'side'
  className?: string
  children: ReactNode
}

/** A plain plate that lies on the substrate. Never glass, never a backdrop filter. */
export function Plate({ weight, className = '', children }: PlateProps) {
  return <div className={`plate plate--${weight} ${className}`}>{children}</div>
}

export default Plate
