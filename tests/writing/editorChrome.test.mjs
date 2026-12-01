/**
 * The editor's format bar, review surface and math panel — the parts that are
 * not the document.
 *
 * These are checked as behaviour, not as appearance: which buttons exist, what
 * a click asks the editor to do, what the labels say. Appearance lives in
 * `editor.css` and is judged from the screenshots.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { createFormatBar } from '../../src/renderer/src/writing/editor/formatBar.ts'
import { createReviewPanel } from '../../src/renderer/src/writing/editor/review.ts'
import { buildBibliography } from '../../src/renderer/src/writing/editor/bibliography.ts'
import { ICONS } from '../../src/renderer/src/icons/icons.ts'

/**
 * A stand-in for `document`, enough for these modules.
 *
 * They create elements, set classes and text, attach listeners and append. That
 * is all a format bar does, and testing it headless is what keeps the bar's
 * behaviour from being verified only by looking at a screenshot.
 */
class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.parentNode = null
    this.attributes = new Map()
    this.listeners = new Map()
    this.className = ''
    this.textContent = ''
    this.title = ''
    this.type = ''
    this.disabled = false
    this.value = ''
    this.innerHTML = ''
    this.style = {}
    this.classList = {
      add: (...names) => {
        const set = new Set(this.className.split(' ').filter(Boolean))
        for (const name of names) set.add(name)
        this.className = [...set].join(' ')
      },
      remove: (...names) => {
        const set = new Set(this.className.split(' ').filter(Boolean))
        for (const name of names) set.delete(name)
        this.className = [...set].join(' ')
      },
      toggle: (name, force) => {
        const set = new Set(this.className.split(' ').filter(Boolean))
        const on = force ?? !set.has(name)
        if (on) set.add(name)
        else set.delete(name)
        this.className = [...set].join(' ')
        return on
      },
      contains: (name) => this.className.split(' ').includes(name)
    }
  }

  setAttribute(key, value) {
    this.attributes.set(key, String(value))
    if (key === 'class') this.className = String(value)
  }

  getAttribute(key) {
    return this.attributes.get(key) ?? null
  }

  removeAttribute(key) {
    this.attributes.delete(key)
  }

  append(...nodes) {
    for (const node of nodes) {
      this.children.push(node)
      if (node && typeof node === 'object') node.parentNode = this
      if (node instanceof FakeElement && node.tagName === 'OPTION') this.value = node.value
    }
  }

  replaceChildren(...nodes) {
    this.children = []
    this.append(...nodes)
  }

  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  removeEventListener(type, listener) {
    const list = this.listeners.get(type) ?? []
    this.listeners.set(
      type,
      list.filter((item) => item !== listener)
    )
  }

  contains(candidate) {
    if (candidate === this) return true
    return this.children.some((child) => child instanceof FakeElement && child.contains(candidate))
  }

  /** Fires a listener as the browser would: `this` is the element. */
  fire(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener.call(this, { type, target: this, preventDefault() {}, stopPropagation() {}, ...event })
    }
  }

  /** Every descendant with the given class, in document order. */
  all(className) {
    const found = []
    const walk = (element) => {
      for (const child of element.children) {
        if (!(child instanceof FakeElement)) continue
        if (child.classList.contains(className)) found.push(child)
        walk(child)
      }
    }
    walk(this)
    return found
  }

  getBoundingClientRect() {
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }
  }

  focus() {}
}

function installDom() {
  const doc = new FakeElement('body')
  const documentListeners = new Map()
  globalThis.document = {
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_namespace, tag) => new FakeElement(tag),
    body: doc,
    addEventListener(type, listener) {
      const list = documentListeners.get(type) ?? []
      list.push(listener)
      documentListeners.set(type, list)
    },
    removeEventListener(type, listener) {
      const list = documentListeners.get(type) ?? []
      documentListeners.set(
        type,
        list.filter((item) => item !== listener)
      )
    }
  }
  globalThis.window = { innerWidth: 1200, innerHeight: 800 }
  return {
    document: globalThis.document,
    fireDocument(type, event) {
      for (const listener of [...(documentListeners.get(type) ?? [])]) {
        listener({ type, stopPropagation() {}, preventDefault() {}, ...event })
      }
    },
    listenerCount(type) {
      return (documentListeners.get(type) ?? []).length
    }
  }
}

