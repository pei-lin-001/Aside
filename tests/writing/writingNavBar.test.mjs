/**
 * The format bar's folding, without a DOM: which parts stay on the row at a
 * given width.
 *
 * The widths are the ones the bar measures for the controls it has today — 26px
 * per icon button, 84px for the style control, 78px for the list group (three
 * buttons), 52px for two adjacent buttons, and ~6px of gap plus separator at a
 * group boundary. They are written out here as literals because the arithmetic
 * is what is under test; a stylesheet change moves the real numbers, and the e2e
 * measures the real row.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { layoutAt } from '../../src/renderer/src/writing/editor/layout/commands.ts'
import {
  FOLD_ORDER,
  ROW_ORDER,
  foldedParts
} from '../../src/renderer/src/writing/editor/nav/fold.ts'
import { indentStep, inListItem } from '../../src/renderer/src/writing/editor/nav/keys.ts'

/**
 * The row as the bar measures it: 476px at a 1280 window, where the paper leaves
 * it 500. Seven groups — 样式 84, 加粗 斜体 104, 对齐 31, 缩进 57, 列表 引文 83,
 * 插入 31, 建议模式 审阅 57 — and six boundaries of 2px margin, 2px gap and 6px
 * of padding plus hairline (`nav/nav.css`).
 */
const TOTAL = 476

/**
 * The parts that may leave, in row order, with what each one saves the row.
 *
 * A part inside a group (上标, 下标) is its button; a part that is a whole group
 * also carries the 10px boundary in front of it.
 */
const PARTS = [
  // The trailing marks sit side by side inside their own group: a button each,
  // no separator.
  { id: 'mark-sup', width: 26 },
  { id: 'mark-sub', width: 26 },
  { id: 'align', width: 26 + 10 },
  { id: 'indent', width: 52 + 10 },
  // 无序 / 有序 / 引文.
  { id: 'list', width: 78 + 10 },
  { id: 'insert', width: 26 + 10 },
  // 建议模式 / 审阅 — the row's last group, so no boundary behind it.
  { id: 'suggest', width: 52 }
]
/** The 更多 button, and the boundary it stands in. */
const MORE = 26 + 2 + 4
/** What is left on the row when every part has gone: 样式 and 加粗 斜体. */
const FIXED = TOTAL - PARTS.reduce((sum, part) => sum + part.width, 0)
const STRIP = 26 * 7 + 4

/** The bar's own call, with one room to fill. */
function fold(available, { parts = PARTS, total = TOTAL, reserve = 0 } = {}) {
  return foldedParts({ available, total, parts, more: MORE, reserve })
}

const rowIds = (available) => {
  const hidden = new Set(fold(available))
  return ROW_ORDER.filter((id) => PARTS.some((part) => part.id === id) && !hidden.has(id))
}

/** The width the row takes once those parts are gone. */
const rowWidth = (available) => {
  const hidden = new Set(fold(available))
  return (
    FIXED +
    PARTS.filter((part) => !hidden.has(part.id)).reduce((sum, part) => sum + part.width, 0) +
    (hidden.size ? MORE : 0)
  )
}

test('at 1280 every group is on the row and there is no 更多', () => {
  // Measured in the app: a 1280 window leaves the bar 536px wide, 24px of
  // padding on the left and 12 on the right.
  const available = 536 - 36
  assert.deepEqual(fold(available), [], '1280 宽时不该折起任何一组')
  assert.ok(TOTAL <= available, `整行 ${TOTAL} 应放得进 ${available}`)
})

test('at 900 the row still fits, and the first parts to leave are the design’s', () => {
  // A 900 window also leaves 500px (the left column is folded there by default).
  assert.deepEqual(fold(500), [], '900 宽的默认档也放得下整行')
  // With the left column unfolded by hand the same window leaves 280px, and
  // that is the case the fold order exists for: 第 5 组 → 第 4 组 → 上下标.
  assert.deepEqual(fold(460), ['list'], '先折的是第 5 组（列表 / 引文）')
  assert.deepEqual(fold(380), ['list', 'indent'], '其次第 4 组（缩进）')
  assert.deepEqual(
    fold(300),
    ['list', 'indent', 'mark-sub', 'mark-sup', 'suggest'],
    '再折第 2 组的上下标，然后才是 建议模式/审阅'
  )
  // 对齐 and 插入 are still on the row at that width.
  assert.deepEqual(rowIds(300), ['align', 'insert'])
})

test('at 600 the row keeps the insertions and drops the rest, without overflowing', () => {
  const available = 280
  assert.deepEqual(fold(available), ['list', 'indent', 'mark-sub', 'mark-sup', 'suggest'])
  assert.ok(rowWidth(available) <= available, `折完还占 ${rowWidth(available)}，放不进 ${available}`)
  // No real window is narrower than 900, but the order still holds if one were:
  // 对齐 goes before 插入, and 插入 goes last of all.
  assert.deepEqual(fold(240), ['list', 'indent', 'mark-sub', 'mark-sup', 'suggest', 'align'])
  assert.deepEqual(fold(200), [
    'list',
    'indent',
    'mark-sub',
    'mark-sup',
    'suggest',
    'align',
    'insert'
  ])
  assert.equal(fold(120).length, 7, '没有可折的了，答案不再变短')
  assert.deepEqual(rowIds(120), [], '样式和加粗斜体永远在行上')
})

