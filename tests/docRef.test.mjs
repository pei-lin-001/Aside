import assert from 'node:assert/strict'
import test from 'node:test'

import {
  docKey,
  docLabel,
  docSessionMeta,
  normalizeDocPath,
  normalizeDocRef,
  recentDocs,
  sessionProjectId
} from '../src/shared/docRef.ts'
import {
  asidesForDoc,
  createSession,
  forkDocThread,
  forkThread
} from '../src/renderer/src/session.ts'

const file = (path, projectId = 'p1') => ({ kind: 'file', projectId, path })
const paper = (paperId) => ({ kind: 'paper', paperId })
const draft = (draftId) => ({ kind: 'draft', draftId })

const locator = (start, text) => ({
  kind: 'text',
  start,
  end: start + text.length,
  lineStart: 1,
  lineEnd: 1,
  text,
  before: '',
  after: '',
  docHash: 'a'.repeat(64)
})

/** A createdAt the test chooses; the builders stamp Date.now() otherwise. */
const stamp = (session, threadId, createdAt) => ({
  ...session,
  threads: {
    ...session.threads,
    [threadId]: { ...session.threads[threadId], createdAt }
  }
})

test('docKey：路径的写法不改变键，大小写与 Unicode 不折叠', () => {
  // A leading ./, doubled and trailing slashes are spelling, not location.
  assert.equal(docKey(file('./a//b.md')), 'file:p1:a/b.md')
  assert.equal(docKey(file('a/b.md')), docKey(file('./a//b.md')))
  assert.equal(docKey(file('a/b.md/')), docKey(file('a/b.md')))
  assert.equal(docKey(file('././a/b.md')), docKey(file('a/b.md')))
  assert.equal(docKey(file('.//a/b.md')), docKey(file('a/b.md')))
  assert.equal(docKey(file('a//b//')), 'file:p1:a/b')

  // A case-sensitive volume has two files where macOS would fold them.
  assert.notEqual(docKey(file('Notes/A.md')), docKey(file('notes/a.md')))
  // `é` as one code point and as e + combining accent are two different paths.
  assert.notEqual(docKey(file('caf\u00e9.md')), docKey(file('cafe\u0301.md')))

  // The project is part of the key: the same relative path in two projects is
  // two documents.
  assert.notEqual(docKey(file('a.md', 'p1')), docKey(file('a.md', 'p2')))
})

test('docKey：三种正文各有前缀，互不相撞', () => {
  assert.equal(docKey(paper('w1')), 'paper:w1')
  assert.equal(docKey(draft('d1')), 'draft:d1')
  assert.equal(docKey(file('w1', 'paper')), 'file:paper:w1')
  assert.notEqual(docKey(paper('w1')), docKey(draft('w1')))
  assert.notEqual(docKey(paper('w1')), docKey(file('w1', 'p1')))
})

test('normalizeDocRef 只认形状，不改写路径；从 docRef 里也能拿到', () => {
  // The path stays as the reader wrote it; `docKey()` is what folds it.
  assert.deepEqual(normalizeDocRef(file('./a//b.md')), file('./a//b.md'))
  assert.deepEqual(normalizeDocRef(paper('w1')), paper('w1'))
  assert.deepEqual(normalizeDocRef(draft('d1')), draft('d1'))
  assert.equal(normalizeDocRef(undefined), undefined)
  assert.equal(normalizeDocRef(file('')), undefined)
  assert.equal(normalizeDocRef({ kind: 'page', page: 1 }), undefined)
})

test('docLabel：文件名去掉最后一个扩展名，隐藏名和目录原样', () => {
  assert.equal(docLabel(file('./notes/a.md')), 'a')
  assert.equal(docLabel(file('docs/plan/stage-1-documents.md')), 'stage-1-documents')
  assert.equal(docLabel(file('a/b.tar.gz')), 'b.tar')
  // A trailing slash still names the file before it.
  assert.equal(docLabel(file('notes/a.md/')), 'a')
  // A leading dot starts a hidden name, not an extension.
  assert.equal(docLabel(file('.env')), '.env')
  assert.equal(docLabel(file('README')), 'README')
  // A paper or a draft has no title in its ref yet; the id names it.
  assert.equal(docLabel(paper('w1')), 'w1')
  assert.equal(docLabel(draft('d1')), 'd1')
})

test('sessionProjectId：文件正文给项目，其余看会话自己的 projectId', () => {
  assert.equal(sessionProjectId({ projectId: 'p1' }), 'p1')
  assert.equal(sessionProjectId({ doc: file('a.md', 'p2') }), 'p2')
  // The document is the authority when both are set: the tools and the file
  // have to agree on one root.
  assert.equal(sessionProjectId({ projectId: 'p1', doc: file('a.md', 'p2') }), 'p2')
  // A paper lives in no project; the conversation's own still counts.
  assert.equal(sessionProjectId({ projectId: 'p1', doc: paper('w1') }), 'p1')
  assert.equal(sessionProjectId({ doc: paper('w1') }), undefined)
  assert.equal(sessionProjectId({}), undefined)
  // Hand-edited files: a field that is not a non-empty string is no field.
  assert.equal(sessionProjectId({ projectId: 42 }), undefined)
  assert.equal(sessionProjectId({ projectId: 'p1', doc: file('a.md', '') }), 'p1')
})