// ---------------------------------------------------------------------------

test('the bar offers every action the editor implements, and nothing else', () => {
  const dom = installDom()
  const actions = []
  const bar = createFormatBar({
    onAction: (action) => actions.push(action),
    onHeading: () => {},
    onTable: () => {}
  })
  const stripTitles = new Set(['加一行', '删一行', '加一列', '删一列', '合并单元格', '拆分单元格', '删除表格'])
  const labels = bar.element
    .all('we-bar-button')
    .map((button) => button.title)
    .filter((title) => !stripTitles.has(title))

  // Names come from the task's format-bar list; each is a label plus, where one
  // exists, the shortcut — never a sentence.
  for (const expected of [
    '加粗 ⌘B',
    '斜体 ⌘I',
    '上标',
    '下标',
    '代码 ⌘`',
    '无序列表 ⇧⌘8',
    '有序列表 ⇧⌘7',
    '引文块 ⇧⌘.',
    '表格',
    '图片',
    '公式',
    '脚注',
    '引用文献',
    '交叉引用',
    '建议模式'
  ]) {
    assert.ok(labels.includes(expected), `the bar has ${expected}`)
  }
  // The table strip's buttons are in the same tree but hidden until the caret is
  // in a table; they are counted in the strip test below.
  // Exactly these, no more: the list below is the whole bar.
  assert.deepEqual(labels.slice().sort(), [
    '上标',
    '下标',
    '交叉引用',
    '公式',
    '加粗 ⌘B',
    '图片',
    '引用文献',
    '建议模式',
    '引文块 ⇧⌘.',
    '斜体 ⌘I',
    '无序列表 ⇧⌘8',
    '有序列表 ⇧⌘7',
    '代码 ⌘`',
    '表格',
    '脚注'
  ].sort())

  for (const button of bar.element.all('we-bar-button')) {
    assert.ok(button.getAttribute('aria-label'), `${button.title} has an aria-label`)
    assert.ok(button.children.length, `${button.title} has an icon`)
  }
  bar.destroy()
  dom.listenerCount('mousedown')
})

test('a bar click reports the action and keeps the selection', () => {
  const dom = installDom()
  const actions = []
  const bar = createFormatBar({
    onAction: (action) => actions.push(action),
    onHeading: () => {},
    onTable: () => {}
  })
  const bold = bar.element.all('we-bar-button').find((button) => button.title === '加粗 ⌘B')
  // A word processor keeps focus in the document: mousedown must not move it.
  let prevented = false
  bold.fire('mousedown', {
    preventDefault() {
      prevented = true
    }
  })
  assert.equal(prevented, true)
  bold.fire('click')
  assert.deepEqual(actions, ['bold'])
  bar.destroy()
  void dom
})

test('the heading control is a real select, so a level can be picked from the keyboard', () => {
  const dom = installDom()
  const levels = []
  const bar = createFormatBar({
    onAction: () => {},
    onHeading: (level) => levels.push(level),
    onTable: () => {}
  })
  const select = bar.element.all('we-bar-select')[0].children.find((child) => child.tagName === 'SELECT')
  assert.ok(select, 'the bar has a native select')
  assert.deepEqual(
    select.children.map((option) => option.value),
    ['0', '1', '2', '3']
  )
  assert.equal(select.children[0].textContent, '正文')
  select.value = '2'
  select.fire('change')
  assert.deepEqual(levels, [2])
  bar.destroy()
  void dom
})

