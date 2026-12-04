/**
 * The outline, without a DOM: the tree the paper has, the section the reader is
 * in, and where the tree may stand.
 *
 * The e2e (`e2e/writing-nav.e2e.mjs`) presses the real rows and measures the
 * real paper; this pins the three decisions behind them, because they are what
 * can be wrong without anything looking wrong: a heading numbered 2.1 where the
 * page prints 2.2, the wrong row lit while the reader scrolls, or the tree
 * taking desk the paper needs.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { Node as PMNode } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { manuscriptInputRules } from '../../src/renderer/src/writing/editor/keymap.ts'
import {
  OUTLINE_GAP,
  OUTLINE_WIDTH,
  activeHeadingIndex,
  manuscriptOutline,
  outlineMode,
  outlineOf,
  outlinePinned,
  outlineRoom,
  resetManuscriptOutline,
  resetOutlinePinned,
  setOutlinePinned
} from '../../src/renderer/src/writing/editor/nav/outline.ts'
import { numberDocument } from '../../src/shared/writing/schema/numbering.ts'

/** A window that never opened a manuscript: one switch, off, no channels. */
function fresh() {
  resetManuscriptOutline()
  resetOutlinePinned()
  setOutlinePinned(false)
}

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const heading = (level, words, attrs = {}) =>
  node('heading', { level, id: `h-${words}`, ...attrs }, words ? [text(words)] : undefined)
const para = (words) => node('paragraph', null, [text(words)])

/** A document as `document.json` holds it, plus a leading title. */
function doc(blocks, attrs = {}) {
  return node('doc', { lang: 'zh', headingNumbering: true, ...attrs }, [
    node('title', null, [text('开题报告')]),
    ...blocks
  ])
}

test('大纲：标题 1–3 按文档顺序成树，编号与纸面一致', () => {
  const document = doc([
    heading(1, '引言'),
    para('第一段。'),
    heading(2, '研究背景'),
    heading(3, '国内现状'),
    heading(2, '研究意义'),
    heading(1, '方法'),
    heading(2, '模型')
  ])
  const rows = outlineOf(document)
  assert.deepEqual(
    rows.map((row) => `${row.level}:${row.number}:${row.text}`),
    ['1:1:引言', '2:1.1:研究背景', '3:1.1.1:国内现状', '2:1.2:研究意义', '1:2:方法', '2:2.1:模型']
  )
  // The same walk the paper prints by: a number here that the page does not
  // print is a row that says the wrong section.
  const numbered = numberDocument(document)
  for (const row of rows) {
    assert.equal(row.number, numbered.objects.get(row.id)?.number ?? '')
  }
})

test('大纲：不编号的标题不占号，后面的编号接得上', () => {
  const rows = outlineOf(
    doc([heading(1, '摘要', { id: 'h-abs', numbered: false }), heading(1, '引言'), heading(2, '背景')])
  )
  assert.deepEqual(
    rows.map((row) => row.number),
    ['', '1', '1.1'],
    '摘要没有编号，但它后面的引言仍是 1'
  )
  assert.equal(rows[0].text, '摘要', '不编号的标题仍然是树里的一行')
})

test('大纲：没有标题就没有树；空标题不成行；表格里的标题不算一节', () => {
  assert.deepEqual(outlineOf(doc([para('正文。')])), [])
  assert.deepEqual(
    outlineOf(doc([heading(1, ''), heading(2, '   '), heading(1, '引言')])).map((row) => row.text),
    ['引言'],
    '空标题没有字可读，也没有地方可去'
  )
  const withTable = doc([
    heading(1, '引言'),
    node('table_block', { id: 't1' }, [
      node('table_caption', null, [text('表题')]),
      node('table', null, [
        node('table_row', null, [
          node('table_cell', null, [heading(2, '格里的标题')])
        ])
      ])
    ])
  ])
  assert.deepEqual(
    outlineOf(withTable).map((row) => row.text),
    ['引言'],
    '一节是页面的一节，表格单元格里的标题不是'
  )
})

