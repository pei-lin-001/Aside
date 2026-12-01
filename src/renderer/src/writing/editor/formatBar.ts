/**
 * The format bar above the sheet, and the table strip inside it.
 *
 * It is plain DOM, not React: the editor owns one ProseMirror view and its
 * chrome is updated from that view's dispatch loop, which is the case where a
 * hand-written element is simpler than a second reconciler.
 *
 * Three rules shape it:
 *
 * - every control is a real `<button>` (or `<select>`), so keyboard, focus and
 *   screen readers work without extra code;
 * - `mousedown` is cancelled on the buttons, because taking focus away from the
 *   document would collapse the selection the command is about to act on. The
 *   select is the exception — it needs focus to open — so the editor restores
 *   the selection after a heading level is chosen;
 * - every surface that opens from the bar is placed by `floating.ts`, on `body`,
 *   so it is never clipped by the bar, never scrolls with the sheet and never
 *   covers the passage it describes.
 */
import { ICONS, type IconName } from '../../icons/icons.ts'
import { attachPanel, paneBounds } from './floating.ts'
import type { ReviewList } from './review.ts'

export type BarAction =
  | 'bold'
  | 'italic'
  | 'sup'
  | 'sub'
  | 'code'
  | 'list-bullet'
  | 'list-ordered'
  | 'blockquote'
  | 'table'
  | 'image'
  | 'formula'
  | 'footnote'
  | 'cite'
  | 'cross-ref'
  | 'suggest'

export type TableAction =
  | 'row-add'
  | 'row-remove'
  | 'column-add'
  | 'column-remove'
  | 'cell-merge'
  | 'cell-split'
  | 'delete'

export interface BarState {
  marks: Record<'bold' | 'italic' | 'sup' | 'sub' | 'code', boolean>
  /** The block style at the caret: 0 is body text, 1–3 are heading levels. */
  heading: number
  recording: boolean
  canCite: boolean
  /** How many suggestions are pending, for the 审阅 button's badge. */
  pendingSuggestions: number
}

export interface FormatBar {
  element: HTMLElement
  setState(state: BarState): void
  /** Shows the cross-reference list under its button; `onPick` gets the object id. */
  openCrossRefs(entries: Array<{ id: string; label: string }>, onPick: (id: string) => void): void
  closePopover(): void
  /** The table strip is only shown while the caret is in a table. */
  setTableVisible(visible: boolean): void
  /**
   * Removes the listeners and surfaces the bar owns.
   *
   * The bar lives as long as the editor, so its outside-click and Esc handlers
   * have exactly one thing to do on teardown: stop being attached. Without this
   * a destroyed editor keeps closing popovers that no longer exist.
   */
  destroy(): void
}

interface BarOptions {
  onAction(action: BarAction): void
  onHeading(level: number): void
  onTable(action: TableAction): void
  /** The pane the bar's surfaces are clamped to. */
  scroller: HTMLElement
  /** The review list, which the bar's 审阅 button opens. */
  review: ReviewList
}

/**
 * The label each button carries: a name plus its shortcut, never a sentence.
 * The same string is the `data-name` (the delayed hover tip), the `aria-label`
 * and — through CSS — nothing else, so there is one place to keep true.
 */
const LABELS: Record<BarAction, string> = {
  bold: '加粗 ⌘B',
  italic: '斜体 ⌘I',
  sup: '上标',
  sub: '下标',
  code: '代码 ⌘`',
  'list-bullet': '无序列表 ⇧⌘8',
  'list-ordered': '有序列表 ⇧⌘7',
  blockquote: '引文块 ⇧⌘.',
  table: '表格',
  image: '图片',
  formula: '公式',
  footnote: '脚注',
  cite: '引用文献',
  'cross-ref': '交叉引用',
  suggest: '建议模式'
}

/** The paragraph styles, by the names the document itself uses. */
const STYLES: Array<{ level: number; label: string; shortcut: string }> = [
  { level: 0, label: '正文', shortcut: '⌥⌘0' },
  { level: 1, label: '标题 1', shortcut: '⌥⌘1' },
  { level: 2, label: '标题 2', shortcut: '⌥⌘2' },
  { level: 3, label: '标题 3', shortcut: '⌥⌘3' }
]

