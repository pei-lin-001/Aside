/**
 * The find and replace bar, and the decorations that show what it found.
 *
 * ⌘F opens it, ⌥⌘F opens it with the replacement row; the bar is the editor's
 * own surface (a `.we-menu`, the box every floating panel in the editor is
 * drawn in) pinned to the top-right of the sheet, under the toolbar. It holds
 * only controls: the field, the count, previous/next, and — on the second row —
 * the replacement field and its two buttons.
 *
 * The search itself is `find.ts`; this file owns the three things a find bar
 * needs on top of it:
 *
 * - the decoration set, rebuilt in the plugin's `apply` so a query typed while
 *   the document changes underneath never paints stale ranges;
 * - the current match, kept in the plugin's state and mirrored into the
 *   document selection, so Esc can leave the reader on it;
 * - the scroll. The offset is *measured* (`view.coordsAtPos`) rather than
 *   computed from a match's position: the pagination group inserts page-gap
 *   widgets between blocks, and an arithmetic offset would be wrong by however
 *   many pages sit above the match.
 *
 * The unit test drives the pure half (`tests/writingTextFind.test.mjs`); the
 * keys and the real scrolling are covered by `e2e/writing-text.e2e.mjs`.
 */
import { TextSelection, Plugin, PluginKey } from 'prosemirror-state'
import type { EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import type { EditorView } from 'prosemirror-view'

import { ICONS, type IconName } from '../../../icons/icons.ts'
import type { ExtensionContext } from '../extensions.ts'
import { recordingKey } from '../recording.ts'
import type { SuggestionOptions } from '../commands.ts'
import { findMatches, indexAtOrAfter, replaceMatches, stepIndex, type FindMatch } from './find.ts'

/** What the find bar found, and which hit the reader is on. */
export interface FindState {
  query: string
  matches: FindMatch[]
  /** Index into `matches`; -1 when there is no current hit. */
  current: number
  decorations: DecorationSet
}

/** The one command the bar and the keyboard send to the plugin. */
export type FindCommand =
  | { kind: 'set'; query: string; matches: FindMatch[]; current: number }
  | { kind: 'close' }

export const findKey = new PluginKey<FindState>('textFind')

const ALL_HITS = 'we-find-hit'
const CURRENT_HIT = 'we-find-current'

function decorate(doc: EditorState['doc'], matches: readonly FindMatch[], current: number): DecorationSet {
  if (!matches.length) return DecorationSet.empty
  const decorations = matches.map((match, index) =>
    Decoration.inline(match.from, match.to, {
      class: index === current ? `${ALL_HITS} ${CURRENT_HIT}` : ALL_HITS
    })
  )
  return DecorationSet.create(doc, decorations)
}

function emptyState(): FindState {
  return { query: '', matches: [], current: -1, decorations: DecorationSet.empty }
}

/** The find bar's own controls, so the rest of the editor can reach it. */
export interface FindBar {
  element: HTMLElement
  /** The editor is ready; the bar may now read and dispatch through it. */
  attach(view: EditorView): void
  /** Whether the surface is on the page. */
  isOpen(): boolean
  open(withReplace: boolean): void
  close(): void
  /** Brings the count and the buttons in step with the current plugin state. */
  sync(): void
  destroy(): void
}

function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.6')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'we-icon')
  svg.innerHTML = ICONS[name]
  return svg
}

function row(): HTMLDivElement {
  const element = document.createElement('div')
  element.className = 'we-find-row'
  return element
}

function iconButton(name: IconName, label: string): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = 'we-find-button'
  element.setAttribute('aria-label', label)
  element.dataset.name = label
  element.append(icon(name))
  // A press here is about the words on the page: taking focus out of the field
  // would drop the reader out of find-and-replace between two hits.
  element.addEventListener('mousedown', (event) => event.preventDefault())
  return element
}

function textButton(label: string): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = 'we-find-action'
  element.textContent = label
  element.addEventListener('mousedown', (event) => event.preventDefault())
  return element
}

function field(label: string): HTMLInputElement {
  const element = document.createElement('input')
  element.type = 'text'
  element.className = 'we-find-input'
  element.setAttribute('aria-label', label)
  element.setAttribute('autocomplete', 'off')
  element.setAttribute('autocapitalize', 'off')
  element.spellcheck = false
  return element
}

