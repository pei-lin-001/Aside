import assert from 'node:assert/strict'
import test from 'node:test'

import {
  SESSION_SCHEMA,
  normalizeDocRef,
  normalizeSession,
  storedSession
} from '../src/shared/sessionSchema.ts'
import { NO_ANSWER_NOTE, contextMessages, withQuote } from '../src/renderer/src/session.ts'
import { EXCERPT_MAX_CHARS } from '../src/shared/docExcerpt.ts'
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

/** The file a stage-2 document session was about, and the aside's own file. */
const DOC = { kind: 'file', projectId: 'p1', path: 'notes/a.md' }

/** A file written by this build: schema 4, anchors with their file, no mirror. */
function newFile() {
  return {
    id: 'new',
    schema: SESSION_SCHEMA,
    title: '新会话',
    createdAt: 3,
    updatedAt: 4,
    doc: { ...DOC },
    nodes: { q1: node('q1', 'user', '这是什么') },
    threads: {
      main: { id: 'main', parentThreadId: null, nodeIds: [], createdAt: 3 },
      aside: {
        id: 'aside',
        parentThreadId: 'main',
        anchor: { kind: 'doc', doc: { ...DOC }, locator: LOCATOR, after: 'q1' },
        quote: '梯度下降',
        excerpt: { title: 'notes/a.md', text: '梯度下降', mode: 'lines', fromLine: 2, toLine: 2 },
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
  file.threads.branch.anchor = { kind: 'doc', doc: DOC }
  assert.deepEqual(normalizeSession(file).threads.branch.anchor, { kind: 'node', nodeId: 'a1' })

  // A complete anchor wins over a mirror that disagrees with it.
  file.threads.branch.anchor = { kind: 'doc', doc: DOC, locator: { kind: 'whole' } }
  const session = normalizeSession(file)
  assert.deepEqual(session.threads.branch.anchor, {
    kind: 'doc',
    doc: DOC,
    locator: { kind: 'whole' }
  })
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
  assert.deepEqual(normalizeDocRef({ kind: 'manuscript', projectId: 'p', folder: '开题报告' }), {
    kind: 'manuscript',
    projectId: 'p',
    folder: '开题报告'
  })
  assert.equal(normalizeDocRef({ kind: 'manuscript', projectId: 'p' }), undefined)
  assert.equal(normalizeDocRef(undefined), undefined)
  assert.equal(normalizeDocRef({ kind: 'file', projectId: 'p', path: 42 }), undefined)
  assert.equal(normalizeDocRef({ kind: 'page', page: 1 }), undefined)
})

/** A manuscript passage's anchor: the selected text and enough of its context. */
const MANUSCRIPT_ANCHOR = {
  version: 1,
  exact: '长文档的排版一直是核心难题',
  prefix: '一、研究背景',
  suffix: '。本文',
  blockIndex: 3,
  headingPath: ['研究背景', '国内外现状']
}

/** A file this build writes: a manuscript quote and a manuscript-anchored aside. */
function manuscriptFile() {
  const doc = { kind: 'manuscript', projectId: 'p1', folder: '开题报告' }
  const locator = { kind: 'manuscriptText', anchor: { ...MANUSCRIPT_ANCHOR } }
  return {
    id: 'ms',
    schema: SESSION_SCHEMA,
    title: '写开题报告',
    createdAt: 5,
    updatedAt: 6,
    projectId: 'p1',
    nodes: {
      q1: node('q1', 'user', '这段怎么改', { quotes: [{ doc, locator, text: '长文档的排版一直是核心难题' }] })
    },
    threads: {
      main: { id: 'main', parentThreadId: null, nodeIds: ['q1'], createdAt: 5 },
      aside: {
        id: 'aside',
        parentThreadId: 'main',
        anchor: { kind: 'doc', doc, locator, after: 'q1' },
        quote: '长文档的排版一直是核心难题',
        nodeIds: [],
        createdAt: 6
      }
    },
    mainThreadId: 'main'
  }
}

test('文稿引文与文稿锚点：写回再读回是同一份', () => {
  const file = manuscriptFile()
  const session = normalizeSession(file)
  assert.deepEqual(session, file)
  // The writer must not drop the new kinds on the way out either: a manuscript
  // quote that comes back as a file quote would point at nothing.
  const stored = JSON.parse(JSON.stringify(storedSession(session)))
  assert.deepEqual(normalizeSession(stored), file)
  assert.equal(stored.threads.aside.forkFromNodeId, null)
})

test('文稿锚点缺原文或版本不认识时，锚点独自丢掉，消息和引文留着', () => {
  for (const anchor of [
    { ...MANUSCRIPT_ANCHOR, exact: '  ' },
    { ...MANUSCRIPT_ANCHOR, version: 2 },
    { ...MANUSCRIPT_ANCHOR, blockIndex: -1 },
    null
  ]) {
    const file = manuscriptFile()
    file.threads.aside.anchor.locator = { kind: 'manuscriptText', anchor }
    const session = normalizeSession(file)
    assert.equal(session.threads.aside.anchor, undefined, JSON.stringify(anchor))
    // Everything else survives: the branch keeps its quote and its parent.
    assert.equal(session.threads.aside.quote, '长文档的排版一直是核心难题')
    assert.deepEqual(session.nodes.q1, file.nodes.q1)
  }
})

test('不是对象或没有节点/线程表时返回 null', () => {
  assert.equal(normalizeSession(null), null)
  assert.equal(normalizeSession('session'), null)
  assert.equal(normalizeSession({}), null)
  assert.equal(normalizeSession({ nodes: {} }), null)
  assert.equal(normalizeSession({ threads: {} }), null)
})

test('写回时写 schema 4、写锚点，并由锚点派生镜像', () => {
  const oldSession = normalizeSession(oldFile())
  const session = normalizeSession(newFile())
  const stored = storedSession(session)

  assert.equal(SESSION_SCHEMA, 4)
  assert.equal(stored.schema, 4)
  assert.deepEqual(stored.threads.aside.anchor, {
    kind: 'doc',
    doc: DOC,
    locator: LOCATOR,
    after: 'q1'
  })
  assert.equal(stored.threads.aside.forkFromNodeId, null)
  assert.equal(stored.threads.main.forkFromNodeId, null)
  assert.equal(stored.threads.main.anchor, undefined)
  assert.deepEqual(stored.doc, session.doc)
  assert.deepEqual(stored.threads.aside.excerpt, session.threads.aside.excerpt)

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

test('阶段 2 的 doc 锚点缺 doc 时从 session.doc 补齐', () => {
  const file = newFile()
  delete file.threads.aside.anchor.doc
  const session = normalizeSession(file)
  assert.deepEqual(session.threads.aside.anchor, {
    kind: 'doc',
    doc: DOC,
    locator: LOCATOR,
    after: 'q1'
  })
  // The excerpt still belongs to that file.
  assert.equal(session.threads.aside.excerpt.mode, 'lines')
})

test('锚点和 session.doc 都没有时丢掉锚点，线程其余部分照常', () => {
  const file = newFile()
  delete file.threads.aside.anchor.doc
  delete file.doc
  const session = normalizeSession(file)

  assert.equal(session.threads.aside.anchor, undefined)
  assert.equal(session.threads.aside.quote, '梯度下降')
  assert.deepEqual(session.threads.aside.nodeIds, ['q1'])
  // No file anchor means no file text: the excerpt goes with it.
  assert.equal(session.threads.aside.excerpt, undefined)
  // Nothing is cut, so the parent comes whole; its last message is a question,
  // so the spacer keeps two user messages apart.
  assert.deepEqual(
    contextMessages(session, 'aside').map(({ content }) => content),
    [withQuote('这是什么', '梯度下降', NOTE)]
  )
})

test('after 的三种取值都读得回来', () => {
  for (const after of ['q1', null, undefined]) {
    const file = newFile()
    if (after === undefined) delete file.threads.aside.anchor.after
    else file.threads.aside.anchor.after = after
    const session = normalizeSession(file)
    assert.equal(session.threads.aside.anchor.after, after, String(after))
  }
  // A value that is neither a message id nor null is not a cut: absent.
  const file = newFile()
  file.threads.aside.anchor.after = 42
  assert.equal(normalizeSession(file).threads.aside.anchor.after, undefined)
})

test('excerpt 超长或类型不对就丢掉，线程其余部分照常', () => {
  for (const excerpt of [
    { title: 'notes/a.md', text: 'x'.repeat(EXCERPT_MAX_CHARS + 1), mode: 'whole' },
    { title: 'notes/a.md', text: '正文', mode: 'nope' },
    { title: '', text: '正文', mode: 'whole' },
    { title: 'notes/a.md', text: 42, mode: 'whole' },
    'excerpt',
    null
  ]) {
    const file = newFile()
    file.threads.aside.excerpt = excerpt
    const session = normalizeSession(file)
    assert.equal(session.threads.aside.excerpt, undefined, JSON.stringify(excerpt))
    assert.deepEqual(session.threads.aside.anchor, {
      kind: 'doc',
      doc: DOC,
      locator: LOCATOR,
      after: 'q1'
    })
    assert.equal(session.threads.aside.quote, '梯度下降')
    assert.deepEqual(session.threads.aside.nodeIds, ['q1'])
  }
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

const PDF_TEXT = {
  kind: 'pdfText',
  page: 3,
  start: 10,
  end: 16,
  lineStart: 2,
  lineEnd: 3,
  text: '一块原文',
  before: '前文',
  after: '后文',
  docHash: 'b'.repeat(64)
}
const PDF_REGION = {
  kind: 'pdfRegion',
  page: 4,
  rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
  docHash: 'c'.repeat(64)
}
const IMAGE_REGION = {
  kind: 'imageRegion',
  rect: { x: 0, y: 0, width: 1, height: 1 },
  docHash: 'd'.repeat(64)
}
const CAPTURE = {
  id: 'e'.repeat(64),
  kind: 'image',
  name: 'paper-p4.png',
  mime: 'image/png',
  size: 1234,
  width: 100,
  height: 80
}

/** The stage-2 fixture with one of the new locators on its aside. */
function pdfFile(locator, extra = {}) {
  const file = newFile()
  file.threads.aside.anchor = { kind: 'doc', doc: DOC, locator, after: 'q1' }
  Object.assign(file.threads.aside, extra)
  return file
}

test('三种新 locator 原样往返，schema 是 4', () => {
  for (const locator of [PDF_TEXT, PDF_REGION, IMAGE_REGION]) {
    const session = normalizeSession(pdfFile(locator))
    assert.deepEqual(session.threads.aside.anchor.locator, locator)
    const saved = JSON.parse(JSON.stringify(storedSession(session)))
    assert.equal(saved.schema, 4)
    assert.deepEqual(normalizeSession(saved).threads.aside.anchor.locator, locator)
  }
})

test('坏的 pdfText 丢锚点，线程、引文与节点保留', () => {
  const bad = [
    { ...PDF_TEXT, page: 0 },
    { ...PDF_TEXT, page: 1.5 },
    { ...PDF_TEXT, page: '3' },
    { ...PDF_TEXT, start: -1 },
    { ...PDF_TEXT, start: 10, end: 10 },
    { ...PDF_TEXT, start: 12, end: 10 },
    { ...PDF_TEXT, start: 1.5 },
    { ...PDF_TEXT, lineStart: 0 },
    { ...PDF_TEXT, lineStart: 3, lineEnd: 2 },
    { ...PDF_TEXT, lineStart: 1.5 },
    { ...PDF_TEXT, text: '' },
    { ...PDF_TEXT, before: 42 },
    { ...PDF_TEXT, after: null },
    { ...PDF_TEXT, docHash: 42 }
  ]
  for (const locator of bad) {
    const session = normalizeSession(pdfFile(locator))
    assert.equal(session.threads.aside.anchor, undefined, JSON.stringify(locator))
    assert.equal(session.threads.aside.quote, '梯度下降')
    assert.deepEqual(session.threads.aside.nodeIds, ['q1'])
  }
})

test('坏的矩形 / 页号丢锚点，线程其余部分保留', () => {
  const badRegion = [
    { ...PDF_REGION, page: 0 },
    { ...PDF_REGION, page: 1.5 },
    { ...PDF_REGION, rect: null },
    { ...PDF_REGION, rect: { x: -0.1, y: 0, width: 0.2, height: 0.2 } },
    { ...PDF_REGION, rect: { x: 0, y: 0, width: 0, height: 0.2 } },
    { ...PDF_REGION, rect: { x: 0, y: 0, width: 1.2, height: 0.2 } },
    { ...PDF_REGION, rect: { x: 0.9, y: 0, width: 0.2, height: 0.2 } },
    { ...PDF_REGION, rect: { x: 0, y: 0.9, width: 0.2, height: 0.2 } },
    { ...PDF_REGION, rect: { x: 0, y: 0, width: Number.NaN, height: 0.2 } },
    { ...PDF_REGION, docHash: null },
    { ...IMAGE_REGION, rect: { x: 0, y: 0, width: -1, height: 1 } },
    { ...IMAGE_REGION, docHash: 42 }
  ]
  for (const locator of badRegion) {
    const session = normalizeSession(pdfFile(locator))
    assert.equal(session.threads.aside.anchor, undefined, JSON.stringify(locator))
    assert.equal(session.threads.aside.quote, '梯度下降')
    assert.deepEqual(session.threads.aside.nodeIds, ['q1'])
  }
})

test('未知 locator kind 保留，线程不丢', () => {
  const future = { kind: 'page', page: 2 }
  const session = normalizeSession(pdfFile(future))
  assert.deepEqual(session.threads.aside.anchor.locator, future)
})

test('Thread.capture 校验：坏值只丢 capture，锚点和线程保留', () => {
  const good = normalizeSession(pdfFile(PDF_REGION, { capture: CAPTURE }))
  assert.deepEqual(good.threads.aside.capture, CAPTURE)
  const saved = JSON.parse(JSON.stringify(storedSession(good)))
  assert.deepEqual(normalizeSession(saved).threads.aside.capture, CAPTURE)

  for (const capture of [
    null,
    'capture',
    { ...CAPTURE, id: 'short' },
    { ...CAPTURE, id: 'E'.repeat(64) },
    { ...CAPTURE, kind: 'pdf' },
    { ...CAPTURE, mime: 'application/pdf' },
    { ...CAPTURE, mime: '' },
    { ...CAPTURE, size: -1 },
    { ...CAPTURE, size: '1234' }
  ]) {
    const session = normalizeSession(pdfFile(PDF_REGION, { capture }))
    assert.equal(session.threads.aside.capture, undefined, JSON.stringify(capture))
    assert.deepEqual(session.threads.aside.anchor.locator, PDF_REGION)
    assert.equal(session.threads.aside.quote, '梯度下降')
  }
})

test('excerpt.page 只收 >=1 的整数，坏值丢整个摘录', () => {
  const excerpt = {
    title: 'papers/attention.pdf',
    text: '本页原文',
    mode: 'lines',
    fromLine: 2,
    toLine: 3,
    page: 3
  }
  const session = normalizeSession(pdfFile(PDF_TEXT, { excerpt }))
  assert.deepEqual(session.threads.aside.excerpt, excerpt)

  for (const page of [0, -1, 1.5, '3']) {
    const bad = normalizeSession(pdfFile(PDF_TEXT, { excerpt: { ...excerpt, page } }))
    assert.equal(bad.threads.aside.excerpt, undefined, String(page))
    assert.deepEqual(bad.threads.aside.anchor.locator, PDF_TEXT)
    assert.equal(bad.threads.aside.quote, '梯度下降')
  }

  // No page is still a text-file excerpt, unchanged.
  const plain = normalizeSession(
    pdfFile(PDF_TEXT, { excerpt: { title: 'a.md', text: '全文', mode: 'whole' } })
  )
  assert.deepEqual(plain.threads.aside.excerpt, {
    title: 'a.md',
    text: '全文',
    mode: 'whole'
  })
})

test('schema 1–3 的旧文件照常读，新的 4 也照常读', () => {
  for (const schema of [1, 2, 3, 4]) {
    const file = { ...newFile(), schema }
    const session = normalizeSession(file)
    assert.ok(session, String(schema))
    assert.equal(session.schema, schema)
    assert.deepEqual(session.threads.aside.anchor.locator, LOCATOR)
    assert.equal(session.threads.aside.quote, '梯度下降')
  }
  // A file without a version still reads as the first one.
  const legacy = newFile()
  delete legacy.schema
  assert.equal(normalizeSession(legacy).schema, 1)
})

test('paper 字段：旧文件没有它，读写成同样的形状', () => {
  const legacy = newFile()
  const session = normalizeSession(legacy)
  assert.equal(session.paper, undefined)
  assert.equal('paper' in storedSession(session), false)

  const attached = normalizeSession({ ...newFile(), paper: { paperId: 'abcdef0123456789' } })
  assert.deepEqual(attached.paper, { paperId: 'abcdef0123456789' })
  assert.deepEqual(storedSession(attached).paper, { paperId: 'abcdef0123456789' })
})

test('paper 字段：手改坏的 paper 丢掉链接，不丢整场对话', () => {
  const session = normalizeSession({ ...newFile(), paper: { paperId: 42 } })
  assert.ok(session)
  assert.equal(session.paper, undefined)
  assert.equal(session.threads.aside.quote, '梯度下降')
})

test('论文锚点：kind 为 paper 的 doc 与 paperText 的 locator 原样读回', () => {
  const locator = { kind: 'paperText', blockId: 'b003-1a2b3c4d', lang: 'zh', start: 2, end: 6 }
  const file = newFile()
  file.threads.aside.anchor = {
    kind: 'doc',
    doc: { kind: 'paper', paperId: 'abcdef0123456789' },
    locator,
    after: 'a1'
  }
  const session = normalizeSession(file)
  assert.deepEqual(session.threads.aside.anchor.doc, { kind: 'paper', paperId: 'abcdef0123456789' })
  assert.deepEqual(session.threads.aside.anchor.locator, locator)
  assert.deepEqual(storedSession(session).threads.aside.anchor.locator, locator)
})

test('论文锚点：坏的 offset 与未知语言丢掉锚点，线程与引文留下', () => {
  const base = newFile()
  for (const locator of [
    { kind: 'paperText', blockId: 'b1', lang: 'fr', start: 0, end: 2 },
    { kind: 'paperText', blockId: 'b1', lang: 'zh', start: 2, end: 2 },
    { kind: 'paperText', blockId: '', lang: 'en', start: 0, end: 2 }
  ]) {
    const file = {
      ...base,
      threads: {
        ...base.threads,
        aside: {
          ...base.threads.aside,
          anchor: {
            kind: 'doc',
            doc: { kind: 'paper', paperId: 'abcdef0123456789' },
            locator
          }
        }
      }
    }
    const session = normalizeSession(file)
    assert.ok(session.threads.aside)
    assert.equal(session.threads.aside.quote, '梯度下降')
    assert.notEqual(session.threads.aside.anchor?.kind, 'doc')
  }
})
