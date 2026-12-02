/**
 * `snapshot()`: the window as one JSON object (docs/plan/debug-harness.md §A).
 *
 * Everything here is read from the page and the store as they are — never from
 * what the last `goto` asked for. That is the point of the snapshot in the
 * self-proof: `goto` → `settle` → `snapshot`, a second later `snapshot` again,
 * and the two must agree. A field that remembered the request would agree with
 * itself while the window had quietly gone somewhere else.
 *
 * The place is derived the same way a reader would say it: an open settings
 * sheet is 设置, the notebook panel is 笔记, otherwise the middle column decides.
 */
import type {
  ConversationOwner,
  OverlayId,
  PlaceKind,
  Snapshot
} from '../../../shared/debug'
import { rightPane } from '../rightPane'
import { rootThreadLabel, threadLabel } from '../session'
import { useChat } from '../store'
import { describeElement, isVisible, visibleBySelector, visibleLandmarks } from './dom'
import { errorTexts, events, longTasks } from './events'
import { animationsRunning } from './settle'

/** The overlay selectors, in the order the snapshot lists them. */
const OVERLAYS: Array<{ id: OverlayId; selector: string }> = [
  { id: 'exportMenu', selector: '.manuscript-export-menu' },
  { id: 'historyPanel', selector: '.history-panel' },
  { id: 'referencePicker', selector: '.reference-sheet' },
  { id: 'toolbarMore', selector: '.we-menu-more' },
  { id: 'styleMenu', selector: '.we-menu-style' },
  // Three surfaces share `.library-menu`; the row menu is the one with a name.
  { id: 'rowMenu', selector: '.library-menu[aria-label="所属项目"], .manuscript-menu' },
  { id: 'quotePick', selector: '.quote-pick' },
  { id: 'noteSearch', selector: '.note-search' }
]

/** Whether the notebook panel is open: it is mounted either way. */
export function notePanelOpen(): boolean {
  return Boolean(document.querySelector('.note-panel.is-open'))
}

/** The place the window is in, from the store and the two overlays over it. */
export function currentPlace(): PlaceKind {
  const state = useChat.getState()
  // 设置 is a whole-window sheet: it covers whichever place it was opened from,
  // and the rail's selection behind it does not move (docs/model.md §四).
  if (state.settingsOpen) return 'settings'
  // 笔记 lies over the middle column and changes neither the place under it nor
  // the rail's selection.
  if (notePanelOpen()) return 'notes'
  const view = state.view
  if (view.kind === 'library') return 'library'
  if (view.kind === 'manuscripts') return 'manuscripts'
  if (view.kind === 'manuscript') return 'manuscript'
  if (view.kind === 'file') return view.doc.kind === 'paper' ? 'paper' : 'projectFile'
  return 'conversation'
}

function ownerOfPlace(): ConversationOwner {
  const session = useChat.getState().session
  if (!session) return 'plain'
  if (session.paper?.paperId) return 'paper'
  if (session.manuscript?.folder) return 'manuscript'
  return 'plain'
}

/**
 * The rail's solid selection, as names: a conversation row is `session`, and an
 * entry carries its own label (论文库 / 文稿). `docs/model.md` §四: there is one.
 */
function railSelected(): string[] {
  const names: string[] = []
  for (const item of document.querySelectorAll('.rail-item.is-here')) {
    if (isVisible(item)) names.push('session')
  }
  for (const entry of document.querySelectorAll('.rail-entry.is-here')) {
    if (!isVisible(entry)) continue
    const label = entry.querySelector('.rail-entry-label')?.textContent?.trim()
    if (label) names.push(label)
  }
  return names
}

function railActive(): string | null {
  const row = document.querySelector<HTMLElement>('.rail-item.is-active')
  return row?.dataset.sessionId ?? null
}

function openOverlays(place: PlaceKind, layer: string | null): OverlayId[] {
  const out: OverlayId[] = []
  for (const overlay of OVERLAYS) if (visibleBySelector(overlay.selector)) out.push(overlay.id)
  // The branch column is a layer of the right pane, not a menu: it is the same
  // surface whether it lists the branches or shows one of them.
  if (place === 'conversation' && layer === 'branches') out.push('branchColumn')
  return out
}

/** What the right column shows, and what it is called at its own head. */
function rightPaneOf(): Snapshot['rightPane'] {
  const state = useChat.getState()
  const session = state.session
  const mainThreadId = session?.mainThreadId ?? ''
  const pane = rightPane({
    view: state.view,
    focusThreadId: state.focusThreadId,
    mainThreadId,
    convoOpen: state.convoOpen,
    marginOpen: state.marginOpen
  })
  if (!pane) return { open: false, layer: null, label: null }
  if (pane.layer === 'branches') return { open: true, layer: 'branches', label: '分支' }
  const label =
    pane.layer === 'conversation'
      ? session
        ? rootThreadLabel(session)
        : null
      : session && pane.threadId && session.threads[pane.threadId]
        ? threadLabel(session, session.threads[pane.threadId])
        : null
  return { open: true, layer: pane.layer, label }
}

export function snapshot(): Snapshot {
  const state = useChat.getState()
  const place = currentPlace()
  const pane = rightPaneOf()
  const session = state.session
  const renders: Record<string, number> = { ...(window.__asidePerf?.counts ?? {}) }
  // Reading the ring also drains the preload's IPC log, so a snapshot always
  // accounts for every call that answered before it was taken.
  events()
  return {
    at: Date.now(),
    viewport: {
      w: window.innerWidth,
      h: window.innerHeight,
      theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
    },
    place,
    session: session
      ? { id: session.id, owner: ownerOfPlace(), rootLabel: rootThreadLabel(session) }
      : null,
    rightPane: pane,
    railSelected: railSelected(),
    railActive: railActive(),
    overlays: openOverlays(place, pane.layer),
    focus:
      document.activeElement && document.activeElement !== document.body
        ? describeElement(document.activeElement)
        : null,
    landmarks: visibleLandmarks(),
    perf: { renders, longTasks: longTasks(), animationsRunning: animationsRunning() },
    errors: errorTexts()
  }
}