const TABLE_LABELS: Record<TableAction, { icon: IconName; label: string }> = {
  'row-add': { icon: 'row-add', label: '加一行' },
  'row-remove': { icon: 'row-remove', label: '删一行' },
  'column-add': { icon: 'column-add', label: '加一列' },
  'column-remove': { icon: 'column-remove', label: '删一列' },
  'cell-merge': { icon: 'cell-merge', label: '合并单元格' },
  'cell-split': { icon: 'cell-split', label: '拆分单元格' },
  delete: { icon: 'trash', label: '删除表格' }
}

/** One glyph on the shared 24-grid pen; `icons.ts` supplies only the shapes. */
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

function button(name: IconName, label: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = 'we-bar-button'
  // A delayed name from `HoverNames`, carrying the shortcut the label already
  // holds; a native title opens in a frame and cannot be styled.
  element.dataset.name = label
  element.setAttribute('aria-label', label)
  element.append(icon(name))
  // Keeping focus in the document is what makes a formatting button feel like a
  // word processor's: the selection survives the click.
  element.addEventListener('mousedown', (event) => event.preventDefault())
  element.addEventListener('click', onClick)
  return element
}

function group(...children: HTMLElement[]): HTMLElement {
  const wrap = document.createElement('div')
  wrap.className = 'we-bar-group'
  wrap.append(...children)
  return wrap
}

