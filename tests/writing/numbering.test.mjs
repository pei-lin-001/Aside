import assert from 'node:assert/strict'
import test from 'node:test'

import {
  captionLine,
  citationClusterText,
  crossRefText,
  equationNumber,
  kindLabel,
  numberDocument,
  plainText
} from '../../src/shared/writing/schema/numbering.ts'
import { minDuration } from '../helpers/timing.mjs'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const para = (value) =>
  node('paragraph', null, value === undefined ? undefined : typeof value === 'string' ? [text(value)] : value)

function docOf(children, attrs = {}) {
  return node('doc', { lang: 'zh', headingNumbering: true, ...attrs }, children)
}

test('figures, tables and equations are numbered independently, in document order', () => {
  const doc = docOf([
    node('figure', { id: 'f1' }, [node('image', { src: 'a.png' }), node('figure_caption', null, [text('一')])]),
    node('math_display', { id: 'e1', latex: 'x' }),
    node('table_block', { id: 't1' }, [
      node('table_caption', null, [text('表一')]),
      node('table', null, [node('table_row', null, [node('table_cell', null, [para('a')])])])
    ]),
    node('figure', { id: 'f2' }, [node('image', { src: 'b.png' })]),
    node('math_display', { id: 'e2', latex: 'y' })
  ])
  const numbering = numberDocument(doc)
  assert.equal(numbering.objects.get('f1').number, '1')
  assert.equal(numbering.objects.get('f2').number, '2')
  assert.equal(numbering.objects.get('t1').number, '1')
  assert.equal(numbering.objects.get('e1').number, '1')
  assert.equal(numbering.objects.get('e2').number, '2')
  // Caption text is kept so a "see figure" list can show it.
  assert.equal(numbering.objects.get('f1').text, '一')
  assert.equal(numbering.objects.get('t1').text, '表一')
})

test('deleting a figure renumbers the ones after it, with no stored number to update', () => {
  const make = (ids) =>
    docOf(ids.map((id) => node('figure', { id }, [node('image', { src: `${id}.png` })])))
  const before = numberDocument(make(['a', 'b', 'c']))
  assert.deepEqual(['a', 'b', 'c'].map((id) => before.objects.get(id).number), ['1', '2', '3'])
  const after = numberDocument(make(['a', 'c']))
  assert.equal(after.objects.get('a').number, '1')
  assert.equal(after.objects.get('c').number, '2')
  // The id is the only thing a cross reference stores, which is why every
  // exporter re-runs this function instead of printing a stored number.
  assert.equal(after.objects.has('b'), false)
})

test('headings number as 1 / 1.1 / 1.1.1 and reset the deeper level', () => {
  const doc = docOf([
    node('heading', { level: 1, id: 'h1' }, [text('甲')]),
    node('heading', { level: 2, id: 'h2a' }, [text('乙')]),
    node('heading', { level: 3, id: 'h3a' }, [text('丙')]),
    node('heading', { level: 2, id: 'h2b' }, [text('丁')]),
    node('heading', { level: 3, id: 'h3b' }, [text('戊')]),
    node('heading', { level: 1, id: 'h1b' }, [text('己')]),
    node('heading', { level: 2, id: 'h2c' }, [text('庚')])
  ])
  const numbering = numberDocument(doc)
  const numbers = ['h1', 'h2a', 'h3a', 'h2b', 'h3b', 'h1b', 'h2c'].map((id) => numbering.objects.get(id).number)
  assert.deepEqual(numbers, ['1', '1.1', '1.1.1', '1.2', '1.2.1', '2', '2.1'])
})

test('heading numbering can be turned off, but the ids still resolve', () => {
  const doc = docOf([node('heading', { level: 1, id: 'h' }, [text('甲')])], { headingNumbering: false })
  const numbering = numberDocument(doc, { headingNumbering: false })
  assert.equal(numbering.objects.get('h').number, '')
  assert.equal(numbering.objects.get('h').text, '甲')
})

test('footnotes are numbered in document order and their bodies are not walked for objects', () => {
  const doc = docOf([
    para([text('一'), node('footnote', { id: 'n1' }, [para('脚注一')]), text('二')]),
    para([
      text('三'),
      node('footnote', { id: 'n2' }, [
        para('脚注二'),
        // A figure inside a footnote must not consume a main-text number.
        node('figure', { id: 'fn-fig' }, [node('image', { src: 'x.png' })])
      ])
    ]),
    node('figure', { id: 'real-fig' }, [node('image', { src: 'y.png' })])
  ])
  const numbering = numberDocument(doc)
  assert.deepEqual(numbering.footnotes.map((note) => note.id), ['n1', 'n2'])
  assert.deepEqual(numbering.footnotes.map((note) => note.number), [1, 2])
  assert.equal(numbering.objects.get('real-fig').number, '1')
  assert.equal(numbering.objects.has('fn-fig'), false)
})