test('大纲：标题改一个字只换那一行，文档变了树跟着变', () => {
  const before = outlineOf(doc([heading(1, '引言'), heading(2, '背景')]))
  const after = outlineOf(doc([heading(1, '引言'), heading(2, '研究背景')]))
  assert.equal(before.length, after.length)
  assert.equal(before[0].text, after[0].text)
  assert.notEqual(before[1].text, after[1].text)
  assert.equal(after[1].text, '研究背景')
})

test('当前节：阅读线之上最后一个标题；线以上没有标题时是第一行', () => {
  // Boxes are read top-down; a heading whose top edge is exactly on the line has
  // been reached, which is what makes the mark follow the reader at 1px.
  const tops = [100, 400, 900, 1500]
  assert.equal(activeHeadingIndex(tops, -20), 0, '线在第一个标题之上时，读者还在第一节')
  assert.equal(activeHeadingIndex(tops, 100), 0)
  assert.equal(activeHeadingIndex(tops, 399), 0)
  assert.equal(activeHeadingIndex(tops, 400), 1, '标题一碰到阅读线就换成它')
  assert.equal(activeHeadingIndex(tops, 1200), 2)
  assert.equal(activeHeadingIndex(tops, 5000), 3, '文档末尾仍是最后一节')
  assert.equal(activeHeadingIndex([], 200), 0, '没有标题时没有当前节，返回 0 而不崩')
})

test('当前节：标题树的盒子按行给，滚动只换亮着的那一行', () => {
  const tops = [0, 120, 240]
  const seen = [-10, 60, 130, 250].map((line) => activeHeadingIndex(tops, line))
  assert.deepEqual(seen, [0, 0, 1, 2])
})

test('位置：纸面左侧空白 ≥ 216 才常驻，宽度是 min(200, 空白 − 16)', () => {
  assert.equal(OUTLINE_WIDTH, 200)
  assert.equal(OUTLINE_GAP, 216)
  assert.deepEqual(outlineRoom(74), { resident: false, width: 58 }, '1280 加右栏：空白只够一条窄列')
  assert.deepEqual(outlineRoom(133), { resident: false, width: 117 })
  assert.deepEqual(outlineRoom(215), { resident: false, width: 199 }, '差 1px 还不算够')
  assert.deepEqual(outlineRoom(216), { resident: true, width: 200 })
  assert.deepEqual(outlineRoom(263), { resident: true, width: 200 }, '更宽时仍是 200，不再长')
  assert.deepEqual(outlineRoom(0), { resident: false, width: 0 })
  assert.equal(outlineRoom(-40).width, 0, '量出负数时也不给负宽')
})

test('状态机：宽窗由开关决定，窄窗只有一次性浮层，浮层不动开关', () => {
  fresh()
  const outline = manuscriptOutline('manuscript:p1:开题报告')
  // Wide desk, switch off: nothing on screen.
  outline.measure(300)
  assert.equal(outline.mode, 'hidden')
  outline.toggle()
  assert.equal(outline.pinned, true)
  assert.equal(outline.mode, 'resident')

  // Going narrow hides the tree and does not turn it into a panel; widening
  // brings it back, which is what makes the desk a measurement and not a mode.
  outline.measure(74)
  assert.equal(outline.mode, 'hidden')
  assert.equal(outline.pinned, true, '变窄不该把开关关掉')
  outline.measure(300)
  assert.equal(outline.mode, 'resident')

  // Narrow: the button is a one-off panel, and pressing it again closes it.
  outline.measure(74)
  outline.toggle()
  assert.equal(outline.overlay, true)
  assert.equal(outline.mode, 'overlay')
  outline.toggle()
  assert.equal(outline.overlay, false)
  assert.equal(outline.mode, 'hidden')
  assert.equal(outline.pinned, true, '浮层从来不改开关')

  // Widening while the panel is open closes the panel; the switch decides.
  outline.toggle()
  assert.equal(outline.mode, 'overlay')
  outline.measure(300)
  assert.equal(outline.overlay, false)
  assert.equal(outline.mode, 'resident', '开关是开着的，树回到纸面旁')
})

