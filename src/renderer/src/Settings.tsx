import { lazy, Suspense, useEffect, useState } from 'react'
import type { SettingsPageId } from './settings/Sheet'
import { useChat } from './store'

/**
 * The sheet is a chunk of its own: it is the only surface that needs the
 * catalog's names, the six pages and their charts. Only the open flag and the
 * current page live here, so a late chunk changes when the DOM appears but not
 * what the sheet remembers between openings.
 */
const Sheet = lazy(() =>
  import('./settings/Sheet').then((module) => ({ default: module.SettingsSheet }))
)

export function Settings() {
  const open = useChat((s) => s.settingsOpen)
  const target = useChat((s) => s.settingsTarget)
  const project = useChat((s) => s.settingsProject)
  const [page, setPage] = useState<SettingsPageId>('presets')
  /**
   * The sheet is unmounted until it is first opened, then stays mounted for the
   * rest of the session.
   *
   * Both halves matter. Nothing heavy is in the page until the reader asks for
   * it. But a sheet that unmounts the moment the flag drops has nowhere to play
   * its departure: the closing frame would be a blank page, and the fade the
   * reader sees when they change their mind would be a blink. Left mounted, the
   * sheet's own `Presence` owns both directions and the flag only says which.
   */
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (open) setLoaded(true)
  }, [open])

  // The composer can send the reader straight to the row that declares levels.
  useEffect(() => {
    if (open && target) setPage('providers')
  }, [open, target])

  // The rail's 项目指令 lands on the page and on one editor inside it.
  useEffect(() => {
    if (open && project) setPage('instruction')
  }, [open, project])

  // Fetch the sheet while the page is idle, so the first open has nothing to
  // wait for. The timeout keeps a busy page from postponing the download for
  // long, and a failed prefetch is harmless: opening retries the same import.
  useEffect(() => {
    if (typeof window.requestIdleCallback !== 'function') return
    const handle = window.requestIdleCallback(() => void import('./settings/Sheet'), {
      timeout: 2000
    })
    return () => window.cancelIdleCallback(handle)
  }, [])

  if (!loaded) return null

  return (
    <Suspense fallback={null}>
      <Sheet page={page} onPage={setPage} />
    </Suspense>
  )
}
