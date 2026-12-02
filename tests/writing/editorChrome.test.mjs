/**
 * The editor's format bar, its menus and the review list.
 *
 * Checked as behaviour, not as appearance: which controls exist, what a click
 * asks the editor to do, what the labels say, and where a surface ends up. The
 * placement arithmetic itself is tested in `editorFloating.test.mjs`; what is
 * checked here is that every surface goes through it rather than being parked in
 * a corner of the window.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { createFormatBar } from '../../src/renderer/src/writing/editor/formatBar.ts'
import { createReviewList } from '../../src/renderer/src/writing/editor/review.ts'
import { buildBibliography } from '../../src/renderer/src/writing/editor/bibliography.ts'
import { ICONS } from '../../src/renderer/src/icons/icons.ts'

/**
 * A stand-in for `document`, enough for these modules.
 *
 * They create elements, set classes and text, attach listeners and append. That
 * is all a bar does, and testing it headless is what keeps its behaviour from
 * being verified only by looking at a screenshot.
 */
class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase()
    this.children = []
    this.parentNode = null
    this.attributes = new Map()
    this.listeners = new Map()
    this.dataset = {}
    this.className = ''
    this.textContent = ''
    this.title = ''
    this.type = ''
    this.disabled = false
    this.hidden = false
    this.value = ''
    this.innerHTML = ''
    this.style = {}
    this.offsetWidth = 120
    this.offsetHeight = 30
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
    }
  }

  replaceChildren(...nodes) {
    this.children = []
    this.append(...nodes)
  }

  insertBefore(node, before) {
    const index = this.children.indexOf(before)
    this.children.splice(index < 0 ? this.children.length : index, 0, node)
    if (node && typeof node === 'object') node.parentNode = this
  }

  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter((child) => child !== this)
      this.parentNode = null
    }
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

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null
  }

  querySelectorAll(selector) {
    // Only the one selector shape the bar uses: `[data-x="value"]`.
    const match = /^\[([\w-]+)=(?:"([^"]*)"|'([^']*)')\]$/.exec(selector)
    if (!match) return []
    const [, attribute, double, single] = match
    const wanted = double ?? single ?? ''
    return this.walkAll().filter((element) => {
      const value = element.dataset?.[attribute.replace(/^data-/, '')] ?? element.getAttribute(attribute)
      return String(value ?? '') === wanted
    })
  }

  walkAll() {
    const found = []
    const walk = (element) => {
      for (const child of element.children) {
        if (!(child instanceof FakeElement)) continue
        found.push(child)
        walk(child)
      }
    }
    walk(this)
    return found
  }

  getBoundingClientRect() {
    // A bar at the top of the window, a scroller under it: the numbers matter to
    // `floating.ts`, which clamps against them.
    return { top: 0, left: 0, right: 900, bottom: 38, width: 900, height: 38, x: 0, y: 0 }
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
  globalThis.window = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {}
  }
  globalThis.requestAnimationFrame = (callback) => {
    callback(0)
    return 1
  }
  globalThis.cancelAnimationFrame = () => {}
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

function scroller() {
  const element = new FakeElement('div')
  element.getBoundingClientRect = () => ({ top: 38, left: 0, right: 900, bottom: 800, width: 900, height: 762, x: 0, y: 38 })
  return element
}

function barWith(overrides = {}) {
  const review = overrides.review ?? createReviewList({ resolve: () => {}, resolveAll: () => {}, reveal: () => {} })
  const calls = { actions: [], headings: [], tables: [], picks: [] }
  const bar = createFormatBar({
    onAction: (action) => calls.actions.push(action),
    onHeading: (level) => calls.headings.push(level),
    onTable: (action) => calls.tables.push(action),
    scroller: scroller(),
    review
  })
  return { bar, calls, review }
}

const stripTitles = new Set(['加一行', '删一行', '加一列', '删一列', '合并单元格', '拆分单元格', '删除表格'])
const barButtons = (bar) => bar.element.all('we-bar-button').filter((button) => !stripTitles.has(button.dataset.name))

// ---------------------------------------------------------------------------

