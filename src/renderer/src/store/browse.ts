import {
  canOpenProjectFile,
  normalizeDocPath,
  sessionProjectId
} from '../../../shared/docRef'
import type { BrowseSlice, SliceCreator } from './types'

/** Today's rail key, now written from the store so a path click can unfold it. */
const RAIL_KEY = 'study-rail'

/**
 * One press of ⌘K can arrive twice in a real app: the menu accelerator fires and
 * the page's keydown fires too. The pair is one toggle per press, so a toggle
 * from the other source within this window is the same press. Two presses of the
 * same source are always two toggles — a reader closing and reopening the panel
 * is a sequence, not a duplicate.
 */
const TOGGLE_PAIR_MS = 250
let lastSearchToggle = { at: 0, source: '' as '' | 'key' | 'menu' }

/** The rail's last folded state; a window with no storage opens it. */
export function initialRailOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(RAIL_KEY) !== 'closed'
  } catch {
    return true
  }
}

/**
 * The two overlays over the rail and the page, and the rail's own fold.
 *
 * They live in the store rather than in a component because a path click can
 * open the rail's popover with no project row to click, and because opening a
 * file closes both. The directory listing itself is `openDir`, kept apart from
 * `browser` so stepping into a folder does not flash the old listing.
 */
export const browseSlice: SliceCreator<BrowseSlice> = (set, get) => ({
  openBrowser(projectId, path = '') {
    // The rail only offers the current conversation's project; this guard also
    // covers a path click and a session switched while a popover was open.
    if (!canOpenProjectFile(get().session, projectId)) return
    const target = normalizeDocPath(path)
    // The popover hangs beside the rail, so the rail has to be there.
    set({ browser: { projectId, path: target }, railOpen: true, quickOpen: false })
    void get().ensureDir(projectId, target)
  },

  closeBrowser() {
    set({ browser: null })
  },

  enterBrowserDir(path) {
    const browser = get().browser
    if (!browser) return
    const target = normalizeDocPath(path)
    set({ browser: { projectId: browser.projectId, path: target } })
    void get().ensureDir(browser.projectId, target)
  },

  openQuickOpen() {
    const { session, settingsOpen } = get()
    // No project means no index to search; the key does nothing, by design.
    if (settingsOpen || !session || !sessionProjectId(session)) return
    set({ quickOpen: true, browser: null })
  },

  closeQuickOpen() {
    set({ quickOpen: false })
  },

  openSearch() {
    // A sheet or a question covers the page; an overlay underneath it would
    // take the keyboard and show nothing. Same guard as ⌘P.
    if (get().settingsOpen || document.querySelector('.scrim-confirm')) return
    set({ searchOpen: true, quickOpen: false, browser: null })
  },

  closeSearch() {
    set({ searchOpen: false })
  },

  toggleSearch(source = 'key') {
    const now = Date.now()
    const last = lastSearchToggle
    if (last.source && last.source !== source && now - last.at < TOGGLE_PAIR_MS) return
    lastSearchToggle = { at: now, source }
    if (get().searchOpen) get().closeSearch()
    else get().openSearch()
  },

  setRailWidth(width) {
    set({ railWidth: width })
  },

  setRailOpen(open) {
    set({ railOpen: open, ...(open ? {} : { browser: null }) })
    try {
      globalThis.localStorage?.setItem(RAIL_KEY, open ? 'open' : 'closed')
    } catch {
      // The fold still works for this window; only the memory is lost.
    }
  }
})
