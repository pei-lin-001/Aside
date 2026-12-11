import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  assetExtension,
  assetPathOf,
  createManuscript,
  listAssets,
  listManuscripts,
  manuscriptPath,
  readManuscript,
  saveAsset,
  saveManuscript
} from '../src/main/writing/store.ts'
import { SCHEMA_VERSION } from '../src/shared/writing/schema/json.ts'

/**
 * The manuscript folder on a real disk.
 *
 * The tests here are the ones a wrong implementation would pass in a mock: the
 * name chosen when two creations race, the bytes on disk after a save (atomic,
 * validated, version-checked), and which paths an asset request may reach.
 */

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-chat-writing-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

/** One paragraph holding `text`, as `document.json` holds it. */
function document(text) {
  return {
    schemaVersion: SCHEMA_VERSION,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
        { type: 'paragraph', content: [{ type: 'text', text }] }
      ]
    }
  }
}

test('新建文稿：文件夹名是未命名文稿，重名加序号，document.json 与 references.json 都在', async (t) => {
  const root = await workspace(t)
  const first = await createManuscript(root, 'p1')
  const second = await createManuscript(root, 'p1')
  const third = await createManuscript(root, 'p1')

  assert.equal(first.folder, '未命名文稿')
  assert.equal(second.folder, '未命名文稿 2')
  assert.equal(third.folder, '未命名文稿 3')
  assert.equal(first.projectId, 'p1')

  const dir = join(root, '文稿', '未命名文稿')
  assert.deepEqual((await readdir(dir)).sort(), ['assets', 'document.json', 'references.json'])
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'references.json'), 'utf8')), [])
  const file = JSON.parse(await readFile(join(dir, 'document.json'), 'utf8'))
  assert.equal(file.schemaVersion, SCHEMA_VERSION)
  // The title line, and one paragraph to write into.
  assert.equal(file.doc.content[0].type, 'title')
  assert.equal(file.doc.content[1].type, 'paragraph')
})

test('列表：读 document.json 的标题与字数；没有 document.json 的文件夹不当成文稿', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  await saveManuscript(root, {
    folder: created.folder,
    document: document('一二三四')
  })
  // A folder the reader made by hand, or a save that never finished.
  await mkdir(join(root, '文稿', '随手建的'), { recursive: true })
  // A broken document.json is a row that cannot be opened; it is skipped here
  // and reported when the reader opens it, rather than printed as a title.
  await mkdir(join(root, '文稿', '坏的'), { recursive: true })
  await writeFile(join(root, '文稿', '坏的', 'document.json'), '{"schemaVersion":')

  const rows = await listManuscripts(root, 'p1')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].title, '开题报告')
  // 标题 4 + 正文 4, and the empty paragraph the editor starts from is gone.
  assert.equal(rows[0].words, 8)
  assert.equal(rows[0].projectId, 'p1')
})

test('保存：写回 document.json 与 references.json，标题与时间跟着走', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  const references = [{ id: 'ref-1', type: 'article-journal', title: '一篇文献' }]
  const saved = await saveManuscript(root, {
    folder: created.folder,
    document: document('正文'),
    references
  })
  assert.equal(saved.title, '开题报告')
  assert.ok(saved.updatedAt > 0)

  const read = await readManuscript(root, created.folder, 'p1')
  assert.equal(read.status, 'ready')
  assert.equal(read.record.references.length, 1)
  assert.equal(read.record.references[0].id, 'ref-1')
  // The title a list shows comes from the document, not the folder name.
  assert.equal(read.record.title, '开题报告')
})

test('引用按 id 去重：同一篇文献引三次也只有一个条目', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  const twice = [
    { id: 'paper-aaaa', type: 'article-journal', title: '甲' },
    { id: 'paper-bbbb', type: 'article-journal', title: '乙' },
    { id: 'paper-aaaa', type: 'article-journal', title: '甲（再一次）' }
  ]
  await saveManuscript(root, { folder: created.folder, document: document('x'), references: twice })
  const read = await readManuscript(root, created.folder, 'p1')
  assert.deepEqual(read.record.references.map((item) => item.id), ['paper-aaaa', 'paper-bbbb'])
  // The first one wins: the id is the identity, and a later copy cannot rename
  // the entry a citation is already pointing at.
  assert.equal(read.record.references[0].title, '甲')
})

test('保存是原子的：写临时文件再改名，不会读到半截 JSON', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  await Promise.all([
    saveManuscript(root, { folder: created.folder, document: document('第一版'), references: [] }),
    saveManuscript(root, { folder: created.folder, document: document('第二版'), references: [] }),
    saveManuscript(root, { folder: created.folder, document: document('第三版'), references: [] })
  ])
  const dir = join(root, '文稿', created.folder)
  // No `.tmp` left behind, and the file parses.
  const names = await readdir(dir)
  assert.equal(names.some((name) => name.endsWith('.tmp')), false)
  const file = JSON.parse(await readFile(join(dir, 'document.json'), 'utf8'))
  assert.equal(file.schemaVersion, SCHEMA_VERSION)
  // Whichever save landed, it is a whole document.
  assert.match(file.doc.content[1].content[0].text, /^第[一二三]版$/)
})

test('版本不认识：读的时候挡住，保存时拒绝，文件不被覆盖', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  const dir = join(root, '文稿', created.folder)
  const newer = { schemaVersion: SCHEMA_VERSION + 1, doc: document('新版').doc }
  await writeFile(join(dir, 'document.json'), JSON.stringify(newer))

  const read = await readManuscript(root, created.folder, 'p1')
  assert.equal(read.status, 'version')
  assert.equal(read.found, SCHEMA_VERSION + 1)

  await assert.rejects(
    saveManuscript(root, { folder: created.folder, document: document('旧版'), references: [] }),
    /版本/
  )
  // The newer file is exactly as it was: a save from this build must not
  // rewrite a document it does not understand.
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'document.json'), 'utf8')), newer)
})

