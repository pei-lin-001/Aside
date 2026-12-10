import assert from 'node:assert/strict'
import test from 'node:test'

import {
  activeVersionOf,
  answerPatch,
  emptyAnswer,
  pushVersion,
  snapshotAnswer,
  switchVersion,
  versionPosition
} from '../src/shared/answerVersions.ts'

const answer = (extra = {}) => ({
  id: 'a1',
  role: 'assistant',
  content: '第一版',
  createdAt: 10,
  ...extra
})

test('快照只带走一次回答自己的字段，不带走题目', () => {
  const node = answer({
    reasoning: '想一下',
    parts: [{ kind: 'text', text: '第一版' }],
    error: '断了',
    usage: { input: 3, output: 4 },
    timing: { firstTokenAt: 11, doneAt: 12 },
    processMs: 500,
    model: 'm',
    providerId: 'p',
    presetId: 's',
    stopped: true
  })
  assert.deepEqual(snapshotAnswer(node), {
    content: '第一版',
    reasoning: '想一下',
    parts: [{ kind: 'text', text: '第一版' }],
    wire: undefined,
    tools: undefined,
    error: '断了',
    usage: { input: 3, output: 4 },
    processMs: 500,
    timing: { firstTokenAt: 11, doneAt: 12 },
    model: 'm',
    providerId: 'p',
    presetId: 's',
    stopped: true,
    createdAt: 10
  })
  assert.equal('question' in snapshotAnswer(node), false)
})

test('清空的回答和恢复的补丁覆盖同一组字段', () => {
  const cleared = emptyAnswer(99)
  assert.equal(cleared.content, '')
  assert.equal(cleared.wire, undefined)
  assert.equal(cleared.usage, undefined)
  assert.equal(cleared.createdAt, 99)
  assert.equal(cleared.streaming, undefined)
  const restored = answerPatch(snapshotAnswer(answer({ wire: [], parts: [] })))
  assert.equal(restored.content, '第一版')
  assert.deepEqual(restored.parts, [])
  assert.deepEqual(restored.wire, [])
})

test('重试把一个回答推成新版本，并让清空的回答成为当前版本', () => {
  const node = answer()
  const pushed = pushVersion(node, snapshotAnswer(emptyAnswer(20)), '问题')
  assert.equal(pushed.versions.length, 2)
  assert.equal(pushed.activeVersion, 1)
  assert.equal(pushed.versions[0].content, '第一版')
  assert.equal(pushed.versions[0].question, '问题', '成为旧版本的这一次记住了它回答的题目')
  assert.equal(pushed.versions[1].content, '')
  assert.equal(pushed.versions[1].createdAt, 20)
  // A second retry refreshes the active slot instead of adding another copy.
  const again = pushVersion(
    { ...node, content: '第二版', versions: pushed.versions, activeVersion: 1 },
    snapshotAnswer(emptyAnswer(30)),
    '问题'
  )
  assert.equal(again.versions.length, 3)
  assert.equal(again.versions[1].content, '第二版')
  assert.equal(again.versions[1].question, '问题')
  assert.equal(again.activeVersion, 2)
})

test('改问题把一个回答推成旧版本，并记下它回答的题目', () => {
  const node = answer()
  const pushed = pushVersion(node, snapshotAnswer(emptyAnswer(20)), '旧问题')
  assert.equal(pushed.versions[0].question, '旧问题')
  assert.equal(pushed.versions[1].question, undefined, '新回答的题目由气泡本身显示')
})

test('两次改问题后切回第一次的版本，带回的还是它自己的题目', () => {
  const node = answer({
    content: '答三',
    createdAt: 3,
    versions: [
      { content: '答一', createdAt: 1, question: '问题一' },
      { content: '答二', createdAt: 2, question: '问题一' },
      { content: '答三', createdAt: 3, question: '问题二' }
    ],
    activeVersion: 2
  })
  assert.equal(switchVersion(node, 0, '问题二').question, '问题一')
  assert.equal(switchVersion(node, 1, '问题二').question, '问题一')
})

test('切换版本恢复回答字段，题目跟着那一次回答走，离开的版本留下自己的题目', () => {
  const node = answer({
    content: '新回答',
    createdAt: 2,
    versions: [
      { content: '旧回答', createdAt: 1, question: '旧问题', model: 'old' },
      { content: '新回答', createdAt: 2 }
    ],
    activeVersion: 1
  })
  const first = switchVersion(node, 0, '新问题')
  assert.equal(first.node.content, '旧回答')
  assert.equal(first.node.createdAt, 1)
  assert.equal(first.node.model, 'old')
  assert.equal(first.node.activeVersion, 0)
  assert.equal(first.question, '旧问题')
  assert.equal(first.node.versions[1].question, '新问题', '离开的版本记住了它的题目')
  assert.equal(activeVersionOf(first.node), 0)

  const back = switchVersion(first.node, 1, '旧问题')
  assert.equal(back.node.content, '新回答')
  assert.equal(back.question, '新问题')
  assert.equal(back.node.versions[0].question, '旧问题')

  // The active index itself changes nothing.
  assert.equal(switchVersion(back.node, 1, '新问题').node, back.node)
  // A damaged index reads as the first, not as nothing.
  assert.equal(activeVersionOf({ ...node, activeVersion: 9 }), 1)
})

test('只有一版时没有位置可显示', () => {
  assert.equal(versionPosition(answer()), null)
  const node = answer({ versions: [{ content: '一', createdAt: 1 }], activeVersion: 0 })
  assert.equal(versionPosition(node), null)
  const three = answer({
    versions: [
      { content: '一', createdAt: 1 },
      { content: '二', createdAt: 2 },
      { content: '三', createdAt: 3 }
    ],
    activeVersion: 2
  })
  assert.deepEqual(versionPosition(three), { index: 3, total: 3 })
})
