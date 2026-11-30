import assert from 'node:assert/strict'
import test from 'node:test'

import {
  answerLabel,
  answerLink,
  answerTarget,
  alreadyKept,
  appendExcerpt
} from '../src/renderer/src/noteAppend.ts'

test('回答链接是窗口自己的地址：会话与节点各一段', () => {
  const href = answerLink({ sessionId: 'abc123', nodeId: 'n-9' })
  assert.equal(href, 'aside://answer/abc123/n-9')
  assert.deepEqual(answerTarget(href), { sessionId: 'abc123', nodeId: 'n-9' })
  // A slash, a query or a scheme smuggled through an id cannot reach the URL.
  assert.equal(answerLink({ sessionId: '../x?y', nodeId: 'a b' }), 'aside://answer/xy/ab')
})

test('只有回答链接被认出来，别的地址不是', () => {
  for (const href of [
    'https://example.com',
    'aside://answer/',
    'aside://answer/one',
    'aside://answer/one/two/three',
    'aside://doc/x',
    '',
    undefined
  ])
    assert.equal(answerTarget(href), null, String(href))
})

test('追加到笔记末尾：空行分隔、正文原样、末尾一条回链', () => {
  const plan = appendExcerpt(
    { text: '之前写的一句。\n\n' },
    '```ts\nconst a = 1\n```',
    'aside://answer/s/n',
    '为什么是 1'
  )
  assert.equal(
    plan.text,
    '之前写的一句。\n\n```ts\nconst a = 1\n```\n\n— [为什么是 1](aside://answer/s/n)\n'
  )
  // Where the excerpt starts, for a caller that wants to scroll to it.
  assert.equal(plan.at, '之前写的一句。\n\n'.length)
})

test('空笔记没有开头的空行；已有内容的收尾换行不会重复', () => {
  assert.equal(
    appendExcerpt({ text: '' }, '一段引用', 'aside://answer/s/n', '标签').text,
    '一段引用\n\n— [标签](aside://answer/s/n)\n'
  )
  assert.equal(
    appendExcerpt({ text: '上一段\n' }, '下一段', 'aside://answer/s/n', '标签').text,
    '上一段\n\n下一段\n\n— [标签](aside://answer/s/n)\n'
  )
  // Windows line endings arrive as line endings, not as a character in the note.
  assert.equal(
    appendExcerpt({ text: 'a\r\n' }, 'b\r\nc', 'aside://answer/s/n', '标签').text,
    'a\n\nb\nc\n\n— [标签](aside://answer/s/n)\n'
  )
})

test('已经存过的回答不再存一遍', () => {
  const path = 'aside://answer/s/n'
  assert.equal(alreadyKept({ text: `一句话 — [问](${path})` }, path), true)
  assert.equal(alreadyKept({ text: '别的' }, path), false)
})

test('链接的名字取这道问题，没有问题时取回答的开头', () => {
  const session = { nodes: { a: { id: 'a', role: 'assistant', content: '## 结论\n\n这是回答的第一句。' } } }
  assert.equal(answerLabel(session, 'a', '**为什么**是 $1$？'), '为什么是 1？')
  // One line only: the heading, not the paragraph under it.
  assert.equal(answerLabel(session, 'a'), '结论')
  assert.equal(answerLabel(session, 'missing'), '一条回答')
})
