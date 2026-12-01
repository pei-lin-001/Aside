/**
 * The format bar above the sheet, and the table strip inside it.
 *
 * It is plain DOM, not React: the editor owns one ProseMirror view and its
 * chrome is updated from that view's dispatch loop, which is the case where a
 * hand-written element is simpler than a second reconciler.
 *
 * Two rules shape it:
 *
 * - every control is a real `<button>` (or `<select>`), so keyboard, focus and
 *   screen readers work without extra code;
 * - `mousedown` is cancelled on the buttons, because taking focus away from the
 *   document would collapse the selection the command is about to act on. The
 *   select is the exception — it needs focus to open — so the editor restores
 *   the selection after a heading level is chosen.
 */
import { ICONS, type IconName } from '../../icons/icons.ts'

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
  heading: number
  recording: boolean
  canCite: boolean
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
   * Removes the document-level listeners the bar owns.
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
}

/**
 * The label each button carries: a name plus its shortcut, never a sentence.
 * The same string is the `title`, the `aria-label` and — through CSS — nothing
 * else, so there is one place to keep true.
 */
const LABELS: Record<BarAction | 'heading', string> = {
  heading: '标题级别',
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
  element.title = label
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

  // --- heading level -------------------------------------------------------
  const headingWrap = document.createElement('label')
  headingWrap.className = 'we-bar-select'
  headingWrap.title = LABELS.heading
  headingWrap.append(icon('text-heading'))
  const heading = document.createElement('select')
  heading.setAttribute('aria-label', LABELS.heading)
  for (const [value, text] of [
    ['0', '正文'],
    ['1', '标题 1'],
    ['2', '标题 2'],
    ['3', '标题 3']
  ] as const) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = text
    heading.append(option)
  }
  heading.addEventListener('change', () => options.onHeading(Number(heading.value)))
  headingWrap.append(heading)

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

  root.append(
    group(headingWrap),
    group(...Object.values(markButtons)),
    group(...blockButtons),
    group(...objectButtons),
    group(citeButton, crossRefButton, suggestButton)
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

  // --- popover ------------------------------------------------------------
  // The list is a child of the bar, positioned against it: the bar is the
  // element that already knows where it is, and a popover appended to `body`
  // would have to re-derive that on every scroll.
  const popover = document.createElement('div')
  popover.className = 'we-popover'
  popover.setAttribute('role', 'dialog')
  root.append(popover)

  function close(): void {
    if (!popover.classList.contains('is-open')) return
    popover.classList.remove('is-open')
    popover.replaceChildren()
  }

  /** Under the button that opened it, inside the bar's own positioning box. */
  function place(): void {
    const barRect = root.getBoundingClientRect()
    const rect = crossRefButton.getBoundingClientRect()
    popover.style.left = `${Math.round(rect.left - barRect.left)}px`
    popover.style.top = `${Math.round(rect.bottom - barRect.top + 6)}px`
  }

  const bar: FormatBar = {
    element: root,
    setState(state) {
      for (const [name, element] of Object.entries(markButtons)) {
        element.classList.toggle('is-active', state.marks[name as keyof typeof state.marks])
      }
      heading.value = String(state.heading)
      headingWrap.classList.toggle('is-active', state.heading > 0)
      suggestButton.classList.toggle('is-active', state.recording)
      citeButton.disabled = !state.canCite
    },
    openCrossRefs(entries, onPick) {
      close()
      if (!entries.length) {
        const empty = document.createElement('div')
        empty.className = 'we-popover-empty'
        // An empty state, not an explanation: it says what is absent, the same
        // kind of statement as the count line above the list.
        empty.textContent = '无可引用对象'
        popover.append(empty)
      }
      for (const entry of entries) {
        const item = document.createElement('button')
        item.type = 'button'
        item.className = 'we-popover-item'
        item.textContent = entry.label
        item.addEventListener('click', () => {
          close()
          onPick(entry.id)
        })
        popover.append(item)
      }
      place()
      popover.classList.add('is-open')
    },
    closePopover: close,
    setTableVisible(visible) {
      strip.classList.toggle('is-visible', visible)
    },
    destroy() {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }

  // Clicking elsewhere, or Esc, closes the list — the same rule the rest of the
  // app follows for a floating surface.
  function onPointerDown(event: MouseEvent): void {
    if (!popover.classList.contains('is-open')) return
    const target = event.target as Node
    if (popover.contains(target) || crossRefButton.contains(target)) return
    close()
  }
  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !popover.classList.contains('is-open')) return
    event.stopPropagation()
    close()
  }
  document.addEventListener('mousedown', onPointerDown)
  document.addEventListener('keydown', onKeyDown)

  return bar
}