test('the bar offers every action the editor implements, and nothing else', () => {
  const dom = installDom()
  const { bar } = barWith()
  const labels = barButtons(bar).map((button) => button.dataset.name)

  // Exactly these, no more: the list below is the whole bar. 更多 is the row's
  // overflow control, not an action, but it is still a button on the bar.
  assert.deepEqual(labels.slice().sort(), [
    '上标',
    '下标',
    '交叉引用',
    '公式',
    '加粗 ⌘B',
    '图片',
    '审阅',
    '更多',
    '引用文献',
    '目录',
    '建议模式',
    '引文块 ⇧⌘.',
    '斜体 ⌘I',
    '无序列表 ⇧⌘8',
    '有序列表 ⇧⌘7',
    '代码 ⌘`',
    '表格',
    '脚注'
  ].sort())

  for (const button of barButtons(bar)) {
    assert.ok(button.getAttribute('aria-label'), `${button.dataset.name} has an aria-label`)
    assert.ok(button.children.length, `${button.dataset.name} has an icon`)
  }
  bar.destroy()
  void dom
})

test('the paragraph style control reads the current style and offers no more than four', () => {
  const dom = installDom()
  const { bar, calls } = barWith()
  bar.setState({ marks: {}, heading: 2, recording: false, canCite: true, pendingSuggestions: 0 })

  const button = bar.element.all('we-bar-style-button')[0]
  assert.equal(button.children[0].textContent, '标题 2', 'the button names the block it is in')
  assert.equal(button.getAttribute('aria-haspopup'), 'menu')

  // The menu is a sibling on `body`, not a child of the bar.
  const menu = globalThis.document.body.all('we-menu')[0]
  assert.ok(menu, 'the style menu exists')
  // The four levels; 文稿标题 and 编号 are other rows of the same menu, shown in
  // their own state (they have no shortcut).
  const items = menu.all('we-menu-item').filter((item) => item.dataset.level !== undefined)
  assert.deepEqual(items.map((item) => item.all('we-menu-text')[0].textContent), ['正文', '标题 1', '标题 2', '标题 3'])
  assert.deepEqual(items.map((item) => item.all('we-menu-hint')[0].textContent), ['⌥⌘0', '⌥⌘1', '⌥⌘2', '⌥⌘3'])
  // The chosen one is marked, and only it.
  assert.deepEqual(items.map((item) => item.classList.contains('is-checked')), [false, false, true, false])

  items[0].fire('click')
  assert.deepEqual(calls.headings, [0])
  items[3].fire('click')
  assert.deepEqual(calls.headings, [0, 3])
  bar.destroy()
  void dom
})

test('the style button opens its menu and Esc closes it', () => {
  const dom = installDom()
  const { bar } = barWith()
  bar.setState({ marks: {}, heading: 0, recording: false, canCite: true, pendingSuggestions: 0 })
  const button = bar.element.all('we-bar-style-button')[0]
  const menu = globalThis.document.body.all('we-menu')[0]

  assert.equal(menu.hidden, true, 'closed until asked')
  button.fire('click')
  assert.equal(menu.hidden, false)
  assert.equal(button.getAttribute('aria-expanded'), 'true')
  dom.fireDocument('keydown', { key: 'Escape' })
  assert.equal(menu.hidden, true)
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  bar.destroy()
  void dom
})

test('a bar click reports the action and keeps the selection', () => {
  const dom = installDom()
  const { bar, calls } = barWith()
  const bold = barButtons(bar).find((button) => button.dataset.name === '加粗 ⌘B')
  // A word processor keeps focus in the document: mousedown must not move it.
  let prevented = false
  bold.fire('mousedown', {
    preventDefault() {
      prevented = true
    }
  })
  assert.equal(prevented, true)
  bold.fire('click')
  assert.deepEqual(calls.actions, ['bold'])
  bar.destroy()
  void dom
})

