import assert from 'node:assert/strict'
import test from 'node:test'

import {
  canOpenProjectFile,
  docKey,
  docLabel,
  normalizeDocPath,
  normalizeDocRef,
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

test('canOpenProjectFile：只允许当前对话所属项目打开它的文件', () => {
  // Same project: the one allowed case.
  assert.equal(canOpenProjectFile({ projectId: 'p1' }, 'p1'), true)
  // A conversation in another project cannot open it.
  assert.equal(canOpenProjectFile({ projectId: 'p1' }, 'p2'), false)
  // A plain conversation has no project to open.
  assert.equal(canOpenProjectFile({}, 'p1'), false)
  assert.equal(canOpenProjectFile(null, 'p1'), false)
  assert.equal(canOpenProjectFile(undefined, 'p1'), false)
  assert.equal(canOpenProjectFile({ projectId: 'p1' }, ''), false)
  // An old file session's project comes from session.doc.
  assert.equal(canOpenProjectFile({ doc: file('a.md', 'p2') }, 'p2'), true)
  assert.equal(canOpenProjectFile({ doc: file('a.md', 'p2') }, 'p1'), false)
  // The doc wins when both are set, as it does for the tool root.
  assert.equal(canOpenProjectFile({ projectId: 'p1', doc: file('a.md', 'p2') }, 'p1'), false)
  assert.equal(canOpenProjectFile({ projectId: 'p1', doc: file('a.md', 'p2') }, 'p2'), true)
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