function formatCount(number: number): string {
  return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** The find and replace surface, without its plugin. */
export function createFindBar(ctx: ExtensionContext): FindBar {
  let view: EditorView | null = null
  /** What the field last held, so ⌘F on an empty selection reopens the same search. */
  let lastQuery = ''

  const element = document.createElement('div')
  element.className = 'we-menu we-find'
  element.dataset.landmark = 'we-find'
  element.hidden = true

  const first = row()
  const input = field('查找')
  const count = document.createElement('span')
  count.className = 'we-find-count'
  count.setAttribute('aria-live', 'polite')
  const previous = iconButton('chevron-left', '上一个')
  const next = iconButton('chevron-right', '下一个')
  const closeButton = iconButton('close', '关闭')
  first.append(input, count, previous, next, closeButton)

  const second = row()
  second.classList.add('we-find-replace')
  second.hidden = true
  const replacement = field('替换为')
  const replace = textButton('替换')
  const replaceAll = textButton('全部替换')
  second.append(replacement, replace, replaceAll)

  element.append(first, second)
  ctx.root.append(element)

  // The bar's right edge follows the sheet's, and its top edge sits under the
  // toolbar: both move when the pane is resized or the rail folds.
  function place(): void {
    if (element.hidden) return
    const rootBox = ctx.root.getBoundingClientRect()
    // The paper, not the sheet wrapper: the wrapper is the pane's content width
    // (the sheet's own padding included), and the bar belongs on the page.
    const paper = ctx.root.querySelector<HTMLElement>('.we-page')
    const paperBox = paper?.getBoundingClientRect()
    const bar = ctx.root.querySelector<HTMLElement>('.we-bar')
    const barBox = bar?.getBoundingClientRect()
    const top = barBox ? Math.max(0, barBox.bottom - rootBox.top) : 0
    const right = paperBox ? Math.max(8, rootBox.right - paperBox.right) : 16
    element.style.top = `${Math.round(top + 8)}px`
    element.style.right = `${Math.round(right)}px`
  }

  const observer = new ResizeObserver(place)
  observer.observe(ctx.root)

  /**
   * Puts the current hit on screen, by measuring it.
   *
   * The pagination group's gap widgets are part of the layout, so a position on
   * the page has no arithmetic relation to a scroll offset: `coordsAtPos` reads
   * where the words actually are, and only the distance to the visible band is
   * added to `scrollTop`.
   */
  function reveal(match: FindMatch): void {
    if (!view) return
    let box: { top: number; bottom: number } | null = null
    try {
      box = view.coordsAtPos(match.from)
    } catch {
      return
    }
    if (!box) return
    const pane = ctx.scroller.getBoundingClientRect()
    const bar = ctx.root.querySelector<HTMLElement>('.we-bar')
    const ceiling = Math.max(pane.top + 8, bar?.getBoundingClientRect().bottom ?? pane.top + 8) + 24
    if (box.top < ceiling) ctx.scroller.scrollTop += box.top - ceiling
    else if (box.bottom > pane.bottom - 32) ctx.scroller.scrollTop += box.bottom - (pane.bottom - 32)
  }

  /** Writes one find state and puts the document selection on the current hit. */
  function dispatchSet(query: string, matches: FindMatch[], current: number): void {
    if (!view) return
    const transaction = view.state.tr.setMeta(findKey, { kind: 'set', query, matches, current } satisfies FindCommand)
    const match = matches[current]
    if (match) {
      transaction.setSelection(TextSelection.create(transaction.doc, match.from, match.to))
    }
    view.dispatch(transaction)
  }

  /** The suggestion marks a replacement has to write, or null outside 建议模式. */
  function suggestionOf(state: EditorState): SuggestionOptions | null {
    const record = recordingKey.getState(state)
    return record?.on ? record.suggestion : null
  }

  function search(query: string, anchor: number): void {
    if (!view) return
    const matches = query ? findMatches(view.state.doc, query) : []
    const current = indexAtOrAfter(matches, anchor)
    dispatchSet(query, matches, current)
    sync()
    if (current >= 0) reveal(matches[current])
  }

  function step(delta: number): void {
    if (!view) return
    const state = findKey.getState(view.state)
    if (!state || !state.matches.length) return
    const current = stepIndex(state.current, delta, state.matches.length)
    dispatchSet(state.query, state.matches, current)
    sync()
    reveal(state.matches[current])
  }

  function replaceOne(): void {
    if (!view) return
    const state = findKey.getState(view.state)
    const match = state?.matches[state.current]
    if (!state || !match) return
    const text = replacement.value
    const transaction = replaceMatches(view.state, [match], text, suggestionOf(view.state))
    if (!transaction) return
    // The next hit is searched for after the words just written, not at them:
    // replacing "a" with "aa" must not find its own replacement again.
    const matches = findMatches(transaction.doc, state.query)
    const current = indexAtOrAfter(matches, match.from + text.length)
    const hit = matches[current]
    transaction.setMeta(findKey, { kind: 'set', query: state.query, matches, current } satisfies FindCommand)
    if (hit) transaction.setSelection(TextSelection.create(transaction.doc, hit.from, hit.to))
    view.dispatch(transaction)
    sync()
    if (hit) reveal(hit)
  }

  function replaceEvery(): void {
    if (!view) return
    const state = findKey.getState(view.state)
    if (!state || !state.matches.length) return
    const transaction = replaceMatches(view.state, state.matches, replacement.value, suggestionOf(view.state))
    if (!transaction) return
    const matches = findMatches(transaction.doc, state.query)
    const current = matches.length ? 0 : -1
    transaction.setMeta(findKey, { kind: 'set', query: state.query, matches, current } satisfies FindCommand)
    if (current >= 0) {
      transaction.setSelection(
        TextSelection.create(transaction.doc, matches[current].from, matches[current].to)
      )
    }
    view.dispatch(transaction)
    sync()
    if (current >= 0) reveal(matches[current])
    // The whole replacement is one edit and one ⌘Z away; the keyboard belongs to
    // the page then, not to the replacement field's own undo history.
    view.focus()
  }

  function sync(): void {
    if (!view) return
    const state = findKey.getState(view.state) ?? emptyState()
    const label = state.query
      ? `${state.current >= 0 ? state.current + 1 : 0}/${formatCount(state.matches.length)}`
      : ''
    if (count.textContent !== label) count.textContent = label
    const nothing = state.matches.length === 0
    for (const button of [previous, next, replace, replaceAll]) {
      if (button.disabled !== nothing) button.disabled = nothing
    }
  }

  function close(): void {
    if (element.hidden || !view) return
    const state = findKey.getState(view.state)
    const match = state && state.current >= 0 ? state.matches[state.current] : undefined
    lastQuery = state?.query ?? lastQuery
    element.hidden = true
    const transaction = view.state.tr.setMeta(findKey, { kind: 'close' } satisfies FindCommand)
    if (match) transaction.setSelection(TextSelection.create(transaction.doc, match.from, match.to))
    view.dispatch(transaction)
    // Esc leaves the reader on the hit, with the keyboard back on the page so the
    // next keystroke is writing rather than searching.
    if (match) reveal(match)
    view.focus()
  }

  function open(withReplace: boolean): void {
    if (!view) return
    const state = view.state
    const { from, to, empty } = state.selection
    const selected = empty ? '' : state.doc.textBetween(from, to, '\n')
    // Only a selection inside one block can be a query: a query never crosses a
    // paragraph, so a multi-block selection is left to the previous search.
    const query = selected && !selected.includes('\n') ? selected : lastQuery
    lastQuery = query
    input.value = query
    if (withReplace) second.hidden = false
    element.hidden = false
    place()
    const matches = query ? findMatches(state.doc, query) : []
    const current = indexAtOrAfter(matches, from)
    dispatchSet(query, matches, current)
    sync()
    input.focus()
    input.select()
    if (current >= 0) reveal(matches[current])
  }

  /**
   * ⌘F with the keyboard on the page's own chrome.
   *
   * ProseMirror only sees keys typed into the page itself, so a reader who just
   * arrived in the manuscript (focus on the row they clicked, or nowhere) would
   * press ⌘F into a void. The document listens for that case too. A field in
   * another pane — the manuscript's conversation above all — keeps its own ⌘F,
   * and a key the editor already answered is left alone.
   */
  function onGlobalKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return
    if (!event.metaKey || event.ctrlKey || event.shiftKey) return
    if (event.key.toLowerCase() !== 'f' && event.code !== 'KeyF') return
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      !ctx.root.contains(active) &&
      (active.isContentEditable ||
        active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.tagName === 'SELECT')
    ) {
      return
    }
    event.preventDefault()
    open(event.altKey)
  }
  document.addEventListener('keydown', onGlobalKeyDown)

  input.addEventListener('input', () => {
    if (!view) return
    lastQuery = input.value
    search(input.value, view.state.selection.from)
  })

  previous.addEventListener('click', () => step(-1))
  next.addEventListener('click', () => step(1))
  closeButton.addEventListener('click', close)
  replace.addEventListener('click', replaceOne)
  replaceAll.addEventListener('click', replaceEvery)

  element.addEventListener('keydown', (event) => {
    // ⌥⌘F while the reader is typing in the field: the replacement row is about
    // this same search, so the key the editor answers must answer here too.
    if (event.metaKey && !event.ctrlKey && !event.shiftKey && (event.key.toLowerCase() === 'f' || event.code === 'KeyF')) {
      event.preventDefault()
      open(event.altKey)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (event.key !== 'Enter') return
    // Only the fields: a button under the caret keeps its own Enter.
    if (event.target !== input && event.target !== replacement) return
    event.preventDefault()
    if (event.target === replacement) replaceOne()
    else step(event.shiftKey ? -1 : 1)
  })

  return {
    element,
    attach(editorView) {
      view = editorView
    },
    isOpen() {
      return !element.hidden
    },
    open,
    close,
    sync,
    destroy() {
      observer.disconnect()
      document.removeEventListener('keydown', onGlobalKeyDown)
      element.remove()
    }
  }
}