test('the bar shows the state it is given: marks, style, recording, review count', () => {
  const dom = installDom()
  const { bar } = barWith()
  bar.setState({
    marks: { bold: true, italic: false, sup: false, sub: false, code: false },
    heading: 2,
    recording: true,
    canCite: false,
    pendingSuggestions: 3
  })
  const byTitle = (title) => barButtons(bar).find((button) => button.dataset.name === title)
  assert.equal(byTitle('加粗 ⌘B').classList.contains('is-active'), true)
  assert.equal(byTitle('斜体 ⌘I').classList.contains('is-active'), false)
  assert.equal(byTitle('建议模式').classList.contains('is-active'), true)
  assert.equal(byTitle('引用文献').disabled, true, 'no picker, no citation button')

  // The review control carries the count as a number, and is only usable when
  // there is something to review.
  const reviewButton = byTitle('审阅')
  assert.equal(reviewButton.disabled, false)
  assert.equal(reviewButton.all('we-bar-badge')[0].textContent, '3')
  assert.equal(bar.element.all('we-bar-style')[0].classList.contains('is-heading'), true)

  bar.setState({
    marks: { bold: false, italic: false, sup: false, sub: false, code: false },
    heading: 0,
    recording: false,
    canCite: true,
    pendingSuggestions: 0
  })
  assert.equal(byTitle('建议模式').classList.contains('is-active'), false)
  assert.equal(byTitle('引用文献').disabled, false)
  assert.equal(reviewButton.disabled, true, 'nothing to review')
  assert.equal(reviewButton.all('we-bar-badge')[0].textContent, '')
  assert.equal(bar.element.all('we-bar-style')[0].classList.contains('is-heading'), false)
  bar.destroy()
  void dom
})

test('the table strip only appears in a table, and reports table actions', () => {
  const dom = installDom()
  const { bar, calls } = barWith()
  const strip = bar.element.all('we-table-bar')[0]
  assert.equal(strip.classList.contains('is-visible'), false)
  bar.setTableVisible(true)
  assert.equal(strip.classList.contains('is-visible'), true)

  const labels = strip.all('we-bar-button').map((button) => button.dataset.name)
  assert.deepEqual(labels, ['加一行', '删一行', '加一列', '删一列', '合并单元格', '拆分单元格', '删除表格'])
  strip.all('we-bar-button').find((button) => button.dataset.name === '合并单元格').fire('click')
  assert.deepEqual(calls.tables, ['cell-merge'])
  assert.equal(strip.all('we-bar-button').at(-1).classList.contains('is-danger'), true)
  bar.destroy()
  void dom
})

test('the cross-reference list opens under its button, inside the pane, and closes on pick or Esc', () => {
  const dom = installDom()
  const { bar } = barWith()
  const picked = []
  bar.openCrossRefs(
    [
      { id: 'f1', label: '图 1　管线' },
      { id: 't1', label: '表 2' }
    ],
    (id) => picked.push(id)
  )
  const popover = globalThis.document.body.all('we-menu-list')[0]
  assert.equal(popover.hidden, false)
  assert.deepEqual(
    popover.all('we-menu-item').map((item) => item.textContent),
    ['图 1　管线', '表 2']
  )
  // Placed by the shared function: below the bar, clamped into the pane.
  const top = Number(popover.style.top.replace('px', ''))
  assert.ok(top >= 38, `the list starts below the bar (${top})`)
  assert.ok(Number(popover.style.maxHeight.replace('px', '')) > 0, 'it is given a height that fits')

  popover.all('we-menu-item')[0].fire('click')
  assert.deepEqual(picked, ['f1'])
  assert.equal(popover.hidden, true)

  bar.openCrossRefs([{ id: 'f1', label: '图 1' }], () => {})
  dom.fireDocument('keydown', { key: 'Escape' })
  assert.equal(popover.hidden, true)

  // A click anywhere else closes it too.
  bar.openCrossRefs([{ id: 'f1', label: '图 1' }], () => {})
  dom.fireDocument('mousedown', { target: new FakeElement('div') })
  assert.equal(popover.hidden, true)
  bar.destroy()
  void dom
})

test('an empty cross-reference list says so instead of opening blank', () => {
  const dom = installDom()
  const { bar } = barWith()
  bar.openCrossRefs([], () => {})
  const popover = globalThis.document.body.all('we-menu-list')[0]
  assert.equal(popover.hidden, false)
  assert.deepEqual(popover.all('we-menu-empty').map((item) => item.textContent), ['无可引用对象'])
  bar.destroy()
  void dom
})