test('docSessionMeta：同一份正文取最新保存的那一场', () => {
  const key = file('./a//b.md')
  const sessions = [
    { id: 'old', title: '旧', updatedAt: 5, doc: file('a/b.md') },
    { id: 'other', title: '别的', updatedAt: 99, doc: file('c.md') },
    { id: 'plain', title: '对话', updatedAt: 100 },
    { id: 'new', title: '新', updatedAt: 9, doc: key }
  ]
  assert.equal(docSessionMeta(sessions, file('a/b.md')).id, 'new')
  assert.equal(docSessionMeta(sessions, key).id, 'new')
  assert.equal(docSessionMeta(sessions, paper('w1')), undefined)
  assert.equal(docSessionMeta([], key), undefined)
  // The path is normalized for the match, not for the answer: a ref that is
  // absent is not a document.
  assert.equal(docSessionMeta([{ id: 'plain', title: '对话', updatedAt: 1 }], key), undefined)
})

test('normalizeDocPath 与 docKey 用同一套折法，不改大小写与 Unicode', () => {
  assert.equal(normalizeDocPath('./a//b.md/'), 'a/b.md')
  assert.equal(normalizeDocPath('a/b.md'), 'a/b.md')
  assert.equal(normalizeDocPath('.//a/b.md'), 'a/b.md')
  assert.equal(normalizeDocPath('a//b//'), 'a/b')
  assert.equal(normalizeDocPath('././a/'), 'a')
  // It folds spelling only: a case-sensitive volume has two files here.
  assert.equal(normalizeDocPath('Notes/A.md'), 'Notes/A.md')
  for (const path of ['./a//b.md/', 'a/b.md', './/a/b.md', 'notes/a.md']) {
    assert.equal(docKey(file(path)), `file:p1:${normalizeDocPath(path)}`)
  }
})

test('recentDocs：同 docKey 取最新、按 updatedAt 倒序、只取本项目、上限 5', () => {
  const meta = (id, updatedAt, doc, projectId) => ({
    id,
    title: id,
    updatedAt,
    ...(doc ? { doc } : {}),
    ...(projectId !== undefined ? { projectId } : {})
  })
  const sessions = [
    meta('g', 1, file('g.md')),
    meta('a-old', 30, file('notes/a.md')),
    // The same document spelled differently: one row, and the newest save wins.
    meta('a-new', 50, file('./notes//a.md/')),
    meta('b', 40, file('b.md')),
    meta('c', 60, file('c.md')),
    meta('d', 10, file('d.md')),
    meta('e', 5, file('e.md')),
    // Papers, plain conversations and other projects are not this page's files.
    meta('paper', 80, paper('w1')),
    meta('plain', 90, undefined, 'p1'),
    meta('other', 100, file('h.md', 'p2')),
    // A document names its project even when the meta's own field is absent.
    meta('derived', 70, file('i.md'))
  ]

  assert.deepEqual(recentDocs(sessions, 'p1'), [
    file('i.md'),
    file('c.md'),
    file('./notes//a.md/'),
    file('b.md'),
    file('d.md')
  ])
  assert.deepEqual(recentDocs(sessions, 'p1', 2), [file('i.md'), file('c.md')])
  assert.deepEqual(recentDocs(sessions, 'p2'), [file('h.md', 'p2')])
  assert.deepEqual(recentDocs(sessions, 'p3'), [])
  assert.deepEqual(recentDocs([], 'p1'), [])
  assert.deepEqual(recentDocs(sessions, 'p1', 0), [])
})

test('asidesForDoc：正文里的位置排序，整篇的排最后，嵌套分支跟着来源', () => {
  const doc = file('notes/a.md')
  const session0 = createSession()
  const main = session0.mainThreadId
  const aside = (locator, quote) =>
    forkDocThread(session0, main, { doc, locator, after: null }, 'quick', quote)

  // Forked in an order that is deliberately not the document order.
  const whole = aside({ kind: 'whole' }, '整篇')
  const late = aside(locator(400, '后半段'), '后半段')
  const early = aside(locator(10, '开头'), '开头')
  let session = {
    ...session0,
    threads: {
      ...session0.threads,
      ...whole.session.threads,
      ...late.session.threads,
      ...early.session.threads
    }
  }
  const lateNested = forkThread(session, late.threadId, 'answer-late', 'quick')
  session = lateNested.session
  const wholeNested = forkThread(session, whole.threadId, 'answer-whole', 'quick')
  session = wholeNested.session
  // A branch of the conversation, not of the file: it has no place in the list.
  const outsider = forkThread(session, main, 'no-such-node', 'quick')
  session = outsider.session

  session = stamp(session, whole.threadId, 1)
  session = stamp(session, late.threadId, 5)
  session = stamp(session, lateNested.threadId, 6)
  session = stamp(session, wholeNested.threadId, 8)
  session = stamp(session, early.threadId, 9)
  session = stamp(session, outsider.threadId, 3)

  assert.deepEqual(
    asidesForDoc(session, doc).map((thread) => thread.id),
    [early.threadId, late.threadId, lateNested.threadId, whole.threadId, wholeNested.threadId]
  )
  // The root is the text itself, never an aside.
  assert.equal(asidesForDoc(session, doc).some((thread) => thread.id === main), false)
  assert.deepEqual(asidesForDoc(createSession(), doc), [])
})

test('asidesForDoc：另一份文件的旁问不进来', () => {
  const mine = file('notes/a.md')
  const other = file('notes/b.md')
  let session = createSession()
  const main = session.mainThreadId
  const a = forkDocThread(session, main, { doc: mine, locator: locator(10, '开头'), after: null }, 'quick')
  session = a.session
  const b = forkDocThread(session, main, { doc: other, locator: locator(20, '别的'), after: null }, 'quick')
  session = b.session

  assert.deepEqual(asidesForDoc(session, mine).map((thread) => thread.id), [a.threadId])
  assert.deepEqual(asidesForDoc(session, other).map((thread) => thread.id), [b.threadId])
})