test('正文不合法：保存被拒，先前的内容还在', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  await saveManuscript(root, { folder: created.folder, document: document('好的正文'), references: [] })

  const broken = document('图缺文件')
  broken.doc.content.push({
    type: 'figure',
    attrs: { id: 'f1' },
    content: [{ type: 'image', attrs: { src: '' } }]
  })
  await assert.rejects(
    saveManuscript(root, { folder: created.folder, document: broken, references: [] }),
    /错误/
  )
  const read = await readManuscript(root, created.folder, 'p1')
  assert.equal(read.status, 'ready')
  assert.match(JSON.stringify(read.record.document.doc), /好的正文/)
})

test('悬空引用与悬空文献不拦保存：文稿照存，读回一致', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  // A figure or a library item deleted after it was referenced: both print a
  // placeholder (`??` / `[?]`) and both must stay saveable, or every edit after
  // the deletion is lost.
  const file = document('见图 ?? 和 [?]')
  file.doc.content.push({
    type: 'paragraph',
    content: [
      { type: 'cross_ref', attrs: { target: 'gone', form: 'label' } },
      { type: 'citation', attrs: { ids: ['deleted-item'] } }
    ]
  })
  await saveManuscript(root, { folder: created.folder, document: file, references: [] })
  const read = await readManuscript(root, created.folder, 'p1')
  assert.equal(read.status, 'ready')
  assert.deepEqual(read.record.document.doc, file.doc)
})

test('读取时图片仍校验：缺图片仍算不合法、文件仍能打开；缺文献只是 warning', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  const file = document('x')
  file.doc.content.push(
    { type: 'paragraph', content: [{ type: 'citation', attrs: { ids: ['nope'] } }] },
    {
      type: 'figure',
      attrs: { id: 'f1' },
      content: [
        { type: 'image', attrs: { src: 'assets/missing.png' } },
        { type: 'figure_caption', content: [{ type: 'text', text: '图注' }] }
      ]
    }
  )
  const dir = join(root, '文稿', created.folder)
  await writeFile(join(dir, 'document.json'), JSON.stringify(file))

  const read = await readManuscript(root, created.folder, 'p1')
  assert.equal(read.status, 'invalid')
  assert.ok(read.problems.some((problem) => /not in assets/.test(problem.message)))
  // The citation of a deleted item is a warning, not a reason to refuse the
  // file: it prints `[?]` and the reader fixes it in place.
  assert.ok(!read.problems.some((problem) => /missing item/.test(problem.message)))
  // The document comes back with the problems, so the editor opens it.
  assert.ok(read.record)
})

test('不存在的文稿文件夹：读是 missing，保存不悄悄重建', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  assert.equal((await readManuscript(root, created.folder)).status, 'ready')
  assert.equal((await readManuscript(root, '不在的', 'p1')).status, 'missing')
  await assert.rejects(
    saveManuscript(root, { folder: '不在的', document: document('x'), references: [] })
  )
  // Nothing was created for it: a folder the reader deleted outside the app
  // must not quietly come back as an empty manuscript.
  assert.equal((await readdir(join(root, '文稿'))).length, 1)
})

test('图片：按内容哈希落地，扩展名跟着 MIME，同一个文件只有一个', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  const bytes = new Uint8Array([137, 80, 78, 71])
  const one = await saveAsset(root, created.folder, 'a'.repeat(64), 'image/png', bytes)
  const two = await saveAsset(root, created.folder, 'a'.repeat(64), 'image/png', bytes)
  assert.equal(one, `assets/${'a'.repeat(64)}.png`)
  assert.equal(two, one)
  assert.deepEqual(await listAssets(join(root, '文稿', created.folder)), [`${'a'.repeat(64)}.png`])

  assert.equal(assetExtension('image/jpeg'), 'jpg')
  assert.equal(assetExtension('image/webp'), 'webp')
  assert.equal(assetExtension('', 'photo.png'), 'png')
  // A clipboard that reports nothing usable still names the file: `paste.png`
  // keeps its extension instead of becoming `…bin`.
  assert.equal(assetExtension('application/octet-stream', 'paste.png'), 'png')
  assert.equal(assetExtension('application/octet-stream'), 'bin')
})

test('路径越界：assets 以外、带 ..、绝对路径、空段全部拒绝', async (t) => {
  const root = await workspace(t)
  const created = await createManuscript(root, 'p1')
  const folder = created.folder

  assert.ok(assetPathOf(root, folder, 'assets/a.png'))
  assert.equal(assetPathOf(root, folder, 'document.json'), null)
  assert.equal(assetPathOf(root, folder, 'assets/../../document.json'), null)
  assert.equal(assetPathOf(root, folder, '/etc/passwd'), null)
  assert.equal(assetPathOf(root, folder, 'assets/'), null)
  assert.equal(assetPathOf(root, folder, 'assets//a.png'), null)
  assert.equal(assetPathOf(root, folder, 'assets\\..\\..\\x'), null)
  assert.equal(assetPathOf(root, folder, 'assets/a\u0000.png'), null)
  // A folder name is not a path either: a manuscript can never be the one
  // above the 文稿 folder.
  assert.equal(manuscriptPath(root, '../..').startsWith(join(root, '文稿')), true)
})
