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

/**
 * A press in the page's own text, at the first line of `block`.
 *
 * Only the caret is meant: ProseMirror places the selection on `mousedown`, so
 * this is the reader's click reduced to the one event the editor reads. Nothing
 * is typed and no document changes. It is synthetic because `goto` runs inside
 * the page — real pointer input is the driver's (`planAct`).
 */
function pressInText(block: HTMLElement): void {
  const box = block.getBoundingClientRect()
  const at = {
    x: Math.round(Math.max(box.left, 0) + 12),
    y: Math.round(Math.max(box.top, 0) + Math.min(box.height / 2, 8))
  }
  const base = { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 0 }
  block.dispatchEvent(new PointerEvent('pointerdown', { ...base, pointerId: 1, isPrimary: true }))
  block.dispatchEvent(new MouseEvent('mousedown', base))
  block.dispatchEvent(new PointerEvent('pointerup', { ...base, pointerId: 1, isPrimary: true }))
  block.dispatchEvent(new MouseEvent('mouseup', base))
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

/** The toolbar's 插入 button, the first press of every insertion's door. */
const INSERT_BUTTON = '.we-bar-button[aria-label="插入"]'

/** Its menu, on `body` like the bar's other popovers. */
const INSERT_MENU = '.we-menu-insert'

/** The head's 大纲 switch: the one door to the tree, at every width. */
const OUTLINE_BUTTON = '.manuscript-outline'

/**
 * The heading tree, whether pinned beside the paper or floating over it.
 *
 * Both forms are one element with one `data-mode` (`nav/outlinePanel.ts`): a desk
 * wide enough pins the tree and remembers that choice, a narrow one opens the
 * same rows over the paper for as long as they are used. Arrival is the tree on
 * screen, not which form it took, so the wait is the panel and not `resident`.
 */
const OUTLINE_PANEL = '[data-landmark="we-outline"]'

/**
 * Opens the heading tree through the head's switch.
 *
 * The switch is drawn dead where there is nothing to open — a document with no
 * headings, or a compare view (`ManuscriptView.tsx`) — and a press on a disabled
 * button does nothing at all, which would then read as a panel that never
 * appeared. Naming that fact is the difference between 「没有标题」 and 「工具坏了」.
 */
async function openOutlineTree(): Promise<void> {
  const button = document.querySelector<HTMLButtonElement>(OUTLINE_BUTTON)
  if (!button) throw new Error(`goto: 文稿页头没有「大纲」按钮（${OUTLINE_BUTTON}）`)
  if (button.disabled)
    // Wording matters twice: it says the fact, and 「页面上没有」 is what the tour
    // reads as 「到不了，原因如下」 (`tour.mjs` → `isMissingTarget`), so a document
    // with no headings reports a cell with its reason instead of a red error.
    throw new Error('goto: 页面上没有可以打开的「大纲」：页头的「大纲」按钮是禁用的，这份文稿没有标题（或者正在对比）')
  button.click()
}

/** The element the DOM caret sits in, or `null` when there is no selection at all. */
function caretElement(): Element | null {
  const anchor = document.getSelection()?.anchorNode ?? null
  if (anchor === null) return null
  return anchor.nodeType === Node.TEXT_NODE ? anchor.parentElement : (anchor as Element)
}

/** Whether the caret sits on the title line, where the inline inserts are disabled. */
function caretOnTitle(): boolean {
  return Boolean(caretElement()?.closest('.manuscript-title'))
}

/**
 * Whether the caret already sits in the body prose, which is where a citation goes.
 *
 * Not the negation of `caretOnTitle`: a page can have *no* selection at all — the
 * editor is focused, nothing is anchored, `document.getSelection().anchorNode` is
 * null. That happens after a panel opens and closes over the paper (the history
 * panel's preview, a picker's scrim): the editor keeps its caret, the DOM loses
 * it. The bar draws its rows from the last selection it saw, so after a visit to
 * the title those rows stay dead until something moves the caret back — and
 * `caretOnTitle()` reading `false` on an empty selection would leave `caretInBody`
 * doing nothing, with 引用文献 disabled on a page whose body is one press away.
 */
function caretInBodyProse(): boolean {
  const element = caretElement()
  if (!element) return false
  return Boolean(element.closest('.we-prose')) && !caretOnTitle()
}

/**
 * Puts the caret in the manuscript's body before a door that needs it there.
 *
 * The insertions are rows of the toolbar's 插入 menu, and the editor disables
 * the inline ones while the caret is on the title line — a title holds words,
 * not objects (`INLINE_ACTIONS` in `writing/editor/index.ts`, drawn unavailable
 * by `syncInsert` in `formatBar.ts`). A page whose caret opens on the title (an
 * untitled manuscript, the one 新建文稿 writes) therefore has the row, disabled,
 * and a `click()` on it does nothing: the picker never appears and the wait
 * times out as if the door were missing.
 *
 * The setup is the reader's own — a click on the first line of body text — and
 * it only moves the caret: the document is untouched. A page with no body block
 * after the title has nowhere for a citation to go, and that is said out loud
 * instead of waiting 15 s for a sheet that cannot open.
 */
async function caretInBody(): Promise<void> {
  if (caretInBodyProse()) return
  const body = [...document.querySelectorAll<HTMLElement>('.we-prose > *')].find(
    (block) => !block.classList.contains('manuscript-title')
  )
  if (!body)
    throw new Error('goto: 文稿只有标题行，正文里没有可以插入引用的位置（标题行上插入是禁用的）')
  pressInText(body)
  try {
    await waitFor('the caret to move into the body', () => caretInBodyProse(), 5_000)
  } catch {
    throw new Error('goto: 点了正文，光标仍然停在标题行')
  }
}

/**
 * One row of the toolbar's 插入 menu, pressed the way the reader presses it:
 * the menu, then the row.
 *
 * The row is addressed by `data-insert`, the stable handle `formatBar.ts` puts
 * on every insertion (`image`, `table`, `formula`, `formula-inline`, `footnote`,
 * `cite`, `cross-ref`, `toc`, `page-break`): a menu row's visible text is its
 * name, and two rows can share a word. A bar narrow enough to fold 插入 keeps
 * the same rows in 更多, flattened and without that handle, so that path presses
 * the row by its name instead.
 */
async function insertRow(action: string, label: string): Promise<void> {
  // Whether this press has to open the menu or found it already open. A menu left
  // open by an earlier step shows the rows as they were *then* — a bar painted
  // with the caret on the title keeps the inline rows dead even after the caret
  // has moved — so which of the two happened is part of a failure's evidence.
  const leftOpen = visibleBySelector(INSERT_MENU)
  if (!leftOpen) {
    if (document.querySelector(INSERT_BUTTON)) {
      press(INSERT_BUTTON)
      await waitFor('the 插入 menu', () => visibleBySelector(INSERT_MENU))
    } else {
      press('.we-bar-more button')
      await waitFor('the 更多 menu', () => visibleBySelector('.we-menu-more'))
      pressText('.we-menu-more', label)
      return
    }
  }
  const row = `[data-insert="${action}"]`
  const element = document.querySelector<HTMLButtonElement>(row)
  if (!element) throw new Error(`goto: ${INSERT_MENU} 里没有 ${row}`)
  if (element.disabled) {
    // A row the editor draws unavailable has nothing behind it: 引用文献 does
    // this when there is no library to pick from (`canCite`), and that must read
    // as its own fact rather than as a sheet that never opened.
    const facts = [
      caretOnTitle() ? '光标还停在标题行' : null,
      leftOpen ? '插入菜单是之前就已经开着的，行上的可用状态是那时的' : null
    ].filter(Boolean)
    throw new Error(
      `goto: 「${label}」行（${row}）是禁用的${facts.length ? `（${facts.join('；')}）` : ''}，编辑器没有接 pickReference`
    )
  }
  element.click()
}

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
 *
 * `before` is the reader's own setup for a door that is only offered somewhere
 * else on the page — the caret, never the document. It runs before the press.
 *
 * `open` is for a door that is a menu rather than a button: 引用文献 is one row of
 * the toolbar's 插入 menu, so reaching it takes two presses (the menu, then the
 * row) and cannot be said with a selector. When it is given, it does the whole
 * door and `openers` is only the list of controls it is made of, for the error.
 */
type Opener = {
  openers: string[]
  ready: string
  before?: () => Promise<void>
  open?: () => Promise<void>
}

const OPENERS: Record<OverlayId, Opener> = {
  exportMenu: { openers: ['.manuscript-export'], ready: '.manuscript-export-menu' },
  historyPanel: { openers: ['.manuscript-history'], ready: '.history-panel' },
  outline: { openers: [OUTLINE_BUTTON], ready: OUTLINE_PANEL, open: openOutlineTree },
  referencePicker: {
    openers: [INSERT_BUTTON, '[data-insert="cite"]'],
    ready: '.reference-sheet',
    before: caretInBody,
    open: () => insertRow('cite', '引用文献')
  },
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
    if (plan.before) await plan.before()
    if (plan.open) await plan.open()
    else {
      const opener = plan.openers.find((selector) => document.querySelector(selector))
      if (!opener) throw new Error(`goto: 页面上没有可以打开 ${overlay} 的控件（${plan.openers.join(' / ')}）`)
      press(opener)
    }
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