test('状态机：开关关着时变宽也不显示，没有标题就没有可开的东西', () => {
  fresh()
  const outline = manuscriptOutline('manuscript:p1:乙')
  outline.measure(300)
  assert.equal(outline.mode, 'hidden')
  outline.setCount(3)
  assert.equal(outline.count, 3)
  outline.measure(74)
  outline.toggle()
  assert.equal(outline.mode, 'overlay')
  outline.setCount(0)
  assert.equal(outline.overlay, false, '文稿里没有标题了，浮层跟着关掉')
  assert.equal(outline.mode, 'hidden')
})

test('状态机：两篇文稿各一个通道，同一个窗口里不互相打扰', () => {
  fresh()
  const first = manuscriptOutline('manuscript:p1:甲')
  const second = manuscriptOutline('manuscript:p1:乙')
  first.measure(300)
  second.measure(74)
  first.toggle()
  assert.equal(first.mode, 'resident')
  assert.equal(second.mode, 'hidden', '另一篇文稿没有跟着打开')
  second.setCount(2)
  second.toggle()
  assert.equal(second.mode, 'overlay')
  assert.equal(first.mode, 'resident')
})

test('偏好：默认关，写进 localStorage，再开一篇读回来', () => {
  try {
    window.localStorage?.removeItem('outlinePinned')
  } catch {
    // No storage in this process: the module's own memory is the switch.
  }
  resetOutlinePinned()
  assert.equal(outlinePinned(), false, '读者没开过时默认关')
  setOutlinePinned(true)
  assert.equal(outlinePinned(), true)
  resetManuscriptOutline()
  const reopened = manuscriptOutline('manuscript:p1:丙')
  assert.equal(reopened.pinned, true, '关掉再打开仍是读者上次的选择')
  setOutlinePinned(false)
  assert.equal(manuscriptOutline('manuscript:p1:丁').pinned, false)
})

test('纯函数与编辑器无关：一份用输入规则打出来的文稿也有树', () => {
  // The tree is read from the document, not from the DOM: a heading typed with
  // `# ` is a section the moment the input rule makes it one. The typing goes
  // through the rule itself, the way `editor.test.mjs` drives it.
  const plugin = manuscriptInputRules(schema)
  // No title in this one: the caret goes into the first body paragraph, which is
  // where a heading is typed.
  let state = EditorState.create({
    doc: node('doc', { lang: 'zh' }, [para('正文。')]),
    plugins: [plugin]
  })
  const start = 1
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, start)))
  const view = {
    get state() {
      return state
    },
    dispatch(tr) {
      state = state.applyTransaction(tr).state
    },
    composing: false,
    posAtDOM: () => start
  }
  for (const character of '# 引言') {
    const handled = plugin.props.handleTextInput?.call(
      plugin,
      view,
      state.selection.from,
      state.selection.from,
      character
    )
    if (!handled) view.dispatch(state.tr.insertText(character))
  }
  const rows = outlineOf(state.doc)
  assert.equal(rows.length, 1, `输入规则之后应当有一个标题：${state.doc.textContent}`)
  assert.equal(rows[0].level, 1)
  // The heading holds the line's words: the reader presses Enter after it.
  assert.equal(rows[0].text.startsWith('引言'), true, `标题是「${rows[0].text}」`)
})

test('大体量文稿：261 块的文档一次读完不退化', () => {
  const blocks = []
  for (let index = 0; index < 30; index += 1) {
    blocks.push(heading(1, `第 ${index + 1} 章`))
    for (let line = 0; line < 7; line += 1) blocks.push(para(`正文 ${index}-${line}。`))
    blocks.push(heading(2, `第 ${index + 1} 章之 ${index + 1}`))
  }
  const document = doc(blocks)
  let count = 0
  document.descendants(() => {
    count += 1
    return true
  })
  assert.ok(count >= 240, `样例只有 ${count} 块`)
  const rows = outlineOf(document)
  assert.equal(rows.length, 60)
  assert.equal(rows[0].number, '1')
  assert.equal(rows.at(-1).number, '30.1', `最后一个二级标题的编号是 ${rows.at(-1).number}`)
  const pm = new PMNode(document.type, document.attrs, document.content, document.marks)
  assert.equal(outlineOf(pm).length, rows.length, '同一份文档读两次得到同一个树')
})
