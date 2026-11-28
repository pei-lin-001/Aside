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
  const [page, setPage] = useState<SettingsPageId>('presets')

  // The composer can send the reader straight to the row that declares levels.
  useEffect(() => {
    if (open && target) setPage('providers')
  }, [open, target])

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

  if (!open) return null

  return (
    <Suspense fallback={null}>
      <Sheet page={page} onPage={setPage} />
    </Suspense>
  )
}