test('the table strip is context: it leaves last, and only when it is there', () => {
  const parts = [...PARTS, { id: 'table', width: STRIP }]
  const total = TOTAL + STRIP
  // A narrowing row in a table loses the same parts in the same order, and the
  // strip stays while they are still on the row.
  assert.deepEqual(fold(420, { parts, total }), ['list', 'indent', 'mark-sub', 'mark-sup', 'table'])
  assert.deepEqual(fold(300, { parts, total }), [
    'list',
    'indent',
    'mark-sub',
    'mark-sup',
    'table',
    'suggest'
  ])
  // A row that never had a strip never loses one.
  assert.equal(fold(300).includes('table'), false)
})

test('the order never reaches 样式 or 加粗 斜体, and 插入 goes last of all', () => {
  assert.deepEqual(
    FOLD_ORDER,
    ['list', 'indent', 'mark-sub', 'mark-sup', 'table', 'suggest', 'align', 'insert'],
    '折叠顺序：第 5 组 → 第 4 组 → 第 2 组的上下标 → 建议模式/审阅 → 对齐 → 插入'
  )
  assert.deepEqual(fold(0).slice().sort(), [
    'align',
    'indent',
    'insert',
    'list',
    'mark-sub',
    'mark-sup',
    'suggest'
  ])
  for (const id of ['style', 'mark-bold', 'mark-italic']) {
    assert.equal(fold(0).includes(id), false, `${id} 不该被折起`)
  }
  // 插入 is the most used of the three and the last to go.
  assert.equal(FOLD_ORDER[FOLD_ORDER.length - 1], 'insert')
})

test('a returning part needs a little more room, so a control does not flicker', () => {
  // Six pixels of room above what the row needs: enough to fit, not enough to
  // stay — a badge or a style label would push it out again.
  assert.deepEqual(fold(TOTAL + 6), [])
  assert.deepEqual(fold(TOTAL + 6, { reserve: 16 }), ['list'], '余量不足 16px 时仍留在 更多 里')
  // Once it truly has room, the reserve does not keep it out.
  assert.deepEqual(fold(TOTAL + 20, { reserve: 16 }), [])
})

/**
 * ⌘[ and ⌘] belong to the list where there is one, and to the paragraph
 * wherever there is not. The list's own bindings live in the editor's keymap
 * (`keymap.ts`), which is asked *after* the groups' plugins, so the only way the
 * list keeps its keys is this group declining them.
 */
const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const para = (value) => node('paragraph', null, value ? [schema.text(value)] : [])
const docWith = (...blocks) => schema.node('doc', null, [node('title', null, [schema.text('标题')]), ...blocks])

/** A caret just inside the block at `index` of the body. */
function caretIn(doc, index) {
  let pos = 0
  for (let i = 0; i < index; i += 1) pos += doc.child(i).nodeSize
  return TextSelection.create(doc, pos + 1)
}

const stateAt = (doc, index) => EditorState.create({ doc, selection: caretIn(doc, index) })

/** Runs a command and answers the state it produced, if it changed anything. */
function apply(command, state) {
  let next = null
  const handled = command(state, (transaction) => {
    next = state.apply(transaction)
  })
  return { handled, next }
}

test('⌘] indents the paragraph at the caret one step, and ⌘[ takes it back', () => {
  const doc = docWith(para('正文一段'), para('正文二段'))
  const start = stateAt(doc, 1)
  const wider = apply(indentStep(schema, 1), start)
  assert.equal(wider.handled, true, '正文里 ⌘] 由这一组接住')
  assert.ok(wider.next, '它真的改了文档')
  assert.equal(layoutAt(wider.next).indentLeft, 1, '缩进从 0 到 1')
  const back = apply(indentStep(schema, -1), wider.next)
  assert.equal(back.handled, true)
  assert.equal(layoutAt(back.next).indentLeft, 0, '⌘[ 退回 0')
})

/** A caret in the last text of the document — the list item, in this test. */
function caretOnText(doc) {
  let found = null
  doc.descendants((current, pos) => {
    if (current.isText) found = pos + 1
    return true
  })
  assert.ok(found !== null, '文档里没有文字')
  return TextSelection.create(doc, found)
}

test('inside a list item the same keys stay the list’s: the group declines them', () => {
  const list = node('bullet_list', null, [node('list_item', null, [para('第一项')])])
  const doc = docWith(list)
  const inside = EditorState.create({ doc, selection: caretOnText(doc) })
  assert.equal(inListItem(inside, schema), true)
  // `false`, not "handled, nothing to do": ProseMirror then tries the editor's
  // own 降级 / 升级 bindings, which is what a list item means by ⌘[ and ⌘].
  const step = apply(indentStep(schema, 1), inside)
  assert.equal(step.handled, false, '列表里的 ⌘] 要留给降级')
  assert.equal(step.next, null, '没有派发任何事务')
  assert.equal(inListItem(stateAt(docWith(para('正文')), 1), schema), false, '正文里不是列表')
})
