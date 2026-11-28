import assert from 'node:assert/strict'
import test from 'node:test'

import {
  SESSION_SCHEMA,
  normalizeDocRef,
  normalizeSession,
  storedSession
} from '../src/shared/sessionSchema.ts'
import { NO_ANSWER_NOTE, contextMessages, withQuote } from '../src/renderer/src/session.ts'
import { branchNote } from '../src/shared/prompts.ts'

const NOTE = branchNote()

function node(id, role, content, extra = {}) {
  return { id, role, content, createdAt: id.length, ...extra }
}

const LOCATOR = {
  kind: 'text',
  start: 6,
  end: 10,
  lineStart: 2,
  lineEnd: 2,
  text: '梯度下降',
  before: '一、',
  after: '。',
  docHash: 'a'.repeat(64)
}

/** A file from before anchors: no schema, the fork point only in the mirror. */
function oldFile() {
  return {
    id: 'old',
    title: '旧会话',
    createdAt: 1,
    updatedAt: 2,
    nodes: {
      u1: node('u1', 'user', '主问题'),
      a1: node('a1', 'assistant', '主回答'),
      u2: node('u2', 'user', '后续问题'),
      b1: node('b1', 'user', '分支追问'),
      b2: node('b2', 'assistant', '分支回答')
    },
    threads: {
      main: {
        id: 'main',
        parentThreadId: null,
        forkFromNodeId: null,
        nodeIds: ['u1', 'a1', 'u2'],
        createdAt: 1
      },
      branch: {
        id: 'branch',
        parentThreadId: 'main',
        forkFromNodeId: 'a1',
        quote: '主回答',
        presetId: 'quick',
        nodeIds: ['b1', 'b2'],
        createdAt: 2
      }
    },
    mainThreadId: 'main'
  }
}

/** A file written by this build: schema 2, anchors, no mirror. */
function newFile() {
  return {
    id: 'new',
    schema: SESSION_SCHEMA,
    title: '新会话',
    createdAt: 3,
    updatedAt: 4,
    doc: { kind: 'file', projectId: 'p1', path: 'notes/a.md' },
    nodes: { q1: node('q1', 'user', '这是什么') },
    threads: {
      main: { id: 'main', parentThreadId: null, nodeIds: [], createdAt: 3 },
      aside: {
        id: 'aside',
        parentThreadId: 'main',
        anchor: { kind: 'doc', locator: LOCATOR },
        quote: '梯度下降',
        nodeIds: ['q1'],
        createdAt: 4
      }
    },
    mainThreadId: 'main'
  }
}

test('旧文件映射成消息锚点，拼出的上下文与今天的期望逐字节相同', () => {
  const session = normalizeSession(oldFile())

  assert.equal(session.schema, 1)
  assert.deepEqual(session.threads.branch.anchor, { kind: 'node', nodeId: 'a1' })
  assert.equal('forkFromNodeId' in session.threads.branch, false)
  assert.equal('forkFromNodeId' in session.threads.main, false)
  assert.equal(session.threads.main.anchor, undefined)
  assert.equal(session.threads.branch.quote, '主回答')

  // The bytes are the ones the pre-anchor walk produced for this tree.
  assert.deepEqual(
    contextMessages(session, 'branch').map(({ role, content }) => [role, content]),
    [
      ['user', '主问题'],
      ['assistant', '主回答'],
      ['user', withQuote('分支追问', '主回答', NOTE)],
      ['assistant', '分支回答']
    ]
  )
  assert.deepEqual(contextMessages(session, 'main').map(({ content }) => content), [
    '主问题',
    '主回答',
    '后续问题'
  ])
})

test('新文件读进来不变', () => {
  const file = newFile()
  assert.deepEqual(normalizeSession(file), file)
})

test('根线程既没有锚点也没有旧字段，不算坏线程', () => {
  const session = normalizeSession({
    id: 'rootless',
    title: '',
    createdAt: 1,
    updatedAt: 1,
    mainThreadId: 'main',
    nodes: {},
    threads: { main: { id: 'main', parentThreadId: null, nodeIds: [], createdAt: 1 } }
  })

  assert.ok(session)
  assert.equal(session.threads.main.anchor, undefined)
  assert.deepEqual(contextMessages(session, 'main'), [])
})

test('坏锚点退回 forkFromNodeId，好锚点忽略镜像', () => {
  const file = oldFile()

  file.threads.branch.anchor = { kind: 'node', nodeId: 42 }
  assert.deepEqual(normalizeSession(file).threads.branch.anchor, { kind: 'node', nodeId: 'a1' })

  // A document anchor without a locator is not a document anchor.
  file.threads.branch.anchor = { kind: 'doc' }
  assert.deepEqual(normalizeSession(file).threads.branch.anchor, { kind: 'node', nodeId: 'a1' })

  // A complete anchor wins over a mirror that disagrees with it.
  file.threads.branch.anchor = { kind: 'doc', locator: { kind: 'whole' } }
  const session = normalizeSession(file)
  assert.deepEqual(session.threads.branch.anchor, { kind: 'doc', locator: { kind: 'whole' } })
  assert.equal(session.threads.branch.forkFromNodeId, undefined)
})

test('坏锚点没有镜像可以退回时，只是这条线程没有锚点', () => {
  const file = oldFile()
  file.threads.branch.anchor = { kind: 'node', nodeId: '' }
  delete file.threads.branch.forkFromNodeId
  const session = normalizeSession(file)
  assert.equal(session.threads.branch.anchor, undefined)
  // Nothing is cut without an anchor: the parent comes whole. The parent ends
  // on a question, so the spacer keeps two user messages from meeting.
  assert.deepEqual(
    contextMessages(session, 'branch').map(({ content }) => content),
    [
      '主问题',
      '主回答',
      '后续问题',
      NO_ANSWER_NOTE,
      withQuote('分支追问', '主回答', NOTE),
      '分支回答'
    ]
  )
})