export function createFormatBar(options: BarOptions): FormatBar {
  const root = document.createElement('div')
  root.className = 'we-bar'

  // --- paragraph style -----------------------------------------------------
  // A menu, not a bare "H1" glyph: the button reads the block's current style,
  // which is the thing the author is choosing. Fixed width so switching between
  // 正文 and 标题 3 never shifts the buttons beside it.
  const styleWrap = document.createElement('div')
  styleWrap.className = 'we-bar-style'
  const styleButton = document.createElement('button')
  styleButton.type = 'button'
  styleButton.className = 'we-bar-style-button'
  styleButton.setAttribute('aria-haspopup', 'menu')
  styleButton.setAttribute('aria-expanded', 'false')
  const styleLabel = document.createElement('span')
  styleLabel.className = 'we-bar-style-label'
  styleLabel.textContent = STYLES[0].label
  styleButton.append(styleLabel, icon('chevron'))
  styleButton.addEventListener('mousedown', (event) => event.preventDefault())
  styleWrap.append(styleButton)

  const styleMenu = document.createElement('div')
  styleMenu.className = 'we-menu'
  styleMenu.setAttribute('role', 'menu')
  styleMenu.hidden = true
  // The items are kept, not re-queried: `setState` runs on every transaction,
  // and a document-wide query per keystroke to tick four rows is waste.
  const styleItems: HTMLButtonElement[] = []
  for (const style of STYLES) {
    const item = document.createElement('button')
    item.type = 'button'
    item.className = 'we-menu-item'
    item.setAttribute('role', 'menuitemradio')
    item.dataset.level = String(style.level)
    const text = document.createElement('span')
    text.className = 'we-menu-text'
    text.textContent = style.label
    const hint = document.createElement('span')
    hint.className = 'we-menu-hint'
    hint.textContent = style.shortcut
    item.append(text, hint)
    item.addEventListener('mousedown', (event) => event.preventDefault())
    item.addEventListener('click', () => {
      styleMenu.hidden = true
      styleButton.setAttribute('aria-expanded', 'false')
      options.onHeading(style.level)
    })
    styleItems.push(item)
    styleMenu.append(item)
  }
  document.body.append(styleMenu)
  const stylePanel = attachPanel(styleMenu, () => styleButton.getBoundingClientRect(), () => ({
    bounds: paneBounds(options.scroller, root.getBoundingClientRect().bottom),
    align: 'start',
    maxHeight: 320
  }))
  styleMenu.hidden = true
  styleButton.addEventListener('click', () => {
    const open = styleMenu.hidden
    if (open) {
      stylePanel.show()
      styleButton.setAttribute('aria-expanded', 'true')
      styleItems.find((item) => Number(item.dataset.level) === currentLevel)?.focus()
    } else {
      stylePanel.hide()
      styleButton.setAttribute('aria-expanded', 'false')
    }
  })

  const markButtons = {
    bold: button('bold', LABELS.bold, () => options.onAction('bold')),
    italic: button('italic', LABELS.italic, () => options.onAction('italic')),
    sup: button('superscript', LABELS.sup, () => options.onAction('sup')),
    sub: button('subscript', LABELS.sub, () => options.onAction('sub')),
    code: button('code', LABELS.code, () => options.onAction('code'))
  }
  const blockButtons = [
    button('list-bullet', LABELS['list-bullet'], () => options.onAction('list-bullet')),
    button('list-ordered', LABELS['list-ordered'], () => options.onAction('list-ordered')),
    button('quote', LABELS.blockquote, () => options.onAction('blockquote'))
  ]
  const objectButtons = [
    button('table', LABELS.table, () => options.onAction('table')),
    button('image', LABELS.image, () => options.onAction('image')),
    button('formula', LABELS.formula, () => options.onAction('formula')),
    button('footnote', LABELS.footnote, () => options.onAction('footnote'))
  ]
  const citeButton = button('cite', LABELS.cite, () => options.onAction('cite'))
  // The editor builds the list and calls `openCrossRefs`; the button only asks
  // for it, so there is one place that knows which objects are referenceable.
  const crossRefButton = button('cross-ref', LABELS['cross-ref'], () => options.onAction('cross-ref'))

  const suggestButton = button('suggest', LABELS['suggest'], () => options.onAction('suggest'))
  suggestButton.classList.add('is-toggle')

  // --- review --------------------------------------------------------------
  const reviewButton = button('review', '审阅', () => openReview())
  reviewButton.classList.add('is-toggle')
  const reviewBadge = document.createElement('span')
  reviewBadge.className = 'we-bar-badge'
  reviewButton.append(reviewBadge)
  reviewButton.setAttribute('aria-haspopup', 'dialog')

  const reviewSurface = document.createElement('div')
  reviewSurface.className = 'we-menu we-menu-review'
  reviewSurface.setAttribute('role', 'dialog')
  reviewSurface.append(options.review.element)
  reviewSurface.hidden = true
  document.body.append(reviewSurface)
  const reviewPanel = attachPanel(reviewSurface, () => reviewButton.getBoundingClientRect(), () => ({
    bounds: paneBounds(options.scroller, root.getBoundingClientRect().bottom),
    // Aligned to the left edge of its own button, like the other two menus: a
    // row of controls above a page reads best when each menu starts where its
    // button does. The placement then pulls it back inside the pane, which is
    // what keeps a right-hand button's menu from overhanging the edge.
    align: 'start',
    maxHeight: Math.round(window.innerHeight * 0.6)
  }))
  reviewSurface.hidden = true

  function openReview(): void {
    if (reviewSurface.hidden) {
      if (!options.review.count()) return
      reviewPanel.show()
      reviewButton.setAttribute('aria-expanded', 'true')
    } else {
      closeReview()
    }
  }
  function closeReview(): void {
    if (reviewSurface.hidden) return
    reviewPanel.hide()
    reviewButton.setAttribute('aria-expanded', 'false')
  }

  root.append(
    group(styleWrap),
    group(...Object.values(markButtons)),
    group(...blockButtons),
    group(...objectButtons),
    group(citeButton, crossRefButton, suggestButton, reviewButton)
  )

  // --- table strip ---------------------------------------------------------
  const strip = document.createElement('div')
  strip.className = 'we-table-bar'
  for (const [action, { icon: iconName, label }] of Object.entries(TABLE_LABELS) as Array<
    [TableAction, { icon: IconName; label: string }]
  >) {
    const element = button(iconName, label, () => options.onTable(action))
    if (action === 'delete') element.classList.add('is-danger')
    strip.append(element)
  }
  root.append(strip)

  // --- cross-reference list ------------------------------------------------
  // A surface of its own, on `body`, placed by the same function as the two
  // above: the bar is a flex row, and a child of it would be clipped by it.
  const popover = document.createElement('div')
  popover.className = 'we-menu we-menu-list'
  popover.setAttribute('role', 'dialog')
  popover.hidden = true
  document.body.append(popover)
  const popoverPanel = attachPanel(popover, () => crossRefButton.getBoundingClientRect(), () => ({
    bounds: paneBounds(options.scroller, root.getBoundingClientRect().bottom),
    align: 'start',
    maxHeight: 320
  }))
  popover.hidden = true

  function close(): void {
    if (popover.hidden) return
    popoverPanel.hide()
    popover.replaceChildren()
  }

  let currentLevel = 0

  const bar: FormatBar = {
    element: root,
    setState(state) {
      for (const [name, element] of Object.entries(markButtons)) {
        element.classList.toggle('is-active', state.marks[name as keyof typeof state.marks])
      }
      currentLevel = state.heading
      styleLabel.textContent = STYLES[state.heading]?.label ?? STYLES[0].label
      styleWrap.classList.toggle('is-heading', state.heading > 0)
      for (const item of styleItems) {
        const checked = Number(item.dataset.level) === state.heading
        item.setAttribute('aria-checked', String(checked))
        item.classList.toggle('is-checked', checked)
      }
      suggestButton.classList.toggle('is-active', state.recording)
      citeButton.disabled = !state.canCite
      reviewButton.disabled = state.pendingSuggestions === 0
      reviewBadge.textContent = state.pendingSuggestions ? String(state.pendingSuggestions) : ''
      reviewButton.classList.toggle('has-count', state.pendingSuggestions > 0)
      reviewButton.classList.toggle('is-active', state.pendingSuggestions > 0 && !reviewSurface.hidden)
    },
    openCrossRefs(entries, onPick) {
      close()
      if (!entries.length) {
        const empty = document.createElement('div')
        empty.className = 'we-menu-empty'
        // An empty state, not an explanation: it says what is absent, the same
        // kind of statement as the count line above a list.
        empty.textContent = '无可引用对象'
        popover.append(empty)
      }
      for (const entry of entries) {
        const item = document.createElement('button')
        item.type = 'button'
        item.className = 'we-menu-item'
        item.textContent = entry.label
        item.addEventListener('click', () => {
          close()
          onPick(entry.id)
        })
        popover.append(item)
      }
      popoverPanel.show()
    },
    closePopover() {
      close()
      stylePanel.hide()
      styleButton.setAttribute('aria-expanded', 'false')
      closeReview()
    },
    setTableVisible(visible) {
      strip.classList.toggle('is-visible', visible)
    },
    destroy() {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      popoverPanel.destroy()
      stylePanel.destroy()
      reviewPanel.destroy()
      popover.remove()
      styleMenu.remove()
      reviewSurface.remove()
    }
  }

  // Clicking elsewhere, or Esc, closes whatever the bar opened — the same rule
  // the rest of the app follows for a floating surface.
  function onPointerDown(event: MouseEvent): void {
    const target = event.target as Node
    if (!styleMenu.hidden && !styleMenu.contains(target) && !styleWrap.contains(target)) {
      stylePanel.hide()
      styleButton.setAttribute('aria-expanded', 'false')
    }
    if (!popover.hidden && !popover.contains(target) && !crossRefButton.contains(target)) close()
    if (!reviewSurface.hidden && !reviewSurface.contains(target) && !reviewButton.contains(target)) closeReview()
  }
  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (!styleMenu.hidden) {
        event.stopPropagation()
        stylePanel.hide()
        styleButton.setAttribute('aria-expanded', 'false')
        return
      }
      if (!popover.hidden) {
        event.stopPropagation()
        close()
        return
      }
      if (!reviewSurface.hidden) {
        event.stopPropagation()
        closeReview()
      }
      return
    }
    // The menus close on any click, so a keyboard walk through them has to be
    // able to leave as well.
    if (event.key === 'Tab' && !styleMenu.hidden) {
      stylePanel.hide()
      styleButton.setAttribute('aria-expanded', 'false')
    }
  }
  document.addEventListener('mousedown', onPointerDown)
  document.addEventListener('keydown', onKeyDown)

  // The editor reports what an item does, not how it is drawn: a chosen style
  // is an `onHeading`, whether it came from the menu or a shortcut.
  return bar
}