test('the review button drops the list from the bar, and nothing else opens it', () => {
  const dom = installDom()
  const suggested = [
    { id: 'a', author: '模型', time: 't', deleted: '旧的措辞', inserted: '新的措辞', from: 1, to: 2 },
    { id: 'b', author: '模型', time: 't', deleted: '', inserted: '插入的整句。', from: 5, to: 5 }
  ]
  const { bar, review } = barWith()
  review.render(suggested)
  bar.setState({ marks: {}, heading: 0, recording: false, canCite: true, pendingSuggestions: 2 })

  const surface = globalThis.document.body.all('we-menu-review')[0]
  const button = barButtons(bar).find((candidate) => candidate.dataset.name === '审阅')
  assert.equal(surface.hidden, true, 'nothing is open until the button is pressed')
  button.fire('click')
  assert.equal(surface.hidden, false)
  assert.equal(button.getAttribute('aria-expanded'), 'true')

  button.fire('click')
  assert.equal(surface.hidden, true, 'a second press closes it again')

  button.fire('click')
  dom.fireDocument('keydown', { key: 'Escape' })
  assert.equal(surface.hidden, true)

  button.fire('click')
  dom.fireDocument('mousedown', { target: new FakeElement('div') })
  assert.equal(surface.hidden, true)
  bar.destroy()
  void dom
})

test('with nothing pending, the review button opens nothing', () => {
  const dom = installDom()
  const { bar, review } = barWith()
  review.render([])
  bar.setState({ marks: {}, heading: 0, recording: false, canCite: true, pendingSuggestions: 0 })
  const surface = globalThis.document.body.all('we-menu-review')[0]
  barButtons(bar).find((candidate) => candidate.dataset.name === '审阅').fire('click')
  assert.equal(surface.hidden, true)
  bar.destroy()
  void dom
})

test('destroy() takes the bar\u2019s listeners and surfaces with it', () => {
  const dom = installDom()
  const { bar } = barWith()
  assert.equal(dom.listenerCount('mousedown'), 1)
  assert.equal(dom.listenerCount('keydown'), 1)
  const surfaces = globalThis.document.body.children.length
  assert.ok(surfaces >= 3, 'the bar put its surfaces on the body')
  bar.destroy()
  assert.equal(dom.listenerCount('mousedown'), 0)
  assert.equal(dom.listenerCount('keydown'), 0)
  assert.equal(globalThis.document.body.children.length, 0, 'its surfaces are gone, not orphaned')
})

test('the review list is one card per suggestion, deleted text first', () => {
  const dom = installDom()
  const settled = []
  const bulk = []
  const revealed = []
  const review = createReviewList({
    resolve: (id, decision) => settled.push([id, decision]),
    resolveAll: (decision) => bulk.push(decision),
    reveal: (id) => revealed.push(id)
  })

  review.render([
    { id: 'a', author: '模型', time: 't', deleted: '旧的措辞', inserted: '新的措辞', from: 1, to: 2 },
    { id: 'b', author: '模型', time: 't', deleted: '', inserted: '插入的整句。', from: 5, to: 5 }
  ])
  assert.deepEqual(review.element.all('we-review-count').map((span) => span.textContent), ['2 条建议'])
  const cards = review.element.all('we-review-card')
  assert.equal(cards.length, 2)
  // One replacement is one card, with the struck half before the new half.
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

  review.element.all('we-review-text')[1].fire('click')
  assert.deepEqual(revealed, ['b'])

  const head = review.element.all('we-review-head')[0]
  head.all('we-review-action').find((button) => button.textContent === '全部接受').fire('click')
  head.all('we-review-action').find((button) => button.textContent === '全部拒绝').fire('click')
  assert.deepEqual(bulk, ['accept', 'reject'])
  assert.equal(review.count(), 2)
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
  const { bar } = barWith()
  const used = bar.element.all('we-icon').length
  assert.ok(used >= 23, `the bar draws its icons (${used})`)
  // The bar takes its shapes from `ICONS`, so a missing name is an empty glyph.
  for (const name of ['bold', 'italic', 'superscript', 'subscript', 'code', 'list-bullet', 'list-ordered', 'table', 'image', 'formula', 'footnote', 'cite', 'cross-ref', 'suggest', 'review', 'chevron', 'row-add', 'row-remove', 'column-add', 'column-remove', 'cell-merge', 'cell-split', 'quote']) {
    assert.ok(ICONS[name], `icons.ts has ${name}`)
    assert.ok(ICONS[name].includes('<'), `${name} has mark-up`)
  }
  bar.destroy()
  void dom
})
