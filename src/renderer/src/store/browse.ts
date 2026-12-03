import {
  canOpenProjectFile,
  normalizeDocPath,
  sessionProjectId
} from '../../../shared/docRef'
import type { BrowseSlice, SliceCreator } from './types'

/** Today's rail key, now written from the store so a path click can unfold it. */
const RAIL_KEY = 'study-rail'

/** The rail's last folded state; a window with no storage opens it. */
export function initialRailOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(RAIL_KEY) !== 'closed'
  } catch {
    return true
  }
}

/**
 * The branch bar's own key. The reader opens it, so the window remembers: a
 * reader who works beside the page every day should not open it every launch.
 * Closed is the default — a new reader gets the page, not a split view.
 */
const MARGIN_KEY = 'study-margin'

/** Whether the branch bar was open when this window last closed. */
export function initialMarginOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(MARGIN_KEY) === 'open'
  } catch {
    return false
  }
}

/**
 * The bar's remembered state, written by every path that opens or closes it.
 * The header toggle is not the only door — an answer's ⑂, a passage's aside and
 * a branch row all open the same column — and a reader who quit with it open
 * meant to find it open again, whichever door they used.
 */
export function rememberMargin(open: boolean): void {
  try {
    globalThis.localStorage?.setItem(MARGIN_KEY, open ? 'open' : 'closed')
  } catch {
    // The bar still works for this window; only the memory is lost.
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
    // The popover hangs beside the rail, so the rail has to be there — even on a
    // narrow sheet page that folded it for room: the reader asked for it.
    set({ browser: { projectId, path: target }, railOpen: true, railForced: true, quickOpen: false })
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

  setRailOpen(open) {
    // Folding drops the request that held it open: the next unfold is the
    // reader's choice again, from wherever the window is then.
    set({ railOpen: open, ...(open ? {} : { browser: null, railForced: false }) })
    try {
      globalThis.localStorage?.setItem(RAIL_KEY, open ? 'open' : 'closed')
    } catch {
      // The fold still works for this window; only the memory is lost.
    }
  },

  /**
   * The reader asks for the rail on a page that folded it for room.
   *
   * The unfold is the reader's (so it is remembered like any other), and it
   * holds against `railShownFor` until the window fits or they fold it — the
   * reason an unfolded rail stays put here instead of folding again on the next
   * render.
   */
  forceRailOpen() {
    set({ railOpen: true, railForced: true })
    try {
      globalThis.localStorage?.setItem(RAIL_KEY, 'open')
    } catch {
      // The unfold still works for this window; only the memory is lost.
    }
  },

  /**
   * Opens or closes the branch bar.
   *
   * Opening it with nothing focused is the point: the bar then shows the
   * conversation's branches instead of hiding until one is picked. Closing it
   * also drops the focus, so opening it again starts from the list rather than
   * from whatever branch happened to be open hours ago.
   */
  setMarginOpen(open) {
    // Closing the bar is leaving whatever it showed: a branch nobody asked
    // anything in is dropped on the way out, exactly as switching branches
    // drops it. `focus(null)` is that one path, reused here so the two exits
    // cannot disagree about an empty box.
    if (!open && get().focusThreadId) get().focus(null)
    set({ marginOpen: open, ...(open ? {} : { focusThreadId: null }) })
    rememberMargin(open)
  },

  toggleMargin() {
    get().setMarginOpen(!get().marginOpen)
  }
})
