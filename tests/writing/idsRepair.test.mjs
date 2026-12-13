import assert from 'node:assert/strict'
import test from 'node:test'

import { repairDocumentIds } from '../../src/shared/writing/schema/ids.ts'
import { problemText } from '../../src/shared/writing/schema/problems.ts'

/**
 * Loading a document that predates the id rules.
 *
 * The validator refuses to save a figure, table, display equation or heading
 * without an id, so a repaired-at-load document is the difference between a
 * page the reader can keep writing in and one that opens read-only with a wall
 * of internal paths.
 */

const doc = (content) => ({ type: 'doc', attrs: { lang: 'zh' }, content })

test('给缺 id 的图、表、公式、标题、脚注补 id，且不动已有的', () => {
  const input = doc([
    { type: 'title', content: [{ type: 'text', text: '开题' }] },
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '选题依据' }] },
    { type: 'math_display', attrs: { latex: 'x' } },
    { type: 'figure', attrs: {}, content: [{ type: 'image', attrs: { src: 'a.png' } }] },
    { type: 'table_block', attrs: { id: 't9' }, content: [{ type: 'table_caption' }] },
    {
      type: 'paragraph',
      content: [
        {
          type: 'footnote',
          attrs: {},
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '注' }] }]
        }
      ]
    }
  ])
  const { doc: next, changed } = repairDocumentIds(input)
  assert.equal(changed, true)
  assert.equal(next.content[1].attrs.id, 'h1')
  assert.equal(next.content[2].attrs.id, 'e1')
  assert.equal(next.content[3].attrs.id, 'f1')
  assert.equal(next.content[4].attrs.id, 't9', '已有的 id 不动，交叉引用还指着它')
  assert.equal(next.content[5].content[0].attrs.id, 'fn1')
  // The input is left as it was.
  assert.equal(input.content[1].attrs.id, undefined)
})

test('重名只改后面那个：第一个用这个名字的保留', () => {
  const input = doc([
    { type: 'math_display', attrs: { id: 'e5', latex: 'a' } },
    { type: 'math_display', attrs: { id: 'e5', latex: 'b' } },
    { type: 'math_display', attrs: { id: 'e1', latex: 'c' } },
    { type: 'math_display', attrs: { latex: 'd' } }
  ])
  const { doc: next } = repairDocumentIds(input)
  assert.deepEqual(
    next.content.map((node) => node.attrs.id),
    ['e5', 'e2', 'e1', 'e3']
  )
})

test('已经完整的文稿再修一次什么都不变', () => {
  const input = doc([
    { type: 'heading', attrs: { level: 1, id: 'h1' }, content: [{ type: 'text', text: '甲' }] },
    { type: 'math_display', attrs: { id: 'e1', latex: 'x' } }
  ])
  const first = repairDocumentIds(input)
  assert.equal(first.changed, false)
  assert.deepEqual(first.doc, input)
})

test('问题横幅说人话：不带 doc.content[9] 路径', () => {
  assert.equal(
    problemText({ path: 'doc.content[9]', message: 'math_display has no id, so it cannot be cross-referenced' }),
    '公式缺少编号，交叉引用不可用'
  )
  assert.equal(
    problemText({ path: 'doc.content[1]', message: 'duplicate id "t1" (also at doc.content[5])' }),
    '编号「t1」重复'
  )
  assert.equal(
    problemText({ path: 'doc.content[2]', message: 'citation references missing item "ref-1"' }),
    '引文指向的文献不存在：ref-1'
  )
  assert.equal(problemText({ path: 'doc.content[0]', message: 'something new' }), 'something new')
})