/**
 * The bar's state, its decorations and the keys that open and close it.
 *
 * `⌘F` / `⌥⌘F` are read from `event.code` as well as `event.key`: on macOS the
 * Option key turns F into `ƒ`, so a binding written only against the character
 * opens the replacement row on the wrong key or not at all.
 *
 * Esc inside the page closes the bar and leaves the selection on the hit; Esc
 * inside the bar is handled by the bar itself. The plugin is added after the
 * text group's own plugins, so a caret inside a footnote still gets its Esc
 * first.
 */
export function findPlugin(bar: FindBar): Plugin<FindState> {
  return new Plugin<FindState>({
    key: findKey,
    state: {
      init: emptyState,
      apply(tr, previous) {
        const command = tr.getMeta(findKey) as FindCommand | undefined
        if (command?.kind === 'close') return emptyState()
        if (command?.kind === 'set') {
          return {
            query: command.query,
            matches: command.matches,
            current: command.current,
            // The positions were read from the document this command applies to.
            decorations: decorate(tr.doc, command.matches, command.current)
          }
        }
        if (!tr.docChanged || !previous.query) return previous
        // The document changed elsewhere: the same query, new coordinates.
        const matches = findMatches(tr.doc, previous.query)
        const current = Math.min(previous.current, matches.length - 1)
        return {
          query: previous.query,
          matches,
          current,
          decorations: decorate(tr.doc, matches, current)
        }
      }
    },
    props: {
      decorations(state) {
        return findKey.getState(state)?.decorations ?? null
      },
      handleKeyDown(_view, event) {
        if (event.key === 'Escape') {
          if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return false
          if (!bar.isOpen()) return false
          event.preventDefault()
          bar.close()
          return true
        }
        if (!event.metaKey || event.ctrlKey || event.shiftKey) return false
        const letter = event.key.toLowerCase()
        if (letter !== 'f' && event.code !== 'KeyF') return false
        event.preventDefault()
        bar.open(event.altKey)
        return true
      }
    },
    view(editorView) {
      bar.attach(editorView)
      return {
        update() {
          // A document change from elsewhere (undo, a suggestion accepted) can
          // move the hits without the bar having dispatched anything.
          bar.sync()
        }
      }
    }
  })
}
