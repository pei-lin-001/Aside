import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearDraft,
  draftKey,
  readDraft,
  writeDraft
} from '../src/renderer/src/composerDraft.ts'

test('同一个键取回同一段草稿', () => {
  const key = draftKey('s1', 't1')
  writeDraft(key, '半句问题')
  assert.equal(readDraft(key), '半句问题')
  // Newlines and trailing spaces are the reader's text, not formatting.
  writeDraft(key, '第一行\n第二行  ')
  assert.equal(readDraft(key), '第一行\n第二行  ')
})

test('发送之后清空，下次挂载是空的', () => {
  const key = draftKey('s1', 't1')
  writeDraft(key, '要发出去的')
  clearDraft(key)
  assert.equal(readDraft(key), '')
  // Writing an empty text drops the entry rather than storing a blank one.
  writeDraft(key, '再写一次')
  writeDraft(key, '')
  assert.equal(readDraft(key), '')
})

test('不同会话、不同线程的草稿不串', () => {
  const page = draftKey('s1', 'main')
  const branch = draftKey('s1', 'b1')
  const other = draftKey('s2', 'main')
  writeDraft(page, '主线程的')
  writeDraft(branch, '分支的')
  writeDraft(other, '另一场会话的')
  assert.equal(readDraft(page), '主线程的')
  assert.equal(readDraft(branch), '分支的')
  assert.equal(readDraft(other), '另一场会话的')
  // The same thread id in another session is another composer.
  assert.notEqual(page, other)
  // No session yet still names a composer, and it does not collide with a real id.
  writeDraft(draftKey(undefined, 'main'), '还没有会话')
  assert.equal(readDraft(draftKey(undefined, 'main')), '还没有会话')
  assert.equal(readDraft(page), '主线程的')
  // An empty key is not a composer.
  writeDraft('', '丢弃')
  assert.equal(readDraft(''), '')
})

test('清掉一段草稿不影响别处', () => {
  const first = draftKey('s3', 'main')
  const second = draftKey('s3', 'b1')
  writeDraft(first, 'A')
  writeDraft(second, 'B')
  clearDraft(first)
  assert.equal(readDraft(first), '')
  assert.equal(readDraft(second), 'B')
})
