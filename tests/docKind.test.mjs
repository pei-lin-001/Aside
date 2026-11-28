import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  MAX_IMAGE_BYTES,
  MAX_IMAGE_PIXELS,
  MAX_PDF_BYTES,
  TOO_LARGE,
  binaryKindOf,
  maxBytesOf,
  mimeOf
} from '../src/main/docKind.ts'
import { readDocFile } from '../src/main/docRead.ts'
import { docTokens } from '../src/main/docProtocol.ts'

async function workspace(t) {
  const base = await mkdtemp(join(tmpdir(), 'study-chat-docKind-'))
  const root = join(base, 'project')
  const outside = join(base, 'outside')
  await mkdir(root)
  await mkdir(outside)
  t.after(async () => {
    await rm(base, { recursive: true, force: true })
  })
  return { base, root, outside }
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const PDF_HEAD = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n')
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])

test('binaryKindOf：PDF 扩展名与 %PDF- magic，图片的六种扩展名', () => {
  const empty = new Uint8Array()
  assert.equal(binaryKindOf('papers/attention.pdf', empty), 'pdf')
  assert.equal(binaryKindOf('papers/ATTENTION.PDF', empty), 'pdf')
  assert.equal(binaryKindOf('papers/attention.dat', PDF_HEAD), 'pdf')
  assert.equal(binaryKindOf('papers/attention.md', PDF_HEAD), 'pdf')

  for (const extension of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'])
    assert.equal(binaryKindOf(`shots/a.${extension}`, empty), 'image', extension)
  assert.equal(binaryKindOf('shots/a.PNG', empty), 'image')

  assert.equal(binaryKindOf('notes/a.md', Buffer.from('# 标题\n')), undefined)
  assert.equal(binaryKindOf('notes/a.txt', Buffer.from('hello')), undefined)
  assert.equal(binaryKindOf('data/a.bin', Buffer.from([0x00, 0x01, 0x02])), undefined)
  // `%PDF-` must be at the very start, not somewhere in the opening chunk.
  assert.equal(binaryKindOf('a.dat', Buffer.from('x%PDF-1.7')), undefined)
})

test('mimeOf：PDF 与图片 MIME，未知图片名退回二进制', () => {
  assert.equal(mimeOf('pdf', 'anything.bin'), 'application/pdf')
  assert.equal(mimeOf('image', 'a.png'), 'image/png')
  assert.equal(mimeOf('image', 'a.jpg'), 'image/jpeg')
  assert.equal(mimeOf('image', 'a.jpeg'), 'image/jpeg')
  assert.equal(mimeOf('image', 'a.gif'), 'image/gif')
  assert.equal(mimeOf('image', 'a.webp'), 'image/webp')
  assert.equal(mimeOf('image', 'a.svg'), 'image/svg+xml')
  assert.equal(mimeOf('image', 'a.bin'), 'application/octet-stream')
})

test('大小上限与渲染层的像素上限和设计一致', () => {
  assert.equal(MAX_PDF_BYTES, 512 * 1024 * 1024)
  assert.equal(MAX_IMAGE_BYTES, 64 * 1024 * 1024)
  assert.equal(MAX_IMAGE_PIXELS, 80_000_000)
  assert.equal(maxBytesOf('pdf'), MAX_PDF_BYTES)
  assert.equal(maxBytesOf('image'), MAX_IMAGE_BYTES)
  assert.equal(TOO_LARGE, '文件太大，换个小一点的')
})

test('readDocFile：文本文件仍是 kind text', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'a.txt'), '第一行\n第二行\n')
  const file = await readDocFile(root, 'a.txt', 'p1')
  assert.equal(file.kind, 'text')
  assert.equal(file.text, '第一行\n第二行\n')
  assert.equal(file.encoding, 'utf-8')
  assert.equal(file.hash, sha256(Buffer.from(file.text, 'utf8')))
  assert.equal(file.bytes, Buffer.byteLength(file.text, 'utf8'))
  assert.equal(file.truncated, false)
})