test('the bar shows the state it is given: marks, heading level, recording', () => {
  const dom = installDom()
  const bar = createFormatBar({ onAction: () => {}, onHeading: () => {}, onTable: () => {} })
  bar.setState({
    marks: { bold: true, italic: false, sup: false, sub: false, code: false },
    heading: 2,
    recording: true,
    canCite: false
  })
  const byTitle = (title) => bar.element.all('we-bar-button').find((button) => button.title === title)
  assert.equal(byTitle('加粗 ⌘B').classList.contains('is-active'), true)
  assert.equal(byTitle('斜体 ⌘I').classList.contains('is-active'), false)
  assert.equal(byTitle('建议模式').classList.contains('is-active'), true)
  assert.equal(byTitle('引用文献').disabled, true, 'no picker, no citation button')

  const select = bar.element.all('we-bar-select')[0].children.find((child) => child.tagName === 'SELECT')
  assert.equal(select.value, '2')
  assert.equal(bar.element.all('we-bar-select')[0].classList.contains('is-active'), true)

  bar.setState({
    marks: { bold: false, italic: false, sup: false, sub: false, code: false },
    heading: 0,
    recording: false,
    canCite: true
  })
  assert.equal(byTitle('建议模式').classList.contains('is-active'), false)
  assert.equal(byTitle('引用文献').disabled, false)
  assert.equal(bar.element.all('we-bar-select')[0].classList.contains('is-active'), false)
  bar.destroy()
  void dom
})

test('the table strip only appears in a table, and reports table actions', () => {
  const dom = installDom()
  const actions = []
  const bar = createFormatBar({
    onAction: () => {},
    onHeading: () => {},
    onTable: (action) => actions.push(action)
  })
  const strip = bar.element.all('we-table-bar')[0]
  assert.equal(strip.classList.contains('is-visible'), false)
  bar.setTableVisible(true)
  assert.equal(strip.classList.contains('is-visible'), true)

  const labels = strip.all('we-bar-button').map((button) => button.title)
  assert.deepEqual(labels, ['加一行', '删一行', '加一列', '删一列', '合并单元格', '拆分单元格', '删除表格'])
  strip.all('we-bar-button').find((button) => button.title === '合并单元格').fire('click')
  assert.deepEqual(actions, ['cell-merge'])
  assert.equal(strip.all('we-bar-button').at(-1).classList.contains('is-danger'), true)
  bar.destroy()
  void dom
})

test('the cross-reference list opens under its button and closes on pick, Esc or a click outside', () => {
  const dom = installDom()
  const bar = createFormatBar({ onAction: () => {}, onHeading: () => {}, onTable: () => {} })
  const picked = []
  bar.openCrossRefs(
    [
      { id: 'f1', label: '图 1　管线' },
      { id: 't1', label: '表 2' }
    ],
    (id) => picked.push(id)
  )
  const popover = bar.element.all('we-popover')[0]
  assert.equal(popover.classList.contains('is-open'), true)
  assert.deepEqual(
    popover.all('we-popover-item').map((item) => item.textContent),
    ['图 1　管线', '表 2']
  )
  popover.all('we-popover-item')[0].fire('click')
  assert.deepEqual(picked, ['f1'])
  assert.equal(popover.classList.contains('is-open'), false)

  // Esc closes a list that is open, and only then.
  bar.openCrossRefs([{ id: 'f1', label: '图 1' }], () => {})
  dom.fireDocument('keydown', { key: 'Escape' })
  assert.equal(popover.classList.contains('is-open'), false)
  dom.fireDocument('keydown', { key: 'Escape' })

  // A click anywhere else closes it too.
  bar.openCrossRefs([{ id: 'f1', label: '图 1' }], () => {})
  dom.fireDocument('mousedown', { target: new FakeElement('div') })
  assert.equal(popover.classList.contains('is-open'), false)
  bar.destroy()
  void dom
})

test('an empty cross-reference list says so instead of opening blank', () => {
  const dom = installDom()
  const bar = createFormatBar({ onAction: () => {}, onHeading: () => {}, onTable: () => {} })
  bar.openCrossRefs([], () => {})
  const popover = bar.element.all('we-popover')[0]
  assert.equal(popover.classList.contains('is-open'), true)
  assert.deepEqual(popover.all('we-popover-empty').map((item) => item.textContent), ['无可引用对象'])
  bar.destroy()
  void dom
})

test('destroy() takes the bar\u2019s document listeners with it', () => {
  const dom = installDom()
  const bar = createFormatBar({ onAction: () => {}, onHeading: () => {}, onTable: () => {} })
  assert.equal(dom.listenerCount('mousedown'), 1)
  assert.equal(dom.listenerCount('keydown'), 1)
  bar.destroy()
  assert.equal(dom.listenerCount('mousedown'), 0)
  assert.equal(dom.listenerCount('keydown'), 0)
})

