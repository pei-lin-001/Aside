/**
 * The shell: toolbar, panes, review panel, status bar — DOM only.
 *
 * Split from `main.ts` so the editor's wiring is about editing, and so the
 * toolbar can be restyled without touching behaviour. The toolbar's accessible
 * labels are Chinese; they are labels and states, nothing explanatory.
 */
import type { PendingSuggestion } from './commands.ts'

export interface Shell {
  documentElement: HTMLElement
  setActiveMarks(marks: Record<string, boolean>): void
  setHeadingLevel(level: number): void
  setTableToolsVisible(visible: boolean): void
  setRecording(on: boolean): void
  renderReview(
    suggestions: PendingSuggestion[],
    handlers: { focus: (from: number) => void; resolve: (id: string, decision: 'accept' | 'reject') => void }
  ): void
  renderStatus(text: string): void
}

export interface ShellOptions {
  sampleName: string
  onCommand: (command: (view: import('prosemirror-view').EditorView) => void) => void
  onRecordToggle: () => void
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  children: Array<Node | string> = []
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  Object.assign(node, props)
  for (const child of children) node.append(child)
  return node
}

function tool(label: string, title: string, onClick: () => void, className = 'tool'): HTMLButtonElement {
  const element = el('button', { type: 'button', textContent: label, className, title })
  // `mousedown` is prevented so clicking a button never steals the editor's
  // selection — without this, every toolbar action loses the selection it was
  // meant to act on.
  element.addEventListener('mousedown', (event) => event.preventDefault())
  element.addEventListener('click', onClick)
  return element
}

