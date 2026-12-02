/**
 * `goto(place, state?)`: reach a place the way the reader's own buttons do
 * (docs/plan/debug-harness.md §A).
 *
 * Every step calls the store action the visible control calls — `openSession`
 * for a rail row, `showLibrary` for 论文库, `openPaper` for a library row — so a
 * scenario that walks the interface and one that teleports arrive in the same
 * state, with the same side effects (the right column's owner, the return the
 * document remembers). Nothing here writes the store directly.
 *
 * `settle()` is called once at the end: the steps wait for their own structural
 * result (the sheet exists, the session is on screen) with a frame poll, and
 * the returned `SettleResult` is the page's own stillness.
 *
 * Two states are deliberately not reached here: `hover` and `selectText` need
 * real pointer input, which only the driver can send. `goto` leaves the place
 * at rest and the driver calls `planAct` next (docs/plan/debug-harness.md,
 * 「操作走读者的路」).
 */
import type { OverlayId, Place, SettleResult, SettingsTab, UiState } from '../../../shared/debug'
import { sessionProjectId } from '../../../shared/docRef'
import { visibleBySelector } from './dom'
import { useChat } from '../store'
import { notePanelOpen } from './snapshot'
import { settle } from './settle'

/** How long one place may take to appear; a stuck action is a failure, not a wait. */
const PLACE_TIMEOUT_MS = 15_000

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

/** Waits for the page's own result of an action, one frame at a time. */
async function waitFor(what: string, ready: () => boolean, timeoutMs = PLACE_TIMEOUT_MS): Promise<void> {
  const started = performance.now()
  while (!ready()) {
    if (performance.now() - started > timeoutMs) {
      throw new Error(`goto: ${what} did not appear within ${timeoutMs}ms`)
    }
    await nextFrame()
  }
}

function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector)
  if (!found) throw new Error(`goto: ${selector} is not on screen`)
  return found
}

/** The click a reader would make on `selector`; a missing control is an error. */
function press(selector: string): HTMLElement {
  const found = element(selector)
  found.click()
  return found
}

/** The button whose own words are `label`, inside `scope`. */
function pressText(scope: string, label: string): void {
  const found = [...document.querySelectorAll<HTMLElement>(`${scope} button`)].find(
    (button) => button.textContent?.trim() === label
  )
  if (!found) throw new Error(`goto: ${scope} has no button "${label}"`)
  found.click()
}

/**
 * 设置 and 笔记 are layers over a place, and a place is what is underneath them:
 * asking for a conversation while the settings sheet is up means the sheet goes,
 * exactly as ⌘, or its own × would take it away. Without this a caller would
 * reach the conversation and get a snapshot whose `place` is still 设置.
 */
async function dismissLayers(target: Place): Promise<void> {
  const state = useChat.getState()
  if (target.kind !== 'settings' && state.settingsOpen) state.setSettingsOpen(false)
  if (target.kind !== 'notes' && notePanelOpen()) {
    press('.note-launch')
    await waitFor('the notebook to fold', () => !notePanelOpen())
  }
}

// --- the middle column -----------------------------------------------------

/** 对话: the rail row's own action, plus leaving a document if one is open. */
async function goConversation(place: Extract<Place, { kind: 'conversation' }>): Promise<void> {
  await useChat.getState().openSession(place.sessionId)
  await waitFor('the conversation', () => useChat.getState().session?.id === place.sessionId)
  // A conversation opened from a file keeps the file in the middle column; the
  // place 对话 is the conversation itself, which is the file head's × .
  if (useChat.getState().view.kind === 'file') useChat.getState().closeFile()
  await waitFor('the conversation', () => useChat.getState().view.kind === 'conversation')
  // `branches`: the branch bar open on the conversation's own list — the door
  // in the page head (BranchBar toggle), whose action the store owns.
  if (place.branches) useChat.getState().setMarginOpen(true)
}

