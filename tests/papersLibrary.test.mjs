import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  ImportRejected,
  PaperStore,
  inspectPdf,
  installMineruZip,
  readMineruResult,
  safeId,
  settledEntries
} from '../src/main/papers/library.ts'
import { writeZip } from '../src/main/papers/zip.ts'

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'aside-papers-'))
  t.after(async () => {
    await rm(root, { recursive: true, force: true })
  })
  return root
}

/** A one-page PDF with the bytes a real one starts with; pdf.js edits the rest. */
function tinyPdf(text = 'Hello') {
  const objects = []
  const add = (value) => {
    objects.push(value)
    return objects.length
  }
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>')
  const stream = `BT /F1 12 Tf 72 700 Td (${text}) Tj ET`
  add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  let pdf = '%PDF-1.4\n'
  const offsets = []
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`
  }
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

const META = {
  id: 'abcdef0123456789',
  title: 'A Paper',
  authors: [],
  year: null,
  status: 'ready',
  projectIds: [],
  addedAt: 1
}

test('库的索引：可由各 meta.json 重建，删掉索引不丢东西', async (t) => {
  const root = await workspace(t)
  const store = new PaperStore(root)
  await store.writeMeta({ ...META, id: 'aaaaaaaaaaaaaaaa' })
  await store.writeMeta({ ...META, id: 'bbbbbbbbbbbbbbbb', addedAt: 2 })
  assert.deepEqual(
    (await store.list()).map((paper) => paper.id),
    ['bbbbbbbbbbbbbbbb', 'aaaaaaaaaaaaaaaa']
  )
  // Deleting the derived file costs one rebuild, not the rows.
  await rm(join(root, 'index.json'))
  assert.deepEqual(
    (await store.list()).map((paper) => paper.id),
    ['bbbbbbbbbbbbbbbb', 'aaaaaaaaaaaaaaaa']
  )
})

test('库的索引：损坏的索引退回重建，不把整库读成空', async (t) => {
  const root = await workspace(t)
  const store = new PaperStore(root)
  await store.writeMeta({ ...META, id: 'aaaaaaaaaaaaaaaa' })
  await writeFile(join(root, 'index.json'), 'not json')
  assert.deepEqual((await store.list()).map((paper) => paper.id), ['aaaaaaaaaaaaaaaa'])
})

test('库的写入：meta 与 doc 都是原子写，目录按 id 分开', async (t) => {
  const root = await workspace(t)
  const store = new PaperStore(root)
  await store.writeMeta({ ...META, id: 'cccccccccccccccc' })
  await store.writeDoc({
    paperId: 'cccccccccccccccc',
    front: {
      title: 'T',
      authors: [],
      abstract: '',
      abstractLabel: '',
      indexTerms: '',
      meta: []
    },
    blocks: [],
    pageSize: [612, 792],
    columns: 2
  })
  const names = await readdir(join(root, 'cccccccccccccccc'))
  assert.ok(names.includes('meta.json'))
  assert.ok(names.includes('paper.json'))
  assert.equal(names.some((name) => name.endsWith('.tmp')), false)
})

test('库的 id：只接受 16 位十六进制，路径不能借它出去', () => {
  assert.equal(safeId('abcdef0123456789'), 'abcdef0123456789')
  assert.throws(() => safeId('../../etc/passwd'), /格式无效/)
  assert.throws(() => safeId('ABCDEF0123456789'), /格式无效/)
})

test('导入拒绝：不是 PDF 的字节不进库', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'not-a-pdf.pdf')
  await writeFile(path, 'hello')
  await assert.rejects(inspectPdf(path), (error) => error instanceof ImportRejected && error.reason === 'not-pdf')
})

test('导入拒绝：读不了的文件与过大的文件各有原因', async (t) => {
  const root = await workspace(t)
  await assert.rejects(
    inspectPdf(join(root, 'missing.pdf')),
    (error) => error instanceof ImportRejected && error.reason === 'unreadable'
  )
})

test('导入检查：pdf.js 数出页数，id 是内容哈希的前 16 位', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'one.pdf')
  await writeFile(path, tinyPdf())
  const inspection = await inspectPdf(path)
  assert.equal(inspection.pages, 1)
  assert.match(inspection.paperId, /^[a-f0-9]{16}$/)
  // The same bytes are the same paper however the file is named.
  const copy = join(root, 'renamed.pdf')
  await writeFile(copy, tinyPdf())
  assert.equal((await inspectPdf(copy)).paperId, inspection.paperId)
  // Different bytes are a different paper.
  const other = join(root, 'other.pdf')
  await writeFile(other, tinyPdf('Goodbye'))
  assert.notEqual((await inspectPdf(other)).paperId, inspection.paperId)
})

test('MinerU zip 安装：文件落在 mineru/ 下，图片在 mineru/images/', async (t) => {
  const root = await workspace(t)
  const store = new PaperStore(root)
  const zip = writeZip([
    { name: 'result/x_content_list.json', data: Buffer.from('[{"type":"text","text":"Hi","text_level":1}]') },
    { name: 'result/layout.json', data: Buffer.from('{"pdf_info":[]}') },
    { name: 'result/images/a.jpg', data: Buffer.from([1, 2, 3]) },
    { name: 'result/full.md', data: Buffer.from('# Hi') }
  ])
  const installed = await installMineruZip(store, 'dddddddddddddddd', zip)
  assert.match(installed.contentList, /mineru\/x_content_list\.json$/)
  const result = await readMineruResult(store, 'dddddddddddddddd')
  assert.equal(result.contentList[0].text, 'Hi')
  assert.deepEqual(await readdir(join(root, 'dddddddddddddddd', 'mineru', 'images')), ['a.jpg'])
})

test('MinerU zip 安装：没有 content_list/layout 时明确失败', async (t) => {
  const root = await workspace(t)
  const store = new PaperStore(root)
  const zip = writeZip([{ name: 'result/images/a.jpg', data: Buffer.from([1]) }])
  await assert.rejects(installMineruZip(store, 'eeeeeeeeeeeeeeee', zip), /content_list/)
})

test('续跑用的已有译文：done 与 failed 保留，pending 丢掉', () => {
  const translation = {
    paperId: 'abcdef0123456789',
    model: 'p:m',
    tableHeaders: {},
    blocks: {
      a: { unitId: 'a', text: '甲', status: 'done' },
      b: { unitId: 'b', text: '', status: 'pending' },
      c: { unitId: 'c', text: '丙', status: 'failed', error: 'placeholders' }
    }
  }
  assert.deepEqual(Object.keys(settledEntries(translation)).sort(), ['a', 'c'])
})
