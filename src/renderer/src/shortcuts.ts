import type { ShortcutAction } from '../../shared/types'
import { stepSessionId } from '../../shared/railOrder'
import { railOrder } from './railOrder'
import { isEmptyConversation } from './session'
import { useChat } from './store'

/**
 * The keyboard half of the menu.
 *
 * On macOS the menu owns every accelerator, but the same press can also reach
 * the page (⌘K already has both ends). A toggle from the other source within
 * this window is the same press; two presses of the same source are always two
 * commands, so a reader holding ⌘G still advances twice.
 */
const PAIR_MS = 250
let lastAction: { action: ShortcutAction; source: 'key' | 'menu'; at: number } | null = null

function accept(action: ShortcutAction, source: 'key' | 'menu'): boolean {
  const now = Date.now()
  const last = lastAction
  if (last && last.source !== source && last.action === action && now - last.at < PAIR_MS)
    return false
  lastAction = { action, source, at: now }
  return true
}

/** A sheet or a question covers the page: navigation under it would move an unseen page. */
function modalOpen(): boolean {
  return useChat.getState().settingsOpen || Boolean(document.querySelector('.scrim-confirm'))
}

const COMPOSER = {
  page: '.composer-page textarea.composer-input',
  margin: '.composer-margin textarea.composer-input'
} as const

type Column = keyof typeof COMPOSER

/** Where the reader's keyboard was last: the page, or the right column. */
let lastColumn: Column = 'page'

function focusComposer(column: Column): boolean {
  const input = document.querySelector<HTMLTextAreaElement>(COMPOSER[column])
  if (!input) return false
  input.focus()
  return true
}

function focusEither(): boolean {
  return focusComposer(lastColumn) || focusComposer(lastColumn === 'page' ? 'margin' : 'page')
}

/**
 * Focus after a React commit: the composer for a new conversation does not
 * exist until the store's switch has rendered.
 */
function focusSoon(column: Column): void {
  const attempt = (left: number) => {
    if (focusComposer(column) || left <= 0) return
    requestAnimationFrame(() => attempt(left - 1))
  }
  requestAnimationFrame(() => attempt(12))
}

function newConversation(): void {
  const state = useChat.getState()
  // The rail's + button always starts a loose conversation; inside a project
  // the project row has its own +. A conversation with nothing in it already
  // is where the new one would land, so the composer is the only change.
  if (state.session && isEmptyConversation(state.session)) {
    focusEither()
    return
  }
  void state.newSession().then(() => focusSoon('page'))
}

/** Closes the one surface the reader is in; never the window. */
function closeConversation(): void {
  if (modalOpen()) return
  const state = useChat.getState()
  if (state.searchOpen) return state.closeSearch()
  if (state.quickOpen) return state.closeQuickOpen()
  if (state.browser) return state.closeBrowser()
  // The find bar floats over the page like a popover; its own state lives in
  // the bar, so it answers this one request through an event.
  if (document.querySelector('.find-bar')) {
    window.dispatchEvent(new Event('aside:find-close'))
    return
  }
  if (state.focusThreadId) return state.focus(null)
  if (state.view.kind === 'file') state.closeFile()
}

/** Steps through the rows the rail is drawing, folded groups skipped. */
function moveConversation(direction: 1 | -1): void {
  if (modalOpen()) return
  const state = useChat.getState()
  if (!state.session) return
  const target = stepSessionId(railOrder(), state.session.id, direction)
  if (target) void state.openSession(target)
}

function run(action: ShortcutAction): void {
  switch (action) {
    case 'new-conversation':
      if (!modalOpen()) newConversation()
      return
    case 'close-conversation':
      closeConversation()
      return
    case 'previous-conversation':
      moveConversation(-1)
      return
    case 'next-conversation':
      moveConversation(1)
      return
    case 'toggle-rail':
      if (!modalOpen()) {
        const state = useChat.getState()
        state.setRailOpen(!state.railOpen)
      }
      return
    case 'focus-composer':
      if (!modalOpen()) focusEither()
      return
    case 'settings':
      if (!modalOpen()) useChat.getState().setSettingsOpen(true)
      return
    // The find bar owns its own menu item, keys and count.
    case 'find':
    case 'find-next':
    case 'find-previous':
      return
  }
}

/** The keydown fallback, for a non-mac menu and for presses the menu never sees. */
function actionForKey(event: KeyboardEvent): ShortcutAction | null {
  if (!(event.metaKey || event.ctrlKey)) return null
  const key = event.key.toLowerCase()
  if (key === 'arrowup' && event.altKey && !event.shiftKey) return 'previous-conversation'
  if (key === 'arrowdown' && event.altKey && !event.shiftKey) return 'next-conversation'
  if (event.altKey) return null
  if (event.shiftKey) return null
  if (key === 'n') return 'new-conversation'
  if (key === 'w') return 'close-conversation'
  if (key === 'l') return 'focus-composer'
  if (key === '\\') return 'toggle-rail'
  if (key === ',') return 'settings'
  return null
}

export function installShortcuts(): () => void {
  const onKey = (event: KeyboardEvent) => {
    // Not `defaultPrevented`: Chromium's menu accelerator marks the same press
    // as handled before the page sees it. The menu and this fallback are one
    // command, which `accept` pairs; skipping the key would lose it on a field
    // the menu owns.
    if (event.isComposing || event.repeat) return
    const action = actionForKey(event)
    if (!action) return
    event.preventDefault()
    if (!accept(action, 'key')) return
    run(action)
  }
  const onMenu = (action: ShortcutAction) => {
    if (!accept(action, 'menu')) return
    run(action)
  }
  // The column the reader last worked in. A press counts even when it lands on
  // text that takes no focus (a title), so ⌘L follows the pointer as well as
  // the caret.
  const markColumn = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return
    if (target.closest('.margin')) lastColumn = 'margin'
    else if (target.closest('.page')) lastColumn = 'page'
  }
  const onFocus = (event: FocusEvent) => markColumn(event.target)
  const onPress = (event: PointerEvent) => markColumn(event.target)

  window.addEventListener('keydown', onKey)
  window.addEventListener('focusin', onFocus)
  window.addEventListener('pointerdown', onPress)
  const off = window.api.onShortcut(onMenu)
  return () => {
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('focusin', onFocus)
    window.removeEventListener('pointerdown', onPress)
    off()
  }
}