/** 项目文件: the conversation, then the path's own door (rail browser / ⌘P). */
async function goProjectFile(place: Extract<Place, { kind: 'projectFile' }>): Promise<void> {
  await useChat.getState().openSession(place.sessionId)
  await waitFor('the conversation', () => useChat.getState().session?.id === place.sessionId)
  const session = useChat.getState().session
  const projectId = session ? sessionProjectId(session) : undefined
  if (!projectId) throw new Error('goto: the conversation has no project to open a file in')
  await useChat.getState().openProjectPath(projectId, place.path)
  await waitFor('the file', () => {
    const state = useChat.getState()
    return state.view.kind === 'file' && state.openDoc?.status !== 'loading'
  })
}

async function goPaper(place: Extract<Place, { kind: 'paper' }>): Promise<void> {
  // The door to a paper is its row in 论文库: from another paper the reader goes
  // back to the list, not from one PDF straight to the next. Walking that way
  // also keeps the tour out of a pdf.js teardown race a direct jump provokes
  // (`PDFWorker.create - the worker is being destroyed`, reported to the lead:
  // the product's own 「PDF 读不出来」 on the trail path) — the race is the
  // product's, and hiding it here is not the same as fixing it.
  if (useChat.getState().view.kind === 'file') {
    useChat.getState().showLibrary()
    await waitFor('the library', () => useChat.getState().view.kind === 'library')
  }
  const opened = await useChat.getState().openPaper(place.paperId)
  if (!opened) throw new Error(`goto: the paper ${place.paperId} could not be opened`)
  await waitFor('the paper', () => {
    const state = useChat.getState()
    return state.view.kind === 'file' && state.openDoc?.status !== 'loading'
  })
}

async function goManuscript(place: Extract<Place, { kind: 'manuscript' }>): Promise<void> {
  await useChat.getState().openManuscript({ projectId: place.projectId, folder: place.folder })
  await waitFor('the manuscript', () => {
    const state = useChat.getState()
    return state.view.kind === 'manuscript' && state.manuscriptDoc?.status !== 'loading'
  })
}

// --- notebooks and settings ------------------------------------------------

/** 笔记: the pen's own door, then the scope the place names. */
async function goNotes(place: Extract<Place, { kind: 'notes' }>): Promise<void> {
  if (!notePanelOpen()) press('.note-launch')
  await waitFor('the notebook', notePanelOpen)
  pressText('.note-scope', place.scope === 'all' ? '全部' : '本对话')
  await waitFor('the notebook scope', () => {
    const button = [...document.querySelectorAll<HTMLElement>('.note-scope button')].find((item) =>
      item.classList.contains('is-on')
    )
    return button?.textContent?.trim() === (place.scope === 'all' ? '全部' : '本对话')
  })
}

/** 设置: the rail's 设置 (or ⌘,), then the page tab the place names. */
async function goSettings(place: Extract<Place, { kind: 'settings' }>): Promise<void> {
  useChat.getState().setSettingsOpen(true)
  await waitFor('the settings sheet', () => Boolean(document.querySelector('.sheet')))
  if (place.tab) {
    pressTab(place.tab)
    await waitFor(`the ${place.tab} page`, () => {
      const current = document.querySelector('.sheet-nav-item.is-current')
      return current?.textContent?.trim() === place.tab
    })
  }
}

function pressTab(tab: SettingsTab): void {
  const found = [...document.querySelectorAll<HTMLElement>('.sheet-nav-item')].find(
    (item) => item.textContent?.trim() === tab
  )
  if (!found) throw new Error(`goto: the settings tab "${tab}" is not on screen`)
  found.click()
}

// --- overlays --------------------------------------------------------------

