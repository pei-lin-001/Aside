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
  | 'toc'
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
}

export interface FormatBar {
  element: HTMLElement
  setState(state: BarState): void
  /** Shows the cross-reference list under its button; `onPick` gets the object id. */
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
  toc: '目录',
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

/** '加粗 ⌘B' → ['加粗', '⌘B']; a name without a shortcut stays whole. */
function splitLabel(label: string): [string, string] {
  const match = /^(.*\S)\s+([⌘⌥⇧⌃][^\s]*)$/.exec(label)
  return match ? [match[1], match[2]] : [label, '']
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

  const markButtons = {
    bold: button('bold', LABELS.bold, () => runAction('bold')),
    italic: button('italic', LABELS.italic, () => runAction('italic')),
    sup: button('superscript', LABELS.sup, () => runAction('sup')),
    sub: button('subscript', LABELS.sub, () => runAction('sub')),
    code: button('code', LABELS.code, () => runAction('code'))
  }
  const blockButtons = [
    button('list-bullet', LABELS['list-bullet'], () => runAction('list-bullet')),
    button('list-ordered', LABELS['list-ordered'], () => runAction('list-ordered')),
    button('quote', LABELS.blockquote, () => runAction('blockquote'))
  ]
  const objectButtons = [
    button('table', LABELS.table, () => runAction('table')),
    button('image', LABELS.image, () => runAction('image')),
    button('formula', LABELS.formula, () => runAction('formula')),
    button('footnote', LABELS.footnote, () => runAction('footnote'))
  ]
  const citeButton = button('cite', LABELS.cite, () => runAction('cite'))
  // The editor builds the list and calls `openCrossRefs`; the button only asks
  // for it, so there is one place that knows which objects are referenceable.
  const crossRefButton = button('cross-ref', LABELS['cross-ref'], () => runAction('cross-ref'))

  // 目录 sits with the insertions: it is one block, like a table or a figure.
  // The bar folds it into 更多 like any other group, so a narrow window still
  // reaches it.
  const tocButton = button('toc', LABELS.toc, () => runAction('toc'))
  const suggestButton = button('suggest', LABELS['suggest'], () => runAction('suggest'))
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

  const styleGroup = group(styleWrap)
  const markGroup = group(...Object.values(markButtons))
  const blockGroup = group(...blockButtons)
  const objectGroup = group(...objectButtons)
  const insertGroup = group(citeButton, crossRefButton, tocButton, suggestButton, reviewButton)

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

  // --- more ---------------------------------------------------------------
  // One row, always. The groups that do not fit fold from the right into this
  // button; the menu lists them with the same glyph and name the bar shows, so
  // a control does not change identity by moving. The table strip is the bar's
  // context rather than one of its actions, so it is the last thing to fold.
  const moreMenu = document.createElement('div')
  moreMenu.className = 'we-menu we-menu-more'
  moreMenu.setAttribute('data-landmark', 'popover')
  moreMenu.setAttribute('role', 'menu')
  moreMenu.hidden = true
  document.body.append(moreMenu)
  const moreButton = button('more', '更多', () => (moreMenu.hidden ? openMore() : closeMore()))
  moreButton.setAttribute('aria-haspopup', 'menu')
  moreButton.setAttribute('aria-expanded', 'false')
  const moreWrap = document.createElement('div')
  moreWrap.className = 'we-bar-more'
  moreWrap.hidden = true
  moreWrap.append(moreButton)

  root.append(styleGroup, markGroup, blockGroup, objectGroup, insertGroup, strip, moreWrap)

  const morePanel = attachPanel(moreMenu, () => moreButton.getBoundingClientRect(), () => ({
    bounds: paneBounds(options.scroller, root.getBoundingClientRect().bottom),
    // Aligned by its right edge: the button is the row's last, so the menu
    // grows left and stays inside the paper.
    align: 'end',
    maxHeight: 360
  }))

  function menuItem(
    glyph: Node | null,
    label: string,
    hint: string,
    run: () => void
  ): HTMLButtonElement {
    const item = document.createElement('button')
    item.type = 'button'
    item.className = 'we-menu-item'
    item.setAttribute('role', 'menuitem')
    if (glyph) item.append(glyph)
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

  // What each folded group is called once it is in the list. On the row the
  // glyphs and the separators carry the grouping; a column of names needs the
  // names, or 引用 reads as a peer of 加粗.
  const GROUP_LABEL = new Map<HTMLElement, string>([
    [styleGroup, '样式'],
    [markGroup, '格式'],
    [blockGroup, '格式'],
    [objectGroup, '结构'],
    [insertGroup, '插入'],
    [strip, '表格']
  ])

  function fillMoreMenu(): void {
    moreMenu.replaceChildren()
    const folded = [styleGroup, markGroup, blockGroup, objectGroup, insertGroup, strip].filter((group) =>
      group.classList.contains('is-folded')
    )
    // One heading per change of kind: 加粗 and 列表 are both 格式, so they share
    // one.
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
    for (const group of folded) {
      if (group === styleGroup) {
        name(GROUP_LABEL.get(group) ?? '')
        for (const style of STYLES) {
          const checked = style.level === currentLevel
          const item = menuItem(icon('text-heading'), style.label, style.shortcut, () => {
            closeMore()
            options.onHeading(style.level)
          })
          item.setAttribute('role', 'menuitemradio')
          item.setAttribute('aria-checked', String(checked))
          item.classList.toggle('is-checked', checked)
          moreMenu.append(item)
        }
        // 文稿标题 and 编号 travel with the style rows: they act on the same
        // block the style choice acts on, and both disappear when they do not
        // apply — exactly as on the row.
        if (!titleItem.hidden) {
          const item = menuItem(null, '文稿标题', '', () => {
            closeMore()
            if (!item.disabled) options.onTitle()
          })
          item.setAttribute('role', 'menuitemradio')
          item.setAttribute('aria-checked', String(currentOnTitle))
          item.classList.toggle('is-checked', currentOnTitle)
          item.disabled = currentOnTitle
          moreMenu.append(item)
        }
        if (!numberingItem.hidden) {
          const item = menuItem(null, '编号', '', () => options.onHeadingNumbered(!currentNumbered))
          item.setAttribute('role', 'menuitemcheckbox')
          item.setAttribute('aria-checked', String(currentNumbered))
          item.classList.toggle('is-checked', currentNumbered)
          moreMenu.append(item)
        }
        continue
      }
      for (const source of group.querySelectorAll<HTMLButtonElement>('button.we-bar-button')) {
        // 审阅 is its own kind inside 插入: it opens a list rather than
        // inserting anything.
        name(source === reviewButton ? '审阅' : (GROUP_LABEL.get(group) ?? ''))
        const [label, hint] = splitLabel(source.dataset.name ?? '')
        const glyph = source.querySelector('svg')?.cloneNode(true) ?? null
        const item = menuItem(glyph, label, hint, () => {
          closeMore()
          // The real button runs the action: one implementation, two places to
          // reach it.
          source.click()
        })
        item.disabled = source.disabled
        if (source.classList.contains('is-danger')) item.classList.add('is-danger')
        moreMenu.append(item)
      }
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
  const popoverPanel = attachPanel(popover, () => anchorFor(crossRefButton).getBoundingClientRect(), () => ({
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
  let currentOnTitle = false
  let currentNumbered = true
  let lastPending = -1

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
      for (const [name, element] of Object.entries(markButtons)) {
        element.classList.toggle('is-active', state.marks[name as keyof typeof state.marks])
      }
      currentLevel = state.heading
      currentOnTitle = state.onTitle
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
      suggestButton.classList.toggle('is-active', state.recording)
      citeButton.disabled = !state.canCite
      // One list per document: an existing one disables the item rather than
      // inserting a second (which validation would refuse to save).
      tocButton.disabled = state.hasToc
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
      setOrigin(popover, anchorFor(crossRefButton))
    },
    openReview,
    closePopover() {
      close()
      closeMore()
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
      reviewPanel.destroy()
      morePanel.destroy()
      popover.remove()
      styleMenu.remove()
      reviewSurface.remove()
      moreMenu.remove()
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
    if (event.key === 'Tab' && (!styleMenu.hidden || !moreMenu.hidden)) {
      stylePanel.hide()
      styleButton.setAttribute('aria-expanded', 'false')
      closeMore()
    }
  }
  document.addEventListener('mousedown', onPointerDown)
  document.addEventListener('keydown', onKeyDown)

  // --- one row -------------------------------------------------------------
  const rowGroups = [styleGroup, markGroup, blockGroup, objectGroup, insertGroup]
  let fitting = false

  const marginOf = (element: HTMLElement): number => parseFloat(getComputedStyle(element).marginLeft || '0') || 0

  /**
   * Folds whole groups from the right until the row fits, and measures with
   * every fold lifted first so a hidden group's width is never read as zero.
   * It runs inside the ResizeObserver callback — after layout, before paint —
   * so a width change never shows an intermediate row.
   */
  function fit(): void {
    if (fitting || !root.isConnected || !root.clientWidth) return
    fitting = true
    try {
      // Where the row stood before this fit: folding is decided by the budget,
      // unfolding also needs a step of room (see `FOLD_SLACK`).
      const settled = rowGroups.findIndex((group) => group.classList.contains('is-folded'))
      const wasKeeping = settled === -1 ? rowGroups.length : settled
      for (const group of [...rowGroups, strip]) group.classList.remove('is-folded')
      moreWrap.hidden = true
      const barStyle = getComputedStyle(root)
      // The fractional width: `clientWidth` rounds down, and half a pixel of
      // rounding is what decides whether the last group still fits.
      const available =
        root.getBoundingClientRect().width - parseFloat(barStyle.paddingLeft) - parseFloat(barStyle.paddingRight)
      // `gap` is one more 4px between items, on top of each group's separator
      // margin: measuring the boxes alone leaves the row 16px short.
      const gap = parseFloat(barStyle.columnGap || '0') || 0
      const widths = rowGroups.map(
        (group, index) => group.getBoundingClientRect().width + marginOf(group) + (index ? gap : 0)
      )
      const stripWidth = strip.classList.contains('is-visible')
        ? strip.getBoundingClientRect().width + marginOf(strip)
        : 0
      let total = widths.reduce((sum, width) => sum + width, 0) + stripWidth
      if (total <= available) return
      moreWrap.hidden = false
      const budget = available - (moreWrap.getBoundingClientRect().width + marginOf(moreWrap) + gap)
      let keep = rowGroups.length
      while (keep > 0 && total > budget) {
        keep -= 1
        total -= widths[keep]
      }
      // A group that fits by a pixel must not come back on the row and leave it
      // again with the next keystroke: the review badge, a disabled item and a
      // changed style label all move the row by one or two pixels, and a control
      // that keeps crossing between the row and 更多 is a control the reader
      // cannot aim at. Unfolding therefore keeps a small reserve.
      if (keep > wasKeeping && total + FOLD_SLACK > budget) keep = wasKeeping
      rowGroups.forEach((group, index) => group.classList.toggle('is-folded', index >= keep))
      // The strip is context, not an action: it leaves only after every general
      // group has, and only if what remains still overflows.
      strip.classList.toggle('is-folded', stripWidth > 0 && total > budget)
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