export function mountShell(options: ShellOptions): Shell {
  const app = document.getElementById('app') as HTMLElement
  const toolbar = el('div', { className: 'toolbar' })
  const documentElement = el('div', { className: 'page' })
  const review = el('aside', { className: 'review' })
  const status = el('div', { className: 'status' })
  const tableTools = el('div', { className: 'table-tools' })

  const headingSelect = el('select', { className: 'tool select', title: '段落样式' }) as HTMLSelectElement
  for (const [value, label] of [['0', '正文'], ['1', '标题 1'], ['2', '标题 2'], ['3', '标题 3']] as const) {
    headingSelect.append(el('option', { value, textContent: label }))
  }
  headingSelect.addEventListener('change', () => {
    const level = Number(headingSelect.value)
    options.onCommand((view) => {
      const transaction = setHeadingLevelCommand(view, level)
      if (transaction) view.dispatch(transaction)
    })
  })

  const markButtons: Record<string, HTMLButtonElement> = {
    strong: tool('粗', '加粗 ⌘B', () => options.onCommand((view) => toggleMarkCommand(view, 'strong'))),
    em: tool('斜', '斜体 ⌘I', () => options.onCommand((view) => toggleMarkCommand(view, 'em'))),
    sup: tool('上标', '上标', () => options.onCommand((view) => toggleMarkCommand(view, 'sup'))),
    sub: tool('下标', '下标', () => options.onCommand((view) => toggleMarkCommand(view, 'sub')))
  }

  const recordButton = tool('建议', '建议模式', () => options.onRecordToggle(), 'tool is-toggle')
  const sampleLabel = el('span', { className: 'sample-name', textContent: options.sampleName })

  toolbar.append(
    headingSelect,
    markButtons.strong,
    markButtons.em,
    markButtons.sup,
    markButtons.sub,
    el('span', { className: 'separator' }),
    tool('列表', '有序列表 ⌘⇧7', () => options.onCommand((view) => listCommand(view, true))),
    tool('项目', '无序列表 ⌘⇧8', () => options.onCommand((view) => listCommand(view, false))),
    tool('引文', '引文块', () => options.onCommand((view) => quoteCommand(view))),
    el('span', { className: 'separator' }),
    tableTools,
    el('span', { className: 'separator' }),
    recordButton,
    el('span', { className: 'grow' }),
    sampleLabel
  )

  for (const [label, title, run] of [
    ['+行', '下插一行', (view: import('prosemirror-view').EditorView) => tableCommands.addRow(view.state)],
    ['+列', '右插一列', (view: import('prosemirror-view').EditorView) => tableCommands.addColumn(view.state)],
    ['−行', '删除行', (view: import('prosemirror-view').EditorView) => tableCommands.deleteRow(view.state)],
    ['−列', '删除列', (view: import('prosemirror-view').EditorView) => tableCommands.deleteColumn(view.state)],
    ['合并', '合并单元格', (view: import('prosemirror-view').EditorView) => tableCommands.merge(view.state)],
    ['拆分', '拆分单元格', (view: import('prosemirror-view').EditorView) => tableCommands.split(view.state)],
    ['删表', '删除表格', (view: import('prosemirror-view').EditorView) => tableCommands.deleteTable(view.state)]
  ] as const) {
    tableTools.append(
      tool(label, title, () =>
        options.onCommand((view) => {
          const transaction = run(view)
          if (transaction) view.dispatch(transaction)
        })
      )
    )
  }

  app.append(toolbar, el('main', { className: 'sheet' }, [documentElement, review]), status)

  return {
    documentElement,
    setActiveMarks(marks) {
      for (const [name, active] of Object.entries(marks)) markButtons[name]?.classList.toggle('is-active', active)
    },
    setHeadingLevel(level) {
      headingSelect.value = String(level)
    },
    setTableToolsVisible(visible) {
      tableTools.classList.toggle('is-visible', visible)
    },
    setRecording(on) {
      recordButton.classList.toggle('is-on', on)
      recordButton.setAttribute('aria-pressed', String(on))
    },
    renderReview(suggestions, handlers) {
      review.replaceChildren()
      review.classList.toggle('is-visible', suggestions.length > 0)
      if (!suggestions.length) return

      const header = el('div', { className: 'review-head' })
      header.append(
        el('span', { className: 'review-count', textContent: `${suggestions.length} 条建议` }),
        tool('全部接受', '全部接受', () => {
          for (const suggestion of suggestions) handlers.resolve(suggestion.id, 'accept')
        }, 'tool small'),
        tool('全部拒绝', '全部拒绝', () => {
          for (const suggestion of suggestions) handlers.resolve(suggestion.id, 'reject')
        }, 'tool small')
      )
      review.append(header)

      for (const suggestion of suggestions) {
        const card = el('div', { className: 'review-item' })
        const text = el('div', { className: 'review-text' })
        if (suggestion.deleted) text.append(el('del', { textContent: suggestion.deleted }))
        if (suggestion.inserted) text.append(el('ins', { textContent: suggestion.inserted }))
        const actions = el('div', { className: 'review-actions' })
        actions.append(
          tool('接受', '接受这条建议', () => handlers.resolve(suggestion.id, 'accept'), 'tool small'),
          tool('拒绝', '拒绝这条建议', () => handlers.resolve(suggestion.id, 'reject'), 'tool small')
        )
        card.append(
          el('div', { className: 'review-author', textContent: suggestion.author }),
          text,
          actions
        )
        card.addEventListener('click', (event) => {
          if ((event.target as HTMLElement).closest('button')) return
          handlers.focus(suggestion.from)
        })
        review.append(card)
      }
    },
    renderStatus(text) {
      status.textContent = text
    }
  }
}

// The command module is imported here to keep the import graph flat: `shell`
// never touches editor state directly, it only calls these functions with the
// view the page hands it.
import { setHeading as setHeadingCommand, tableCommands, toggleBlockquote, toggleList, toggleMark } from './commands.ts'
import type { EditorView } from 'prosemirror-view'

function setHeadingLevelCommand(view: EditorView, level: number) {
  return setHeadingCommand(view.state, level as 0 | 1 | 2 | 3)
}

function toggleMarkCommand(view: EditorView, name: string) {
  const transaction = toggleMark(view.state, name)
  if (transaction) view.dispatch(transaction)
}

function listCommand(view: EditorView, ordered: boolean) {
  toggleList(view.state, ordered, (transaction) => view.dispatch(transaction))
}

function quoteCommand(view: EditorView) {
  toggleBlockquote(view.state, (transaction) => view.dispatch(transaction))
}