/**
 * The opener of each overlay and what it puts on screen.
 *
 * The opener is the control the reader presses — the same handler, the same
 * store action — so an overlay reached here is the overlay the reader gets.
 * `element.click()` is enough: whether the opener is *hit-correct* (not covered,
 * not in a drag region) is the audit's question, not this one.
 *
 * `openers` is a list because one overlay can have a door in each place it is
 * reachable from: 论文库's row menu is the 「所属项目」 button, 文稿列表's row menu
 * is the 「更多」 button of a manuscript row (`ManuscriptsView.tsx`), and both are
 * the same surface to the snapshot. The first one on screen is pressed; none on
 * screen is an error naming all of them.
 */
const OPENERS: Record<OverlayId, { openers: string[]; ready: string }> = {
  exportMenu: { openers: ['.manuscript-export'], ready: '.manuscript-export-menu' },
  historyPanel: { openers: ['.manuscript-history'], ready: '.history-panel' },
  referencePicker: { openers: ['.we-bar-button[aria-label="引用文献"]'], ready: '.reference-sheet' },
  toolbarMore: { openers: ['.we-bar-more button'], ready: '.we-menu-more' },
  styleMenu: { openers: ['.we-bar-style-button'], ready: '.we-menu-style' },
  rowMenu: {
    openers: [
      '.library-row .library-act[aria-label="所属项目"]',
      '.manuscript-row .library-act[aria-label="更多"]'
    ],
    // The snapshot's own selector (`debug/snapshot.ts` → OVERLAYS): the paper
    // row's project list and the manuscript row's 在访达中显示 / 删除.
    ready: '.library-menu[aria-label="所属项目"], .manuscript-menu'
  },
  noteSearch: { openers: ['.note-scope button:last-child'], ready: '.note-search' },
  branchColumn: { openers: ['.branch-bar-toggle'], ready: '.margin' },
  // The chip has no opener of its own: it appears when the reader selects text,
  // so it is reached by `selectText` + `planAct`, never by a click here.
  quotePick: { openers: ['.quote-pick'], ready: '.quote-pick' }
}

export async function openOverlay(overlay: OverlayId): Promise<void> {
  const plan = OPENERS[overlay]
  if (overlay === 'quotePick') {
    if (document.querySelector('.quote-pick')) return
    throw new Error('goto: quotePick needs a selection; use selectText and planAct')
  }
  if (!visibleBySelector(plan.ready)) {
    const opener = plan.openers.find((selector) => document.querySelector(selector))
    if (!opener) throw new Error(`goto: 页面上没有可以打开 ${overlay} 的控件（${plan.openers.join(' / ')}）`)
    press(opener)
  }
  await waitFor(`the ${overlay}`, () => visibleBySelector(plan.ready))
}

// --- the one entry ---------------------------------------------------------

async function goPlace(place: Place): Promise<void> {
  await dismissLayers(place)
  switch (place.kind) {
    case 'conversation':
      return goConversation(place)
    case 'projectFile':
      return goProjectFile(place)
    case 'paper':
      return goPaper(place)
    case 'manuscript':
      return goManuscript(place)
    case 'library':
      useChat.getState().showLibrary()
      await waitFor('the library', () => useChat.getState().view.kind === 'library')
      return
    case 'manuscripts':
      useChat.getState().showManuscripts()
      await waitFor('the manuscript list', () => useChat.getState().view.kind === 'manuscripts')
      return
    case 'notes':
      return goNotes(place)
    case 'settings':
      return goSettings(place)
    default:
      // A wrong place must fail loudly: a no-op here returns a quiet settle at
      // the old place, and the test then measures somewhere it never meant to.
      throw new Error(`goto: unknown place ${JSON.stringify(place)}`)
  }
}

export async function goto(place: Place, state?: UiState): Promise<SettleResult> {
  await goPlace(place)
  if (state?.kind === 'overlay') await openOverlay(state.overlay)
  // `hover` and `selectText` are the driver's input, sent with real coordinates
  // through `planAct`; `goto` leaves the place at rest for it.
  return settle()
}
