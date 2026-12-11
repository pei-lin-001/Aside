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
 *
 * The row is one line, left to right: 样式 · 加粗 斜体 上标 下标 · 对齐 · 缩进 ·
 * 列表 引文 · 插入 · 建议模式 审阅. The insertions live in one 插入 menu rather
 * than as five buttons of their own: the audit (`docs/plan/writing-friction.md`,
 * 12 and 19) found 引用文献 already folded into 更多 at 1280, and a menu of
 * insertions is what buys that width back. Which groups may fold, and in what
 * order, is `nav/fold.ts`'s answer; this file only applies it.
 */
import { ICONS, type IconName } from '../../icons/icons.ts'
import { attachPanel, paneBounds } from './floating.ts'
import type { LayoutInfo } from './layout/commands.ts'
import { foldedParts, ROW_ORDER, type FoldId, type FoldPart } from './nav/fold.ts'
import { NAV_GLYPHS, type NavGlyph } from './nav/glyphs.ts'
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
  | 'formula-inline'
  | 'page-break'
  | 'footnote'
  | 'cite'
  | 'cross-ref'
  | 'toc'
  | 'suggest'
  | 'align-justify'
  | 'align-left'
  | 'align-center'
  | 'align-right'
  | 'indent-first'
  | 'indent-increase'
  | 'indent-decrease'

export type TableAction =
  | 'row-add'
  | 'row-remove'
  | 'column-add'
  | 'column-remove'
  | 'cell-merge'
  | 'cell-split'
  | 'delete'

/** The four paragraph alignments, by the command each one runs. */
export type BarAlign = 'justify' | 'left' | 'center' | 'right'

export interface BarState {
  marks: Record<'bold' | 'italic' | 'sup' | 'sub' | 'code', boolean>
  /** The block style at the caret: 0 is body text, 1–3 are heading levels. */
  heading: number
  /** The caret is on the manuscript's title line. */
  onTitle: boolean
  /** 文稿标题 is offered: the caret is in the document's first block and the document has no title yet. */
  canSetTitle: boolean
  /** The caret is in a heading, so its 编号 can be switched. */
  onHeading: boolean
  /** That heading is numbered; only meaningful when `onHeading`. */
  headingNumbered: boolean
  /** A table of contents exists, so the item is disabled. */
  hasToc: boolean
  recording: boolean
  canCite: boolean
  /** How many suggestions are pending, for the 审阅 button's badge. */
  pendingSuggestions: number
  /**
   * The layout at the caret: alignment, the indents, and what kind of block the
   * caret is in (see `layoutAt` in `./layout/commands.ts`).
   *
   * Optional because a bar can be built and driven without a document behind it
   * (the unit tests, and any caller that only wants the row); absent, the bar
   * draws the paragraph case, which is the general one.
   */
  layout?: LayoutInfo | null
}

export interface FormatBar {
  element: HTMLElement
  setState(state: BarState): void
  /** Shows the cross-reference list under the 插入 menu; `onPick` gets the object id. */
  openCrossRefs(entries: Array<{ id: string; label: string }>, onPick: (id: string) => void): void
  /**
   * Opens the review list, which the 审阅 button owns.
   *
   * Exposed because the list is not the button's private thing: the export menu
   * offers `先审阅` on a manuscript with pending suggestions, and it has to be
   * the same list, at the same place, reached from somewhere else.
   */
  openReview(): void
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
  /**
   * Asked before `onAction` runs, for every item on the bar.
   *
   * The editor's feature groups (see `extensions.ts`) get the first say: a
   * group that returns `true` has done the work itself, and the bar runs
   * nothing. Absent, the bar behaves as it always has.
   */
  barActions?(action: BarAction): boolean
  onHeading(level: number): void
  /** 文稿标题: the first block becomes the title (only offered when `canSetTitle`). */
  onTitle(): void
  /** The 编号 checkbox in the heading part of the style menu. */
  onHeadingNumbered(numbered: boolean): void
  onTable(action: TableAction): void
  /** The pane the bar's surfaces are clamped to. */
  scroller: HTMLElement
  /** The review list, which the bar's 审阅 button opens. */
  review: ReviewList
}

/** A glyph from the shared set or from the nav group's own eight. */
type BarIcon = IconName | NavGlyph

/**
 * The label each button carries: a name plus its shortcut, never a sentence.
 * The same string is the `data-name` (the delayed hover tip) and the
 * `aria-label`, so there is one place to keep true.
 */
const LABELS = {
  bold: '加粗 ⌘B',
  italic: '斜体 ⌘I',
  sup: '上标',
  sub: '下标',
  'list-bullet': '无序列表 ⇧⌘8',
  'list-ordered': '有序列表 ⇧⌘7',
  blockquote: '引文块 ⇧⌘.',
  align: '对齐',
  'indent-decrease': '减少缩进 ⌘[',
  'indent-increase': '增加缩进 ⌘]',
  insert: '插入',
  suggest: '建议模式',
  review: '审阅',
  more: '更多'
} as const

/** The paragraph styles, by the names the document itself uses. */
const STYLES: Array<{ level: number; label: string; shortcut: string }> = [
  { level: 0, label: '正文', shortcut: '⌥⌘0' },
  { level: 1, label: '标题 1', shortcut: '⌥⌘1' },
  { level: 2, label: '标题 2', shortcut: '⌥⌘2' },
  { level: 3, label: '标题 3', shortcut: '⌥⌘3' }
]