test('citations are numbered by first appearance and repeats keep their number', () => {
  const doc = docOf([
    para([node('citation', { ids: ['b'] }), node('citation', { ids: ['a', 'c'] })]),
    para([node('citation', { ids: ['a'] }), node('citation', { ids: ['b'], locator: '3' })])
  ])
  const numbering = numberDocument(doc)
  assert.deepEqual(numbering.citationOrder, ['b', 'a', 'c'])
  assert.equal(numbering.citations.length, 4)
  assert.equal(numbering.citations[1].ids.join(','), 'a,c')
  assert.equal(numbering.citations[3].locator, '3')
  assert.equal(citationClusterText(numbering, ['b'], null), '[1]')
  assert.equal(citationClusterText(numbering, ['a', 'b'], null), '[1,2]')
  assert.equal(citationClusterText(numbering, ['a', 'b', 'c'], null), '[1-3]')
  assert.equal(citationClusterText(numbering, ['b'], '3'), '[1]3')
})

test('cross references resolve to label or number form, and to "??" when missing', () => {
  const doc = docOf([node('figure', { id: 'f' }, [node('image', { src: 'a.png' })])])
  const numbering = numberDocument(doc)
  assert.equal(crossRefText(numbering, 'f', 'label', 'zh'), '图 1')
  assert.equal(crossRefText(numbering, 'f', 'number', 'zh'), '1')
  assert.equal(crossRefText(numbering, 'f', 'label', 'en'), 'Figure 1')
  assert.equal(crossRefText(numbering, 'gone', 'label', 'zh'), '??')
  assert.equal(crossRefText(numbering, null, 'number', 'zh'), '??')
})

test('an unnumbered heading takes no number and leaves the count alone', () => {
  const doc = docOf([
    node('heading', { level: 1, id: 'h1' }, [text('研究背景')]),
    node('heading', { level: 2, id: 'h11' }, [text('现状')]),
    // 参考文献 sits between two numbered sections and must not shift them.
    node('heading', { level: 1, id: 'refs', numbered: false }, [text('参考文献')]),
    node('heading', { level: 1, id: 'h2' }, [text('研究方法')]),
    node('heading', { level: 2, id: 'h21' }, [text('模型')]),
    node('heading', { level: 1, id: 'thanks', numbered: false }, [text('致谢')]),
    node('heading', { level: 1, id: 'h3' }, [text('结论')])
  ])
  const numbering = numberDocument(doc)
  const numbers = (id) => numbering.objects.get(id)?.number
  assert.deepEqual(['h1', 'h11', 'h2', 'h21', 'h3'].map(numbers), ['1', '1.1', '2', '2.1', '3'])
  assert.deepEqual(['refs', 'thanks'].map(numbers), ['', ''], 'an unnumbered heading has no number')

  // A cross reference to it prints the heading's own words; a numbered one
  // still prints its number.
  assert.equal(crossRefText(numbering, 'refs', 'label', 'zh'), '参考文献')
  assert.equal(crossRefText(numbering, 'refs', 'number', 'zh'), '参考文献')
  assert.equal(crossRefText(numbering, 'h2', 'label', 'zh'), '节 2')
})

test('switching a heading back to numbered renumbers it and the sections after it', () => {
  const hold = node('heading', { level: 1, id: 'h1' }, [text('一')])
  const loose = node('heading', { level: 1, id: 'h2', numbered: false }, [text('摘要')])
  const tail = node('heading', { level: 1, id: 'h3' }, [text('三')])
  assert.deepEqual(
    ['h1', 'h2', 'h3'].map((id) => numberDocument(docOf([hold, loose, tail])).objects.get(id).number),
    ['1', '', '2']
  )
  const back = node('heading', { level: 1, id: 'h2', numbered: true }, [text('摘要')])
  assert.deepEqual(
    ['h1', 'h2', 'h3'].map((id) => numberDocument(docOf([hold, back, tail])).objects.get(id).number),
    ['1', '2', '3']
  )
})

