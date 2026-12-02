import type { SettingsPageId } from './settings/Sheet'
import { useChat } from './store'

/**
 * Which page an open of the settings sheet was asked to land on.
 *
 * The sheet keeps its own page between openings (a reader who was on 用量
 * comes back to 用量), so a caller that means one page has to say so at the
 * moment it opens the sheet. This is a request, not state: the sheet reads it
 * once as it opens, and a plain ⌘, afterwards lands wherever it lands.
 */
let requested: SettingsPageId | null = null

/** Opens settings on one page, as the composer's 去设置 promises. */
export function openSettingsOn(page: SettingsPageId): void {
  requested = page
  useChat.getState().setSettingsOpen(true)
}

/** The page this open was asked for, if any; consumed by the sheet. */
export function takeSettingsPage(): SettingsPageId | null {
  const page = requested
  requested = null
  return page
}
