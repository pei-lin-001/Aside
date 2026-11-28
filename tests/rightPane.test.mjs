import assert from 'node:assert/strict'
import test from 'node:test'

import { rightPane } from '../src/renderer/src/rightPane.ts'

const conversation = { kind: 'conversation' }
const file = { kind: 'file' }

test('rightPane：焦点最优先，文件开着也不换', () => {
  assert.deepEqual(
    rightPane({ view: file, focusThreadId: 'aside', mainThreadId: 'main', convoOpen: true }),
    { threadId: 'aside', layer: 'aside' }
  )
  // The file's conversation layer being shut does not close the focused aside.
  assert.deepEqual(
    rightPane({ view: file, focusThreadId: 'aside', mainThreadId: 'main', convoOpen: false }),
    { threadId: 'aside', layer: 'aside' }
  )
  assert.deepEqual(
    rightPane({
      view: conversation,
      focusThreadId: 'aside',
      mainThreadId: 'main',
      convoOpen: true
    }),
    { threadId: 'aside', layer: 'aside' }
  )
})

test('rightPane：没有焦点时，文件开着的右栏是主对话', () => {
  assert.deepEqual(
    rightPane({ view: file, focusThreadId: null, mainThreadId: 'main', convoOpen: true }),
    { threadId: 'main', layer: 'conversation' }
  )
})

test('rightPane：文件开着但对话层收着，右栏不显示', () => {
  assert.equal(
    rightPane({ view: file, focusThreadId: null, mainThreadId: 'main', convoOpen: false }),
    null
  )
})

test('rightPane：中栏是对话又没有焦点时右栏收起', () => {
  for (const convoOpen of [true, false])
    assert.equal(
      rightPane({ view: conversation, focusThreadId: null, mainThreadId: 'main', convoOpen }),
      null
    )
})