test('kind labels and display forms are the ones every exporter prints', () => {
  assert.deepEqual(['figure', 'table', 'equation', 'heading'].map((kind) => kindLabel(kind, 'zh')), ['图', '表', '式', '节'])
  assert.deepEqual(['figure', 'table', 'equation', 'heading'].map((kind) => kindLabel(kind, 'en')), [
    'Figure',
    'Table',
    'Equation',
    'Section'
  ])
  assert.equal(equationNumber('3'), '(3)')
  const doc = docOf([
    node('table_block', { id: 't' }, [
      node('table_caption', null, [text('对比')]),
      node('table', null, [node('table_row', null, [node('table_cell', null, [para('a')])])])
    ])
  ])
  const numbering = numberDocument(doc)
  assert.equal(captionLine(numbering, numbering.objects.get('t'), 'zh'), '表 1　对比')
})

test('plainText flattens atoms the way the exporters print them', () => {
  const figure = node('figure', { id: 'f' }, [
    node('image', { src: 'a.png', alt: '图片' }),
    node('figure_caption', null, [text('题'), node('math_inline', { latex: 'x' })])
  ])
  // Inline math has no text content: the caption's text is the prose only.
  assert.equal(plainText(figure), '题')
})

test('numbering a 1 700-node document stays linear', async () => {
  const children = []
  for (let i = 0; i < 600; i += 1) {
    children.push(node('heading', { level: 2, id: `h${i}` }, [text(`节 ${i}`)]))
    children.push(para([text('正文'), node('math_inline', { latex: 'x' })]))
    if (i % 20 === 0) children.push(node('figure', { id: `f${i}` }, [node('image', { src: 'a.png' })]))
  }
  const doc = docOf(children)
  const { ms, result: numbering } = await minDuration(() => numberDocument(doc))
  assert.equal(numbering.objects.size, 630)
  // A single walk; 200 ms would already be too slow to run on each keystroke.
  assert.ok(ms < 100, `numberDocument took ${ms.toFixed(1)} ms`)
})

test('手写章号推进计数器：第八章下的自动 ## 是 8.1', () => {
  const doc = docOf([
    node('heading', { level: 1, id: 'm1', numbered: false }, [text('第八章 研究现状')]),
    node('heading', { level: 2, id: 'a1' }, [text('研究方案')]),
    node('heading', { level: 3, id: 'a2' }, [text('技术路线')]),
    node('heading', { level: 1, id: 'm2', numbered: false }, [text('三、方法')]),
    node('heading', { level: 2, id: 'b1' }, [text('数据')])
  ])
  const numbering = numberDocument(doc)
  assert.deepEqual(
    ['m1', 'a1', 'a2', 'm2', 'b1'].map((id) => numbering.objects.get(id).number),
    ['', '8.1', '8.1.1', '', '3.1']
  )
})

test('手写章号读不出数字时按 +1 推进；摘要这种不编号的标题不推进', () => {
  const doc = docOf([
    node('heading', { level: 1, id: 'm', numbered: false }, [text('第一章 绪论')]),
    node('heading', { level: 2, id: 'a' }, [text('背景')]),
    node('heading', { level: 1, id: 'digest', numbered: false }, [text('摘要')]),
    node('heading', { level: 2, id: 'after' }, [text('关键词')])
  ])
  const numbering = numberDocument(doc)
  assert.equal(numbering.objects.get('a').number, '1.1')
  // 摘要 takes no number and leaves the counters alone; 关键词 still belongs
  // to chapter 1 and is 1.2.
  assert.equal(numbering.objects.get('digest').number, '')
  assert.equal(numbering.objects.get('after').number, '1.2')
})

test('题注：手写编号不重复；空题注不打印编号', () => {
  const table = (id, caption) =>
    node('table_block', { id }, [
      node('table_caption', null, caption === undefined ? [] : [text(caption)]),
      node('table', null, [node('table_row', null, [node('table_cell', null, [para('a')])])])
    ])
  const doc = docOf([table('t1', '表 1 研究进度安排'), table('t2', '对比'), table('t3')])
  const numbering = numberDocument(doc)
  assert.equal(captionLine(numbering, numbering.objects.get('t1'), 'zh'), '表 1 研究进度安排')
  assert.equal(captionLine(numbering, numbering.objects.get('t2'), 'zh'), '表 2　对比')
  assert.equal(captionLine(numbering, numbering.objects.get('t3'), 'zh'), '')
})