test('readDocFile：PDF 只回元数据、原始字节哈希与 aside:// URL', async (t) => {
  const { root } = await workspace(t)
  await mkdir(join(root, 'papers'))
  await writeFile(join(root, 'papers', 'attention.pdf'), PDF_HEAD)
  const file = await readDocFile(root, 'papers/attention.pdf', 'p1')

  assert.equal(file.kind, 'pdf')
  assert.equal(file.mime, 'application/pdf')
  assert.equal(file.bytes, PDF_HEAD.length)
  assert.equal(file.hash, sha256(PDF_HEAD))
  assert.equal('text' in file, false)

  const url = new URL(file.url)
  assert.equal(url.protocol, 'aside:')
  assert.equal(url.hostname, 'doc')
  assert.equal(url.searchParams.get('v'), file.hash)
  const token = url.pathname.replace(/^\//, '')
  assert.match(token, /^[a-f0-9]{32}$/)
  assert.deepEqual(docTokens.get(token), {
    projectId: 'p1',
    path: 'papers/attention.pdf',
    mime: 'application/pdf'
  })
  docTokens.release('p1', 'papers/attention.pdf')
  assert.equal(docTokens.get(token), undefined)
})

test('readDocFile：没有 .pdf 扩展名的 PDF 也按 magic 认出来', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'renamed.bin'), PDF_HEAD)
  const file = await readDocFile(root, 'renamed.bin', 'p1')
  assert.equal(file.kind, 'pdf')
  assert.equal(file.mime, 'application/pdf')
})

test('readDocFile：图片按扩展名分类，SVG 也是只读图片', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'shot.png'), PNG_HEAD)
  const png = await readDocFile(root, 'shot.png', 'p1')
  assert.equal(png.kind, 'image')
  assert.equal(png.mime, 'image/png')
  assert.equal(png.hash, sha256(PNG_HEAD))

  await writeFile(join(root, 'shot.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>')
  const svg = await readDocFile(root, 'shot.svg', 'p1')
  assert.equal(svg.kind, 'image')
  assert.equal(svg.mime, 'image/svg+xml')
})

test('readDocFile：既不是 PDF / 图片也不是文本，仍报不是文本文件', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'blob.bin'), PNG_HEAD)
  await assert.rejects(readDocFile(root, 'blob.bin', 'p1'), /这不是文本文件：blob\.bin/)
})

test('readDocFile：超过 512 MB 的 PDF 与 64 MB 的图片在读取前拒绝', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'big.pdf'), PDF_HEAD)
  await truncate(join(root, 'big.pdf'), MAX_PDF_BYTES + 1)
  await assert.rejects(readDocFile(root, 'big.pdf', 'p1'), /文件太大，换个小一点的/)

  await writeFile(join(root, 'big.png'), PNG_HEAD)
  await truncate(join(root, 'big.png'), MAX_IMAGE_BYTES + 1)
  await assert.rejects(readDocFile(root, 'big.png', 'p1'), /文件太大，换个小一点的/)
})

test('readDocFile：项目外、绝对路径和指向外面的符号链接都拒绝', async (t) => {
  const { root, outside } = await workspace(t)
  await writeFile(join(outside, 'secret.pdf'), PDF_HEAD)
  await assert.rejects(
    readDocFile(root, '../outside/secret.pdf', 'p1'),
    /路径跑到项目外面了/
  )
  await assert.rejects(readDocFile(root, '/etc/hosts', 'p1'), /只接受项目内的相对路径/)
  await symlink(join(outside, 'secret.pdf'), join(root, 'link.pdf'))
  await assert.rejects(readDocFile(root, 'link.pdf', 'p1'), /链接到了项目外面/)
})

test('readDocFile：同一路径的两种拼法共用 token，释放后可再开', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'a.pdf'), PDF_HEAD)
  const first = await readDocFile(root, './a.pdf', 'p1')
  const second = await readDocFile(root, 'a.pdf', 'p1')
  assert.equal(first.url, second.url)

  docTokens.release('p1', 'a.pdf')
  const third = await readDocFile(root, 'a.pdf', 'p1')
  assert.notEqual(third.url, first.url)
  docTokens.release('p1', 'a.pdf')
})