/** The four alignments, as the menu names them and as the keys reach them. */
const ALIGN_OPTIONS: ReadonlyArray<{ align: BarAlign; action: BarAction; label: string; hint: string }> = [
  { align: 'justify', action: 'align-justify', label: '两端对齐', hint: '⇧⌘J' },
  { align: 'left', action: 'align-left', label: '左对齐', hint: '⇧⌘L' },
  { align: 'center', action: 'align-center', label: '居中', hint: '⇧⌘E' },
  { align: 'right', action: 'align-right', label: '右对齐', hint: '⇧⌘R' }
]

/**
 * The 插入 menu, in the order the reader meets them: the things that go in the
 * text, then the ones that point at something.
 *
 * 表格 is the bar's existing `table` action, so a group that replaces the plain
 * insert (the table group's grid picker) takes this row over too, through the
 * same `barActions` hook the button used.
 */
const INSERTS: ReadonlyArray<{ action: BarAction; icon: BarIcon; label: string; hint: string }> = [
  { action: 'image', icon: 'image', label: '图片', hint: '' },
  { action: 'table', icon: 'table', label: '表格', hint: '' },
  { action: 'formula', icon: 'formula', label: '公式', hint: '' },
  { action: 'formula-inline', icon: 'math-inline', label: '行内公式', hint: '' },
  { action: 'footnote', icon: 'footnote', label: '脚注', hint: '' },
  { action: 'cite', icon: 'cite', label: '引用文献', hint: '' },
  { action: 'cross-ref', icon: 'cross-ref', label: '交叉引用', hint: '' },
  { action: 'toc', icon: 'toc', label: '目录', hint: '' },
  { action: 'page-break', icon: 'page-break', label: '分页符', hint: '' }
]

/** Where the 插入 list changes kind, so the two runs do not read as one. */
const INSERT_BREAK_AFTER: ReadonlySet<BarAction> = new Set(['footnote'])

/**
 * The insertions that belong inside a line of text, and so have nowhere to go on
 * the title line: a title holds words, not objects.
 *
 * The editor refuses these at the caret as well (`INLINE_ACTIONS` in
 * `../index.ts`); the menu says so first, because a row that is offered and then
 * does nothing reads as a broken menu.
 */
const TITLE_BLOCKED: ReadonlySet<BarAction> = new Set(['footnote', 'cite', 'cross-ref', 'formula'])

const TABLE_LABELS: Record<TableAction, { icon: IconName; label: string }> = {
  'row-add': { icon: 'row-add', label: '加一行' },
  'row-remove': { icon: 'row-remove', label: '删一行' },
  'column-add': { icon: 'column-add', label: '加一列' },
  'column-remove': { icon: 'column-remove', label: '删一列' },
  'cell-merge': { icon: 'cell-merge', label: '合并单元格' },
  'cell-split': { icon: 'cell-split', label: '拆分单元格' },
  delete: { icon: 'trash', label: '删除表格' }
}

/** The heading a folded part gets in the 更多 menu; empty means none. */
const PART_HEADING: Record<FoldId, string> = {
  'mark-sup': '格式',
  'mark-sub': '格式',
  align: '对齐',
  indent: '缩进',
  list: '格式',
  insert: '插入',
  table: '表格'
}

/** One glyph on the shared 24-grid pen; `icons.ts` supplies only the shapes. */
function icon(name: BarIcon): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.6')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'we-icon')
  svg.innerHTML = NAV_GLYPHS[name as NavGlyph] ?? ICONS[name as IconName]
  return svg
}

