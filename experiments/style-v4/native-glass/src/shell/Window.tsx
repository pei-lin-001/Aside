import type { ReactNode } from 'react'

type WindowProps = {
  /** The Electron runner supplies the wallpaper and blur behind a transparent page. */
  native: boolean
  children: ReactNode
}

export function Window({ native, children }: WindowProps) {
  return (
    <div className="stage" data-base={native ? 'native' : 'web'}>
      <div className="window-frame">{children}</div>
    </div>
  )
}

export default Window