test('坏的正文引用被丢弃，三种好的原样保留', () => {
  for (const doc of [
    null,
    'file',
    { kind: 'file', projectId: '', path: 'a.md' },
    { kind: 'file', projectId: 'p1' },
    { kind: 'unknown', id: 'x' },
    { kind: 'paper', paperId: '' }
  ]) {
    const session = normalizeSession({ ...oldFile(), doc })
    assert.ok(session)
    assert.equal('doc' in session, false, JSON.stringify(doc))
  }

  for (const doc of [
    { kind: 'file', projectId: 'p1', path: 'notes/a.md' },
    { kind: 'paper', paperId: 'paper-1' },
    { kind: 'draft', draftId: 'draft-1' }
  ]) {
    assert.deepEqual(normalizeSession({ ...oldFile(), doc }).doc, doc)
  }
})

test('normalizeDocRef 只认形状，不改写路径', () => {
  // `docKey()` normalizes a path; this only has to tell a DocRef from junk.
  assert.deepEqual(normalizeDocRef({ kind: 'file', projectId: 'p', path: './a//b.md' }), {
    kind: 'file',
    projectId: 'p',
    path: './a//b.md'
  })
  assert.deepEqual(normalizeDocRef({ kind: 'paper', paperId: 'x' }), { kind: 'paper', paperId: 'x' })
  assert.deepEqual(normalizeDocRef({ kind: 'draft', draftId: 'x' }), { kind: 'draft', draftId: 'x' })
  assert.equal(normalizeDocRef(undefined), undefined)
  assert.equal(normalizeDocRef({ kind: 'file', projectId: 'p', path: 42 }), undefined)
  assert.equal(normalizeDocRef({ kind: 'page', page: 1 }), undefined)
})

test('不是对象或没有节点/线程表时返回 null', () => {
  assert.equal(normalizeSession(null), null)
  assert.equal(normalizeSession('session'), null)
  assert.equal(normalizeSession({}), null)
  assert.equal(normalizeSession({ nodes: {} }), null)
  assert.equal(normalizeSession({ threads: {} }), null)
})

test('写回时写 schema 2、写锚点，并由锚点派生镜像', () => {
  const oldSession = normalizeSession(oldFile())
  const session = normalizeSession(newFile())
  const stored = storedSession(session)

  assert.equal(SESSION_SCHEMA, 2)
  assert.equal(stored.schema, 2)
  assert.deepEqual(stored.threads.aside.anchor, { kind: 'doc', locator: LOCATOR })
  assert.equal(stored.threads.aside.forkFromNodeId, null)
  assert.equal(stored.threads.main.forkFromNodeId, null)
  assert.equal(stored.threads.main.anchor, undefined)
  assert.deepEqual(stored.doc, session.doc)

  const saved = storedSession(normalizeSession(oldFile()))
  assert.deepEqual(saved.threads.branch.anchor, { kind: 'node', nodeId: 'a1' })
  assert.equal(saved.threads.branch.forkFromNodeId, 'a1')
  // The mirror only exists on the way out: reading it back leaves one source.
  const again = normalizeSession(saved)
  assert.equal('forkFromNodeId' in again.threads.branch, false)
  assert.deepEqual(again.threads.branch.anchor, { kind: 'node', nodeId: 'a1' })
  // Saving and reading back must not change a byte of the request.
  assert.deepEqual(contextMessages(again, 'branch'), contextMessages(oldSession, 'branch'))
})

test('非法的 doc 拒绝写入', () => {
  const session = normalizeSession(newFile())
  assert.throws(
    () => storedSession({ ...session, doc: { kind: 'file', projectId: 'p1' } }),
    /正文/
  )
})

test('节点原样往返：parts、processMs 0、timing、wire、usage 一个不少', () => {
  const answer = {
    id: 'a1',
    role: 'assistant',
    content: '回答',
    presetId: 'main',
    model: 'gpt-5',
    providerId: 'openai',
    reasoning: '想一下',
    parts: [
      { kind: 'reasoning', text: '想一下' },
      {
        kind: 'tool',
        call: { id: 'c1', name: 'read', args: '{"path":"a.md"}', status: 'ok', output: '原文' }
      },
      { kind: 'text', text: '回答' }
    ],
    processMs: 0,
    timing: { firstTokenAt: 1000, doneAt: 2000 },
    wire: [
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'r1:0:0', name: 'read', args: '{"path":"a.md"}' }]
      },
      { role: 'tool', toolCallId: 'r1:0:0', name: 'read', content: '原文' },
      { role: 'assistant', content: '回答' }
    ],
    usage: { input: 100, output: 20, cached: 60 },
    createdAt: 5
  }
  const file = { ...oldFile(), nodes: { ...oldFile().nodes, a1: answer } }
  const session = normalizeSession(file)

  // The map is the file's own: a rebuilt node is where a field gets forgotten.
  assert.equal(session.nodes, file.nodes)
  assert.deepEqual(session.nodes.a1, answer)
  assert.equal(session.nodes.a1.processMs, 0)

  const stored = storedSession(session)
  assert.deepEqual(stored.nodes.a1, answer)
  assert.equal(stored.nodes.a1.processMs, 0)
  // Through JSON, exactly what a save and a reload do.
  assert.deepEqual(normalizeSession(JSON.parse(JSON.stringify(stored))).nodes.a1, answer)
})