function button(name: BarIcon, label: string, onClick: () => void): HTMLButtonElement {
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

/** '加粗 ⌘B' → ['加粗', '⌘B']; a name without a shortcut stays whole. */
function splitLabel(label: string): [string, string] {
  const match = /^(.*\S)\s+([⌘⌥⇧⌃][^\s]*)$/.exec(label)
  return match ? [match[1], match[2]] : [label, '']
}

/**
 * One row of a menu: glyph, name, shortcut.
 *
 * A menu row is a button, not an anchor with a click handler, so Tab reaches it
 * and Enter runs it. `mousedown` is cancelled for the same reason the bar's
 * buttons cancel it: the command about to run acts on the selection.
 *
 * The glyph is either a name from the two icon sets or, for a row that stands
 * for a bar button, that button's own drawn `<svg>`: a folded control keeps its
 * shape, so the reader recognises it in the menu.
 */
function menuRow(glyph: Node | BarIcon | null, label: string, hint: string, run: () => void): HTMLButtonElement {
  const item = document.createElement('button')
  item.type = 'button'
  item.className = 'we-menu-item'
  item.setAttribute('role', 'menuitem')
  if (typeof glyph === 'string') item.append(icon(glyph))
  else if (glyph) item.append(glyph)
  const text = document.createElement('span')
  text.className = 'we-menu-text'
  text.textContent = label
  item.append(text)
  if (hint) {
    const shortcut = document.createElement('span')
    shortcut.className = 'we-menu-hint'
    shortcut.textContent = hint
    item.append(shortcut)
  }
  item.addEventListener('mousedown', (event) => event.preventDefault())
  item.addEventListener('click', run)
  return item
}

/**
 * The spare room a group needs before it comes back onto the row.
 *
 * Two grid steps, so the decision is not made by a single pixel: a badge, a
 * disabled item or a longer style label changes the row by one or two, and the
 * control must not move between the row and 更多 while the reader types.
 */
const FOLD_SLACK = 16

export function createFormatBar(options: BarOptions): FormatBar {
  const root = document.createElement('div')
  root.className = 'we-bar'
  root.setAttribute('data-landmark', 'toolbar')

  // Every item on the row goes through here rather than calling `onAction`
  // directly: one place where the groups are asked first.
  function runAction(action: BarAction): void {
    if (options.barActions?.(action)) return
    options.onAction(action)
  }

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
  // `we-menu-style`: the rows keep a mark column whether or not they are ticked,
  // so 编号 does not shift sideways the moment it is switched on.
  styleMenu.className = 'we-menu we-menu-style'
  styleMenu.setAttribute('data-landmark', 'popover')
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
      closeStyle()
      options.onHeading(style.level)
    })
    styleItems.push(item)
    styleMenu.append(item)
  }

  // 文稿标题: the way in for a manuscript written before the title node existed.
  // It acts on the first block, not on the block under the caret, so it is only
  // offered while the caret is in that block. The root always has a title in a
  // document that has one, so a labelled menu row is how this one appears.
  const titleItem = document.createElement('button')
  titleItem.type = 'button'
  titleItem.className = 'we-menu-item'
  titleItem.setAttribute('role', 'menuitem')
  titleItem.dataset.titleItem = 'true'
  const titleText = document.createElement('span')
  titleText.className = 'we-menu-text'
  titleText.textContent = '文稿标题'
  titleItem.append(titleText)
  titleItem.addEventListener('mousedown', (event) => event.preventDefault())
  titleItem.addEventListener('click', () => {
    // On the title line the row is the current style, not a way in: it neither
    // closes the menu nor asks for a title that exists.
    if (titleItem.disabled) return
    closeStyle()
    options.onTitle()
  })
  const titleSeparator = document.createElement('div')
  titleSeparator.className = 'we-menu-sep'
  const numberingSeparator = document.createElement('div')
  numberingSeparator.className = 'we-menu-sep'

  // 编号: a checkbox on the heading at the caret. Off is 摘要 / 参考文献 / 致谢 —
  // sections that stand outside the count.
  const numberingItem = document.createElement('button')
  numberingItem.type = 'button'
  numberingItem.className = 'we-menu-item'
  numberingItem.setAttribute('role', 'menuitemcheckbox')
  numberingItem.dataset.numberingItem = 'true'
  const numberingText = document.createElement('span')
  numberingText.className = 'we-menu-text'
  numberingText.textContent = '编号'
  numberingItem.append(numberingText)
  numberingItem.addEventListener('mousedown', (event) => event.preventDefault())
  numberingItem.addEventListener('click', () => {
    // The menu stays open: switching 编号 off and seeing the heading lose its
    // number is one decision, and closing would hide the result behind a click.
    options.onHeadingNumbered(!currentNumbered)
  })
  styleMenu.append(titleSeparator, titleItem, numberingSeparator, numberingItem)
  document.body.append(styleMenu)

  function closeStyle(): void {
    stylePanel.hide()
    styleButton.setAttribute('aria-expanded', 'false')
  }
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
      setOrigin(styleMenu, styleButton)
      styleButton.setAttribute('aria-expanded', 'true')
      styleItems.find((item) => Number(item.dataset.level) === currentLevel)?.focus()
    } else {
      closeStyle()
    }
  })

  // --- marks ---------------------------------------------------------------
  // 加粗 and 斜体 are the two the author presses while writing, so they never
  // leave the row. 上标 and 下标 are trailing marks of the same group and fold
  // from the right when the row runs out of room.
  const boldButton = button('bold', LABELS.bold, () => runAction('bold'))
  const italicButton = button('italic', LABELS.italic, () => runAction('italic'))
  const supButton = button('superscript', LABELS.sup, () => runAction('sup'))
  const subButton = button('subscript', LABELS.sub, () => runAction('sub'))

  // --- alignment -----------------------------------------------------------
  // One button whose glyph is the alignment at the caret. Word and Pages both
  // show a single control here rather than four; the four commands stay one
  // press away in its menu.
  const alignButton = button('align-justify', LABELS.align, () => toggleAlign())
  alignButton.classList.add('we-bar-align')
  alignButton.setAttribute('aria-haspopup', 'menu')
  alignButton.setAttribute('aria-expanded', 'false')

  const alignMenu = document.createElement('div')
  alignMenu.className = 'we-menu we-menu-align'
  alignMenu.setAttribute('data-landmark', 'popover')
  alignMenu.setAttribute('role', 'menu')
  alignMenu.hidden = true
  const alignRows: Array<{ align: BarAlign; element: HTMLButtonElement }> = []
  for (const option of ALIGN_OPTIONS) {
    const item = menuRow(iconForAlign(option.align), option.label, option.hint, () => {
      closeAlign()
      runAction(option.action)
    })
    item.setAttribute('role', 'menuitemradio')
    item.dataset.align = option.align
    alignRows.push({ align: option.align, element: item })
    alignMenu.append(item)
  }
  const alignSeparator = document.createElement('div')
  alignSeparator.className = 'we-menu-sep'
  // 首行缩进: a switch, not a choice among four, which is why it sits below the
  // rule. On a picture, a table or an equation it has no meaning and is gone.
  const indentFirstRow = menuRow(icon('indent-first'), '首行缩进', '', () => {
    closeAlign()
    runAction('indent-first')
  })
  indentFirstRow.setAttribute('role', 'menuitemcheckbox')
  indentFirstRow.dataset.indentFirst = 'true'
  alignMenu.append(alignSeparator, indentFirstRow)
  document.body.append(alignMenu)

  const alignPanel = attachPanel(alignMenu, () => alignButton.getBoundingClientRect(), () => ({
    bounds: paneBounds(options.scroller, root.getBoundingClientRect().bottom),
    align: 'start',
    maxHeight: 320
  }))
  alignMenu.hidden = true

  function iconForAlign(align: BarAlign): BarIcon {
    return `align-${align}` as BarIcon
  }

  function closeAlign(): void {
    if (alignMenu.hidden) return
    alignPanel.hide()
    alignButton.setAttribute('aria-expanded', 'false')
  }

  function toggleAlign(): void {
    if (alignMenu.hidden) {
      syncAlign()
      alignPanel.show()
      setOrigin(alignMenu, alignButton)
      alignButton.setAttribute('aria-expanded', 'true')
    } else {
      closeAlign()
    }
  }

  /** The menu follows the block at the caret, so it is refreshed with the state. */
  function syncAlign(): void {
    const layout = layoutOf(currentState)
    const object = isObjectBlock(layout)
    const align = effectiveAlign(layout)
    for (const row of alignRows) {
      // 两端对齐 has no meaning for a picture, a table or an equation: those three
      // are placed left, centred or right.
      row.element.hidden = object && row.align === 'justify'
      const checked = row.align === align
      row.element.setAttribute('aria-checked', String(checked))
      row.element.classList.toggle('is-checked', checked)
    }
    indentFirstRow.hidden = object
    alignSeparator.hidden = object
    const first = layout.indentFirst === true
    indentFirstRow.setAttribute('aria-checked', String(first))
    indentFirstRow.classList.toggle('is-checked', first)
    alignButton.replaceChildren(icon(iconForAlign(align)))
  }

  // --- indents -------------------------------------------------------------
  // Two steps, the way Word's ruler buttons work: one two-hanzi step wider or
  // narrower. In a list item ⌘[ and ⌘] are 降级/升级 (the text group's keys win
  // first), so these two act on body text and in a table cell.
  const indentDecrease = button('indent-decrease', LABELS['indent-decrease'], () =>
    runAction('indent-decrease')
  )
  const indentIncrease = button('indent-increase', LABELS['indent-increase'], () =>
    runAction('indent-increase')
  )

  // --- lists and a quotation ----------------------------------------------
  const blockButtons = [
    button('list-bullet', LABELS['list-bullet'], () => runAction('list-bullet')),
    button('list-ordered', LABELS['list-ordered'], () => runAction('list-ordered')),
    button('quote', LABELS.blockquote, () => runAction('blockquote'))
  ]

  // --- insertions ----------------------------------------------------------
  // One menu for everything that puts something into the page. The button is a
  // single glyph: five buttons of their own took the room this menu gives back,
  // and the audit found them folded at 1280.
  const insertButton = button('plus', LABELS.insert, () => toggleInsert())
  insertButton.classList.add('we-bar-insert')
  insertButton.setAttribute('aria-haspopup', 'menu')
  insertButton.setAttribute('aria-expanded', 'false')

  const insertMenu = document.createElement('div')
  insertMenu.className = 'we-menu we-menu-insert'
  insertMenu.setAttribute('data-landmark', 'popover')
  insertMenu.setAttribute('role', 'menu')
  insertMenu.hidden = true
  const insertRows = new Map<BarAction, HTMLButtonElement>()
  for (const item of INSERTS) {
    const row = menuRow(item.icon, item.label, item.hint, () => {
      closeInsert()
      // The row runs the same action the button would: one implementation, and
      // a group that takes the action over takes it over here too.
      runAction(item.action)
    })
    // A stable handle for tooling (a menu row's visible text is its name, and
    // two rows can share a word): the debug bridge reaches 引用文献 by action.
    row.dataset.insert = item.action
    insertRows.set(item.action, row)
    insertMenu.append(row)
    if (INSERT_BREAK_AFTER.has(item.action)) {
      const separator = document.createElement('div')
      separator.className = 'we-menu-sep'
      insertMenu.append(separator)
    }
  }
  document.body.append(insertMenu)

  const insertPanel = attachPanel(insertMenu, () => anchorFor(insertButton).getBoundingClientRect(), () => ({
    bounds: paneBounds(options.scroller, root.getBoundingClientRect().bottom),
    // The button sits in the right half of the row: the menu grows left from its
    // right edge, so its longer rows stay on the paper.
    align: 'end',
    maxHeight: 360
  }))
  insertMenu.hidden = true

  function closeInsert(): void {
    if (insertMenu.hidden) return
    insertPanel.hide()
    insertButton.setAttribute('aria-expanded', 'false')
  }

  function toggleInsert(): void {
    if (insertMenu.hidden) {
      syncInsert()
      insertPanel.show()
      setOrigin(insertMenu, anchorFor(insertButton))
      insertButton.setAttribute('aria-expanded', 'true')
    } else {
      closeInsert()
    }
  }

  /**
   * 引用文献 without a library to pick from, a second 目录, and the insertions
   * that cannot land in the title line are drawn unavailable.
   */
  function syncInsert(): void {
    for (const [action, row] of insertRows) {
      const onTitle = currentState.onTitle === true && TITLE_BLOCKED.has(action)
      const unavailable =
        action === 'cite' ? !currentState.canCite : action === 'toc' ? currentState.hasToc === true : false
      row.disabled = onTitle || unavailable
    }
  }

  // --- suggestions and the review list ------------------------------------
  const suggestButton = button('suggest', LABELS.suggest, () => runAction('suggest'))
  suggestButton.classList.add('is-toggle')

  const reviewButton = button('review', LABELS.review, () => openReview())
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
  const reviewPanel = attachPanel(reviewSurface, () => anchorFor(reviewButton).getBoundingClientRect(), () => ({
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
      setOrigin(reviewSurface, anchorFor(reviewButton))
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

  // The row's order. Each group is one unit for the separator rule (see
  // `nav/nav.css`); the ones in `partElements` can also leave it.
  const styleGroup = group(styleWrap)
  const markGroup = group(boldButton, italicButton, supButton, subButton)
  const alignGroup = group(alignButton)
  const indentGroup = group(indentDecrease, indentIncrease)
  const blockGroup = group(...blockButtons)
  const insertGroup = group(insertButton)
  const tailGroup = group(suggestButton, reviewButton)

  // --- table strip ---------------------------------------------------------
  const strip = document.createElement('div')
  strip.className = 'we-table-bar'
  const stripButtons: HTMLButtonElement[] = []
  for (const [action, { icon: iconName, label }] of Object.entries(TABLE_LABELS) as Array<
    [TableAction, { icon: IconName; label: string }]
  >) {
    const element = button(iconName, label, () => options.onTable(action))
    if (action === 'delete') element.classList.add('is-danger')
    stripButtons.push(element)
    strip.append(element)
  }

  // --- more ---------------------------------------------------------------
  // One row, always. What leaves it is decided by `foldedParts`; the menu lists
  // the parts that are gone, in the order they sit on the row, with the same
  // glyph and name the row would have shown, so a control does not change
  // identity by moving.
  const moreMenu = document.createElement('div')
  moreMenu.className = 'we-menu we-menu-more'
  moreMenu.setAttribute('data-landmark', 'popover')
  moreMenu.setAttribute('role', 'menu')
  moreMenu.hidden = true
  document.body.append(moreMenu)
  const moreButton = button('more', LABELS.more, () => (moreMenu.hidden ? openMore() : closeMore()))
  moreButton.setAttribute('aria-haspopup', 'menu')
  moreButton.setAttribute('aria-expanded', 'false')
  const moreWrap = document.createElement('div')
  moreWrap.className = 'we-bar-more'
  moreWrap.hidden = true
  moreWrap.append(moreButton)

  // The row is two segments: the formatting controls on the left, where the row
  // begins, and the mode switches (建议模式 / 审阅) on the right, flush with the
  // paper's right edge. Modes are not formatting — Pages keeps them in their own
  // place too — and it is the right segment that lets the head's last control
  // and the bar's last control end on one edge (see `nav/nav.css`).
  const leftSegment = document.createElement('div')
  leftSegment.className = 'we-bar-left'
  leftSegment.append(styleGroup, markGroup, alignGroup, indentGroup, blockGroup, insertGroup, strip, moreWrap)
  const rightSegment = document.createElement('div')
  rightSegment.className = 'we-bar-right'
  rightSegment.append(tailGroup)
  root.append(leftSegment, rightSegment)

  const morePanel = attachPanel(moreMenu, () => moreButton.getBoundingClientRect(), () => ({
    bounds: paneBounds(options.scroller, root.getBoundingClientRect().bottom),
    // Aligned by its right edge: the button is the row's last, so the menu
    // grows left and stays inside the paper.
    align: 'end',
    maxHeight: 360
  }))

  /**
   * The rows that stand for one folded part, in the order the part reads.
   *
   * A row that stands for a real button clicks that button, so the part has one
   * implementation whether it is reached from the row or from 更多. The menus
   * inside the row (对齐, 插入) are flattened: a menu cannot open a menu.
   */
  function rowsForPart(id: FoldId): HTMLButtonElement[] {
    switch (id) {
      case 'mark-sup':
        return [moreRowFor(supButton)]
      case 'mark-sub':
        return [moreRowFor(subButton)]
      case 'align': {
        // The same four choices as the menu on the row, flattened — a menu
        // cannot open a menu — and ticked, so this path says which one the caret
        // is on instead of leaving the reader to open the other menu to find out.
        const layout = layoutOf(currentState)
        const object = isObjectBlock(layout)
        const current = effectiveAlign(layout)
        const tick = (row: HTMLButtonElement, on: boolean): HTMLButtonElement => {
          row.setAttribute('role', 'menuitemradio')
          row.setAttribute('aria-checked', String(on))
          row.classList.toggle('is-checked', on)
          return row
        }
        const rows = ALIGN_OPTIONS.filter((option) => !object || option.align !== 'justify').map((option) => {
          const row = menuRow(iconForAlign(option.align), option.label, option.hint, () => {
            closeMore()
            runAction(option.action)
          })
          row.dataset.align = option.align
          return tick(row, option.align === current)
        })
        if (!object) {
          const first = menuRow(icon('indent-first'), '首行缩进', '', () => {
            closeMore()
            runAction('indent-first')
          })
          first.dataset.indentFirst = 'true'
          rows.push(tick(first, layout.indentFirst === true))
        }
        return rows
      }
      case 'indent':
        return [moreRowFor(indentDecrease), moreRowFor(indentIncrease)]
      case 'list':
        return blockButtons.map((element) => moreRowFor(element))
      case 'insert':
        return INSERTS.map((item) =>
          menuRow(item.icon, item.label, item.hint, () => {
            closeMore()
            runAction(item.action)
          })
        )
      case 'table':
        return stripButtons.map((element) => moreRowFor(element))
    }
  }

  /** A real bar button, as a menu row. */
  function moreRowFor(source: HTMLButtonElement): HTMLButtonElement {
    const [label, hint] = splitLabel(source.dataset.name ?? '')
    const glyph = source.querySelector('svg')?.cloneNode(true) ?? null
    const item = menuRow(glyph, label, hint, () => {
      closeMore()
      // The real button runs the action: one implementation, two places to
      // reach it.
      source.click()
    })
    item.disabled = source.disabled
    if (source.classList.contains('is-danger')) item.classList.add('is-danger')
    return item
  }

  function fillMoreMenu(): void {
    moreMenu.replaceChildren()
    let labeled = ''
    const name = (label: string): void => {
      if (!label || label === labeled) return
      labeled = label
      const heading = document.createElement('div')
      heading.className = 'we-menu-group'
      heading.setAttribute('role', 'presentation')
      heading.textContent = label
      moreMenu.append(heading)
    }
    for (const id of ROW_ORDER) {
      if (!folded.includes(id)) continue
      name(PART_HEADING[id])
      for (const row of rowsForPart(id)) moreMenu.append(row)
    }
  }

  function openMore(): void {
    fillMoreMenu()
    morePanel.show()
    setOrigin(moreMenu, anchorFor(moreButton))
    moreButton.setAttribute('aria-expanded', 'true')
  }

  function closeMore(): void {
    if (moreMenu.hidden) return
    morePanel.hide()
    moreButton.setAttribute('aria-expanded', 'false')
  }

  // --- cross-reference list ------------------------------------------------
  // A surface of its own, on `body`, placed by the same function as the two
  // above: the bar is a flex row, and a child of it would be clipped by it.
  const popover = document.createElement('div')
  popover.className = 'we-menu we-menu-list'
  popover.setAttribute('role', 'dialog')
  popover.hidden = true
  document.body.append(popover)
  // Anchored under the 插入 button: that is where the reader asked for it, and
  // while 插入 is folded the anchor falls back to 更多 (see `anchorFor`).
  const popoverPanel = attachPanel(popover, () => anchorFor(insertButton).getBoundingClientRect(), () => ({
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
  let currentNumbered = true
  let lastPending = -1
  /** The parts that are not on the row, as of the last `fit()`. */
  let folded: FoldId[] = []

  // A menu opened from the More button anchors under it; a button still on the
  // row anchors under itself. A folded button has no offset parent, which is
  // also true in the test DOM, where the menu is never really placed.
  function anchorFor(source: HTMLElement): HTMLElement {
    return source.offsetParent === null ? moreButton : source
  }

  /**
   * The corner a panel grows out of.
   *
   * Set once the panel is placed, because it is measured against its own box
   * afterwards: a panel that flipped above its button grows from its bottom
   * edge, one below from its top, and always from the anchor's side — not from
   * the middle of the panel, which would read as the menu arriving from nowhere.
   */
  function setOrigin(panel: HTMLElement, source: HTMLElement): void {
    // The unit tests' DOM has no style object to set a property on; the origin
    // only decides where the entrance grows from, so leaving it out is harmless
    // there.
    if (typeof panel.style?.setProperty !== 'function') return
    const rect = panel.getBoundingClientRect()
    const anchor = source.getBoundingClientRect()
    const x = Math.round(Math.min(Math.max(anchor.left + 12 - rect.left, 0), rect.width))
    const y = panel.dataset.side === 'above' ? Math.round(rect.height) : 0
    panel.style.setProperty('--origin-x', `${x}px`)
    panel.style.setProperty('--origin-y', `${y}px`)
  }

  const bar: FormatBar = {
    element: root,
    setState(state) {
      currentState = state
      for (const [name, element] of Object.entries({
        bold: boldButton,
        italic: italicButton,
        sup: supButton,
        sub: subButton
      })) {
        element.classList.toggle('is-active', state.marks[name as keyof typeof state.marks])
      }
      currentLevel = state.heading
      currentNumbered = state.headingNumbered
      // The title line has a style of its own, and it is not one of the four
      // heading levels: an empty title reads 标题, not 正文.
      styleLabel.textContent = state.onTitle ? '标题' : (STYLES[state.heading]?.label ?? STYLES[0].label)
      styleWrap.classList.toggle('is-heading', state.onTitle || state.heading > 0)
      for (const item of styleItems) {
        // On the title line no level is the current one: it is neither a
        // paragraph nor a heading until the reader picks something.
        const checked = !state.onTitle && Number(item.dataset.level) === state.heading
        item.setAttribute('aria-checked', String(checked))
        item.classList.toggle('is-checked', checked)
      }
      // 文稿标题 is offered only where it would act. On the title line the style
      // is named by the row's own label (标题), not by a menu item: an entry
      // that is the current state rather than an action reads as a choice that
      // would change something, and the reader has no reason to press it.
      titleItem.hidden = !state.canSetTitle
      titleSeparator.hidden = !state.canSetTitle
      numberingItem.hidden = !state.onHeading
      numberingSeparator.hidden = !state.onHeading
      numberingItem.setAttribute('aria-checked', String(state.headingNumbered))
      numberingItem.classList.toggle('is-checked', state.headingNumbered)
      // The layout at the caret: the alignment glyph and menu, and the two
      // indent buttons' limits. 0 and 4 are the ends of the step range, so a
      // button that could do nothing is drawn unavailable rather than pressed
      // to no effect.
      const layout = layoutOf(state)
      const text = layout.block === 'paragraph' || layout.block === 'heading'
      indentDecrease.disabled = !text || layout.indentLeft <= 0
      indentIncrease.disabled = !text || layout.indentLeft >= 4
      syncAlign()
      suggestButton.classList.toggle('is-active', state.recording)
      syncInsert()
      // One list per document: an existing one disables the item rather than
      // inserting a second (which validation would refuse to save).
      reviewButton.disabled = state.pendingSuggestions === 0
      reviewBadge.textContent = state.pendingSuggestions ? String(state.pendingSuggestions) : ''
      reviewButton.classList.toggle('has-count', state.pendingSuggestions > 0)
      reviewButton.classList.toggle('is-active', state.pendingSuggestions > 0 && !reviewSurface.hidden)
      if (state.pendingSuggestions !== lastPending) {
        lastPending = state.pendingSuggestions
        // The badge widens the last group, so the row has one more width to fit.
        fit()
      }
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
      setOrigin(popover, anchorFor(insertButton))
    },
    openReview,
    closePopover() {
      close()
      closeMore()
      closeAlign()
      closeInsert()
      stylePanel.hide()
      styleButton.setAttribute('aria-expanded', 'false')
      closeReview()
    },
    setTableVisible(visible) {
      // The editor calls this on every transaction, and the answer is `false`
      // for almost all of them. The strip is the only thing here that changes
      // the row's widths — so re-measuring is owed to its arrival and its
      // departure, not to every keystroke (`fit()` walks and re-measures every
      // group; 200 keystrokes spent 118–140 ms in it).
      if (strip.classList.contains('is-visible') === visible) return
      strip.classList.toggle('is-visible', visible)
      fit()
    },
    destroy() {
      observer?.disconnect()
      if (typeof window !== 'undefined') window.removeEventListener('resize', onWindowResize)
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      popoverPanel.destroy()
      stylePanel.destroy()
      alignPanel.destroy()
      insertPanel.destroy()
      reviewPanel.destroy()
      morePanel.destroy()
      popover.remove()
      styleMenu.remove()
      alignMenu.remove()
      insertMenu.remove()
      reviewSurface.remove()
      moreMenu.remove()
    }
  }

  // What the bar draws for a document it was not told about: the paragraph case.
  function layoutOf(state: BarState): LayoutInfo {
    return state.layout ?? { align: null, indentFirst: null, indentLeft: 0, block: 'paragraph' }
  }

  // `null` alignment is the layout's own, which is justified text: the glyph
  // says 两端, and the menu ticks it.
  function effectiveAlign(layout: LayoutInfo): BarAlign {
    return layout.align ?? 'justify'
  }

  const isObjectBlock = (layout: LayoutInfo): boolean =>
    layout.block === 'figure' || layout.block === 'table' || layout.block === 'math'

  let currentState: BarState = {
    marks: { bold: false, italic: false, sup: false, sub: false, code: false },
    heading: 0,
    onTitle: false,
    canSetTitle: false,
    onHeading: false,
    headingNumbered: true,
    hasToc: false,
    recording: false,
    canCite: false,
    pendingSuggestions: 0
  }

  // Clicking elsewhere, or Esc, closes whatever the bar opened — the same rule
  // the rest of the app follows for a floating surface.
  function onPointerDown(event: MouseEvent): void {
    const target = event.target as Node
    if (!styleMenu.hidden && !styleMenu.contains(target) && !styleWrap.contains(target)) {
      stylePanel.hide()
      styleButton.setAttribute('aria-expanded', 'false')
    }
    if (!alignMenu.hidden && !alignMenu.contains(target) && !alignButton.contains(target)) closeAlign()
    if (!insertMenu.hidden && !insertMenu.contains(target) && !insertButton.contains(target)) closeInsert()
    if (!popover.hidden && !popover.contains(target) && !insertButton.contains(target)) close()
    if (!reviewSurface.hidden && !reviewSurface.contains(target) && !reviewButton.contains(target)) closeReview()
    if (!moreMenu.hidden && !moreMenu.contains(target) && !moreButton.contains(target)) closeMore()
  }
  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (!styleMenu.hidden) {
        event.stopPropagation()
        stylePanel.hide()
        styleButton.setAttribute('aria-expanded', 'false')
        return
      }
      if (!alignMenu.hidden) {
        event.stopPropagation()
        closeAlign()
        return
      }
      if (!insertMenu.hidden) {
        event.stopPropagation()
        closeInsert()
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
        return
      }
      if (!moreMenu.hidden) {
        event.stopPropagation()
        closeMore()
      }
      return
    }
    // The menus close on any click, so a keyboard walk through them has to be
    // able to leave as well.
    if (event.key === 'Tab' && (!styleMenu.hidden || !moreMenu.hidden || !alignMenu.hidden || !insertMenu.hidden)) {
      stylePanel.hide()
      styleButton.setAttribute('aria-expanded', 'false')
      closeAlign()
      closeInsert()
      closeMore()
    }
  }
  document.addEventListener('mousedown', onPointerDown)
  document.addEventListener('keydown', onKeyDown)

  // --- one row -------------------------------------------------------------
  // Which element each foldable part is, in the bar's own order. A part is
  // either a whole group or one button inside the marks group.
  const partElements: Record<FoldId, HTMLElement[]> = {
    'mark-sup': [supButton],
    'mark-sub': [subButton],
    align: [alignGroup],
    indent: [indentGroup],
    list: [blockGroup],
    insert: [insertGroup],
    table: [strip]
  }
  let fitting = false

  const marginOf = (element: HTMLElement): number => parseFloat(getComputedStyle(element).marginLeft || '0') || 0

  /**
   * Folds the parts `nav/fold.ts` names, and measures with every fold lifted
   * first so a hidden part's width is never read as zero. It runs inside the
   * ResizeObserver callback — after layout, before paint — so a width change
   * never shows an intermediate row.
   */
  function fit(): void {
    if (fitting || !root.isConnected || !root.clientWidth) return
    fitting = true
    try {
      const wasFolded = folded.length > 0
      for (const id of ROW_ORDER) for (const element of partElements[id]) element.classList.remove('is-folded')
      moreWrap.hidden = false
      const barStyle = getComputedStyle(root)
      // The fractional width: `clientWidth` rounds down, and half a pixel of
      // rounding is what decides whether the last part still fits. The right
      // segment is never folded, so its width is spent before anything is
      // measured against the row, together with the gap the two segments keep.
      const available =
        root.getBoundingClientRect().width -
        parseFloat(barStyle.paddingLeft) -
        parseFloat(barStyle.paddingRight) -
        rightSegment.getBoundingClientRect().width -
        parseFloat(getComputedStyle(rightSegment).paddingLeft || '0')
      // `gap` is one more space between groups, on top of each group's separator
      // margin: measuring the boxes alone leaves the row short.
      const gap = parseFloat(barStyle.columnGap || '0') || 0
      const stripVisible = strip.classList.contains('is-visible')
      // Only the left segment folds: 建议模式 / 审阅 are the reader's mode
      // switches, always reachable, never behind 更多.
      const rowGroups = [styleGroup, markGroup, alignGroup, indentGroup, blockGroup, insertGroup]
      const items = stripVisible ? [...rowGroups, strip] : rowGroups
      // The row as it stands: from the first control's left edge to the last
      // one's right edge. Measured rather than added up, so the separators are
      // whatever the stylesheet makes them.
      const first = items[0].getBoundingClientRect()
      const last = items[items.length - 1].getBoundingClientRect()
      const total = last.right - first.left
      // What each part costs the row: its own box, plus the separator and gap it
      // stands in front of. A part inside a group (上标, 下标) owns none of that.
      const widthOf = (element: HTMLElement): number => {
        const width = element.getBoundingClientRect().width + marginOf(element)
        return element.classList.contains('we-bar-group') ? width + gap : width
      }
      const parts: FoldPart[] = ROW_ORDER.filter((id) => id !== 'table' || stripVisible).map((id) => ({
        id,
        width: widthOf(partElements[id][0])
      }))
      const more = moreWrap.getBoundingClientRect().width + marginOf(moreWrap) + gap
      const hidden = foldedParts({ available, total, parts, more, reserve: wasFolded ? FOLD_SLACK : 0 })
      for (const id of hidden) for (const element of partElements[id]) element.classList.add('is-folded')
      folded = hidden
      moreWrap.hidden = hidden.length === 0
    } finally {
      fitting = false
    }
  }

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fit()) : null
  observer?.observe(root)
  const onWindowResize = (): void => fit()
  if (typeof window !== 'undefined') window.addEventListener('resize', onWindowResize)
  fit()

  // The editor reports what an item does, not how it is drawn: a chosen style
  // is an `onHeading`, whether it came from the menu or a shortcut.
  return bar
}