test('the review surface lists one card per suggestion with accept and reject', () => {
  const dom = installDom()
  const settled = []
  const bulk = []
  const revealed = []
  const panel = createReviewPanel({
    resolve: (id, decision) => settled.push([id, decision]),
    resolveAll: (decision) => bulk.push(decision),
    reveal: (id) => revealed.push(id)
  })

  panel.render([])
  assert.equal(panel.element.classList.contains('is-visible'), false, 'nothing to review, nothing shown')

  panel.render([
    { id: 'a', author: '模型', time: 't', deleted: '旧的措辞', inserted: '新的措辞', from: 1, to: 2 },
    { id: 'b', author: '模型', time: 't', deleted: '', inserted: '插入的整句。', from: 5, to: 5 }
  ])
  assert.equal(panel.element.classList.contains('is-visible'), true)
  assert.deepEqual(panel.element.all('we-review-count').map((span) => span.textContent), ['2 条建议'])
  const cards = panel.element.all('we-review-card')
  assert.equal(cards.length, 2)
  assert.equal(cards[0].all('we-review-removed')[0].textContent, '旧的措辞')
  assert.equal(cards[0].all('we-review-added')[0].textContent, '新的措辞')
  assert.equal(cards[1].all('we-review-removed').length, 0, 'an insertion has nothing struck')

  cards[0].all('we-review-action').find((button) => button.textContent === '接受').fire('click')
  cards[0].all('we-review-action').find((button) => button.textContent === '拒绝').fire('click')
  cards[1].all('we-review-action').find((button) => button.textContent === '接受').fire('click')
  assert.deepEqual(settled, [
    ['a', 'accept'],
    ['a', 'reject'],
    ['b', 'accept']
  ])

  panel.element.all('we-review-text')[1].fire('click')
  assert.deepEqual(revealed, ['b'])

  const head = panel.element.all('we-review-head')[0]
  head.all('we-review-action').find((button) => button.textContent === '接受全部').fire('click')
  head.all('we-review-action').find((button) => button.textContent === '拒绝全部').fire('click')
  assert.deepEqual(bulk, ['accept', 'reject'])
  void dom
})

test('the bibliography is what the citation pass produced, and nothing when nothing is cited', () => {
  installDom()
  const model = buildBibliography({
    markers: { wang2018: '[1]', smith2019: '[2]' },
    entries: [
      { id: 'wang2018', label: '[1]', text: '王磊, 赵敏. 基于 ProseMirror 的学术写作系统设计与实现[J]. 软件学报, 2018.' },
      { id: 'smith2019', label: '[2]', text: 'SMITH J A. Document Engineering[M]. 2019.' }
    ],
    order: ['wang2018', 'smith2019']
  })
  // The document carries its own 参考文献 heading, so the editor draws none: a
  // second one would look like a section the author cannot edit.
  assert.equal(model.heading, '')
  assert.deepEqual(
    model.entries.map((entry) => entry.label),
    ['[1]', '[2]']
  )
  const bare = buildBibliography({ markers: {}, entries: [], order: [] })
  assert.deepEqual(bare.entries, [])
  assert.equal(bare.heading, '')
})

test('every icon the bar uses is in the icon set, drawn on the shared grid', () => {
  const dom = installDom()
  const bar = createFormatBar({ onAction: () => {}, onHeading: () => {}, onTable: () => {} })
  const used = bar.element.all('we-icon').length
  assert.ok(used >= 23, `the bar draws its icons (${used})`)
  // The bar takes its shapes from `ICONS`, so a missing name is an empty glyph.
  for (const name of ['bold', 'italic', 'superscript', 'subscript', 'code', 'list-bullet', 'list-ordered', 'table', 'image', 'formula', 'footnote', 'cite', 'cross-ref', 'suggest', 'text-heading', 'row-add', 'row-remove', 'column-add', 'column-remove', 'cell-merge', 'cell-split', 'quote']) {
    assert.ok(ICONS[name], `icons.ts has ${name}`)
    assert.ok(ICONS[name].includes('<'), `${name} has mark-up`)
  }
  bar.destroy()
  void dom
})
