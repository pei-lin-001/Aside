import { useEffect, useState } from 'react'
import { RAIL_PX, railFits, railShownFor } from './writing/pageLayout'
import { useChat } from './store'

/**
 * Whether the rail is on screen, which is not the same question as whether the
 * reader unfolded it.
 *
 * A manuscript or a file page comes first in a narrow window: the shell is one
 * row (rail, middle column, right column), and at 900px the rail plus the paper
 * plus a column does not fit (`railFits`). The rail folds on its own there, and
 * the header's unfold button asks the store's `forceRailOpen` for it, because a
 * reader who presses it means it — until the window is wide enough again, when
 * the request is dropped and the page keeps its room without being told twice.
 *
 * The decision is `railShownFor` in `writing/pageLayout.ts`; this only feeds it
 * the live window and the store, so the four cases can be tested without a
 * browser.
 */
export function useRailShown(): boolean {
  const railOpen = useChat((s) => s.railOpen)
  const railForced = useChat((s) => s.railForced)
  const sheetPage = useChat((s) => s.view.kind === 'manuscript' || s.view.kind === 'file')
  // The window's width as state: a resize has to re-render the shell, and the
  // first render is the reader's window, not a placeholder.
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth)

  useEffect(() => {
    const fit = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  useEffect(() => {
    // A window wide enough for both is the reader's own arrangement again: the
    // request was only ever about the room, so it is dropped rather than kept
    // for the next time the window narrows.
    if (!railForced || !railFits(windowWidth, RAIL_PX)) return
    useChat.setState({ railForced: false })
  }, [railForced, windowWidth])

  return railShownFor({ railOpen, railForced, sheetPage, windowWidth })
}
