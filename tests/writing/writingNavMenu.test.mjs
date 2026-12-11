/**
 * The right-click menu's rows and corner, without a DOM.
 *
 * The surface (`contextMenu.ts`) is measured by `e2e/writing-nav.e2e.mjs`; what
 * is checked here is the arithmetic a screenshot cannot see: which rows appear
 * for a press with and without a selection, that a group which answered nothing
 * leaves no hairline behind, and that the box flips and pulls itself back inside
 * the window at its edges.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { buildMenuEntries, placeMenuAt } from '../../src/renderer/src/writing/editor/nav/menu.ts'

/** What a clipboard command did, recorded instead of run. */
const pressed = []
const actions = {
  cut: () => pressed.push('cut'),
  copy: () => pressed.push('copy'),
  paste: () => pressed.push('paste'),
  pastePlain: () => pressed.push('pastePlain')
}

const row = (id, label, extra = {}) => ({ id, label, run: () => {}, ...extra })
const group = (id, items) => ({ id, items })

/** The labels in menu order, so a missing or reordered row is a diff. */
const labels = (entries) =>
  entries.filter((entry) => entry.kind === 'row').map((entry) => entry.row.label)
const separators = (entries) =>
  entries.filter((entry) => entry.kind === 'separator').map((entry) => entry.id)

test('无选区：四条剪贴板命令，剪切与复制不可用，分隔线一条也没有', () => {
  const entries = buildMenuEntries({ hasSelection: false, actions, groups: [] })
  assert.deepEqual(labels(entries), ['剪切', '复制', '粘贴', '粘贴为纯文本'])
  assert.deepEqual(separators(entries), [])
  const rows = entries.filter((entry) => entry.kind === 'row').map((entry) => entry.row)
  assert.equal(rows[0].disabled, true, '没有选区时剪切仍可执行')
  assert.equal(rows[1].disabled, true, '没有选区时复制仍可执行')
  assert.equal(rows[2].disabled, false)
  assert.equal(rows[3].disabled, false)
  // The shortcut column is part of the row, not a decoration added by the surface.
  assert.deepEqual(
    rows.map((item) => item.shortcut),
    ['⌘X', '⌘C', '⌘V', '⇧⌘V']
  )
})

test('有选区：剪切与复制可用，各自跑到自己的命令上', () => {
  const entries = buildMenuEntries({ hasSelection: true, actions, groups: [] })
  const rows = entries.filter((entry) => entry.kind === 'row').map((entry) => entry.row)
  assert.deepEqual(
    rows.map((item) => item.disabled),
    [false, false, false, false]
  )
  pressed.length = 0
  for (const item of rows) item.run()
  assert.deepEqual(pressed, ['cut', 'copy', 'paste', 'pastePlain'])
})

test('各组按顺序接在剪贴板后面，组间一条分隔线', () => {
  const entries = buildMenuEntries({
    hasSelection: true,
    actions,
    groups: [group('image', [row('image-replace', '替换图片'), row('image-delete', '删除')]), group('list', [row('list-restart', '重新从 1 开始')])]
  })
  assert.deepEqual(labels(entries), [
    '剪切',
    '复制',
    '粘贴',
    '粘贴为纯文本',
    '替换图片',
    '删除',
    '重新从 1 开始'
  ])
  assert.deepEqual(separators(entries), ['sep-image', 'sep-list'])
  // A separator always stands between two rows, never at either end.
  assert.equal(entries[0].kind, 'row')
  assert.equal(entries.at(-1).kind, 'row')
})

test('空的组整组消失，也不会留下它前面的分隔线', () => {
  const entries = buildMenuEntries({
    hasSelection: false,
    actions,
    groups: [group('image', []), group('table', [row('table-delete', '删除表格')]), group('list', [])]
  })
  assert.deepEqual(labels(entries), ['剪切', '复制', '粘贴', '粘贴为纯文本', '删除表格'])
  assert.deepEqual(separators(entries), ['sep-table'])
})

test('组的行带着快捷键、不可用状态和自己的动作', () => {
  let ran = 0
  const entries = buildMenuEntries({
    hasSelection: false,
    actions,
    groups: [
      group('list', [
        {
          id: 'list-continue',
          label: '继续上一列表编号',
          shortcut: '⌘↩',
          disabled: true,
          run: () => {
            ran += 1
          }
        }
      ])
    ]
  })
  const row = entries.find((entry) => entry.kind === 'row' && entry.row.id === 'list-continue').row
  assert.equal(row.shortcut, '⌘↩')
  assert.equal(row.disabled, true)
  assert.equal(ran, 0)
})

test('末组留给选区动作：有行时排在最后，没有行时不存在', () => {
  const selection = [row('selection-rewrite', '改写')]
  const withRows = buildMenuEntries({
    hasSelection: true,
    actions,
    groups: [group('image', [row('image-delete', '删除')])],
    selection
  })
  assert.deepEqual(labels(withRows), ['剪切', '复制', '粘贴', '粘贴为纯文本', '删除', '改写'])
  assert.deepEqual(separators(withRows), ['sep-image', 'sep-selection'])

  const without = buildMenuEntries({
    hasSelection: true,
    actions,
    groups: [group('image', [row('image-delete', '删除')])],
    selection: []
  })
  assert.deepEqual(labels(without), ['剪切', '复制', '粘贴', '粘贴为纯文本', '删除'])
  assert.deepEqual(separators(without), ['sep-image'])
})

const BOUNDS = { top: 0, left: 0, right: 1280, bottom: 900 }
const SIZE = { width: 200, height: 240 }

test('窗口中间：菜单在指针的右下方，留一点缝', () => {
  const at = placeMenuAt({ x: 600, y: 300 }, SIZE, BOUNDS)
  assert.equal(at.side, 'below')
  assert.equal(at.left, 600)
  assert.equal(at.top, 302)
  assert.ok(at.maxHeight >= SIZE.height, `下方有 598px，却只给了 ${at.maxHeight}`)
})

test('贴右下角：翻到指针上方，并且整盒留在窗口里', () => {
  const at = placeMenuAt({ x: 1272, y: 894 }, SIZE, BOUNDS)
  assert.equal(at.side, 'above')
  assert.equal(at.top, 894 - 2 - SIZE.height)
  assert.equal(at.left, 1280 - 8 - SIZE.width)
  assert.ok(at.left >= 8)
  assert.ok(at.left + SIZE.width <= BOUNDS.right - 8)
  assert.ok(at.top >= BOUNDS.top + 8)
  assert.ok(at.top + SIZE.height <= BOUNDS.bottom - 8)
})

test('贴左边：右边缘越界时向左收，不越过窗格左沿', () => {
  const at = placeMenuAt({ x: 4, y: 100 }, SIZE, { ...BOUNDS, left: 120, right: 900 })
  assert.equal(at.left, 120 + 8)
  assert.equal(at.side, 'below')
})

test('上下都放不下时给一个能滚的高度，盒子仍不出界', () => {
  const at = placeMenuAt({ x: 400, y: 500 }, SIZE, { top: 400, left: 0, right: 1280, bottom: 620 })
  assert.ok(at.maxHeight >= 0)
  assert.ok(at.top >= 400)
  assert.ok(at.top + at.maxHeight <= 620)
})
