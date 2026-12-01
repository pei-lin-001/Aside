import assert from 'node:assert/strict'
import test from 'node:test'

import { paneParent, rightPane } from '../src/renderer/src/rightPane.ts'

const conversation = { kind: 'conversation' }
const file = { kind: 'file' }
const manuscript = { kind: 'manuscript' }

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

test('rightPane：文稿和文件一样，开着时右栏是主对话', () => {
  assert.deepEqual(
    rightPane({ view: manuscript, focusThreadId: null, mainThreadId: 'main', convoOpen: true }),
    { threadId: 'main', layer: 'conversation' }
  )
  // 焦点优先：文稿旁边开着的旁问照旧是右栏。
  assert.deepEqual(
    rightPane({ view: manuscript, focusThreadId: 'aside', mainThreadId: 'main', convoOpen: true }),
    { threadId: 'aside', layer: 'aside' }
  )
  // 对话层收着时右栏不占地方，分支栏打开则回到分支列表。
  assert.equal(
    rightPane({ view: manuscript, focusThreadId: null, mainThreadId: 'main', convoOpen: false }),
    null
  )
  assert.deepEqual(
    rightPane({
      view: manuscript,
      focusThreadId: null,
      mainThreadId: 'main',
      convoOpen: false,
      marginOpen: true
    }),
    { layer: 'branches' }
  )
  // 文稿列表是另一栏，不把对话搬到右边。
  assert.equal(
    rightPane({
      view: { kind: 'manuscripts' },
      focusThreadId: null,
      mainThreadId: 'main',
      convoOpen: true
    }),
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

test('rightPane：分支栏打开而没选分支时是分支列表，不是对话', () => {
  assert.deepEqual(
    rightPane({
      view: conversation,
      focusThreadId: null,
      mainThreadId: 'main',
      convoOpen: false,
      marginOpen: true
    }),
    { layer: 'branches' }
  )
  // 焦点优先：选中的分支照旧显示。
  assert.deepEqual(
    rightPane({
      view: conversation,
      focusThreadId: 'aside',
      mainThreadId: 'main',
      convoOpen: false,
      marginOpen: true
    }),
    { threadId: 'aside', layer: 'aside' }
  )
  // 文件开着的对话层仍排在列表前面：读者要的是那场对话，不是列表。
  assert.deepEqual(
    rightPane({
      view: file,
      focusThreadId: null,
      mainThreadId: 'main',
      convoOpen: true,
      marginOpen: true
    }),
    { threadId: 'main', layer: 'conversation' }
  )
})

test('paneParent：列表层与收起层都挂到主对话上', () => {
  assert.equal(paneParent({ layer: 'branches' }, 'main'), 'main')
  assert.equal(paneParent(null, 'main'), 'main')
  assert.equal(paneParent({ threadId: 'aside', layer: 'aside' }, 'main'), 'aside')
  assert.equal(paneParent({ threadId: 'main', layer: 'conversation' }, 'main'), 'main')
})
